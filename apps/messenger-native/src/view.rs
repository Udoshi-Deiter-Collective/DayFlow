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
fn logo(size: u16) -> El {
    image(image::Handle::from_bytes(LOGO))
        .width(size)
        .height(size)
        .into()
}
impl App {
    fn person(&self, id: &str) -> (&str, bool) {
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
    fn title(&self, r: &V) -> (String, bool) {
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
        let body: El = if self.screen == Screen::Inbox {
            let mut panes = row![self.inbox(p)];
            if let Some(r) = self.rooms.iter().find(|r| r["id"] == self.active) {
                panes = panes.push(self.thread(p, r));
                if self.shared && self.wide {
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
                        .align_x(Center)
                        .spacing(14),
                    )
                    .center(Fill),
                );
            }
            panes.height(Fill).into()
        } else {
            self.card(p)
        };
        let mut layout = column![self.header(p)];
        if !self.error.is_empty() {
            layout = layout.push(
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
            )
        }
        layout = layout.push(body);
        container(layout)
            .width(Fill)
            .height(Fill)
            .style(move |_| container::Style {
                background: Some(wash(blend(p.bg, p.blue, 0.035), p.bg)),
                ..Default::default()
            })
            .into()
    }
    fn header(&self, p: P) -> El {
        let mut items = center(row![logo(38), label("Messenger", 19, p.ink, true)]);
        if self.worker.is_none() {
            items = items.push(p.sub("Demo"))
        }
        items = items.push(gap());
        if self.screen == Screen::Inbox {
            items = items
                .push(p.btn(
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
                ))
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
        stack![
            canvas(Orbit(p)).width(Fill).height(76),
            container(items).width(Fill).center_y(76).padding([0, 20])
        ]
        .into()
    }
    fn card(&self, p: P) -> El {
        let mut card = column![].spacing(16);
        match &self.screen{
 Screen::New=>{
 let mut people=column![].spacing(4);
 for v in list(&self.directory["people"]){
 let id=s(&v,"id");
 if v["id"]==self.directory["me"]{continue}
 let name=s(&v,"name");let selected=self.chosen.iter().any(|i|i==id);
 people=people.push(p.btn(center(row![p.avatar(name,v["online"]==true),p.title(name),gap(),icon(if selected{"check"}else{"plus"},p.blue)]),Msg::Toggle(id.into()),if selected{2}else{0}).width(Fill));
 }
 card=card.push(center(row![p.title("New conversation"),gap(),p.tool("x","Close",Msg::Close)]))
 .push(scrollable(people).height(200));
 if self.chosen.len()>1{card=card.push(p.field("Group name",&self.group,Msg::Group))}
 if !self.chosen.is_empty(){card=card.push(p.action("Start chat","messages-square",Msg::Create))}
 }
 Screen::Account=>card=card.push(center(row![p.title("DayFlow Messenger"),gap(),p.tool("x","Close",Msg::Close)])).push(p.txt("Native preview  ·  0.2.0")).push(p.sub("This preview supports text chats. Use DayFlow on the web for calls, attachments and key recovery.")).push(p.action(if self.worker.is_some(){"Sign out"}else{"Leave demo"},"arrow-left",Msg::Logout)),
 _=>{
 card=card.push(logo(68)).push(label("DayFlow Messenger",28,p.ink,true));
 match &self.screen{
 Screen::Login if self.busy=>card=card.push(p.txt("Continue in your browser.")).push(p.sub("After you approve Messenger, return to this window.")).push(p.btn(p.txt("Cancel"),Msg::Cancel,3)),
 Screen::Login=>card=card.push(p.txt("Use the browser you’ve already approved for DayFlow.")).push(p.action("Sign in with browser","arrow-right",Msg::Browser)),
 _=>card=card.push(p.sub("Connecting to DayFlow…"))
 }
 }}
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
                .unwrap_or(&r["last"]);
            let preview = if !s(last, "text").is_empty() {
                clip(s(last, "text"), 27)
            } else if r["encrypted"] == true {
                "Encrypted conversation".into()
            } else {
                "Start a conversation".into()
            };
            let mut below = center(row![p.sub(preview)]);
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
    fn thread(&self, p: P, r: &V) -> El {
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
        if self.wide {
            top = top.push(p.tool("layers", "Shared items", Msg::Shared))
        }
        let mut messages = column![].spacing(17).padding(15).width(Fill);
        let mut day = String::new();
        if let Some(lines) = self.history.get(&self.active) {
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
                            horizontal_rule(1),
                            p.sub(&day),
                            horizontal_rule(1)
                        ]))
                    }
                }
                let (author, _) = self.person(s(m, "senderId"));
                let own = m["senderId"] == self.directory["me"];
                let body = if s(m, "text").is_empty() && m["kind"] == "file" {
                    "Attachment · Open in DayFlow on the web"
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
                let content = column![
                    center(row![
                        label(author, 14, p.ink, true),
                        label(time(s(m, "at")), 12, p.sub, false)
                    ]),
                    bubble
                ]
                .spacing(6)
                .align_x(if own { Right } else { Left });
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
        let draft = self
            .drafts
            .get(&self.active)
            .map(String::as_str)
            .unwrap_or_default();
        let composer = p
            .panel(
                center(row![
                    p.field(&format!("Message {}…", clip(&name, 26)), draft, Msg::Draft)
                        .id("draft")
                        .on_submit(Msg::Send),
                    p.action(
                        if self.sending { "Sending…" } else { "Send" },
                        "send",
                        Msg::Send
                    )
                ]),
                p.surface,
                22.,
            )
            .padding(6);
        container(column![
            p.panel(top, p.base, 0.).padding(17).width(Fill),
            scrollable(messages)
                .id(scrollable::Id::new("history"))
                .height(Fill),
            container(composer).padding(14)
        ])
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
        for (i, t) in ["Links", "People"].into_iter().enumerate() {
            let active = self.tab == i as u8;
            tabs = tabs.push(
                p.btn(
                    container(label(t, 15, if active { p.ink } else { p.sub }, true))
                        .center_x(Fill),
                    Msg::Tab(i as u8),
                    if active { 2 } else { 0 },
                )
                .width(Fill),
            )
        }
        let mut items = column![].spacing(16).padding(8);
        if self.tab == 0 {
            let mut count = 0;
            for m in self.history.get(&self.active).into_iter().flatten() {
                for url in s(m, "text")
                    .split_whitespace()
                    .filter(|x| x.starts_with("https://") || x.starts_with("http://"))
                {
                    count += 1;
                    items = items.push(p.btn(
                        center(row![icon("copy", p.blue), p.sub(clip(url, 24))]),
                        Msg::Copy(url.into()),
                        3,
                    ))
                }
            }
            if count == 0 {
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
        } else {
            for id in list(&r["members"]) {
                let (name, on) = self.person(id.as_str().unwrap_or_default());
                items = items.push(center(row![p.avatar(name, on), p.txt(name)]))
            }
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
