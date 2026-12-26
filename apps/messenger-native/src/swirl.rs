//! The orbit behind the header: the banner of the web app's `LoginSwirl`
//! (`apps/web/src/workspace/auth/LoginSwirl.tsx`), with the same particles, the same motion and
//! the same answer to the pointer. Numbers here are that file's; change them there first.
//!
//! It paints itself into one picture a frame. Handing the renderer some four hundred shapes a
//! frame instead took most of a processor where there is no graphics card.
use crate::{Msg, P};
use iced::widget::canvas::{self, Frame, Image};
use iced::widget::image::Handle;
use iced::{mouse, Color, Point, Rectangle, Renderer, Theme};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

const DUST: u8 = 0;
const SWIRL: u8 = 1;
const ORB: u8 = 2;
const BOKEH: u8 = 3;
/// Primary, ice, deep, star, silver, amber, mint.
const ROLES: [&str; 7] = [
    "ui-primary",
    "ui-tertiary",
    "ui-cta-top",
    "ui-on-background",
    "ui-on-surface-variant",
    "ui-warning",
    "ui-success",
];
const ICE: usize = 1;
const STAR: usize = 3;
const ROLL: f32 = -6. * std::f32::consts::PI / 180.;
/// The web app paints its glows 64 points wide; this is half of that.
const HALF: f32 = 32.;
/// How finely a glow is known from its middle to its edge.
const STEPS: usize = 96;
/// Thirty pictures a second.
const FRAME: Duration = Duration::from_millis(33);
/// Ten a second where there is no graphics card and the pointer is elsewhere. There each picture
/// makes the renderer paint that part of the window again, background and all, which measured
/// about three times what painting the orbit itself costs.
const SLOW: Duration = Duration::from_millis(100);
/// A color with its strength already in it: red, green, blue, strength.
type Light = [f32; 4];
/// A glow from its middle to its edge.
type Glow = [Light; STEPS];

struct Particle {
    tier: u8,
    role: usize,
    u: f32,
    angle: f32,
    z: f32,
    speed: f32,
    size: f32,
    alpha: f32,
    depth: f32,
    phase: f32,
    twinkle: f32,
    ox: f32,
    oy: f32,
    vx: f32,
    vy: f32,
    energy: f32,
}
struct Wave {
    x: f32,
    y: f32,
    radius: f32,
    most: f32,
    strength: f32,
}
#[derive(Default)]
struct Pointer {
    target: (f32, f32),
    x: f32,
    y: f32,
    vx: f32,
    vy: f32,
    nx: f32,
    ny: f32,
    active: bool,
    energy: f32,
}
struct Sim {
    particles: Vec<Particle>,
    waves: Vec<Wave>,
    pointer: Pointer,
    elapsed: f32,
    last: Option<Instant>,
    press: Option<u32>,
    /// The window is painted without a graphics card.
    soft: bool,
    colors: [Color; 7],
    /// With a bright middle, and without: one of each for each color.
    glows: [(Glow, Glow); 7],
    /// The picture being painted, one `Light` a point.
    paint: Vec<Light>,
}
static SIM: LazyLock<Mutex<Sim>> = LazyLock::new(|| Mutex::new(Sim::new()));

