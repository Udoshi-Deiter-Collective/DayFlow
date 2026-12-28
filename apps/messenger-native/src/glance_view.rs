//! Glance's panel: a conversation with the assistant beside the inbox, after the chat of the
//! web app's `GlanceDrawer`. What he can do here is talk, cite, draft a message and propose an
//! outside action for approval. He has no board to drive in Messenger.
//!
//! Nothing from a conversation goes to him unless the user turns sharing on: an encrypted chat
//! leaves this computer only when its owner says so, as when they paste from it.
use crate::design::center;
use crate::*;
use iced::widget::{column, *};

/// How many of the open conversation's messages go with a question when sharing is on.
const SHARED: usize = 20;
const DEMO: &str = "This is the demo, so I can’t reach DayFlow from here. Sign in and I can help you **draft replies**, sum up a conversation you share with me, or look something up.\n\n- Ask me anything\n- Press G to open or close me";

#[derive(Clone)]
pub enum Act {
    Toggle,
    Edit(text_editor::Action),
    Send,
    Ask(String),
    Stop,
    Share,
    /// A proposal's id, and whether it is approved or cancelled.
    Decide(String, bool),
    /// Puts a drafted message into the open conversation's composer.
    Use(String),
    Clear,
}
#[derive(Default)]
pub struct Panel {
    pub open: bool,
    /// Each turn has a `role` (`user`, `assistant`, or `note` for a problem) and a `text`.
    pub turns: Vec<V>,
    pub editor: text_editor::Content,
    /// Goes up with each question, so that what comes back late for an old one is dropped.
    pub request: u64,
    pub busy: bool,
    pub share: bool,
    /// What the relay says of its assistant. `Some(Null)` when it could not be asked.
    pub status: Option<V>,
    pub cheers: u32,
    pub badge: bool,
    pub deciding: Vec<String>,
}
/// A piece of a reply: its text, whether it is bold, and where it leads.
type Piece = (String, bool, Option<String>);
/// The little of Markdown that Glance writes: bold, headings, lists and links.
pub fn pieces(text: &str) -> Vec<Piece> {
    let mut out: Vec<Piece> = vec![];
    let mut push = |text: &str, bold: bool, link: Option<String>| {
        if text.is_empty() {
            return;
        }
        match out.last_mut() {
            Some(last) if last.1 == bold && last.2.is_none() && link.is_none() => {
                last.0.push_str(text)
            }
            _ => out.push((text.into(), bold, link)),
        }
    };
    for (n, line) in text.trim().lines().enumerate() {
        if n > 0 {
            push("\n", false, None)
        }
        let trimmed = line.trim_start();
        let heading = trimmed.starts_with('#');
        let mut rest = trimmed.trim_start_matches('#').trim_start();
        if let Some(item) = rest.strip_prefix("- ").or_else(|| rest.strip_prefix("* ")) {
            push("•  ", false, None);
            rest = item;
        }
        for (i, part) in rest.split("**").enumerate() {
            let bold = heading || i % 2 == 1;
            let mut part = part;
            // [label](address)
            while let Some((before, label, address, after)) =
                part.split_once('[').and_then(|(b, r)| {
                    let (label, r) = r.split_once("](")?;
                    let (address, after) = r.split_once(')')?;
                    Some((b, label, actions::url(address)?, after))
                })
            {
                words(before, bold, &mut push);
                push(label, bold, Some(address));
                part = after;
            }
            words(part, bold, &mut push);
        }
    }
    out
}
fn words(text: &str, bold: bool, push: &mut impl FnMut(&str, bool, Option<String>)) {
    for word in text.split_inclusive(' ') {
        match actions::url(word).filter(|_| word.contains("://")) {
            Some(link) => {
                let bare = word.trim_end();
                push(bare, bold, Some(link));
                push(&word[bare.len()..], bold, None);
            }
            None => push(word, bold, None),
        }
    }
}
fn rich(p: P, text: &str) -> El {
    let spans: Vec<text::Span<'static, String>> = pieces(text)
        .into_iter()
        .map(|(text, bold, link)| {
            let linked = link.is_some();
            span(text)
                .font(if bold { BOLD } else { FONT })
                .color(if linked { p.blue } else { p.ink })
                .underline(linked)
                .link_maybe(link)
        })
        .collect();
    rich_text(spans).size(16).on_link_click(Msg::Open).into()
}
fn clip(t: &str, n: usize) -> String {
    let mut out: String = t.chars().take(n).collect();
    if t.chars().count() > n {
        out.push('…')
    }
    out
}
impl App {
    pub fn glance_cue(&self) -> glance::Cue {
        let panel = &self.extra.glance;
        glance::Cue {
            still: self.chrome.idle || glance::reduced_motion(),
            open: panel.open,
            thinking: panel.busy,
            cheers: panel.cheers,
            badge: panel.badge && !panel.open,
        }
    }
    /// What Glance is told about where he is, and, only if shared, the open conversation.
    pub fn glance_context(&self) -> String {
        let mut out = String::from("Surface: DayFlow Messenger, the desktop chat app. The DayFlow board, tasks and notes are not open here, and board actions do nothing in this app: answer in words. The user's connected mail and calendar, when there are any, are given below. Keep replies short. To offer a message the user could send, return it as a message draft.\n");
        let room = self.rooms.iter().find(|r| r["id"] == self.active);
        let Some(room) = room.filter(|_| self.extra.glance.share) else {
            out.push_str("The user has not shared a conversation with you.");
            return out;
        };
        out.push_str(&format!(
            "The user shared the open conversation, \"{}\". Its latest messages, oldest first:\n",
            self.title(room).0
        ));
        let lines: Vec<_> = self
            .history
            .get(&self.active)
            .into_iter()
            .flatten()
            .filter(|m| m["locked"] != true && m["kind"] != "call" && m["kind"] != "invite")
            .filter(|m| !s(m, "text").trim().is_empty())
            .collect();
        for m in &lines[lines.len().saturating_sub(SHARED)..] {
            out.push_str(&format!(
                "{}: {}\n",
                self.person(s(m, "senderId")).0,
                clip(s(m, "text").trim(), 500)
            ));
        }
        out
    }
    fn glance_last(&mut self) -> Option<&mut V> {
        self.extra
            .glance
            .turns
            .last_mut()
            .filter(|t| t["role"] == "assistant")
    }
    fn glance_note(&mut self, text: &str) {
        if self.glance_last().is_some_and(|t| s(t, "text").is_empty()) {
            self.extra.glance.turns.pop();
        } else if let Some(turn) = self.glance_last() {
            turn["partial"] = json!(false);
        }
        self.extra.glance.busy = false;
        self.extra
            .glance
            .turns
            .push(json!({"role":"note","text":text}));
    }
    fn glance_proposal(&mut self, id: &str) -> Option<&mut V> {
        self.extra
            .glance
            .turns
            .iter_mut()
            .filter_map(|t| t["proposals"].as_array_mut())
            .flatten()
            .find(|p| p["id"] == id)
    }
    pub fn glance(&mut self, act: Act) -> Task<Msg> {
        match act {
            // Elsewhere there is nobody signed in for him to help: he only hops.
            Act::Toggle if self.screen != Screen::Inbox => self.extra.glance.cheers += 1,
            Act::Toggle => {
                let panel = &mut self.extra.glance;
                panel.open = !panel.open;
                panel.badge = false;
                if panel.open {
                    self.command(Command::GlanceStatus);
                    return Task::batch([
                        operation::focus("glance"),
                        operation::snap_to_end("glance-history"),
                    ]);
                }
            }
            Act::Edit(a) => self.extra.glance.editor.perform(a),
            Act::Send => {
                let text = self.extra.glance.editor.text();
                return self.glance(Act::Ask(text));
            }
            Act::Ask(text) if !self.extra.glance.busy && !text.trim().is_empty() => {
                let context = self.glance_context();
                let panel = &mut self.extra.glance;
                let body = service::glance::body(&text, &panel.turns, &context);
                panel.editor = text_editor::Content::new();
                panel.request += 1;
                panel.busy = true;
                panel.turns.retain(|t| t["role"] != "note");
                panel.turns.push(json!({"role":"user","text":text.trim()}));
                panel
                    .turns
                    .push(json!({"role":"assistant","text":"","partial":true}));
                let request = panel.request;
                if self.worker.is_none() {
                    return self.glance_event(json!({
                        "type":"done","request":request,"text":DEMO,"complete":true,
                        "followUps":["What can you do here?"],
                    }));
                }
                self.command(Command::GlanceAsk(Some((request, body))));
                return operation::snap_to_end("glance-history");
            }
            Act::Stop if self.extra.glance.busy => {
                self.command(Command::GlanceAsk(None));
                self.extra.glance.request += 1;
                self.glance_note("Stopped.");
            }
            Act::Share => self.extra.glance.share = !self.extra.glance.share,
            Act::Decide(id, approve) if !self.extra.glance.deciding.contains(&id) => {
                let Some(version) = self
                    .glance_proposal(&id)
                    .and_then(|p| p["version"].as_u64())
                else {
                    return Task::none();
                };
                if self.worker.is_none() {
                    return Task::none();
                }
                self.extra.glance.deciding.push(id.clone());
                self.command(Command::GlanceDecide(id, version, approve));
            }
            Act::Use(body) if !self.active.is_empty() => {
                self.drafts.insert(self.active.clone(), body.clone());
                self.extra.editor = text_editor::Content::with_text(&body);
                self.extra.preview = None;
                return operation::focus("draft");
            }
            Act::Clear if !self.extra.glance.busy => self.extra.glance.turns.clear(),
            _ => {}
        }
        Task::none()
    }
    pub fn glance_event(&mut self, v: V) -> Task<Msg> {
        let current = v["request"] == self.extra.glance.request && self.extra.glance.busy;
        match s(&v, "type") {
            "status" => self.extra.glance.status = Some(v["status"].clone()),
            "delta" if current => {
                if let Some(turn) = self.glance_last() {
                    turn["text"] = v["text"].clone();
                }
                return operation::snap_to_end("glance-history");
            }
            "done" if current => {
                let complete = v["complete"] == true;
                if let Some(turn) = self.glance_last() {
                    *turn = v;
                    turn["role"] = json!("assistant");
                }
                let panel = &mut self.extra.glance;
                panel.busy = false;
                panel.cheers += 1;
                panel.badge = !panel.open;
                if !complete {
                    panel.turns.push(json!({"role":"note","text":"The connection dropped before Glance finished, so this reply may be cut short."}));
                }
                return operation::snap_to_end("glance-history");
            }
            "failed" if current => self.glance_note(s(&v, "text")),
            "proposal" => {
                let id = s(&v, "id").to_owned();
                self.extra.glance.deciding.retain(|d| d != &id);
                if let Some(p) = self.glance_proposal(&id) {
                    if v["proposal"].is_object() {
                        *p = v["proposal"].clone();
                    }
                    p["_error"] = v["error"].clone();
                }
            }
            _ => {}
        }
        Task::none()
    }
    fn glance_card(&self, p: P, proposal: &V) -> El {
        let id = s(proposal, "id").to_owned();
        let what = match s(proposal, "kind") {
            "send_email" => "Send an email",
            "triage_email" => "Organise email",
            "calendar_write" => "Change your calendar",
            _ => "Do something outside DayFlow",
        };
        let mut card = column![center(row![
            icon("shield-check", p.blue),
            p.title(what),
            gap(),
            p.sub(s(proposal, "provider").to_owned())
        ])]
        .spacing(7);
        for (key, value) in proposal["payload"]
            .as_object()
            .into_iter()
            .flatten()
            .take(7)
        {
            let value = match value {
                V::String(t) => t.clone(),
                V::Array(a) => a
                    .iter()
                    .filter_map(|x| x.as_str())
                    .collect::<Vec<_>>()
                    .join(", "),
                V::Number(_) | V::Bool(_) => value.to_string(),
                _ => continue,
            };
            if !value.trim().is_empty() {
                card = card.push(p.sub(format!("{key}: {}", clip(value.trim(), 220))));
            }
        }
        let expired = proposal["expiresAt"]
            .as_i64()
            .is_some_and(|at| at < chrono::Utc::now().timestamp_millis());
        card = match s(proposal, "status") {
            _ if self.extra.glance.deciding.contains(&id) => card.push(p.sub("Working…")),
            "pending" if expired => card.push(p.sub("This offer has expired. Ask again.")),
            "pending" => card.push(center(row![
                p.action(
                    "Approve",
                    "check",
                    Msg::Glance(Act::Decide(id.clone(), true))
                ),
                p.btn(p.txt("Cancel"), Msg::Glance(Act::Decide(id, false)), 3)
            ])),
            "executing" => card.push(p.sub("Working…")),
            "succeeded" => card.push(
                p.txt(
                    proposal["resultSummary"]
                        .as_str()
                        .unwrap_or("Done.")
                        .to_owned(),
                ),
            ),
            "cancelled" => card.push(p.sub("Cancelled. Nothing was sent or changed.")),
            "unknown" => card.push(p.txt(service::glance::UNKNOWN)),
            _ => card.push(
                p.txt(
                    proposal["errorMessage"]
                        .as_str()
                        .unwrap_or("That did not work.")
                        .to_owned(),
                ),
            ),
        };
        if let Some(e) = proposal["_error"].as_str() {
            card = card.push(p.txt(e.to_owned()));
        }
        p.panel(card, blend(p.surface, p.blue, 0.08), 14.)
            .padding(12)
            .width(Fill)
            .into()
    }
    pub fn glance_panel(&self, p: P) -> Element<'_, Msg> {
        let panel = &self.extra.glance;
        let room = self.rooms.iter().find(|r| r["id"] == self.active);
        let off = match &panel.status {
            _ if self.worker.is_none() => Some("Demo replies. Sign in to talk to Glance."),
            Some(V::Null) => Some("Could not reach Glance. Check your connection."),
            Some(status) if status["enabled"] != true => {
                Some("Glance is switched off on this DayFlow server.")
            }
            _ => None,
        };
        let chip = |text: &str| -> El {
            p.btn(
                label(text, 14, p.ink, false),
                Msg::Glance(Act::Ask(text.into())),
                3,
            )
            .padding([7, 12])
            .into()
        };
        let mut talk = column![].spacing(14).padding(4).width(Fill);
        if panel.turns.is_empty() {
            talk = talk
                .push(p.txt("Hi, I’m Glance. Ask me anything, or have me help with a message."))
                .push(chip("Help me write a reply"))
                .push(chip("What can you do here?"));
            if panel.share && room.is_some() {
                talk = talk.push(chip("Summarise this conversation"));
            }
        }
        let last = panel.turns.len().saturating_sub(1);
        for (i, turn) in panel.turns.iter().enumerate() {
            let text = s(turn, "text");
            match s(turn, "role") {
                "user" => {
                    let fill = blend(p.base, p.blue, 0.18);
                    talk = talk.push(row![
                        gap(),
                        container(label(text, 16, p.ink, false))
                            .padding([10, 14])
                            .max_width(250)
                            .style(move |_| container::Style {
                                background: Some(fill.into()),
                                border: border(p.edge, 16.),
                                ..Default::default()
                            })
                    ]);
                }
                "note" => talk = talk.push(p.sub(text.to_owned())),
                _ => {
                    let mut reply = column![label("Glance", 14, p.sub, true)].spacing(8);
                    reply = reply.push(if text.is_empty() {
                        p.sub("Thinking…")
                    } else {
                        rich(p, text)
                    });
                    for proposal in list(&turn["proposals"]) {
                        reply = reply.push(self.glance_card(p, &proposal));
                    }
                    for draft in list(&turn["drafts"]) {
                        let body = s(&draft, "body").trim().to_owned();
                        let mut card = column![p.sub(match s(&draft, "kind") {
                            "email" => "Email draft",
                            "note" => "Note draft",
                            _ => "Message draft",
                        })]
                        .spacing(7);
                        if !s(&draft, "subject").is_empty() {
                            card = card.push(p.title(s(&draft, "subject").to_owned()));
                        }
                        card = card.push(p.txt(body.clone()));
                        let mut uses =
                            center(row![p.btn(p.sub("Copy"), Msg::Copy(body.clone()), 3)]);
                        if room.is_some() && draft["kind"] == "message" {
                            uses = uses.push(p.action(
                                "Put in my message",
                                "arrow-left",
                                Msg::Glance(Act::Use(body)),
                            ));
                        }
                        reply = reply.push(
                            p.panel(card.push(uses), p.surface, 14.)
                                .padding(12)
                                .width(Fill),
                        );
                    }
                    for source in list(&turn["sources"]) {
                        let name = if s(&source, "title").is_empty() {
                            s(&source, "domain")
                        } else {
                            s(&source, "title")
                        };
                        reply = reply.push(
                            p.btn(
                                center(row![icon("arrow-right", p.blue), p.sub(clip(name, 34))]),
                                Msg::Open(s(&source, "url").into()),
                                0,
                            )
                            .padding(3),
                        );
                    }
                    if i == last && !panel.busy {
                        for next in list(&turn["followUps"]) {
                            reply = reply.push(chip(next.as_str().unwrap_or_default()));
                        }
                    }
                    talk = talk.push(reply);
                }
            }
        }
        let name = room.map(|r| self.title(r).0).unwrap_or_default();
        let sharing = p
            .btn(
                center(row![
                    icon(if panel.share { "check" } else { "plus" }, p.blue),
                    column![
                        p.txt("Share this conversation"),
                        p.sub(if room.is_none() {
                            "Open a conversation to share it.".to_owned()
                        } else if panel.share {
                            format!(
                                "On. Its last {SHARED} messages go to Glance with each question."
                            )
                        } else {
                            "Off. Glance sees only what you type here.".to_owned()
                        })
                    ]
                    .spacing(2)
                    .width(Fill)
                ]),
                Msg::Glance(Act::Share),
                if panel.share { 2 } else { 0 },
            )
            .padding([8, 10])
            .width(Fill);
        let edit = text_editor(&panel.editor)
            .id("glance")
            .on_action(|a| Msg::Glance(Act::Edit(a)))
            .placeholder(if panel.share && room.is_some() {
                format!("Ask about {}…", clip(&name, 18))
            } else {
                "Ask Glance…".into()
            })
            .size(16)
            .height((panel.editor.line_count().clamp(1, 5) * 22 + 22) as f32)
            .padding(10)
            .style(move |theme, status| text_editor::Style {
                background: p.surface.into(),
                border: border(
                    if matches!(status, text_editor::Status::Focused { .. }) {
                        p.blue
                    } else {
                        p.edge
                    },
                    15.,
                ),
                value: p.ink,
                placeholder: p.sub,
                ..text_editor::default(theme, status)
            })
            .key_binding(|press| {
                if matches!(press.status, text_editor::Status::Focused { .. })
                    && press.key == keyboard::Key::Named(keyboard::key::Named::Enter)
                    && !press.modifiers.shift()
                {
                    Some(text_editor::Binding::Custom(Msg::Glance(Act::Send)))
                } else {
                    text_editor::Binding::from_key_press(press)
                }
            });
        let composer = row![
            edit,
            if panel.busy {
                p.tool("x", "Stop", Msg::Glance(Act::Stop))
            } else {
                p.tool("send", "Ask Glance", Msg::Glance(Act::Send))
            }
        ]
        .align_y(Center)
        .spacing(6);
        let mut top = center(row![p.title("Glance"), gap()]);
        if !panel.turns.is_empty() && !panel.busy {
            top = top.push(p.tool("refresh-cw", "Start over", Msg::Glance(Act::Clear)));
        }
        top = top.push(p.tool("x", "Close Glance", Msg::Glance(Act::Toggle)));
        let fill = blend(p.base, p.bg, 0.36);
        container(
            column![top]
                .extend(off.map(|why| p.sub(why)))
                .push(scrollable(talk).id("glance-history").height(Fill))
                .push(sharing)
                .push(composer)
                .spacing(12),
        )
        .style(move |_| container::Style {
            background: Some(fill.into()),
            border: border(p.edge, 0.),
            ..Default::default()
        })
        .width(if self.wide { 348 } else { 320 })
        .height(Fill)
        .padding(16)
        .into()
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn the_markdown_glance_writes() {
        let got = pieces("## Plan\nMeet **Maya** at the [boathouse](https://example.com/b), see https://example.org/x. ok\n- bring `camera`\n* [bad](javascript:alert(1))");
        let text: String = got.iter().map(|p| p.0.as_str()).collect();
        assert_eq!(text, "Plan\nMeet Maya at the boathouse, see https://example.org/x. ok\n•  bring `camera`\n•  [bad](javascript:alert(1))");
        assert_eq!(got[0], ("Plan".into(), true, None));
        assert!(got.contains(&("Maya".into(), true, None)));
        let links: Vec<_> = got.iter().filter_map(|p| p.2.as_deref()).collect();
        assert_eq!(links, ["https://example.com/b", "https://example.org/x"]);
        assert!(pieces("  ").is_empty());
    }
    fn ask(a: &mut App, text: &str) {
        let _ = a.glance(Act::Ask(text.into()));
    }
    #[test]
    fn a_conversation_reaches_glance_only_when_shared() {
        let mut a = App::new(true);
        let private = "north trail";
        assert!(a.history["1"]
            .iter()
            .any(|m| s(m, "text").contains(private)));
        let context = a.glance_context();
        assert!(!context.contains(private) && context.contains("has not shared"));
        let _ = a.glance(Act::Share);
        let context = a.glance_context();
        assert!(context.contains("Maya Chen: Want to catch the sunset from the north trail?"));
        assert!(context.contains("You: Perfect."));
        // Locked messages and those of another conversation stay out.
        a.history.get_mut("1").unwrap()[0]["locked"] = json!(true);
        assert!(!a.glance_context().contains(private));
        assert!(!a.glance_context().contains("picnic"));
        a.active.clear();
        assert!(a.glance_context().contains("has not shared"));
    }
    #[test]
    fn a_reply_streams_into_the_panel_and_late_ones_are_dropped() {
        let mut a = App::new(true);
        let _ = a.glance(Act::Toggle);
        assert!(a.extra.glance.open && a.glance_cue().open);
        // The demo answers at once, and he cheers.
        ask(&mut a, "  Hello  ");
        let panel = &a.extra.glance;
        assert_eq!(panel.turns[0], json!({"role":"user","text":"Hello"}));
        assert_eq!((panel.turns.len(), panel.busy, panel.cheers), (2, false, 1));
        assert_eq!(panel.turns[1]["role"], "assistant");
        ask(&mut a, " ");
        assert_eq!(a.extra.glance.turns.len(), 2);
        // As when signed in: the reply grows, then completes.
        let panel = &mut a.extra.glance;
        panel.turns.push(json!({"role":"user","text":"Next"}));
        panel
            .turns
            .push(json!({"role":"assistant","text":"","partial":true}));
        (panel.request, panel.busy) = (7, true);
        assert!(a.glance_cue().thinking);
        let _ = a.glance_event(json!({"type":"delta","request":6,"text":"old"}));
        assert_eq!(a.extra.glance.turns[3]["text"], "");
        let _ = a.glance_event(json!({"type":"delta","request":7,"text":"Par"}));
        assert_eq!(a.extra.glance.turns[3]["text"], "Par");
        ask(&mut a, "while busy");
        assert_eq!(a.extra.glance.turns.len(), 4);
        let _ = a.glance(Act::Toggle);
        let done = json!({"type":"done","request":7,"text":"Partly","complete":false,
            "proposals":[{"id":"p1","version":2,"kind":"send_email","status":"pending","payload":{"to":"a@example.com"}}]});
        let _ = a.glance_event(done.clone());
        let panel = &a.extra.glance;
        assert_eq!((panel.busy, panel.cheers, panel.badge), (false, 2, true));
        assert_eq!(panel.turns[3]["text"], "Partly");
        assert_eq!(panel.turns[4]["role"], "note");
        assert!(a.glance_cue().badge);
        // The same reply again changes nothing.
        let _ = a.glance_event(done);
        assert_eq!(a.extra.glance.cheers, 2);
        // A problem takes the place of an empty reply; the next question clears it.
        let panel = &mut a.extra.glance;
        panel
            .turns
            .push(json!({"role":"assistant","text":"","partial":true}));
        (panel.request, panel.busy) = (8, true);
        let _ = a.glance_event(json!({"type":"failed","request":8,"text":"Glance is busy."}));
        let panel = &a.extra.glance;
        assert_eq!(
            panel.turns.last().unwrap(),
            &json!({"role":"note","text":"Glance is busy."})
        );
        assert!(!panel.busy && panel.turns.len() == 6);
        // What comes back about a proposal lands on its card.
        a.extra.glance.deciding.push("p1".into());
        let _ = a.glance_event(json!({"type":"proposal","id":"p1","error":"Too late.",
            "proposal":{"id":"p1","version":3,"status":"failed"}}));
        let p = &a.extra.glance.turns[3]["proposals"][0];
        assert_eq!(
            (&p["version"], &p["_error"]),
            (&json!(3), &json!("Too late."))
        );
        assert!(a.extra.glance.deciding.is_empty());
        let _ = a.view();
    }
    #[test]
    fn a_draft_goes_into_the_open_conversation() {
        let mut a = App::new(true);
        let _ = a.glance(Act::Use("See you at six".into()));
        assert_eq!(a.drafts["1"], "See you at six");
        assert_eq!(a.extra.editor.text().trim(), "See you at six");
        let _ = a.update(Msg::Send);
        assert_eq!(a.history["1"].last().unwrap()["text"], "See you at six");
        // Away from the inbox he only hops.
        a.screen = Screen::Account;
        let _ = a.glance(Act::Toggle);
        assert!(!a.extra.glance.open && a.extra.glance.cheers == 1);
    }
}
