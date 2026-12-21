# Detection/filter audit: status (paused 2026-12-20)

Read-only audit of js/detectors.js, kalman.js, calibrate.js, benchmark.js, broadcast.js, attacks.js, config.js,
tools/headless-bench.mjs and live scoring in main.js. No project files edited. Every number below comes from
simulation with scripted pilots (dev/audit-lib.mjs), so it depends on the pilot model.

## How to re-run (JavaScriptCore, from the project root)
`JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc`
- `$JSC -m dev/bench-jsc.mjs`: baseline benchmark (30 trials)
- `$JSC -m dev/audit-fa-quad.mjs`: false alarms per mode, 60 min each (output in dev/audit-fa-quad.txt)
- `$JSC -m dev/audit-respawn.mjs`: crash/respawn, plus the warm-up transient (dev/audit-respawn.txt)
- `$JSC -m dev/audit-latch.mjs`: how long D5/D7 stay latched (dev/audit-latch.txt)
- `$JSC -m dev/audit-quadbench.mjs`: benchmark on quad flights, default vs recalibrated thresholds (dev/audit-quadbench.txt)
- `$JSC -m dev/audit-calib.mjs`: 20 h held-out FA, exceedance vs rising edge, threshold spread (dev/audit-calib.txt)
- dev/audit-recorder.mjs: written but NOT yet run (see "Not yet checked")
- Pilots in dev/audit-lib.mjs: `beginnerKeyboardPilot` (random key combos held 0.5–4 s with sticks.js ramp rates,
  10–80 m altitude, optional wall avoidance); `acroPilot` (model of a radio FPV pilot carving between waypoints
  at up to vCap, tilt ≤ 65–70°, sticks from the inverse Betaflight rate curve).
- jsc note: extra CLI args are read as files, so pass args after `--`.

## Baseline (dev/bench-jsc.mjs, 30 trials, unchanged code)
Thresholds D1 26.74, D2 15.75, D3 12.73, D4 27.58, D5 10.53, D6 11.33, D7 1.10. Drift caught only by D6 (100%, 11.4 s)
and D7 (100%, 12.5 s); jumps caught in 0.3–0.6 s. This matches the CLAUDE.md pattern. FA/10 min ranges 0.44–1.32.

## False alarms per 10 min, honest flight, default (autopilot) thresholds, live-style scoring (60 min per row)
| Flight | D1 | D2 | D3 | D4 | D5 | D6 | D7 | notes |
|---|---|---|---|---|---|---|---|---|
| 2-D autopilot seed 99 (control) | 1.00 | 0.33 | 0.83 | 1.00 | 1.33 | 1.33 | 1.83 | mean NIS 1.65 |
| Beginner keyboard, avoids walls | 0.17 | 1.00 | 5.84 | 6.34 | 6.00 | 1.33 | 4.84 | NIS 2.42; accel p50 4.6 m/s² vs 0.2 for autopilot |
| Beginner keyboard, hits walls | 0.00 | 1.50 | 4.17 | 4.84 | 6.00 | 2.17 | 6.67 | D7 alarmed 2.2% of time |
| Acro vCap 15 m/s | 0.33 | 0.83 | 5.34 | 7.84 | 8.51 | 0.67 | 7.51 | accel max 31.7 m/s² |
| Acro vCap 25 m/s | 46.2 | 0.67 | 28.5 | 27.2 | 25.5 | 1.67 | 24.4 | D5/D7 alarmed 34%/33% of time; D1 Rising+ 48% |
| Acro vCap 35 m/s | 142 | 1.33 | 48.5 | 42.4 | **0.50** | 1.83 | **0.50** | D5/D7 alarmed **99%** of time (latched; only one rising edge counted); NIS 4.62 |

- D6 holds up in every mode (mean bearing χ² 1.97–2.05, FA 0.7–2.2), so the bearing model is sound.
- D1 "Rising" (≥ 0.6 × threshold, i.e. speed above ~16 m/s) is lit 16% of the time even on the calibration
  autopilot and 48% in acro at 25 m/s. That is the TF-13 symptom: D1 is a speed detector by design.
- Warm-up is adequate: a fresh track started mid-flight has no excess false alarms in its first 5 s (autopilot, beginner, acro).

