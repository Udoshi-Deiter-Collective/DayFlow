use crate::*;
use iced::widget::{image, text_editor};
use std::{
    path::PathBuf,
    sync::{atomic::AtomicBool, Arc},
};
#[derive(Default)]
pub struct Extras {
    pub glance: glance_view::Panel,
    pub library: SharedItems,
    pub pictures: HashMap<String, image::Handle>,
    pub requested: Vec<String>,
    pub video: Option<video::Video>,
    pub keys: V,
    pub secret: String,
    pub key_tick: u8,
    pub key_busy: bool,
    pub replace: bool,
    pub editor: text_editor::Content,
    pub files: HashMap<String, Vec<PathBuf>>,
    pub notes: Vec<tempfile::TempPath>,
    pub recording: Option<media::Capture>,
    pub audio: Option<media::Playback>,
    pub picture: Option<(String, image::Handle)>,
    pub transfer: Option<(Arc<AtomicBool>, f32)>,
    pub react: V,
    pub quiet: bool,
    pub preview: Option<(String, V)>,
    pub pending: Option<(String, std::time::Instant)>,
    pub incoming: Option<V>,
    pub calls: HashMap<String, V>,
    pub session: Option<(String, call::Shared)>,
    pub fold: bool,
    pub devices: bool,
    pub confirm: bool,
    pub spotlight: String,
    pub notifications: bool,
    pub more: bool,
    pub status: String,
}
pub fn url(text: &str) -> Option<String> {
    text.split_whitespace().find_map(|word| {
        let u = reqwest::Url::parse(word.trim_end_matches(['.', ',', ';', ')'])).ok()?;
        (matches!(u.scheme(), "https" | "http")
            && u.has_host()
            && u.username().is_empty()
            && u.password().is_none())
        .then(|| u.to_string())
    })
}
fn notify(body: &str) {
    let body = body.to_string();
    std::thread::spawn(move || {
        let _ = notify_rust::Notification::new()
            .appname(APP_NAME)
            .summary(APP_NAME)
            .body(&body)
            .show();
    });
}
impl App {
    pub fn sync_editor(&mut self) {
        self.extra.picture = None;
        self.extra.pictures.clear();
        self.extra.requested.clear();
        self.extra.video = None;
        self.extra.audio = None;
        self.extra.editor = text_editor::Content::with_text(
            self.drafts
                .get(&self.active)
                .map(String::as_str)
                .unwrap_or(""),
        );
        self.extra.quiet = false;
        self.extra.react = V::Null;
        self.extra.preview = None;
        self.extra.pending = None;
        self.extra.recording = None;
        self.extra.picture = None;
        self.extra.status.clear();
        self.extra.more = false;
    }
    pub fn send_attachment(&mut self) {
        if self.extra.transfer.is_some() {
            return;
        }
        let Some(path) = self
            .extra
            .files
            .get(&self.active)
            .and_then(|f| f.first())
            .cloned()
        else {
            return;
        };
        if self.worker.is_none() {
            self.error = "Sign in to send files.".into();
            return;
        }
        let flag = Arc::new(AtomicBool::new(false));
        self.extra.transfer = Some((flag.clone(), 0.));
        self.error.clear();
        self.command(Command::Upload(self.active.clone(), path, flag))
    }
    pub fn receive_extra(&mut self, event: Event) {
        match event {
            Event::Connected(id, call) => {
                self.extra.session = Some((id, call));
                self.extra.devices = false;
                self.extra.confirm = false;
                self.extra.spotlight.clear();
            }
            Event::Left(id, success) => {
                if self.extra.session.as_ref().is_some_and(|x| x.0 == id) {
                    self.extra.session = None;
                    self.command(Command::Leave(id));
                    if !success {
                        self.error = "Unable to connect to this call.".into()
                    }
                }
            }
            Event::Progress(p) => {
                if let Some((_, progress)) = &mut self.extra.transfer {
                    *progress = p
                }
            }
            Event::Done(t) => self.extra.status = t,
            Event::Uploaded(id, path) => {
                self.extra.transfer = None;
                if let Some(files) = self.extra.files.get_mut(&id) {
                    files.retain(|f| f != &path)
                }
                self.extra.notes.retain(|f| f.to_path_buf() != path);
                if id == self.active {
                    self.send_attachment()
                }
            }
            Event::Preview(link, v) => {
                if !v.is_null()
                    && !self.extra.quiet
                    && url(&self.extra.editor.text()).as_ref() == Some(&link)
                {
                    self.extra.preview = Some((link, v))
                }
            }
            Event::Media(id, file, data) => {
                if self.active != id {
                    return;
                }
                self.extra.status.clear();
                self.extra.video = None;
                self.extra.audio = None;
                let result = if s(&file, "mime").starts_with("video/") {
                    video::Video::new(s(&file, "id").into(), s(&file, "name").into(), data)
                        .map(|v| self.extra.video = Some(v))
                } else if s(&file, "mime").starts_with("image/") {
                    media::picture(&data)
                        .map(|pic| self.extra.picture = Some((s(&file, "id").into(), pic)))
                } else {
                    media::Playback::play((*data).clone())
                        .map(|audio| self.extra.audio = Some(audio))
                };
                if let Err(e) = result {
                    self.error = format!("Unable to preview. Save a copy instead. {e}")
                }
            }
            Event::Live(v) => match s(&v, "type") {
                "hello" => {
                    self.extra.calls.clear();
                    for c in list(&v["calls"]) {
                        self.extra.calls.insert(s(&c, "roomId").into(), c);
                    }
                }
                "presence" => {
                    if let Some(people) = self.directory["people"].as_array_mut() {
                        for p in people {
                            if p["id"] == v["id"] {
                                p["online"] = v["online"].clone()
                            }
                        }
                    }
                }
                "call" => {
                    let call = &v["call"];
                    self.extra
                        .calls
                        .insert(s(call, "roomId").into(), call.clone());
                    if call["answered"] == true
                        && self
                            .extra
                            .incoming
                            .as_ref()
                            .is_some_and(|c| c["roomId"] == call["roomId"])
                    {
                        self.extra.incoming = None;
                    }
                    if v["ring"] == true && call["by"] != self.directory["me"] {
                        self.extra.incoming = Some(call.clone());
                        if self.sound {
                            alert(false)
                        }
                        if self.extra.notifications {
                            notify("Incoming DayFlow call");
                        }
                    }
                }
                "call-ended" | "call-dismissed" => {
                    let id = s(&v, "roomId");
                    if s(&v, "type") == "call-ended" {
                        self.extra.calls.remove(id);
                        if self.extra.session.as_ref().is_some_and(|x| x.0 == id) {
                            self.command(Command::Control(call::Control::End));
                        }
                    }
                    if self
                        .extra
                        .incoming
                        .as_ref()
                        .is_some_and(|c| c["roomId"] == id)
                    {
                        self.extra.incoming = None;
                    }
                }
                "message" | "reaction" | "rooms" | "read" => self.command(Command::Refresh),
                _ => {}
            },
            _ => {}
        }
    }
    pub fn edit(&mut self, a: text_editor::Action) {
        self.extra.editor.perform(a);
        let text = self.extra.editor.text();
        let link = url(&text);
        let old = self
            .drafts
            .insert(self.active.clone(), text)
            .and_then(|v| url(&v));
        if old != link {
            self.extra.preview = None;
            self.extra.quiet = false;
            self.extra.pending = link.map(|u| (u, std::time::Instant::now()));
        }
    }
    pub fn arrived(&mut self, room: &str, id: V) {
        let key = (room.to_owned(), id);
        if self.recent.contains(&key) {
            return;
        }
        self.recent.push_back(key);
        if self.recent.len() > 256 {
            self.recent.pop_front();
        }
        if self.sound {
            alert(true)
        }
        if self.extra.notifications {
            notify("New message")
        }
    }
    pub fn tick(&mut self) {
        if let Some(v) = &mut self.extra.video {
            match v.tick() {
                Ok(true) => {}
                Ok(false) => self.extra.video = None,
                Err(e) => {
                    self.extra.video = None;
                    self.error = e.to_string();
                }
            }
        }
        if self
            .extra
            .pending
            .as_ref()
            .is_some_and(|(_, t)| t.elapsed().as_millis() > 700)
        {
            let (link, _) = self.extra.pending.take().unwrap();
            if !self.extra.quiet
                && self
                    .rooms
                    .iter()
                    .any(|r| r["id"] == self.active && r["_relay"] == true)
            {
                self.command(Command::Preview(link));
            }
        }
        if self.extra.audio.as_ref().is_some_and(|a| a.sink.empty()) {
            self.extra.audio = None
        }
    }
}

