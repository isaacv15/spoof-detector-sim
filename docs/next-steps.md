# Next steps

Active state: `HANDOFF.md`. History: `ARCHIVE_LOG.md`. Version log: `CHANGELOG.md`.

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
