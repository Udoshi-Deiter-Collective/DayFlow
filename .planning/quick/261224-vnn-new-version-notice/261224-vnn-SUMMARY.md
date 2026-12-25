---
quick_id: 261224-vnn
status: complete (committed on feature/new-version-notice, not pushed, not deployed)
date: 2026-12-24
---

# Quick 261224-vnn — New version notice summary

## Outcome

An open tab learns that another version is live and says "A new version of DayFlow is ready." with
"Reload" and "Later". It never reloads by itself. A lazily loaded part that is gone shows the same
notice instead of taking the page down. Both web clients and the administration run the same code.

## Deployment order

1. `assets/`, textures, media, and the files under `alpha/` other than its `index.html`. Keep old assets.
2. `alpha/index.html` and `index.html`.
3. `version.json`, last.

A tab that asks earlier gets the old id and shows nothing. In any other order nothing breaks either: a tab
fetches its own page before it shows the notice, and stays silent until that page carries the new id. A
rollback works the same way. Tabs opened before this release have no check and never show the notice.
`server.mjs` changed by one line, which keeps `version.json` out of the request log; it needs a restart
of `dayflow-web` to take effect, and nothing else depends on it.

## Decisions

- **Id:** the first 16 characters of a SHA-256 over the paths and contents in `dist`, without source
  maps. `build-id.ts` writes it to `version.json` and to a meta tag in both pages. Without an id, as in
  development and in the offline copy, a page never asks.
- **One script for both clients:** the notice is plain DOM in `src/version/`. `alpha-version.ts` builds
  it for the Alpha page, which has no bundler.
- **Place:** a bar at the end of the page that sticks to the bottom of the window. The page can be
  scrolled past it, and what is fixed to the bottom moves up by its height.
- **Dialogs:** a modal dialog makes everything behind it unreachable, so the notice waits until it closes.
- **"Later"** lives in memory: a reload ends the tab's old version anyway.
- **A part that is gone while no other version is live**, for example without a connection, says "Part of
  DayFlow did not load. Reload to try again.", because "a new version is ready" would be untrue.

## Unsaved work

| Place | On "Reload" |
| --- | --- |
| Notebook text, page titles, task fields | Saved first, and the reload waits for the database |
| A save that fails or takes over five seconds | Asks first |
| New task, Glance, mail, event and sign-in forms, administration forms | Asks first |
| Attachments of a mail, a sign-in waiting for its code | Asks first |
| Alpha: unapplied interests, an unfinished setup | Asks first |
| Modal dialogs, with the authenticator setup | The notice cannot be reached until they are closed |

It asks "Something you typed may not be saved yet. Reloading would lose it." with "Keep editing" and
"Reload anyway". The check looks at text, so it can also ask about a form that was already sent and still
shows its text. Changed dates, lists and checkboxes alone are not noticed in the workspace.

## Open

- A worker file that is gone is not covered. The database worker already reports that as storage that is
  not available.
- After a failed load without a connection, a part stays missing until the page is reloaded.
- Music from the Spotify player stops on a reload, and the notice does not say so.
- Not tried: a real deployment, Safari, Firefox, a phone and a real screen reader.
