Current phase: 3 done (v16 inspector, v17 console); bug fixes in progress, then phase 1 graphics
# HANDOFF (active state: overwrite, never append, max 60 lines)
Updated 2026-12-21. Last push: 2f31aaa (tag v14). Next version: v15.

## Goal
A drone-spoofing sim for a portfolio/LinkedIn demo: fly a drone (beginner or FPV), spoof its own DroneID, and watch fairly calibrated detectors (D2-D8) race to catch it.
Done in v14: detection redesign (D1 out, 3-D KF, D5 cap/reset, D6 GLR, D8 bias EKF, per-mode calibration + CIs), main.js flight fixes, input fixes, layout fixes. 19/19 tests.
Current phase: wire per-mode calibration into main.js, elevation angles, docs; then Phase 3 (inspector, 3-D console) and Phase 4 (ideas wave).

## Pending
- Ideas wave: go through docs/IDEAS.md ONE AT A TIME, each approved by the owner before it is built (suggested order 3,7,2,1,5,4,6,9,10,8).
- Owner review of the look (themes, layouts); contrast only checked on the default theme.

## Open bugs (file:line)
- Low: TF-2, 10, 12, 14, 15, 16, 17, 42, 43; UI audit TF-48/51/52/54-63 remainder.

## Mission additions not started
- Elevation angle per receiver (js/broadcast.js) -> D6 3-D, D8 az+el
- ASSETS.md (three.js r187, MIT), docs/PROJECT_STORY.md (<= ~4 pages)
- Phase 3: detector inspector (js/inspector.js) with ELI5 + "The math" + Kalman view; 3-D console (js/console3d.js)
- Phase 4: delay-vs-FA curves, replay/share, tutorial, mobile touch, results page, presets, sound cues

## Next 3 tasks
1. (running) Sonnet agent: main.js wiring of per-mode thresholds (main.js, tests/mainflow.html).
2. (running) Sonnet agent: elevation angles + BiasEKF noise inflation (broadcast.js, kalman.js, detectors.js, their unit tests; regenerate baseline and explain the diff).
3. (done, uncommitted) ASSETS.md + docs/PROJECT_STORY.md. Workflow refactor 2 done (agents, quiet tests, study-guide.md); then phase 1 graphics via builder, phase 3.
Then QA gate, commit v15, push.

## Test command
`sh tests/run.sh 2>&1 | tail -n 30` (full, ~2 min) · `sh tests/run.sh --no-browser 2>&1 | tail -n 20` (JS only, ~20 s)

## Blockers
- none (2-strike rule: log the blocker here and stop)
