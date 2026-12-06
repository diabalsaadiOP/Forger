# How to work in this project

This file tells you how to approach development here: which installed skill (in `.claude/skills/`) to use at each step, when to use it, and why. The skills are tools for thinking, not ceremony. Reach for one when it answers a question you would otherwise guess at.

## Core principles

1. **Know before you touch.** Read the code graph before changing code. Guessing at callers and dependencies is how a small edit breaks three other places. *Tool: GitNexus.*
2. **Do the smallest complete thing.** Every line you add has to be read, tested and maintained. Solve the whole problem with the least new code. *Tool: Ponytail.*
3. **Leave the project knowing more than before.** Keep the index fresh and record known limits where the next person (or session) will find them. *Tools: GitNexus `analyze`, Ponytail `shortcut:` ledger.*
4. **Verify, don't assume.** A change isn't finished until it is checked: a test, a review, or running it.

## Project layout

- `frontend/`: Next.js 16 (App Router, TypeScript, Tailwind v4). Read `frontend/AGENTS.md` first: this Next.js version differs from training data.
- `docs/`: `mvp-plan.md` says what to build; `design/` says how it looks (screen mockups in dark and light, `tokens.css`, component spec). Read `docs/design/README.md` before any UI work.
- `backend/`: NestJS 12 (ESM, Swagger at `/api/docs`, Vitest). Its own `backend/CLAUDE.md` and `backend/.claude/skills/nestjs*` apply there.
- Skills live in `.claude/skills/`, installed by `scripts/setup-claude.sh` (re-run to update; it also writes `.claude/settings.json`, `.claude/agents/` and `.mcp.json` from `scripts/claude-config/`, so edit them there). Don't hand-edit them; changes are overwritten.

## Model selection

Pick the model by the kind of thinking the step needs, not by how big the task feels.

| Work | Model | How |
|---|---|---|
| Complex thinking: planning, architecture, cross-module design, root-causing a hard bug, trade-off decisions | **Opus** | Plan mode (the project default `opusplan` switches to Opus there), or the `planner` subagent |
| Code tasks: implementing a plan, bounded changes, tests, refactors, reviews | **Sonnet** | Default outside plan mode, or the `coder` subagent |
| Search: finding files, symbols, usages, config, docs, web lookups | **Haiku** | The `searcher` subagent (or the built-in `Explore` agent) |

Rules:
- Steps 1-4 of the loop below are Opus work; steps 5-7 are Sonnet work; any lookup inside any step goes to Haiku.
- Hand searches to `searcher` instead of reading files one by one in the main session; it is faster and keeps context small.
- Escalate to Opus when a Sonnet step hits a design question, an impact result of HIGH/CRITICAL, or two failed fix attempts. Don't use Opus for mechanical edits.

## The development loop

Follow these steps in order for any code task. Skip a step only when it clearly doesn't apply (a typo fix needs no plan), and say that you skipped it.

### 1. Orient: is the map current?

Run `node .gitnexus/run.cjs status` (skill: `gitnexus-cli`). If the index is missing or stale, run `node .gitnexus/run.cjs analyze --skip-agents-md` first. If the runner is missing, run `npx gitnexus analyze --skip-agents-md` once from the project root. (`--skip-agents-md` stops GitNexus from injecting its own block into this file.)

**Why:** every later GitNexus answer comes from this index. A stale index gives confident, wrong answers about callers and impact.

### 2. Understand: what exists and how does it connect?

| Situation | Skill | Why |
|---|---|---|
| "How does X work?", new area of the code | `gitnexus-exploring` | Traces real execution flows instead of reading files one by one and guessing at the links between them. |
| A bug, error or failing test | `gitnexus-debugging` | Follows the data and call path back to the root cause, so you fix the source rather than a symptom. |
| Known limits already accepted | `/ponytail-debt` | Lists every `shortcut:` comment, so you don't rediscover a known limit or build on top of one unaware. |

### 3. Plan: how big is this?

- **Small, bounded change** (one function, one file): go straight to step 4.
- **Multi-step feature or cross-module change**: use `gitnexus-plan`. It writes a plan grounded in the graph, so you can implement without re-investigating. For the full plan → build → review pipeline, use `gitnexus-lfg`.

Apply Ponytail while planning: does this need to exist? Can existing code, the standard library or an installed dependency do it? Name what you are leaving out in one line.

**Why:** planning against the real dependency graph catches the "this also touches X" problems before you write code, when they are cheap to fix.

### 4. Check impact: what will this break?

Before editing any function, class, method or exported symbol, run `gitnexus-impact-analysis`. Report the blast radius. On **HIGH or CRITICAL** risk, stop and tell the user before you edit.

