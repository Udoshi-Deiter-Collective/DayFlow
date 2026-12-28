//! Words over Matrix, encrypted. The chat room on the relay stays the record of who is in a chat;
//! its Matrix room follows it. Nothing readable is ever sent from here: where a chat cannot be
//! encrypted, the message is refused with [`NotCarried`], and the caller decides about the relay.

use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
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
    room::{MessagesOptions, RelationsOptions},
    ruma::{
        api::client::{
            receipt::create_receipt::v3::ReceiptType,
            room::create_room::v3::{Request as CreateRoom, RoomPreset},
        },
        events::{
            reaction::ReactionEventContent,
            receipt::ReceiptThread,
            relation::Annotation,
            room::{member::MembershipState, message::RoomMessageEventContent},
        },
        serde::Raw,
        EventId, OwnedUserId, RoomId, UserId,
    },
    Client, HttpError, Room, RoomMemberships, RoomState, SessionChange, SessionMeta,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::task::JoinHandle;

/// The policy's limit for a group. Larger ones stay on the relay.
const GROUP_LIMIT: usize = 50;
const PAGE: u32 = 50;
/// As far back as one chat is read at once.
const MOST: u32 = 2000;
/// The relay's list.
const REACTIONS: [&str; 6] = ["👍", "❤️", "😂", "🎉", "👀", "🔥"];
/// One size for all sealed files, and the relay's limit for one.
const CHUNK_BYTES: u64 = 1024 * 1024;
const MAX_BYTES: u64 = 200 * 1024 * 1024;
const START: Duration = Duration::from_secs(20);
const WAIT: Duration = Duration::from_secs(10);
const STEP: Duration = Duration::from_millis(100);
const KEYRING_SERVICE: &str = "my.dayflow.messenger.matrix";
const SEALED_KEY: &str = "my.dayflow.file";
const NO_PREVIEW: &str = "my.dayflow.no_preview";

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
    persistent: bool,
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
    /// The last event of each room that was told as read, so that it is told once.
    read: Mutex<HashMap<String, String>>,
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
        .map(|all| {
            all.iter()
                .filter_map(|m| m.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default()
}

fn is_marked_encrypted(room: &Value) -> bool {
    room.get("encrypted").and_then(Value::as_bool) == Some(true)
}

/// For a path: the relay's ids need no escaping, and anything else is not one.
fn chat_id(room: &Value) -> Result<&str> {
    let id = text(room, "id").unwrap_or_default();
    let is_plain = !id.is_empty()
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '~'));
    if !is_plain {
        bail!("No such chat.");
    }
    Ok(id)
}

fn has_ended(error: &HttpError) -> bool {
    matches!(error, HttpError::RefreshToken(_))
        || error
            .as_client_api_error()
            .is_some_and(|e| e.status_code.as_u16() == 401)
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
        let Ok(value) = serde_json::to_string(&kept) else {
            return false;
        };
        entry(&account)
            .is_some_and(|e| crate::keychain::replace(&e, KEYRING_SERVICE, &account, &value))
    })
    .await
    .unwrap_or(false)
}

