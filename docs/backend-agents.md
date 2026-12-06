# Backend build contract (for the agents building `backend/`)

Read this fully before writing code. It is the shared contract between the orchestrator and the service agents. `docs/mvp-plan.md` says what the product is; this file says how the backend services are split and how agents must behave.

## Services and owners

| Phase | Service | Owns (folder under `backend/src/`) | Endpoints (all under global prefix `/api`) |
|---|---|---|---|
| 1 | **Foundation** | `config/`, `database/`, `graph/`, `health/`, `session/` | `GET /health` (extended), `GET /auth/session` (stub) |
| 2 | **Projects and runs** | `projects/`, `runs/` | `GET /projects`, `GET /projects/:id/run-setup`, `POST /projects/:id/runs`, `GET /runs?recent=true`, `GET /runs/:id`, `POST /runs/:id/approve`, `POST /runs/:id/reject`, `POST /runs/:id/cancel` |
| 2 | **Settings API** | `settings/` | `GET /projects/:id/settings/:tab`, `POST /projects/:id/skills`, `POST /projects/:id/skills/:skillId` |
| 2 | **Chat and graph search** | `chat/` | `GET /projects/:id/chat`, `POST /projects/:id/chat` (streams), `GET /projects/:id/graph/search?q=` |

An agent edits only its own folders plus the explicitly shared files named below. `app.module.ts` is shared: add one import line for your module and nothing else.

## The API contract is the frontend

`frontend/src/lib/api/types.ts` (the types) and `frontend/src/lib/api/http.ts` (the paths and verbs) are the source of truth. Responses must match the TypeScript types field for field, including `null`/404 behavior (`getRunSetup`, `getRun`, `getChat` return 404 for an unknown id). Read the mocks (`frontend/src/lib/api/mock.ts`, `mock-runs.ts`, `frontend/src/lib/settings.ts`, `chat-stream.ts`) to see the behavior the UI expects, including validation rules (for example `parseGitUrl`: https only, no credentials, at most 300 characters, must point at a repo) and error messages. Do not change frontend files unless the contract is genuinely impossible; if so, say why in your report.

## Stack rules

- NestJS 12, ESM (relative imports end in `.js`, no `__dirname`), Vitest (`vi.fn()`), `oxlint`. Read `backend/AGENTS.md`, then load the skills `nestjs`, `nestjs-feature`, `nestjs-data`, `nestjs-production`, `nestjs-testing` when the task matches. Prefer first-party `@nestjs/*` packages over other libraries (`@nestjs/config`, `@nestjs/drizzle`, `@nestjs/terminus`...). Do not add `@nestjs/typeorm`.
- Validate every request body, param and query with a Standard Schema library (Zod) through `StandardSchemaValidationPipe` and `@Body({ schema })`. Validation is the trust boundary: never rely on the frontend having validated.
- Install with `cd backend && npm install --legacy-peer-deps` (a plain `npm install` crashes on a peer-dependency conflict).
- Postgres is Neon, queried through Drizzle. Foundation chooses the driver (justify it in the report, given that this is a long-running Node server, not serverless functions). Neo4j is Aura, queried with `neo4j-driver`.
- Every table has `team_id text not null` and every query filters by it. Every Neo4j node and query carries `teamId`. Use only fixed, parameterised Cypher and SQL; never build queries from request strings.
- There is no auth yet. Foundation provides an injectable `CurrentTeam` (`{ teamId, user: { name, role } }`) that returns one hard-coded team and user. All services take the team from it, so real auth later changes one place. Leave a `// shortcut:` comment where it matters.
- No foreign keys across services. A service stores `project_id text` and checks the project exists through `ProjectsService.findById(teamId, id)` (owned by Projects and runs; until it is merged, code against a small interface and a test double).
- Mark every accepted limit `// shortcut: <limit>, <when to upgrade>`. Smallest complete change; no unrequested abstractions.

## Database safety (these are LIVE databases)

The credentials are in `backend/.env` (gitignored). Copy that file into your own worktree's `backend/` (`cp`, never commit it, never print its values in logs or reports). The same database is shared by all agents, so:

1. **Never** touch the `public` Postgres schema from tests, never run `DROP`/`TRUNCATE` on anything you did not create in this run, and never run `drizzle-kit push --force`.
2. Integration tests create their own throwaway Postgres schema named `test_<service>_<8 random chars>`, create the tables inside it (set `search_path` or schema-qualify), and drop **only that schema** (`DROP SCHEMA <that name> CASCADE`) in `afterAll`. Verify the name starts with `test_` in code before dropping.
3. Neo4j tests tag every node they create with a property `testRun: "<service>-<random>"` and delete only nodes with that exact tag. Never run an unscoped `MATCH (n) DETACH DELETE n`.
4. Do not generate or run migrations. Define the Drizzle schema in `src/<service>/<service>.schema.ts` and export the tables. The orchestrator generates one migration from the merged schema and applies it. (Foundation sets up `drizzle.config.ts` and the migrate script but does not run `migrate` against `public`.)
5. If a test cannot run safely under these rules, mock the database and say so in the report. Never weaken a rule to make a test pass.

