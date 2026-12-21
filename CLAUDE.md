# Project context for Claude Code

## What this is
A portfolio project (planned LinkedIn post + GitHub Pages demo): an interactive drone spoofing sim.
A person flies a drone; mid-flight they make the drone falsify its OWN DroneID broadcast (scenario a)
with Jump A / Jump B / Drift spoofs; seven detectors on a simulated RF detection platform race to catch it.
It ties the owner's C-UAS internship experience (described only at résumé level) to AE353
(Kalman filter, observability, LQR) coursework.

## Hard rules
- **Truth firewall.** Only the simulation side (`flight.js`, `quad.js`, `autopilot3d.js`, `attacks.js`, `broadcast.js`, `traj.js`; pilot-view rendering `view3d.js`) may read
  the true position. `detectors.js` and `kalman.js` receive frames `{t, seq, pos, vel, bearings}` only.
  Truth is used solely for the pilot view, generating RF bearings (signal leaves the real drone), and scoring.
- **Fair comparison.** All detector thresholds are calibrated to the same false-alarm rate (`calibrate.js`)
  before detection speed is compared. Fused detectors are calibrated as one unit.
- **No proprietary material.** Spoof models are written from first principles with generic parameters.
  Do not add anything from a former employer's code, data, tuned constants, or platform names.
- Every number shown comes from simulation; don't present it as real-world performance.

## Run and check
- Browser: serve the folder (Live Server, `python -m http.server 8080`, or `npm start`); ES modules need a server.
- Headless check of calibration + benchmark (no browser): `node tools/headless-bench.mjs`
  Expected pattern (per-mode calibration): Jump A caught by D3–D7 within ~0.4 s; Jump B by D7 in ~2 s, D3–D5 in 4–6 s;
  Drift (smart attacker) caught only by D6 RF bearing, D8 bias EKF and D7 fused (~7.5–9 s at defaults).

## Owner preferences
- Explain the why of each step and how the code is structured before details; math worked step by step
  (Given → each step with why → answer), consistent notation, diagrams where possible.

## v2 ideas
Delay vs false-alarm curves per detector; EKF fusing bearings into the state; IMM filter for hard maneuvers;
decoy-emitter scenario (b); Python port for offline plots.

## Agent workflow (permanent, set 2026-12-21)
- **State files:** `HANDOFF.md` is the active resume state (max 60 lines, always overwritten, never appended): goal, open bugs with file:line, next 3 tasks, test command.
  `ARCHIVE_LOG.md` is history. Append one line only when a task is completely finished. Never read it during normal work or resume.
  Resume with: "Read HANDOFF.md and continue the loop."
- **Subagents:** at most 3 running at once. Always set the model explicitly: `sonnet` for coding, `haiku` for file searches, test runs and log updates. Never let a subagent inherit Opus.
  Subagents never read HANDOFF.md or ARCHIVE_LOG.md. Each gets a self-contained prompt of about 3 sentences naming the exact files it may touch.
  Subagents never commit or push; only the orchestrator commits, after the tests pass.
- **Test output:** always quiet, e.g. `sh tests/run.sh 2>&1 | tail -n 30`. Passing output must not flood the context.
- **2-strike circuit breaker:** if a test or fix fails twice in a row on the same bug, stop, write the exact blocker in HANDOFF.md, and wait for the human.
- **Attribution:** no AI watermarks, co-author lines or contributor credits. Commits use the repo's local identity (isaacv15).