## Bugs (symptom | how to reproduce | suspected cause | severity)
1. Respawn teleport is fed to the detectors as one track. Every respawn alarms D1–D5 and D7 (40/40), and D6 in 27/40 cases. D5/D7 then stay latched: a 76 m jump keeps them alarmed for 352 s, 150 m for 1489 s, 300 m for over 1 h. While latched, "Spoof suspected" shows, and any spoof started in that time is "caught" by D5/D7 at ~0 s. | dev/audit-respawn.mjs (a), dev/audit-latch.mjs (1) | main.js:211-215 `respawn()` does not call `resetTrack` | **high**
2. The CUSUM never resets and has no cap. When mean NIS goes above 2 + k5 = 4 (fast acro: 4.62), g5 grows without bound, so D5 and D7 are alarmed 99% of the time. Because only rising edges are counted, they still score 0.5 FA/10 min. After 0.5–1 min of fast acro it takes ~60 s of slow flight to clear. | dev/audit-fa-quad.mjs (acro 35), dev/audit-latch.mjs (2) | detectors.js:48 (also :67 for D6); nothing resets g after an alarm | **high** (live FPV), med (metric)
3. The thresholds don't transfer to 3-D quad flight. With beginner keyboard flying, D3/D4/D5/D7 give 4–7 FA/10 min (target 1). Acro at 25 m/s gives 24–46 for D1/D3/D4/D5/D7. Cause: calibration uses the gentle 2-D autopilot (accel p50 0.2 m/s²; keyboard beginner p50 4.6, acro max 45). | table above | calibrate.js via main.js:49-50 (autopilot only); config.js:22 sigA 4 | **high** (this is TF-13, now quantified)
4. "Benchmark on my flying" with the default autopilot thresholds credits false alarms as detections. On acro 25, D5 catches 100% of drifts at 2.9 s and D7 100% at 3.0 s (genuine D6: 10.5 s), with FA 27/10 min. So the "Fastest reliable on Drift" headline is wrong. After recalibrating on the same mode it is fine: D6/D7 drift 100% at ~11.4 s. | dev/audit-quadbench.mjs | main.js:336-342 benchmarks 'mine' with whatever `h` is in use; benchmark.js:44 counts a first alarm even if it was already on at onset; renderBench ignores FA | **high**
5. Calibration targets the per-packet exceedance rate, but the benchmark and live board count alarm episodes (rising edges). D4–D7 episodes last ~2 packets, so their scored FA rate is about half their calibrated rate. On 20 h held out: D4 exceedances 1.68 vs edges 0.87, D7 3.29 vs 1.74. D1–D3 episodes last 1 packet. So the detectors are not calibrated to the same scored false-alarm rate. | dev/audit-calib.mjs (1) | calibrate.js:36-38 vs benchmark.js:45, main.js:140 | med
6. Calibration is noisy and the default seed lands at the sensitive end. Only ~12 calibration packets sit above each threshold (~2 at the 1-per-hour target). Over 12 seed pairs, D5 ranges 10.53–17.09 and held-out FA/10 min ranges 0.17–1.44; D7 ranges 0.40–1.71. The default (seed 11) gives the lowest D5 threshold. On 20 h held out the default D7 runs at 1.74 edges and 3.29 exceedances per 10 min (target 1). | dev/audit-calib.mjs (2),(3) | calibrate.js:16-31 with main.js:50 (4 passes × 30 min) | med
7. Wall impacts (velocity zeroed instantly) raise D6/D7 false alarms (D6 2.17 vs 1.33, D7 alarmed 2.2% vs 0.8%). Suspected link to the receivers being 35 m from the south wall; FA vs range not yet measured. | dev/audit-fa-quad.mjs (beginner no-avoid) | quad.js `_limits` wall clamp (sim side), D6 range term detectors.js:61-62 | low-med
8. Live honest time counts only scored packets, so dropped packets and warm-up are excluded; the benchmark counts transmitted time. The live FA rate therefore reads ~5% high. | read main.js:134 vs benchmark.js:38 | main.js:134 | low (TF-2 related)
9. Live scoring counts alarms during a GPS glitch as false alarms (and glitch time as honest time); the benchmark excludes glitch time from FA. The definitions are inconsistent. | read main.js:133-142 vs benchmark.js:43-45 | main.js:133 | low
10. DetectorBank receives the full `opts`, including the attack type, driftSpeed, jumpR and smart flag. Only bearingSigDeg is used. No position leaks, but the detection side can see the attacker's settings. | read main.js:65, benchmark.js:30 | detectors.js:12 | low
11. The benchmark median is taken over caught trials only (lower median). With 1–2 hits it is shown as a number, e.g. D5 drift "3% · 3.8 s". The FA column comes from ~5 events at 30 trials (±45%) but is shown to 2 decimals. | bench output | benchmark.js:58-63 | low

## Checked and OK
- KF predict/update/innovation algebra (kalman.js:18-50). P stays isotropic, so the D6 variance term (sp0²+sp1²)/2/ρ²
  equals the cross-range variance. Angle wrap is correct (detectors.js:7, 63).
- D2 trapezoid and the dt over dropped packets (detectors.js:24-34). quant() sorts numerically. D7 is calibrated as one unit (calibrate.js:41-42).
- Truth firewall: detectors.js imports only config.js and kalman.js, and frames carry only {t, seq, pos, vel, bearings}.
- Seeds: calibration and benchmark are deterministic; live uses a Date.now seed, which is fine.
- Warm-up: 4 packets, with no excess FA after a mid-flight track start.

## Not yet checked / next steps
- Run dev/audit-recorder.mjs: does a crash and respawn in "my flying" (Recorder splices the crash site onto spawn) inflate the
  'mine' thresholds? Also check frame-time jitter at 24 fps.
