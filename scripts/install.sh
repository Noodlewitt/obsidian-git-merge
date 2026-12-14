#!/usr/bin/env sh
# Copies the built plugin into one or more vaults, keeping existing settings.
# Usage: scripts/install.sh /path/to/vault [/path/to/another/vault ...]
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
[ $# -gt 0 ] || { echo "usage: $0 <vault> [vault ...]" >&2; exit 1; }
[ -f "$root/main.js" ] || { echo "main.js is missing: run 'pnpm run build' first" >&2; exit 1; }
for vault in "$@"; do
    [ -d "$vault/.obsidian" ] || { echo "not an Obsidian vault: $vault" >&2; exit 1; }
    target="$vault/.obsidian/plugins/obsidian-git"
    mkdir -p "$target"
    cp "$root/main.js" "$root/manifest.json" "$root/styles.css" "$target/"
    echo "installed to $target"
done