fn store_dir(device_id: &str) -> Option<PathBuf> {
    let name: String = device_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect();
    Some(
        dirs::data_local_dir()?
            .join("dayflow-native")
            .join("matrix")
            .join(name),
    )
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
        self.http
            .request(method, format!("{}{path}", self.base))
            .bearer_auth(bearer)
    }

    /// The relay's session broker.
    async fn start(&self, resume: Option<&str>) -> Result<Told, Broker> {
        let ask = self.request(reqwest::Method::POST, "/v1/messenger/session");
        let ask = match resume {
            Some(device_id) => ask.json(&json!({ "resumeDeviceId": device_id })),
            None => ask,
        };
        let answer = ask
            .send()
            .await
            .map_err(|_| Broker::Other(anyhow!(UNAVAILABLE)))?;
        match answer.status().as_u16() {
            200 => answer
                .json()
                .await
                .map_err(|_| Broker::Other(anyhow!(UNAVAILABLE))),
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
        for person in body
            .get("people")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let (Some(id), Some(user)) = (text(person, "id"), text(person, "userId")) else {
                continue;
            };
            let Ok(user_id) = UserId::parse(user) else {
                continue;
            };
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
            let Ok(people) = inner.people.lock() else {
                return Vec::new();
            };
            accounts
                .iter()
                .filter_map(|a| people.user_of.get(a).cloned())
                .collect()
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
            .request(
                reqwest::Method::PUT,
                &format!("/v1/chat/rooms/{chat}/matrix"),
            )
            .json(&body)
            .send()
            .await
            .map_err(|_| anyhow!(UNAVAILABLE))?;
        if !answer.status().is_success() {
            bail!(UNAVAILABLE);
        }
        let told: Value = answer.json().await.map_err(|_| anyhow!(UNAVAILABLE))?;
        text(&told, "matrixRoomId")
            .map(str::to_owned)
            .ok_or_else(|| anyhow!(UNAVAILABLE))
    }

    /* -------------------------------- session ------------------------------- */

    async fn build(&self, session: &Told, store: Option<(&PathBuf, &str)>) -> Result<Client> {
        let mut builder = Client::builder()
            .homeserver_url(&session.homeserver_url)
            .handle_refresh_tokens()
            // The signing identity and the key backup belong to the browser that made them.
            .with_encryption_settings(EncryptionSettings {
                auto_enable_cross_signing: false,
                backup_download_strategy: BackupDownloadStrategy::AfterDecryptionFailure,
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
                let client = self
                    .build(&old.session, Some((&dir, &old.passphrase)))
                    .await?;
                match client.whoami().await {
                    Ok(_) => {
                        // Kept again, so that the item is this build's before tokens are renewed.
                        keep(account.clone(), old.clone()).await;
                        return self.run(client, Some(old.clone())).await;
                    }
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
        let next = Kept {
            session: told.clone(),
            passphrase,
        };
        // Kept first: a key store whose passphrase is lost opens nothing.
        let is_kept = has_keyring && keep(account, next.clone()).await;
        let dir = if is_kept {
            store_dir(&told.device_id)
        } else {
            None
        };
        let client = self
            .build(&told, dir.as_ref().map(|d| (d, next.passphrase.as_str())))
            .await?;
        self.run(client, dir.is_some().then_some(next)).await
    }

    /// Starts what runs beside: the sync, and keeping tokens that were renewed.
    async fn run(self: &Arc<Self>, client: Client, kept: Option<Kept>) -> Result<Live> {
        let persistent = kept.is_some();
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
        Ok(Live {
            persistent,
            client,
            has_ended,
            tasks: vec![watching, syncing],
        })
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
    let is_in = || {
        client
            .get_room(&room_id)
            .is_some_and(|r| r.state() == RoomState::Joined)
    };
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
    room.latest_encryption_state()
        .await
        .is_ok_and(|state| state.is_encrypted())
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
            persistent: false,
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
            read: Mutex::new(HashMap::new()),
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

    #[cfg(test)]
    pub(crate) fn acknowledged(&self, room: &Value) -> bool {
        self.inner
            .read
            .lock()
            .unwrap()
            .contains_key(room["matrixRoomId"].as_str().unwrap())
    }

    /// What Matrix has of this chat, oldest first, in the shape of the web's messages. Empty for a
    /// chat that has no Matrix room, or one that cannot be entered yet. One request: this is asked
    /// often.
    pub async fn messages(&self, room: &Value) -> Result<Vec<Value>> {
        Ok(self.read_back(room, PAGE, 1, None).await?.0)
    }

    /// The newest `limit` messages, however far back they are, and tells the others that they
    /// were read.
    pub async fn history(&self, room: &Value, limit: u32) -> Result<Vec<Value>> {
        let limit = limit.clamp(1, MOST);
        let (messages, read, _) = self.read_back(room, limit, limit / PAGE + 2, None).await?;
        if let Some((joined, newest)) = read {
            self.mark_read(&joined, newest).await;
        }
        Ok(messages)
    }

    /// Read older shared items without sending a receipt or changing the conversation page.
    pub async fn shared_page(
        &self,
        room: &Value,
        cursor: Option<String>,
    ) -> Result<(Vec<Value>, Option<String>)> {
        let (items, entered, next) = self.read_back(room, PAGE, 1, cursor).await?;
        if entered.is_none()
            && text(room, "matrixRoomId").is_some()
            && members(room).len() <= GROUP_LIMIT
            && self.reading(room).await?.is_none()
        {
            bail!(UNAVAILABLE);
        }
        Ok((items, next))
    }

    /// The Matrix room of a chat, entered. None: it has none, or it cannot be entered yet.
    async fn reading(&self, room: &Value) -> Result<Option<Room>> {
        let Some(matrix_room_id) = text(room, "matrixRoomId") else {
            return Ok(None);
        };
        if members(room).len() > GROUP_LIMIT {
            return Ok(None);
        }
        let client = self.inner.client().await?;
        Ok(enter(&client, matrix_room_id).await)
    }

    /// Reads back until there are `want` messages, the room begins, or `requests` are spent. With
    /// the messages comes the newest event of the room, for the read receipt.
    async fn read_back(
        &self,
        room: &Value,
        want: u32,
        requests: u32,
        mut from: Option<String>,
    ) -> Result<(Vec<Value>, Option<(Room, String)>, Option<String>)> {
        let chat = chat_id(room)?;
        let in_chat = members(room);
        let Some(joined) = self.reading(room).await? else {
            return Ok((Vec::new(), None, None));
        };

        // Newest first, as they come.
        let mut seen: Vec<Seen> = Vec::new();

        for _ in 0..requests {
            let mut options = MessagesOptions::backward();
            options.limit = PAGE.into();
            options.from = from.clone();
            let page = joined
                .messages(options)
                .await
                .map_err(|_| anyhow!(UNAVAILABLE))?;
            let is_empty = page.chunk.is_empty();
            seen.extend(page.chunk.iter().filter_map(Seen::of));
            from = page
                .end
                .filter(|end| !is_empty && Some(end) != from.as_ref());
            let messages = seen.iter().filter(|s| s.is_message()).count();
            if is_empty || from.is_none() || messages >= want as usize {
                break;
            }
        }
        let newest = seen.first().map(|s| s.id.clone());
        seen.reverse();

        self.inner.users_of(&in_chat).await;
        let account_of = |user: &str| -> Option<String> {
            let people = self.inner.people.lock().ok()?;
            // What someone who is not in the chat wrote is not shown.
            people
                .account_of
                .get(user)
                .filter(|a| in_chat.contains(a))
                .cloned()
        };
        let mut messages = listed(&seen, chat, &account_of);
        let extra = messages.len().saturating_sub(want as usize);
        messages.drain(..extra);
        Ok((messages, newest.map(|id| (joined, id)), from))
    }

    /// Not waited on by anything that matters: a receipt that fails is sent with the next page.
    async fn mark_read(&self, joined: &Room, newest: String) {
        let room_id = joined.room_id().to_string();
        let was_told = self
            .inner
            .read
            .lock()
            .is_ok_and(|read| read.get(&room_id) == Some(&newest));
        let Ok(event_id) = EventId::parse(&newest) else {
            return;
        };
        if was_told {
            return;
        }
        let sent =
            joined.send_single_receipt(ReceiptType::Read, ReceiptThread::Unthreaded, event_id);
        if sent.await.is_ok() {
            if let Ok(mut read) = self.inner.read.lock() {
                read.insert(room_id, newest);
            }
        }
    }

    /// Adds this reaction to a message, or takes it back where it is there. Reactions are
    /// readable to the server, here as on the web.
    pub async fn react(&self, room: &Value, event_id: &str, emoji: &str) -> Result<()> {
        const FAILED: &str = "The reaction could not be sent. Please try again.";
        if !REACTIONS.contains(&emoji) {
            bail!("That reaction is not available.");
        }
        let target = EventId::parse(event_id).map_err(|_| anyhow!("No such message."))?;
        let Some(joined) = self.reading(room).await? else {
            bail!(FAILED)
        };
        let own = joined.own_user_id().to_string();

        let options = RelationsOptions {
            limit: Some(100u32.into()),
            ..Default::default()
        };
        let related = joined
            .relations(target.clone(), options)
            .await
            .map_err(|_| anyhow!(FAILED))?;
        let mine = related
            .chunk
            .iter()
            .filter_map(Seen::of)
            .find(|seen| seen.sender == own && seen.annotation() == Some((event_id, emoji)));
        match mine {
            Some(old) => {
                let old = EventId::parse(&old.id).map_err(|_| anyhow!(FAILED))?;
                joined
                    .redact(&old, None, None)
                    .await
                    .map_err(|_| anyhow!(FAILED))?;
            }
            None => {
                let content = ReactionEventContent::new(Annotation::new(target, emoji.to_owned()));
                joined.send(content).await.map_err(|_| anyhow!(FAILED))?;
            }
        }
        Ok(())
    }

    /// Whether a file for this chat has to be sealed before it is uploaded. A new chat is made
    /// and encrypted by its first file as by its first words.
    pub async fn seals(&self, room: &Value) -> Result<bool> {
        let _one = self.inner.sending.lock().await;
        match self.ready(room).await {
            Ok(_) => Ok(true),
            Err(error) if error.is::<NotCarried>() => Ok(false),
            Err(error) => Err(error),
        }
    }

    /// Tells an encrypted chat of a file whose sealed bytes are uploaded. `file` is what the web
    /// calls a sealed reference: id, name, mime, size, chunk and key.
    pub async fn send_file(&self, room: &Value, file: &Value) -> Result<()> {
        let Some(sealed) = Sealed::of(file) else {
            bail!("That file can’t be sent.")
        };
        let _one = self.inner.sending.lock().await;
        let (joined, chat) = self.ready(room).await?;
        let content =
            json!({ "msgtype": "m.file", "body": sealed.name, SEALED_KEY: sealed.told() });
        joined
            .send_raw("m.room.message", content)
            .await
            .map_err(|_| anyhow!("The file could not be sent. Please try again."))?;
        self.notify(chat);
        Ok(())
    }

    /// Sends encrypted, or not at all. [`NotCarried`] where the chat is not encrypted and cannot
    /// be made so now; any other error where it is encrypted and the message could not go.
    pub async fn send(&self, room: &Value, text_body: &str) -> Result<()> {
        let _one = self.inner.sending.lock().await;
        let (joined, chat) = self.ready(room).await?;
        joined
            .send(RoomMessageEventContent::text_plain(text_body))
            .await
            .map_err(|_| anyhow!("The message could not be sent. Please try again."))?;
        self.notify(chat);
        Ok(())
    }

    /// As `send`, for words whose links are not to be shown as previews.
    pub async fn send_no_preview(&self, room: &Value, text_body: &str) -> Result<()> {
        let _one = self.inner.sending.lock().await;
        let (joined, chat) = self.ready(room).await?;
        let content = json!({ "msgtype": "m.text", "body": text_body, NO_PREVIEW: true });
        joined
            .send_raw("m.room.message", content)
            .await
            .map_err(|_| anyhow!("The message could not be sent. Please try again."))?;
        self.notify(chat);
        Ok(())
    }

    pub async fn persistent(&self) -> bool {
        self.inner.live.lock().await.persistent
    }

    /// The client itself, for what looks after the keys. It is replaced when a session ends, so
    /// it is asked for each time and not kept.
    pub(crate) async fn sdk(&self) -> Result<Client> {
        self.inner.client().await
    }

    /// Tells the others' devices. Not waited for: the message is sent.
    fn notify(&self, chat: &str) {
        let notify = self.inner.request(
            reqwest::Method::POST,
            &format!("/v1/chat/rooms/{chat}/notify"),
        );
        tokio::spawn(async move {
            let _ = notify.json(&json!({})).send().await;
        });
    }

    /// The Matrix room of a chat, which this device will encrypt for: made, filled and encrypted
    /// where it was not. Whoever calls holds `sending`.
    async fn ready<'a>(&self, room: &'a Value) -> Result<(Room, &'a str)> {
        let chat = chat_id(room)?;
        let in_chat = members(room);
        if in_chat.len() > GROUP_LIMIT {
            return Err(NotCarried(TOO_LARGE).into());
        }
        let client = self.inner.client().await?;
        let others: Vec<String> = in_chat
            .iter()
            .filter(|m| **m != self.inner.me)
            .cloned()
            .collect();
        let users = self.inner.users_of(&others).await;
        if users.len() != others.len() || users.is_empty() {
            return Err(unreachable_or(room, NOT_YET));
        }

        let (joined, is_new) = match text(room, "matrixRoomId") {
            Some(id) => (enter(&client, id).await, false),
            None => self.create(&client, room, chat, &users).await?,
        };
        let Some(joined) = joined else {
            return Err(unreachable_or(room, NOT_YET));
        };

        self.gather(&joined, room, &users).await?;
        // An invitation alone cannot deliver an encrypted key. The relay
        // joins the chat members when we confirm the existing room binding.
        if !is_new && !all_joined(&joined, &users).await {
            let linked = self
                .inner
                .set_matrix_room(chat, joined.room_id().as_str(), is_marked_encrypted(room))
                .await?;
            if linked != joined.room_id().as_str()
                || !until(async || all_joined(&joined, &users).await).await
            {
                return Err(unreachable_or(room, NOT_YET));
            }
        }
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
            let _ = self
                .inner
                .set_matrix_room(chat, joined.room_id().as_str(), true)
                .await;
        } else if !is_marked_encrypted(room) {
            let _ = self
                .inner
                .set_matrix_room(chat, joined.room_id().as_str(), true)
                .await;
        }

        // Asked again: only a room that this device will encrypt for is written to.
        if !is_encrypted(&joined).await {
            bail!(UNREACHABLE);
        }
        if users.len() > 1 {
            joined
                .sync_members()
                .await
                .map_err(|_| anyhow!(UNREACHABLE))?;
            if !all_joined(&joined, &users).await || !can_seal(&client, &users).await {
                bail!(NOT_YET)
            }
        }
        Ok((joined, chat))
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

        let made = client
            .create_room(request)
            .await
            .map_err(|_| anyhow!(UNAVAILABLE))?;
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
                    && matches!(
                        m.membership(),
                        MembershipState::Join | MembershipState::Invite
                    )
            })
        };
        for user in users.iter().filter(|u| !is_inside(u)) {
            // Refused when another has just invited them. What counts is who is in.
            let _ = joined.invite_user_by_id(user).await;
        }
        Ok(())
    }
}

