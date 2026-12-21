# Physics / flight audit (read-only) — status

Scope: js/quad.js, js/flight.js, js/traj.js, attacks.js heading use, and how main.js drives them (fixed step,
packets, respawn, crash, recorder). No source files edited. Repro tests are jsc scripts in dev/ (gitignored):
`/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc -m dev/<file>.mjs`.
`dev/phys-harness.mjs` is a headless copy of main.js's loop (fixed step, packet timing, onPacket scoring,
recorder, crash respawn) built on the real modules, with thresholds from the default autopilot calibration
(D1 26.7, D2 15.8, D3 12.7, D4 27.6, D5 10.5, D6 11.3, D7 1.1).

Status: **audit complete.** No new bugs in the integrator, frames, signs or controller math.

## Bugs (symptom | repro | suspected cause | severity)

- **P-1** Respawning (Enter, or the automatic respawn 2 s after a crash) makes all 7 detectors alarm. D5/D7 then stay in alarm for about 50 min, so any spoof started in that time counts as "caught" straight away. During a spoof the respawn jump is credited as a detection | `dev/phys-respawn-fa.mjs`: fly ~270 m from spawn, hover, respawn → 7 false alarms at the next packet (control without respawn: 0). During a drift spoof D1–D7 all "catch" it 2 s after start. `dev/phys-respawn-latch.mjs`: D5 is still 9465 (threshold 10.5) after 10 min | main.js:214-218 `respawn()` teleports the quad but never calls `resetTrack()`. The CUSUM `g5` jumps to ~10⁴ and falls only ~2 per packet (detectors.js:48) | **high**
- **P-2** "Calibrate on my flying" and "Benchmark on my flying" both treat a respawn/crash teleport as honest flight. Thresholds inflate 5–70× | `dev/phys-recorder-teleport.mjs`: same 2-min flight with and without one Enter-respawn (70 m jump in 0.05 s). Thresholds go from D1 25→139, D3 15→818, D4 30→1041, D5 15→1103 | main.js:288 keeps recording across the teleport (it only skips frames where `crashed` is set). traj.js:28-35 has no segment break, and sampleTraj interpolates across the jump | **high**
- **P-3** Pressing M mid-air in beginner mode sets throttle to zero, and the quad falls. A keyboard pilot who reacts in 0.6 s crashes from ≤ 6 m and loses ~9 m from 10 m | `dev/phys-mode-switch.mjs` (real Sticks with a stub window plus real Quad) | sticks.js:77 `setMode('acro')` sets ly = −1, called on every mode change by main.js:203. Throttle travel is 0.8 /s (sticks.js:16), so reaching hover from −1 takes ≥ 0.56 s | **med**
- **P-4** Walls, ground skids and crashes stop the quad instantly, so honest flight gives false alarms. A 35 m/s wall impact gives ~5.5 alarms (D1–D5, D7). At beginner speed (12 m/s) the rate is 0.95/run vs 0.40/run when braking. The ground is also not counted as a crash: hitting it at 40 m/s horizontal, −5.5 m/s vertical and 60° tilt is "landed", with a 24 g skid | `dev/phys-wall-fa.mjs`, `dev/phys-ground-speed.mjs` | quad.js:274-278 zero the velocity at walls. quad.js:269-270 apply friction e^(−6t). quad.js:263 decides a crash only from v_z and tilt, never from horizontal speed | **med**
- **P-5** Live 3-D flight runs well above the calibrated false-alarm rate (numbers for TF-13). In default beginner flight (≤ 12 m/s) the rate per 10 min is D3 2.0, D5 2.0, D6 1.7, D7 2.7 (target 1.0). With an FPV-speed proxy (vMax 30, tilt 60°, ≤ 25 m/s) it is D1 126 and D3 120 per 10 min | `dev/phys-honest-fa-rate.mjs`, `dev/phys-honest-fa-rate-fast.mjs` (30 min scripted waypoint pilot) | Thresholds are calibrated on the 2-D point-mass autopilot (top speed 17.8 m/s, flight.js / traj.js:6-15), but the quad reaches ~40 m/s in acro. KF σa = 4 m/s² (config.js:22) | **high** (already TF-13; numbers are new)
- **P-6** Switching acro → beginner while exactly inverted never recovers: the quad falls with throttle 0 and crashes. At 179° it recovers in 1.1 s, so the failure needs an exact 180° | `dev/phys-inverted.mjs` (a) | quad.js:219-226: the attitude error b3 × d is sin(error), which is 0 at 180°. The throttle projection (quad.js:215) is negative and gets clamped to 0 | low
- **P-7** A slow inverted touchdown (|v| < 3 m/s) is not a crash. The ground "legs" then flip the quad upright by themselves. If it is exactly 180° it stays upside down, not crashed, so the automatic respawn never fires | `dev/phys-inverted.mjs` (b) | quad.js:263 (inverted crash needs speed > crashSpeed). quad.js:141-144 levelling on the ground, same singularity as P-6 | low
- **P-8** Jump B marches due east when started from a hover, whichever way the nose points. After a vertical take-off v = (0, 0) exactly, so atan2(0, 0) = 0 | `dev/phys-jumpb-heading.mjs` | attacks.js:23 has no speed guard (update() has one at :38). A fallback to nose heading would only work live, because sampleTraj gives no yaw | low
- **P-9** After a respawn, keys that are still held are ignored until they are pressed again. Only the last-pressed key auto-repeats, and Enter stops all other repeats | `dev/phys-respawn-keys.mjs` | main.js:216 → sticks.js:83 `keys.clear()` | low (overlaps the input audit)
- **P-10** The recorder labels samples as exactly 0.05 s apart but takes the state from whichever frame crosses that grid. Implied-speed error is 0 at 60 fps, 1.3 m/s RMS at 144 fps and 4 m/s at 30 fps (12 m/s flight). Calibration is affected by < 2% | `dev/phys-recorder-jitter.mjs`, `dev/phys-recorder-fps.mjs` | traj.js:28-35 is fed frame dt and the end-of-frame state (main.js:288) | low (no practical impact)
- **P-11** Dead code: the `Input` class in flight.js (flight.js:39-79) is unused since sticks.js replaced it, and `Drone.yaw` is unused | grep | flight.js | low

