# Test infrastructure: final state (2026-12-20)

Status: **done. The full suite passes on the current tree** (14/14 tests, 132 s wall time, exit 0, JS engine jsc). Nothing committed by me.

## How to run
- `npm test` (Node) or `sh tests/run.sh` (no Node: macOS JavaScriptCore + headless Chrome).
- `sh tests/run.sh --update-baseline` regenerates `tests/baseline/bench-30.txt`. Use it only when detection changes on purpose, and record why.
- `sh tests/run.sh --no-browser` runs the JS tests only and marks the page tests SKIP.
- Env overrides: `JS_ENGINE=node|jsc`, `CHROME=…`, `TEST_PORT=…`. Details are in `tests/README.md`.

## Files (owned by tests agent)
- `tests/run.sh`: the runner, in this order:
  - Engine detection: `$JS_ENGINE`, otherwise node, otherwise jsc.
  - Bench diff against the baseline.
  - Every `tests/unit-*.mjs`, auto-discovered, so tests added by other agents run without editing run.sh.
  - The firewall test.
  - Its own `python3 -m http.server` on a free port (8111, then 8110, then 8112, then an OS-chosen port).
  - The 4 page tests in parallel in headless Chrome (SwiftShader). Each has a fresh profile and a watchdog.
  - A summary with per-test timings, after which it kills the server and removes the temp dir. Exits non-zero on any failure.
- `tests/lib/harness.mjs`: check/info/finish plus env shims for node, jsc and Deno.
- `tests/unit-quad.mjs` (22 checks), `tests/unit-kalman.mjs` (10), `tests/firewall.mjs` (6).
- `tests/sticks.html` (21 checks), `tests/fpv-e2e.html` (9), `tests/smoke.html` (the copy-loader).
- `tests/baseline/bench-30.txt` (generated with jsc), `tests/README.md`.
- `tools/headless-bench.mjs` (runs under node/jsc/Deno) and `package.json` (`"test": "sh tests/run.sh"`, with `start` kept).

## Final run (all PASS)
| Test | Time | Note |
|---|---|---|
| bench-baseline | 0.8 s | 30 trials identical to baseline |
| unit-attacks* | 0.5 s | 5 checks |
| unit-autopilot3d* | 4.4 s | 38 checks |
| unit-frames* | 0.7 s | 11 checks |
| unit-kalman | 0.8 s | 10 checks |
| unit-kf3d* | 10.9 s | 26 checks |
| unit-quad-crash* | 0.6 s | 9 checks |
| unit-quad | 2.1 s | 22 checks |
| unit-sticks-mode* | 0.4 s | 9 checks |
| firewall | 0.6 s | 4 checks in that run; now 6 (allow-list added afterwards, passes) |
| sticks | 41.5 s | parallel; mostly Chrome start-up under load (about 10 s when the machine is idle) |
| fpv-e2e | 40.7 s | parallel |
| smoke-1440 | 71.5 s | 30 frames, WebGL, 0 errors, 0 warnings, viewport 1440×813 |
| smoke-2560 | 101.9 s | 30 frames, WebGL, 0 errors, viewport 2560×1313 |
| **Total** | **132 s** | page tests overlap; on an idle machine about 90 s |
\* written by other agents; picked up by auto-discovery.

## Design notes
- Smoke page:
  - Fetches the current `index.html` at run time, so it tolerates ongoing edits to index/main/fpv.css. It resolves the paths, copies the stylesheets and body, and re-creates the scripts.
  - Skips external fonts.
  - Drives rAF with a 100 ms timer (`?frame=`). The 3 s watch window (`?run=`) starts at the app's first frame, and the test fails if no frame arrives within 20 s (`?start=`).
  - Stops rendering after it reports, so the rest of the virtual-time budget is cheap.
  - Fails on window errors, failed resource loads, unhandled rejections, `console.error`, too few frames, or an empty `#calinfo`.
- Firewall:
  - Recursive import parse with a checker self-test (F0).
  - F1 blacklist: flight, quad, autopilot3d, attacks, traj, broadcast, view3d.
  - F2 allow-list: detectors, kalman and config only. Any new import into the detection side fails until it is reviewed.
- Verified failure paths: a modified baseline prints a unified diff and exits 1; `--update-baseline` restores the file byte-identical. A failing check exits 3 under jsc. A smoke failure exits 1.

## Bugs / findings (symptom | repro | suspected cause | severity)
- `dev/sticks-test.html` #selftest fails "acro W raises throttle ~1.2/s" (gets −0.60) | open `dev/sticks-test.html#selftest` | stale expectation after TF-19 set `STICK.thrRate` 0.8 (js/sticks.js:16) | low (tests/ port derives the value from STICK)
- `dev/fpv-e2e.html` #selftest A2 fails: "W 0.6 s then release → climbs". 0.6 s at 0.8/s gives only about 24 % throttle against 22 % hover | open `dev/fpv-e2e.html#selftest` | same TF-19 retune (js/sticks.js:16) | low (tests/ port holds W for 0.8/thrRate s, i.e. 40 % throttle). Also a UX note: in acro on the keyboard, a 0.6 s tap of W barely lifts off.
- Headless Chrome hangs forever with `--virtual-time-budget=0 --dump-dom` | run it | Chrome behaviour | low (run.sh always uses a budget ≥ 3000 and a watchdog)
- Smoke run once saw 0 frames under heavy machine load (the 3 s window ran out before main.js executed) | parallel agents running Chrome | test timing, not app code | fixed in `tests/smoke.html` (window starts at first frame)
- Risk: the baseline was generated under jsc. Under Node (V8), last-ulp differences in `Math.log`/`cos` could flip a borderline alarm | `npm test` with Node | js/rng.js Box–Muller and trig in the detectors | low, untested (no Node here). If it happens, run `--update-baseline` under that engine.
- Headless `--window-size=W,H` gives viewport H−87 (1440×813, 2560×1313) | read `innerHeight` | headless window chrome | info (smoke reports the real size)
