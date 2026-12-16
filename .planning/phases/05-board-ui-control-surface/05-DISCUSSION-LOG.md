# Phase 5: Board UI & Control Surface - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-16
**Phase:** 05-board-ui-control-surface
**Areas discussed:** Alpha prototype adoption, Board chrome & navigation, Widget card & Why overlay, Controls shelf & undo

Session note: discussion opened with a deep examination of the alpha prototype (`apps/web/public/alpha/`, ~9,200 lines) at the user's request; findings informed every area below.

---

## Alpha prototype adoption

| Option | Description | Selected |
|--------|-------------|----------|
| Drop orbit; /alpha stays a sandbox | Grid-only Phase 5 per roadmap; orbit returns as M2 ambient candidate | |
| Backlog orbit for M2 ambient family | Deferred-idea record only | |
| Keep as alternate view in Phase 5 | Grid + orbit toggle | |
| **Other (user):** Orbit becomes the PRIMARY/central element; grid is the secondary/alternative view | Significant effort already invested in the 3D sphere interface | ✓ |

**User's choice:** Orbit primary, grid secondary.
**Notes:** Follow-ups resolved the implications (below). BOARD-01/02 remain requirement-bearing; grid is the keyboard/SR-first surface.

### Follow-up: orbit motion posture at rest
| Option | Description | Selected |
|--------|-------------|----------|
| Still at rest; motion on interaction | DESIGN.md-compliant, no exemption needed | |
| Slow ambient rotation with freeze switches | Signature aesthetic; freezes under reduced-motion / Sensory Governor Still; requires named DESIGN.md exemption | ✓ |

### Follow-up: salience manifestation in orbit
| Option | Description | Selected |
|--------|-------------|----------|
| Hero docked center-front + rank-scaled nodes | Hero figure rendered front-center; tier→size, rank→proximity | ✓ |
| Proximity-only ranking | Uniform nodes, no docked hero | |
| Orbit is navigation only | Salience only in grid | |

### Follow-up: default view per form factor
| Option | Description | Selected |
|--------|-------------|----------|
| Orbit everywhere, grid one toggle away | Matches orbit-primary ruling | ✓ |
| Orbit on touch, grid on desktop | Alpha's original split | |
| User picks at first run | Deferred to onboarding | |

### Follow-up: forms rendering in orbit view
| Option | Description | Selected |
|--------|-------------|----------|
| Focus node → card spread opens | Alpha's explore pattern; nodes stay light | ✓ |
| Nodes render compact forms inline | Second renderer target; perf-heavy | |
| Forms only in grid view | Primary view data-free | |

### Briefing surface in Phase 5
| Option | Description | Selected |
|--------|-------------|----------|
| No — recap belongs to Phase 6 | TUNE-05 owns recap | |
| Minimal brief shell in Phase 5 | Nav slot + shell now; Phase 6 fills content | ✓ |

### Board data source
| Option | Description | Selected |
|--------|-------------|----------|
| Live store + cold-start | Real keyless-connector signals through engine; ENG-10 Day-0 | ✓ |
| Fixture mode first, live second | Delays M0-exit proof | |

### Alpha interaction patterns adopted (multi-select)
| Option | Description | Selected |
|--------|-------------|----------|
| Reasoned undo-ledger toasts | Plain-language reason in every undo toast | ✓ |
| Action-dispatcher as palette substrate | Typed `verb:noun` registry → ⌘K + CI orphan gate | ✓ |
| Mindful paging in feeds | Deliberate batch loading, anti-infinite-scroll | ✓ |
| Mixed appearance mode | Dark chrome + light reading; theme-system scope | (deferred) |

---

## Board chrome & navigation

### App entry
| Option | Description | Selected |
|--------|-------------|----------|
| Orbit at root; dev views tucked away | `/` = orbit; sentinel/inspector/gallery behind `?view=` dev affordance | ✓ |
| Keep sentinel default | Product surface behind query param | |

### Chrome
| Option | Description | Selected |
|--------|-------------|----------|
| One minimal header strip | Wordmark, view toggle, Tune entry, ⌘K hint, theme + Privacy toggles | ✓ |
| Header + persistent side rail | Alpha-style rails | |
| Zero chrome | Palette/keyboard only | |

