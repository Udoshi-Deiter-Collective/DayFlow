#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]
mod browser;
mod demo;
mod design;
mod matrix;
mod service;
mod view;
use design::*;
use iced::{
    widget::{scrollable, text_input},
    window, *,
};
use serde_json::{json, Value as V};
use service::{list, s, Command, Event, Worker};
use std::collections::HashMap;
type El = Element<'static, Msg>;
const LOGO: &[u8] = include_bytes!("../assets/logo.png");
fn main() -> iced::Result {
    iced::application("DayFlow Messenger", App::update, App::view)
        .subscription(|_| {
            Subscription::batch([
                time::every(std::time::Duration::from_millis(180)).map(|_| Msg::Poll),
                window::resize_events().map(|(_, size)| Msg::Width(size.width)),
                keyboard::on_key_press(|key, m| match key.as_ref() {
                    keyboard::Key::Character("k") if m.command() => Some(Msg::Find),
                    keyboard::Key::Named(keyboard::key::Named::Escape) => Some(Msg::Close),
                    _ => None,
                }),
            ])
        })
        .theme(|a| if a.dark { Theme::Dark } else { Theme::Light })
        .font(include_bytes!("../assets/source-sans-3-400.ttf").as_slice())
        .font(include_bytes!("../assets/source-sans-3-600.ttf").as_slice())
        .default_font(FONT)
        .window(window::Settings {
            size: Size::new(1280., 820.),
            min_size: Some(Size::new(740., 540.)),
            icon: window::icon::from_file_data(LOGO, None).ok(),
            ..Default::default()
        })
        .run_with(|| {
            (
                App::new(std::env::args().any(|a| a == "--demo")),
                Task::none(),
            )
        })
}
#[derive(Clone, PartialEq)]
enum Screen {
    Loading,
    Login,
    Inbox,
    New,
    Account,
}
#[derive(Clone)]
enum Msg {
    Poll,
    Width(f32),
    Find,
    Theme,
    Sound,
    Browser,
    Callback(u64, std::result::Result<(String, String), String>),
    Cancel,
    Logout,
    Search(String),
    Filter(u8),
    Select(String),
    Draft(String),
    Send,
    Shared,
    Tab(u8),
    New,
    ToggleDirect(String),
    Toggle(String),
    Group(String),
    Create,
    Close,
    Account,
    Copy(String),
    Retry,
}
impl std::fmt::Debug for Msg {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str("Messenger action")
    }
}
struct App {
    worker: Option<Worker>,
    screen: Screen,
    wide: bool,
    dark: bool,
    sound: bool,
    shared: bool,
    tab: u8,
    attempt: u64,
    error: String,
    busy: bool,
    sending: bool,
    directory: V,
    rooms: Vec<V>,
    history: HashMap<String, Vec<V>>,
    active: String,
    drafts: HashMap<String, String>,
    search: String,
    filter: u8,
    chosen: Vec<String>,
    group: String,
}
fn alert() {
    std::thread::spawn(|| {
        use rodio::*;
        let data: &[u8] = if rand::random::<f64>() < 0.05 {
            include_bytes!("../assets/dayflow-alert.mp3")
        } else {
            include_bytes!("../assets/message.mp3")
        };
        if let Ok((_guard, h)) = OutputStream::try_default() {
            if let Ok(sink) = h.play_once(std::io::Cursor::new(data)) {
                sink.sleep_until_end()
            }
        }
    });
}
fn bottom() -> Task<Msg> {
    scrollable::snap_to(
        scrollable::Id::new("history"),
        scrollable::RelativeOffset::END,
    )
}
impl App {
    fn new(demo: bool) -> Self {
        let mut app = Self {
            worker: if demo { None } else { Some(service::spawn()) },
            screen: Screen::Loading,
            wide: true,
            dark: true,
            sound: true,
            shared: true,
            tab: 0,
            attempt: 0,
            error: String::new(),
            busy: false,
            sending: false,
            directory: V::Null,
            rooms: vec![],
            history: HashMap::new(),
            active: String::new(),
            drafts: HashMap::new(),
            search: String::new(),
            filter: 0,
            chosen: vec![],
            group: String::new(),
        };
        if demo {
            demo::load(&mut app)
        }
        app
    }
    fn command(&self, c: Command) {
        if let Some(w) = &self.worker {
            let _ = w.tx.send(c);
        }
    }
    fn receive(&mut self, event: Event) -> Task<Msg> {
        match event {
            Event::Login => {
                self.directory = V::Null;
                self.rooms.clear();
                self.history.clear();
                self.drafts.clear();
                self.active.clear();
                self.error.clear();
                self.busy = false;
                self.sending = false;
                self.screen = Screen::Login;
                return Task::none();
            }
            Event::Directory(dir, rooms) => {
                if self.directory.is_null() {
                    self.screen = Screen::Inbox;
                    self.busy = false;
                    self.error.clear();
                }
                if self.sound
                    && !self.directory.is_null()
                    && rooms.iter().any(|r| {
                        let unread = r["unread"].as_u64().unwrap_or(0);
                        unread > 0
                            && r["id"] != self.active
                            && r["last"]["senderId"] != dir["me"]
                            && unread
                                > self
                                    .rooms
                                    .iter()
                                    .find(|o| o["id"] == r["id"])
                                    .and_then(|o| o["unread"].as_u64())
                                    .unwrap_or_default()
                    })
                {
                    alert()
                }
                self.directory = dir;
                self.rooms = rooms;
            }
            Event::Selected(id) => {
                self.busy = false;
                self.active = id;
                self.screen = Screen::Inbox;
                self.search.clear();
                self.filter = 0;
                return text_input::focus("draft");
            }
            Event::Sent(id, body) => {
                self.sending = false;
                if self.drafts.get(&id).is_some_and(|d| d.trim() == body) {
                    self.drafts.remove(&id);
                }
            }
            Event::History(id, lines) => {
                let old = self.history.insert(id.clone(), lines);
                let latest = self.history[&id].last();
                if id == self.active
                    && old.as_ref().and_then(|v| v.last()).map(|v| &v["id"])
                        != latest.map(|v| &v["id"])
                {
                    if self.sound
                        && old.is_some()
                        && latest.is_some_and(|v| v["senderId"] != self.directory["me"])
                    {
                        alert()
                    }
                    return bottom();
                }
            }
            Event::Notice(e) => {
                self.error = e;
                self.busy = false;
            }
            Event::Error(e) => {
                if self.directory.is_null() {
                    self.screen = Screen::Login;
                }
                self.sending = false;
                self.busy = false;
                self.error = e;
            }
        }
        Task::none()
    }
    fn update(&mut self, m: Msg) -> Task<Msg> {
        match m {
            Msg::Poll => {
                let events: Vec<_> = self.worker.iter().flat_map(|w| w.rx.try_iter()).collect();
                return Task::batch(
                    events
                        .into_iter()
                        .map(|e| self.receive(e))
                        .collect::<Vec<_>>(),
                );
            }
            Msg::Width(w) => self.wide = w >= 1090.,
            Msg::Find => return text_input::focus("search"),
            Msg::Theme => self.dark = !self.dark,
            Msg::Sound => self.sound = !self.sound,
            Msg::Browser if !self.busy => {
                self.error.clear();
                self.busy = true;
                self.attempt += 1;
                let attempt = self.attempt;
                return Task::perform(browser::start(), move |r| {
                    Msg::Callback(attempt, r.map_err(|e| e.to_string()))
                });
            }
            Msg::Cancel => {
                self.attempt += 1;
                self.busy = false;
            }
            Msg::Callback(n, r) if n == self.attempt => match r {
                Ok((code, verifier)) => {
                    self.screen = Screen::Loading;
                    self.command(Command::Exchange(code, verifier))
                }
                Err(e) => {
                    self.error = e;
                    self.busy = false;
                }
            },
            Msg::Logout => {
                if self.worker.is_none() {
                    *self = Self::new(false)
                } else {
                    self.command(Command::Logout);
                    self.screen = Screen::Loading;
                }
            }
            Msg::Search(v) => self.search = v,
            Msg::Filter(n) => self.filter = n,
            Msg::Select(id) => {
                self.error.clear();
                self.active = id.clone();
                self.screen = Screen::Inbox;
                if self.worker.is_none() {
                    if let Some(r) = self.rooms.iter_mut().find(|r| r["id"] == id) {
                        r["unread"] = json!(0)
                    }
                }
                self.command(Command::Select(id));
                return Task::batch([bottom(), text_input::focus("draft")]);
            }
            Msg::Draft(v) => {
                self.drafts.insert(self.active.clone(), v);
            }
            Msg::Send if !self.sending => {
                let id = self.active.clone();
                let body = self
                    .drafts
                    .get(&id)
                    .map(|v| v.trim())
                    .unwrap_or_default()
                    .to_owned();
                if !body.is_empty() && !id.is_empty() {
                    self.error.clear();
                    if self.worker.is_none() {
                        let line = json!({"text":body,"senderId":"you","at":chrono::Utc::now().to_rfc3339()});
                        self.history
                            .entry(id.clone())
                            .or_default()
                            .push(line.clone());
                        if let Some(r) = self.rooms.iter_mut().find(|r| r["id"] == id) {
                            r["last"] = line
                        }
                        self.drafts.remove(&id);
                        return bottom();
                    }
                    self.sending = true;
                    self.command(Command::Send(id, body));
                }
            }
            Msg::Shared => self.shared = !self.shared,
            Msg::Tab(n) => self.tab = n,
            Msg::New => {
                self.chosen.clear();
                self.group.clear();
                self.screen = Screen::New;
            }
            Msg::ToggleDirect(id) => {
                self.chosen = vec![id];
                self.group.clear();
                return self.update(Msg::Create);
            }
            Msg::Toggle(id) => {
                if self.chosen.contains(&id) {
                    self.chosen.retain(|v| v != &id)
                } else {
                    self.chosen.push(id)
                }
            }
            Msg::Group(v) => self.group = v,
            Msg::Create if !self.chosen.is_empty() && !self.busy => {
                if self.chosen.len() == 1 {
                    if let Some(r) = self.rooms.iter().find(|r| {
                        r["isGroup"] != true
                            && list(&r["members"]).iter().any(|m| m == &self.chosen[0])
                            && list(&r["members"]).len() <= 2
                    }) {
                        return self.update(Msg::Select(s(r, "id").into()));
                    }
                }
                if self.worker.is_none() {
                    let id = uuid::Uuid::new_v4().to_string();
                    self.rooms.insert(0,json!({"id":id,"members":self.chosen,"title":self.group,"isGroup":self.chosen.len()>1}));
                    return self.update(Msg::Select(id));
                }
                self.busy = true;
                self.command(Command::Create(self.chosen.clone(), self.group.clone()));
            }
            Msg::Close => {
                self.error.clear();
                if self.directory.is_object() {
                    self.screen = Screen::Inbox
                } else {
                    self.screen = Screen::Login;
                    self.busy = false;
                }
            }
            Msg::Account => self.screen = Screen::Account,
            Msg::Copy(t) => return clipboard::write(t),
            Msg::Retry => {
                self.error.clear();
                self.command(Command::Refresh)
            }
            _ => {}
        }
        Task::none()
    }
}
