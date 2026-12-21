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

## Agent workflow (permanent; the main session runs on Sonnet)
- Agents live in `.claude/agents/` (architect = Opus, everything else Sonnet; `.claude/settings.json` sets the subagent model). At most 3 worker agents plus 1 architect at once. Never let a subagent inherit the main model. Heavy design goes to the architect, who writes docs/DECISIONS.md and no code.
- Subagents never read HANDOFF.md, ARCHIVE_LOG.md, docs/PROJECT_STORY.md or docs/study-guide.md. Prompt = at most 3 sentences: task, exact file paths, output format (architect may get a short paragraph). Subagents never commit.
- Only the orchestrator reads HANDOFF.md, commits and pushes. After each finished task: overwrite HANDOFF.md (max 60 lines, first line "Current phase: N"), append one line to ARCHIVE_LOG.md, one line to CHANGELOG.md, commit, push. Resume: "Read HANDOFF.md and continue."
- QA gate before every commit: `npm test 2>&1 | tail -n 30` passes (quiet: failures plus one PASS/FAIL line; VERBOSE=1 for detail) and the page loads with zero console errors at 1440x900.
- Commit messages: incrementing versions continuing from CHANGELOG.md, e.g. "v15: ... (TF-xx)".
- 2-strike rule: if a fix fails twice on the same bug, mark it BLOCKED in HANDOFF.md with the exact blocker and move on; design problems go to the architect once. Stop and wait for the human only when every remaining task is blocked.
- Read files once; use searcher to locate code instead of reading whole files.
- Attribution: no AI watermarks, co-author lines or contributor credits, ever. Commits use the repo's local identity (isaacv15). No secrets, no force push, no `git reset --hard`.
- Assets: only openly licensed (CC0 preferred: Kenney, Poly Haven, Quaternius; never from commercial FPV sims or games), each logged in ASSETS.md.
- Explanations must match the code; change both in the same commit.