### L0 quick controls placement
| Option | Description | Selected |
|--------|-------------|----------|
| Header entry → compact popover | L0 popover; Tune Board opens from there | ✓ |
| Always-visible control strip | Permanent settings chrome | |
| Palette + Tune Board only | Buried for novices | |

### Grid frame
| Option | Description | Selected |
|--------|-------------|----------|
| Centered max-width canvas | ~1280–1440 px, matches Tune Board panel | ✓ |
| Full-bleed fluid grid | Ultrawide ballooning | |
| User-selectable density | Extra knob + doubled VR surface | |

---

## Widget card & Why overlay

### Card actions access
| Option | Description | Selected |
|--------|-------------|----------|
| Hover/focus-reveal quick actions | pin · snooze · why · ⋯ overflow; keyboard focus reveals | ✓ |
| Always-visible action strip | Noise × 60 widgets | |
| Actions only in spread/menu | Two-step pinning | |

### Grid detail view
| Option | Description | Selected |
|--------|-------------|----------|
| Same card spread as orbit | One shared spread component for both surfaces | ✓ |
| In-place tier expansion | Fights the solver's committed layout | |
| Modal sheet, orbit spread separate | Two implementations | |

### Per-widget Why (BOARD-03)
| Option | Description | Selected |
|--------|-------------|----------|
| Anchored popover + spread section | One action from any widget in either view | ✓ |
| Spread section only | Two-step signature moment | |
| Dedicated side panel | Heavy chrome | |

### Board-wide Why overlay (?/W)
| Option | Description | Selected |
|--------|-------------|----------|
| Badges per widget in BOTH views | rank · score · dominant term chips; W latches | ✓ |
| Grid-only; orbit switches to grid | Primary view can't answer in place | |
| Ranked side-list overlay | Loses spatial mapping | |

---

## Controls, shelf & undo

### Calm shelf (BOARD-06)
| Option | Description | Selected |
|--------|-------------|----------|
| Grid: bottom strip · Orbit: outer quiet ring | Shared header count chip in both views | ✓ |
| Bottom strip in both views | Foreign inside the orbit | |
| Shelf as list only | Weakest never-silently-removed form | |

### History surface
| Option | Description | Selected |
|--------|-------------|----------|
| One History card in the Tune Board | Extends Phase 4 D-11 history card; unified revertible timeline | ✓ |
| Separate History view | Extra top-level surface | |
| Palette command only | Hardest to discover | |

### ⌘K palette build (BOARD-07)
| Option | Description | Selected |
|--------|-------------|----------|
| In-house on the typed action registry | Zero new dep; registry = CI gate source of truth | ✓ |
| Adopt cmdk library | New runtime dep; restyle anyway | |

### J/K/S/X triage semantics (TUNE-03)
| Option | Description | Selected |
|--------|-------------|----------|
| J/K move · S snooze · X shelve | Vim-familiar; undoable | ✓ |
| J/K move · S save/pin · X dismiss-mute | X too strong for rapid triage | |

### Satellites (wrap-up follow-up)
| Option | Description | Selected |
|--------|-------------|----------|
| Yes — ship with the orbit | External-link pills in themed rings; bookmarks only, no data/metrics | ✓ |
| Defer to a later phase | Widget nodes only | |
| Drop entirely | Browsers do bookmarks | |

---

## Claude's Discretion

Engine worker wiring + focus-lock flag collection; orbit rendering technology and node math; spread/popover/toast mechanics; React.lazy split points (~0 KB main-bundle gate); grid CSS derivation from BREAKPOINTS/TIER_SPECS; Privacy Curtain implementation per antigravity plan; first-reflow narration copy; dev-affordance design.

## Deferred Ideas

- Mixed appearance mode → backlog (theme system)
- Briefing/recap content → Phase 6 (TUNE-05)
- Onboarding wizard → Phase 8 (ONB-01..03; alpha is reference)
- Chronoscope / Lens / Glance ambient family → M2 (orbit-primary does not pull these forward)
