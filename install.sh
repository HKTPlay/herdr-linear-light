#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HERDR_HOME="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"

mkdir -p "$HERDR_HOME/layouts" "$HERDR_HOME/themes" "$HERDR_HOME/mods"

cp "$SCRIPT_DIR/layouts/linear-light.json" "$HERDR_HOME/layouts/linear-light.json"
cp "$SCRIPT_DIR/themes/linear-light.json" "$HERDR_HOME/themes/linear-light.json"

for mod_dir in "$SCRIPT_DIR"/mods/*; do
  [ -d "$mod_dir" ] || continue
  mod_name="$(basename "$mod_dir")"
  rm -rf "$HERDR_HOME/mods/$mod_name"
  cp -R "$mod_dir" "$HERDR_HOME/mods/$mod_name"
done

echo "Installed Herdr Linear Light into $HERDR_HOME"
echo "Switch layout in Herdr (Cmd+Shift+L) and pick: linear-light"
