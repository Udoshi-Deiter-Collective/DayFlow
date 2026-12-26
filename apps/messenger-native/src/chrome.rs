use crate::*;
use iced::widget::{column, container, mouse_area, row, tooltip, Space};
use std::time::Instant;

#[derive(Clone)]
pub enum Action {
    Resize(i8, i8),
    Pointer(Point),
    Release,
    Press,
    Leave,
    Geometry(window::Id, Option<Point>, Size),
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
    id: Option<window::Id>,
    last: Option<(Instant, Point)>,
    cursor: Point,
    /// The pointer is in the window.
    inside: bool,
    /// Goes up with each press of the pointer, for the orbit in the header.
    pub press: u32,
    /// The window is not the one in use.
    pub idle: bool,
    pressed: Option<Point>,
    position: Option<Point>,
    size: Size,
    #[cfg(target_os = "macos")]
    resizing: Option<(i8, i8, Point, Size, Point)>,
}
// macOS has no winit drag_resize_window. Sample the desktop pointer in
// points so window movement and cursor events cannot get out of sync.
#[cfg(target_os = "macos")]
fn desktop_pointer() -> Option<Point> {
    use core_graphics::{
        event::CGEvent,
        event_source::{CGEventSource, CGEventSourceStateID},
    };
    let source = CGEventSource::new(CGEventSourceStateID::CombinedSessionState).ok()?;
    let p = CGEvent::new(source).ok()?.location();
    Some(Point::new(p.x as f32, p.y as f32))
}

#[cfg(any(test, target_os = "macos"))]
fn drag_bounds(x: i8, y: i8, origin: Point, sz: Size, delta: iced::Vector) -> (Point, Size) {
    let size = Size::new(
        (sz.width + delta.x * x as f32).max(740.),
        (sz.height + delta.y * y as f32).max(540.),
    );
    let next = Point::new(
        origin.x + if x < 0 { sz.width - size.width } else { 0. },
        origin.y + if y < 0 { sz.height - size.height } else { 0. },
    );
    (next, size)
}

impl Chrome {
    #[cfg(target_os = "macos")]
    fn resize_mac(&self, p: Point) -> Task<Msg> {
        let (Some(id), Some((x, y, start, sz, origin))) = (self.id, self.resizing) else {
            return Task::none();
        };
        let delta = desktop_pointer()
            .map(|pos| (pos - origin) - (start - Point::ORIGIN))
            .unwrap_or_else(|| (p - start) + (self.position.unwrap_or(origin) - origin));
        let (next, size) = drag_bounds(x, y, origin, sz, delta);
        let resize = window::resize(id, size);
        if x < 0 || y < 0 {
            Task::batch([window::move_to(id, next), resize])
        } else {
            resize
        }
    }

    pub fn update(&mut self, a: Action) -> Task<Msg> {
        match a {
            Action::Close => return window::latest().and_then(window::close),
            Action::Minimize => return window::latest().and_then(|id| window::minimize(id, true)),
            Action::Maximize => return window::latest().and_then(window::toggle_maximize),
            Action::Maximized(v) => self.maximized = v,
            Action::Geometry(id, pos, size) => {
                self.id = Some(id);
                self.size = size;
                if pos.is_some() {
                    self.position = pos;
                }
                return window::is_maximized(id).map(|v| Msg::Window(Action::Maximized(v)));
            }
            Action::Position(p) => self.position = Some(p),
            Action::Press => self.press = self.press.wrapping_add(1),
            Action::Leave => self.inside = false,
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
                self.pressed = None;
                self.last = None;
                #[cfg(not(target_os = "macos"))]
                {
                    use window::Direction::*;
                    let direction = match (x, y) {
                        (-1, -1) => NorthWest,
                        (0, -1) => North,
                        (1, -1) => NorthEast,
                        (-1, 0) => West,
                        (1, 0) => East,
                        (-1, 1) => SouthWest,
                        (0, 1) => South,
                        (1, 1) => SouthEast,
                        _ => return Task::none(),
                    };
                    // The compositor needs the press serial while the button is down.
                    return self
                        .id
                        .map_or_else(Task::none, |id| window::drag_resize(id, direction));
                }
                // Winit does not implement drag_resize_window on macOS.
                #[cfg(target_os = "macos")]
                {
                    self.resizing = Some((
                        x,
                        y,
                        self.cursor,
                        self.size,
                        self.position
                            .or_else(|| {
                                desktop_pointer().map(|p| p - (self.cursor - Point::ORIGIN))
                            })
                            .unwrap_or_default(),
                    ));
                }
            }
            Action::Release => {
                #[cfg(target_os = "macos")]
                {
                    let finish = self.resize_mac(self.cursor);
                    self.resizing = None;
                    self.pressed = None;
                    return finish;
                }
                #[cfg(not(target_os = "macos"))]
                {
                    self.pressed = None;
                }
            }
            Action::Pointer(p) => {
                self.cursor = p;
                self.inside = true;
                // Starting an OS drag captures subsequent clicks on some window managers.
                if self.pressed.is_some_and(|start| start.distance(p) > 3.) {
                    self.pressed = None;
                    self.last = None;
                    return self.id.map_or_else(Task::none, window::drag);
                }
                #[cfg(target_os = "macos")]
                if self.resizing.is_some() {
                    return self.resize_mac(p);
                }
            }
        }
        Task::none()
    }
    /// Where the pointer is in the window, when it is in the window.
    pub fn pointer(&self) -> Option<Point> {
        self.inside.then_some(self.cursor)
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
            mouse_area(
                Space::new()
                    .width(if x == 0 { Fill } else { Length::Fixed(6.) })
                    .height(if y == 0 { Fill } else { Length::Fixed(6.) }),
            )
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

#[test]
fn anchored_drag_on_all_edges() {
    let origin = Point::new(-1200., 200.);
    let initial = Size::new(960., 660.);
    for x in -1..=1 {
        for y in -1..=1 {
            if x == 0 && y == 0 {
                continue;
            }
            for (step, dx, dy) in [(60., 60., 60.), (-50., -50., -50.), (-600., -220., -120.)] {
                let delta = iced::Vector::new(step * x as f32, step * y as f32);
                let (pos, size) = drag_bounds(x, y, origin, initial, delta);
                assert_eq!(size.width, initial.width + if x == 0 { 0. } else { dx });
                assert_eq!(size.height, initial.height + if y == 0 { 0. } else { dy });
                assert_eq!(pos.x, origin.x - if x < 0 { dx } else { 0. });
                assert_eq!(pos.y, origin.y - if y < 0 { dy } else { 0. });
            }
        }
    }
}
