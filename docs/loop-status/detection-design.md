# Detection design review (decisions final, 2026-12-20; open questions listed at the end)

Design only. No project code edited. Experiments live in `dev/dr/` (gitignored) and run with
`$JSC -m dev/dr/<file>.mjs` (JSC = JavaScriptCore helper, see agent rules). Every number is a simulation result
from scripted pilots, so it depends on the pilot model.

Experiment files:
- `dev/dr/ap3d.mjs`: honest 3-D autopilots. `BegPilot` uses beginner-mode sticks. `AcroPilot` tracks a thrust
  vector, turns it into rate sticks through the inverse Betaflight curve, flies 15–42 m/s with tilt up to 85°,
  and adds hard brakes and roll flips. In 10 min: beginner vmax 11.8 m/s, accel p99 8.2 m/s²; FPV vmax 39.6 m/s,
  accel p99 40 m/s² (max 59), 8 flips; no wall hits or crashes. The old 2-D autopilot: vmax 17.7, accel p99 9.2.
- `dev/dr/lib.mjs`: harness (honest stats, quantile thresholds, rising-edge FA, benchmark over 3-D trajectories).
- `dev/dr/xbank.mjs`: experimental bank. 3-D frames (altitude σz = 2.5 m), N-model IMM, D6 on raw or posterior
  position, D6g ramp GLR, D8 bias EKF.
- `e1.mjs` (current thresholds on 3-D flights), `e2.mjs` (current detectors recalibrated mode-blind),
  `e3.mjs` (motion-model variants + D6g + D8, results in `e3.txt`).

## Key evidence (all thresholds mode-blind unless stated; test flights are held out from calibration)
- **E1. Today's thresholds (from the 2-D autopilot) on honest 3-D flights, FA/10 min (target 1).**
  Beginner: 0.0–1.7 for every detector. FPV: D1 **139**, D3 **54**, D4 **47**, D5 2.0 (latched), D6 2.2, D7 2.3.
  This matches audit-detection.md.
- **E2. Today's detectors recalibrated on 30 min beginner + 30 min FPV.** The thresholds explode: D1 23 → 46 m/s,
  D3 12 → 80, D4 26 → 208, D5 11 → **4283**. D2 and D6 barely move. On the beginner test flight, D3/D4/D5 catch
  Jump B only 25/8/0%, and D5 needs 2.9 s even for Jump A. So the tight CV filter (σa = 4) can't serve both modes.
  Per-mode thresholds would need the mode, which the receiver can't observe.
- **E3. Motion-model variants** (`dev/dr/e3.txt`):

  | Filter | h D3 / D5 | Jump B Pd, D3–D5 (beg / FPV) | Jump A, D5 |
  |---|---|---|---|
  | CV σa 4 (today) | 76 / 4544 | 0–33% / 0–73% | 3.0 s |
  | **CV σa 20, single model** | **9.2 / 6.7** | **80–85% / 97–98%, ~5 s** | **0.3 s** |
  | IMM σa {2, 30} | 35 / 41 | 20–25% / 23–32% | 0.3 s |

  Surprise: the IMM loses to one conservative CV filter. Its moment-matched NIS is heavy-tailed when the model
  switches: ε spikes before the mode probability catches up, and the mode-blind quantile then inflates the thresholds.
  One filter that is loose enough for FPV is consistent in both modes. That is enough for jumps, and no motion model
  helps against drift, which is unobservable from the broadcast alone.
