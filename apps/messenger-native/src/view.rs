use crate::design::center;
use crate::*;
use chrono::{DateTime, Local};
use iced::widget::{column, *};
fn clip(t: &str, n: usize) -> String {
    let mut out = t
        .replace(['\n', '\r'], " ")
        .chars()
        .take(n)
        .collect::<String>();
    if t.chars().count() > n {
        out.push('…')
    }
    out
}
fn time(at: &str) -> String {
    DateTime::parse_from_rfc3339(at)
        .map(|v| v.with_timezone(&Local).format("%-I:%M %p").to_string())
        .unwrap_or_default()
}
fn logo(size: u16, scale: f32) -> El {
    image(branding::logo(size, scale))
        .width(f32::from(size))
        .height(f32::from(size))
        .into()
}
impl App {
    pub fn person(&self, id: &str) -> (&str, bool) {
        if id == s(&self.directory, "me") {
            return ("You", true);
        }
        self.directory["people"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|v| v["id"] == id)
            .map(|o| (s(o, "name"), o["online"] == true))
            .unwrap_or(("Member", false))
    }
    pub fn title(&self, r: &V) -> (String, bool) {
        if !s(r, "title").is_empty() {
            return (s(r, "title").into(), false);
        }
        let members: Vec<_> = list(&r["members"])
            .into_iter()
            .filter(|id| id != &self.directory["me"])
            .map(|id| self.person(id.as_str().unwrap_or_default()))
            .collect();
        (
            members.iter().map(|m| m.0).collect::<Vec<_>>().join(", "),
            members.len() == 1 && members[0].1,
        )
    }
    pub fn view(&self) -> Element<'_, Msg> {
        let p = P::new(self.dark);
        let body: Element<'_, Msg> = if self.screen == Screen::Inbox {
            // Glance's panel takes the place of the shared items, and in a narrow window of the
            // list of conversations too.
            let glance = self.extra.glance.open;
            let mut panes = row![self.inbox(p)];
            if let Some(r) = self.rooms.iter().find(|r| r["id"] == self.active) {
                if (self.shared || glance) && !self.wide {
                    panes = row![];
                }
                panes = panes.push(self.thread(p, r));
                if self.shared && !glance {
                    panes = panes.push(self.details(p, r))
                }
            } else {
                panes = panes.push(
                    container(
                        column![
                            icon("messages-square", p.blue),
                            p.title("Choose a conversation"),
                            p.sub("Search your contacts or start a new chat."),
                            self.new_button(p)
                        ]
                        .extend(
                            (self.directory["transport"] == "matrix"
                                && self.directory["_backup"] != true
                                && self.rooms.iter().any(|r| r["encrypted"] == true))
                            .then(|| {
                                p.action("Read earlier messages", "key-round", Msg::Keys("status"))
                            }),
                        )
                        .align_x(Center)
                        .spacing(14),
                    )
                    .center(Fill),
                );
            }
            if glance {
                panes = panes.push(self.glance_panel(p))
            }
            panes.height(Fill).into()
        } else {
            self.card(p)
        };
        let mut layout = column![self.header(p)];
        if let Some(stage) = self.call_stage(p) {
            layout = layout.push(stage)
        }
        if !self.error.is_empty() {
            layout = layout.push(El::from(
                p.panel(
                    center(row![
                        p.txt(clip(&self.error, 126)),
                        gap(),
                        p.tool("refresh-cw", "Retry", Msg::Retry),
                        p.tool("x", "Dismiss", Msg::Close)
                    ]),
                    p.high,
                    10.,
                )
                .padding(8),
            ))
        }
        if let Some((_, pic)) = &self.extra.picture {
            layout = layout.push(
                column![
                    center(row![
                        p.title("Image preview"),
                        gap(),
                        p.tool("x", "Close preview", Msg::StopMedia)
                    ]),
                    image(pic.clone())
                        .width(Fill)
                        .height(Fill)
                        .content_fit(iced::ContentFit::Contain)
                ]
                .padding(18)
                .spacing(10)
                .height(Fill),
            );
        } else {
            layout = layout.push(body);
        }
        container(self.chrome.frame(layout.into()))
            .width(Fill)
            .height(Fill)
            .style(move |_| container::Style {
                background: Some(wash(blend(p.bg, p.blue, 0.035), p.bg)),
                border: if self.chrome.maximized {
                    Border::default()
                } else {
                    border(p.edge, 16.)
                },
                ..Default::default()
            })
            .into()
    }
    fn header(&self, _: P) -> El {
        // The top of the window is dark in both appearances, as the orbit in it is.
        let p = P::new(true);
        let mut items = center(row![
            logo(38, self.display_scale),
            label(APP_NAME, 19, p.ink, true)
        ]);
        let unread: u64 = self
            .rooms
            .iter()
            .filter_map(|room| room["unread"].as_u64())
            .sum();
        if unread > 0 && self.worker.is_some() {
            items = items.push(label(unread.to_string(), 15, p.blue, true));
        }
        let title = mouse_area(container(items.push(gap())).width(Fill).center_y(76))
            .on_press(Msg::Window(chrome::Action::Title));
        let mut items = center(row![title]);
        if self.screen == Screen::Inbox {
            // A narrow header keeps the search as an icon, which leaves Glance room to stand.
            items = items
                .push(if self.wide {
                    p.btn(
                        center(row![
                            icon("search", p.ink),
                            label("Jump to a chat", 15, p.ink, true),
                            p.sub(if cfg!(target_os = "macos") {
                                "⌘ K"
                            } else {
                                "Ctrl K"
                            })
                        ]),
                        Msg::Find,
                        3,
                    )
                    .into()
                } else {
                    p.tool("search", "Jump to a chat", Msg::Find)
                })
                .push(p.tool(
                    if self.sound { "volume-2" } else { "volume-x" },
                    "Toggle alerts",
                    Msg::Sound,
                ))
        }
        items = items.push(p.tool(
            if self.dark { "sun" } else { "moon" },
            "Switch appearance",
            Msg::Theme,
        ));
        let round = if self.chrome.maximized { 0. } else { 11. };
        let orbit = canvas(swirl::Swirl {
            pointer: self.chrome.pointer(),
            press: self.chrome.press,
            still: self.chrome.idle,
            round,
        });
        let night = container(orbit.width(Fill).height(76)).style(move |_| container::Style {
            background: Some(wash(blend(p.bg, p.blue, 0.035), p.bg)),
            border: iced::border::rounded(round),
            ..Default::default()
        });
        stack![
            night,
            container(
                items
                    .push(container(rule::vertical(1)).height(24))
                    .push(self.chrome.buttons(p))
            )
            .width(Fill)
            .center_y(76)
            .padding([0, 10]),
            canvas(glance::Glance {
                cue: self.glance_cue(),
                scale: self.display_scale,
                roomy: self.wide && self.screen == Screen::Inbox,
            })
            .width(Fill)
            .height(76)
        ]
        .into()
    }
    fn card(&self, p: P) -> El {
        let mut card = column![].spacing(16);
        match &self.screen {
            Screen::New | Screen::Invite => {
                let adding = self.screen == Screen::Invite;
                let mut people = column![].spacing(4);
                for v in list(&self.directory["people"]) {
                    let id = s(&v, "id");
                    if v["id"] == self.directory["me"]
                        || adding
                            && self.rooms.iter().any(|r| {
                                r["id"] == self.active && list(&r["members"]).contains(&v["id"])
                            })
                    {
                        continue;
                    }
                    let name = s(&v, "name");
                    let selected = self.chosen.iter().any(|i| i == id);
                    people = people.push(
                        p.btn(
                            center(row![
                                p.avatar(name, v["online"] == true),
                                p.title(name),
                                gap(),
                                icon(if selected { "check" } else { "plus" }, p.blue)
                            ]),
                            Msg::Toggle(id.into()),
                            if selected { 2 } else { 0 },
                        )
                        .width(Fill),
                    );
                }
                card = card
                    .push(center(row![
                        p.title(if adding {
                            "Conference and invite"
                        } else {
                            "New conversation"
                        }),
                        gap(),
                        p.tool("x", "Close", Msg::Close)
                    ]))
                    .push(scrollable(people).height(200));
                if adding || self.chosen.len() > 1 {
                    card = card.push(p.field("Group name", &self.group, Msg::Group))
                }
                if adding {
                    if !self.chosen.is_empty() {
                        card = card.push(p.action("Invite people", "users", Msg::Add(false)))
                    }
                    card =
                        card.push(p.action("Post meeting invite", "calendar-days", Msg::Add(true)));
                } else if !self.chosen.is_empty() {
                    card = card.push(p.action("Start chat", "messages-square", Msg::Create))
                }
            }
            Screen::Keys => {
                let k = &self.extra.keys;
                card = card.push(center(row![
                    p.title("Recovery & devices"),
                    gap(),
                    p.tool("x", "Close", Msg::Close)
                ]));
                if self.directory["_temporary"] == true {
                    card=card.push(p.sub("System keyring unavailable. Unlock it before restarting or you will need to verify again."));
                }
                if k.is_null() {
                    card = card.push(p.sub("Checking this device…"))
                } else if let Some(key) = k["key"].as_str() {
                    card = card
                        .push(p.txt(
                            "Keep this key in a safe place. It unlocks your encrypted history.",
                        ))
                        .push(p.title(key))
                        .push(p.action("Copy key", "copy", Msg::Copy(key.into())))
                        .push(p.btn(p.txt("I saved it"), Msg::Close, 3));
                } else if k["waiting"] == true {
                    if let Some(words) = k["compare"].as_str() {
                        card = card
                            .push(p.txt(
                                "Compare these seven emoji names with your other device, in order.",
                            ))
                            .push(p.title(words))
                            .push(p.action("They match", "check", Msg::Keys("match")));
                    } else {
                        card = card
                            .push(p.txt("Open Messenger in an approved browser that can read your earlier messages. Choose Continue and compare the symbols."))
                    }
                    card = card.push(p.btn(p.txt("Cancel verification"), Msg::Keys("cancel"), 3));
                } else if k["incoming"] == true {
                    card=card.push(p.txt("Only continue if you requested verification on another device you control.")).push(p.action("Compare devices","check",Msg::Keys("accept"))).push(p.btn(p.txt("Decline"),Msg::Keys("cancel"),3));
                } else if self.extra.replace {
                    card=card.push(p.txt("Your previous recovery key will stop working on every device. Save the new one immediately.")).push(p.action("Replace recovery key","check",Msg::Keys("generate"))).push(p.btn(p.txt("Cancel"),Msg::Replace,3));
                } else {
                    if let Some(result) = k["result"].as_str() {
                        card = card.push(p.title(result))
                    }
                    card = card.push(p.sub(if k["held"] == true {
                        "Backup available on this device"
                    } else {
                        "Use a browser that can read your older messages, or enter your recovery key below."
                    }));
                    if k["held"] == true && k["identity"] == true {
                        card = card.push(if k["saved"] == true {
                            p.action("Replace recovery key…", "arrow-right", Msg::Replace)
                        } else {
                            p.action("Make a recovery key", "check", Msg::Keys("generate"))
                        });
                    } else if k["saved"] == true {
                        card = card
                            .push(
                                p.field("Recovery key", &self.extra.secret, Msg::Secret)
                                    .secure(true)
                                    .on_submit(Msg::Keys("recover")),
                            )
                            .push(p.action("Restore history", "check", Msg::Keys("recover")));
                    }
                    if k["held"] == true {
                        card = card.push(p.btn(
                            p.txt("Sync earlier messages"),
                            Msg::Keys("restore"),
                            3,
                        ));
                        card =
                            card.push(p.action("Back to conversations", "arrow-left", Msg::Close));
                    }
                    card = card
                        .push(p.btn(p.txt("Verify with another device"), Msg::Keys("verify"), 3))
                        .push(p.btn(p.txt("Check again"), Msg::Keys("status"), 3));
                }
                if self.extra.key_busy && !k.is_null() && k["waiting"] != true {
                    card = card.push(p.sub("Working…"))
                }
            }
            Screen::Account => {
                card = card
                    .push(center(row![
                        p.title(APP_NAME),
                        gap(),
                        p.tool("x", "Close", Msg::Close)
                    ]))
                    .push(p.sub(concat!("Native desktop  ·  ", env!("CARGO_PKG_VERSION"))))
                    .push(p.btn(
                        p.txt(if self.extra.notifications {
                            "Disable desktop notifications"
                        } else {
                            "Enable desktop notifications"
                        }),
                        Msg::Notifications,
                        3,
                    ))
                    .extend((self.directory["transport"] == "matrix").then(|| {
                        p.btn(p.txt("Recovery & devices"), Msg::Keys("status"), 3)
                            .into()
                    }))
                    .push(p.action(
                        if self.worker.is_some() {
                            "Sign out"
                        } else {
                            "Leave demo"
                        },
                        "arrow-left",
                        Msg::Logout,
                    ))
            }
            _ => {
                card = card
                    .push(logo(68, self.display_scale))
                    .push(label(APP_NAME, 28, p.ink, true));
                match &self.screen {
                    Screen::Login if self.busy => {
                        card = card
                            .push(p.txt("Continue in your browser."))
                            .push(p.sub("After you approve Messenger, return to this window."))
                            .push(p.btn(p.txt("Cancel"), Msg::Cancel, 3))
                    }
                    Screen::Login => {
                        card = card
                            .push(p.txt("Use the browser you’ve already approved for DayFlow."))
                            .push(p.action("Sign in with browser", "arrow-right", Msg::Browser))
                    }
                    _ => card = card.push(p.sub("Connecting to DayFlow…")),
                }
            }
        }
        container(scrollable(
            p.panel(card, p.base, 24.).width(432).padding(32),
        ))
        .center(Fill)
        .into()
    }
    fn new_button(&self, p: P) -> El {
        p.action("New", "plus", Msg::New)
    }
    fn inbox(&self, p: P) -> El {
        let mut entries = column![].spacing(4);
        let query = self.search.to_lowercase();
        for r in &self.rooms {
            let id = s(r, "id");
            let (name, on) = self.title(r);
            let n = r["unread"].as_u64().unwrap_or_default();
            if self.filter == 1 && n == 0
                || self.filter == 2 && r["isGroup"] != true
                || !name.to_lowercase().contains(&query)
            {
                continue;
            }
            let last = self
                .history
                .get(id)
                .and_then(|l| l.last())
                .filter(|m| s(m, "at") >= s(&r["last"], "at"))
                .unwrap_or(&r["last"]);
            let preview = if !s(last, "text").is_empty() {
                clip(s(last, "text"), 27)
            } else if r["encrypted"] == true {
                "Encrypted conversation".into()
            } else {
                "Start a conversation".into()
            };
            let mut below = center(row![p.sub(if self.extra.calls.contains_key(id) {
                "Live call · Join".into()
            } else {
                preview
            })]);
            if n > 0 {
                below = below
                    .push(gap())
                    .push(label(n.to_string(), 14, p.blue, true))
            }
            let info = column![
                center(row![
                    p.title(clip(&name, 17)),
                    gap(),
                    label(time(s(last, "at")), 12, p.sub, false)
                ]),
                below
            ]
            .spacing(5)
            .width(Fill);
            entries = entries.push(
                p.btn(
                    center(row![p.avatar(&name, on), info]),
                    Msg::Select(id.into()),
                    if id == self.active { 2 } else { 0 },
                )
                .padding(12)
                .width(Fill),
            );
        }
        let people = list(&self.directory["people"]);
        let count = people
            .iter()
            .filter(|v| v["online"] == true && v["id"] != self.directory["me"])
            .count();
        entries = entries.push(
            container(label(format!("People  ·  {count} online"), 15, p.sub, true))
                .padding([7, 10]),
        );
        for v in people {
            let name = s(&v, "name");
            let on = v["online"] == true;
            if !name.to_lowercase().contains(&query) || v["id"] == self.directory["me"] {
                continue;
            }
            entries = entries.push(
                p.btn(
                    center(row![
                        p.avatar(name, on),
                        column![
                            p.txt(clip(name, 22)),
                            p.sub(if on { "online" } else { "offline" })
                        ],
                        gap(),
                        icon("messages-square", p.sub)
                    ]),
                    Msg::ToggleDirect(s(&v, "id").into()),
                    0,
                )
                .padding([7, 10])
                .width(Fill),
            )
        }
        let mut tabs = row![].spacing(3);
        for (i, t) in ["All", "Unread", "Groups"].into_iter().enumerate() {
            let active = self.filter == i as u8;
            tabs = tabs.push(
                p.btn(
                    container(label(t, 15, if active { p.ink } else { p.sub }, true))
                        .center_x(Fill),
                    Msg::Filter(i as u8),
                    if active { 2 } else { 0 },
                )
                .width(Fill)
                .padding([10, 3]),
            )
        }
        let profile = p
            .btn(
                center(row![
                    p.avatar("You", true),
                    column![
                        p.title("You"),
                        p.sub(if self.worker.is_none() {
                            "Demo account"
                        } else {
                            "My account"
                        })
                    ],
                    gap(),
                    icon("user", p.sub)
                ]),
                Msg::Account,
                0,
            )
            .width(Fill);
        p.panel(
            column![
                center(row![
                    label("Conversations", 19, p.ink, true),
                    gap(),
                    self.new_button(p)
                ]),
                p.field("Search chats and people", &self.search, Msg::Search)
                    .id("search"),
                p.panel(tabs, p.surface, 16.).padding(3),
                scrollable(entries).height(Fill),
                profile
            ]
            .spacing(10),
            blend(p.base, p.bg, 0.36),
            0.,
        )
        .padding(15)
        .width(if self.wide { 320 } else { 280 })
        .height(Fill)
        .into()
    }
    fn thread(&self, p: P, r: &V) -> Element<'_, Msg> {
        let (name, on) = self.title(r);
        let mut status = if r["encrypted"] == true {
            "Encrypted"
        } else if self.worker.is_none() {
            "Demo chat"
        } else {
            "Direct messages"
        }
        .to_string();
        if on {
            status.push_str("  ·  Online now")
        }
        let mut top = center(row![
            p.avatar(&name, on),
            column![p.title(clip(&name, 28)), p.sub(status)],
            gap()
        ]);
        if self.directory["calls"] == true && self.extra.session.is_none() {
            if let Some(c) = self.extra.calls.get(&self.active) {
                top = top.push(p.action(
                    "Join",
                    "phone",
                    Msg::Dial(self.active.clone(), c["video"] == true),
                ))
            } else {
                top = top
                    .push(p.tool("phone", "Voice call", Msg::Dial(self.active.clone(), false)))
                    .push(p.tool("video", "Video call", Msg::Dial(self.active.clone(), true)))
            }
        }
        top = top.push(p.tool("users", "Conference and invite", Msg::Invite));
        top = top.push(p.tool("layers", "Shared items", Msg::Shared));
        let mut messages = column![].spacing(17).padding(15).width(Fill);
        let mut day = String::new();
        let locked = self
            .history
            .get(&self.active)
            .is_some_and(|v| v.iter().any(|m| m["locked"] == true));
        let need_keys = self.worker.is_some()
            && (locked || (r["encrypted"] == true && self.directory["_backup"] == false));
        if !self.history.contains_key(&self.active) && self.worker.is_some() {
            messages = messages.push(p.sub("Loading conversation…"));
        }
        if let Some(lines) = self.history.get(&self.active) {
            if lines.len() >= 50 && lines.len() < 2000 {
                messages = messages
                    .push(container(p.btn(p.sub("Earlier messages"), Msg::More, 3)).center_x(Fill))
            }
            for m in lines {
                if let Ok(ts) = DateTime::parse_from_rfc3339(s(m, "at")) {
                    let date = ts.with_timezone(&Local).date_naive();
                    let date = if date == Local::now().date_naive() {
                        "Today".into()
                    } else {
                        date.format("%b %-d, %Y").to_string()
                    };
                    if day != date {
                        day = date;
                        messages = messages.push(center(row![
                            rule::horizontal(1),
                            p.sub(&day),
                            rule::horizontal(1)
                        ]))
                    }
                }
                let (author, _) = self.person(s(m, "senderId"));
                let own = m["senderId"] == self.directory["me"];
                let invite = if m["kind"] == "invite" {
                    serde_json::from_str::<V>(s(m, "text")).ok()
                } else {
                    None
                };
                let body = if let Some(card) = &invite {
                    s(card, "title")
                } else if s(m, "text").is_empty() {
                    s(&m["file"], "name")
                } else {
                    s(m, "text")
                };
                let fill = if own {
                    blend(p.base, p.blue, 0.18)
                } else {
                    p.high
                };
                let bubble = p
                    .btn(label(body, 17, p.ink, false), Msg::Copy(body.into()), 0)
                    .padding([12, 16])
                    .style(move |_, state| button::Style {
                        background: Some(wash(fill, blend(fill, p.surface, 0.26))),
                        border: Border {
                            radius: if own {
                                iced::border::rounded(18).radius.top_right(5)
                            } else {
                                iced::border::rounded(18).radius.top_left(5)
                            },
                            ..border(
                                if state == button::Status::Hovered {
                                    p.blue
                                } else {
                                    p.edge
                                },
                                18.,
                            )
                        },
                        ..Default::default()
                    });
                let mut content = column![
                    center(row![
                        label(author, 14, p.ink, true),
                        label(time(s(m, "at")), 12, p.sub, false),
                        p.btn(icon("heart", p.sub), Msg::Reaction(m["id"].clone()), 0)
                            .padding(3)
                    ]),
                    bubble
                ]
                .spacing(6)
                .align_x(if own { Right } else { Left });
                if let Some(card) = &invite {
                    content = content.push(p.action(
                        "Join meeting",
                        "video",
                        Msg::Dial(self.active.clone(), card["video"] == true),
                    ))
                }
                if m["file"].is_object() {
                    let file = &m["file"];
                    let mime = s(file, "mime");
                    let mut controls = center(row![
                        p.sub(format!(
                            "{} KB",
                            file["size"].as_u64().unwrap_or_default().div_ceil(1024)
                        )),
                        p.tool("download", "Save a copy", Msg::Download(file.clone()))
                    ]);
                    if let Some(pic) = self.extra.pictures.get(s(file, "id")) {
                        content = content.push(
                            p.btn(
                                image(pic.clone())
                                    .width(245)
                                    .height(155)
                                    .content_fit(iced::ContentFit::Contain),
                                Msg::Preview(file.clone()),
                                0,
                            )
                            .padding(0),
                        );
                    } else if mime.starts_with("video/")
                        || mime.starts_with("audio/")
                        || mime.starts_with("image/")
                    {
                        controls =
                            controls.push(p.tool("play", "Preview", Msg::Preview(file.clone())))
                    }
                    content = content.push(controls);
                    if let Some(v) = self.extra.video.as_ref().filter(|v| file["id"] == v.id) {
                        if let Some(frame) = &v.frame {
                            content = content.push(p.btn(
                                image(frame.clone()).width(320).height(180),
                                Msg::Pause,
                                0,
                            ))
                        }
                    }
                }
                if let Some(link) = actions::url(body) {
                    content = content.push(
                        p.btn(
                            label(clip(&link, 38), 14, p.blue, false),
                            Msg::Open(link),
                            0,
                        )
                        .padding(3),
                    );
                }
                let mut reactions = row![].spacing(2);
                if self.extra.react == m["id"] && !m["id"].is_null() {
                    for e in ["👍", "❤️", "😂", "🎉", "👀", "🔥"] {
                        reactions = reactions.push(
                            p.btn(p.txt(e), Msg::React(m["id"].clone(), e.into()), 3)
                                .padding(6),
                        )
                    }
                } else {
                    for item in list(&m["reactions"]) {
                        let by = list(&item["by"]);
                        let emoji = s(&item, "emoji");
                        reactions = reactions.push(
                            p.btn(
                                p.txt(format!("{} {}", emoji, by.len())),
                                Msg::React(m["id"].clone(), emoji.into()),
                                if by.contains(&self.directory["me"]) {
                                    2
                                } else {
                                    3
                                },
                            )
                            .padding(5),
                        )
                    }
                }
                content = content.push(reactions);
                let content = container(content).max_width(if self.wide { 420 } else { 330 });
                messages = messages.push(if own {
                    row![gap(), content]
                } else {
                    row![p.avatar(author, false), content, gap()]
                        .align_y(Bottom)
                        .spacing(9)
                })
            }
            if lines.is_empty() {
                messages = messages.push(container(p.sub("Send the first message")).center_x(Fill))
            }
        } else if self.worker.is_some() {
            messages = messages.push(p.sub("Loading conversation…"))
        }
        let mut composer = column![].spacing(6);
        if let Some((_, ratio)) = &self.extra.transfer {
            composer = composer.push(center(row![
                progress_bar(0.0..=1.0, *ratio),
                p.tool("x", "Cancel transfer", Msg::StopUpload)
            ]));
        } else if let Some(files) = self.extra.files.get(&self.active) {
            if !files.is_empty() {
                let mut staged = column![];
                for (i, path) in files.iter().enumerate() {
                    staged = staged.push(center(row![
                        icon("paperclip", p.blue),
                        p.txt(clip(
                            &path.file_name().unwrap_or_default().to_string_lossy(),
                            32
                        )),
                        gap(),
                        p.tool("x", "Remove file", Msg::Remove(i))
                    ]));
                }
                composer =
                    composer.push(scrollable(staged).height((files.len().min(3) * 46) as f32));
            }
        }
        if let Some(v) = &self.extra.video {
            composer = composer.push(center(row![
                p.tool(
                    if v.paused { "play" } else { "pause" },
                    "Play or pause",
                    Msg::Pause
                ),
                p.sub(clip(&v.name, 30)),
                gap(),
                p.tool("x", "Stop", Msg::StopMedia)
            ]));
        }
        if let Some(audio) = &self.extra.audio {
            composer = composer.push(center(row![
                p.tool(
                    if audio.sink.is_paused() {
                        "play"
                    } else {
                        "pause"
                    },
                    "Play or pause",
                    Msg::Pause
                ),
                p.sub("Audio"),
                gap(),
                p.tool("x", "Stop", Msg::StopMedia)
            ]))
        }
        if !self.extra.status.is_empty() {
            composer = composer.push(center(row![
                p.sub(&self.extra.status),
                gap(),
                p.tool("x", "Close", Msg::StopMedia)
            ]))
        }
        if let Some((link, v)) = &self.extra.preview {
            composer = composer.push(center(row![
                p.sub(v["title"].as_str().unwrap_or(link)),
                gap(),
                p.tool("x", "Remove preview", Msg::Suppress)
            ]))
        }
        if let Some(c) = &self.extra.recording {
            composer = composer.push(center(row![
                p.tool("x", "Discard recording", Msg::Discard),
                p.txt(format!("Recording  {} s", c.seconds())),
                gap(),
                p.action("Finish", "check", Msg::Record)
            ]));
        } else {
            let edit = text_editor(&self.extra.editor)
                .on_action(Msg::Edit)
                .placeholder(format!("Message {}…", clip(&name, 21)))
                .size(16)
                .height((self.extra.editor.line_count().clamp(1, 5) * 22 + 22) as f32)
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
                        Some(text_editor::Binding::Custom(Msg::Send))
                    } else {
                        text_editor::Binding::from_key_press(press)
                    }
                });
            composer = composer.push(
                row![
                    p.tool("paperclip", "Attach files", Msg::Attach),
                    edit,
                    p.tool("mic", "Record voice note", Msg::Record),
                    p.action(
                        if self.sending { "Sending…" } else { "Send" },
                        "send",
                        Msg::Send
                    )
                ]
                .align_y(Center)
                .spacing(6),
            );
        }
        let composer = container(composer)
            .padding(6)
            .style(move |_| container::Style {
                background: Some(p.surface.into()),
                border: border(p.edge, 22.),
                ..Default::default()
            });
        container(
            column![p.panel(top, p.base, 0.).padding(17).width(Fill),]
                .extend(need_keys.then(|| {
                    p.panel(
                        center(row![
                            icon("key-round", p.blue),
                            column![
                                p.title("Earlier messages"),
                                p.sub(if self.directory["_backup"] == true {
                                    "Some keys are missing."
                                } else {
                                    "Verify this computer to unlock history."
                                })
                            ],
                            gap(),
                            p.btn(
                                p.txt(if self.directory["_backup"] == true {
                                    "Sync keys"
                                } else {
                                    "Unlock"
                                }),
                                Msg::Keys("status"),
                                3
                            )
                        ]),
                        blend(p.surface, p.blue, 0.08),
                        12.,
                    )
                    .padding(10)
                    .width(Fill)
                    .into()
                }))
                .push(scrollable(messages).id("history").height(Fill))
                .push(container(composer).padding(14)),
        )
        .width(Fill)
        .height(Fill)
        .style(move |_| container::Style {
            background: Some(wash(blend(p.base, p.blue, 0.047), p.base)),
            ..Default::default()
        })
        .into()
    }
    fn details(&self, p: P, r: &V) -> El {
        let mut tabs = row![].spacing(3);
        let library = &self.extra.library;
        let shared = self.shared_items();
        let locked = shared.iter().any(|m| m["locked"] == true);
        let count = shared.iter().filter(|m| m["file"].is_object()).count();
        for (i, t) in [
            (2, format!("Files ({count})")),
            (0, "Links".into()),
            (1, "People".into()),
        ] {
            let active = self.tab == i;
            tabs = tabs.push(
                p.btn(
                    container(label(t, 15, if active { p.ink } else { p.sub }, true))
                        .center_x(Fill),
                    Msg::Tab(i),
                    if active { 2 } else { 0 },
                )
                .padding([11, 3])
                .width(Fill),
            )
        }
        let mut items = column![].spacing(16).padding(8);
        if self.tab != 1 {
            if library.loading {
                items = items.push(p.sub("Checking earlier messages…"));
            }
            if library.partial {
                items = items.push(p.sub("Some shared items couldn’t be loaded."));
            }
            if locked {
                items = items
                    .push(p.sub("Some older messages are locked. They may contain files."))
                    .push(p.btn(p.txt("Unlock history"), Msg::Keys("status"), 3));
            }
        }
        let complete = !library.partial && !library.loading && !locked && library.next.is_none();
        if self.tab == 0 {
            let mut count = 0;
            for m in &shared {
                for url in s(m, "text")
                    .split_whitespace()
                    .filter(|x| x.starts_with("https://") || x.starts_with("http://"))
                {
                    count += 1;
                    items = items.push(p.btn(
                        center(row![icon("arrow-right", p.blue), p.sub(clip(url, 22))]),
                        Msg::Open(url.into()),
                        3,
                    ))
                }
            }
            if count == 0 && complete {
                items = items.push(
                    container(
                        column![icon("file-text", p.blue), p.sub("No shared links yet")]
                            .spacing(12)
                            .align_x(Center),
                    )
                    .center_x(Fill)
                    .padding(20),
                )
            }
        } else if self.tab == 2 {
            for m in shared.iter().filter(|m| m["file"].is_object()) {
                let file = &m["file"];
                let author = if m["senderId"] == self.directory["me"] {
                    "You"
                } else {
                    self.person(s(m, "senderId")).0
                };
                let date = DateTime::parse_from_rfc3339(s(m, "at"))
                    .map(|d| d.with_timezone(&Local).format("%b %-d, %Y").to_string())
                    .unwrap_or_default();
                if let Some(pic) = self.extra.pictures.get(s(file, "id")) {
                    items = items.push(
                        p.btn(
                            image(pic.clone()).width(Fill).height(110),
                            Msg::Preview(file.clone()),
                            0,
                        )
                        .padding(0)
                        .width(Fill),
                    );
                }
                items = items.push(
                    p.btn(
                        center(row![
                            icon("download", p.blue),
                            column![
                                p.txt(clip(s(file, "name"), 23)),
                                p.sub(format!("{} · {}", clip(author, 12), date))
                            ]
                            .spacing(3)
                            .width(Fill)
                        ]),
                        Msg::Download(file.clone()),
                        3,
                    )
                    .width(Fill),
                );
            }
            if count == 0 && complete {
                items = items.push(p.sub("No shared files yet"))
            }
        } else {
            for id in list(&r["members"]) {
                let (name, on) = self.person(id.as_str().unwrap_or_default());
                items = items.push(center(row![p.avatar(name, on), p.txt(name)]))
            }
        }
        if self.tab != 1 && !library.loading && self.worker.is_some() {
            if library.next.is_some() {
                items = items.push(p.btn(p.txt("Load older items"), Msg::LoadShared(true), 3));
            }
            items = items.push(p.btn(p.sub("Refresh shared items"), Msg::LoadShared(false), 3));
        }
        p.panel(
            column![
                center(row![
                    p.title("Shared"),
                    gap(),
                    p.tool("x", "Close panel", Msg::Shared)
                ]),
                p.panel(tabs, p.surface, 16.).padding(3),
                scrollable(items)
            ]
            .spacing(15),
            blend(p.base, p.bg, 0.36),
            0.,
        )
        .width(262)
        .height(Fill)
        .padding(16)
        .into()
    }
}

