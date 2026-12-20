#!/bin/bash
# macOS: double-click to run the sim on this computer.
# Serves this folder on a free local port and opens it in the default browser.
cd "$(dirname "$0")" || exit 1
PORT=8080
while lsof -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; do PORT=$((PORT + 1)); done
URL="http://localhost:$PORT/"
echo "Spoof detection bench running at $URL"
echo "Close this window (or press Ctrl+C) to stop it."
( sleep 1; open "$URL" ) &
if command -v python3 >/dev/null 2>&1; then
  exec python3 -m http.server "$PORT"
elif command -v npx >/dev/null 2>&1; then
  exec npx --yes http-server -p "$PORT" -c-1 .
else
  echo "This needs Python 3 or Node.js. Install one, then double-click again."
  read -r -p "Press Enter to close."
fi