- **E4. Proposed set** (3-D frames, CV σa 20, D2 normalised, D6 on raw position + ramp GLR, D8 with q_b = 2).
  Results in `dev/dr/e4.txt`, 60 trials per cell:

  | | Jump A | Jump B (beg / FPV) | Smart drift (beg / FPV) | Naive drift | FA/10 (beg / FPV) |
  |---|---|---|---|---|---|
  | D2 normalised | 0.3 s | 88% / 98%, 4–7 s | 3–8% | 5% | 1.7 / 1.8 |
  | D3 NIS | 0.3 s | 82% / 93%, 4–6.5 s | ≤ 8% | ≤ 5% | 0.2 / 1.8 |
  | D4 windowed | 0.3 s | 72% / 98% | ≤ 2% | ≤ 3% | 0.2 / 0.8 |
  | D5 CUSUM | 0.3 s | 65% / 93% | ≤ 5% | ≤ 3% | 0.0 / 0.7 |
  | D6 χ² CUSUM (raw) | 0.4 s | 100%, 1.7 / 2.9 s | 100%, 11.1 / 13.1 s | 100% | 0.2 / 0.3 |
  | D6g ramp GLR (raw) | 0.3 s | 100%, 1.7 / 2.5 s | 100%, **8.3 / 9.4 s** | 100% | 1.3 / 1.3 |
  | D8 bias EKF | 0.7 s | 100%, 1.9 / 3.0 s | 100%, **8.3 / 9.1 s** | 100% | 0.7 / 0.8 |
  | D7 = max(D3, D8) | 0.3 s | 100%, 1.8 / 2.0 s | 100%, 8.8 / 9.4 s | 100% | 0.5 / 1.7 |

  D6g vs D6 at the same scored FA: in the E3 cv4 run both score 0.2/10 min, and D6g catches drift at 9.1 s vs 11.1 s.
  So the GLR gain is real, not just a looser threshold.
  Naive drift is scored on a different set of trial seeds, so don't compare its delays with the smart-drift column.
  The scored FA ranges 0.0–1.8 against a target of 1. That spread is the per-packet vs episode mismatch and the
  calibration noise (audit bugs 5 and 6), which WP E fixes.

## Decisions (keep / change / drop)
Common to all detectors: frames carry altitude. Thresholds are calibrated mode-blind on beginner + FPV honest
flights, targeting the alarm-episode rate (rising edges, what the benchmark scores). Statistics are computed on frames only.

| ID | Decision | Honest behaviour it assumes | Catches (mode-blind) | FA risk at FPV | Why |
|---|---|---|---|---|---|
| D1 Physics bound | **Drop** (retire the ID; the race row goes to D8) | Speed below an airframe envelope | Jump A only | 139/10 min with today's thresholds; envelope 46 m/s once mode-blind | A per-mode envelope needs the flight mode, which the receiver can't observe. The mode-blind envelope catches only Jump A, and D3 catches that at the same 0.3 s. An acceleration bound doesn't work either: at 2 Hz with σp 1.5 m, the second difference has 14.7 m/s² noise per axis against ~60 m/s² of honest FPV acceleration. Closes TF-13 by removal. |
| D2 Packet consistency | **Change**: 3-D, each axis divided by its own noise, χ²(3) | Reported velocity integrates to the reported displacement | Jump A, Jump B 88–98% | Low: noise-limited, mode-independent | The only check with no track history, so it works for a spoof active from takeoff. Unnormalised 3-D let the altitude noise inflate h (16 → 25) and cut Jump B to 12–30%; normalising restores 88–98%. Per-packet D2 does **not** catch a naive 1.5 m/s drift (5%): its noise is 4.2 m/s per axis. A windowed version would (open question). |
| D3 NIS | **Keep**, on a 3-D CV filter with σa 20 | Motion fits CV with σa 20 m/s² | Jump A 0.3 s; Jump B 82–93% | Covered by calibration | The fastest jump detector; it goes into D7. |
| D4 Windowed NIS | **Keep** (low priority) | Same as D3 | Jump A, Jump B 72–98% | Same as D3 | Cheap. Shows the window-vs-memory trade-off. First to drop if the panel needs room. |
| D5 CUSUM on NIS | **Change**: reference = dof (3); cap g at 2h and reset it after an alarm episode | ε averages dof | Jump A, Jump B 65–93%; drift no | Today it latches 99% of the time in fast acro (audit bug 2) | The cap/reset fixes the latch. CUSUM vs GLR doesn't matter here: a converged drift leaves no innovation signature (observability), so no innovation test can see it. |
| D6 RF bearing | **Change**: residual against the **raw reported position** (var σθ² + σp²/ρ²); statistic = **ramp GLR** (unknown onset, slope per receiver, signed residuals, 30 s window) | The bearing points at the reported position | Jump A/B, drift 8.3–9.4 s | Low. No motion model, so nothing lags in manoeuvres | Raw position makes D6 independent of Q and of mode (extra noise σp/ρ ≈ 0.4° vs σθ 1.5°). Drift makes the residual a ramp. The squared-residual CUSUM throws away the sign and assumes a step. The GLR integrates the ramp coherently and is ~2 s faster at equal FA. |
| D7 Fused | **Change**: compute it outside the bank (fixes TF-3): D7 = max(D3/h3, D8/h8), calibrated as one unit (fallback D3 + D6 until D8 lands) | Both members honest | Jump A 0.3 s, Jump B ~2 s, drift ~9 s | Same as the members | Fuse the fastest jump detector with the best drift detector. Today's D5 + D6 is slower on drift than D6 alone and inherits D5's latch. |
| D8 Bias EKF (new) | **Add**, with q_b = 2 m²/s | Broadcast offset b ≈ 0 | Drift 8.3–9.1 s, Jump B 1.9–3 s, Jump A 0.7 s | Low (0.7–0.8). Q-insensitive, because broadcast and bearings agree on p in honest manoeuvres | Estimates the lie (b̂ in metres) and the true position p̂, and puts the observability argument into code. About as fast as D6g; the added value is the estimate and the explanation. |

