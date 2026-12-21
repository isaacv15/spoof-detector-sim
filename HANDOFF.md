# HANDOFF (active state: overwrite, never append, max 60 lines)
Updated 2026-12-21 ~00:15 EST. Last push: 65ebc59 (tag v13). Next version: v14.

## Goal
A drone-spoofing sim for a portfolio/LinkedIn demo: fly a drone (beginner or FPV), spoof its own DroneID, and watch fairly calibrated detectors race to catch it.
Current phase: finish the detection redesign (drop D1, 3-D KF, capped CUSUM, D6 GLR on the raw position, D8 bias EKF, calibration per mode), then the UI/input bugs.

## Uncommitted work on disk (paused by the usage limit; verify before committing)
- Detection redesign, partial: js/detectors.js, js/config.js, js/calibrate.js, js/benchmark.js, tools/headless-bench.mjs, tests/unit-detectors.mjs, tests/unit-calibrate.mjs, tests/unit-frames.mjs, tests/unit-kalman.mjs. The bench baseline will change on purpose.
- main.js fixes, DONE and tested (TF-23/35/32/26/30/31; tests/mainflow.html, 23 checks). Must be committed WITH the new calibrate.js (collectHonest takes a segment list).
- UI fixes, partial: css/style.css, css/fpv.css, index.html, js/layout.js, tests/ui-layout.html.
- tests/run.sh: mainflow page test added.

## Open bugs (file:line)
- TF-24 CUSUM uncapped/no reset: js/detectors.js:48,67 (in progress)
- TF-25 thresholds calibrated on the 2-D autopilot only: js/calibrate.js; main.js:49-50 → genHonestSet (js/autopilot3d.js)
- TF-26 bench credits alarms already on at onset: js/benchmark.js:44; renderBench ignores FA
- TF-27 calibration uses per-packet exceedances, scoring uses episodes: js/calibrate.js:36-38 vs js/benchmark.js:45
- TF-28 calibration noise (seed 11 is the most sensitive): js/calibrate.js:16-31
- TF-33 median over caught trials only: js/benchmark.js:58-63
- TF-3 D7 inside the bank: js/detectors.js → compute outside (in progress)
- TF-13 D1 speed bound false-alarms in FPV → drop D1 (decided)
- TF-44 Space on a focused checkbox toggles the spoof: js/sticks.js:47,71; js/main.js:231
- TF-45 slider/select blurs after one key: js/main.js:392
- TF-46 Cmd/Ctrl shortcuts hijacked, yaw can stick: js/sticks.js:64-71; js/main.js:230-239
- TF-47/49/50/53 low input: Space scrolls (narrow), pad focus, acro pad throttle jump, gamepad map not saved: js/sticks.js
- TF-48/51/52/54/55/56-63 UI: touch scroll style.css:59; slider names index.html:93-96; header overflow; D6/D7 hidden at 1280×720 (layout.js pilot preset); low-priority CSS (UI fixer partial)
- TF-20 no obstacle collision: js/quad.js (OBSTACLES in js/view3d.js)
- TF-29 D6 FA near receivers / wall hits: js/detectors.js:61-62
- BiasEKF overconfident within 150 m of a receiver: js/kalman.js BiasEKF (inflate the bearing noise)
- Low: TF-2, 10, 12, 14, 15, 16, 17 (layout/launcher), TF-42/43 (recorder jitter, unused Input in js/flight.js)

## Mission additions not started
- Elevation angle per receiver (js/broadcast.js) → D6 3-D, D8 az+el; ASSETS.md; docs/PROJECT_STORY.md; detector inspector (js/inspector.js) + ELI5; 3-D console (js/console3d.js); ideas wave.

## Next 3 tasks
1. Sonnet agent: finish the detection redesign in the files listed above. Spec: docs/loop-status/detection-design.md, plus calibration PER flight mode with 95% CIs. Regenerate the baseline (`sh tests/run.sh --update-baseline`) and explain the diff.
2. Run the QA gate, then commit v14 = detection redesign + main.js + mainflow together; push.
3. Sonnet agents (max 3): finish the UI fixes (css/index/layout.js); input fixes TF-44/45/46 (sticks.js + main.js).

## Test command
`sh tests/run.sh 2>&1 | tail -n 30` (full, ~2 min) · `sh tests/run.sh --no-browser 2>&1 | tail -n 20` (JS only, ~20 s)

## Blockers
- none (2-strike rule: log the blocker here and stop)
