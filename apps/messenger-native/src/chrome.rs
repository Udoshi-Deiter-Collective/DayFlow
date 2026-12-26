use crate::*;
use iced::widget::{column, container, mouse_area, row, tooltip, Space};
use std::time::Instant;

#[derive(Clone)]
pub enum Action {
    Resize(i8, i8),
    Pointer(Point),
    Release,
    Geometry(Option<Point>, Size),
    Position(Point),
    Title,
    Minimize,
    Maximize,
    Maximized(bool),
    Close,
}
#[derive(Default)]
pub struct Chrome {
    pub maximized: bool,
    last: Option<(Instant, Point)>,
    cursor: Point,
    pressed: Option<Point>,
    position: Option<Point>,
    size: Size,
    resizing: Option<(i8, i8, Point, Size, Point)>,
}
impl Chrome {
    pub fn update(&mut self, a: Action) -> Task<Msg> {
        match a {
            Action::Close => return window::get_latest().and_then(window::close),
            Action::Minimize => {
                return window::get_latest().and_then(|id| window::minimize(id, true))
            }
            Action::Maximize => return window::get_latest().and_then(window::toggle_maximize),
            Action::Maximized(v) => self.maximized = v,
            Action::Geometry(pos, size) => {
                self.size = size;
                if pos.is_some() {
                    self.position = pos;
                }
                return window::get_latest()
                    .and_then(window::get_maximized)
                    .map(|v| Msg::Window(Action::Maximized(v)));
            }
            Action::Position(p) => self.position = Some(p),
            Action::Title => {
                if self.last.take().is_some_and(|(at, p)| {
                    at.elapsed().as_millis() < 450 && p.distance(self.cursor) < 6.
                }) {
                    return self.update(Action::Maximize);
                }
                self.last = Some((Instant::now(), self.cursor));
                self.pressed = Some(self.cursor);
            }
            Action::Resize(x, y) => {
                self.resizing = Some((
                    x,
                    y,
                    self.cursor,
                    self.size,
                    self.position.unwrap_or_default(),
                ))
            }
            Action::Release => {
                self.resizing = None;
                self.pressed = None;
            }
            Action::Pointer(p) => {
                self.cursor = p;
                // Starting an OS drag captures subsequent clicks on some window managers.
                if self.pressed.is_some_and(|start| start.distance(p) > 3.) {
                    self.pressed = None;
                    self.last = None;
                    return window::get_latest().and_then(window::drag);
                }
                if let Some((x, y, start, sz, origin)) = self.resizing {
                    let pos = self.position.unwrap_or_default();
                    let delta = (p - start) + (pos - origin);
                    let size = Size::new(
                        (sz.width + delta.x * x as f32).max(740.),
                        (sz.height + delta.y * y as f32).max(540.),
                    );
                    let next = Point::new(
                        if x < 0 {
                            origin.x + sz.width - size.width
                        } else {
                            origin.x
                        },
                        if y < 0 {
                            origin.y + sz.height - size.height
                        } else {
                            origin.y
                        },
                    );
                    return window::get_latest().and_then(move |id| {
                        let resize = window::resize(id, size);
                        if x < 0 || y < 0 {
                            Task::batch([window::move_to(id, next), resize])
                        } else {
                            resize
                        }
                    });
                }
            }
        }
        Task::none()
    }
    pub fn buttons(&self, p: P) -> El {
        let control = |name: &str, hint: &str, a: Action| {
            let close = matches!(a, Action::Close);
            let button = p
                .btn(icon(name, p.ink), Msg::Window(a), 0)
                .padding([10, 11])
                .style(move |_, status| {
                    let hover = matches!(
                        status,
                        iced::widget::button::Status::Hovered
                            | iced::widget::button::Status::Pressed
                    );
                    iced::widget::button::Style {
                        background: hover.then_some(
                            if close {
                                Color::from_rgb8(200, 53, 65)
                            } else {
                                blend(p.surface, p.blue, 0.15)
                            }
                            .into(),
                        ),
                        border: iced::border::rounded(10),
                        ..Default::default()
                    }
                });
            tooltip(button, p.sub(hint), tooltip::Position::Bottom)
        };
        let (name, hint) = if self.maximized {
            ("copy", "Restore")
        } else {
            ("window", "Maximize")
        };
        row![
            control("minus", "Minimize", Action::Minimize),
            control(name, hint, Action::Maximize),
            control("x", "Close DayFlow Messenger", Action::Close)
        ]
        .spacing(1)
        .into()
    }
    pub fn frame<'a>(&self, inner: Element<'a, Msg>) -> Element<'a, Msg> {
        if self.maximized {
            return inner;
        }
        let edge = |x: i8, y: i8| {
            use mouse::Interaction::*;
            let cursor = match (x, y) {
                (0, _) => ResizingVertically,
                (_, 0) => ResizingHorizontally,
                _ if x == y => ResizingDiagonallyDown,
                _ => ResizingDiagonallyUp,
            };
            mouse_area(Space::new(
                if x == 0 { Fill } else { Length::Fixed(5.) },
                if y == 0 { Fill } else { Length::Fixed(5.) },
            ))
            .interaction(cursor)
            .on_press(Msg::Window(Action::Resize(x, y)))
        };
        let strip = |y| row![edge(-1, y), edge(0, y), edge(1, y)];
        container(column![
            strip(-1),
            row![edge(-1, 0), inner, edge(1, 0)].height(Fill),
            strip(1)
        ])
        .into()
    }
}