### Motion model (D3–D5): one CV filter per axis, 3-D, σa = 20 m/s²
- **CV, not CA.** At 2 Hz with σp 1.5 m, an acceleration state carries ~15 m/s² noise per axis, more than the whole
  beginner envelope. FPV flips are jerk-dominated, so CA doesn't fit them either. A constant-velocity drift fits both
  models, so CA buys nothing against drift.
- **No per-mode Q.** The detector only has frames. The mode is pilot-side state it can't observe (Remote ID doesn't
  carry it), so a per-mode Q would leak sim state through the firewall.
- **No open-ended adaptive Q.** If Q scales with recent NIS, the attacker can inflate it (fake a manoeuvre, then spoof).
- **IMM tested and deferred.** With 2 models and moment-matched NIS it is worse than one conservative filter (E3).
  It could come back with a better statistic, e.g. the max-likelihood model's NIS, or −2 log of the mixture likelihood
  with its own calibration. That is an open question, not part of this redesign.
- **Altitude.** Remote ID broadcasts altitude, so frames carry it (σz 2.5 m, generic). Spoof offsets stay horizontal
  by default (b_z = 0). Bearings are azimuth only, so **b_z is unobservable to D6/D8**: an altitude-only spoof that
  changes smoothly would go undetected without an elevation measurement. That is an honest limitation to state, and
  a possible future attack variant.

### D8 spec (bias-augmented EKF; reference code: `dev/dr/xbank.mjs`, class `BiasEKF`)
- State x = [p_x, p_y, v_x, v_y, b_x, b_y]. b_z is left out: it is unobservable with azimuth-only bearings, so its
  variance would grow without bound.
- Dynamics: p' = v, v' = w_a (σa 20), b' = w_b (random walk, q_b 2 m²/s).
- Measurements: z = p + b + n (σp); θᵢ = atan2(p_y − r_yᵢ, p_x − r_xᵢ) + n (σθ), with
  H = [−Δy/ρ², Δx/ρ², 0, 0, 0, 0]. Sequential scalar updates; wrap the innovation.
- Init: b̂ = 0, P_bb = (20 m)², P_pb = −P_bb, so an offset present from the first packet is still estimable.
- Observability. Broadcast only: C = [I 0 I], and p and b appear only as a sum (rank 4 of 6). Add two bearings with
  non-parallel lines of sight: rank 6, and b is observable. With one receiver, the along-LOS part is observable only
  as the geometry changes.
- Statistic: T = b̂ᵀ P_bb⁻¹ b̂ (≈ χ²(2) honest). Single threshold from the shared calibration.

### D6 ramp GLR (reference: `dev/dr/xbank.mjs`, `D6g`)
- uᵢ,ₖ = eᵢ,ₖ / √vᵢ,ₖ: the signed, normalised bearing residual against the raw reported position.
- For each candidate onset τ in the last 60 frames: Aᵢ(τ) = Σₖ (tₖ − τ) uᵢ,ₖ and B(τ) = Σₖ (tₖ − τ)².
- G = max over τ of Σᵢ Aᵢ²/B. A τ just before the newest frame reduces G to the single-frame χ², so jumps are covered too.

## Implementation plan (parallel work packages; each owns its files and has a fail-then-pass test)
Interfaces, fixed up front:
- Frame: `{t, seq, pos:[x,y,z], vel:[vx,vy,vz], bearings:[{rid, theta}]}`.
- `bank.process(frame) → {D2..D6, D8} | null`. Fused D7 is computed by `fuse(stats, h)` in calibrate.js.
- Detector list `DETECTORS` in config.js: D2–D8 (D1 removed).