- D6 FA rate vs distance to the nearest receiver (bug 7), including flying south of the receivers (y < 40).
- How often live race results are credited to an alarm that was already on at spoof start (bugs 1, 2, 4).
- Glitch metric (benchmark.js:62) on quad flights; packet rate 1 Hz and bearing-noise sweeps on quad flights.
- Candidate fixes, for the fixers to decide: reset the track on respawn; reset or cap CUSUM after an alarm, or score
  time-in-alarm; calibrate on rising edges (or decluster); more calibration minutes or passes; calibrate per flight mode
  (or on quad flights); require a detector to be clear at attack onset, or flag an FA mismatch in the benchmark UI.

## Resumed run: the remaining items (2026-12-20)
Scripts: `$JSC -m dev/audit-recorder.mjs` (dev/audit-recorder.txt), `$JSC -m dev/audit-d6range.mjs` (dev/audit-d6range.txt).

### Recorder / "Calibrate on my flying"
| Recorded flight (10 min) | D1 | D2 | D3 | D4 | D5 | D6 | D7 |
|---|---|---|---|---|---|---|---|
| default (autopilot) | 26.7 | 15.8 | 12.7 | 27.6 | 10.5 | 11.3 | 1.10 |
| acro vCap15, no crashes | 26.5 | 15.7 | 20.2 | 43.1 | 25.8 | 10.6 | 1.09 |
| acro vCap15, crash every 90 s (6 crashes, 6 splices, max 135 m) | **270** | **271** | **2471** | **3448** | **11385** | **35.9** | 1.00 |
| beginner keyboard, 60 fps | 23.8 | 15.6 | 17.9 | 35.0 | 21.0 | 11.6 | 1.12 |
| beginner keyboard, 24 fps | 23.7 | 15.6 | 18.1 | 34.8 | 21.2 | 11.5 | 1.11 |
- Frame-time jitter at 24 fps has no measurable effect.

### D6 false alarms vs range to the nearest receiver (default thresholds)
- Beginner, no wall avoidance, 120 min: 0–30 m **17.6/10 min** (5 FA in 2.8 min); 30–60 m 0.89; 60–100 m 1.18; 100–200 m 0.72; >200 m 1.14.
- Loitering along the south wall (y ≈ 20 m) between the receivers, 60 min: 0–30 m 2.63 (2 FA in 7.6 min); other bins 0.8–4.3.
- Reading: there is an excess very close to a receiver when wall impacts happen there, but the sample is small (7 FA).
  Smooth flight near a receiver is only mildly raised. Bug 7 stays low-med.

### Race credit for alarms already on at spoof start (400 live-style drift spoofs per flight, default thresholds)
Cells: caught within 30 s / already alarming on the packet before onset / caught in < 1 s. A genuine drift catch takes ~10 s (D6).
| Flight | D1 | D3 | D4 | D5 | D6 | D7 |
|---|---|---|---|---|---|---|
| 2-D autopilot | 49/0/2 | 27/0/3 | 28/1/3 | 30/1/4 | 400/1/3 | 400/1/4 |
| beginner keyboard | 1/0/0 | 108/0/3 | 116/2/8 | 112/6/11 | 396/1/4 | 397/4/10 |
| acro vCap 25 | 233/13/40 | 331/11/31 | 360/39/55 | 377/**118**/130 | 400/1/4 | 400/**112**/125 |
| acro vCap 35 | 386/95/132 | 396/36/52 | 400/104/115 | 400/**330**/333 | 400/1/4 | 400/**326**/330 |
(D2 14/≤1/0 in all.)

## New bugs
12. A crash in "my flying" wrecks the 'mine' calibration. The Recorder splices the crash site onto spawn (6 jumps, up to 135 m, in 10 min of acro), and replaying ×12 passes inflates the thresholds 10–1000×: D1 270, D3 2471, D5 11385, D6 35.9. After "Calibrate on my flying", D1–D5 become blind to jumps and D6 is ~3× less sensitive. D7's threshold reads 1.00, but it is relative to the inflated h5/h6, so D7 is blinded too. Why it is exactly 1.00 was not investigated. | dev/audit-recorder.mjs | main.js:273 (`rec.push` gated on speed only, no segment break at respawn) + traj.js Recorder (no gaps) + calibrate.js:16-31 | **high**
13. Live and benchmark race results credit alarms that were already on at spoof start. Acro 25: D5/D7 were alarming at onset in 118/112 of 400 drift spoofs (all reported as "caught" in < 1 s). Acro 35: 330/326 of 400, plus D1 95, D4 104. On the autopilot and beginner flights it is ≤ 6/400. In the acro rows this, not detection, is what makes D5/D7 look fast against drift. | dev/audit-d6range.mjs (B) | main.js:137 and benchmark.js:44 (first alarm accepted even if `prevAl`/`prev` was already true; no "clear at onset" condition) | **high** (FPV mode), low (autopilot)
14. (Small sample, low-med) D6 false alarms rise within 30 m of a receiver when the drone hits a wall there (17.6/10 min over 2.8 min, 5 events). | dev/audit-d6range.mjs (A) | wall clamp in quad.js `_limits` + range term detectors.js:61-62 | low-med (folds into bug 7)

## Still open
- Glitch metric on quad flights; 1 Hz packet rate and bearing-noise sweeps on quad flights; a larger near-receiver sample for bug 14.
