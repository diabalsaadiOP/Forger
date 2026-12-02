# Forger project notes

Decisions and setup facts so far. Newest first.

## 2026-12-02 — MVP plan v2

- Forger is a team platform: multi-user teams and projects; any provider (Anthropic, OpenAI, Gemini, Ollama, OpenAI-compatible); model chosen per role or chat (no automatic routing yet).
- Any skill (`SKILL.md`) and any MCP server, at team or project scope.
- Agent factory: fixed prompt layers (platform → role → persona) plus a generated task prompt.
- Authenticity engine = personas (voice, code conventions, UI system, doc templates, rubric) applied to every agent and checked after each stage.
- Pipeline: architect → dev → QA → review with gates and send-backs. To be based on Diab's existing pipeline (not yet shared).
- Stores: Postgres (accounts, settings, runs) + Neo4j (code graph, runs, artifacts, decisions, conversations, assets, vector search).
- Sandbox per run; runtime to confirm (Kiri mentioned, details pending).
- GitNexus is PolyForm Noncommercial: don't embed it; check terms before using it for client work.
- Full plan: `docs/mvp-plan.md` and https://claude.ai/artifact/2NwuRsnjiLxen54p74XEgB

## 2026-12-02 — Local setup

- `scripts/setup-claude.sh` installs Claude settings, subagents, `.mcp.json` and ~269 skills (run it again to update).
- Headroom: install with `pipx install "headroom-ai[all]"` (on Fedora: `sudo dnf install pipx`). A global `pip install` broke graphifyy (tree-sitter) and ctrader-open-api (protobuf) pins.
- `scripts/dev.sh` runs backend (:4000) and frontend (:3000) together.

## 2026-11-30 — Scaffold

- `frontend/`: Next.js 16, TypeScript, Tailwind v4. `backend/`: NestJS 12 (ESM), Swagger at `/api/docs`, Vitest. Docker Compose at the root.
- Backend install needs `npm install --legacy-peer-deps` (npm 10 peer-dependency crash).
- Removed the Nest scaffold's `@nestjs/observe` telemetry.
- Model policy: `opusplan` (Opus for planning, Sonnet for code), subagents `planner` (Opus), `coder` (Sonnet), `searcher` (Haiku).
