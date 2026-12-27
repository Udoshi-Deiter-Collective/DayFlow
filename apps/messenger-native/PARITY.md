# DayFlow Messenger

Reference implementation in `apps/web/src/workspace/chat`. Checks below require observed behavior. An empty box means incomplete implementation or missing evidence. The window is native Rust and Iced. No web view runs inside it.

## Window and account

- [x] Borderless DayFlow window with rounded corners when restored, embedded Source Sans, theme colors, Orbit header and icons. Dark and light screenshots, including an actual narrow window.
- [x] Drag the title, resize from the corner, maximize, restore, double-click the title, minimize, remap and close using native controls. Openbox and Xvfb on Linux.
- [x] Drag every edge and corner outward and inward on X11 and Wayland. Check both window origin and size. On X11 also check minimum size and restore. On macOS, unit tests cover the geometry of the anchored edge and minimum size.
- [ ] Exercise real mouse drags on Windows and macOS, including a second display with different scaling.
- [x] Browser approval on the same computer, one-time return to the desktop and separate session. The integration harness exercises the actual loopback listener and relay.
- [x] Temporary Linux Secret Service write, read and delete. The main integration run also works without a keyring.
- [x] Reopen the same Matrix device with an isolated Linux keyring and SQLite store, read pre-login history and verify the relay credential is removed after logout. The HTTP fixture removes the secure cookie flag for loopback only.
- [ ] Test remote revocation, Windows Credential Manager and macOS Keychain.
- [x] Compare all seven verification symbols between desktop and the browser. Reject a wrong recovery key and enable backup access with the correct browser key.
- [x] Rotate the recovery key on the disposable desktop account and restore older encrypted messages in a fresh browser. The web client must select the ID of the verified key when several entries exist.
- [x] A new desktop restored a message encrypted before its first login after seven-symbol browser verification, before manual recovery. The disposable account had an existing backup.
- [ ] Incoming approval on desktop. Backup restart remains web-only and cannot recover lost keys.
- [ ] Screen readers, keyboard-only navigation, focus restoration, high contrast, reduced motion and display scaling.

## Messages and media

- [x] Directory, search with Ctrl+K, filtered conversation list, per-room drafts, multiline composition with Shift+Enter and send with Enter.
- [x] Encrypted direct messages both directions. Convert a direct conversation to a separate group and preserve the original. Casey read the first group message. Robin joined later and read the next one.
- [x] Cross-client Matrix reactions and bidirectional encrypted attachments with byte-for-byte comparison. Chunk boundary and tamper checks.
- [x] Drop staging, deduplication, removal, progress events and keeping staged files after cancellation. Live SSE event handling for presence, ringing, dismissal and call end tested with fixtures.
- [x] Image decoder and invalid data handling. Virtual ALSA capture into a mono WAV and playback. A generated WebM produced 25 frames with FFmpeg.
- [x] Both bundled alerts decode and play at unity gain in virtual audio. The recipient selects the rare sound with probability 0.05. Unit checks cover self, stale, call and duplicate suppression.
- [x] In a relay-only installation, send and receive between Chromium and desktop, page back across 53 messages, add and remove a reaction, upload and download a text file.
- [x] Check focused and unfocused read receipts over Matrix and the relay. Page through 51 additional encrypted messages to the pre-login message.
- [ ] Check reconnect across both transports. The desktop fetches at most 2,000 Matrix messages.
- [x] Find a same-account web image uploaded before sign-in behind over 50 newer messages on both transports. Compare downloaded bytes and decode a thumbnail. Deduplicate the timeline and shared list and discard late previews after switching rooms.
- [ ] Compare shared links, preview suppression and navigation with web. Preview requests are restricted to relay-only conversations.
- [ ] Test interrupted live transfers, retry, seek, codec coverage and physical microphone permissions. Video preview needs local FFmpeg.
- [ ] Check native OS notification delivery, badges and mute across restarts. Closing exits the app. Minimize for background reception.

