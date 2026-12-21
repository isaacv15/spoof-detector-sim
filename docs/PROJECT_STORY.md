# Project story: spoof detection bench

Paste this into a fresh chat to give it full context. Every number below is a **simulation result** from this repo, not real-world performance.

## What it is
An interactive browser sim (plain JS, ES modules, no build step; 3-D view uses vendored three.js r187). You fly a quadcopter with WASD/arrow keys (Mode 2 sticks), touch sticks, or a gamepad. Mid-flight you make the drone **falsify its own DroneID broadcast** (scenario a) with one of three spoofs, and seven detectors on a simulated RF detection platform race to catch it. Live site: https://isaacv15.github.io/spoof-detector-sim/ (GitHub Pages, repo `isaacv15/spoof-detector-sim`). It is a portfolio piece that links C-UAS internship experience (described only at résumé level) to AE353 coursework (Kalman filter, observability, LQR).

The three spoofs plus one honest control:
- **Jump A**: the reported position jumps to a random point within 80 m.
- **Jump B**: the reported position steps 12 m per packet.
- **Drift**: the offset `b` ramps slowly (default 1.5 m/s). A "smart" attacker also reports `v_true + ḃ`, so the packet is consistent with itself.
- **GPS glitch**: an honest fault, shown for contrast (not counted as a false alarm).

The packet is `y = p_true + b + noise`; the attacker controls only `b`. The platform sees decoded packets (2 Hz default, 5% missed) plus the **bearing of the radio signal** at two fixed receivers (1.5° noise). The bearing comes from the real emitter, so it stays honest while the packet lies.

## Hard rules
1. **Truth firewall.** Only the simulation side (`flight.js`, `quad.js`, `autopilot3d.js`, `attacks.js`, `broadcast.js`, `traj.js`, and the pilot view `view3d.js`) may read the true position. `detectors.js` and `kalman.js` receive frames `{t, seq, pos, vel, bearings}` only. Truth is used for exactly three things: the pilot view, generating the RF bearings, and scoring. `tests/firewall.mjs` checks this by following imports recursively plus an allow-list (detectors may load only `detectors.js`, `kalman.js`, `config.js`).
2. **Fair comparison.** Every threshold is calibrated to the same false-alarm rate (default 1 alarm episode per 10 min) on honest, aggressive flying, **separately for Beginner and FPV flight mode**, before detection speed is compared. The fused detector (D7) is calibrated as one unit. False alarms are counted as alarm episodes and reported with an exact Poisson 95% CI; detection rates use a Wilson 95% CI.
3. **No proprietary material.** Spoof models are from first principles with generic parameters. Nothing from a former employer's code, data, tuned constants, or platform names.
4. **Simulation-only numbers.** Nothing shown is real-world performance.

## Architecture by file (`js/`)
- `config.js`: every constant (world 800×500 m, noise levels, receiver sites R1 (110, 40) and R2 (690, 40), detector list, Kalman σa = 20 m/s²). The detector list drives the bank, calibration, benchmark, and scoreboard.
- `rng.js`: seeded random numbers, so runs repeat exactly.
- **Simulation side (may read truth):** `quad.js` (3-D rigid-body quadcopter, acro/FPV and DJI-style Beginner controllers), `flight.js` (2-D point-mass drone and honest autopilot), `autopilot3d.js` (honest 3-D flights for calibration), `attacks.js` (Jump A/B, Drift, glitch), `broadcast.js` (truth + attack offset → frame), `traj.js` (autopilot trajectories, recorder for your own flying).
- **Detection side (frames only):** `kalman.js` (2-D and 3-D constant-velocity Kalman filters, and the bias EKF used by D8), `detectors.js` (D2–D8, each turns the frame stream into one test statistic; alarm = statistic > threshold).
- **Evaluation:** `calibrate.js` (per-mode thresholds at a common false-alarm rate), `benchmark.js` (Monte Carlo replay with random attack times and fresh noise; no credit for alarms already on at onset).
- **UI:** `view3d.js` (three.js pilot view, chase and FPV cameras), `render.js` (2-D detection console), `sticks.js` (keyboard, touch, gamepad), `layout.js` (docks, panels, presets), `main.js` (game loop, scoring, UI wiring), `perf.js`.
- Tests: `sh tests/run.sh` / `npm test` runs the bench baseline diff, unit tests (attacks, autopilot, calibrate, detectors, frames, Kalman, KF3D, quad, sticks), the firewall check, and headless-Chrome UI/flow/smoke tests. Headless bench without a browser: `node tools/headless-bench.mjs`. Per `CHANGELOG.md`, the last recorded full run was 19/19 passing (v14).

