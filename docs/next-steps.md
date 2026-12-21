# Spoof-detector-sim: loop state (single source of truth)

A new session resumes from this file: read it top to bottom, then continue the loop in "Resume here".

## Resume here
- **Current version:** v5 (`a87ed48`, 3-D FPV flight). Next commit is **v6**.
- **Loop:** find → fix → test → log → commit+push (see "Workflow"). Push to main is pre-approved, but only when all
  tests pass (main deploys the live site).
- **Priority order:** (1) open bugs; (2) lag/frame rate (step 2); (3) detection redesign (step 3); (4) ideas backlog (step 5).
- **In progress:** wave 1 started 2026-12-20: test infrastructure (`npm test`), perf overlay + profiling,
  5 read-only auditors (physics, detection, rendering/perf, UI/layout, input), detection design review.
  **BLOCKED (user action):** .github/workflows/pages.yml (hosting for each version) is written but NOT pushed: the PAT lacks the `workflow` scope. The user must either add the scope to the token or paste the file in the GitHub web UI, then set Pages source = GitHub Actions. Until then keep .github/, plus the README 'Older versions' and CHANGELOG §11 edits, uncommitted; never `git add -A`.
  **STATE (latest):** pushed through v13 9aefacb (tags v1–v13). `npm test` = 14 tests. Running: WP-F (main.js: TF-23/35 wiring/32/26 live/30/31), UI fixer (css, index.html, layout.js: TF-48/51/52/54/55/56–63), WP-C+E (detectors/config/calibrate/benchmark; bench baseline changes on purpose). Next after them: input fixer (sticks.js + main.js: TF-44/45/46/47/49/50/53), main.js board wiring for the new detector set, D8 'see through the spoof' view, ideas wave.
  **RESUMED 2026-12-20 22:30:** all 6 agents resumed from their saved transcripts (they may spawn sub-agents).
  The detection audit has been folded in as TF-23..TF-34. Still waiting on: tests (run.sh, smoke, e2e, baseline),
  perf, physics audit, UI audit, detection design.
  **PAUSED 2026-12-20 (earlier):** every wave-1 agent was told to stop and write its status to `docs/loop-status/*.md`
  (tests, perf, audit-physics, audit-detection, audit-ui-input, detection-design). On resume: read those first,
  fold the bugs into Open bugs (TF-23+) and the decisions below, then continue.
  **If the session ended mid-wave:** auditor reports were lost. Uncommitted partial work is on disk: `tests/`,
  `js/perf.js`, `tools/headless-bench.mjs` edits. Check `git status`, finish/verify those (run `sh tests/run.sh`),
  then re-run only the auditors whose findings aren't logged below.
- **Next actions:** fold the wave-1 reports into the sections below, then fix open bugs one by one (one fixer per
  bug, separate files), each with a test that fails before and passes after.

## Workflow (how the loop runs)
- **Commit policy (user, 2026-12-20):** commits are benchmarks/checkpoints, not perfection. Commit whenever a verified chunk lands, as long as nothing that passed before now fails and any bench change is explained. Open bugs are allowed. Never commit files another agent is editing.
- Auditor agents (read-only) report bugs; only the coordinator writes to this file (avoids edit conflicts).
- Fixer agents: one bug each, own only the files it needs, add a failing-then-passing test under `tests/`.
- Tester: run the full suite after each fix; new failures become new bugs here.
- Before every commit: all tests pass; update this file (Open bugs / Fixed / Resume here) and add one line to
  CHANGELOG.md. Commit message: `vN: <summary> (TF-xx)`. Then push to main.
- Hard rules: truth firewall (detectors get frames only); same false-alarm rate before comparing speed; no
  proprietary material; all numbers are simulation results. No AI/tool watermarks or co-author lines anywhere;
  isaacv15 is the only contributor.
