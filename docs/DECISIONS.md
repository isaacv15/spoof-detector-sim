# Design decisions (architect writes this, <=150 lines; read only during the work it covers)

Detection design through v14: see docs/loop-status/detection-design.md and CHANGELOG.md §14.

## UI redesign: three fixed layouts cycled by the Layout button (v18, top priority; full spec docs/UI-SPEC.md)

Why: the clutter comes from freedom (6 presets, free docking, grips/splitters, close/move buttons, 5 top tabs, a
clickable-looking kbd hint, 5-column control strip). Fix: three composed layouts (Mission control / Cinematic /
Split telemetry). One DOM, with no node moves. Body data-* attributes (layout, rp, drawer, state, quality) and CSS do the work,
so every id that main.js and the tests use survives. layout.js shrinks to about 120 lines (attributes + menu + drawers + dialogs).
Tokens (8 px grid, 13/11 px type, one cyan accent, red/amber only for alarms) live in a new css/tokens.css.
Console is 3D by default. The race becomes lanes ordered by finish. How it works becomes a first-run dialog.
Tasks: B1 index.html + js/layout.js + tests/ui-layout.html | B2 js/main.js + tests/{console3d,inspector,mainflow}.html
+ tests/README.md | B3 css/tokens.css + css/style.css + css/fpv.css. Parallel, disjoint files; integration after.
The D6 analysis below is paused while this lands.

## D6 beginner held-out false alarms ~2.4 / 10 min vs target 1 (partial)

Status: analysis by reading code only (no runs yet). Verdict leaning: NOT a per-packet noise-model bug;
most likely calibration sampling (few, clustered episodes, trajectory-correlated replays). One decisive
cheap experiment (T1) is still needed before any fix.

What was checked (js/detectors.js bearingGLR, js/broadcast.js makeFrame, js/autopilot3d.js pilots):
- Azimuth variance sig^2 + sigP^2/rho^2 and elevation variance sig^2 + ((dz sigP)^2 + (rho sigPz)^2)/d^4
  match the first-order linearisation of broadcast.js; az uses the perpendicular and el the radial+vertical
  position error, so the two channels of one receiver are independent. GPS and bearing noise are white per
  frame; pos and bearings are sampled at the same instant (packets land exactly on 20 Hz stored samples).
  => honest u should be ~N(0,1), white, so D6's null law is the same in both modes.
- Known mismatch, small reach: rho2 = max(400, rho^2) UNDER-estimates variance when rho < 20 m (u inflated,
  ~4x at 5 m) and the atan2 is badly non-linear there. Beginner waypoints are x in [60,740], y in [60,440]
  (receivers at y = 40), so beginner gets to ~15-20 m horizontal range only rarely; FPV (box 90 m in) never.
  This is the only mode-specific geometry effect found; size unmeasured.
- Second-order (Rice / curvature) biases at rho >= 20 m are O(sigma/rho) ~ 0.05 in u: ramp-GLR gain ~0.1, negligible.
- Wall hits (old audit bug 7/14) do not apply: D6 does not use velocity, and the 3-D pilots keep walls = 0.
- Statistics: calibration = 60 min x 3 noise passes (target 18 episodes); held-out = 60 min x 2 passes
  (expect 12, saw ~29). With independent Poisson events that is ~3-sigma, but (a) the 3 passes replay ONE
  trajectory, (b) a smooth max-over-tau GLR flickers around h, so episodes cluster; effective event counts
  are maybe 2-3x smaller. Rate-vs-threshold slope d ln(rate)/dh ~ -0.45, so 2.4x = threshold only ~1.9
  (~9%) too low: well inside plausible threshold noise from ~7 effective events.

Remaining (not yet done):
- T1 (decisive, no code change): in a scratch script, apply hm.fpv.D6 (and a pooled-mode D6 threshold) to
  the beginner held-out streams from tests/unit-calibrate.mjs C5 (genHonestSet(201, 60), noise seed 5,
  2 passes). If beginner drops to ~1 -> sampling; if it stays ~2+ -> real beginner-specific mismatch.
- T2: histogram honest u (az, el) and D6 episodes vs horizontal range to nearest receiver (bins 0-20,
  20-40, 40-80, >80 m) on beginner flights; check var(u) ~ 1 per bin.
- T3: episode clustering: count rising edges per 30 s excursion at h.D6 (overdispersion factor).
- Then pick fix: if sampling -> calibrate D6 pooled over modes (its null law is mode-free) and/or more
  calib minutes/passes in js/config.js calib; if near-receiver -> exact variance without the 400 m^2 clamp
  in js/detectors.js bearingGLR (or nearR-style inflation as BiasEKF does). Task list to be written after T1-T3.

## D6 beginner false alarms: resolved, no change (2026-12-21)
Measured: the beginner threshold (21.6), the FPV one (22.0) and a pooled one (21.6) differ by under 2%; on fresh noise seeds the same threshold gives 0.5-1.7 per 10 min in both modes. Honest D6 residual variance is 1.00-1.03 in both modes, and the near-receiver clamp is not involved (all sampled episodes are 160-590 m from a receiver). The 2.4 was one high draw (episodes cluster, few events). Decision: leave D6 as is; to tighten the estimate use more held-out noise seeds, not a different detector.
