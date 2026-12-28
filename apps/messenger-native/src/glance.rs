//! Glance, standing in the header: the companion of the web app's `GlanceLauncher`
//! (`apps/web/src/workspace/glance`), as a figure that breathes, blinks, paces across the top of
//! the window and dances now and then. A press on him opens his panel (`glance_view.rs`).
//!
//! `cut-glance.py` cuts his portrait into six parts. Each frame they are placed by a pose and
//! painted into one small picture, as the orbit behind him is: the renderer is handed one image,
//! whatever it is, and the same picture comes out with or without a graphics card.
//!
//! When he may move follows ADR-0014, exemption 5, as `glanceMotion.ts` does: the loops of an idle
//! Glance are decoration and stop when the window is not in use or his panel is open. Thinking and
//! cheering were asked for, and stop only with the window or under reduced motion.
use crate::Msg;
use iced::widget::canvas::{self, Frame, Image};
use iced::widget::image::Handle;
use iced::{mouse, Point, Rectangle, Renderer, Theme};
use image::{imageops::FilterType, Rgba32FImage};
use std::f32::consts::{PI, TAU};
use std::sync::{LazyLock, Mutex, OnceLock};
use std::time::{Duration, Instant};

const SHEET: &[u8] = include_bytes!("../assets/glance.png");
// From `cut-glance.py`, in the units of a cell of the sheet.
const CELL: (usize, usize) = (176, 240);
const NECK: (f32, f32) = (95.3, 142.8);
const SHOULDER_LEFT: (f32, f32) = (63.1, 152.2);
const SHOULDER_RIGHT: (f32, f32) = (128.9, 148.8);
const EYE_LEFT: [f32; 4] = [63.3, 94.6, 14.4, 17.3];
const EYE_RIGHT: [f32; 4] = [128.3, 75.1, 13.8, 17.0];
/// The parts in the order they are painted.
const FOOT_LEFT: usize = 0;
const FOOT_RIGHT: usize = 1;
const BODY: usize = 2;
const ARM_LEFT: usize = 3;
const ARM_RIGHT: usize = 4;
const HEAD: usize = 5;

