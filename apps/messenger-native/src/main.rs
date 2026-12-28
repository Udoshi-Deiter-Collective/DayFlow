#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]
mod actions;
mod branding;
mod browser;
mod call;
mod media;
use iced::widget::text_editor;
use std::path::PathBuf;
mod chrome;
mod demo;
mod design;
mod glance;
mod glance_view;
mod matrix;
mod service;
mod swirl;
mod video;
mod view;
use design::*;
use iced::{widget::operation, window, *};
use serde_json::{json, Value as V};
use service::{list, s, Command, Event, Worker};
use std::collections::HashMap;
type El = Element<'static, Msg>;
const LOGO: &[u8] = include_bytes!("../assets/logo.png");
// Windows draws the taskbar button from the one icon the window gives it and shrinks a large
// picture badly, so there the window gets one near the size it is shown at.
#[cfg(windows)]
const WINDOW_ICON: &[u8] = include_bytes!("../assets/linux/64.png");
#[cfg(not(windows))]
const WINDOW_ICON: &[u8] = LOGO;
const APP_NAME: &str = "DayFlow Messenger";
#[derive(Default)]
struct Smoke {
    drawn: bool,
    pending: bool,
    ticks: u16,
}

fn main() -> iced::Result {
    iced::application(
        || App::new(std::env::args().any(|a| a == "--demo" || a == "--smoke-test")),
        App::update,
        App::view,
    )
    .title(APP_NAME)
    .subscription(|app: &App| {
        Subscription::batch([
            if app.smoke.as_ref().is_some_and(|s| !s.drawn) {
                window::frames().map(|_| Msg::Drawn)
            } else {
                Subscription::none()
            },
            time::every(std::time::Duration::from_millis(
                if app.extra.video.is_some() || app.extra.session.is_some() {
                    33
                } else {
                    180
                },
            ))
            .map(|_| Msg::Poll),
            iced::event::listen_with(|event, _, id| {
                use chrome::Action as W;
                Some(Msg::Window(match event {
                    iced::Event::Window(window::Event::FileDropped(path)) => {
                        return Some(Msg::Drop(path))
                    }
                    iced::Event::Window(window::Event::Focused) => return Some(Msg::Focused(true)),
                    iced::Event::Window(window::Event::Unfocused) => {
                        return Some(Msg::Focused(false))
                    }
                    iced::Event::Window(window::Event::Moved(pos)) => W::Position(pos),
                    iced::Event::Window(window::Event::Opened { position, size }) => {
                        return Some(Msg::Opened(id, position, size))
                    }
                    iced::Event::Window(window::Event::Rescaled(scale)) => {
                        return Some(Msg::DisplayScale(scale))
                    }
                    iced::Event::Window(window::Event::Resized(size)) => {
                        W::Geometry(id, None, size)
                    }
                    iced::Event::Mouse(mouse::Event::CursorMoved { position }) => {
                        W::Pointer(position)
                    }
                    iced::Event::Mouse(mouse::Event::ButtonReleased(mouse::Button::Left)) => {
                        W::Release
                    }
                    iced::Event::Mouse(mouse::Event::ButtonPressed(mouse::Button::Left)) => {
                        W::Press
                    }
                    iced::Event::Mouse(mouse::Event::CursorLeft) => W::Leave,
                    _ => return None,
                }))
            }),
            window::resize_events().map(|(_, size)| Msg::Width(size.width)),
            iced::event::listen_with(|event, status, _| {
                let iced::Event::Keyboard(keyboard::Event::KeyPressed {
                    key, modifiers: m, ..
                }) = event
                else {
                    return None;
                };
                if status == iced::event::Status::Captured {
                    return None;
                }
                match key.as_ref() {
                    keyboard::Key::Character("k") if m.command() => Some(Msg::Find),
                    keyboard::Key::Character("g") if !m.command() && !m.alt() => {
                        Some(Msg::Glance(glance_view::Act::Toggle))
                    }
                    keyboard::Key::Named(keyboard::key::Named::Escape) => Some(Msg::Close),
                    _ => None,
                }
            }),
        ])
    })
    .style(|a: &App, _| iced::theme::Style {
        background_color: Color::TRANSPARENT,
        text_color: P::new(a.dark).ink,
    })
    .theme(|a: &App| if a.dark { Theme::Dark } else { Theme::Light })
    .font(include_bytes!("../assets/source-sans-3-400.ttf").as_slice())
    .font(include_bytes!("../assets/source-sans-3-600.ttf").as_slice())
    .default_font(FONT)
    .window(window::Settings {
        decorations: false,
        transparent: true,
        size: Size::new(1280., 820.),
        min_size: Some(Size::new(740., 540.)),
        icon: window::icon::from_file_data(WINDOW_ICON, None).ok(),
        // The dock and the task switcher find the icon by this name: it is the name of the
        // desktop entry that the package installs. Wayland has no icon of a window's own.
        #[cfg(target_os = "linux")]
        platform_specific: window::settings::PlatformSpecific {
            application_id: "dayflow-native".into(),
            ..Default::default()
        },
        ..Default::default()
    })
    .run()
}
#[derive(Clone, PartialEq)]
enum Screen {
    Keys,
    Loading,
    Login,
    Inbox,
    New,
    Account,
    Invite,
}
#[derive(Clone)]
enum Msg {
    Window(chrome::Action),
    Focused(bool),
    Keys(&'static str),
    Secret(String),
    Replace,
    Poll,
    Opened(window::Id, Option<Point>, Size),
    DisplayScale(f32),
    Drawn,
    Captured(window::Screenshot),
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
    Edit(text_editor::Action),
    Attach,
    Stage(String, Vec<PathBuf>),
    Drop(PathBuf),
    Remove(usize),
    StopUpload,
    Download(V),
    Save(String, V, Option<PathBuf>),
    Preview(V),
    StopMedia,
    Pause,
    Record,
    Discard,
    Reaction(V),
    React(V, String),
    Open(String),
    More,
    Invite,
    Add(bool),
    Suppress,
    Notifications,
    Send,
    Shared,
    LoadShared(bool),
    Tab(u8),
    New,
    ToggleDirect(String),
    Toggle(String),
    Group(String),
    Create,
    Close,
    Account,
    Copy(String),
    Dial(String, bool),
    Decline(String),
    Control(call::Control),
    Fold,
    Devices,
    Ring(String),
    ConfirmShare,
    Spotlight(String),
    Retry,
    Glance(glance_view::Act),
}
impl std::fmt::Debug for Msg {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str("Messenger action")
    }
}
struct App {
    chrome: chrome::Chrome,
    display_scale: f32,
    recent: std::collections::VecDeque<(String, V)>,
    smoke: Option<Smoke>,
    extra: actions::Extras,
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
fn alert(delivery: bool) {
    std::thread::spawn(move || {
        use rodio::*;
        let data: &[u8] = if delivery && rand::random::<f64>() < 0.05 {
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
    operation::snap_to_end("history")
}
impl App {
    fn new(demo: bool) -> Self {
        let mut app = Self {
            chrome: Default::default(),
            display_scale: 1.,
            recent: Default::default(),
            smoke: (demo && std::env::args().any(|a| a == "--smoke-test")).then(Smoke::default),
            extra: Default::default(),
            worker: if demo { None } else { Some(service::spawn()) },
            screen: Screen::Loading,
            wide: true,
            dark: true,
            sound: true,
            shared: true,
            tab: 2,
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
    fn fresh(&self, m: &V) -> bool {
        m["senderId"] != self.directory["me"]
            && m["kind"] != "call"
            && chrono::DateTime::parse_from_rfc3339(s(m, "at"))
                .is_ok_and(|t| (chrono::Utc::now() - t.to_utc()).num_seconds().abs() <= 60)
    }
    fn command(&self, c: Command) {
        if let Some(w) = &self.worker {
            let _ = w.tx.send(c);
        }
    }
    fn receive(&mut self, event: Event) -> Task<Msg> {
        match event {
            Event::Thumbnail(id, fid, pic) => {
                if id == self.active && self.extra.requested.contains(&fid) {
                    self.extra.pictures.insert(fid, pic);
                }
            }
            Event::Shared(request, items, next, done, partial) => {
                let library = &mut self.extra.library;
                if library.request == request {
                    library.items.extend(items);
                    library.next = next;
                    library.loading = !done;
                    library.partial |= partial;
                    self.load_pictures();
                }
            }
            Event::Approval if self.screen != Screen::Keys => {
                self.error =
                    "Another device wants approval. Open Account → Recovery & devices.".into();
            }
            Event::Approval => {}
            Event::Keys(state) => {
                self.extra.key_busy = false;
                if self.screen == Screen::Keys {
                    if state["held"] == true && state["result"].is_string() {
                        self.command(Command::Refresh);
                        self.load_shared(false);
                    }
                    self.extra.keys = state;
                }
            }
            Event::Login => {
                self.extra = Default::default();
                self.directory = V::Null;
                self.rooms.clear();
                self.recent.clear();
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
                if !self.directory.is_null() {
                    for r in &rooms {
                        let unread = r["unread"].as_u64().unwrap_or(0);
                        let before = self
                            .rooms
                            .iter()
                            .find(|o| o["id"] == r["id"])
                            .and_then(|o| o["unread"].as_u64())
                            .unwrap_or(0);
                        if unread > before
                            && (r["id"] != self.active || dir["_focused"] == false)
                            && self.fresh(&r["last"])
                        {
                            self.arrived(s(r, "id"), r["last"]["id"].clone());
                        }
                    }
                }
                if self.directory["_backup"] == false && dir["_backup"] == true {
                    self.load_shared(false);
                }
                self.directory = dir;
                self.rooms = rooms;
            }
            Event::Selected(id) => {
                self.busy = false;
                self.active = id;
                self.load_shared(false);
                self.sync_editor();
                self.screen = Screen::Inbox;
                self.search.clear();
                self.filter = 0;
                return operation::focus("draft");
            }
            Event::Sent(id, body) => {
                self.sending = false;
                if self.drafts.get(&id).is_some_and(|d| d.trim() == body) {
                    self.drafts.remove(&id);
                    if id == self.active {
                        self.extra.editor = text_editor::Content::new();
                        self.extra.preview = None;
                        self.extra.quiet = false;
                    }
                }
            }
            Event::RelayHistory(id, mut lines) => {
                // A temporary Matrix outage must not hide earlier relay uploads.
                if let Some(cached) = self.history.get(&id) {
                    lines.extend(cached.iter().filter(|m| m["id"].is_string()).cloned());
                    lines.sort_by(|a, b| s(a, "at").cmp(s(b, "at")));
                }
                return self.receive(Event::History(id, lines));
            }
            Event::History(id, lines) => {
                let old = self.history.insert(id.clone(), lines);
                if id == self.active {
                    self.load_pictures();
                }
                let latest = self.history[&id].last();
                if id == self.active
                    && old.as_ref().and_then(|v| v.last()).map(|v| &v["id"])
                        != latest.map(|v| &v["id"])
                {
                    if old.is_some() && latest.is_some_and(|v| self.fresh(v)) {
                        self.arrived(&id, latest.unwrap()["id"].clone())
                    }
                    return bottom();
                }
            }
            Event::Glance(v) => return self.glance_event(v),
            Event::Notice(e) => {
                self.error = e;
                self.busy = false;
            }
            Event::Error(e) => {
                self.extra.key_busy = false;
                self.extra.transfer = None;
                self.extra.status.clear();
                if self.directory.is_null() {
                    self.screen = Screen::Login;
                }
                self.sending = false;
                self.busy = false;
                self.error = e;
            }
            other => self.receive_extra(other),
        }
        Task::none()
    }
    fn update(&mut self, m: Msg) -> Task<Msg> {
        match m {
            Msg::Focused(value) => {
                self.chrome.idle = !value;
                if !value {
                    let _ = self.chrome.update(chrome::Action::Leave);
                    let _ = self.chrome.update(chrome::Action::Release);
                }
                self.command(Command::Focus(value));
            }
            Msg::Opened(id, position, size) => {
                return Task::batch([
                    self.chrome
                        .update(chrome::Action::Geometry(id, position, size)),
                    window::scale_factor(id).map(Msg::DisplayScale),
                ]);
            }
            Msg::DisplayScale(scale) => self.display_scale = scale,
            Msg::Window(a) => return self.chrome.update(a),
            Msg::Drawn => {
                if let Some(state) = &mut self.smoke {
                    state.drawn = true;
                }
            }
            Msg::Captured(shot) if self.smoke.is_some() => {
                let name = if self.dark { "dark.png" } else { "light.png" };
                assert!(shot.size.width >= 720 && shot.size.height >= 480);
                let colors: std::collections::HashSet<_> =
                    shot.rgba.chunks_exact(4).step_by(29).collect();
                // A cold launch under Rosetta can deliver the timer before the first
                // presentation. Only accept a populated frame of the requested theme.
                let samples = shot.rgba.chunks_exact(4).step_by(29);
                let light = samples.clone().filter(|p| p[1] > 150).count() * 2 > samples.len();
                if colors.len() <= 50 || light == self.dark {
                    eprintln!(
                        "Waiting for {name} ({} colors, light={light})",
                        colors.len()
                    );
                    if let Some(state) = &mut self.smoke {
                        state.pending = false;
                        state.drawn = false;
                    }
                    return Task::none();
                }
                println!("Verified {name} with {} colors", colors.len());
                ::image::save_buffer(
                    name,
                    &shot.rgba,
                    shot.size.width,
                    shot.size.height,
                    ::image::ColorType::Rgba8,
                )
                .expect("save smoke screenshot");
                if !self.dark {
                    return iced::exit();
                }
                let _ = self.update(Msg::Theme);
                let _ = self.update(Msg::Select("2".into()));
                let sample = "Trail update\nSee you at sunset";
                self.edit(text_editor::Action::Edit(text_editor::Edit::Paste(
                    std::sync::Arc::new(sample.to_string()),
                )));
                let task = self.update(Msg::Send);
                assert_eq!(self.history["2"].last().unwrap()["text"], sample);
                self.smoke = Some(Smoke::default());
                return task;
            }
            Msg::Poll => {
                if let Some(state) = &mut self.smoke {
                    state.ticks += 1;
                    if state.ticks > 150 {
                        eprintln!("Timed out waiting for a valid Messenger frame");
                        std::process::exit(1);
                    }
                    if state.drawn && !state.pending && state.ticks >= 5 {
                        state.pending = true;
                        return window::latest()
                            .and_then(window::screenshot)
                            .map(Msg::Captured);
                    }
                }
                if self.screen == Screen::Keys
                    && !self.extra.key_busy
                    && self.extra.keys["waiting"] == true
                {
                    self.extra.key_tick += 1;
                    if self.extra.key_tick >= 6 {
                        self.extra.key_tick = 0;
                        let _ = self.update(Msg::Keys("status"));
                    }
                }
                self.tick();
                let events: Vec<_> = self.worker.iter().flat_map(|w| w.rx.try_iter()).collect();
                return Task::batch(
                    events
                        .into_iter()
                        .map(|e| self.receive(e))
                        .collect::<Vec<_>>(),
                );
            }
            Msg::Width(w) => {
                let wide = w >= 1090.;
                if wide != self.wide {
                    self.wide = wide;
                    self.shared = wide;
                    self.load_shared(false);
                }
            }
            Msg::Find => return operation::focus("search"),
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
            Msg::Dial(id, video) => {
                self.extra.incoming = None;
                self.extra.fold = false;
                self.command(Command::Dial(id, video))
            }
            Msg::Decline(id) => {
                self.extra.incoming = None;
                self.command(Command::Decline(id))
            }
            Msg::Ring(who) => {
                if let Some((id, _)) = &self.extra.session {
                    self.command(Command::Ring(id.clone(), who));
                    self.extra.devices = false
                }
            }
            Msg::Devices => self.extra.devices = !self.extra.devices,
            Msg::ConfirmShare => self.extra.confirm = !self.extra.confirm,
            Msg::Spotlight(id) => {
                self.extra.spotlight = if self.extra.spotlight == id {
                    String::new()
                } else {
                    id
                }
            }
            Msg::Fold => self.extra.fold = !self.extra.fold,
            Msg::Control(c) => {
                self.extra.confirm = false;
                self.command(Command::Control(c))
            }
            Msg::Search(v) => self.search = v,
            Msg::Filter(n) => self.filter = n,
            Msg::Select(id) => {
                self.error.clear();
                self.active = id.clone();
                self.sync_editor();
                self.screen = Screen::Inbox;
                if self.worker.is_none() {
                    if let Some(r) = self.rooms.iter_mut().find(|r| r["id"] == id) {
                        r["unread"] = json!(0)
                    }
                }
                self.command(Command::Select(id));
                self.load_shared(false);
                return Task::batch([bottom(), operation::focus("draft")]);
            }
            Msg::Edit(a) => self.edit(a),
            Msg::Drop(path) => {
                if self.screen == Screen::Inbox && !self.active.is_empty() {
                    return self.update(Msg::Stage(self.active.clone(), vec![path]));
                }
            }
            Msg::Attach => {
                let id = self.active.clone();
                return Task::perform(
                    async {
                        rfd::AsyncFileDialog::new()
                            .pick_files()
                            .await
                            .unwrap_or_default()
                            .into_iter()
                            .map(|f| f.path().to_owned())
                            .collect()
                    },
                    move |files| Msg::Stage(id.clone(), files),
                );
            }
            Msg::Stage(id, paths) => {
                let files = self.extra.files.entry(id).or_default();
                for path in paths {
                    if !files.contains(&path) {
                        files.push(path)
                    }
                }
            }
            Msg::Remove(i) => {
                if let Some(files) = self.extra.files.get_mut(&self.active) {
                    if i < files.len() && self.extra.transfer.is_none() {
                        files.remove(i);
                    }
                }
            }
            Msg::StopUpload => {
                if let Some((cancel, _)) = &self.extra.transfer {
                    cancel.store(true, std::sync::atomic::Ordering::Relaxed)
                }
            }
            Msg::Download(file) => {
                let id = self.active.clone();
                let name = s(&file, "name").replace(['/', ':', '\\', '\0'], "_");
                return Task::perform(
                    async move {
                        rfd::AsyncFileDialog::new()
                            .set_file_name(name)
                            .save_file()
                            .await
                            .map(|v| v.path().to_owned())
                    },
                    move |dest| Msg::Save(id.clone(), file.clone(), dest),
                );
            }
            Msg::Save(id, file, Some(dest)) => {
                self.extra.status = "Saving…".into();
                self.command(Command::Get(id, file, Some(dest)))
            }
            Msg::Preview(file) => {
                if let Some(pic) = self.extra.pictures.get(s(&file, "id")) {
                    self.extra.picture = Some((s(&file, "id").into(), pic.clone()));
                    return Task::none();
                }
                self.extra.status = "Opening…".into();
                self.command(Command::Get(self.active.clone(), file, None))
            }
            Msg::StopMedia => {
                self.extra.video = None;
                self.extra.audio = None;
                self.extra.picture = None;
                self.extra.status.clear();
            }
            Msg::Pause => {
                if let Some(v) = &mut self.extra.video {
                    v.toggle()
                }
                if let Some(play) = &self.extra.audio {
                    if play.sink.is_paused() {
                        play.sink.play()
                    } else {
                        play.sink.pause()
                    }
                }
            }
            Msg::Discard => self.extra.recording = None,
            Msg::Record => {
                if let Some(c) = self.extra.recording.take() {
                    match c.finish() {
                        Ok(path) => {
                            self.extra
                                .files
                                .entry(self.active.clone())
                                .or_default()
                                .push(path.to_path_buf());
                            self.extra.notes.push(path)
                        }
                        Err(e) => self.error = e.to_string(),
                    }
                } else {
                    match media::Capture::start() {
                        Ok(c) => self.extra.recording = Some(c),
                        Err(e) => self.error = e.to_string(),
                    }
                }
            }
            Msg::Reaction(id) => {
                self.extra.react = if self.extra.react == id { V::Null } else { id }
            }
            Msg::React(event, emoji) => {
                self.extra.react = V::Null;
                if self.worker.is_some() {
                    self.command(Command::React(self.active.clone(), event, emoji))
                } else if let Some(m) = self
                    .history
                    .get_mut(&self.active)
                    .and_then(|l| l.iter_mut().find(|m| m["id"] == event))
                {
                    let mut all = list(&m["reactions"]);
                    if all.iter().any(|a| a["emoji"] == emoji) {
                        all.retain(|a| a["emoji"] != emoji)
                    } else {
                        all.push(json!({"emoji":emoji,"by":["you"]}))
                    }
                    m["reactions"] = json!(all);
                }
            }
            Msg::Open(link) => {
                if let Some(u) = actions::url(&link) {
                    if open::that_detached(u).is_err() {
                        self.error = "Could not open link.".into()
                    }
                }
            }
            Msg::More => {
                self.extra.more = true;
                self.command(Command::More(self.active.clone()))
            }
            Msg::Invite => {
                self.chosen.clear();
                self.group.clear();
                self.screen = Screen::Invite;
            }
            Msg::Add(post) if !self.busy => {
                if self.worker.is_none() {
                    self.error = "Sign in to invite people.".into()
                } else {
                    self.busy = true;
                    self.command(Command::Invite(
                        self.active.clone(),
                        self.chosen.clone(),
                        if self.group.trim().is_empty() {
                            "Meeting".into()
                        } else {
                            self.group.clone()
                        },
                        post,
                    ));
                }
            }
            Msg::Notifications => self.extra.notifications = !self.extra.notifications,
            Msg::Suppress => {
                self.extra.preview = None;
                self.extra.quiet = true;
            }
            Msg::Send if !self.sending => {
                self.send_attachment();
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
                        if id == self.active {
                            self.extra.editor = text_editor::Content::new();
                            self.extra.preview = None;
                            self.extra.quiet = false;
                        }
                        return bottom();
                    }
                    self.sending = true;
                    self.command(if self.extra.quiet {
                        Command::Quiet(id, body)
                    } else {
                        Command::Send(id, body)
                    });
                }
            }
            Msg::Shared => {
                self.shared = !self.shared;
                self.load_shared(false);
            }
            Msg::LoadShared(more) => {
                if !more {
                    self.extra.requested.clear();
                }
                self.load_shared(more);
            }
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
            Msg::Keys(action) if !self.extra.key_busy => {
                self.screen = Screen::Keys;
                self.error.clear();
                self.extra.replace = false;
                self.extra.key_busy = true;
                let secret = std::mem::take(&mut self.extra.secret);
                self.command(Command::Keys(action, secret));
            }
            Msg::Secret(input) => self.extra.secret = input,
            Msg::Replace => self.extra.replace = !self.extra.replace,
            Msg::Close if self.extra.picture.is_some() => self.extra.picture = None,
            Msg::Glance(act) => return self.glance(act),
            Msg::Close
                if self.extra.glance.open
                    && self.screen == Screen::Inbox
                    && self.error.is_empty() =>
            {
                return self.glance(glance_view::Act::Toggle)
            }
            Msg::Close => {
                if self.screen == Screen::Keys {
                    if self.extra.keys["waiting"] == true {
                        self.command(Command::Keys("cancel", String::new()));
                    }
                    self.extra.secret.clear();
                    self.extra.keys = V::Null;
                    self.extra.replace = false;
                }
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
#[cfg(test)]
mod regression;