/// What is used of an event.
struct Seen {
    id: String,
    kind: String,
    sender: String,
    at: i64,
    content: Value,
    /// Came encrypted and was opened here.
    is_opened: bool,
    /// Encrypted by a device of someone other than the named sender.
    is_foreign: bool,
}

impl Seen {
    /// None for what was taken back, and for what is not an event of a room.
    fn of(event: &TimelineEvent) -> Option<Self> {
        let raw: Value = serde_json::from_str(event.raw().json().get()).ok()?;
        if raw.pointer("/unsigned/redacted_because").is_some() {
            return None;
        }
        let info = event.encryption_info();
        Some(Self {
            id: text(&raw, "event_id")?.to_owned(),
            kind: text(&raw, "type")?.to_owned(),
            sender: text(&raw, "sender")?.to_owned(),
            at: raw.get("origin_server_ts")?.as_i64()?,
            content: raw.get("content")?.clone(),
            is_opened: info.is_some(),
            is_foreign: info.is_some_and(|i| {
                matches!(
                    i.verification_state,
                    VerificationState::Unverified(VerificationLevel::MismatchedSender)
                )
            }),
        })
    }

    fn is_message(&self) -> bool {
        matches!(self.kind.as_str(), "m.room.message" | "m.room.encrypted")
    }

