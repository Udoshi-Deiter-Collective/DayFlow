//! Words over Matrix, encrypted. The chat room on the relay stays the record of who is in a chat;
//! its Matrix room follows it. Nothing readable is ever sent from here: where a chat cannot be
//! encrypted, the message is refused with [`NotCarried`], and the caller decides about the relay.

use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

use anyhow::{anyhow, bail, Result};
use matrix_sdk::{
    authentication::{matrix::MatrixSession, SessionTokens},
    config::SyncSettings,
    deserialized_responses::{TimelineEvent, VerificationLevel, VerificationState},
    encryption::{BackupDownloadStrategy, EncryptionSettings},
    room::MessagesOptions,
    ruma::{
        api::client::room::create_room::v3::{Request as CreateRoom, RoomPreset},
        events::room::{member::MembershipState, message::RoomMessageEventContent},
        serde::Raw,
        OwnedUserId, RoomId, UserId,
    },
    Client, HttpError, Room, RoomMemberships, RoomState, SessionChange, SessionMeta,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::task::JoinHandle;

/// The policy's limit for a group. Larger ones stay on the relay.
const GROUP_LIMIT: usize = 50;
const PAGE: u32 = 50;
const START: Duration = Duration::from_secs(20);
const WAIT: Duration = Duration::from_secs(10);
const STEP: Duration = Duration::from_millis(100);
const KEYRING_SERVICE: &str = "my.dayflow.messenger.matrix";
const SEALED_KEY: &str = "my.dayflow.file";

const UNREADABLE: &str = "This device can’t read this message.";
const FOREIGN: &str = "This message is hidden: it was not encrypted by the person it names.";
const UNREACHABLE: &str = "This chat is encrypted and can’t be reached just now.";
const UNAVAILABLE: &str = "Messages are not available right now. Please try again shortly.";
const SIGN_IN: &str = "Please sign in to DayFlow again.";

/// Matrix did not take the message, and the chat is not encrypted. Nothing was sent. The relay can
/// take it, readable, as it does on the web; a chat that is encrypted never fails with this.
#[derive(Debug)]
pub struct NotCarried(&'static str);

impl std::fmt::Display for NotCarried {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.0)
    }
}

impl std::error::Error for NotCarried {}

const NOT_YET: &str = "This chat can’t be encrypted yet: not everyone in it has opened Messenger.";
const TOO_LARGE: &str = "A group this large is not encrypted.";

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Told {
    homeserver_url: String,
    user_id: String,
    device_id: String,
    access_token: String,
    refresh_token: String,
}

/// What the keyring holds: the session, and what opens its key store.
#[derive(Clone, Serialize, Deserialize)]
struct Kept {
    #[serde(flatten)]
    session: Told,
    passphrase: String,
}

struct Live {
    client: Client,
    has_ended: Arc<AtomicBool>,
    tasks: Vec<JoinHandle<()>>,
}

impl Drop for Live {
    fn drop(&mut self) {
        for task in &self.tasks {
            task.abort();
        }
    }
}

#[derive(Default)]
struct People {
    user_of: HashMap<String, OwnedUserId>,
    account_of: HashMap<String, String>,
}

struct Inner {
    http: reqwest::Client,
    base: String,
    bearer: Mutex<String>,
    me: String,
    people: Mutex<People>,
    live: tokio::sync::Mutex<Live>,
    /// One message at a time: two must not make two rooms for one chat.
    sending: tokio::sync::Mutex<()>,
}

#[derive(Clone)]
pub struct Matrix {
    inner: Arc<Inner>,
}

enum Broker {
    /// The device of before has ended.
    Conflict,
    Other(anyhow::Error),
}

fn text<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

fn members(room: &Value) -> Vec<String> {
    room.get("members")
        .and_then(Value::as_array)
        .map(|all| all.iter().filter_map(|m| m.as_str().map(str::to_owned)).collect())
        .unwrap_or_default()
}

fn is_marked_encrypted(room: &Value) -> bool {
    room.get("encrypted").and_then(Value::as_bool) == Some(true)
}

/// For a path: the relay's ids need no escaping, and anything else is not one.
fn chat_id(room: &Value) -> Result<&str> {
    let id = text(room, "id").unwrap_or_default();
    let is_plain = !id.is_empty()
        && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '~'));
    if !is_plain {
        bail!("No such chat.");
    }
    Ok(id)
}

