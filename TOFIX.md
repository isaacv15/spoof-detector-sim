# To fix

Every bug or issue noticed, with its status. Fixed entries stay in the log with what fixed them.

| ID | Found | Status | Issue | Fix |
|---|---|---|---|---|
| TF-1 | 2026-12-14 | Fixed | Explainer text said `broadcast.js` is the only module that reads truth; flight.js, attacks.js, traj.js and main.js (drawing, scoring) also do. | UI rewrite (§1 in CHANGELOG): "How it works" now says the detection modules never import the simulation modules. |
| TF-2 | 2026-12-14 | Open | benchmark.js counts `honestMin` before the dropped-packet check, so false alarms per 10 min use transmitted time, not received time. | — (decide: keep and document, or count received time) |
| TF-3 | 2026-12-14 | Open | D7 is computed inside DetectorBank from `h.D5`/`h.D6`, so a bank needs thresholds before calibration exists (worked around with `Infinity`). | — |
| TF-4 | 2026-12-14 | Open | No automated tests. Truth firewall is a convention, not enforced. | — (planned: KF hand-check, honest ε mean ≈ 2, import-graph check; see docs/next-steps.md §5) |
| TF-5 | 2026-12-14 | Open | "Alarmed on GPS glitch" = alarm within 8 s of glitch start; definition not shown in the UI. | — |
| TF-6 | 2026-12-14 | Fixed | Canvases had a fixed 8:5 aspect ratio, so they could not fill one-screen panels. | render.js: world letterboxed into any canvas size (`View.resize`, `clip`). |
| TF-7 | 2026-12-14 | Fixed | Control strip overflowed at 20% height (smart-attacker checkbox and calibration text cut off). | Moved checkboxes, shortened calibration text with full text in a tooltip. |
| TF-8 | 2026-12-14 | Fixed | A focused slider/dropdown swallowed WASD and Space after use. | main.js: delegated blur on `change` for selects and range inputs; delegated button blur. |
| TF-9 | 2026-12-14 | Fixed | With docks open on both sides the two views became thin strips. | layout.js `arrangeViews`: stack the views when that gives a larger map scale. |
| TF-10 | 2026-12-20 | Open | start.bat (Windows launcher) never tested on Windows. | — |
| TF-11 | 2026-12-20 | Fixed | Pushed commits carried a co-author trailer and index.html had a tool-specific meta tag. | History rewritten (filter-branch, force push); meta tag removed. |
| TF-12 | 2026-12-20 | Open | Race preset at ~860 px window height: D7 row needs scrolling inside the race panel. | — |
| TF-13 | 2026-12-20 | Open (expected) | 3D FPV flight: calibration/benchmark still use the 2-D autopilot, and detectors use horizontal position only. Thresholds may not match 3D/acro flying (e.g. D1 physics bound at higher FPV speeds). | — |