- Environment notes: Node is NOT installed on the dev Mac. Tests must also run with macOS JavaScriptCore
  (`/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc -m file.mjs`) and headless
  Chrome (`--use-angle=swiftshader --enable-unsafe-swiftshader`). Headless Chrome runs requestAnimationFrame only a
  few times under `--virtual-time-budget`, so page tests drive frames with a timer (TF-22). Software rendering is
  slow (~4 min per 3-D page test) and not representative of GPU speed.
- `dev/` is gitignored scratch space for test pages and screenshots.

## Tests that must pass before a commit
**Run:** `npm test` or `sh tests/run.sh` (about 2 min; `--no-browser` about 17 s for the JS only; `--update-baseline` when detection changes on purpose, with the reason in the commit).
- `npm test` (or `sh tests/run.sh` without Node): to be built in wave 1. Must include the detection benchmark at
  30 trials compared against a stored baseline, the stick unit checks, the keyboard → physics end-to-end checks,
  and a zero-console-error page load at 1440×900 and 2560×1400.
- Detection results may only change on purpose, with the reason recorded under "Detection design decisions".

## Open bugs
| ID | Symptom | How to reproduce | Suspected cause |
|---|---|---|---|
| TF-2 | False-alarm rate in the benchmark uses transmitted time, not received time. | Read `benchmark.js` `honestMin`. | Counted before the dropped-packet check. Decide: document or change. |
| TF-3 | D7 needs D5/D6 thresholds inside DetectorBank before calibration exists. | `calibrate.js` passes `Infinity` placeholders. | Fusion computed inside the bank instead of after thresholds. |
| TF-4 | No automated tests; truth firewall not enforced. | No `tests/` folder. | Being addressed in wave 1. |
| TF-5 | "Alarmed on GPS glitch" definition (alarm within 8 s) not shown in UI. | Benchmark table column header. | Missing label. |
| TF-10 | Windows launcher `start.bat` never tested. | Double-click on Windows. | No Windows machine available. |
| TF-12 | Race preset ~860 px tall: D7 row needs scrolling. | `?layout=race` at 1440×860. | Panel height. |
| TF-13 | D1 (and other thresholds) false-alarm in FPV mode: "Rising" with no spoof at ~50 km/h. | FPV mode, fly fast, no spoof. | Thresholds calibrated on slow 2-D autopilot flights; detectors horizontal only. See step 3. |
| TF-14 | Pilot preset, window ~813 px tall: race panel scrolls ~20 px. | 1440×813, `?layout=pilot`. | Console already at its 2:1 limit. |
| TF-15 | Console auto-size ignores race-panel text changes. | Resize text, not window. | Recomputed on resize only. |
| TF-16 | Study/Analysis presets: console ~2.2–2.6:1 with large side bars. | `?layout=study`. | Pre-existing layout choice. |
| TF-17 | Narrow screens: panels grow to content (up to 80% height). | Width < 900 px. | Layout fallback design. |
| TF-20 | Drone flies through pillars and gates. | Fly into a gate post. | No obstacle collision (`OBSTACLES` exported by view3d.js). |
| TF-23 | **High.** Respawn teleport is fed to the detectors as one track: D1–D5/D7 alarm 40/40; D5/D7 stay latched 352 s (76 m) to over 1 h (300 m); any spoof in that window counts as "caught" at 0 s. | dev/audit-respawn.mjs, dev/audit-latch.mjs | main.js:211-215 `respawn()` doesn't call `resetTrack`. |
| TF-24 | **High.** CUSUM never resets and has no cap; fast acro (mean NIS 4.6 > 2+k) leaves D5/D7 alarmed 99% of the time; takes ~60 s to clear. | dev/audit-fa-quad.mjs (acro 35) | detectors.js:48 (D5), :67 (D6). |
| TF-25 | **High.** Thresholds don't transfer to 3-D flight: beginner keyboard D3/D4/D5/D7 give 4–7 FA/10 min, acro 25 m/s gives 24–46 (target 1). This is TF-13, now measured. | audit table in docs/loop-status/audit-detection.md | calibrate.js runs only on the gentle 2-D autopilot (main.js:49-50); config.js:22 sigA 4. |
| TF-26 | **High.** "Benchmark on my flying" with autopilot thresholds counts false alarms as detections (acro 25: D5 drift "100% at 2.9 s" vs real D6 10.5 s); the headline is wrong. | dev/audit-quadbench.mjs | main.js:336-342 uses the current `h`; benchmark.js:44 counts an alarm already on at onset; renderBench ignores FA. Audit #13: in acro, D5/D7 are already alarming at onset in 118–330 of 400 drift trials (main.js:137, benchmark.js:44). Fix: require the detector to be clear at onset. Audit #13: in acro, D5/D7 are already alarming at onset in 118–330 of 400 drift trials (main.js:137, benchmark.js:44). Fix: require the detector to be clear at onset. |
| TF-27 | Calibration targets the per-packet exceedance rate, but scoring counts rising edges; D4–D7 episodes last ~2 packets, so their scored FA rate is ~half → not the same FA rate across detectors. | dev/audit-calib.mjs (1) | calibrate.js:36-38 vs benchmark.js:45, main.js:140. |
| TF-28 | Calibration is noisy (~12 packets above each threshold); over seeds D5 ranges 10.5–17.1; the default seed 11 is the most sensitive; D7 on 20 h held out = 1.74 FA/10 min. | dev/audit-calib.mjs (2),(3) | calibrate.js:16-31, main.js:50 (4×30 min). |
| TF-29 | Wall impacts raise D6/D7 FA (D6 2.17 vs 1.33). | dev/audit-fa-quad.mjs (beginner, no wall avoidance) | quad.js wall clamp; D6 range term detectors.js:61-62. Low-med. Audit #14: D6 17.6 FA/10 min on wall hits within 30 m of a receiver (small sample). |
| TF-30 | Live honest time excludes dropped/warm-up packets; the benchmark counts transmitted time → live FA rate reads ~5% high. | read main.js:134 vs benchmark.js:38 | main.js:134. Low. |
| TF-31 | Live scoring counts alarms during a GPS glitch as false alarms; the benchmark excludes them. | read main.js:133-142 vs benchmark.js:43-45 | main.js:133. Low. |
| TF-32 | DetectorBank receives the full opts (attack type, drift speed, smart flag); only bearingSigDeg is used. Firewall smell. | main.js:65, benchmark.js:30 | detectors.js:12. Low. |
| TF-33 | Benchmark median taken over caught trials only; "3% · 3.8 s" shown as reliable; FA column ±45% shown to 2 decimals. | bench output | benchmark.js:58-63. Low. |
| TF-36 | Pressing M mid-air (beginner→acro) sets throttle to 0 → crash from ≤6 m. | dev/phys-mode-switch.mjs | sticks.js:77 sets ly=−1. Med. |
| TF-42 | Recorder sample-timing jitter (<2% effect on calibration). | dev/phys-recorder-jitter.mjs | main.js recorder. Low. |
| TF-43 | Unused `Input` class in flight.js. | read | flight.js. Low (cleanup). |
| TF-44 (UI-1) | Med. Space on a focused checkbox toggles the spoof, not the checkbox. | Tab to "Smart attacker", press Space | sticks.js:47,71; main.js:231. |
| TF-45 (UI-2) | Med. One keyboard step on a slider/select blurs it; the next arrow flies the drone. | Focus a slider, press an arrow twice | main.js:392 delegated blur. |
| TF-46 (UI-3) | Med. Ctrl/Cmd shortcuts are taken over (Cmd+R/C/A/S/F); on a Mac, Cmd+A can leave yaw stuck (no keyup). | Cmd+R | modifiers unchecked: sticks.js:64-71, main.js:230-239. |
| TF-47 (UI-4) | Low. Holding Space scrolls the page on the narrow layout. | width < 900, hold Space | no preventDefault. |
| TF-48 (UI-5) | Med. Narrow touch: a swipe starting on a canvas can't scroll the page. | touch, width < 900 | style.css:59 touch-action. |
| TF-49 (UI-6) | Low. Clicking a stick pad leaves focus on a select. | click a select, then a pad | sticks.js pointer handler. |
| TF-50 (UI-7) | Low. Acro left pad jumps the throttle to where the finger lands. | acro, touch the left pad | sticks.js pad absolute mapping. |
| TF-51 (UI-8) | Med. The 4 range sliders have no accessible name (label binds to `<output>`). | accessibility tree | index.html:93-96. |
| TF-52 (UI-9) | Low. No live region for spoof status. | screen reader | index.html. |
| TF-53 (UI-10) | Low. Gamepad mapping isn't saved. | reload | main.js / sticks.js. |
| TF-54 (UI-11) | Med. The pilot view header overflows and clips its buttons and chip below ~560 px. | 1280×720, non-Pilot presets | css/style.css .ph. |
| TF-55 (UI-12) | Med. Default Pilot preset at 1280×720 hides D6/D7 behind an 89 px scroll (extends TF-12/TF-14). | 1280×720 | layout.js pilot preset / style.css. |
| TF-56..63 (UI-13..20) | Low: dock splits ignore content; Analysis race table clipped; docked console title cut off; HUD overlaps on short views; key hint hidden ≤1280; first legend item has no swatch; attack text clamped to 2 lines; low contrast in the HUD/pads. | see docs/loop-status/audit-ui-input.md | various CSS. |
| TF-34 | Stale dev test: dev/sticks-test.html expects thrRate 1.2 (now 0.8). Fixed in the tests/ port. | dev/sticks-test.html#selftest | Test not updated after TF-19. Low. |