    /// The message and the emoji of a reaction.
    fn annotation(&self) -> Option<(&str, &str)> {
        if self.kind != "m.reaction" {
            return None;
        }
        let relation = self.content.get("m.relates_to")?;
        Some((text(relation, "event_id")?, text(relation, "key")?))
    }
}

/// What an encrypted message says about a file. It comes from another person's device, so
/// anything that is not such a description is none.
struct Sealed {
    id: String,
    name: String,
    mime: String,
    size: u64,
    key: String,
}

impl Sealed {
    fn of(value: &Value) -> Option<Self> {
        let id = text(value, "id")?;
        let name = text(value, "name")?;
        let mime = text(value, "mime")?;
        let key = text(value, "key")?;
        let size = value.get("size")?.as_u64()?;
        let is_id = (1..=64).contains(&id.len())
            && id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'));
        let is_name = !name.is_empty() && name.encode_utf16().count() <= 300;
        // 32 bytes.
        let is_key = key.len() == 44
            && key.ends_with('=')
            && key[..43]
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '/'));
        let is_whole = value.get("chunk")?.as_u64()? == CHUNK_BYTES && size <= MAX_BYTES;
        if !(is_id && is_name && is_key && is_whole) || mime.encode_utf16().count() > 200 {
            return None;
        }
        Some(Self {
            id: id.to_owned(),
            name: name.to_owned(),
            mime: safe_mime(mime).to_owned(),
            size,
            key: key.to_owned(),
        })
    }

    /// As it goes into a message.
    fn told(&self) -> Value {
        json!({
            "id": self.id,
            "name": self.name,
            "mime": self.mime,
            "size": self.size,
            "chunk": CHUNK_BYTES,
            "key": self.key,
        })
    }

    /// As the web's messages carry it.
    fn shown(&self) -> Value {
        json!({
            "id": self.id,
            "name": self.name,
            "mime": self.mime,
            "size": self.size,
            "url": "",
            "sealed": { "key": self.key, "chunk": CHUNK_BYTES },
        })
    }
}