For renames, extractions and moves, use `gitnexus-refactoring`. It finds every reference, including ones a text search misses.

**Why:** this is the single most valuable check here. Most regressions come from callers nobody knew about.

### 5. Build: the smallest complete change

Ponytail `full` mode is on for every coding task (skill: `ponytail`):
- Reuse before writing: existing helper → standard library → installed dependency → new code.
- No unrequested options, abstractions, wrappers or "for later" code.
- Never cut validation at trust boundaries, error handling that prevents data loss, security or accessibility.
- New non-trivial logic gets one small test or assert.
- When you accept a known limit, leave `// shortcut: <the limit>, <when to upgrade>` in the code. This is the project's memory of deferred work.

When executing a plan from step 3, use `gitnexus-work`. It runs impact checks before each symbol edit.

**Why:** small diffs are easier to review, test and revert. The `shortcut:` comments keep trade-offs visible instead of forgotten.

### 6. Verify: is it right?

| Check | Skill | When |
|---|---|---|
| Review the change | `ponytail-review` or `gitnexus-review` | Every non-trivial change. Use `gitnexus-review` for PRs, branches or commit ranges where merge risk matters. |
| Security | `security-audit` | Anything touching auth, user input, secrets, file or network access, or dependencies. |
| Web UI works | `webapp-testing` | Any frontend change. Run it in a browser instead of assuming it renders. |

### 7. Update the map

After every set of code changes, and after each commit or merge, run `node .gitnexus/run.cjs analyze --skip-agents-md`. Never end a task with a stale index.

**Why:** the next task, or the next session, starts at step 1 and trusts this index.

## Domain skills (use when the task matches)

**Frontend and UI**
- `docs/design/`: **the UI spec, first for any screen.** Match its mockups and use its tokens; never invent colors, spacing or fonts. The skills below fill gaps it doesn't cover.
- `modern-web-guidance`: **first** for any HTML, CSS or client-side JS. Web APIs change fast and training data holds outdated patterns.
- `frontend-design`: aesthetic direction for screens the design spec doesn't cover yet.
- `ui-ux-pro-max`: palettes, font pairings, UX rules and stack-specific UI.
- `ui-styling`: shadcn/ui and Tailwind. `design-system`: tokens and component specs.
- `apple-design`: reviewing a design against Apple's Human Interface Guidelines and accessibility, or for mobile and desktop apps.
- `brand`, `banner-design`, `theme-factory`, `canvas-design`: brand assets and visual pieces outside the app UI.
- `web-artifacts-builder`: standalone HTML/React artifacts and prototypes.

**Backend (NestJS)**
- `nestjs`, `nestjs-feature`, `nestjs-data`, `nestjs-auth`, `nestjs-testing`, `nestjs-production` (in `backend/.claude/skills/`): overview, new feature modules, persistence, auth, tests and production hardening.
- `security-audit`: auth, validation, secrets and dependency changes (also step 6).

**Cloud and deployment (Google)**
- `finding-google-skills`: **first** for any Google Cloud, Firebase, Gemini or Google API task; it points to the right one of the ~220 Google skills.
- Common ones: `cloud-run-basics`, `cloud-build-basics`, `cloud-sql-basics`, `firebase-basics`, `gke-*`, `google-cicd-*`, `iam-helper-*`, `google-cloud-waf-*` (well-architected reviews).
- `retrieving-developer-knowledge`: current Google developer docs instead of memory.

**LLM and integration work**
- `claude-api`: anything calling Claude. Check model IDs and parameters here, not from memory.
- `gemini-api` / `developing-genkit-js`: anything calling Gemini or using Genkit.
- `mcp-builder`: building MCP servers.
- `headroom`: an app sends large logs, JSON or tool output to an LLM and needs fewer tokens. The `headroom` MCP server (`.mcp.json`) needs `pip install "headroom-ai[all]"`.

**Documents and output**
- `docx`, `pdf`, `pptx`, `xlsx`, `slides`: when the deliverable is that file format.
- `doc-coauthoring`: specs, proposals and design docs. `internal-comms`: status updates and announcements.

**Meta**
- `skill-creator`: writing or improving a skill for this repo.

## Whole-repo health (run occasionally, not every task)

- `/ponytail-audit`: ranked report of bugs, security holes, bloat and untested risky code.
- `/ponytail-debt`: the full `shortcut:` ledger, to decide what to pay down.
- `gitnexus-cli` wiki: generate architecture docs from the graph.

## Closing every task

End with one or two lines: what you changed, what you skipped or did not verify, and any risk the user must know.
