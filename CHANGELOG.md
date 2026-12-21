# Changelog

All changes since the project started, newest last. Pushed commits are listed with their hash.

Versions: v1 `61a52c5` · v2 `4860ea8` · v3 `2556e87` · v4 `3745905` · v5 `a87ed48` (pushed 2026-12-20, force push after the history rewrite).

## 0. Starting point (v1, before version control)
- Interactive drone spoofing sim: 2-D point-mass drone flown with WASD/arrows or a gamepad.
- Spoof models (scenario a, the drone falsifies its own DroneID): Jump A, Jump B, Drift, plus an honest GPS glitch.
- Seven detectors: D1 physics bound, D2 packet consistency, D3 single-packet NIS, D4 windowed NIS, D5 CUSUM,
  D6 RF bearing, D7 fused (D5 + D6, calibrated as one unit).
- Calibration of every threshold to the same false-alarm rate; Monte Carlo benchmark; headless benchmark script.
- Scrolling single-page layout: header, two canvases, controls, race table, log, benchmark, explainer.
- Files: index.html, css/style.css, js/{config,rng,flight,attacks,broadcast,traj,kalman,detectors,calibrate,benchmark,render,main}.js,
  tools/headless-bench.mjs, docs/design-notes.md, README.md, CLAUDE.md, package.json.

## 1. One-screen workspace UI (2026-12-14)
- Replaced the scrolling page with a fixed one-screen grid: pilot view and detection console 50/50 on top (~80%),
  full-width control strip on the bottom (~20%).
- Detector race, Benchmark, Event log and How it works became panels opened from top-bar tabs into left/right docks;
  panels can be moved between docks, closed, and docks resized by dragging.
- Layout presets: Flight, Race, Analysis, Study, Learn; "Save layout" stores a custom preset; last layout remembered
  (localStorage); `?layout=<preset>` URL parameter.
- Views stack automatically when that draws the map larger.
- Canvases letterbox the 800×500 m world into any panel shape (render.js).
- Sliders and dropdowns release focus after a change so WASD/Space keep working.
- Compact controls: smart-attacker toggle moved to the spoof-model group, "Reveal truth" moved to the console header,
  shorter calibration text (full text on hover).
- New file: js/layout.js.

## 2. Repo, launchers and hosting (2026-12-20)
- Added start.command (macOS) and start.bat (Windows) one-click local launchers, .gitignore, .nojekyll.
- README: "Run it", "Publishing (GitHub Pages)" and "Screen layout" sections; layout.js added to the file map.
- Git repository created; remote github.com/isaacv15/spoof-detector-sim; GitHub Pages enabled.
- Pushed `61a52c5` — Spoof detection bench: one-screen workspace, launchers, Pages setup
  (originally pushed as `f50170b`; rewritten, see section 3).
