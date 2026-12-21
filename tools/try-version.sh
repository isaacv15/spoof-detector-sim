#!/bin/sh
# Run an older version of the sim locally, side by side with the current one.
# Usage: sh tools/try-version.sh v5 [port]   (tags: v1..vN; any commit hash also works)
set -e
V="${1:?usage: sh tools/try-version.sh <tag-or-commit> [port]}"
PORT="${2:-8200}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIR="$ROOT/dev/versions/$V"
git -C "$ROOT" fetch -q --tags origin 2>/dev/null || true
[ -d "$DIR" ] || git -C "$ROOT" worktree add -q --detach "$DIR" "$V"
echo "Serving $V at http://127.0.0.1:$PORT/  (Ctrl+C to stop; remove with: git worktree remove dev/versions/$V)"
( sleep 1; open "http://127.0.0.1:$PORT/" 2>/dev/null || true ) &
cd "$DIR" && python3 -m http.server "$PORT" --bind 127.0.0.1
