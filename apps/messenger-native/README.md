# DayFlow Messenger

This app uses Rust, Iced, the Matrix Rust SDK and native audio. It draws its own window. The OS opens the default browser for sign-in and web links. No DayFlow web page runs in the app.

## Use

1. Install the Linux amd64 package on Ubuntu 24.04 or later, open the disk image on macOS and drag DayFlow Messenger to Applications, or run the Windows MSI. The Mac app is signed and notarized by Apple. The Windows and Linux previews have no verified publisher signature yet; if Windows shows “Windows protected your PC”, choose **More info**, then **Run anyway**.
2. Choose **Sign in with browser** on a computer where the default browser has an approved DayFlow session. Check the account, choose **Continue to Messenger**, then return to the desktop window.
3. Search by contact or conversation name with Ctrl+K or Command+K. Click a person to chat, or choose **New** and select several people. Press Enter to send or Shift+Enter for another line. Drag files onto the conversation to stage them. Click a bubble or shared link to copy it. Click the profile for desktop notifications, recovery and sign-out.
4. Drag the header to move the window. Use the top-right icons to minimize, maximize or restore, and close. Closing exits Messenger. Keep it minimized to receive alerts.
5. Use the phone or video icon in a live conversation to start a call. Allow access to your devices when prompted. Sharing publishes the first display after confirmation. Stop sharing before opening sensitive content.

Use the command line option `--demo` for a local example with sample conversations. This mode has no network worker.

## Ask Glance

Glance stands in the header. He breathes, blinks, paces across the top of the window now and then, and dances once in a while. He holds still when Messenger is not the window in use, while his panel is open, and when the system asks for reduced motion (on other desktops than GNOME, set `DAYFLOW_REDUCED_MOTION=1`).

Click him, or press G outside a text field, to open his panel. Type a question and press Enter. Escape closes the panel. Glance can answer, cite sources as links, draft a message for the open conversation (**Put in my message**), and propose an email or calendar change, which happens only after you choose **Approve**.

Glance sees what you type to him and, when a Google account is connected to DayFlow, the headers of your unread Gmail and your calendar for the next seven days, as on the web. He does not see your conversations. Turn on **Share this conversation** to send the last 20 readable messages of the open conversation with each question. This includes messages from encrypted conversations, which then leave this computer for the DayFlow assistant. Sharing is off each time Messenger starts. His conversation with you is kept in memory only.

This is the first part of Glance on the desktop. Voice, memory, saved threads, tools, attachments and editing a proposal are web-only for now. `GLANCE.md` lists what was checked.

## Find files sent from another device

Open the conversation and choose **Shared items** (the layers icon), then **Files**. The panel opens automatically in wide windows. Click a thumbnail to enlarge it or choose the filename to save a copy. In a narrow window, close Shared to see your conversation list again.

Messenger combines the current conversation, the relay’s recent shared items and older Matrix history. Select **Load older items** to continue after a batch of 2,000 Matrix events. Choose **Refresh shared items** to retry after a connection problem. Locked messages can contain attachments. Unlock history before checking again. Up to twelve recent images of 16 MiB or less get automatic in-memory previews.

## Read older messages

Open a conversation and choose **Unlock**, or open **My account → Recovery & devices**. Keep a browser signed in that can already read the chat. Choose **Verify with another device** on desktop and **Continue** in that browser. Confirm on both devices only if every symbol matches in order. If the browser can share the backup key, the desktop retrieves available history. Choose **Sync earlier messages** to retry.

If the browser does not have the backup key, enter your existing recovery key in Messenger and choose **Restore history**. Keep the key private. Replacing the key or restarting backup is unnecessary for this flow. Messages whose keys were never backed up or shared may remain unreadable. If Messenger warns that the system keyring is unavailable, unlock your system keyring and reopen the app before verifying.

## Scope

- Conversations support groups, reactions, voice notes, encrypted files, shared links and files, history loading, and native LiveKit calls. Message drafts live in memory. The rare DayFlow alert plays at source volume on 5% of incoming alerts.
- In Matrix mode an unavailable encryption key leaves the message unsent. Relay-only installations support readable messages. Web link preview requests are limited to relay-only chats.
- Live call and presence events arrive over the relay stream. History refreshes periodically and loads up to 2,000 Matrix messages. Recovery & devices supports entering a recovery key and verifying another device. If you have lost all copies, the destructive backup restart remains a web operation.
- Image and audio previews run locally. Inline video uses an installed FFmpeg executable with a supported container. Sound depends on the native audio decoder. Save a copy to use your preferred player for other formats.
- See [PARITY.md](PARITY.md) for test coverage and remaining work. Native hardware permissions, screen readers and behavior on each display server need separate validation.
- The OS credential store holds the relay refresh cookie, Matrix session and local store passphrase when available. Without it, plan to sign in again and expect to lose access to earlier messages when the app closes. Signing out ends the relay session. The local Matrix store is separate from the browser.
- The app opens a temporary IPv4 loopback listener on a random port and creates a proof key. The relay checks the approved browser family, a three-minute confirmation nonce and the POST origin. The callback carries a single-use code valid for 60 seconds. The app exchanges it with the verifier for an independent desktop session. Browser cookies and access tokens stay out of the callback.

## Development

Use Rust 1.89 or newer. On Ubuntu install build-essential, pkg-config, libasound2-dev, libglib2.0-dev, clang, libclang-dev, cmake, ffmpeg and a working desktop environment with xdg-utils. Build with `CXX=clang++ cargo build --release --locked` and run `./package-linux.sh` for a Debian package. The script derives the required glibc version from the built executable. Build on the oldest target distribution you intend to support. Windows uses the static MSVC runtime required by WebRTC. Build from this directory with `cargo build --locked --release --target x86_64-pc-windows-msvc` and use WiX Toolset 3 on installer.wxs for the MSI. Windows and macOS packaging is in `.github/workflows/messenger-native.yml`.

Run `cargo test --locked` for local checks and `cargo test --locked play_video -- --ignored` for the generated video. Running the executable with `--smoke-test` writes dark.png and light.png in the working directory and exits. Use a scratch directory.

Run `python3 sync-design.py` from this directory after changing web icons or generated theme colors in the full checkout. Both Source Sans 3 weights and the DayFlow audio and logo resources are bundled. The desktop-only CI checkout contains the generated resources.

To exercise the browser callback and exchange encrypted messages, use the full checkout with the web and relay distributions built, Docker and Playwright installed. Run `cargo test --locked --no-run` here, then `node scripts/test-chat-e2e.mjs --native` at the repository root. The harness creates temporary accounts, an isolated database and Synapse instance. The relay must include the desktop auth routes and the Matrix policy must recognize native SDK message IDs.