fn has_ended(error: &HttpError) -> bool {
    matches!(error, HttpError::RefreshToken(_))
        || error.as_client_api_error().is_some_and(|e| e.status_code.as_u16() == 401)
}

fn unreachable_or(room: &Value, otherwise: &'static str) -> anyhow::Error {
    if is_marked_encrypted(room) {
        anyhow!(UNREACHABLE)
    } else {
        NotCarried(otherwise).into()
    }
}

/* --------------------------------- keyring -------------------------------- */

fn entry(account: &str) -> Option<keyring::Entry> {
    keyring::Entry::new(KEYRING_SERVICE, account).ok()
}

/// `Err`: there is no keyring to keep anything in.
async fn kept(account: String) -> Result<Option<Kept>, ()> {
    tokio::task::spawn_blocking(move || {
        let entry = entry(&account).ok_or(())?;
        match entry.get_password() {
            Ok(found) => Ok(serde_json::from_str(&found).ok()),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(()),
        }
    })
    .await
    .unwrap_or(Err(()))
}

async fn keep(account: String, kept: Kept) -> bool {
    tokio::task::spawn_blocking(move || {
        let Ok(value) = serde_json::to_string(&kept) else { return false };
        entry(&account).is_some_and(|e| e.set_password(&value).is_ok())
    })
    .await
    .unwrap_or(false)
}

fn store_dir(device_id: &str) -> Option<PathBuf> {
    let name: String =
        device_id.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '_' }).collect();
    Some(dirs::data_local_dir()?.join("dayflow-native").join("matrix").join(name))
}