## Fixed
| ID | What fixed it | Test that proves it |
|---|---|---|
| Tests | tests/run.sh: 14 tests (bench diff, 8 unit files, firewall allow-list, sticks, fpv-e2e, smoke 1440/2560). Note: dev/ self-tests are stale after TF-19; a short W tap in acro barely lifts off (feel issue, see TF-19). | `npm test` 14/14 |
| WP-B | js/kalman.js: KF3D (per-axis CV, χ²(3)) and BiasEKF (D8: [p,v,b_xy], azimuth bearings on the true-position state, Joseph form, T=b̂ᵀP_bb⁻¹b̂). Honest T ≈ 1; a 30 m step and drift are caught (drift at T>13.8 10 s after onset); a 10 m step is weak (T 9–18). Caveat: overconfident within ~150 m of a receiver (NEES 3.3) → consider inflating the bearing noise. | tests/unit-kf3d.mjs (26, includes mutation checks) |
| TF-21 | Perf (shipped in v10): js/perf.js overlay (F); view3d quality Low/Med/High (default Med: DPR cap plus pixel budget; Low has no AA, 12× faster in software rendering); ResizeObserver sizing (no forced layout); console redraws only on a packet; DOM writes only on change; grid cached. Before/after table: docs/loop-status/perf.md. Open: real-GPU numbers, batching static meshes, 'Standar' gamepad label clipped at 1440. | dev/perf/run.sh (manual); tests/smoke.html |
| TF-35 | js/traj.js Recorder stores segments: cut() plus an automatic cut on a >5 m jump; traj() = longest segment, trajs(minSec) = all segments. Real-quad repro: D3/D5 14.6/13.8 with a respawn (was 818/1103). TODO WP-F: rec.cut() in respawn, pool collectHonest over rec.trajs(30), gate the bench on rec.longestSeconds, record whenever airborne. | tests/unit-frames.mjs S1–S6 |
| WP-A | js/broadcast.js frames are 3-D (z noise drawn after the bearings; 2-D truth → identical RNG sequence). TODO WP-C: add gps.sigPz to config.js. | tests/unit-frames.mjs F1–F5 |
| WP-D | js/autopilot3d.js: genQuadTraj(seed,min,mode), genHonestSet, sampleTraj3, trajStats. TODO: add it to TRUTH_SIDE in tests/firewall.mjs and to tests/run.sh. | tests/unit-autopilot3d.mjs (38) |
| TF-37 | js/quad.js: ground contact crashes at >8 m/s horizontal or >90° tilt; skid at constant 0.5 g; walls crash at >6 m/s into the wall, slower contact bounces back (0.3); beginner soft fence stops 2 m short. Remaining: a crash frozen at the wall still feeds the detectors → fix with resetTrack on crash/respawn in main.js (TF-23). | tests/unit-quad-crash.mjs C1–C4, C7 |
| TF-38 | js/quad.js:243-247: full-size correction past 90° error; roll about the nose axis at exactly 180°. | tests/unit-quad-crash.mjs C5 |
| TF-39 | js/quad.js:288: touching the ground upside down (>90° tilt) is a crash at any speed. | tests/unit-quad-crash.mjs C6 |
| TF-40 | js/attacks.js:23-31: the starting heading is the velocity direction if moving, else truth.yaw, else a seeded random heading. Bench byte-identical. | tests/unit-attacks.mjs A1/A2/A5 |
| TF-41 | js/sticks.js reset() no longer clears held keys. | tests/unit-sticks-mode.mjs M5/M7 |
| TF-36 (partial→done with main.js) | js/sticks.js setMode(mode,{airborne}) uses the hover stick value when airborne; main.js:211 passes `airborne: !S.drone.onGround` (main.js lands with the perf commit). | tests/unit-sticks-mode.mjs M1/M2 |
| TF-1 | Explainer text no longer claims broadcast.js is the only truth reader (index.html "How it works"). | Manual review. |
| TF-6 | render.js letterboxes the world into any canvas size. | Screenshots at several panel shapes. |
| TF-7 | Control strip reorganised; calibration text shortened (index.html, main.js). | Screenshot at 1440×860. |
| TF-8 | main.js: delegated blur on change/click so WASD/Space keep working. | Manual. |
| TF-9 | layout.js `arrangeViews` stacks views when that draws the map larger. | Screenshot, Analysis preset. |
| TF-11 | Commit history rewritten without co-author lines; tool meta tag removed. | GitHub contributors API lists only isaacv15. |
| TF-18 | quad.js: altitude hold latched at z + 0.5·vz/kvz. | dev/fpv-e2e.html selftest (to move into tests/). |
| TF-19 | sticks.js: `keyAcroScale` 0.7, `thrRate` 0.8 /s. | dev/fpv-e2e.html selftest. |
| TF-22 | Test pages override requestAnimationFrame with a timer. | Page tests now advance frames. |
| — | Docked console header overlapped Reveal truth (css/style.css `.ph b` nowrap). | Screenshot 1440×900 (v5). |