## Calls

- [x] Place a native LiveKit video call and answer in Chromium. Generated audio samples and changing camera frames reached both peers. The browser verified visible video tiles. Isolated test servers and synthetic inputs keep real devices private.
- [x] Group invite card posted from desktop and visible in Chromium.
- [x] Receive a voice call from Chromium and decline it. Answer a video call, exchange media, ring a third person from the directory, see three moving feeds in both browsers and hang up. Test answering elsewhere, spotlight and folding with state fixtures.
- [ ] Exercise joining via the meeting card, reconnect and call controls on physical devices across all three desktop systems.
- [x] Share an isolated 960 × 600 Xvfb desktop from native code and verify playback of a distinct screen tile in Chromium.
- [ ] Verify speaker and microphone selection, mute, camera and screen sharing on physical hardware. Sharing currently captures only the first display with user confirmation.

## Release 0.3.4

[Download DayFlow Messenger](https://www.dayflow.my/downloads/messenger/0.3.4/index.html) · [Windows runner](https://github.com/Udoshi-Deiter-Collective/DayFlow/actions/runs/52025156816) · [macOS runner](https://github.com/Udoshi-Deiter-Collective/DayFlow/actions/runs/52052495078)

Linux passed 12 local tests, standalone media and credential checks, both messaging suites, and an additional image fixture test. A desktop window connected to disposable accounts displayed a browser image in the conversation, the Files panel, a full preview and a narrow window. The launch check verified both themes with the software and Vulkan renderers. Windows passed 12 local tests and the launch and installer checks. The macOS runner passed 12 local tests on Apple silicon and verified dark and light renders for both architectures. The Intel launch ran under Rosetta. The messaging and hardware suites have only run on Linux with virtual devices.

The Linux package was built from the source in `b8a3da0`. The Windows build also includes the Direct3D dependency fix from `6b9089c`. The Mac build includes the Windows dependency fix and the launch check from `3c558ef`, which waits for Iced to draw and verifies the requested theme. The separate change to the software animation rate in `3da69af` is for a later release.

## Packages

- [x] Fetch all four published packages, compare the public bytes with the local release artifacts and validate the public SHA-256 checksums.
- [x] Linux amd64 Debian package installed in a clean Ubuntu 24.04 container, rendered both themes, passed window controls and uninstalled. Public download compared with local bytes.
- [x] Linux launcher name and icon lookup, all five icon sizes, X11 window class and 512 px icon. Headless Weston reported the expected Wayland app ID. Both themes rendered.
- [x] Windows x64 application name, Start menu link, icon resources, installation, render, uninstall and download verification on Windows.
- [x] Universal macOS 0.3.4 application, name, icon, architecture checks, ad hoc signing, render and download verification. Both Apple silicon and the Intel build under Rosetta launched.
- [ ] Windows publisher signing, Apple Developer ID signing and notarization need credentials. Hardware checks on Intel and Apple silicon remain open.

## Reproduce

In this directory run `cargo test --locked`, `cargo test --locked play_video -- --ignored` and `./test-linux-media.sh`. The Linux script starts an isolated D-Bus session, a temporary GNOME keyring and a null ALSA device. Run `./test-window.sh /path/to/dayflow-native` with Xvfb, Openbox, xdotool and xwininfo. Run `./test-wayland.sh /path/to/dayflow-native` with Xvfb, xauth, Weston and xdotool. Both scripts run the release executable in an isolated display.

From the repository root run `node scripts/test-chat-e2e.mjs --native` after prebuilding the tests, relay and web app. Run `node scripts/test-chat-e2e.mjs --native-relay` separately to exercise a relay-only deployment. Add `--virtual-screen` to the encrypted run on Linux with Xvfb to check screen sharing without capturing the user's desktop. Add `--private-keyring` on x86-64 Linux to exercise an isolated Secret Service and SQLite store. The CI workflow runs the packaged Windows and macOS applications in demo mode. Windows checks run on Windows Server 2025.