/// How tall he stands, in points, and the picture he is painted into. The header is 76 high.
const TALL: f32 = 58.;
const TILE: (f32, f32) = (76., 76.);
const GROUND: f32 = 71.;
/// Points a second, and steps a second, when he walks.
const SPEED: f32 = 46.;
const STRIDE: f32 = 2.3;
const DANCE: f32 = 3.2;
const CHEER: f32 = 1.3;
const BLINK: f32 = 0.2;
const AMBER: [f32; 3] = [1., 0.63, 0.16];
const VISOR: [f32; 3] = [0.13, 0.05, 0.03];

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Act {
    Idle,
    /// Where to, and whether to turn for home after a look around.
    Walk(f32, bool),
    Look(f32),
    Dance(f32),
    Cheer(f32),
}
/// What the app tells him each frame.
#[derive(Clone, Copy, Default, PartialEq)]
pub struct Cue {
    /// The window is not in use, or the system asks for less motion: nothing moves.
    pub still: bool,
    /// His panel is open: no idle loops.
    pub open: bool,
    /// A reply is on its way.
    pub thinking: bool,
    /// Goes up with each reply that completes.
    pub cheers: u32,
    pub badge: bool,
}
/// Where the parts are for one picture. Lengths are in cell units, turns in radians.
#[derive(Clone, Copy, Default, PartialEq, Debug)]
pub struct Pose {
    pub hop: f32,
    pub stretch: f32,
    pub body: f32,
    pub head: f32,
    pub arms: [f32; 2],
    pub feet: [f32; 2],
    pub blink: bool,
    pub mirror: bool,
    pub dots: Option<f32>,
}
pub struct Puppet {
    pub x: f32,
    pub act: Act,
    /// Faces left as drawn.
    pub right: bool,
    clock: f32,
    blink: f32,
    until_blink: f32,
    until_pace: f32,
    until_dance: f32,
    cheers: u32,
    seed: u64,
}
impl Puppet {
    /// The seed is all the chance there is in him, so a test can know what he does next.
    pub fn new(seed: u64) -> Self {
        Self {
            x: f32::NAN,
            act: Act::Idle,
            right: false,
            clock: 0.,
            blink: 0.,
            until_blink: 4.,
            // Soon after the window opens, so that he is seen to be alive.
            until_pace: 10.,
            until_dance: 75.,
            cheers: 0,
            seed: seed | 1,
        }
    }
    fn chance(&mut self) -> f32 {
        self.seed ^= self.seed << 13;
        self.seed ^= self.seed >> 7;
        self.seed ^= self.seed << 17;
        (self.seed >> 40) as f32 / (1u64 << 24) as f32
    }
    fn between(&mut self, low: f32, high: f32) -> f32 {
        low + (high - low) * self.chance()
    }
    fn rest(&mut self) {
        self.act = Act::Idle;
        self.clock = 0.;
    }
    /// Moves him on by `dt` seconds. He stands at `home` and paces between `low` and `high`.
    pub fn advance(&mut self, dt: f32, home: f32, (low, high): (f32, f32), cue: Cue) {
        if self.x.is_nan() || (self.act == Act::Idle && (self.x - home).abs() > 0.5) {
            // The window opened or changed its width.
            self.x = home;
        }
        let cheered = std::mem::replace(&mut self.cheers, cue.cheers) != cue.cheers;
        if cue.still {
            return;
        }
        if cheered {
            self.act = Act::Cheer(CHEER);
            self.clock = 0.;
        }
        self.clock += dt;
        self.blink = (self.blink - dt).max(0.);
        match self.act {
            Act::Idle if cue.open || cue.thinking => {}
            Act::Idle => {
                self.until_blink -= dt;
                self.until_pace -= dt;
                self.until_dance -= dt;
                if self.until_blink <= 0. {
                    self.blink = BLINK;
                    self.until_blink = self.between(5.2, 8.6);
                }
                if self.until_dance <= 0. {
                    self.until_dance = self.between(240., 600.);
                    self.act = Act::Dance(DANCE);
                    self.clock = 0.;
                } else if self.until_pace <= 0. && high - low > 120. {
                    self.until_pace = self.between(45., 120.);
                    // To the far side of where he stands, so that the walk is worth watching.
                    let far = if home - low > high - home { low } else { high };
                    let to = self.between(far, (far + home) / 2.);
                    self.act = Act::Walk(to, true);
                    self.clock = 0.;
                }
            }
            Act::Walk(to, turn) => {
                let to = if cue.open && turn {
                    home
                } else {
                    to.clamp(low, high)
                };
                let turn = turn && !cue.open;
                self.act = Act::Walk(to, turn);
                self.right = to > self.x;
                let step = SPEED * dt;
                if (to - self.x).abs() <= step {
                    self.x = to;
                    self.clock = 0.;
                    self.act = if turn { Act::Look(1.4) } else { Act::Idle };
                    if !turn {
                        self.right = false;
                    }
                } else {
                    self.x += step.copysign(to - self.x);
                }
            }
            Act::Look(left) if left <= dt => {
                self.act = Act::Walk(home, false);
                self.clock = 0.;
            }
            Act::Look(left) => self.act = Act::Look(left - dt),
            Act::Dance(left) | Act::Cheer(left) if left <= dt => {
                self.right = false;
                self.rest()
            }
            Act::Dance(left) => self.act = Act::Dance(left - dt),
            Act::Cheer(left) => self.act = Act::Cheer(left - dt),
        }
    }
    /// Whether the next picture will differ from this one soon enough to need thirty a second.
    pub fn lively(&self, cue: Cue) -> bool {
        !cue.still && (self.act != Act::Idle || cue.thinking || self.blink > 0.)
    }
    pub fn pose(&self, cue: Cue) -> Pose {
        let t = self.clock;
        let mut pose = Pose {
            stretch: 1.,
            // The portrait faces right, so it is the walk to the left that is turned over.
            mirror: matches!(self.act, Act::Walk(..) | Act::Look(_)) && !self.right,
            blink: self.blink > 0.,
            ..Default::default()
        };
        match self.act {
            Act::Idle if cue.thinking => {
                pose.head = 0.13 + (t * 2.1).sin() * 0.03;
                pose.body = (t * 2.1).sin() * 1.5;
                pose.arms = [0.08, -0.42];
                pose.dots = Some(t);
            }
            Act::Idle if cue.open || cue.still => {}
            Act::Idle => {
                pose.body = (t * 1.7).sin() * 2.2;
                pose.arms = [(t * 1.7).sin() * 0.04, -(t * 1.7).sin() * 0.04];
            }
            Act::Walk(..) => {
                let swing = (t * STRIDE * TAU).sin();
                pose.feet = [swing.max(0.) * 15., (-swing).max(0.) * 15.];
                pose.body = -swing.abs() * 5.;
                pose.arms = [swing * 0.42, -swing * 0.42];
                pose.head = swing * 0.05;
            }
            Act::Look(_) => pose.head = (t * 4.5).sin() * 0.11,
            Act::Dance(_) => {
                let beat = t * 2.2;
                let side = (beat * PI).sin();
                pose.hop = side.abs() * 26.;
                pose.stretch = 1. + (beat * TAU).sin() * 0.05;
                pose.arms = [side.max(0.) * 2.1, -(-side).max(0.) * 2.1];
                pose.head = side * 0.17;
                pose.feet = [(-side).max(0.) * 8., side.max(0.) * 8.];
                pose.mirror = (beat as u32 / 2) % 2 == 1;
            }
            Act::Cheer(_) => {
                let up = (t / CHEER * PI).sin();
                pose.hop = (t * 3. * PI).sin().abs() * 20. * up;
                pose.arms = [2.3 * up, -2.3 * up];
                pose.head = -0.08 * up;
            }
        }
        pose
    }
}