## Detection design decisions
Full rationale, evidence tables, D8/GLR specs: docs/loop-status/detection-design.md (experiments in dev/dr/, re-run `jsc -m dev/dr/e4.mjs`).
Thresholds are set once for both modes, because the receiver can't know the pilot's mode.
- **D1 drop:** a speed bound can't be mode-blind; it only catches Jump A, which D3 already does. Closes TF-13.
- **D2 change:** 3-D, each axis divided by its own noise.
- **D3 keep**, on a loose 3-D CV KF (σa = 20). The IMM was tested and is worse (NIS spikes when it switches models), so it is deferred.
- **D4 keep** (low priority).
- **D5 change:** cap the CUSUM and reset it after an alarm (TF-24). Blind to drift by observability.
- **D6 change:** compare the bearing with the raw reported position (mode-independent) and use a ramp GLR; smart drift is caught in 8.3–9.4 s instead of 11–13 s.
- **D7 change:** max(D3/h3, D8/h8), computed outside the bank (TF-3), calibrated as one unit.
- **D8 add:** EKF state [p, v, b_xy] with bearings; T = b̂ᵀP_bb⁻¹b̂; drift caught in 8.3–9.1 s; shows the size of the lie in metres.
- Frames carry altitude; spoofs stay horizontal. A slow altitude-only spoof can't be caught without an elevation measurement (state this in the write-up).
- **Intended bench changes:** D1 gone; D3–D5 catch Jump B less often (65–98% at 4–8 s), which is honest for a 40 m/s airframe; D6 drift ~9 s; D7 ~9 s; D8 ~8–9 s.
- **Work packages:** A frames + recorder (broadcast.js, traj.js) · B KF3D + BiasEKF (kalman.js) · D 3-D autopilot port → then C detectors (detectors.js, config.js) → E calibration/scoring (calibrate.js, benchmark.js; both modes, episodes, ≥2×60 min, clear at onset, glitch excluded) → F main.js (respawn resetTrack TF-23, recorder breaks TF-35, slim opts TF-32).

