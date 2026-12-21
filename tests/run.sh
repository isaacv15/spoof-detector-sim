#!/bin/sh
# Full test suite. Usage:
#   sh tests/run.sh                    run everything
#   sh tests/run.sh --update-baseline  regenerate tests/baseline/bench-30.txt (only when results change on purpose)
#   sh tests/run.sh --no-browser       JS tests only (page tests reported as SKIP)
# Quiet by default: only failures plus one summary line (PASS n/n or FAIL k/n: names). VERBOSE=1 prints every test.
# Env overrides: JS_ENGINE=node|jsc, CHROME=/path/to/chrome, TEST_PORT=8111
# Needs: python3 (static server, timings), node or macOS JavaScriptCore, Google Chrome/Chromium.
set -u
ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT" || exit 2

UPDATE=0; BROWSER=1
for a in "$@"; do
  case "$a" in
    --update-baseline) UPDATE=1 ;;
    --no-browser) BROWSER=0 ;;
    *) echo "unknown option: $a"; exit 2 ;;
  esac
done

TMP=$(mktemp -d "${TMPDIR:-/tmp}/spoof-tests.XXXXXX")
SERVER_PID=""
cleanup() {
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null
  rm -rf "$TMP"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

ms() { python3 -c 'import time; print(int(time.time() * 1000))'; }
T_ALL=$(ms)
SUMMARY="$TMP/summary"; : > "$SUMMARY"
FAILS=0

record() {   # record <PASS|FAIL|SKIP> <name> <start ms> [note]
  t=$(python3 -c "print('%.1f' % (($(ms) - $3) / 1000))")
  printf '%-5s %-16s %6s s  %s\n' "$1" "$2" "$t" "${4:-}" >> "$SUMMARY"
  [ "$1" = FAIL ] || [ -n "${VERBOSE:-}" ] && printf '%-5s %-16s %6s s  %s\n' "$1" "$2" "$t" "${4:-}"
  [ "$1" = FAIL ] && FAILS=$((FAILS + 1))
  return 0
}

# ---------- JS engine ----------
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
ENGINE=${JS_ENGINE:-}
if [ -z "$ENGINE" ]; then
  if command -v node >/dev/null 2>&1; then ENGINE=node
  elif [ -x "$JSC" ]; then ENGINE=jsc
  else echo "No JS engine: install Node or run on macOS (JavaScriptCore)"; exit 2; fi
fi
runjs() {   # runjs file [args...]
  f=$1; shift
  if [ "$ENGINE" = node ]; then node "$f" "$@"; else "$JSC" -m "$f" -- "$@"; fi
}
[ -n "${VERBOSE:-}" ] && echo "JS engine: $ENGINE"

# ---------- JS tests ----------
# 1. Detection benchmark vs stored baseline
t0=$(ms)
if runjs tools/headless-bench.mjs 30 > "$TMP/bench.txt" 2> "$TMP/bench.err"; then
  if [ "$UPDATE" = 1 ]; then
    cp "$TMP/bench.txt" tests/baseline/bench-30.txt
    record PASS bench-baseline "$t0" "baseline UPDATED (tests/baseline/bench-30.txt)"
  elif diff -u tests/baseline/bench-30.txt "$TMP/bench.txt" > "$TMP/bench.diff"; then
    record PASS bench-baseline "$t0" "30 trials identical to baseline"
  else
    cat "$TMP/bench.diff"
    echo "  (if this change is intended: sh tests/run.sh --update-baseline, and record why)"
    record FAIL bench-baseline "$t0" "output differs from tests/baseline/bench-30.txt"
  fi
else
  cat "$TMP/bench.txt" "$TMP/bench.err"
  record FAIL bench-baseline "$t0" "benchmark crashed"
fi

# 2-4. Unit tests (every tests/unit-*.mjs, so new ones run automatically) and the firewall:
#      pass = exit 0 and an "ALL PASS" line
JS_TESTS=$(for f in tests/unit-*.mjs; do [ -f "$f" ] && basename "$f" .mjs; done)
for t in $JS_TESTS firewall; do
  t0=$(ms)
  if runjs "tests/$t.mjs" "$ROOT" > "$TMP/$t.log" 2>&1 && grep -q '^ALL PASS' "$TMP/$t.log"; then
    record PASS "$t" "$t0" "$(grep '^ALL PASS' "$TMP/$t.log" | sed 's/^ALL PASS [^:]*: //')"
  else
    cat "$TMP/$t.log"
    record FAIL "$t" "$t0" "see output above"
  fi
done

# ---------- page tests (headless Chrome) ----------
find_chrome() {
  if [ -n "${CHROME:-}" ]; then echo "$CHROME"; return; fi
  for c in "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
           "/Applications/Chromium.app/Contents/MacOS/Chromium"; do
    [ -x "$c" ] && { echo "$c"; return; }
  done
  for c in google-chrome google-chrome-stable chromium chromium-browser; do
    command -v "$c" >/dev/null 2>&1 && { command -v "$c"; return; }
  done
}

free_port() {
  for p in ${TEST_PORT:-8111} 8110 8112; do
    python3 -c "import socket,sys; s=socket.socket(); s.bind(('127.0.0.1',$p))" 2>/dev/null && { echo "$p"; return; }
  done
  python3 -c "import socket; s=socket.socket(); s.bind(('127.0.0.1',0)); print(s.getsockname()[1])"
}

# page <name> <path?query> <WxH> <virtual ms> <watchdog s>: runs in the background, writes $TMP/<name>.{html,rc,ms}
page() {
  n=$1; prof="$TMP/prof-$n"; mkdir -p "$prof"
  (
    s=$(ms)
    "$CHROME_BIN" --headless=new --use-angle=swiftshader --enable-unsafe-swiftshader --hide-scrollbars \
      --no-first-run --no-default-browser-check --disable-extensions --mute-audio --user-data-dir="$prof" \
      --window-size="$3" --virtual-time-budget="$4" --dump-dom "http://127.0.0.1:$PORT/$2" \
      > "$TMP/$n.html" 2> "$TMP/$n.stderr" &
    cpid=$!
    i=0
    while kill -0 "$cpid" 2>/dev/null; do
      if [ "$i" -ge "$(( $5 * 4 ))" ]; then kill "$cpid" 2>/dev/null; sleep 1; kill -9 "$cpid" 2>/dev/null; echo timeout > "$TMP/$n.rc"; break; fi
      sleep 0.25; i=$((i + 1))
    done
    wait "$cpid" 2>/dev/null
    [ -f "$TMP/$n.rc" ] || echo done > "$TMP/$n.rc"
    echo $(( $(ms) - s )) > "$TMP/$n.ms"
  ) &
  PAGE_PIDS="$PAGE_PIDS $!"
}

title_of() { sed -n 's:.*<title>\(.*\)</title>.*:\1:p' "$TMP/$1.html" | head -1 | sed 's/&amp;/\&/g; s/&lt;/</g; s/&gt;/>/g'; }

PAGES="sticks console3d inspector fpv-e2e input-keys mainflow ui-layout smoke-1440 smoke-2560"; PAGE_PIDS=""
if [ "$BROWSER" = 1 ]; then
  CHROME_BIN=$(find_chrome)
  if [ -z "$CHROME_BIN" ]; then
    t0=$(ms)
    for n in $PAGES; do record FAIL "$n" "$t0" "Chrome not found (set CHROME=... or use --no-browser)"; done
  else
    PORT=$(free_port)
    python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$ROOT" > "$TMP/server.log" 2>&1 &
    SERVER_PID=$!
    up=0
    for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
      python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:$PORT/tests/run.sh', timeout=1)" 2>/dev/null && { up=1; break; }
      sleep 0.25
    done
    if [ "$up" = 0 ]; then
      t0=$(ms); cat "$TMP/server.log"
      for n in $PAGES; do record FAIL "$n" "$t0" "test server did not start on port $PORT"; done
    else
      echo "server: http://127.0.0.1:$PORT (pid $SERVER_PID)"
      # All four pages run in parallel: Chrome start-up dominates the time of the small pages.
      page sticks     tests/sticks.html                         1440,900  3000  90
      page console3d  tests/console3d.html                      1440,900  30000 120
      page inspector  tests/inspector.html                      1440,900  30000 120
      page fpv-e2e    tests/fpv-e2e.html                        1440,900  3000  90
      page input-keys tests/input-keys.html                     1440,900  8000  200
      page mainflow   tests/mainflow.html                       1440,900  60000 300
      page ui-layout  tests/ui-layout.html                      2560,1400 150000 600
      page smoke-1440 "tests/smoke.html?layout=pilot"           1440,900  30000 400
      page smoke-2560 "tests/smoke.html?layout=pilot"           2560,1400 30000 400
      wait $PAGE_PIDS          # not a bare wait: that would also wait for the server
      for n in $PAGES; do
        t0=$(( $(ms) - $(cat "$TMP/$n.ms" 2>/dev/null || echo 0) ))   # own Chrome run time
        title=$(title_of "$n")
        if [ "$(cat "$TMP/$n.rc" 2>/dev/null)" = timeout ]; then
          record FAIL "$n" "$t0" "Chrome timed out; title: ${title:-none}"
        else
          case "$title" in
            "ALL PASS"*|"SMOKE PASS"*) record PASS "$n" "$t0" "$title" ;;
            *)
              sed -n '/<pre id="self">/,/<\/pre>/p; /<pre id="SMOKE">/,/<\/pre>/p' "$TMP/$n.html" | grep -v '^PASS' | head -40
              record FAIL "$n" "$t0" "${title:-no title (page did not load)}" ;;
          esac
        fi
      done
    fi
  fi
else
  for n in $PAGES; do record SKIP "$n" "$(ms)" "--no-browser"; done
fi

# ---------- summary ----------
TOTAL=$(python3 -c "print('%.1f' % (($(ms) - $T_ALL) / 1000))")
NP=$(grep -c '^PASS' "$SUMMARY"); NF=$(grep -c '^FAIL' "$SUMMARY"); NS=$(grep -c '^SKIP' "$SUMMARY")
NT=$((NP + NF + NS))
if [ -n "${VERBOSE:-}" ]; then
  echo; echo "================ summary ================"; cat "$SUMMARY"
fi
if [ "$NF" -eq 0 ] && [ "$FAILS" -eq 0 ]; then
  echo "PASS $NP/$NT${NS:+ ($NS skipped)}" | sed 's/ (0 skipped)//'
else
  echo "FAIL $NF/$NT: $(grep '^FAIL' "$SUMMARY" | awk '{print $2}' | tr '\n' ' ')"
fi
[ "$FAILS" -eq 0 ] && [ "$NF" -eq 0 ]