/// The parts at the size they are painted at, colour already multiplied by strength.
struct Parts {
    /// Pixels to a cell unit.
    k: f32,
    wide: usize,
    high: usize,
    cells: Vec<Vec<[f32; 4]>>,
}
impl Parts {
    fn new(k: f32) -> Self {
        let mut sheet = image::load_from_memory(SHEET)
            .expect("bundled Glance parts")
            .into_rgba32f();
        // As for the logo: filter multiplied colours, or the clear ground bleeds into the edges.
        for pixel in sheet.pixels_mut() {
            let alpha = pixel[3];
            for c in &mut pixel.0[..3] {
                *c *= alpha;
            }
        }
        let wide = ((CELL.0 as f32 * k).round() as usize).max(1);
        let high = ((CELL.1 as f32 * k).round() as usize).max(1);
        let cells = (0..6)
            .map(|i| {
                let cell = image::imageops::crop_imm(
                    &sheet,
                    (i * CELL.0) as u32,
                    0,
                    CELL.0 as u32,
                    CELL.1 as u32,
                )
                .to_image();
                let small: Rgba32FImage =
                    image::imageops::resize(&cell, wide as u32, high as u32, FilterType::Lanczos3);
                small
                    .pixels()
                    .map(|p| p.0.map(|c| c.clamp(0., 1.)))
                    .collect()
            })
            .collect();
        Self {
            k: high as f32 / CELL.1 as f32,
            wide,
            high,
            cells,
        }
    }
    /// The colour of a part at a place given in cell units, between its four nearest pixels.
    fn sample(&self, part: usize, x: f32, y: f32) -> [f32; 4] {
        let (x, y) = (x * self.k - 0.5, y * self.k - 0.5);
        if x < -1. || y < -1. || x >= self.wide as f32 || y >= self.high as f32 {
            return [0.; 4];
        }
        let (x0, y0) = (x.floor(), y.floor());
        let (fx, fy) = (x - x0, y - y0);
        let at = |dx: f32, dy: f32| {
            let (px, py) = (x0 + dx, y0 + dy);
            if px < 0. || py < 0. || px >= self.wide as f32 || py >= self.high as f32 {
                [0.; 4]
            } else {
                self.cells[part][py as usize * self.wide + px as usize]
            }
        };
        let (a, b, c, d) = (at(0., 0.), at(1., 0.), at(0., 1.), at(1., 1.));
        std::array::from_fn(|i| {
            (a[i] * (1. - fx) + b[i] * fx) * (1. - fy) + (c[i] * (1. - fx) + d[i] * fx) * fy
        })
    }
}
fn over(under: &mut [f32; 4], top: [f32; 4]) {
    for i in 0..4 {
        under[i] = top[i] + under[i] * (1. - top[3]);
    }
}
fn eye(x: f32, y: f32, [cx, cy, rx, ry]: [f32; 4]) -> Option<f32> {
    let (dx, dy) = ((x - cx) / (rx + 3.), (y - cy) / (ry + 3.));
    (dx * dx + dy * dy <= 1.).then_some(dy)
}
/// One picture of him, `scale` pixels to a point: its width, its height and its pixels.
fn paint(parts: &Parts, pose: Pose, badge: bool, scale: f32) -> (u32, u32, Vec<u8>) {
    let (wide, high) = (
        (TILE.0 * scale).round() as usize,
        (TILE.1 * scale).round() as usize,
    );
    let k = TALL * scale / CELL.1 as f32;
    let (middle, ground) = (wide as f32 / 2., GROUND * scale);
    let mut paint = vec![[0f32; 4]; wide * high];
    // (part, where it turns, how far, how far it is moved up)
    let placed = [
        (FOOT_LEFT, (0., 0.), 0., pose.feet[0]),
        (FOOT_RIGHT, (0., 0.), 0., pose.feet[1]),
        (BODY, (0., 0.), 0., -pose.body),
        (ARM_LEFT, SHOULDER_LEFT, pose.arms[0], -pose.body),
        (ARM_RIGHT, SHOULDER_RIGHT, pose.arms[1], -pose.body),
        (HEAD, NECK, pose.head, -pose.body),
    ];
    let turns = placed.map(|(_, _, turn, _)| (-turn).sin_cos());
    for oy in 0..high {
        for ox in 0..wide {
            let (sx, sy) = (ox as f32 + 0.5, oy as f32 + 0.5);
            let under = &mut paint[oy * wide + ox];
            // His shadow on the ground, which stays when he hops.
            let (dx, dy) = ((sx - middle) / (15. * scale), (sy - ground) / (3. * scale));
            let dark = (1. - dx * dx - dy * dy).max(0.) * 0.34 / (1. + pose.hop * 0.03);
            over(under, [0., 0., 0., dark]);
            let side = if pose.mirror { -1. } else { 1. };
            let cx = (sx - middle) * side / (k / pose.stretch) + CELL.0 as f32 / 2.;
            let cy = (sy - ground) / (k * pose.stretch) + CELL.1 as f32 + pose.hop;
            for (i, (part, pivot, _, up)) in placed.into_iter().enumerate() {
                let (vx, vy) = (cx - pivot.0, cy + up - pivot.1);
                let (sin, cos) = turns[i];
                let (px, py) = (vx * cos - vy * sin + pivot.0, vx * sin + vy * cos + pivot.1);
                let mut colour = parts.sample(part, px, py);
                if part == HEAD && pose.blink && colour[3] > 0.5 {
                    if let Some(dy) = eye(px, py, EYE_LEFT).or(eye(px, py, EYE_RIGHT)) {
                        // A closed eye is a thin line of its own light.
                        let lid = if dy.abs() < 0.16 { AMBER } else { VISOR };
                        colour = [lid[0], lid[1], lid[2], 1.];
                    }
                }
                over(under, colour);
            }
        }
    }
    let mut disc = |x: f32, y: f32, r: f32, colour: [f32; 3], strength: f32| {
        let (x, y, r) = (x * scale, y * scale, r * scale);
        for oy in (y - r - 1.).max(0.) as usize..((y + r + 2.) as usize).min(high) {
            for ox in (x - r - 1.).max(0.) as usize..((x + r + 2.) as usize).min(wide) {
                let d = ((ox as f32 + 0.5 - x).powi(2) + (oy as f32 + 0.5 - y).powi(2)).sqrt();
                let a = (r - d + 0.5).clamp(0., 1.) * strength;
                over(
                    &mut paint[oy * wide + ox],
                    [colour[0] * a, colour[1] * a, colour[2] * a, a],
                );
            }
        }
    };
    let top = GROUND - TALL - (pose.hop - pose.body) * TALL / CELL.1 as f32;
    if let Some(t) = pose.dots {
        for i in 0..3 {
            let pulse = 0.35 + 0.65 * ((t * 4. - i as f32 * 0.9).sin() * 0.5 + 0.5);
            disc(
                TILE.0 / 2. - 7. + i as f32 * 7.,
                top - 5.,
                2.1,
                AMBER,
                pulse,
            );
        }
    }
    if badge {
        disc(TILE.0 / 2. + 17., top + 9., 5.5, VISOR, 1.);
        disc(TILE.0 / 2. + 17., top + 9., 4., AMBER, 1.);
    }
    let mut out = Vec::with_capacity(wide * high * 4);
    for p in paint {
        // The renderer wants colour that is not multiplied.
        let a = p[3].clamp(0., 1.);
        for c in &p[..3] {
            out.push(if a > 0. {
                ((c / a).clamp(0., 1.) * 255.).round() as u8
            } else {
                0
            });
        }
        out.push((a * 255.).round() as u8);
    }
    (wide as u32, high as u32, out)
}