/// The web app's generator, so that the stars stand where they stand there.
fn rng(seed: u32) -> impl FnMut() -> f64 {
    let mut state = seed;
    move || {
        state = state.wrapping_add(0x6d2b_79f5);
        let mut t = (state ^ (state >> 15)).wrapping_mul(1 | state);
        t = t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t)) ^ t;
        f64::from(t ^ (t >> 14)) / 4_294_967_296.
    }
}
fn role(arm: usize, rand: &mut impl FnMut() -> f64, accents: bool) -> usize {
    if accents {
        let accent = rand();
        if accent < 0.065 {
            return 5;
        }
        if accent < 0.105 {
            return 6;
        }
    }
    let shade = rand();
    match arm {
        0 if shade < 0.58 => 0,
        0 => 2,
        1 if shade < 0.64 => 1,
        1 => 0,
        _ if shade < 0.52 => 3,
        _ => 4,
    }
}
fn particles() -> Vec<Particle> {
    let tau = std::f64::consts::TAU;
    let mut rand = rng(0x00df_0817);
    let mut all = Vec::with_capacity(385);
    // Each block draws its random numbers in the order the web app does.
    let mut push = |tier: u8, role: usize, v: [f64; 9]| {
        all.push(Particle {
            tier,
            role,
            u: v[0] as f32,
            angle: v[1] as f32,
            z: v[2] as f32,
            speed: v[3] as f32,
            size: v[4] as f32,
            alpha: v[5] as f32,
            depth: v[6] as f32,
            phase: v[7] as f32,
            twinkle: v[8] as f32,
            ox: 0.,
            oy: 0.,
            vx: 0.,
            vy: 0.,
            energy: 0.,
        })
    };
    for i in 0..170 {
        let arm = i % 3;
        let u = 0.06 + rand().powf(0.76) * 1.08;
        let on_arm = rand() < 0.64;
        let spiral =
            arm as f64 / 3. * tau + (u * 24. + 1.).ln() * 1.65 + (rand() - 0.5) * (0.45 + u * 0.9);
        let angle = if on_arm { spiral } else { rand() * tau };
        let size = rand().powi(4);
        let role = role(arm, &mut rand, false);
        push(
            DUST,
            role,
            [
                u,
                angle,
                (rand() - 0.5) * (0.12 + u * 0.18),
                0.035 + (1. - u.min(1.)) * 0.085,
                0.45 + size * 0.95,
                0.26 + rand() * 0.52,
                0.45 + rand() * 0.35,
                rand() * tau,
                0.9 + rand() * 1.9,
            ],
        );
    }
    for i in 0..165 {
        let arm = i % 3;
        let u = 0.05 + rand().powf(0.85) * 0.98;
        let spread = 0.16 + u * 0.38;
        let angle =
            arm as f64 / 3. * tau + (u * 26. + 1.).ln() * 1.72 + (rand() - 0.5) * 2. * spread;
        let size = rand().powf(2.1);
        let role = role(arm, &mut rand, true);
        push(
            SWIRL,
            role,
            [
                u,
                angle,
                (rand() - 0.5) * (0.04 + u * 0.08),
                0.11 + (1. - u.min(1.)) * 0.17,
                0.9 + size * 2.1,
                0.48 + rand() * 0.46,
                0.85 + rand() * 0.35,
                rand() * tau,
                1.1 + rand() * 1.6,
            ],
        );
    }
    for i in 0..38 {
        let arm = i % 3;
        let u = 0.14 + rand().powf(0.8) * 0.92;
        let spread = 0.14 + u * 0.32;
        let angle =
            arm as f64 / 3. * tau + (u * 26. + 1.).ln() * 1.72 + (rand() - 0.5) * 2. * spread;
        let size = rand().powf(1.8);
        let role = role(arm, &mut rand, true);
        push(
            ORB,
            role,
            [
                u,
                angle,
                (rand() - 0.5) * 0.09,
                0.09 + (1. - u.min(1.)) * 0.14,
                2.1 + size * 3.3,
                0.52 + rand() * 0.38,
                1.05 + rand() * 0.4,
                rand() * tau,
                0.7 + rand() * 1.2,
            ],
        );
    }
    for i in 0..12 {
        let arm = i % 3;
        let u = 0.28 + rand() * 0.84;
        let angle = arm as f64 / 3. * tau + (u * 20. + 1.).ln() * 1.55 + (rand() - 0.5) * 0.8;
        let role = role(arm, &mut rand, i % 5 == 0);
        push(
            BOKEH,
            role,
            [
                u,
                angle,
                (rand() - 0.5) * 0.16,
                0.045 + (1. - u.min(1.)) * 0.06,
                6.5 + rand() * 9.5,
                0.12 + rand() * 0.13,
                1.45 + rand() * 0.5,
                rand() * tau,
                0.45 + rand() * 0.55,
            ],
        );
    }
    all
}
/// A soft round glow, as the web app paints it: fourteen faint discs, and for a particle with a
/// bright middle its body and a glint of starlight.
fn glow(color: Color, star: Color, crisp: bool) -> Glow {
    std::array::from_fn(|step| {
        let d = step as f32 / (STEPS - 1) as f32 * HALF;
        let cover = |r: f32| (r - d + 0.5).clamp(0., 1.);
        let mut alpha = 0.;
        for i in 0..14 {
            let t = i as f32 / 13.;
            let ring = if crisp {
                0.022 + t * t * 0.065
            } else {
                0.018 + t * t * 0.048
            };
            alpha += ring * cover(HALF * (1. - t * 0.72)) * (1. - alpha);
        }
        let mut light = [color.r * alpha, color.g * alpha, color.b * alpha, alpha];
        if crisp {
            over(&mut light, color, 0.88 * cover(HALF * 0.29));
            over(&mut light, star, 0.82 * cover(HALF * 0.14));
        }
        light
    })
}
/// Lays a color of some strength over what is there.
fn over(under: &mut Light, color: Color, alpha: f32) {
    for (u, c) in under.iter_mut().zip([color.r, color.g, color.b, 1.]) {
        *u = c * alpha + *u * (1. - alpha)
    }
}
/// The points of a picture that a round shape of this reach can touch, with how far each is
/// from the middle of the shape.
fn around(
    width: usize,
    height: usize,
    x: f32,
    y: f32,
    reach: f32,
) -> impl Iterator<Item = (usize, f32)> {
    let span = move |at: f32, most: usize| {
        ((at - reach).floor().max(0.) as usize)..((at + reach).ceil().max(0.) as usize).min(most)
    };
    span(y, height).flat_map(move |row| {
        span(x, width).map(move |col| {
            (
                row * width + col,
                (col as f32 + 0.5 - x).hypot(row as f32 + 0.5 - y),
            )
        })
    })
}
impl Sim {
    fn new() -> Self {
        // The header is dark in both appearances, so the orbit always has its night colors.
        let colors = ROLES.map(|name| P::color(true, name));
        Self {
            particles: particles(),
            waves: Vec::new(),
            pointer: Pointer::default(),
            elapsed: 0.,
            last: None,
            press: None,
            soft: false,
            colors,
            glows: colors.map(|c| (glow(c, colors[STAR], true), glow(c, colors[STAR], false))),
            paint: Vec::new(),
        }
    }
    /// Takes in where the pointer is and whether it was pressed, in the header's own measure.
    fn sense(&mut self, at: Option<Point>, press: u32, width: f32, height: f32, still: bool) {
        let inside =
            at.filter(|p| p.x >= -16. && p.x <= width + 16. && p.y >= -16. && p.y <= height + 16.);
        let pointer = &mut self.pointer;
        match inside {
            Some(p) => {
                pointer.target = (p.x, p.y);
                if !pointer.active {
                    (pointer.x, pointer.y) = pointer.target;
                }
                pointer.active = true;
            }
            None => {
                if !pointer.active && self.last.is_none() {
                    (pointer.x, pointer.y) = (width * 0.5, height * 0.5);
                    pointer.target = (pointer.x, pointer.y);
                }
                pointer.active = false;
            }
        }
        if self.press.replace(press).is_some_and(|seen| seen != press) && !still {
            if let (Some(p), true) = (inside, self.waves.len() < 4) {
                self.waves.push(Wave {
                    x: p.x,
                    y: p.y,
                    radius: 10.,
                    most: (width * 0.38).min(280.),
                    strength: 1.,
                })
            }
        }
    }
    /// How long until the next picture: sooner while something answers the pointer.
    fn pace(&self) -> Duration {
        let stirred = self.pointer.active || self.pointer.energy > 0.02 || !self.waves.is_empty();
        if self.soft && !stirred {
            SLOW
        } else {
            FRAME
        }
    }
    fn advance(&mut self, dt: f32, width: f32, height: f32) {
        // The orbit turns by the time that passed; what pushes particles takes short steps.
        self.elapsed += dt;
        let dt = dt.min(0.05);
        let p = &mut self.pointer;
        let smooth = 1. - (-dt * 10.).exp();
        let next = (
            p.x + (p.target.0 - p.x) * smooth,
            p.y + (p.target.1 - p.y) * smooth,
        );
        p.vx = (next.0 - p.x) / dt.max(0.008);
        p.vy = (next.1 - p.y) / dt.max(0.008);
        (p.x, p.y) = next;
        let goal = if p.active { 1. } else { 0. };
        p.energy += (goal - p.energy) * (1. - (-dt * 4.5).exp());
        let lean = if p.active {
            ((p.x / width - 0.5) * 2., (p.y / height - 0.5) * 2.)
        } else {
            (0., 0.)
        };
        let tilt = 1. - (-dt * 3.5).exp();
        p.nx += (lean.0 - p.nx) * tilt;
        p.ny += (lean.1 - p.ny) * tilt;
        for wave in &mut self.waves {
            wave.radius += dt * 320.;
            wave.strength = (1. - wave.radius / wave.most).max(0.);
        }
        self.waves.retain(|wave| wave.radius < wave.most);
    }
    /// Paints the orbit `wide` by `high` points, moved on by `dt` seconds if it is turning, with
    /// its corners rounded by `round` points. The picture is red, green, blue and strength.
    fn draw(&mut self, wide: usize, high: usize, dt: Option<f32>, round: f32) -> Vec<u8> {
        let (width, height) = (wide as f32, high as f32);
        if let Some(dt) = dt {
            self.advance(dt, width, height)
        }
        let mut paint = std::mem::take(&mut self.paint);
        paint.clear();
        paint.resize(wide * high, [0.; 4]);
        let dt = dt.unwrap_or(0.).min(0.05);
        let most = (width * 0.56).max(height * 2.4);
        let focal = width.max(height) * 1.65;
        let (cx, cy) = (width * 0.54, height * 0.52);
        let pointer = &self.pointer;
        let roll = ROLL + pointer.nx * 0.035;
        let pitch =
            ((height * 0.88 / most).clamp(0.11, 0.62).acos() + pointer.ny * 0.06).clamp(0.45, 1.5);
        let (sin_roll, cos_roll) = roll.sin_cos();
        let (sin_pitch, cos_pitch) = pitch.sin_cos();
        let reach = (height * 1.45).clamp(76., 150.);
        let step = (dt * 60.).min(2.);
        let damping = 0.88f32.powf(step);
        let spring = 0.036 * step;
        // A slow pointer lets nearby particles circle it; a fast one stirs a wake.
        let calm = (1. - pointer.vx.hypot(pointer.vy) / 420.).max(0.);
        let deep = (height * 1.15).max(76.);
        for p in &mut self.particles {
            let angle = p.angle + self.elapsed * p.speed;
            let radius = p.u * most;
            let (gx, gy, gz) = (angle.cos() * radius, angle.sin() * radius, p.z * deep);
            // Tilted toward the viewer, then leaned over.
            let y3 = gy * cos_pitch - gz * sin_pitch;
            let z3 = gy * sin_pitch + gz * cos_pitch;
            let perspective = focal / (focal * 0.45).max(focal - z3);
            let home_x =
                cx + (gx * cos_roll - y3 * sin_roll) * perspective + pointer.nx * 14. * p.depth;
            let home_y =
                cy + (gx * sin_roll + y3 * cos_roll) * perspective + pointer.ny * 5. * p.depth;
            if dt > 0. {
                let (cur_x, cur_y) = (home_x + p.ox, home_y + p.oy);
                let (dx, dy) = (cur_x - pointer.x, cur_y - pointer.y);
                let dist2 = dx * dx + dy * dy;
                if pointer.energy > 0.01 && dist2 < reach * reach && dist2 > 0.01 {
                    let dist = dist2.sqrt();
                    let pull = (1. - dist / reach).powi(2) * pointer.energy;
                    let (rx, ry) = (dx / dist, dy / dist);
                    // Small particles whip around; the large ones are heavier.
                    let light = match p.tier {
                        BOKEH => 0.35,
                        ORB => 0.62,
                        _ => 1.05,
                    };
                    let around = (2.7 + calm * 1.6) * pull * light * step;
                    // Near the pointer they part; at the rim they are drawn into a ring.
                    let outward = if dist < reach * 0.46 {
                        1.55
                    } else {
                        -0.45 * calm
                    } * pull
                        * light
                        * step;
                    let wake = |v: f32| (v * 0.011).clamp(-16., 16.) * pull * light * step;
                    p.vx += -ry * around + rx * outward + wake(pointer.vx);
                    p.vy += rx * around + ry * outward + wake(pointer.vy);
                    p.energy = (p.energy + pull * 0.28 * step).min(1.);
                } else {
                    p.energy *= 0.945f32.powf(step);
                }
                // A press sends a ring outward that pushes particles and lights them briefly.
                for wave in &self.waves {
                    let (wx, wy) = (cur_x - wave.x, cur_y - wave.y);
                    let far = wx.hypot(wy);
                    let band = (far - wave.radius).abs();
                    if band < 42. && far > 1. {
                        let hit = (1. - band / 42.) * wave.strength;
                        let push = hit * if p.tier == BOKEH { 1.8 } else { 4.8 } * step;
                        p.vx += (wx / far - wy / far * 0.45) * push;
                        p.vy += (wy / far + wx / far * 0.45) * push;
                        p.energy = (p.energy + hit * 0.72).min(1.);
                    }
                }
                p.vx = (p.vx - p.ox * spring) * damping;
                p.vy = (p.vy - p.oy * spring) * damping;
                p.ox += p.vx * step;
                p.oy += p.vy * step;
            }
            let (x, y) = (home_x + p.ox, home_y + p.oy);
            let pad = p.size * 4. + 12.;
            if x < -pad || x > width + pad || y < -pad || y > height + pad {
                continue;
            }
            // The near half of the orbit is brighter and a little larger.
            let near = (0.78 + (perspective - 0.85) * 1.15).clamp(0.45, 1.22);
            let twinkle = 0.8 + 0.2 * (self.elapsed * p.twinkle + p.phase).sin();
            let alpha = (p.alpha * near * twinkle + p.energy * 0.42).min(1.);
            let size = p.size * perspective * (1. + p.energy * 0.58);
            let color = self.colors[p.role];
            let (reach, glow, alpha) = if p.tier == BOKEH {
                (size * 2.4, Some(&self.glows[p.role].1), alpha.min(0.62))
            } else if p.tier == ORB || (p.tier == SWIRL && (p.size > 1.8 || p.energy > 0.35)) {
                (size * 2.85, Some(&self.glows[p.role].0), alpha)
            } else {
                (size, None, alpha)
            };
            match glow {
                Some(glow) => shine(&mut paint, wide, high, x, y, reach, glow, alpha),
                None => {
                    for (at, d) in around(wide, high, x, y, reach + 1.) {
                        over(
                            &mut paint[at],
                            color,
                            alpha * (reach - d + 0.5).clamp(0., 1.),
                        )
                    }
                }
            }
        }
        if pointer.energy > 0.02 {
            let reach = 52. + pointer.energy * 18.;
            let strength = 0.16 * pointer.energy;
            shine(
                &mut paint,
                wide,
                high,
                pointer.x,
                pointer.y,
                reach,
                &self.glows[ICE].1,
                strength,
            )
        }
        // The header's corners are round, and the picture is not to show past them.
        if round > 0. {
            for (cx, cy) in [
                (round, round),
                (width - round, round),
                (round, height - round),
                (width - round, height - round),
            ] {
                for (at, d) in around(wide, high, cx, cy, round + 1.) {
                    let (col, row) = ((at % wide) as f32 + 0.5, (at / wide) as f32 + 0.5);
                    if (col < round || col > width - round) && (row < round || row > height - round)
                    {
                        let keep = (round - d + 0.5).clamp(0., 1.);
                        paint[at] = paint[at].map(|v| v * keep)
                    }
                }
            }
        }
        let mut bytes = Vec::with_capacity(paint.len() * 4);
        for [r, g, b, a] in &paint {
            if *a < 0.002 {
                bytes.extend([0; 4]);
                continue;
            }
            let part = |v: &f32| ((v / a).min(1.) * 255. + 0.5) as u8;
            bytes.extend([part(r), part(g), part(b), (a.min(1.) * 255. + 0.5) as u8])
        }
        self.paint = paint;
        bytes
    }
}
/// Lays a glow of this reach and strength over the picture.
#[allow(clippy::too_many_arguments)]
fn shine(
    paint: &mut [Light],
    wide: usize,
    high: usize,
    x: f32,
    y: f32,
    reach: f32,
    glow: &Glow,
    strength: f32,
) {
    for (at, d) in around(wide, high, x, y, reach) {
        let step = d / reach * (STEPS - 1) as f32;
        let Some(far) = glow.get(step as usize + 1) else {
            continue;
        };
        let (near, part) = (glow[step as usize], step.fract());
        let under = &mut paint[at];
        let alpha = (near[3] + (far[3] - near[3]) * part) * strength;
        for i in 0..4 {
            under[i] = (near[i] + (far[i] - near[i]) * part) * strength + under[i] * (1. - alpha)
        }
    }
}
/// The orbit, as a picture for the header.
pub struct Swirl {
    /// Where the pointer is in the window, when it is in the window.
    pub pointer: Option<Point>,
    /// Goes up with each press of the pointer.
    pub press: u32,
    /// Holds the picture still: the window is not the one in use.
    pub still: bool,
    /// How round the corners of the header are.
    pub round: f32,
}
impl canvas::Program<Msg> for Swirl {
    type State = ();
    /// Asks for the next picture itself, so that turning the orbit costs the rest of the window
    /// nothing: no message goes to the app and nothing else is laid out again.
    fn update(
        &self,
        _: &mut (),
        event: &iced::Event,
        _: Rectangle,
        _: mouse::Cursor,
    ) -> Option<canvas::Action<Msg>> {
        let redrawn = matches!(
            event,
            iced::Event::Window(iced::window::Event::RedrawRequested(_))
        );
        (redrawn && !self.still).then(|| {
            let pace = SIM.lock().unwrap_or_else(|e| e.into_inner()).pace();
            canvas::Action::request_redraw_at(Instant::now() + pace)
        })
    }
    fn draw(
        &self,
        _: &(),
        renderer: &Renderer,
        _: &Theme,
        bounds: Rectangle,
        _: mouse::Cursor,
    ) -> Vec<canvas::Geometry> {
        let (wide, high) = (
            bounds.width.round() as usize,
            bounds.height.round() as usize,
        );
        if wide == 0 || high == 0 || wide > 8192 || high > 512 {
            return Vec::new();
        }
        let mut sim = SIM.lock().unwrap_or_else(|e| e.into_inner());
        let at = self
            .pointer
            .filter(|_| !self.still)
            .map(|p| Point::new(p.x - bounds.x, p.y - bounds.y));
        sim.sense(at, self.press, bounds.width, bounds.height, self.still);
        let now = Instant::now();
        let dt = sim
            .last
            .replace(now)
            .filter(|_| !self.still)
            .map(|last| (now - last).as_secs_f32().clamp(0.001, 0.25));
        sim.soft = matches!(renderer, Renderer::Secondary(_));
        let picture = Handle::from_rgba(
            wide as u32,
            high as u32,
            sim.draw(wide, high, dt, self.round),
        );
        let mut frame = Frame::new(renderer, bounds.size());
        frame.draw_image(Rectangle::with_size(bounds.size()), Image::new(picture));
        vec![frame.into_geometry()]
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    const WEB: [f64; 3] = [0.24910872802138329, 0.9453050883021206, 0.19376402883790433];
    #[test]
    fn the_stars_of_the_web_app() {
        // What the web app's generator gives first for this seed.
        let mut rand = rng(0x00df_0817);
        for expected in WEB {
            assert!((rand() - expected).abs() < 1e-15);
        }
        let all = particles();
        assert_eq!(all.len(), 385);
        assert_eq!(all.iter().filter(|p| p.tier == ORB).count(), 38);
        assert!(all.iter().all(|p| p.role < 7 && p.u > 0. && p.size > 0.));
    }
    #[test]
    fn a_press_sends_a_ring_that_dies_away() {
        let mut sim = Sim::new();
        sim.sense(Some(Point::new(300., 40.)), 0, 1200., 76., false);
        sim.sense(Some(Point::new(300., 40.)), 1, 1200., 76., false);
        assert_eq!(sim.waves.len(), 1);
        for _ in 0..600 {
            sim.advance(1. / 60., 1200., 76.);
        }
        assert!(sim.waves.is_empty());
        assert!(sim.elapsed > 9.9);
        assert!(sim.pointer.energy > 0.99);
    }
    #[test]
    fn it_paints_a_picture_that_turns_and_keeps_its_corners_clear() {
        let mut sim = Sim::new();
        sim.sense(None, 0, 600., 76., false);
        let still = sim.draw(600, 76, None, 11.);
        assert_eq!(still.len(), 600 * 76 * 4);
        assert!(still.chunks(4).filter(|p| p[3] > 0).count() > 2000);
        // The very corner is outside the rounding.
        assert_eq!(still[3], 0);
        assert_eq!(still, sim.draw(600, 76, None, 11.));
        assert_ne!(still, sim.draw(600, 76, Some(0.05), 11.));
    }
}
