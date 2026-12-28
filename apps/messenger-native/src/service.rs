mod files;
pub mod glance;
mod keys;
mod shared;
mod stream;
use crate::matrix::Matrix;
use anyhow::{anyhow, ensure, Result};
use reqwest::{cookie::Jar, Client, Method};
use serde_json::{json, Value as V};
use std::path::PathBuf;
use std::{
    sync::{mpsc, Arc},
    time::Duration,
};

pub const BASE: &str = "https://www.dayflow.my";
pub fn s<'a>(v: &'a V, key: &str) -> &'a str {
    v[key].as_str().unwrap_or_default()
}
pub fn list(v: &V) -> Vec<V> {
    v.as_array().cloned().unwrap_or_default()
}
pub enum Command {
    Focus(bool),
    Thumbnails(String, Vec<V>),
    Shared(String, uuid::Uuid, Option<String>),
    Keys(&'static str, String),
    Exchange(String, String),
    Create(Vec<String>, String),
    Select(String),
    Send(String, String),
    Upload(String, PathBuf, Arc<std::sync::atomic::AtomicBool>),
    Get(String, V, Option<PathBuf>),
    React(String, V, String),
    More(String),
    Invite(String, Vec<String>, String, bool),
    Quiet(String, String),
    Preview(String),
    Dial(String, bool),
    Decline(String),
    Leave(String),
    Control(crate::call::Control),
    Ring(String, String),
    Logout,
    Refresh,
    GlanceStatus,
    /// A question for Glance and what is sent with it, or nothing to stop the reply under way.
    GlanceAsk(Option<(u64, V)>),
    GlanceDecide(String, u64, bool),
}
#[derive(Clone)]
pub enum Event {
    Keys(V),
    Approval,
    Thumbnail(String, String, iced::widget::image::Handle),
    Shared(uuid::Uuid, Vec<V>, Option<String>, bool, bool),
    Live(V),
    Media(String, V, Arc<Vec<u8>>),
    Uploaded(String, PathBuf),
    Progress(f32),
    Done(String),
    Preview(String, V),
    Connected(String, crate::call::Shared),
    Left(String, bool),
    Login,
    Directory(V, Vec<V>),
    Selected(String),
    RelayHistory(String, Vec<V>),
    History(String, Vec<V>),
    Sent(String, String),
    Error(String),
    Notice(String),
    Glance(V),
}
pub struct Worker {
    pub tx: tokio::sync::mpsc::UnboundedSender<Command>,
    pub rx: mpsc::Receiver<Event>,
}
pub fn spawn() -> Worker {
    let (tx, mut commands) = tokio::sync::mpsc::unbounded_channel();
    let (events, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(3)
            .enable_all()
            .build()
            .unwrap();
        tokio::task::LocalSet::new().block_on(&runtime, async move {
            let mut api = Api::new(BASE, events);
            api.resume().await;
            loop {
                let next = tokio::time::timeout(Duration::from_secs(4), commands.recv()).await;
                let cmd = match next {
                    Ok(None) => break,
                    Ok(Some(c)) => c,
                    Err(_) => Command::Refresh,
                };
                let background = matches!(cmd, Command::Refresh);
                if let Err(e) = api.run(cmd).await {
                    api.emit(if background {
                        Event::Notice(e.to_string())
                    } else {
                        Event::Error(e.to_string())
                    });
                }
            }
        });
    });
    Worker { tx, rx }
}
struct Api {
    focused: bool,
    keys: keys::Keys,
    base: String,
    http: Client,
    jar: Arc<Jar>,
    events: mpsc::Sender<Event>,
    session: Option<crate::call::Session>,
    token: String,
    limit: u32,
    stream: Option<stream::Stream>,
    asking: Option<stream::Stream>,
    hub: glance::Hub,
    scan: Option<stream::Stream>,
    thumbnails: Option<stream::Stream>,
    matrix: Option<Matrix>,
    rooms: Vec<V>,
    active: String,
    store: Option<keyring::Entry>,
    last_read: Option<(String, u64)>,
}
impl Api {
    fn room(&self, id: &str) -> Result<V> {
        self.rooms
            .iter()
            .find(|r| r["id"] == id)
            .cloned()
            .ok_or(anyhow!("Open the conversation again."))
    }

