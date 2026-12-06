#!/usr/bin/env bash
# Signs the built desktop bundles and assembles everything that goes onto the web server.
#   npm run build, tauri build (macOS and Windows) first, then:
#   scripts/package-release.sh /path/to/private.key ["release notes"]
# Set TAURI_SIGNING_PRIVATE_KEY_PASSWORD if the key is password protected.
set -euo pipefail

KEY="${1:?Usage: scripts/package-release.sh <private key file> [notes]}"
cd "$(dirname "$0")/.."
VERSION="$(node -p "require('./package.json').version")"
NOTES="${2:-Neuer SQL-Editor und Hub, MySQL-Workbench-Exporte, überarbeiteter ER-Designer}"
OUT="${OUT:-release/web}"
BASE_URL="https://sql.best-tools.app/downloads"

MAC=src-tauri/target/release/bundle
WIN=src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis
TARBALL="$MAC/macos/SQL-Trainer.app.tar.gz"
DMG="$MAC/dmg/SQL-Trainer_${VERSION}_aarch64.dmg"
EXE="$WIN/SQL-Trainer_${VERSION}_x64-setup.exe"
for file in "$TARBALL" "$DMG" "$EXE" dist/index.html; do
  [ -f "$file" ] || { echo "Fehlt: $file" >&2; exit 1; }
done

for file in "$TARBALL" "$EXE"; do
  rm -f "$file.sig"
  npx tauri signer sign -f "$KEY" -p "${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}" "$file" >/dev/null
done

rm -rf "$OUT"
mkdir -p "$OUT/downloads"
cp -R dist/. "$OUT/"
cp "$TARBALL" "$DMG" "$EXE" "$OUT/downloads/"

VERSION="$VERSION" NOTES="$NOTES" BASE_URL="$BASE_URL" MAC_SIG="$TARBALL.sig" WIN_SIG="$EXE.sig" \
node -e '
const fs = require("fs");
const e = process.env;
const sig = (file) => fs.readFileSync(file, "utf8").trim();
process.stdout.write(JSON.stringify({
  version: e.VERSION,
  notes: e.NOTES,
  pub_date: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
  platforms: {
    "darwin-aarch64": { signature: sig(e.MAC_SIG), url: `${e.BASE_URL}/SQL-Trainer.app.tar.gz` },
    "windows-x86_64": { signature: sig(e.WIN_SIG), url: `${e.BASE_URL}/SQL-Trainer_${e.VERSION}_x64-setup.exe` },
  },
}, null, 2) + "\n");
' > "$OUT/downloads/latest.json"

echo "Fertig: $OUT (Version $VERSION)"