impl App {
    fn call_stage(&self, p: P) -> Option<El> {
        use call::Control::*;
        if let Some((id, d)) = &self.extra.session {
            let state = d.lock().unwrap().clone();
            let name = self
                .rooms
                .iter()
                .find(|r| r["id"] == *id)
                .map(|r| self.title(r).0)
                .unwrap_or_else(|| "Meeting".into());
            let mut controls = center(row![
                p.title(clip(&name, 20)),
                p.sub(state.status),
                gap(),
                p.tool(
                    if state.muted { "mic-off" } else { "mic" },
                    "Toggle microphone",
                    Msg::Control(Mute)
                ),
                p.tool(
                    "video",
                    if state.camera {
                        "Turn camera off"
                    } else {
                        "Turn camera on"
                    },
                    Msg::Control(Camera)
                ),
                p.tool(
                    "monitor",
                    if state.share {
                        "Stop sharing"
                    } else {
                        "Share screen"
                    },
                    if state.share {
                        Msg::Control(Share)
                    } else {
                        Msg::ConfirmShare
                    }
                ),
                p.tool("users", "Participants and devices", Msg::Devices),
                p.tool(
                    if self.extra.fold {
                        "maximize-2"
                    } else {
                        "minimize-2"
                    },
                    "Resize call",
                    Msg::Fold
                ),
                p.action("Leave", "x", Msg::Control(End))
            ]);
            if !state.names.is_empty() && self.wide {
                controls = controls.push(p.sub(format!("{} here", state.names.len() + 1)))
            }
            let mut stage = column![controls].spacing(8);
            if self.extra.confirm {
                stage = stage.push(center(row![
                    p.txt("Share your entire first display with everyone in this call?"),
                    gap(),
                    p.btn(p.sub("Cancel"), Msg::ConfirmShare, 3),
                    p.action("Share", "monitor", Msg::Control(Share))
                ]));
            }
            if !state.warning.is_empty() {
                stage = stage.push(p.sub(state.warning))
            }
            if self.extra.devices {
                let mut choices = column![p.title("Call devices")].spacing(4);
                for (i, n) in state.inputs {
                    choices = choices.push(p.btn(
                        center(row![icon("mic", p.blue), p.txt(n)]),
                        Msg::Control(Input(i)),
                        3,
                    ))
                }
                for (i, n) in state.outputs {
                    choices = choices.push(p.btn(
                        center(row![icon("volume-2", p.blue), p.txt(n)]),
                        Msg::Control(Output(i)),
                        3,
                    ))
                }
                choices = choices.push(p.title("Ring someone"));
                for who in list(&self.directory["people"]) {
                    if who["id"] != self.directory["me"] {
                        choices = choices.push(p.btn(
                            center(row![icon("phone", p.blue), p.txt(s(&who, "name"))]),
                            Msg::Ring(s(&who, "id").into()),
                            3,
                        ))
                    }
                }
                stage = stage.push(scrollable(choices).height(165));
            } else if !self.extra.fold {
                if state.frames.is_empty() {
                    stage = stage.push(p.sub(if state.names.is_empty() {
                        "Waiting for others…".into()
                    } else {
                        state.names.join(", ")
                    }))
                } else {
                    let mut tiles = row![].spacing(8);
                    let focus = state.frames.contains_key(&self.extra.spotlight);
                    for (key, (who, pic)) in state.frames {
                        if focus && key != self.extra.spotlight {
                            continue;
                        }
                        tiles = tiles.push(
                            p.btn(
                                column![
                                    image(pic).height(if focus { 236 } else { 160 }).width(Fill),
                                    p.sub(who)
                                ],
                                Msg::Spotlight(key),
                                3,
                            )
                            .width(Fill)
                            .padding(8),
                        )
                    }
                    stage = stage.push(tiles)
                }
            }
            return Some(
                p.panel(stage, p.surface, 16.)
                    .padding(10)
                    .width(Fill)
                    .into(),
            );
        }
        if let Some(c) = &self.extra.incoming {
            let video = c["video"] == true;
            let id = s(c, "roomId").to_owned();
            return Some(
                p.panel(
                    center(row![
                        icon(if video { "video" } else { "phone" }, p.blue),
                        p.title(format!("{} is calling", s(c, "byName"))),
                        gap(),
                        p.btn(p.txt("Decline"), Msg::Decline(id.clone()), 3),
                        p.tool(
                            "phone",
                            "Answer with audio only",
                            Msg::Dial(id.clone(), false)
                        ),
                        p.action(
                            "Answer",
                            if video { "video" } else { "phone" },
                            Msg::Dial(id, video)
                        )
                    ]),
                    p.high,
                    16.,
                )
                .padding(10)
                .width(Fill)
                .into(),
            );
        }
        None
    }
}
