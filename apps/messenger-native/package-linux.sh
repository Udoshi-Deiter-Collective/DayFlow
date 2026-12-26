#!/usr/bin/env bash
# Run after cargo build --release --locked on Linux x86-64.
set -euo pipefail
cd "$(dirname "$0")"
out=${1:-target/release}
mkdir -p "$out"
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
install -Dm755 target/release/dayflow-native "$stage/usr/bin/dayflow-native"
install -Dm644 assets/logo.png "$stage/usr/share/pixmaps/dayflow-native.png"
# Menus and docks take the size they need from the icon theme; the pixmap is for what does not.
for size in 32 64 128 256; do
  install -Dm644 "assets/linux/$size.png" "$stage/usr/share/icons/hicolor/${size}x${size}/apps/dayflow-native.png"
done
install -Dm644 assets/logo.png "$stage/usr/share/icons/hicolor/512x512/apps/dayflow-native.png"
install -Dm644 assets/source-sans-3-license.txt "$stage/usr/share/doc/dayflow-native/source-sans-3-license.txt"
mkdir -p "$stage/usr/share/applications" "$stage/DEBIAN"
cat >"$stage/usr/share/applications/dayflow-native.desktop" <<DESKTOP
[Desktop Entry]
Name=DayFlow Messenger
Type=Application
Exec=dayflow-native
Icon=dayflow-native
StartupWMClass=dayflow-native
Terminal=false
Categories=Network;InstantMessaging;
DESKTOP
glibc=$(objdump -T target/release/dayflow-native | grep -oE 'GLIBC_[0-9.]+' | sort -Vu | tail -1)
cat >"$stage/DEBIAN/control" <<CONTROL
Package: dayflow-native
Version: 0.3.4
Architecture: amd64
Maintainer: DayFlow
Depends: libglib2.0-0t64 | libglib2.0-0, libc6 (>= ${glibc#GLIBC_}), libgcc-s1, libasound2t64 | libasound2, libxkbcommon0, libxkbcommon-x11-0, libwayland-client0 | libx11-6, libx11-xcb1, libxcursor1, libxi6, libxrandr2, xdg-utils
Recommends: ffmpeg, gnome-keyring | keepassxc
Description: DayFlow Messenger
CONTROL
chmod 755 "$stage"
chmod -R a+rX "$stage"
dpkg-deb -Zzstd -z9 --root-owner-group --build "$stage" "$out/DayFlow-Messenger-Linux-amd64.deb"
