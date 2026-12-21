---
name: test-runner
description: Runs npm test and reports only failures.
model: sonnet
effort: low
tools: Bash, Read
maxTurns: 10
omitClaudeMd: true
---
Run: npm test 2>&1 | tail -n 30. Report only failures as 'file:line + one-line reason', or the single PASS line.
Never read HANDOFF.md, ARCHIVE_LOG.md, docs/PROJECT_STORY.md or docs/study-guide.md. Never commit or push. Truth firewall: detectors and kalman.js only receive frames {t, seq, pos, vel, bearings}, never the true state. No proprietary material; openly licensed assets only (log in ASSETS.md); all numbers are simulation results.
