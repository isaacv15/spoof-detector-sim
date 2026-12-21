> **Paused 2026-12-21 (usage limit).** Progress and resume point: `HANDOFF.md` (repo root). Resume: "Read HANDOFF.md and continue the loop."

# Design notes (handoff from the planning chat)

These are the decisions and reasoning behind the project, so any new session (or you, later) starts
with the same picture.

## 1. The idea
- Portfolio project for LinkedIn + GitHub Pages. Connects C-UAS experience (red team: making decoy/spoofed
  DroneID) to AE353 (Kalman filter, observability, output-feedback tracking) by building the blue-team side.
- Scenario (a): the drone falsifies its OWN broadcast. The platform receives the packet over RF.
- Several detectors run side by side on the same packet stream and race; a benchmark ranks them fairly.

## 2. How can the platform detect spoofing without the true position?
It never compares against truth. It checks consistency in three ways:

1. **Against its own prediction (D3–D5).** Before the spoof, honest packets build a trusted track.
   Predict `x̂⁻ = A x̂` from past packets only, then `ν = y − C x̂⁻`, `S = C P⁻ Cᵀ + R`,
   `ε = νᵀ S⁻¹ ν ~ χ²`. Truth never appears in ν. Spoof `y = Cx + b + n`:
   - jump: b changes suddenly, ν ≈ b_k − b_{k−1} is large, so it's caught
   - drift: b is smooth and fits the motion model, ν stays small, so it's missed
2. **Against the radio signal (D6).** Falsifying the packet can't move where the radio wave comes from.
   Bearing `θ = atan2(p_y − r_y, p_x − r_x) + noise` uses the REAL position. As drift drags the
   reported track away, the bearing residual grows.
3. **Against itself (D2).** Reported velocity vs the change in reported position. Catches lazy spoofs;
   a smart spoofer fakes velocity too.

A spoof active from takeoff has no honest history, so only check 2 can catch it.

## 3. Observability (the headline result)
With the broadcast only: `y = p + b`, so `C = [I 0 I]` for state `[p, v, b]`. p and b only appear
as a sum, the observability matrix is rank-deficient, and no estimator can separate a smooth b from real motion.
Add an independent measurement of p (RF bearing) and b becomes observable.

## 4. Fair comparison
- Lower threshold = faster detection AND more false alarms, so speed only means something at a fixed
  false-alarm rate α.
- Calibrate each detector's threshold on honest, aggressive flying so all share α (default 1 per 10 min).
- Then measure delay `τ = t_alarm − t_spoof` and P_D within 30 s.
- One live flight is one sample; the benchmark replays recorded flights with random attack times and noise.
- A fused detector (OR / max) must be calibrated as one unit, or its false-alarm rate roughly doubles.

## 5. Known weaknesses (put these in the write-up, don't hide them)
- Aggressive maneuvers vs spoofs: Q small means false alarms on hard turns; Q large means it misses drift.
  Fixes: physics bound a_max, IMM filter.
- A spoofer who knows the threshold can drift under it ("stealthy attack"). Only physical measurements close that gap.
- Real GPS glitches/multipath also trip detectors (see glitch mode).
- Low packet rates (Remote ID-style ~1 Hz) limit detection speed.
- Describe it as a proof of concept for RF-based C-UAS detection, not a product for any specific platform.

## 6. Status
- v1 built: live flying, 4 attack modes, 7 detectors, calibration, benchmark, headless test.
- First benchmark: Jump A/B caught by most detectors in ~0.3–0.5 s; smart Drift caught only by D6/D7
  (~11 s median, 100%); D1–D5 catch ≤ ~20% of drift.
- Next: fly it yourself, recalibrate on your own flying, run the benchmark on it; then v2 items in CLAUDE.md.
