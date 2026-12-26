# DayFlow Messenger native preview

This app uses Rust, Iced, the Matrix Rust SDK and native audio. It draws its own window. The OS opens the default browser only for sign-in. No DayFlow web page runs in the app.

## Use

1. Install the Linux amd64 package on Ubuntu 24.04 or later, unzip the universal app on macOS, or launch the portable Windows x64 executable. These previews have no verified publisher signature. The Mac app is ad hoc signed and has no notarization.
2. Choose **Sign in with browser** on a computer where the default browser has an approved DayFlow session. Check the account, choose **Continue to Messenger**, then return to the desktop window.
3. Search by contact or conversation name with Ctrl+K or Command+K. Click a person to chat, or choose **New** and select several people. Press Enter to send. Click a bubble or shared link to copy it. Click the profile to sign out.

Use the command line option `--demo` for a local example with sample conversations. This mode has no network worker.

## Scope

* Direct and group text conversations, latest history, directory, unread filter, drafts while the app runs, shared links, light and dark appearance, and recipient sounds. The DayFlow alert has a 5% chance and plays at source volume.
* Matrix sending requires encryption. If a recipient has no device keys, the app leaves the draft in place. There is no automatic readable fallback for Matrix rooms. Legacy relay-only installations support readable text.
* The app fetches the latest 50 Matrix events for the selected conversation. Refresh is poll-based. Earlier encrypted messages may be unreadable on a fresh device. The app does not replace the account's cross-signing keys or key backup. Use the web client for key recovery, audio and video calls, media, file transfers and reactions.
* The OS credential store holds the relay refresh cookie, Matrix session and local store passphrase when available. Without it, plan to sign in again and expect to lose access to earlier messages when the app closes. Signing out ends the relay session. The local Matrix store is separate from the browser.
* The app opens a temporary IPv4 loopback listener on a random port and creates a proof key. The relay checks the approved browser family, a three-minute confirmation nonce and the POST origin. The callback carries a single-use code valid for 60 seconds. The app exchanges it with the verifier for an independent desktop session. Browser cookies and access tokens stay out of the callback.

## Development

Use Rust 1.89 or newer. On Ubuntu install build-essential, pkg-config, libasound2-dev and a working desktop environment with xdg-utils. Build with `cargo build --release --locked` and run `./package-linux.sh` for a Debian package. The script derives the required glibc version from the built executable. Build on the oldest target distribution you intend to support. Windows and macOS packaging is in `.github/workflows/messenger-native.yml`.

Run `python3 sync-design.py` from this directory after changing web icons or generated theme colors in the full checkout. Both Source Sans 3 weights and the DayFlow audio and logo resources are bundled. The desktop-only CI checkout contains the generated resources.

To exercise the browser callback and exchange encrypted messages, use the full checkout with the web and relay distributions built, Docker and Playwright installed. Run `cargo test --locked --no-run` here, then `node scripts/test-chat-e2e.mjs --native` at the repository root. The harness creates temporary accounts, an isolated database and Synapse instance. The relay must include the desktop auth routes and the Matrix policy must recognize native SDK message IDs.
