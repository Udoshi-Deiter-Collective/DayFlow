use crate::{El, Msg};
use iced::{alignment::Vertical, widget::*, *};
use std::sync::LazyLock;
pub const FONT: Font = Font::with_name("Source Sans 3 ExtraLight");
pub const BOLD: Font = Font {
    weight: font::Weight::Semibold,
    ..FONT
};
static COLORS: LazyLock<serde_json::Value> =
    LazyLock::new(|| serde_json::from_str(include_str!("../assets/colors.json")).unwrap());
static ICONS: LazyLock<serde_json::Value> =
    LazyLock::new(|| serde_json::from_str(include_str!("../assets/icons.json")).unwrap());
pub fn icon(name: &str, c: Color) -> El {
    let b = ICONS[name].as_str().unwrap().as_bytes();
    svg(svg::Handle::from_memory(b))
        .width(18)
        .height(18)
        .style(move |_, _| svg::Style { color: Some(c) })
        .into()
}
pub fn label(v: impl Into<String>, size: u16, color: Color, bold: bool) -> El {
    text(v.into())
        .font(if bold { BOLD } else { FONT })
        .size(size)
        .color(color)
        .shaping(text::Shaping::Advanced)
        .into()
}
pub fn gap() -> Space {
    horizontal_space()
}
pub fn center(items: Row<'static, Msg>) -> Row<'static, Msg> {
    items.align_y(Vertical::Center).spacing(9)
}
pub fn fade(c: Color, a: f32) -> Color {
    Color { a, ..c }
}
pub fn blend(a: Color, b: Color, t: f32) -> Color {
    Color::from_rgb(
        a.r + (b.r - a.r) * t,
        a.g + (b.g - a.g) * t,
        a.b + (b.b - a.b) * t,
    )
}
pub fn border(c: Color, r: f32) -> Border {
    Border {
        color: c,
        width: 1.,
        radius: r.into(),
    }
}
pub fn wash(a: Color, b: Color) -> Background {
    gradient::Linear::new(Radians(std::f32::consts::PI))
        .add_stop(0., a)
        .add_stop(1., b)
        .into()
}
#[derive(Clone, Copy)]
pub struct P {
    pub dark: bool,
    pub bg: Color,
    pub base: Color,
    pub surface: Color,
    pub high: Color,
    pub ink: Color,
    pub sub: Color,
    pub edge: Color,
    pub blue: Color,
    pub on: Color,
    pub green: Color,
}
impl P {
    pub fn new(dark: bool) -> Self {
        let c = |n: &str| Self::color(dark, n);
        Self {
            dark,
            bg: c("ui-background"),
            base: c("ui-surface"),
            surface: c("ui-surface-container"),
            high: c("ui-surface-container-high"),
            ink: c("ink-primary"),
            sub: c("ink-secondary"),
            edge: c("ui-outline-variant"),
            blue: c("ui-primary"),
            on: c("ui-on-primary"),
            green: c("ui-success"),
        }
    }
    fn color(dark: bool, n: &str) -> Color {
        let rgb = COLORS[if dark {
            "emberline-dark"
        } else {
            "emberline-light"
        }][n]
            .as_u64()
            .unwrap();
        Color::from_rgb8((rgb >> 16) as u8, (rgb >> 8) as u8, rgb as u8)
    }
    pub fn panel(self, body: impl Into<El>, bg: Color, r: f32) -> Container<'static, Msg> {
        container(body.into()).style(move |_| container::Style {
            background: Some(bg.into()),
            border: border(self.edge, r),
            ..Default::default()
        })
    }
    pub fn txt(self, t: impl Into<String>) -> El {
        label(t, 16, self.ink, false)
    }
    pub fn sub(self, t: impl Into<String>) -> El {
        label(t, 14, self.sub, false)
    }
    pub fn title(self, t: impl Into<String>) -> El {
        label(t, 17, self.ink, true)
    }
    pub fn btn(self, content: impl Into<El>, msg: Msg, style: u8) -> Button<'static, Msg> {
        button(content.into())
            .on_press(msg)
            .padding([11, 13])
            .style(move |_, state| {
                let hover = matches!(state, button::Status::Hovered | button::Status::Pressed);
                let (bg, line, r) = match style {
                    1 => (self.blue, self.blue, 24.),
                    2 => (
                        blend(self.base, self.blue, 0.14),
                        fade(self.blue, 0.55),
                        14.,
                    ),
                    3 => (self.surface, self.edge, 24.),
                    _ => (Color::TRANSPARENT, Color::TRANSPARENT, 13.),
                };
                button::Style {
                    background: Some(if hover {
                        blend(if style == 0 { self.base } else { bg }, self.blue, 0.19).into()
                    } else if style == 1 {
                        wash(blend(bg, Color::WHITE, 0.09), bg)
                    } else {
                        bg.into()
                    }),
                    border: border(line, r),
                    text_color: self.ink,
                    ..Default::default()
                }
            })
    }
    pub fn action(self, name: &str, sym: &str, msg: Msg) -> El {
        self.btn(
            center(row![label(name, 15, self.on, true), icon(sym, self.on)]),
            msg,
            1,
        )
        .into()
    }
    pub fn tool(self, name: &str, hint: &str, msg: Msg) -> El {
        tooltip(
            self.btn(icon(name, self.ink), msg, 3).padding(12),
            self.sub(hint),
            tooltip::Position::Bottom,
        )
        .style(move |_| container::Style {
            background: Some(self.surface.into()),
            border: border(self.edge, 8.),
            ..Default::default()
        })
        .into()
    }
    pub fn field(self, hint: &str, value: &str, f: fn(String) -> Msg) -> TextInput<'static, Msg> {
        text_input(hint, value)
            .on_input(f)
            .size(16)
            .padding([12, 14])
            .style(move |_, state| text_input::Style {
                background: self.surface.into(),
                border: border(
                    if matches!(state, text_input::Status::Focused) {
                        self.blue
                    } else {
                        self.edge
                    },
                    15.,
                ),
                icon: self.sub,
                placeholder: self.sub,
                value: self.ink,
                selection: blend(self.base, self.blue, 0.4),
            })
    }
    pub fn avatar(self, name: &str, online: bool) -> El {
        let index = name.bytes().fold(0usize, |a, b| a.wrapping_add(b as usize)) % 8 + 1;
        let color = Self::color(self.dark, &format!("cat-{index}"));
        let initials: String = name
            .split_whitespace()
            .take(2)
            .filter_map(|x| x.chars().next())
            .collect::<String>()
            .to_uppercase();
        let face = container(label(initials, 15, self.ink, true))
            .center(44)
            .style(move |_| container::Style {
                background: Some(wash(
                    blend(self.base, color, 0.34),
                    blend(self.base, color, 0.12),
                )),
                border: border(fade(color, 0.66), 24.),
                ..Default::default()
            });
        if !online {
            return face.into();
        }
        let dot = container(Space::new(12, 12)).style(move |_| container::Style {
            background: Some(self.green.into()),
            border: border(self.base, 8.),
            ..Default::default()
        });
        stack![face, container(dot).align_right(44).align_bottom(44)].into()
    }
}
pub struct Orbit(pub P);
impl canvas::Program<Msg> for Orbit {
    type State = [canvas::Cache; 2];
    fn draw(
        &self,
        cache: &Self::State,
        renderer: &Renderer,
        _: &Theme,
        bounds: Rectangle,
        _: mouse::Cursor,
    ) -> Vec<canvas::Geometry> {
        vec![
            cache[self.0.dark as usize].draw(renderer, bounds.size(), |frame| {
                let p = self.0;
                let mut seed = 303u32;
                let mut rand = || {
                    seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                    seed as f32 / u32::MAX as f32
                };
                for _ in 0..(bounds.width * 0.84) as usize {
                    let t = rand();
                    let x = bounds.width * (0.08 + 0.92 * t);
                    let y = bounds.height
                        * (0.46 + 0.29 * (t * 9.).sin() + (rand() + rand() - 1.) * (0.22 + t));
                    let color = if rand() < 0.12 {
                        P::color(p.dark, "ui-warning")
                    } else {
                        p.blue
                    };
                    let size = 0.5 + rand().powi(8) * 1.6;
                    let a = rand() * t.min(0.65);
                    let at = Point::new(x, y);
                    if size > 1.2 {
                        for i in 1..6 {
                            frame.fill(
                                &canvas::Path::circle(at, size * i as f32),
                                fade(color, a * 0.13),
                            );
                        }
                    }
                    frame.fill(
                        &canvas::Path::circle(at, size),
                        fade(blend(color, p.ink, 0.27), a),
                    );
                }
            }),
        ]
    }
}
