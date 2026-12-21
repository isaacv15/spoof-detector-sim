# Ideas backlog (documented for the owner to review; NOT built unless approved)
Ranked by impact vs effort, from the ideas agent (2026-12-21). File lists are estimates. All keep the truth firewall; all numbers are simulation results.

1. **Results page for the LinkedIn post** (impact high, effort medium). results.html + js/results.js (+ benchmark.js export). Fixed-seed benchmark at a stated false-alarm rate; one card per detector (median/p90 delay, miss rate); headline line; "Download PNG" at 1200x627; seed/config in URL hash; states "simulation results".
2. **Delay vs false-alarm curves** (high, medium). calibrate.js, benchmark.js, new curves.js. Sweep FA target (0.5..10 per 10 min), recalibrate, plot median delay per detector with p25-p75 bands; cache per seed, chunk across frames; CSV/PNG export; embedded in the results page.
3. **Scenario presets** (high, low). config.js/scenarios.js, attacks.js, main.js, dropdown. 5-6 deterministic named scenarios (slow drift near receiver, jump during hover, glitch while aggressive, smart attacker, honest flight false-alarm test) with a plain-English brief; seeds for tutorial/replay/results.
4. **Replay and share a flight** (high, medium-high). traj.js, main.js, new replay.js. Record stick inputs per tick + spoof events + seeds; compress into URL hash or .json; deterministic replay with scrub/speed and detector-fire markers; version + checksum guard.
5. **Guided tutorial** (high, medium). new tutorial.js, overlay css, main.js hooks. 6-step coach (take off, square, spoof, watch race, read delay, smarter attack), advances on sim-side events; Skip; runs on a preset; optional autopilot demo mode.
6. **Touch/mobile polish** (medium-high, medium). sticks.js, layout.js, css. Large corner sticks, multi-touch, bottom-sheet race panel, no scroll/zoom on pads, vibrate on alarm, default Beginner on touch.
7. **Alarm sound cues** (medium, low). new audio.js, WebAudio-synthesised tones (no asset licences); muted until first gesture; mute/volume saved; rate-limited.
8. **Detector explainer overlay on the map** (medium, medium). render.js, view3d.js, main.js. On alarm, draw why (bearing lines crossing away from reported position, innovation ellipse, velocity mismatch); click a race row to focus. Fed only by detector outputs.
9. **Case-file export of a catch** (medium, low-medium). new report.js. One-page incident-style summary (attack, onset, first alarm per detector, max error, timeline) as printable HTML/PNG.
10. **Honest-flight stress test / false-alarm gallery** (medium, low). benchmark.js, calibrate.js, autopilot3d.js. Aggressive honest flights; list each false alarm with flight moment and path thumbnail; fixed seed doubles as a regression test.

Suggested order: 3, 7, 2, 1, 5, 4, 6, 9, 10, 8.
