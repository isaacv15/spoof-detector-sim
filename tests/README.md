# Tests

Run everything with one command:

```
npm test            # with Node
sh tests/run.sh     # without Node (macOS JavaScriptCore + headless Chrome)
```

Options: `--update-baseline` (rewrite `baseline/bench-30.txt`; only when detection results change on purpose,
and record why), `--no-browser` (JS tests only). Env: `JS_ENGINE=node|jsc`, `CHROME=/path/to/chrome`, `TEST_PORT=8111`.

The runner starts its own `python3 -m http.server` on a free port (8111, 8110, 8112, else any), runs the page tests
in parallel in headless Chrome (SwiftShader WebGL), prints PASS/FAIL with timings, stops the server and exits
non-zero on any failure.

| Test | File | What it checks |
|---|---|---|
| bench-baseline | `tools/headless-bench.mjs 30` vs `baseline/bench-30.txt` | Calibration + 30-trial benchmark output, exact match (diff printed on mismatch) |
| unit-quad | `unit-quad.mjs` | Quad physics and both controllers: hover, rates, climb/hold/brake, yaw sign, crashes, orthonormal R, walls |
| unit-kalman | `unit-kalman.mjs` | Convergence on a straight line; NIS ~ χ²(2) (mean 2) when the truth follows the filter's model |
| firewall | `firewall.mjs` | `detectors.js` and `kalman.js` cannot import (even indirectly) any truth-side module |
| sticks | `sticks.html` | Keyboard ramps, acro throttle, touch pads and dead zones, key handling |
| fpv-e2e | `fpv-e2e.html` | Keyboard → sticks → quad at 120 Hz: takeoff, altitude hold, forward, brake, yaw, acro throttle and roll |
| ui-layout | `ui-layout.html` | Cases `{mission,cinematic,split}-{1280x720,1440x900,1920x1080}`, `mission-2560`, `narrow-800`, `cycle`, `chrome`, `intro`: race-fit, console-hd, hud safe box, legend, touch, selects, a11y, contrast, topbar, strip, layout cycling (button and L), chrome text sizes, first-run intro |
| mainflow | `mainflow.html` | Respawn/crash resets, recorder, calibration, race credit, false alarms, `data-state` walk (fly, armed, spoofing, detected) and race lane order |
| console3d / inspector | `console3d.html`, `inspector.html` | 3-D console on by default and its toggle; inspector opened through `[data-tab=inspect]` (`body[data-rp]`) |
| smoke-1440 / smoke-2560 | `smoke.html?layout=pilot` | Loads the current `index.html`, runs ~3 s; fails on any window/console error, unhandled rejection or failed load |

Page tests report through `document.title` ("ALL PASS …", "SMOKE PASS …", otherwise the failures). They can be
opened in a normal browser too. `smoke.html` takes `?frame=<ms>` (timer-driven animation frame interval, default 100)
and `?run=<ms>` (watch time, default 3000); other query parameters pass through to the app.

The baseline was generated with JavaScriptCore. V8 (Node) may differ in the last bit of `Math.log`/`cos`, which
could in principle flip a borderline alarm; if `npm test` under Node shows a benchmark diff with no code change,
regenerate the baseline with `--update-baseline` on that engine.
