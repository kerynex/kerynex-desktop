#!/bin/bash
# Verify the downloadable payloads in a dedicated temporary directory.
set -euo pipefail
out=${1:-dist}
version=$(node -p 'require("./package.json").version')
tmp=$(mktemp -d)
mount="$tmp/volume"
mounted=false
cleanup() {
  if "$mounted"; then hdiutil detach "$mount" >/dev/null || return 1; fi
  rm -rf "$tmp"
}
trap cleanup EXIT
mkdir "$mount"
for arch in arm64 x64; do
  base="$out/kerynex-desktop-$version-$arch"
  ditto -x -k "$base.zip" "$tmp/$arch"
  hdiutil verify "$base.dmg" >/dev/null
  hdiutil attach -readonly -nobrowse -mountpoint "$mount" "$base.dmg" >/dev/null
  mounted=true
  test "$(readlink "$mount/Applications")" = /Applications
  for dir in "$tmp/$arch" "$mount"; do
    app="$dir/Kerynex.app"
    codesign --verify --deep --strict "$app"
    test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Contents/Info.plist")" = io.github.kerynex.desktop
    test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Contents/Info.plist")" = "$version"
    if [[ $arch = x64 ]]; then cpu=x86_64; else cpu=arm64; fi
    test "$(lipo -archs "$app/Contents/MacOS/Kerynex")" = "$cpu"
  done
  cmp "$tmp/$arch/Kerynex.app/Contents/Resources/app.asar" "$mount/Kerynex.app/Contents/Resources/app.asar"
  hdiutil detach "$mount" >/dev/null
  mounted=false
  echo "Verified $arch ZIP and DMG"
done