/// Whether the system asks for less motion. Asked once: the answer is for the whole run.
pub fn reduced_motion() -> bool {
    static ASKED: OnceLock<bool> = OnceLock::new();
    *ASKED.get_or_init(|| {
        if let Ok(v) = std::env::var("DAYFLOW_REDUCED_MOTION") {
            return v != "0";
        }
        #[cfg(target_os = "linux")]
        {
            std::process::Command::new("gsettings")
                .args(["get", "org.gnome.desktop.interface", "enable-animations"])
                .output()
                .is_ok_and(|o| o.stdout.starts_with(b"false"))
        }
        #[cfg(not(target_os = "linux"))]
        false
    })
}
/// Where he stands and how far he paces in a header this wide. `roomy` is the wide layout, in
/// which the header holds the whole search button.
pub fn ground(width: f32, roomy: bool) -> (f32, (f32, f32)) {
    let name = 236.;
    let tools = if roomy { 548. } else { 296. };
    let home = ((name + width - tools) / 2.).clamp(name, (width - 150.).max(name));
    // Not over the buttons that close and resize the window.
    (home, (34., (width - 176.).max(34.)))
}
struct Stage {
    puppet: Puppet,
    last: Option<Instant>,
    parts: Option<Parts>,
    /// No graphics card: each picture then has the whole header painted again.
    soft: bool,
}
static STAGE: LazyLock<Mutex<Stage>> = LazyLock::new(|| {
    let seed = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(7, |d| d.as_nanos() as u64);
    Mutex::new(Stage {
        puppet: Puppet::new(seed),
        last: None,
        parts: None,
        soft: false,
    })
});
/// Where a press counts as a press on him, in points from the left of the header.
fn touches(x: f32, at: Point) -> bool {
    (at.x - x).abs() <= 23. && (8. ..=74.).contains(&at.y)
}
/// Glance, as a layer over the header.
pub struct Glance {
    pub cue: Cue,
    /// Pixels to a point on this display.
    pub scale: f32,
    pub roomy: bool,
}
impl canvas::Program<Msg> for Glance {
    type State = ();
    fn update(
        &self,
        _: &mut (),
        event: &iced::Event,
        bounds: Rectangle,
        cursor: mouse::Cursor,
    ) -> Option<canvas::Action<Msg>> {
        match event {
            iced::Event::Mouse(mouse::Event::ButtonPressed(mouse::Button::Left)) => {
                let x = STAGE.lock().unwrap_or_else(|e| e.into_inner()).puppet.x;
                cursor
                    .position_in(bounds)
                    .filter(|at| touches(x, *at))
                    .map(|_| {
                        canvas::Action::publish(Msg::Glance(crate::glance_view::Act::Toggle))
                            .and_capture()
                    })
            }
            iced::Event::Window(iced::window::Event::RedrawRequested(_)) if !self.cue.still => {
                let stage = STAGE.lock().unwrap_or_else(|e| e.into_inner());
                let idle = stage.puppet.act == Act::Idle && (self.cue.open && !self.cue.thinking);
                (!idle).then(|| {
                    canvas::Action::request_redraw_at(
                        Instant::now()
                            + Duration::from_millis(match stage.puppet.lively(self.cue) {
                                // Measured in software: a walk at thirty pictures a second
                                // doubled what the idle window costs; at twenty it is half that.
                                true if stage.soft => 50,
                                true => 33,
                                false => 100,
                            }),
                    )
                })
            }
            _ => None,
        }
    }
    fn draw(
        &self,
        _: &(),
        renderer: &Renderer,
        _: &Theme,
        bounds: Rectangle,
        _: mouse::Cursor,
    ) -> Vec<canvas::Geometry> {
        let scale = self.scale.clamp(0.5, 4.);
        if bounds.width < TILE.0 || bounds.height < 1. {
            return Vec::new();
        }
        let mut stage = STAGE.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        let dt = stage
            .last
            .replace(now)
            .map_or(0., |last| (now - last).as_secs_f32().min(0.25));
        stage.soft = matches!(renderer, Renderer::Secondary(_));
        let (home, range) = ground(bounds.width, self.roomy);
        stage.puppet.advance(dt, home, range, self.cue);
        let k = TALL * scale / CELL.1 as f32;
        if stage.parts.as_ref().is_none_or(|p| (p.k - k).abs() > 0.004) {
            stage.parts = Some(Parts::new(k));
        }
        let (wide, high, pixels) = paint(
            stage.parts.as_ref().unwrap(),
            stage.puppet.pose(self.cue),
            self.cue.badge,
            scale,
        );
        // On a whole pixel, or he blurs as he walks.
        let left = ((stage.puppet.x - TILE.0 / 2.) * scale).round() / scale;
        let mut frame = Frame::new(renderer, bounds.size());
        frame.draw_image(
            Rectangle::new(
                Point::new(left, bounds.height - TILE.1),
                iced::Size::new(wide as f32 / scale, high as f32 / scale),
            ),
            Image::new(Handle::from_rgba(wide, high, pixels)),
        );
        vec![frame.into_geometry()]
    }
    fn mouse_interaction(
        &self,
        _: &(),
        bounds: Rectangle,
        cursor: mouse::Cursor,
    ) -> mouse::Interaction {
        let x = STAGE.lock().unwrap_or_else(|e| e.into_inner()).puppet.x;
        if cursor.position_in(bounds).is_some_and(|at| touches(x, at)) {
            mouse::Interaction::Pointer
        } else {
            mouse::Interaction::default()
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    const RANGE: (f32, f32) = (34., 1100.);
    fn run(p: &mut Puppet, seconds: f32, cue: Cue) {
        for _ in 0..(seconds * 30.) as usize {
            p.advance(1. / 30., 480., RANGE, cue);
        }
    }
    #[test]
    fn he_paces_across_the_header_and_comes_home() {
        let mut p = Puppet::new(42);
        run(&mut p, 9., Cue::default());
        assert_eq!((p.act, p.x), (Act::Idle, 480.));
        run(&mut p, 1.5, Cue::default());
        let Act::Walk(to, true) = p.act else {
            panic!("expected a walk, got {:?}", p.act)
        };
        // To the far side, and facing the way he goes.
        assert!(to > 480. + 300. && p.right);
        // He faces the way he goes: as drawn to the right, turned over to the left.
        assert!(!p.pose(Cue::default()).mirror);
        let mut turned = false;
        let mut furthest = p.x;
        let mut looked = false;
        for _ in 0..40 * 30 {
            p.advance(1. / 30., 480., RANGE, Cue::default());
            furthest = furthest.max(p.x);
            looked |= matches!(p.act, Act::Look(_));
            turned |= matches!(p.act, Act::Walk(_, false)) && p.pose(Cue::default()).mirror;
            // His feet leave the ground only while he walks.
            let feet = p.pose(Cue::default()).feet;
            assert_eq!(
                feet != [0.; 2],
                matches!(p.act, Act::Walk(..)) && feet != [0.; 2]
            );
        }
        assert!(looked && turned && (furthest - to).abs() < 0.01);
        assert_eq!((p.act, p.x, p.right), (Act::Idle, 480., false));
    }
    #[test]
    fn the_same_seed_gives_the_same_evening() {
        let (mut a, mut b, mut c) = (Puppet::new(9), Puppet::new(9), Puppet::new(10));
        let mut danced = false;
        for _ in 0..700 * 10 {
            for p in [&mut a, &mut b, &mut c] {
                p.advance(0.1, 480., RANGE, Cue::default());
            }
            assert_eq!((a.act, a.x), (b.act, b.x));
            danced |= matches!(a.act, Act::Dance(_));
        }
        assert!(danced);
        assert_ne!(a.until_pace, c.until_pace);
    }
    #[test]
    fn he_holds_still_when_he_should() {
        // The window is not in use: nothing moves, not even a walk under way.
        let mut p = Puppet::new(42);
        run(&mut p, 12., Cue::default());
        let (x, pose) = (p.x, p.pose(Cue::default()));
        let still = Cue {
            still: true,
            ..Default::default()
        };
        run(&mut p, 30., still);
        assert_eq!((p.x, p.pose(Cue::default())), (x, pose));
        assert!(!p.lively(still));
        // His panel is open: he goes home at once, and no idle loop starts.
        let open = Cue {
            open: true,
            ..Default::default()
        };
        run(&mut p, 30., open);
        assert_eq!((p.act, p.x), (Act::Idle, 480.));
        run(&mut p, 900., open);
        assert_eq!(p.act, Act::Idle);
        assert_eq!(
            p.pose(open),
            Pose {
                stretch: 1.,
                ..Default::default()
            }
        );
        // But thinking and a cheer were asked for.
        let thinking = Cue {
            thinking: true,
            ..open
        };
        assert!(p.pose(thinking).dots.is_some() && p.lively(thinking));
        run(&mut p, 0.2, Cue { cheers: 1, ..open });
        assert!(matches!(p.act, Act::Cheer(_)));
        assert!(p.pose(open).arms[0] > 0.5);
        run(&mut p, 2., Cue { cheers: 1, ..open });
        assert_eq!(p.act, Act::Idle);
    }
    #[test]
    fn a_narrow_header_is_not_paced() {
        let (home, range) = ground(740., false);
        assert!((236. ..444.).contains(&home));
        let mut p = Puppet::new(42);
        for _ in 0..200 * 30 {
            p.advance(1. / 30., 60., (34., 100.), Cue::default());
            assert!(!matches!(p.act, Act::Walk(..)));
        }
        assert!(range.1 < 740. - 150.);
        let (home, range) = ground(1280., true);
        assert!(home > 236. && home < 1280. - 548. && range.1 > home);
    }
    #[test]
    fn the_picture_of_him() {
        let rest = Pose {
            stretch: 1.,
            ..Default::default()
        };
        for scale in [1., 1.5, 2.] {
            let parts = Parts::new(TALL * scale / CELL.1 as f32);
            let (wide, high, picture) = paint(&parts, rest, false, scale);
            assert_eq!(picture.len(), (wide * high * 4) as usize);
            assert_eq!(wide, (76. * scale) as u32);
            let solid = |x: f32, y: f32, of: &[u8]| {
                of[((y * scale) as usize * wide as usize + (x * scale) as usize) * 4 + 3]
            };
            // His body, the clear corners, and the top of his head where it should be.
            assert_eq!(solid(38., 50., &picture), 255);
            assert_eq!(solid(1., 1., &picture), 0);
            assert_eq!(solid(38., GROUND - TALL - 2., &picture), 0);
            assert!(solid(38., GROUND - TALL + 4., &picture) > 200);
            assert_eq!(picture, paint(&parts, rest, false, scale).2);
            // Mirrored, the picture is the same one turned over.
            let turned = paint(
                &parts,
                Pose {
                    mirror: true,
                    ..rest
                },
                false,
                scale,
            )
            .2;
            let w = wide as usize;
            let far = |row: usize, col: usize, of: &[u8]| of[(row * w + col) * 4 + 3] as i32;
            for row in (0..high as usize).step_by(7) {
                for col in 0..w {
                    assert!((far(row, col, &picture) - far(row, w - 1 - col, &turned)).abs() <= 2);
                }
            }
            for other in [
                Pose {
                    blink: true,
                    ..rest
                },
                Pose {
                    arms: [2., -2.],
                    ..rest
                },
                Pose { hop: 20., ..rest },
                Pose {
                    dots: Some(0.),
                    ..rest
                },
            ] {
                assert_ne!(picture, paint(&parts, other, false, scale).2);
            }
            assert_ne!(picture, paint(&parts, rest, true, scale).2);
        }
    }
}