## Ideas backlog
Ranked by impact vs effort once the ideas agent runs. Starting list: D8 EKF "see through the spoof" view;
delay vs false-alarm curves per detector; replay/share a flight; guided tutorial mode; mobile touch polish;
results page for the LinkedIn post.

## Study guide
# Next steps: checking and extending the sim

These are the possible next pieces of work on the sim's logic, in a sensible order. Each section says
**why** it matters, **what to do**, and **what a good result looks like**. Nothing here has been done yet.

Order: **1 → 2** first (make sure the current results are right and understood), then **3** (realism)
and **4** (new detectors) in either order. Section 5 lists small code issues found while reading the code.

---

## 1. Check the numbers

**Why.** The headline claim (a smart drift spoof is only caught by the RF bearing check) rests on the
benchmark. If calibration or scoring is off, every later change is built on a wrong result.

**What to do**
1. Run the headless benchmark: `node tools/headless-bench.mjs 200`. If Node isn't installed, it can run
   with macOS's built-in JavaScript engine (JavaScriptCore).
2. Compare with the expected pattern from `CLAUDE.md`:
   - Jump A and Jump B: caught by most detectors within ~0.5 s.
   - Drift (smart attacker): caught only by D6 and D7, ~10–12 s median, close to 100%. D1–D5 catch ≤ ~20%.
   - "False alarms per 10 min" column: close to 1.0 for every detector.