/// A type that may be shown as what it says it is. The sender says what the type is, and a page
/// or a drawing that carries script must never be opened as one.
fn safe_mime(mime: &str) -> &str {
    const SHOWN: [&str; 10] = [
        "image/png",
        "image/jpeg",
        "image/jpg",
        "image/gif",
        "image/webp",
        "image/avif",
        "video/mp4",
        "video/webm",
        "video/ogg",
        "video/quicktime",
    ];
    let is_audio = mime.strip_prefix("audio/").is_some_and(|kind| {
        !kind.is_empty()
            && kind
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '+' | '-'))
    });
    if SHOWN.contains(&mime) || is_audio {
        mime
    } else {
        "application/octet-stream"
    }
}

/// The messages among these events as the web shows them, with their reactions. Oldest first.
fn listed(seen: &[Seen], chat: &str, account_of: &impl Fn(&str) -> Option<String>) -> Vec<Value> {
    let mut reactions: HashMap<&str, BTreeMap<&str, BTreeSet<String>>> = HashMap::new();
    for event in seen {
        let (Some((target, emoji)), Some(by)) = (event.annotation(), account_of(&event.sender))
        else {
            continue;
        };
        reactions
            .entry(target)
            .or_default()
            .entry(emoji)
            .or_default()
            .insert(by);
    }

    seen.iter()
        .filter_map(|event| {
            let sender_id = account_of(&event.sender)?;
            let at = chrono::DateTime::from_timestamp_millis(event.at)?
                .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
            let (kind, body, file, is_encrypted) = match event.kind.as_str() {
                "m.room.encrypted" => ("text", UNREADABLE.to_owned(), None, true),
                "m.room.message" if event.is_foreign => ("text", FOREIGN.to_owned(), None, true),
                "m.room.message" => {
                    let body = text(&event.content, "body")?;
                    // A key that came readable has protected nothing: that is no sealed file.
                    let file = event
                        .content
                        .get(SEALED_KEY)
                        .filter(|_| event.is_opened)
                        .and_then(Sealed::of);
                    match file {
                        Some(file) => ("file", String::new(), Some(file.shown()), true),
                        None => ("text", body.to_owned(), None, event.is_opened),
                    }
                }
                _ => return None,
            };
            let on_this: Vec<Value> = reactions
                .get(event.id.as_str())
                .into_iter()
                .flatten()
                .map(|(emoji, by)| json!({ "emoji": emoji, "by": by }))
                .collect();
            Some(json!({
                "id": event.id,
                "roomId": chat,
                "senderId": sender_id,
                "at": at,
                "text": body,
                "kind": kind,
                "file": file,
                "reactions": on_this,
                "noPreview": event.content.get(NO_PREVIEW).and_then(Value::as_bool) == Some(true),
                "isEncrypted": is_encrypted,
                "locked":event.kind=="m.room.encrypted",
            }))
        })
        .collect()
}
