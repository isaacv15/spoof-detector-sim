# Audit: UI / layout / input (read-only) — IN PROGRESS

Method: headless Chrome driven over CDP (stdlib Python client `dev/ui_cdp.py`), real rAF, frames capped at 8 for
layout shots. Layout matrix: 4 sizes × 6 presets, normal state + "worst" text state (long chips, CRASHED, 3-digit
HUD values). Results: `dev/ui-layout.json`, screenshots `dev/ui-shots/<W>x<H>-<preset>[-worst].png`.
Note: layout run used the files as they were before the perf agent's current edits to main.js/index.html/fpv.css.

## Bugs (symptom | repro | suspected cause | severity)
(see final list below; updated as tests finish)

## Areas checked
- Layout: 1440×900, 2560×1400, 1280×720, 800×1000 × pilot/flight/race/analysis/study/learn.

## Not yet checked
- Input tests (keys/focus/touch/gamepad/a11y) — driver `dev/ui_input.py` being written.