3. **Held-out check.** Calibration uses autopilot flight seed 7; the benchmark uses seed 99. If the
   measured false-alarm rate on seed 99 is far from 1 per 10 min, the thresholds are overfit to one flight.
4. **Repeat with different seeds** (calibration and benchmark) to see how much the numbers move.
   With 60 trials, a 50% detection rate has an uncertainty of about ±13% (95%); with 200 trials, about ±7%.
   Report detection rates with that uncertainty, not as exact figures.
5. **Sweep a few settings** and confirm the results move the expected way:
   - Smart attacker off: D2 should start catching drift.
   - Packet rate 1 Hz: slower detection everywhere.
   - Larger bearing noise: D6/D7 slower.
   - Slower drift: D6 eventually misses within 30 s.

**Good result.** The pattern matches, false alarms are near the target on the held-out flight, and the
numbers are stable across seeds within the stated uncertainty.

---

## 2. Walk through one packet

**Why.** To explain the project (LinkedIn post, interviews), you need to be able to follow one packet
from the drone to an alarm and justify every step.

**What to do.** Trace a single packet with actual numbers, writing each step as *Given → step and why → result*:
1. True drone state `p, v` (flight.js).
2. Spoof offset `b_k` and, for the smart attacker, `ḃ` (attacks.js).
3. Frame: `pos = p + b + noise`, `vel = v + ḃ + noise`, bearings computed from the **true** `p` (broadcast.js).
4. Kalman predict: `x̂⁻ = A x̂`, `P⁻ = A P Aᵀ + Q` (kalman.js).
5. Innovation: `ν = y − C x̂⁻`, `S = C P⁻ Cᵀ + R`, `ε = νᵀ S⁻¹ ν`.
6. Each detector's statistic D1–D7 (detectors.js).
7. Compare with its calibrated threshold → alarm or not (calibrate.js).
8. Do it twice: once for a Jump packet (ε spikes) and once for a Drift packet (ε stays small, the bearing
   residual grows). Showing the two side by side is the core result.