## The detectors
| ID | Statistic | Idea |
|---|---|---|
| D2 | Packet consistency: reported velocity vs change in reported position, each axis over its own noise; χ²(3) when honest | Catches spoofs that forget to fake velocity. |
| D3 | Single-packet NIS `ε = νᵀS⁻¹ν` from a 3-D Kalman filter (σa = 20 m/s²) | Instant, but a large σa lets slow steps pass as manoeuvres. |
| D4 | NIS summed over the last 5 packets | Steadier, slower. |
| D5 | CUSUM on the NIS, `g = clip(g + ε − dof − k, 0, cap·h)`, reset after each alarm episode | Accumulates evidence of small persistent errors. |
| D6 | Ramp GLR (unknown start) on raw RF-bearing residuals | A drift makes the bearing residual grow linearly. |
| D8 | Bias EKF, state `[p, v, b]`, `T = b̂ᵀ P_bb⁻¹ b̂` | Estimates the broadcast offset directly from position + bearings. |
| D7 | `max(D3/h3, D8/h8)`, calibrated as one unit | Fusion of the fast filter test and the offset estimator. |

(D1, a plain speed limit, was retired: it only caught what D3 already catches. IDs stayed stable, hence D2–D8.)

## Current bench results (simulation)
Source: `tests/baseline/bench-30.txt`. 30 trials per attack, 45 min honest pre-roll, thresholds calibrated per mode at 1 alarm episode per 10 min (held-out false-alarm rates fell between about 0.2 and 1.6 per 10 min depending on detector and mode, each with a wide CI). Detection rate (median delay):

| Detector | Beginner: Jump A / Jump B / Drift | FPV: Jump A / Jump B / Drift |
|---|---|---|
| D2 | 100% (0.2 s) / 100% (4.9 s) / 3% | 100% (0.2 s) / 97% (3.8 s) / 7% |
| D3 | 100% (0.2 s) / 90% (5.2 s) / 10% | 100% (0.2 s) / 90% (4.2 s) / 3% |
| D4 | 100% (0.2 s) / 93% (5.7 s) / 3% | 100% (0.2 s) / 97% (4.1 s) / 3% |
| D5 | 100% (0.2 s) / 93% (5.2 s) / 10% | 100% (0.2 s) / 93% (4.1 s) / 7% |
| D6 | 100% (0.3 s) / 100% (1.7 s) / **100% (7.7 s)** | 100% (0.4 s) / 100% (3.3 s) / **100% (8.8 s)** |
| D8 | 100% (1.1 s) / 100% (2.0 s) / **100% (7.4 s)** | 100% (1.2 s) / 100% (3.9 s) / **100% (8.3 s)** |
| D7 | 100% (0.2 s) / 100% (1.7 s) / **100% (7.8 s)** | 100% (0.2 s) / 100% (2.5 s) / **100% (9.0 s)** |

Take-aways: every detector catches Jump A at once. With σa = 20, a 12 m/s Jump B step looks flyable to D3–D5, so they take 4–6 s and miss 3–10%; D7 still catches all of it in 1.7–2.5 s. The smart Drift is caught only by the bearing-based detectors (D6, D8, D7) in roughly 7–9 s; the position-only detectors (D2–D5) catch at most 10%. Small sample (30 trials), so treat the delays as approximate.

## AE353 link
- **Kalman filter.** D3–D5 are built on a constant-velocity Kalman filter, state `[p, v]` per axis. Predict `x̂⁻ = A x̂`, `P⁻ = A P Aᵀ + Q` with `Q = σa²[[dt⁴/4, dt³/2], [dt³/2, dt²]]`. Innovation `ν = y − C x̂⁻`, `S = C P⁻ Cᵀ + R`. Gain `K = P⁻ Cᵀ S⁻¹`, `x̂ = x̂⁻ + Kν`, `P = (I − KC) P⁻`. The normalised innovation squared `νᵀS⁻¹ν` is χ² when the model fits, and D3–D5 are tests on it. D8 extends the state to `[p, v, b]`.
- **Observability.** With the broadcast alone, `y = p + b`: `p` and `b` appear only as a sum, so a smooth `b` can't be separated from real motion (rank-deficient observability matrix). The bearing measures `p` without `b`, which makes `b` observable. That is why only the bearing-using detectors (D6, D8, D7) reliably catch the smart drift.
- **Flight dynamics (LQR not implemented).** CLAUDE.md names LQR as part of the AE353 theme, but no LQR controller exists in the code; the flight controllers in `quad.js` and the autopilots are simpler rate/attitude loops. The 2-D point-mass model is, per axis: `a ← a + (a_cmd − a)·dt/τ`, `v̇ = a − c·v`, `ṗ = v` (top speed about 18 m/s). False-alarm calibration depends on how aggressively the pilot flies, which is why FPV needs higher D3–D5 thresholds than Beginner.

## What is next (v2 ideas)
- Detection delay vs false-alarm curves (sweep α) per detector.
- An EKF that fuses the bearings into the state estimate rather than only checking them.
- An IMM filter (cruise + manoeuvre models) to cut false alarms during hard flying.
- Decoy-emitter scenario (b), where a separate emitter fakes a drone.
- A Python port of `detectors.js` for offline plots.
- Portfolio goals: a LinkedIn post and the GitHub Pages demo.
