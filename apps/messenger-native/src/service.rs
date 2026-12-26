use crate::matrix::Matrix;
use anyhow::{anyhow, ensure, Result};
use reqwest::{cookie::Jar, Client, Method};
use serde_json::{json, Value as V};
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
    Exchange(String, String),
    Create(Vec<String>, String),
    Select(String),
    Send(String, String),
    Logout,
    Refresh,
}
#[derive(Clone)]
pub enum Event {
    Login,
    Directory(V, Vec<V>),
    Selected(String),
    History(String, Vec<V>),
    Sent(String, String),
    Error(String),
    Notice(String),
}
pub struct Worker {
    pub tx: tokio::sync::mpsc::UnboundedSender<Command>,
    pub rx: mpsc::Receiver<Event>,
}
pub fn spawn() -> Worker {
    let (tx, mut commands) = tokio::sync::mpsc::unbounded_channel();
    let (events, rx) = mpsc::channel();
    std::thread::spawn(move || {
        tokio::runtime::Builder::new_multi_thread()
            .worker_threads(3)
            .enable_all()
            .build()
            .unwrap()
            .block_on(async move {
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
    base: String,
    http: Client,
    jar: Arc<Jar>,
    events: mpsc::Sender<Event>,
    token: String,
    matrix: Option<Matrix>,
    rooms: Vec<V>,
    active: String,
    store: Option<keyring::Entry>,
    last_read: Option<(String, u64)>,
}
impl Api {
    fn new(base: &str, events: mpsc::Sender<Event>) -> Self {
        let jar = Arc::new(Jar::default());
        let mut headers = reqwest::header::HeaderMap::new();
        headers.insert(reqwest::header::ORIGIN, base.parse().unwrap());
        let http = Client::builder()
            .cookie_provider(jar.clone())
            .default_headers(headers)
            .user_agent("DayFlow Messenger/0.2.0")
            .timeout(Duration::from_secs(25))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap();
        Self {
            base: base.into(),
            http,
            jar,
            events,
            token: String::new(),
            matrix: None,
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
        match cmd {
            Command::Logout => {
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
                self.active = id;
            }
            Command::Send(id, text) => {
                let room = self
                    .rooms
                    .iter()
                    .find(|r| r["id"] == id)
                    .ok_or(anyhow!("Open the conversation again."))?
                    .clone();
                if let Some(m) = &self.matrix {
                    m.send(&room, &text).await?
                } else {
                    ensure!(
                        room["encrypted"] != true
                            && room["matrixRoomId"].is_null()
                            && room["_relay"] == true,
                        "Encrypted messaging is reconnecting."
                    );
                    self.call(
                        &format!("chat/rooms/{id}/messages"),
                        json!({"text":text,"clientId":uuid::Uuid::new_v4().to_string()}),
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
        let people = self.call("chat/people", V::Null).await?;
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
            }
        } else if people["transport"].is_null()
            && people["encryption"] != true
            && self.matrix.is_none()
        {
            for r in &mut rooms {
                r["_relay"] = json!(true);
            }
        }
        self.rooms = rooms;
        self.emit(Event::Directory(people, self.rooms.clone()));
        let id = self.active.clone();
        if let Some(room) = self.rooms.iter().find(|r| r["id"] == id).cloned() {
            let mut history = list(
                &self
                    .call(&format!("chat/rooms/{id}/messages"), V::Null)
                    .await?["messages"],
            );
            if let Some(num) = history.last().and_then(|v| v["id"].as_u64()) {
                if self.last_read != Some((id.clone(), num)) {
                    self.call(&format!("chat/rooms/{id}/read"), json!({"id":num}))
                        .await?;
                    self.last_read = Some((id.clone(), num));
                }
            }
            if let Some(m) = &self.matrix {
                if room["matrixRoomId"].is_string() {
                    history.extend(m.messages(&room).await?);
                }
            }
            history.sort_by(|a, b| s(a, "at").cmp(s(b, "at")));
            self.emit(Event::History(id, history));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "requires the disposable DayFlow Matrix stack with the approved-browser test driver"]
    async fn encrypted_desktop() -> Result<()> {
        let base = "http://127.0.0.1:24173";
        let (tx, rx) = mpsc::channel();
        let mut api = Api::new(base, tx);
        let (url, listener) = crate::browser::begin(base).await?;
        std::fs::write(std::env::var("DAYFLOW_TEST_URL_FILE")?, url)?;
        let (code, verifier) = listener.wait().await?;
        api.run(Command::Exchange(code, verifier)).await?;
        let people = rx
            .try_iter()
            .find_map(|e| {
                if let Event::Directory(v, _) = e {
                    Some(v)
                } else {
                    None
                }
            })
            .unwrap();
        let id = list(&people["people"])
            .into_iter()
            .find(|p| p["name"] == "alice")
            .unwrap()["id"]
            .clone();
        api.run(Command::Create(
            vec![id.as_str().unwrap().into()],
            String::new(),
        ))
        .await?;
        tokio::time::sleep(Duration::from_secs(5)).await;
        api.run(Command::Send(api.active.clone(), "Hello from Linux".into()))
            .await?;
        ensure!(
            api.rooms
                .iter()
                .any(|r| r["id"] == api.active && r["encrypted"] == true),
            "Room not encrypted"
        );
        for _ in 0..16 {
            api.run(Command::Refresh).await?;
            for e in rx.try_iter() {
                if let Event::History(_, lines) = e {
                    if lines
                        .iter()
                        .any(|m| m["text"] == "See you at six" && m["isEncrypted"] == true)
                    {
                        api.run(Command::Logout).await?;
                        return Ok(());
                    }
                }
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
        anyhow::bail!("No encrypted reply")
    }
}