    fn new(base: &str, events: mpsc::Sender<Event>) -> Self {
        let jar = Arc::new(Jar::default());
        let mut headers = reqwest::header::HeaderMap::new();
        headers.insert(reqwest::header::ORIGIN, base.parse().unwrap());
        let http = Client::builder()
            .cookie_provider(jar.clone())
            .default_headers(headers)
            .user_agent(concat!("DayFlow Messenger/", env!("CARGO_PKG_VERSION")))
            .timeout(Duration::from_secs(25))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap();
        Self {
            focused: true,
            base: base.into(),
            http,
            jar,
            events,
            session: None,
            token: String::new(),
            limit: 50,
            stream: None,
            asking: None,
            hub: Default::default(),
            scan: None,
            thumbnails: None,
            matrix: None,
            keys: Default::default(),
            rooms: vec![],
            active: String::new(),
            last_read: None,
            store: if base == BASE {
                keyring::Entry::new("my.dayflow.messenger.native", "relay-session").ok()
            } else {
                None
            },
        }
    }
    fn emit(&self, event: Event) {
        let _ = self.events.send(event);
    }
    async fn resume(&mut self) {
        if let Some(cookie) = self.store.as_ref().and_then(|k| k.get_password().ok()) {
            self.jar
                .add_cookie_str(&cookie, &self.base.parse().unwrap());
            if self.renew().await.is_ok() {
                return;
            }
        }
        self.emit(Event::Login)
    }
    async fn fetch(&self, path: &str, body: &V) -> Result<reqwest::Response> {
        let mut r = self.http.request(
            if body.is_null() {
                Method::GET
            } else {
                Method::POST
            },
            format!("{}/v1/{}", self.base, path),
        );
        if !self.token.is_empty() {
            r = r.bearer_auth(&self.token)
        }
        if body.is_object() {
            r = r.json(body)
        }
        r.send()
            .await
            .map_err(|_| anyhow!("Could not reach DayFlow. Check your connection."))
    }
    async fn parse(&self, r: reqwest::Response) -> Result<V> {
        let status = r.status();
        if status.is_success() {
            if let Some(k) = &self.store {
                if let Some(c) = r
                    .cookies()
                    .find(|c| c.name() == "df_refresh" && !c.value().is_empty())
                {
                    let _ = k.set_password(&format!(
                        "df_refresh={}; Path=/v1/auth; Secure; HttpOnly",
                        c.value()
                    ));
                }
            }
        }
        let v = r.json::<V>().await.unwrap_or_default();
        ensure!(
            status.is_success(),
            "{}",
            v["error"]["message"]
                .as_str()
                .or_else(|| v["message"].as_str())
                .unwrap_or("DayFlow could not complete that request. Please try again.")
        );
        Ok(v)
    }
    async fn renew(&mut self) -> Result<()> {
        let r = self.fetch("auth/refresh", &V::Bool(true)).await?;
        if r.status() == 401 {
            self.clear();
        }
        let v = self.parse(r).await?;
        self.auth(v).await
    }
    async fn auth(&mut self, v: V) -> Result<()> {
        self.token = s(&v, "accessToken").into();
        ensure!(!self.token.is_empty(), "Please sign in again.");
        ensure!(
            v["deviceStatus"] == "approved",
            "Approve this browser first."
        );
        self.follow();
        if let Some(m) = &self.matrix {
            m.refresh(self.token.clone()).await
        }
        Ok(())
    }
    async fn call(&mut self, path: &str, body: V) -> Result<V> {
        let mut r = self.fetch(path, &body).await?;
        if r.status() == 401 && !self.token.is_empty() {
            self.renew().await?;
            r = self.fetch(path, &body).await?;
        }
        self.parse(r).await
    }
    fn clear(&mut self) {
        if let Some(k) = &self.store {
            let _ = k.delete_credential();
        }
        *self = Self::new(&self.base, self.events.clone());
        self.emit(Event::Login)
    }
    async fn run(&mut self, cmd: Command) -> Result<()> {
        let quiet = matches!(&cmd, Command::Quiet(..));
        match cmd {
            Command::Thumbnails(id, files) => {
                if id == self.active {
                    self.thumbnails(id, files);
                }
                return Ok(());
            }
            Command::Shared(id, request, cursor) => {
                self.shared(id, request, cursor).await;
                return Ok(());
            }
            Command::GlanceStatus => {
                self.glance_status();
                return Ok(());
            }
            Command::GlanceAsk(ask) => {
                self.glance_ask(ask);
                return Ok(());
            }
            Command::GlanceDecide(id, version, approve) => {
                self.glance_decide(id, version, approve);
                return Ok(());
            }
            Command::Focus(focused) => {
                self.focused = focused;
                if !focused || self.token.is_empty() {
                    return Ok(());
                }
            }
            Command::Keys(action, input) => {
                let sdk = self
                    .matrix
                    .as_ref()
                    .ok_or(anyhow!("Encrypted messaging unavailable."))?
                    .sdk()
                    .await?;
                let result = self.keys.run(&sdk, action, &input).await.map_err(|_| {
                    anyhow!(if action == "recover" {
                        "Could not restore. Check your recovery key and connection."
                    } else {
                        "Unable to complete this step. Check the other device and try again."
                    })
                })?;
                self.emit(Event::Keys(result));
                return Ok(());
            }
            Command::More(id) => {
                if id != self.active {
                    return Ok(());
                }
                self.limit = (self.limit + 50).min(2000);
            }
            Command::Preview(url) => {
                let request = self
                    .http
                    .get(format!("{}/v1/chat/preview", self.base))
                    .query(&[("url", &url)])
                    .bearer_auth(&self.token);
                if let Ok(r) = request.send().await {
                    if let Ok(v) = r.json::<V>().await {
                        self.emit(Event::Preview(url, v["preview"].clone()));
                    }
                }
                return Ok(());
            }
            Command::Get(id, file, dest) => {
                if let Some(path) = dest {
                    self.save(&id, &file, path).await?;
                    self.emit(Event::Done("Saved attachment".into()))
                } else {
                    let bytes = self.download(&id, &file).await?;
                    self.emit(Event::Media(id, file, Arc::new(bytes)))
                }
                return Ok(());
            }
            Command::Upload(id, path, cancel) => {
                tokio::select! {
                    r=self.upload(&id,&path)=>r?,
                    _=async{while !cancel.load(std::sync::atomic::Ordering::Relaxed){tokio::time::sleep(Duration::from_millis(100)).await}}=>anyhow::bail!("Upload cancelled.")
                }
                self.emit(Event::Uploaded(id, path))
            }
            Command::React(id, event, emoji) => {
                if let Some(num) = event.as_u64() {
                    self.call(
                        &format!("chat/rooms/{id}/messages/{num}/reactions"),
                        json!({"emoji":emoji}),
                    )
                    .await?;
                } else {
                    let room = self.room(&id)?;
                    self.matrix
                        .as_ref()
                        .ok_or(anyhow!("Chat unavailable"))?
                        .react(&room, event.as_str().unwrap_or_default(), &emoji)
                        .await?;
                }
            }
            Command::Invite(mut id, mut members, title, post) => {
                let room = self.room(&id)?;
                if !members.is_empty() {
                    if room["isGroup"] == true {
                        self.call(
                            &format!("chat/rooms/{id}/members"),
                            json!({"members":members}),
                        )
                        .await?;
                    } else {
                        let people = self.call("chat/people", V::Null).await?;
                        for m in list(&room["members"]) {
                            if m != people["me"] {
                                members.push(m.as_str().unwrap_or_default().into())
                            }
                        }
                        let v = self
                            .call("chat/rooms", json!({"members":members,"title":title}))
                            .await?;
                        id = s(&v["room"], "id").into();
                    }
                }
                if post {
                    self.call(&format!("chat/rooms/{id}/invite-card"),json!({"title":title,"video":true,"clientId":uuid::Uuid::new_v4().to_string()})).await?;
                }
                self.active = id.clone();
                self.emit(Event::Selected(id));
            }
            Command::Dial(id, video) => {
                ensure!(self.session.is_none(), "Leave the current call first.");
                let info = self
                    .call(&format!("chat/rooms/{id}/call"), json!({"video":video}))
                    .await?;
                self.session = Some(crate::call::Session::start(
                    id,
                    s(&info, "url").into(),
                    s(&info, "token").into(),
                    video,
                    self.events.clone(),
                )?);
                return Ok(());
            }
            Command::Control(c) => {
                if let Some(session) = &self.session {
                    let _ = session.control.send(c);
                }
                return Ok(());
            }
            Command::Decline(id) => {
                self.call(&format!("chat/rooms/{id}/call/decline"), json!({}))
                    .await?;
                return Ok(());
            }
            Command::Ring(id, who) => {
                self.call(
                    &format!("chat/rooms/{id}/call/invite"),
                    json!({"accountId":who}),
                )
                .await?;
                return Ok(());
            }
            Command::Leave(id) => {
                if self.session.as_ref().is_some_and(|s| s.id == id) {
                    self.session = None;
                    self.call(&format!("chat/rooms/{id}/call/leave"), json!({}))
                        .await?;
                }
                return Ok(());
            }
            Command::Logout => {
                if let Some(session) = self.session.take() {
                    let _ = session.control.send(crate::call::Control::End);
                    let _ = self
                        .call(&format!("chat/rooms/{}/call/leave", session.id), json!({}))
                        .await;
                }
                let _ = self.fetch("auth/logout", &V::Bool(true)).await;
                self.clear();
                return Ok(());
            }
            Command::Exchange(code, verifier) => {
                let v = self
                    .call(
                        "auth/desktop/exchange",
                        json!({"code":code,"verifier":verifier}),
                    )
                    .await?;
                self.auth(v).await?;
            }
            Command::Create(members, title) => {
                let mut j = json!({"members":members});
                if !title.trim().is_empty() {
                    j["title"] = json!(title.trim());
                }
                let v = self.call("chat/rooms", j).await?;
                self.active = s(&v["room"], "id").into();
                self.emit(Event::Selected(self.active.clone()));
            }
            Command::Select(id) => {
                self.scan = None;
                self.thumbnails = None;
                self.limit = 50;
                self.active = id;
            }
            Command::Quiet(id, text) | Command::Send(id, text) => {
                let room = self
                    .rooms
                    .iter()
                    .find(|r| r["id"] == id)
                    .ok_or(anyhow!("Open the conversation again."))?
                    .clone();
                if let Some(m) = &self.matrix {
                    if quiet {
                        m.send_no_preview(&room, &text).await?
                    } else {
                        m.send(&room, &text).await?
                    }
                } else {
                    ensure!(
                        room["encrypted"] != true
                            && room["matrixRoomId"].is_null()
                            && room["_relay"] == true,
                        "Encrypted messaging is reconnecting."
                    );
                    self.call(
                        &format!("chat/rooms/{id}/messages"),
                        json!({"text":text,"noPreview":quiet,"clientId":uuid::Uuid::new_v4().to_string()}),
                    )
                    .await?;
                }
                self.emit(Event::Sent(id, text));
            }
            Command::Refresh => {}
        }
        if self.token.is_empty() {
            return Ok(());
        }
        let mut people = self.call("chat/people", V::Null).await?;
        let mut rooms = list(&self.call("chat/rooms", V::Null).await?["rooms"]);
        if people["transport"] == "matrix" {
            if self.matrix.is_none() {
                self.matrix = Some(
                    Matrix::connect(
                        self.http.clone(),
                        self.base.clone(),
                        self.token.clone(),
                        s(&people, "me").into(),
                    )
                    .await?,
                );
                let sdk = self.matrix.as_ref().unwrap().sdk().await?;
                self.keys.listen(&sdk, self.events.clone());
            }
        } else if people["transport"].is_null()
            && people["encryption"] != true
            && self.matrix.is_none()
        {
            for r in &mut rooms {
                r["_relay"] = json!(true);
            }
        }
        if let Some(m) = &self.matrix {
            let sdk = m.sdk().await?;
            people["_temporary"] = json!(!m.persistent().await);
            people["_backup"] = json!(sdk.encryption().backups().are_enabled().await);
            // Fill in previously read chats incrementally, including after a key restore.
            let mut previews = 3;
            for room in &mut rooms {
                if let Ok(id) = matrix_sdk::ruma::RoomId::parse(s(room, "matrixRoomId")) {
                    if let Some(joined) = sdk.get_room(&id) {
                        let count = joined
                            .num_unread_messages()
                            .max(joined.unread_notification_counts().notification_count);
                        let previous = self.rooms.iter().find(|r| r["id"] == room["id"]);
                        if let Some(old) = previous {
                            room["_latest"] = old["_latest"].clone();
                            room["_previewBackup"] = old["_previewBackup"].clone();
                        }
                        let unread_changed =
                            count > 0 && previous.is_none_or(|r| r["_count"] != count);
                        if unread_changed
                            || (previews > 0 && room["_previewBackup"] != people["_backup"])
                        {
                            previews -= 1;
                            if let Ok(messages) = m.messages(room).await {
                                room["_previewBackup"] = people["_backup"].clone();
                                if let Some(last) = messages.last() {
                                    room["_latest"] = last.clone();
                                }
                            }
                        }
                        if s(&room["_latest"], "at") > s(&room["last"], "at") {
                            room["last"] = room["_latest"].clone();
                        }
                        room["_count"] = json!(count);
                        if !self.focused || room["id"] != self.active {
                            room["unread"] = json!(room["unread"].as_u64().unwrap_or(0) + count);
                        }
                    }
                }
            }
            rooms.sort_by(|a, b| s(&b["last"], "at").cmp(s(&a["last"], "at")));
        }
        self.rooms = rooms;
        people["_focused"] = json!(self.focused);
        self.emit(Event::Directory(people, self.rooms.clone()));
        // Background notifications use the newest item above. Keep loaded pages
        // intact and defer receipts and full history refresh until focus returns.
        if !self.focused {
            return Ok(());
        }
        let id = self.active.clone();
        if let Some(room) = self.rooms.iter().find(|r| r["id"] == id).cloned() {
            let mut history = list(
                &self
                    .call(&format!("chat/rooms/{id}/messages"), V::Null)
                    .await?["messages"],
            );
            while history.len() >= 50 && history.len() < (self.limit as usize) {
                let Some(before) = history.first().and_then(|m| m["id"].as_u64()) else {
                    break;
                };
                let mut earlier = list(
                    &self
                        .call(
                            &format!("chat/rooms/{id}/messages?before={before}"),
                            V::Null,
                        )
                        .await?["messages"],
                );
                let len = earlier.len();
                earlier.append(&mut history);
                history = earlier;
                if len < 50 {
                    break;
                }
            }
            if let Some(num) = history.last().and_then(|v| v["id"].as_u64()) {
                if self.last_read != Some((id.clone(), num)) {
                    self.call(&format!("chat/rooms/{id}/read"), json!({"id":num}))
                        .await?;
                    self.last_read = Some((id.clone(), num));
                }
            }
            if let Some(m) = &self.matrix {
                if room["matrixRoomId"].is_string() {
                    match m.history(&room, self.limit).await {
                        Ok(items) => history.extend(items),
                        Err(err) => {
                            self.emit(Event::RelayHistory(id, history));
                            return Err(err);
                        }
                    }
                }
            }
            history.sort_by(|a, b| s(a, "at").cmp(s(b, "at")));
            self.emit(Event::History(id, history));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;