## Areas checked, no bug found
- Frames and signs: R columns (nose/left/up), FLU body rates, roll/pitch/yaw stick signs, HUD pitch/roll/heading formulas.
- Rodrigues increment, Gram–Schmidt and orthonormality: max |RᵀR−I| 1e-15 after 60 s of random sticks.
- Integration: semi-implicit Euler for translation, backward-Euler first-order lags for rate and motor, stable at physDt 1/120.
- Beginner cascade: heading frame, velocity/tilt limit, thrust projection, world-yaw mapping, altitude-hold latch, soft landing.
- Acro "Actual" rate curve: s(±1) = ±1, monotonic.
- Main loop: dt clamped at 0.05, so no spiral after a tab switch. A negative first dt is harmless. Packets fire at 2 Hz ±1/120 s jitter at 30/60/144 fps. Frames carry the actual t, so detector dt is correct (`dev/phys-loop-timing.mjs`).
- The recorder's 3-D arrays are safe downstream: sampleTraj, calibrate, benchmark and attacks only read [0],[1]. The bench ran fine on a 3-D recording.
- attacks.js in 3-D: drift/jumpA ignore truth. jumpB `a.s` starts with 3 elements and becomes 2-D after the first update (harmless).
- broadcast.js uses only horizontal truth. Ceiling clamp and beginner zHold cap are consistent.
- Calibration/benchmark on autopilot flights are untouched by quad.js: only the "my flying" path uses the recorder.

## Not checked
- The headless-Chrome page (port 8130) was not run. P-1 and P-3 were confirmed through the jsc harness, which mirrors main.js, not in the live page.
- view3d.js rendering of R and the camera (rendering audit). Touch pads and gamepad during a mode switch (input audit).
- No real acro pilot: P-5's FPV numbers come from a beginner-cascade proxy with raised limits.

## Next steps (for fixers, coordinator decides)
1. P-1: `respawn()` should call `resetTrack(false)` (and end or restart a running spoof, logging it as a new contact). Test: dev/phys-respawn-fa.mjs should show 0 false alarms after respawn.
2. P-2: the recorder needs segment breaks on respawn, crash, pauses and teleports. Calibrate/bench per segment, or skip windows that cross a break.
3. P-3: when switching mid-air beginner → acro, set ly to the hover throttle (2/tw − 1), or keep the current throttle, instead of −1.
4. P-4: count fast wall or ground impacts as crashes, using horizontal or total speed at contact, or at least reset the track on them.
5. P-5: belongs to step 3 (detection redesign). Calibrate on 3-D flights or scale σa with the mode.
6. P-6/P-7: if the tilt error is above ~170°, pick a fixed roll axis. Treat an inverted touchdown as a crash.
