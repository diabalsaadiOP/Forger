# Forger

| App | Stack | Dev URL |
|---|---|---|
| `frontend/` | Next.js 16 (App Router, TypeScript, Tailwind v4) | http://localhost:3000 |
| `backend/` | NestJS 12 (TypeScript, Swagger, Vitest) | http://localhost:4000/api — docs at `/api/docs` |

## Run locally

```bash
./scripts/dev.sh                                  # both servers, installs deps on first run; Ctrl+C stops both
```

Or separately:

```bash
cd backend && npm install --legacy-peer-deps && npm run start:dev    # :4000 (flag works around an npm 10 peer-dep crash)
cd frontend && npm install && npm run dev         # :3000
```

The home page calls `GET /api/health` and shows whether the backend is up.

## Run with Docker

```bash
docker compose up --build
```

## Config

See `.env.example`. `CORS_ORIGIN` (comma-separated) controls which origins the API accepts; `NEXT_PUBLIC_API_URL` is baked into the frontend at build time.

## Agent setup (Claude Code)

```bash
./scripts/setup-claude.sh            # settings, subagents, .mcp.json + ~270 skills into .claude/skills (re-run to update)
pip install "headroom-ai[all]"       # headroom CLI + MCP server (see .mcp.json)
npx gitnexus analyze                 # builds the code graph used by the gitnexus skills
```

`CLAUDE.md` describes the workflow and which model to use for what.
