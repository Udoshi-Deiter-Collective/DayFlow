---
quick_id: 261224-vnn
type: quick
description: Tell people with an open tab that a new version of DayFlow is live
date: 2026-12-24
---

# Quick 261224-vnn — New version notice

## Finding

Only a page load fetches a new version. A tab that stays open, also over a sign-out and sign-in, keeps
running the old code, security fixes included. A lazily loaded part that is gone makes the page blank.

## Tasks

1. **Build id.** A Vite plugin derives an id from the content of `dist` (both clients), writes it to
   `version.json` and into a meta tag of both pages. A page without an id (dev, offline copy) never asks.
2. **When to ask.** One pure module with an injected clock: visible again, back online, after signing
   in, every 15 minutes while visible; at least a minute apart; silent on any failure. Before the notice
   comes up, the page itself is fetched and must carry the new id, so a reload is certain to clear it.
3. **Notice.** One plain DOM bar for both clients at the end of the page. It waits for an open modal
   dialog to close. "Later" holds for a day, until the next sign-in, or until a newer version.
4. **Reload.** Save what saves itself, wait for it, and ask when typed text would be lost.
5. **Missing parts.** A failed lazy load shows the notice, or a panel in place of a view.
6. **Tests.** Unit, build, and both clients in the browser.

## Constraints

- Web only, no new dependency, `STATE.md` untouched. The relay and `packages/core` stay as they are.