fn new_passphrase() -> String {
    use rand::RngCore;
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/* ---------------------------------- relay --------------------------------- */

impl Inner {
    fn account(&self) -> String {
        format!("{}|{}", self.base, self.me)
    }

    fn request(&self, method: reqwest::Method, path: &str) -> reqwest::RequestBuilder {
        let bearer = self.bearer.lock().map(|b| b.clone()).unwrap_or_default();
        self.http.request(method, format!("{}{path}", self.base)).bearer_auth(bearer)
    }

    /// The relay's session broker.
    async fn start(&self, resume: Option<&str>) -> Result<Told, Broker> {
        let ask = self.request(reqwest::Method::POST, "/v1/messenger/session");
        let ask = match resume {
            Some(device_id) => ask.json(&json!({ "resumeDeviceId": device_id })),
            None => ask,
        };
        let answer = ask.send().await.map_err(|_| Broker::Other(anyhow!(UNAVAILABLE)))?;
        match answer.status().as_u16() {
            200 => answer.json().await.map_err(|_| Broker::Other(anyhow!(UNAVAILABLE))),
            401 => Err(Broker::Other(anyhow!(SIGN_IN))),
            409 => Err(Broker::Conflict),
            _ => Err(Broker::Other(anyhow!(UNAVAILABLE))),
        }
    }

    async fn load_people(&self) -> Result<()> {
        let answer = self
            .request(reqwest::Method::GET, "/v1/messenger/directory")
            .send()
            .await
            .map_err(|_| anyhow!(UNAVAILABLE))?;
        if !answer.status().is_success() {
            bail!(UNAVAILABLE);
        }
        let body: Value = answer.json().await.map_err(|_| anyhow!(UNAVAILABLE))?;
        let mut next = People::default();
        for person in body.get("people").and_then(Value::as_array).into_iter().flatten() {
            let (Some(id), Some(user)) = (text(person, "id"), text(person, "userId")) else {
                continue;
            };
            let Ok(user_id) = UserId::parse(user) else { continue };
            next.account_of.insert(user_id.to_string(), id.to_owned());
            next.user_of.insert(id.to_owned(), user_id);
        }
        if let Ok(mut people) = self.people.lock() {
            *people = next;
        }
        Ok(())
    }

    /// The Matrix names of these accounts; none for those the directory does not have.
    async fn users_of(&self, accounts: &[String]) -> Vec<OwnedUserId> {
        let known = |inner: &Inner| -> Vec<OwnedUserId> {
            let Ok(people) = inner.people.lock() else { return Vec::new() };
            accounts.iter().filter_map(|a| people.user_of.get(a).cloned()).collect()
        };
        let found = known(self);
        if found.len() == accounts.len() {
            return found;
        }
        let _ = self.load_people().await;
        known(self)
    }

    /// Tells the relay of the Matrix room of a chat. It answers with the one it keeps.
    async fn set_matrix_room(&self, chat: &str, room_id: &str, encrypted: bool) -> Result<String> {
        let mut body = json!({ "matrixRoomId": room_id });
        if encrypted {
            body["encrypted"] = Value::Bool(true);
        }
        let answer = self
            .request(reqwest::Method::PUT, &format!("/v1/chat/rooms/{chat}/matrix"))
            .json(&body)
            .send()
            .await
            .map_err(|_| anyhow!(UNAVAILABLE))?;
        if !answer.status().is_success() {
            bail!(UNAVAILABLE);
        }
        let told: Value = answer.json().await.map_err(|_| anyhow!(UNAVAILABLE))?;
        text(&told, "matrixRoomId").map(str::to_owned).ok_or_else(|| anyhow!(UNAVAILABLE))
    }

    /* -------------------------------- session ------------------------------- */

    async fn build(&self, session: &Told, store: Option<(&PathBuf, &str)>) -> Result<Client> {
        let mut builder = Client::builder()
            .homeserver_url(&session.homeserver_url)
            .handle_refresh_tokens()
            // The signing identity and the key backup belong to the browser that made them.
            .with_encryption_settings(EncryptionSettings {
                auto_enable_cross_signing: false,
                backup_download_strategy: BackupDownloadStrategy::Manual,
                auto_enable_backups: false,
            })
            .with_enable_share_history_on_invite(true);
        if let Some((dir, passphrase)) = store {
            builder = builder.sqlite_store(dir, Some(passphrase));
        }
        let client = builder.build().await.map_err(|_| anyhow!(UNAVAILABLE))?;
        let meta = SessionMeta {
            user_id: UserId::parse(&session.user_id).map_err(|_| anyhow!(UNAVAILABLE))?,
            device_id: session.device_id.as_str().into(),
        };
        let tokens = SessionTokens {
            access_token: session.access_token.clone(),
            refresh_token: Some(session.refresh_token.clone()),
        };
        client
            .restore_session(MatrixSession { meta, tokens })
            .await
            .map_err(|_| anyhow!("The encryption keys of this device could not be opened."))?;
        Ok(client)
    }

    /// A session that the homeserver accepts now, with its keys.
    async fn open(self: &Arc<Self>) -> Result<Live> {
        let account = self.account();
        // Without a keyring nothing is kept: the keys live as long as the window.
        let (old, has_keyring) = match kept(account.clone()).await {
            Ok(old) => (old, true),
            Err(()) => (None, false),
        };

        if let Some(old) = &old {
            if let Some(dir) = store_dir(&old.session.device_id) {
                let client = self.build(&old.session, Some((&dir, &old.passphrase))).await?;
                match client.whoami().await {
                    Ok(_) => return self.run(client, Some(old.clone())).await,
                    Err(error) if has_ended(&error) => drop(client),
                    Err(_) => bail!(UNAVAILABLE),
                }
            }
        }

        let resume = old.as_ref().map(|o| o.session.device_id.as_str());
        let told = match self.start(resume).await {
            Err(Broker::Conflict) if resume.is_some() => self.start(None).await,
            other => other,
        }
        .map_err(|e| match e {
            Broker::Other(error) => error,
            Broker::Conflict => anyhow!(UNAVAILABLE),
        })?;

        let passphrase = match &old {
            Some(old) if old.session.device_id == told.device_id => old.passphrase.clone(),
            _ => new_passphrase(),
        };
        let next = Kept { session: told.clone(), passphrase };
        // Kept first: a key store whose passphrase is lost opens nothing.
        let is_kept = has_keyring && keep(account, next.clone()).await;
        let dir = if is_kept { store_dir(&told.device_id) } else { None };
        let client = self.build(&told, dir.as_ref().map(|d| (d, next.passphrase.as_str()))).await?;
        self.run(client, is_kept.then_some(next)).await
    }

    /// Starts what runs beside: the sync, and keeping tokens that were renewed.
    async fn run(self: &Arc<Self>, client: Client, kept: Option<Kept>) -> Result<Live> {
        let has_ended = Arc::new(AtomicBool::new(false));
        let mut changes = client.subscribe_to_session_changes();
        let (watched, flag, account) = (client.clone(), has_ended.clone(), self.account());
        let watching = tokio::spawn(async move {
            while let Ok(change) = changes.recv().await {
                match change {
                    SessionChange::UnknownToken { soft_logout: false } => {
                        flag.store(true, Ordering::Relaxed);
                    }
                    SessionChange::UnknownToken { .. } => {}
                    SessionChange::TokensRefreshed => {
                        let (Some(kept), Some(tokens)) = (&kept, watched.session_tokens()) else {
                            continue;
                        };
                        let mut next = kept.clone();
                        next.session.access_token = tokens.access_token;
                        if let Some(refresh_token) = tokens.refresh_token {
                            next.session.refresh_token = refresh_token;
                        }
                        keep(account.clone(), next).await;
                    }
                }
            }
        });

        let settings = SyncSettings::default().timeout(Duration::from_secs(30));
        // Answered at once: a session from before would otherwise wait for something to happen.
        let once = SyncSettings::default().timeout(Duration::ZERO);
        let first = tokio::time::timeout(START, client.sync_once(once)).await;
        if !matches!(first, Ok(Ok(_))) {
            watching.abort();
            bail!(UNAVAILABLE);
        }
        let (synced, flag) = (client.clone(), has_ended.clone());
        let syncing = tokio::spawn(async move {
            while !flag.load(Ordering::Relaxed) {
                let _ = synced.sync(settings.clone()).await;
                tokio::time::sleep(Duration::from_secs(3)).await;
            }
        });
        Ok(Live { client, has_ended, tasks: vec![watching, syncing] })
    }

    /// The client, of a new session where the one of before has ended.
    async fn client(self: &Arc<Self>) -> Result<Client> {
        let mut live = self.live.lock().await;
        if live.has_ended.load(Ordering::Relaxed) {
            *live = self.open().await?;
        }
        Ok(live.client.clone())
    }
}

/* ---------------------------------- rooms --------------------------------- */

async fn until(mut check: impl AsyncFnMut() -> bool) -> bool {
    let mut waited = Duration::ZERO;
    while waited < WAIT {
        if check().await {
            return true;
        }
        tokio::time::sleep(STEP).await;
        waited += STEP;
    }
    check().await
}

/// In the room: one's own invitation is accepted unasked. None: it cannot be entered.
async fn enter(client: &Client, matrix_room_id: &str) -> Option<Room> {
    let room_id = RoomId::parse(matrix_room_id).ok()?;
    let is_in = || client.get_room(&room_id).is_some_and(|r| r.state() == RoomState::Joined);
    if !is_in() {
        client.join_room_by_id(&room_id).await.ok()?;
        if !until(async || is_in()).await {
            return None;
        }
    }
    client.get_room(&room_id)
}

async fn is_joined(room: &Room, user: &UserId) -> bool {
    matches!(
        room.get_member_no_sync(user).await,
        Ok(Some(member)) if *member.membership() == MembershipState::Join
    )
}

async fn all_joined(room: &Room, users: &[OwnedUserId]) -> bool {
    for user in users {
        if !is_joined(room, user).await {
            return false;
        }
    }
    true
}

/// Only when everyone has a device that holds keys: what is sealed for someone who has none yet
/// stays unreadable to them.
async fn can_seal(client: &Client, users: &[OwnedUserId]) -> bool {
    let encryption = client.encryption();
    for user in users {
        // Asks the server: someone never written to is not known here.
        let _ = encryption.request_user_identity(user).await;
        match encryption.get_user_devices(user).await {
            Ok(devices) if devices.devices().next().is_some() => {}
            _ => return false,
        }
    }
    true
}

async fn is_encrypted(room: &Room) -> bool {
    room.latest_encryption_state().await.is_ok_and(|state| state.is_encrypted())
}

impl Matrix {
    /// `base` without a slash at its end, `bearer` the DayFlow access token, `me` the account.
    pub async fn connect(
        http: reqwest::Client,
        base: String,
        bearer: String,
        me: String,
    ) -> Result<Self> {
        // Something to hold the place: `open` needs the rest of this to exist.
        let placeholder = Live {
            client: Client::builder()
                .homeserver_url(&base)
                .build()
                .await
                .map_err(|_| anyhow!(UNAVAILABLE))?,
            has_ended: Arc::new(AtomicBool::new(true)),
            tasks: Vec::new(),
        };
        let inner = Arc::new(Inner {
            http,
            base,
            bearer: Mutex::new(bearer),
            me,
            people: Mutex::new(People::default()),
            live: tokio::sync::Mutex::new(placeholder),
            sending: tokio::sync::Mutex::new(()),
        });
        inner.load_people().await?;
        inner.client().await?;
        Ok(Self { inner })
    }

    /// The DayFlow token was renewed.
    pub async fn refresh(&self, bearer: String) {
        if let Ok(mut held) = self.inner.bearer.lock() {
            *held = bearer;
        }
    }

    /// What Matrix has of this chat, oldest first, in the shape of the web's messages. Empty for a
    /// chat that has no Matrix room, or one that cannot be entered yet.
    pub async fn messages(&self, room: &Value) -> Result<Vec<Value>> {
        let Some(matrix_room_id) = text(room, "matrixRoomId") else { return Ok(Vec::new()) };
        let chat = chat_id(room)?;
        let in_chat = members(room);
        if in_chat.len() > GROUP_LIMIT {
            return Ok(Vec::new());
        }
        let client = self.inner.client().await?;
        let Some(joined) = enter(&client, matrix_room_id).await else { return Ok(Vec::new()) };

        let mut options = MessagesOptions::backward();
        options.limit = PAGE.into();
        let page = joined.messages(options).await.map_err(|_| anyhow!(UNAVAILABLE))?;

        self.inner.users_of(&in_chat).await;
        let account_of = |user: &str| -> Option<String> {
            let people = self.inner.people.lock().ok()?;
            // What someone who is not in the chat wrote is not shown.
            people.account_of.get(user).filter(|a| in_chat.contains(a)).cloned()
        };
        Ok(page.chunk.iter().rev().filter_map(|event| shown(event, chat, &account_of)).collect())
    }

    /// Sends encrypted, or not at all. [`NotCarried`] where the chat is not encrypted and cannot
    /// be made so now; any other error where it is encrypted and the message could not go.
    pub async fn send(&self, room: &Value, text_body: &str) -> Result<()> {
        let _one = self.inner.sending.lock().await;
        let chat = chat_id(room)?;
        let in_chat = members(room);
        if in_chat.len() > GROUP_LIMIT {
            return Err(NotCarried(TOO_LARGE).into());
        }
        let client = self.inner.client().await?;
        let others: Vec<String> = in_chat.iter().filter(|m| **m != self.inner.me).cloned().collect();
        let users = self.inner.users_of(&others).await;
        if users.len() != others.len() || users.is_empty() {
            return Err(unreachable_or(room, NOT_YET));
        }

        let (joined, is_new) = match text(room, "matrixRoomId") {
            Some(id) => (enter(&client, id).await, false),
            None => self.create(&client, room, chat, &users).await?,
        };
        let Some(joined) = joined else { return Err(unreachable_or(room, NOT_YET)) };

        self.gather(&joined, room, &users).await?;

        if !is_encrypted(&joined).await {
            // Readable text never goes into a chat that is marked encrypted.
            if is_marked_encrypted(room) {
                bail!(UNREACHABLE);
            }
            // A room made just now waits for its members; one from before holds nothing up.
            let are_in = if is_new {
                until(async || all_joined(&joined, &users).await).await
            } else {
                all_joined(&joined, &users).await
            };
            if !are_in || !can_seal(&client, &users).await {
                return Err(NotCarried(NOT_YET).into());
            }
            // Refused for whoever did not make the room: its maker encrypts it.
            if joined.enable_encryption().await.is_err() {
                return Err(NotCarried(NOT_YET).into());
            }
            // The room says so itself from here on, also where the relay was not told.
            let _ = self.inner.set_matrix_room(chat, joined.room_id().as_str(), true).await;
        } else if !is_marked_encrypted(room) {
            let _ = self.inner.set_matrix_room(chat, joined.room_id().as_str(), true).await;
        }

        // Asked again: only a room that this device will encrypt for is written to.
        if !is_encrypted(&joined).await {
            bail!(UNREACHABLE);
        }
        joined
            .send(RoomMessageEventContent::text_plain(text_body))
            .await
            .map_err(|_| anyhow!("The message could not be sent. Please try again."))?;

        // Tells the others' devices. Not waited for: the message is sent.
        let notify =
            self.inner.request(reqwest::Method::POST, &format!("/v1/chat/rooms/{chat}/notify"));
        tokio::spawn(async move {
            let _ = notify.json(&json!({})).send().await;
        });
        Ok(())
    }

    /// A Matrix room for a chat that has none. The relay keeps the first that it is told of.
    async fn create(
        &self,
        client: &Client,
        room: &Value,
        chat: &str,
        users: &[OwnedUserId],
    ) -> Result<(Option<Room>, bool)> {
        let is_group = room.get("isGroup").and_then(Value::as_bool) == Some(true);
        let kind = if is_group { "group" } else { "direct" };
        let mut request = CreateRoom::new();
        request.preset = Some(RoomPreset::PrivateChat);
        request.is_direct = !is_group;
        request.invite = users.to_vec();
        request.creation_content = Raw::new(&json!({ "my.dayflow.room_kind": kind }))
            .ok()
            .map(|raw| raw.cast());
        request.initial_state = Raw::new(&json!({
            "type": "m.room.guest_access",
            "state_key": "",
            "content": { "guest_access": "forbidden" },
        }))
        .ok()
        .map(|raw| raw.cast())
        .into_iter()
        .collect();

        let made = client.create_room(request).await.map_err(|_| anyhow!(UNAVAILABLE))?;
        let made_id = made.room_id().to_string();
        let kept = match self.inner.set_matrix_room(chat, &made_id, false).await {
            Ok(kept) => kept,
            Err(error) => {
                let _ = made.leave().await;
                return Err(error);
            }
        };
        if kept == made_id {
            return Ok((Some(made), true));
        }
        // Someone else made one in the same moment.
        let _ = made.leave().await;
        Ok((enter(client, &kept).await, false))
    }

    /// Brings in who is in the chat but not yet in its Matrix room.
    async fn gather(&self, joined: &Room, room: &Value, users: &[OwnedUserId]) -> Result<()> {
        let all = joined
            .members(RoomMemberships::empty())
            .await
            .map_err(|_| unreachable_or(room, NOT_YET))?;
        let own = joined.own_user_id();
        // A room that someone who is not in the chat is or ever was in is not this chat's room:
        // they have read it.
        let is_expected = |user: &UserId| user == own || users.iter().any(|u| u == user);
        if all.iter().any(|m| !is_expected(m.user_id())) {
            return Err(unreachable_or(room, "This chat can’t be reached just now."));
        }
        let is_inside = |user: &UserId| {
            all.iter().any(|m| {
                m.user_id() == user
                    && matches!(m.membership(), MembershipState::Join | MembershipState::Invite)
            })
        };
        for user in users.iter().filter(|u| !is_inside(u)) {
            // Refused when another has just invited them. What counts is who is in.
            let _ = joined.invite_user_by_id(user).await;
        }
        Ok(())
    }
}

/// One message as the web shows it, or none for what is not a message.
fn shown(
    event: &TimelineEvent,
    chat: &str,
    account_of: &impl Fn(&str) -> Option<String>,
) -> Option<Value> {
    let raw: Value = serde_json::from_str(event.raw().json().get()).ok()?;
    if raw.pointer("/unsigned/redacted_because").is_some() {
        return None;
    }
    let kind = text(&raw, "type")?;
    let id = text(&raw, "event_id")?;
    let sender_id = account_of(text(&raw, "sender")?)?;
    let at = chrono::DateTime::from_timestamp_millis(raw.get("origin_server_ts")?.as_i64()?)?
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let content = raw.get("content")?;

    let info = event.encryption_info();
    let is_foreign = info.is_some_and(|i| {
        matches!(
            i.verification_state,
            VerificationState::Unverified(VerificationLevel::MismatchedSender)
        )
    });
    let (kind, body, is_encrypted) = match kind {
        "m.room.encrypted" => ("text", UNREADABLE.to_owned(), true),
        "m.room.message" if is_foreign => ("text", FOREIGN.to_owned(), true),
        "m.room.message" => {
            let body = text(content, "body")?;
            if content.get(SEALED_KEY).is_some() {
                ("file", String::new(), info.is_some())
            } else {
                ("text", body.to_owned(), info.is_some())
            }
        }
        _ => return None,
    };
    Some(json!({
        "id": id,
        "roomId": chat,
        "senderId": sender_id,
        "at": at,
        "text": body,
        "kind": kind,
        "isEncrypted": is_encrypted,
    }))
}