**Good result.** A one-page worked example that could go straight into the write-up.

---

## 3. Make it more realistic

**Why.** The physics and sensor models are deliberately simple. Each simplification changes the numbers,
so each should be either justified or improved.

| Area | Current model | Ideas to look at |
|---|---|---|
| Flight | 2-D point mass, first-order attitude lag, linear drag, top speed ≈ 18 m/s | Altitude (3-D), wind gusts, different airframes |
| GPS noise | White Gaussian, σ = 1.5 m | Correlated (slow-wander) error, which is more realistic and harder for D3–D5 |
| Packet rate | 2 Hz default | Remote ID is ~1 Hz; make 1 Hz the default and show the cost |
| Packet loss | 5%, independent | Bursty loss, range-dependent loss |
| Receivers | Two sites, both on the south edge | Bearing geometry is poor when the drone is near the line between them (bearing lines nearly parallel); try three sites or a triangle |
| Bearing noise | White Gaussian, 1.5° | Range- or SNR-dependent noise, occasional multipath outliers |
| Glitch | 20 m ramp over 5 s | Several glitch shapes, to test false alarms more fairly |

**Good result.** Every number in the write-up can be traced to an assumption, with a sentence explaining it.

---

## 4. Build v2 detectors (from CLAUDE.md)

1. **Delay vs false-alarm curves.** Sweep the false-alarm target and plot detection delay for each detector.
   This gives the full trade-off instead of one operating point, and it's the fairest comparison.
2. **EKF that fuses bearings into the state.** Use state `[p, v, b]`, so the filter *estimates* the spoof
   offset instead of only testing for it. This is where the observability argument shows up in code:
   with broadcast only, `b` is unobservable; with the bearings added, it becomes observable.
3. **IMM filter (cruise + maneuver models).** Reduces false alarms during hard turns without making the
   filter so loose that it misses drift.
4. **Decoy-emitter scenario (b).** A separate transmitter fakes the packet, so the bearing points at the decoy,
   not the drone. That changes which detectors can work.
5. **Python port** of the detectors for offline analysis and publication-quality plots.

---

## 5. Small issues found while reading the code

- **Automated tests.** None yet. Worth adding:
  - The Kalman filter on a straight-line flight against a hand-worked answer.
  - The mean of ε on honest data ≈ 2 (checks the χ² claim).
  - A check that `detectors.js` and `kalman.js` never import `flight.js`, `attacks.js`, `traj.js` or
    `broadcast.js`, so the truth firewall is enforced, not just promised.
- **False-alarm time base.** `honestMin` in benchmark.js counts time before the dropped-packet check, so
  the false-alarm rate uses transmitted time, not received time. That's fine, but it should be stated.
- **D7 depends on the D5/D6 thresholds inside the detector bank.** Calibration works around this with
  `Infinity` placeholders. It works, but it's the one place where a detector depends on calibration output.
- **The observability argument isn't in the code.** The filter state is `[p, v]` only; the EKF in 4.2 is
  where it would appear.
- **Glitch score definition.** "Alarmed on GPS glitch" counts an alarm within 8 s of the glitch starting.
  Write that definition down wherever the number is shown.
