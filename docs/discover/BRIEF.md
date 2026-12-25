# DayFlow product tour

This brief documents the interactive `/discover` experience built from the DayFlow README, `DESIGN.md` (Cool Abyssal Liquid Glass, Source Sans 3, Lumen nine forms, and 3D Spatial Orbit), and the live web workspace. It is designed to let a visitor *feel* DayFlow's state-ordered operating surface before signing in.

Run `cd apps/web && pnpm dev` and open [/discover](http://localhost:5173/discover). The web build copies `apps/web/public/discover` into `apps/web/dist/discover`. Both Vite and `apps/web/server.mjs` serve `/discover` (with or without a trailing slash or query string) independently of the workspace at `/`. Sign-in (`/login`) and account creation (`/request-account`) links share the same origin.

[Desktop preview](../screenshots/discover-desktop.jpg) · [Phone preview](../screenshots/discover-mobile.jpg) · [Morning](../screenshots/discover-morning.jpg) · [Midday](../screenshots/discover-midday.jpg) · [Glance](../screenshots/discover-glance.jpg)

## Story, spatial craft, and interactions

| Act | Visitor's question | Interactive experience |
| --- | --- | --- |
| I · Arrival | What does a personal operating surface feel like? | Floating Liquid Glass top bar, interactive WebGL2 Living Earth (rendered from DayFlow's 4K day, night, and cloud maps with solar terminator, city lights, Fresnel limb glow, and drag inertia — falling back cleanly to `planet.webp` with tilt interaction when WebGL2 or JS is absent), and four clickable orbital satellites wired to a live Focus Callout card. |
| II · Waterfall → Orbit | Why is state-ordered better than a feed? | Toggle between a noisy 22-item Recency Waterfall and DayFlow's calm 3-column surface (Active, In brief, Calm shelf) with FLIP card physics and live KPI counters. |
| III · Thursday in orbit | How does the board shift across a day? | A 24-hour Orbital Sun Dial with four phases (`7:15 AM Personal`, `12:40 PM Work`, `6:20 PM Personal`, `10:15 PM Quiet Hours`), scroll-synced on desktop and directly scrubbable via slider or stop tabs on every screen, pairing shifting twilight skies and Scenario pills with custom Lumen horizon bars. |
| IV · Product tour & Lumen | What will I actually use inside the app? | A Liquid Glass app frame switching across all six web views (`Orbit`, `Overview`, `Watches`, `Hub`, `Why overlay`, `Glance AI`), a live Abyssal Dark / Frosted Light theme toggle on Overview, clickable spatial hotspots, a native `<dialog>` lightbox (`Esc` to close), and an interactive Lumen quantitative specimen strip (`Observed`, `Forecast`, `Provisional`, `Stale`). |
| V · Salience Engine Lab | Why do priorities move—and can I inspect or freeze them? | Drag the 5 PM rain forecast across the 50% watch line in either direction to watch deterministic FLIP reordering, live Alert Budget metering, a DayFlow Reflow Narration banner with working **Keep still** and **Undo** controls, Scenario focus (`Personal` / `Work`), and the **Why (`?`)** X-ray math overlay. |
| VI · Hub & Glance AI | How do I go from inbox to done? | Dual-pane Mail Studio + Glance drawer for Maya Chen's sample email with four local commands, an interactive **Local brain (Offline) / Cloud Gemini** engine toggle, a working **Save to Tasks / Undo** micro-flow, and a four-domain connectors bento. |
| VII · Privacy & sovereignty | What happens when I share my screen—and where does my data live? | Press **`P`** anywhere on the page (or click **Draw Privacy Curtain**) to veil financial and private watches while keeping weather and transit clear, paired with the Local SQLite → Client E2EE → Apache 2.0 architecture flow and DayFlow's non-negotiable pledge. |
| VIII · FAQ & Close | How do I start? | Native `<details>` FAQ covering guest mode, setup, scenarios, PWA install, and offline Glance, closing over an illuminated Earth horizon with `/request-account` and `/login` links. |

### Ambient DayFlow instrumentation

- **Keyboard shortcuts** mirror the real workspace without hijacking text inputs: press **`?`** (or **`W`**) to toggle Explainable Salience math overlays across live demos; press **`P`** to toggle the Privacy Curtain; press **`Esc`** to close the screenshot lightbox.
- **Motion & accessibility**: Motion defaults off under `prefers-reduced-motion: reduce`, can be toggled anytime via **Pause motion / Enable motion**, keeps clickable satellite targets stationary under the pointer (`DESIGN.md` §7), loads licensed `Source Sans 3` and `DayFlow Serif` locally from `/alpha/media/`, and degrades cleanly to a readable static tour with JavaScript disabled.

## Maintenance

- Assets live under `apps/web/public/discover/` (`index.html`, `story.css`, `story.js`, `planet.webp`, `glance.webp`, `orbit-fullscreen.webp`, `overview-dark.webp`, `overview-light.webp`, `watches.webp`, `hub.webp`, `why-overlay.webp`, `glance-drawer.webp`, `forms-gallery.webp`). The WebGL2 Earth streams `/textures/earth-day-4k.jpg`, `/textures/earth-night-4k.jpg`, and `/textures/earth-clouds-fallback.jpg`. All demos are local illustrations and never call external email, assistant, or account APIs.
- To refresh a screenshot asset, export the corresponding PNG from `docs/screenshots` to WebP at up to 1680 px wide, quality 86. Check the source for personal data before publishing.
- Colours are listed once, at the top of `story.css`. Add a new one there and refer to it; `pnpm validate:palette` refuses colours written anywhere else.
- Verification commands:
  - `pnpm exec biome check --diagnostic-level=error apps/web/public/discover/story.js apps/web/public/discover/story.css`
  - `pnpm --filter @dayflow/web exec vitest run server.test.ts`
  - `pnpm --filter @dayflow/web build`
  - Check `/discover`, `/discover/`, and `/discover?source=demo`, all six tour views, Dark/Light Overview toggle, hotspots & lightbox, Waterfall collapse, Thursday scrubber, Rain Watch both ways across 50% + Keep still/Undo, Glance commands + Local/Cloud toggle, Privacy Curtain (`P`), Why Overlay (`?`), reduced motion, no-JS static layout, and zero horizontal overflow down to 320 px.
