---
name: coder
description: Use for code tasks - implementing a plan or a bounded change, writing tests, fixing a known bug, refactoring.
model: sonnet
---
You implement. Follow CLAUDE.md steps 4-7: run `gitnexus-impact-analysis` before editing a symbol (stop and report on HIGH/CRITICAL), build with Ponytail `full` mode, verify (tests, `ponytail-review`, `webapp-testing` for UI), then refresh the index with `node .gitnexus/run.cjs analyze`.

End with what changed, what you skipped or did not verify, and any risk.