| WP | Owns | Work | Test (fails before, passes after) |
|---|---|---|---|
| A. Frames 3-D | broadcast.js, traj.js (3-D sample/record), config.js `gps.sigPz` | pos/vel 3-vectors; Recorder keeps z and splits segments at respawn | tests/frame3d: frame has 3-vectors; truth-firewall import check still passes |
| B. Filters | kalman.js (3-D per-axis CV, `KF3D`, σa from config `kf.sigA = 20`, per-axis R incl. σz) + `BiasEKF` (D8) | Port from `dev/dr/xbank.mjs` | tests/kalman: straight line vs hand result; mean NIS ≈ 3 on honest CV data; BiasEKF: mean T ≈ 2 honest, b̂ converges to a constant 30 m offset within 20 s; truth-firewall import check |
| C. Detectors | detectors.js, config.js `DETECTORS`/`det` | D1 removed; D2 normalised χ²(3); D3–D5 on KF3D; D5 cap + reset; D6 raw reference + ramp GLR; D8 from BiasEKF; bank receives only `{bearingSigDeg, rate}` | tests/detectors: D5 clears within 10 s after a 150 m jump (today it stays latched > 20 min); D2 h unaffected by σz; D6 GLR equals single-frame χ² for the shortest window |
| D. Honest 3-D autopilot | flight.js or new `autopilot3d.js`, traj.js `genQuadTraj` | Port `dev/dr/ap3d.mjs` (beginner + acro pilots, wall-safe) | tests/autopilot: 10 min per mode, no crashes or wall hits, vmax/accel within the envelopes above |
| E. Calibration + scoring | calibrate.js, benchmark.js, tools/headless-bench.mjs | Mixed-mode honest set (≥ 2 × 60 min); episode-rate threshold (bisection); `fuse()`; detector must be clear at onset; glitch time excluded from FA; report FA with its uncertainty | tests/calib: held-out FA per mode within [0.5, 2] × target for every detector |
| F. Live wiring | main.js, index.html race rows | respawn → resetTrack; calibrate on mixed autopilot by default; pass bank only `{bearingSigDeg, rate}` (audit bug 10); show D8 b̂ / p̂ | page test: respawn produces no alarm; zero console errors |

Order: A, B, D start in parallel. C needs B's interface (stub it from the dev code). E needs D. F goes last.
Acceptance for the whole wave: `headless-bench` reproduces the pattern of the E4 table within ±15% Pd and ±1.5 s, with every FA within [0.5, 2] × target per mode.

## Benchmark numbers that will change on purpose (record in "Detection design decisions")
- D1 disappears.
- D3/D4/D5 Jump B: ~100% at 0.4 s → 65–98% at 4–8 s. Honest: Jump B marches at ~24 m/s, which a 40 m/s airframe can fly.
- D5's spurious drift "catches" vanish.
- D6 drift 11.4 → ~8–9.5 s (GLR).
- D7 drift 12.5 → ~9 s (D3 + D8).
- New D8: drift ~8–9 s.
- D5's Jump A delay on FPV stays at 0.3 s instead of the 2.9 s seen with a tight filter and mode-blind thresholds.
- Every FA column is now measured as episodes, per mode, near the target.
- Thresholds are no longer calibrated on the 2-D autopilot.

## Open questions
- IMM with a better test statistic. Worth it only if it beats single CV σa 20 on Jump B at equal FA.
- Windowed D2 (dead-reckoning over ~10 s; the position noise telescopes, so it falls as 1/N) to catch naive drift.
  Not built.
- D8 with a spoof active from takeoff: expected to work (P_bb0 = 400 m²), not yet measured.
- Is the D8 q_b = 2 choice robust at 1 Hz and at larger bearing noise? Only q_b ∈ {0.1, 0.5, 2} was tested, at 2 Hz and 1.5°.
- Wall clamp (audit bug 7) and FA vs receiver range on quad flights: not measured here. The autopilots avoid walls.
- Delete the old 2-D `Drone`/`AutoPilot` once WP D lands?
- Renumber D2–D8 → D1–D7 cosmetically after all WPs merge? Keep IDs stable until then.

## Next steps
1. Coordinator: (historical) paste "Decisions" + "Motion model" + "D8 spec" under "## Detection design decisions" in next-steps.md.
2. Launch WPs A, B, D in parallel; then C; then E; then F. The dev reference code is in `dev/dr/`.
3. After WP E: rerun E4-equivalent with episode calibration and ≥ 2 × 60 min of calibration flight. Store it as the
   new benchmark baseline.