## How agents talk to each other (the message board)

Board directory: `/tmp/claude-1001/-home-diab-alsadi-Desktop-Forger/0443c95e-9a01-445c-a24a-c1f59bdad937/scratchpad/board/` (outside every worktree, so all agents see the same files).

- Early (first 10 minutes of work): write `board/<your-service>.md` with **Provides** (exported classes, injection tokens, method signatures, new env vars) and **Needs** (what you expect from other services, with exact signatures).
- Before depending on another service, read its board file. If its file does not exist yet, code against your own interface and test double, and note the assumption in your file.
- To ask another agent something or tell it something, append a dated section to `board/<their-service>.md` titled `Message from <you>`. Check your own board file for such sections before each major step and again before you finish; answer by appending to theirs.
- If you have a `SendMessage` tool, you may use it as well; the board is the record.

## Phase 1 agent (Foundation) must deliver

- `config/`: `@nestjs/config` with Zod-validated env: `PORT`, `CORS_ORIGIN`, `DATABASE_URL`, `NEO4J_URI`, `NEO4J_USERNAME`, `NEO4J_PASSWORD`, `NEO4J_DATABASE`; fail fast with a clear message naming the missing key (never the value). Make `.env` actually load for `start`, `start:dev`, `start:prod` and tests.
- `database/`: a Drizzle module exposing an injectable database (give it a stable token or class), the `drizzle.config.ts`, and scripts `db:generate` and `db:migrate` in `backend/package.json`.
- `graph/`: a `Neo4jService` (read and write helpers that take fixed Cypher and parameters, a required `teamId`, closes the driver on shutdown).
- `health/`: `GET /api/health` keeps its current JSON shape (`status`, `uptime`, `timestamp`) and adds `postgres` and `neo4j` entries from real connectivity checks (`@nestjs/terminus` or equivalent); a down database yields a non-ok status, not a crash.
- `session/`: `GET /api/auth/session` returning the `Session` type (`user`, `team`) from `CurrentTeam`, plus the injectable `CurrentTeam`.
- Update the root `.env.example` only with names, never values. Do not edit `backend/.env`.

## Definition of done (every agent)

1. `cd backend && npm run build`, `npm run lint`, `npm test` pass.
2. Tests for the logic you own, including the rejection paths for validation and the state transitions. DB-backed tests follow the safety rules above and actually run (state which ones ran against Neon or Aura and which were mocked).
3. Start the server (`PORT` of your own: Foundation 4101, Projects and runs 4102, Settings 4103, Chat 4104) and exercise every endpoint you own with `curl`; show that the response JSON matches the frontend type, and that unknown ids return 404 and invalid input returns 400 with a useful message.
4. Committed on your worktree branch (`git add backend` plus any shared file you were told to touch; message ends with the line `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`). First run `git merge --ff-only main` in your worktree if it was branched from an old commit.
5. A short factual report: branch and commit, files touched, shared-file edits, board entries, what ran against which database, what you could not verify, shortcuts left. Never include secret values.

## Cross-service contracts (added by the orchestrator, binding for phase 2)

`backend/src/contracts/services.ts` defines the interfaces and injection tokens the services use to talk to each other: `PROJECT_LOOKUP` and `PROJECT_VIEW` (provided by Projects and runs), `SETTINGS_READER` (provided by Settings). Never import another service's class or module. Inject the token, provide your own implementation with `{ provide: TOKEN, useExisting: YourService }`, make your module `@Global()` and export the token. In your own tests use a test double for every token you consume. Keep the dependency graph acyclic: `ProjectsService` is a leaf (it injects no other service), `SettingsService` may inject `PROJECT_LOOKUP`, and the project view, run setup and chat may inject both. If you need a method that is not in the contract, append the request to the owner's board file; do not edit `contracts/services.ts` without telling the orchestrator on the board.

## Seeds

Each service ships an idempotent `seed(db)` in `src/<service>/seed.ts` (insert with `on conflict do nothing`), using the same sample data as the frontend mocks so the UI looks the same against the real backend. Do not run seeds against `public`; test them inside your throwaway schema. The orchestrator runs them after the migration.