#[derive(Default)]
pub struct SharedItems {
    pub request: uuid::Uuid,
    pub items: Vec<V>,
    pub next: Option<String>,
    pub loading: bool,
    pub partial: bool,
}
impl App {
    pub fn load_shared(&mut self, more: bool) {
        let state = &mut self.extra.library;
        let next = if more {
            state.next.take()
        } else {
            *state = SharedItems::default();
            None
        };
        if self.worker.is_none() || self.active.is_empty() || !self.shared {
            return;
        }
        let request = uuid::Uuid::new_v4();
        state.request = request;
        state.loading = true;
        self.command(Command::Shared(self.active.clone(), request, next));
    }
    // The visible conversation can contain newer items and newly recovered keys.
    pub fn shared_items(&self) -> Vec<&V> {
        let mut seen = std::collections::HashSet::new();
        let mut items: Vec<_> = self
            .history
            .get(&self.active)
            .into_iter()
            .flatten()
            .rev()
            .chain(&self.extra.library.items)
            .filter(|m| seen.insert(&m["id"]))
            .collect();
        items.sort_by(|a, b| s(b, "at").cmp(s(a, "at")));
        items
    }
}

impl App {
    pub fn load_pictures(&mut self) {
        let images: Vec<_> = self
            .shared_items()
            .into_iter()
            .filter_map(|m| {
                let file = &m["file"];
                (s(file, "mime").starts_with("image/")
                    && file["size"].as_u64().is_some_and(|n| n <= 16 * 1024 * 1024))
                .then(|| file.clone())
            })
            .take(12)
            .collect();
        let ids: Vec<_> = images.iter().map(|f| s(f, "id").to_owned()).collect();
        if ids == self.extra.requested {
            return;
        }
        self.extra.pictures.retain(|id, _| ids.contains(id));
        self.extra.requested = ids;
        let needed = images
            .into_iter()
            .filter(|f| !self.extra.pictures.contains_key(s(f, "id")))
            .collect();
        self.command(Command::Thumbnails(self.active.clone(), needed));
    }
}
