# Audit: UI / layout / input (read-only) — round 1 complete

Method: headless Chrome over CDP (stdlib client `dev/ui_cdp.py`): trusted keys/mouse/touch, screenshots, AX tree.
- Layout: `dev/ui_layout.py` → 4 sizes × 6 presets, normal + "worst" text state (long chips, CRASHED, 3-digit HUD).
  Data `dev/ui-layout.json`, shots `dev/ui-shots/<W>x<H>-<preset>[-worst].png`. Ran on files before perf's current edits.
- Input: `dev/ui_input.py` (WebGL blocked → 2-D fallback, same input code; fake `navigator.getGamepads`).
  Data `dev/ui-input.json`. Machine was loaded (~2–8 frames/s headless), so timed steps were rerun with `SLOW=8`.
- Line numbers = current working tree (main.js includes perf's uncommitted edits).

## Bugs (symptom | repro | suspected cause | severity)
### Input / focus
- UI-1 Space on a focused checkbox starts/stops the spoof and the checkbox never toggles: keyboard users can't operate "Smart attacker" or "Reveal truth"; after a mouse click the checkbox keeps focus so next Space = spoof | click or Tab to #smart/#reveal, press Space → spoof "Stop spoof", checkbox unchanged (K1, K2) | sticks.js:47 excludes checkboxes from `typing`, main.js:231 only skips BUTTON targets, sticks.js:71 preventDefault blocks the toggle | med
- UI-2 Keyboard on a slider/select loses focus after one step, then arrows fly the drone | Tab to Drift speed, ArrowRight twice → value 1.5→1.6 only, focus BODY, 2nd press rx=0.40 (K4) | main.js:392 blurs on every `change` (fires per arrow step); bearing-noise slider also recalibrates per step (main.js:~372) | med
- UI-3 Ctrl/Cmd shortcuts hijacked: Ctrl/Cmd+R resets track (reload blocked), Cmd+C toggles camera (copy blocked), Cmd+S/A move sticks, Cmd+2 picks Jump B; all default-prevented. New F/Q (perf) → Cmd+F find blocked. On macOS keyup isn't delivered while Cmd is held → Cmd+A/S leaves yaw/throttle stuck until the key is pressed again | Cmd+A in Pilot view (K5: lx −0.7, prevented=true) | sticks.js:64-71 + main.js:230-239 ignore ctrlKey/metaKey/altKey | med
- UI-4 Holding Space scrolls the page on the narrow layout (scrollY 0→859 at 800×1000); repeats of Space/Enter aren't prevented | 800×1000, hold Space (K7b) | sticks.js:71 calls preventDefault only when `!e.repeat` | low-med
- UI-5 Narrow/mobile: a swipe that starts on the pilot view or console canvas can't scroll the page (scrollY stays 0; topbar swipe scrolls 298 px). Canvases cover most of the screen | 800×1000 touch, swipe on #pilot (K8c) | style.css:59 `.cv canvas{touch-action:none}` applied in the scrolling fallback too | med (mobile)
- UI-6 Mouse press on a stick pad doesn't take focus away from a focused select/slider, so WASD stays swallowed | focus Packet rate, click left pad, hold D → lx 0 (K12) | sticks.js:194 pointerdown preventDefault stops the focus change | low
- UI-7 Acro left pad is absolute: touching it jumps throttle to the finger position (ly −1 → 0.7 on touch-down) | FPV mode, tap upper left pad (K8 acro) | sticks.js:181 absolute mapping; non-centring throttle needs relative drag or pick-up | low-med (UX)
- UI-8 Range sliders have no accessible name (4 sliders unnamed in AX tree; the `<output>` gets the label instead) | AX tree (K15) | index.html:93-96 `<label class=knob>` wraps an `<output>` first, which is a labelable element, so the label binds to it | med (a11y)
- UI-9 No live region: spoof status/alarms (#pstat, #cstat, log) aren't announced; canvases have aria-label but no role=img; two "Close panel" buttons with the same label | AX tree (K15) | index.html chips/canvases, layout.js:101 | low
- UI-10 Gamepad stick mapping choice not persisted (only `sdb.layout.v2` in localStorage) | change Gamepad sticks, reload (K9) | main.js:378 | low
### Layout
- UI-11 Pilot view header overflows when the view is < ~560 px wide: "Pilot view" wraps, Beginner/Chase buttons clipped, "FPV cam" wraps, status chip cut | 1280×720 race/learn/analysis/study, 1440×900 analysis; shots 1280x720-race-worst.png, 1280x720-analysis-worst.png | style.css:52-56 `.vh`/`.seg2` no nowrap/shrink, no wrap fallback | med
- UI-12 Default Pilot preset at 1280×720: race table needs 89 px scroll (D6/D7 hidden; 126 px in worst state) | 1280x720-pilot.png | extends TF-12/TF-14 to the default preset at a common laptop size; layout.js:149 fitConsole already at its 2:1 floor | med
- UI-13 Dock splits ignore content: Race preset 1280×720 race table scrolls 70 px while Event log below is mostly empty; Learn: notes cut while log holds one line | 1280x720-race-worst.png, 1280x720-learn-worst.png | layout.js:109 default weight 1 for non-console panels | low-med
- UI-14 Analysis preset race table clipped horizontally (FA column, +20 px) in the 28% left dock | 1280x720-analysis-worst.png | narrow dock + `th` nowrap | low
- UI-15 Docked console header: "Detection console" title ellipsised even at 1440×900 (116>114 px); with a long chip the ⇤/↩ buttons wrap to a second row, stealing canvas height | 1440x900-pilot-worst.png | style.css:84 flex-wrap + :158 ellipsis/min-width | low
- UI-16 HUD collisions on short/narrow pilot views: ALT overlaps SPD (1280×720 analysis/study, view ≈437×165); CRASHED message overlaps THR readout/drone (1280×720 race, learn); pads (76 px min) cover ~46% of view height | 1280x720-analysis-worst.png, -learn-worst.png | fpv.css:45,72,77-79 (short-view rule moves ALT under timer into SPD's band; msg nowrap) | low-med
- UI-17 Keyboard hint hidden at ≤1280 px wide, so 1280×720 shows no shortcut help (only "Enter respawn"); hint never lists 1–4 / Enter / Q | 1280x720-*.png | style.css:41 | low
- UI-18 Pilot legend: first item "The truth, which only the simulator knows" has no swatch (reads as a fragment) and is ellipsised in every view < 608 px | index.html:59 | low
- UI-19 Attack description clamped to 2 lines ("Looks like real…") at ≤1280 and narrow; Attack group 3 px vertical scroll at 1280×720 | style.css:93 | low
- UI-20 Contrast: HUD labels (.k/.u, 62% alpha, 10.5 px) 3.4–3.8:1 on ground/horizon and ~1.1:1 over light gates (shadow only); pad border 1.8:1, acro zero mark 2.5:1 | computed | fpv.css .hud .k/.u, .pad | low

## Checked, no bug
- Window blur clears held keys; keyup while a select has focus clears; W+S → 0; keyboard-focused buttons: Space/Enter activate the button only (no spoof/respawn); M/C update aria-pressed on mode/camera buttons correctly.
- Pads: two fingers on two pads independent; 3rd finger on a held pad ignored; real touch keeps capture outside the pad and clamps to ±1; release springs back (beginner all axes; acro throttle holds); pointercancel releases; mouse right button ignored. (Synthetic PointerEvents can't capture, so an up outside the pad leaves it held; not reachable with real input.)
- Gamepad: all three mappings correct; unmapped-axis movement doesn't wake the gamepad; key press takes over.
- Tab order logical, no trap, cycles cleanly; no hidden/invisible focus stops. 2560×1400: no issues besides the shared ones. No console errors (only favicon 404).

## Not yet checked
- Layout after perf's edits (perf overlay, quality select, F/Q keys) — rerun `python3 dev/ui_layout.py` once perf lands.
- Real GPU frame timing of input ramps; macOS Cmd-keyup suppression (needs a real Mac keyboard).
- Grip/divider drag with touch; Save layout / custom preset; benchmark panel during a run; Windows select-arrow behaviour.

## Next steps
1. Rerun `dev/ui_layout.py` + `dev/ui_input.py` (server: `python3 -m http.server 8140`) after perf commits.
2. Suggested fix order: UI-1, UI-2, UI-3, UI-8, UI-11, UI-12, UI-5, then the rest.
