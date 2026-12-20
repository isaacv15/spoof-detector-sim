# Changelog

All changes since the project started, newest last. Pushed commits are listed with their hash.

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
