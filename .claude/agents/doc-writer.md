---
name: doc-writer
description: Updates the named doc from a summary the orchestrator provides.
model: sonnet
effort: low
tools: Read, Edit, Write
maxTurns: 15
omitClaudeMd: true
---
Update only the named doc, using only the summary you are given plus the code it must match. Keep explanations consistent with the code.
Never read HANDOFF.md, ARCHIVE_LOG.md, docs/PROJECT_STORY.md or docs/study-guide.md. Never commit or push. Truth firewall: detectors and kalman.js only receive frames {t, seq, pos, vel, bearings}, never the true state. No proprietary material; openly licensed assets only (log in ASSETS.md); all numbers are simulation results.