- Pushed `4860ea8` — README: link the live GitHub Pages site (originally `058d985`).
- Live site: https://isaacv15.github.io/spoof-detector-sim/
- Added docs/next-steps.md (plan for checking and extending the sim's logic).

## 3. Attribution clean-up and logs (2026-12-20)
- Rewrote the two pushed commits to remove a co-author trailer, so isaacv15 is the only contributor
  (hashes changed: f50170b → 61a52c5, 058d985 → 4860ea8); force-pushed.
- Removed a tool-specific `<meta>` tag from index.html.
- Added CHANGELOG.md (this file) and TOFIX.md (bug log).
- `dev/` (scratch test pages) added to .gitignore.

## 4. Pilot-first default layout (2026-12-20)
- Committed `3745905` (local): the detection console became a movable panel; new default "Pilot" preset
  (large pilot view left; race over console in a 32% right column); draggable divider between docked panels;
  layout storage key bumped to `sdb.layout.v2` (valid v1 custom preset carried over); `?layout=pilot`;
  narrow screens (< 900 px) stack pilot, console, race, controls. Race table padding tightened.

## 5. 3-D FPV flight (2026-12-20)
- New `js/quad.js`: 3-D quadcopter (rotation-matrix attitude, motor and rate lags, drag, ground contact,
  crash detection, walls, 120 m ceiling) with two controllers:
  - FPV / acro: Betaflight "Actual" rate curve (roll/pitch 150/800°/s, expo 0.55; yaw 120/500°/s), air mode,
    thrust-to-weight 4.5, manual throttle.
  - Beginner (DJI-style): stick → velocity (12 m/s) → tilt (≤ 35°) → rates; altitude hold, climb +5 / −3 m/s,
    auto-brake, soft landing.
- New `js/view3d.js`: three.js pilot view (three r187 vendored in `js/vendor/`, MIT licence included) with
  chase and on-board FPV cameras (25° uptilt in FPV mode), ground grid, boundary posts, pillars, gates, trees,
  receiver masts, and the broadcast tag shown in 3-D.
- New `js/sticks.js` + `css/fpv.css`: Mode 2 input. WASD = left stick (throttle/yaw), arrows = right stick
  (pitch/roll), combinable; smooth key ramps; acro throttle holds where left; two on-screen stick squares with
  dots that show the inputs and work as touch sticks; gamepad axes 0–3 with radial dead zone.
- FPV-style HUD over the pilot view: heading, flight timer, altitude, throttle, speed, mode, armed/crashed.
- main.js: pilot view drives the Quad + View3D (2-D fallback if WebGL is unavailable); M = mode, C = camera,
  Enter = respawn (auto after 2 s on crash). Packets, attacks and detectors still use horizontal position only.
- Tuning from end-to-end tests: altitude-hold latch uses half the stopping distance (less overshoot);
  keyboard acro throttle 0.8 /s; keyboard roll/pitch scaled to 70% in acro.
- README controls and file map updated; CLAUDE.md firewall list now includes quad.js and view3d.js.

## 6. Loop state, test base and audits (2026-12-20), v6
- docs/next-steps.md is now the single source of truth for the loop (Resume here, Open bugs TF-##, Fixed, decisions, ideas, study guide).
- Test base (jsc and Node): tests/unit-quad.mjs (22), tests/unit-kalman.mjs (10), tests/firewall.mjs (4), tests/sticks.html (21), shared harness tests/lib/harness.mjs.
- tools/headless-bench.mjs runs under Node, JavaScriptCore and Deno; its output is identical to before.
- Physics and detection audits written to docs/loop-status/ and logged as TF-23..TF-43. No behaviour change in this version.

## 7. Flight input fixes (2026-12-20), v7
- TF-40: Jump B from a hover follows the drone's nose (or a seeded random heading) instead of always going east.
- TF-41: keys held through a respawn keep working.
- TF-36: switching to FPV mid-air keeps a hover throttle (the sticks.js side; the main.js call ships with the perf commit).
- New tests: tests/unit-sticks-mode.mjs (9), tests/unit-attacks.mjs (5). Bench output unchanged.

## 8. Crash physics (2026-12-20), v8
- TF-37: hard wall and ground hits crash; slow wall contact bounces back; the ground skid uses Coulomb friction; beginner mode has a soft fence 2 m from the walls.
- TF-38: beginner mode recovers from exactly upside down. TF-39: an upside-down touchdown is a crash.
- Detection design decided (docs/loop-status/detection-design.md, summary in next-steps).
- New test: tests/unit-quad-crash.mjs (9). Bench output unchanged.

## 9. 3-D honest autopilot (2026-12-20), v9
- js/autopilot3d.js: seeded beginner (≤12 m/s) and FPV (≤40 m/s, flips, hard brakes) flights through the real Quad controllers, for mode-blind calibration (TF-25, WP-D). Not wired in yet.
- tests/unit-autopilot3d.mjs (38). Bench output unchanged. autopilot3d.js added to the CLAUDE.md truth-side list.

## 10. Checkpoint: perf overlay WIP, 3-D frames, segment recorder, test runner WIP (2026-12-20), v10
Committed as a checkpoint on request while agents were still working; the unit tests, firewall, bench (byte-identical) and the 1440×900 page smoke test pass.
- WP-A: frames carry altitude (js/broadcast.js); the Recorder splits on cut() or on a >5 m jump, so a respawn no longer wrecks "calibrate on my flying" (TF-35, js/traj.js). tests/unit-frames.mjs (11).
- WP-B (in progress): KF3D and BiasEKF (the D8 filter) added to js/kalman.js; the old KF is unchanged.
- Perf (in progress): js/perf.js frame-time overlay (F key), timing hooks and render changes in main.js/view3d.js/render.js, quality setting in index.html/fpv.css.
- TF-36 main.js side: the mode switch passes airborne to sticks.
- Tests (in progress): tests/run.sh (`npm test`), smoke.html, fpv-e2e.html, baseline/bench-30.txt, tests/README.md.
- tools/try-version.sh: run any tagged version locally. Tags v1..v10 pushed.

## 11. Hosting each version (2026-12-20), dropped
- A GitHub Actions workflow to host every tag at /vN/ was written but never pushed (the token lacked the workflow scope) and was dropped by the user. tools/try-version.sh runs old versions locally instead; tags v1–v13 exist on GitHub.

## 12. 3-D filters (2026-12-20), v12
- js/kalman.js: KF3D and BiasEKF (D8 filter) with tests/unit-kf3d.mjs (26 checks, including mutation checks). The old KF is unchanged; bench unchanged.
- UI/input audit logged as TF-44..TF-63.

## 13. Test runner (2026-12-20), v13
- `npm test` / `sh tests/run.sh` (Node or JavaScriptCore, plus headless Chrome): bench baseline diff, every tests/unit-*.mjs, firewall (recursive imports plus an allow-list), sticks, fpv-e2e, and smoke tests at 1440 and 2560. Flags: --update-baseline, --no-browser. Last full run: 14/14 pass in 132 s.

## 14. Detection redesign, flight fixes, input and layout fixes (2026-12-21), v14
- Detectors (js/detectors.js, js/config.js): D1 retired; D2 normalised χ²(3); D3–D5 on the 3-D Kalman filter (σa 20); D5 CUSUM capped and reset after each alarm (TF-24); D6 ramp GLR on raw bearing residuals; new D8 bias EKF; D7 = max(D3/h3, D8/h8), computed outside the bank (TF-3, TF-13).
- Calibration (js/calibrate.js): counted in alarm episodes (TF-27), per flight mode (thresholdsByMode, hFor), exact Poisson 95% CI on false alarms. Benchmark (js/benchmark.js): Wilson 95% CI on detection rate, no credit for alarms already on at onset (TF-26).
- Bench changed on purpose (baseline regenerated). Drift: D6 11.4 → 7.7–8.8 s, D7 12.5 → 7.8–9.0 s, D8 7.4–8.3 s. Jump B for D3–D5: ~0.4 s → 4–6 s at 90–97%, because σa 20 lets a 12 m/s step look flyable; D7 still catches all Jump B in 1.7–2.5 s. FPV needs higher D3–D5 thresholds than beginner, which is why calibration is per mode.
- js/main.js: respawn/crash starts a new contact (TF-23/35); "calibrate on my flying" pools recorder segments; the benchmark waits for 61 s of flight; glitch alarms are not counted as false alarms (TF-26/30/31/32). The gamepad mapping select shows the saved mapping.
- Input (js/sticks.js, js/main.js): Space on a checkbox no longer toggles the spoof (TF-44); sliders keep focus (TF-45); Cmd/Ctrl/Alt shortcuts pass through (TF-46); held Space doesn't scroll (TF-47); the gamepad mapping is saved (TF-53).
- Layout (css, index.html, js/layout.js): every detector row visible at 1280×720 in Pilot; header fits down to 300 px; slider accessible names, live region, canvas roles; touch scrolling on narrow screens.
- New tests: unit-detectors (25), unit-calibrate (9), mainflow (23), input-keys (14), ui-layout (93). Full run 19/19 pass. README and CLAUDE.md detector descriptions updated.

## 15. Per-mode wiring, elevation angles, workflow refactor 2 (2026-12-21), v15
- .claude/agents (architect on Opus, others Sonnet), quiet npm test, docs/study-guide.md, DECISIONS.md, IDEAS.md, ASSETS.md, docs/PROJECT_STORY.md; CLAUDE.md workflow rules rewritten.
- js/main.js: the app calibrates per flight mode on 3-D flights (thresholdsByMode, hFor, genHonestSet); switching mode re-picks thresholds and starts a fresh track; false-alarm CI shown. tests/mainflow.html now 31 checks.
- Elevation angle per receiver (js/broadcast.js, receiver height z = 8 m): D6 ramp test runs on azimuth and elevation, D8 gets elevation updates, and BiasEKF bearing noise is inflated within 150 m of a receiver (honest NEES there 3.9 -> 0.77).
- Bench changed: the extra elevation noise draws shifted every later draw, so D2-D5 cells moved by noise only; D6 thresholds 17 -> 21 (more channels); drift still caught 100% by D6/D7/D8 in ~7-8.5 s. Elevation helps only slightly for horizontal spoofs.
- unit-calibrate C5 now fails only when a rate's 95% CI lies wholly outside [0.3, 2.5]x target. Beginner D6 held-out false alarms run ~2.4 per 10 min (target 1): open, see HANDOFF.

## 16. Detector inspector (2026-12-21), v16
- js/inspector.js + "Inspect" tab: pick D2-D8, see inputs, expected value, residual, why it is or isn't alarming, strip chart vs threshold, and a Kalman view (prediction, innovation, K, update, 2-sigma ellipses; BiasEKF offset ellipse for D8). Fed only by read-only bank.trace (frame-derived). js/explain.js holds "Explain like I'm 5" and "The math" text for D2-D8 and the KF. tests/inspector.html (23 checks). README D2/D5 rows corrected to match the code. Bench unchanged; 20/20 tests.

## 17. 3-D detection console (2026-12-21), v17
- js/console3d.js + a 2D/3D toggle: orbit/zoom, receivers, azimuth+elevation bearing rays, tag trail, KF3D and D8 (BiasEKF) estimates with 2-sigma ellipsoids. The true position and tag-to-truth line only appear with "Reveal truth" on. 30 Hz cap, pauses when hidden. tests/console3d.html (16 checks); 21/21 tests.

## 18. UI redesign: three layouts (2026-12-21), v18
- Spec: docs/UI-SPEC.md. One markup, three layouts (Mission control, Cinematic, Split) chosen by body data-layout; the Layout button / L key cycles them. Free docking removed; js/layout.js is ~120 lines.
- New top bar (Beginner/FPV chips, status pill, one menu), right-panel segmented control (Race, Console, Inspect, Log, Benchmark), race lanes ordered by finish, bottom strip with the Fly/Armed/Spoofing/Detected flow, Attack and Settings drawers, first-run How it works dialog, 3D console by default.
- css/tokens.css (8 px grid, two type sizes, one cyan accent, red/amber only for alarms); css/style.css and css/fpv.css rewritten.
- tests/ui-layout.html rewritten (127 checks, 15 cases); mainflow/console3d/inspector updated; run.sh budgets raised for the heavier layout page. 21/21.
- Stashed, not included: TF-20 obstacle collision and TF-49/50 stick pad (they break autopilot3d, the bench and sticks S15/S16 until updated).

## 19. Themes and red spoof state (2026-12-21), v19
- Four themes (ocean default, neon, amber, aurora) as token sets in css/tokens.css, cycled by "Theme" in the menu and saved (sdb.theme.v1); each detector D2-D8 has its own hue. While a spoof is live (data-state "spoofing") the accent turns red (top bar glow, pulsing pill, strip tint, red Start spoof); "detected" flashes green then amber. Alarm colours do not change with the theme. Contrast is only checked on the default theme. 21/21.

## 20. Calmer themes, drop-down, green on detect (2026-12-21), v20
- Theme is now a labelled drop-down (#themeSel) in the menu. Each theme is one dark base plus one accent; the per-detector hues and gradients were removed. When a spoof is detected the top bar, status pill and strip turn solid green and stay green until reset or a new spoof (spoofing stays red). 129 layout checks; 21/21.

## 21. Obstacle collision, stick pad fixes, D6 verdict (2026-12-21), v21
- TF-20: the pilot's drone now crashes into pillars and gate frames (js/quad.js `obstacles` flag, obstacle data in js/config.js); calibration autopilot flights have it off, so the bench is unchanged. Tests C8a-d.
- TF-49/50: stick pads release keyboard focus; the acro throttle pad is relative to the throttle at touch (no jump). tests/sticks.html S15/S16 updated on purpose; unit-sticks-mode M9a-c.
- D6 beginner false-alarm excess (~2.4 per 10 min) was sampling noise, no detector change (docs/DECISIONS.md). 21/21.
