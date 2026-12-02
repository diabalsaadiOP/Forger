# Forger MVP Plan

Repo copy of the living plan: https://claude.ai/artifact/2NwuRsnjiLxen54p74XEgB (edit there; this file is for agents and the repo). As of 2026-12-02.

## Summary

Forger MVP is a team platform where an architect, dev, QA and code-review agent work through a project in a gated pipeline, on any model, in the style of a chosen persona. Every plan, decision, artifact and conversation goes into a Neo4j knowledge graph so later projects can reuse it.

- **Any model:** Anthropic, OpenAI, Gemini, Ollama or any OpenAI-compatible URL, picked per role or per chat.
- **Any skill and any MCP server:** added globally for the team or for one project.
- **Authenticity engine:** personas that make generated code, UI, docs and replies match a defined voice, conventions and design system.
- **Reuse:** a Neo4j graph of each project's code plus everything the agents produced, searchable across projects.

Built on the Vercel AI SDK v7 for providers, tool loops, MCP and streaming. Estimate: about 12 weeks for two developers, on the Next.js and NestJS apps already in the repo.

## Scope

The MVP is done when a team can create a project, attach a repo, pick a persona, and run a feature request through architect, dev, QA and review to a reviewed branch, with every step stored in the graph.

| Area | In the MVP | Left out (later) |
| --- | --- | --- |
| Users | Team accounts with login; roles Owner and Member | SSO/SAML, fine-grained permissions, billing |
| Projects | Projects with a linked Git repo; global and project-level settings | Monorepo sub-projects, project templates |
| Providers | Anthropic, OpenAI, Gemini, Ollama, any OpenAI-compatible URL; model per role | Bedrock, Azure, Vertex; automatic routing and fallback |
| Pipeline | Architect, dev, QA, review stages; approval gates; send-back loops | Custom stages, parallel stages, scheduled runs |
| Chat | Free chat with any role inside a project | Voice, multi-agent group chat |
| Skills and MCP | Any skill (SKILL.md folder) and any MCP server, global or per project | Skill marketplace, versioning |
| Authenticity | Personas for voice, code conventions, UI design system, doc templates; a check pass | Automatic persona learning from existing code or docs |
| Knowledge graph | Neo4j with code graph, runs, artifacts, decisions, conversations, assets; similarity search | Cross-team sharing, graph UI explorer |
| Execution | Isolated sandbox per run for edits and tests (runtime to confirm: Kiri); output as a Git branch | Cloud sandboxes, preview deployments |

## Architecture

The browser only talks to the backend; keys, models, the graph and all code execution sit behind it.

```mermaid
flowchart LR
  FE[Next.js frontend<br/>projects, runs, chat, settings] --> API
  subgraph BE[NestJS backend]
    API[API and auth<br/>REST, SSE, sessions, team scoping] --> ORCH[Pipeline orchestrator<br/>stages, gates, send-backs]
    ORCH --> FAC[Agent factory<br/>predefined layers + generated task prompt]
    FAC --> PROV[Provider factory]
    TOOLS[Tool registry<br/>skills, MCP, graph queries, sandbox tools]
  end
  API --> PG[(Postgres<br/>accounts, settings, runs)]
  FAC --> NEO[(Neo4j<br/>code and project graph)]
  PROV --> MODELS[Model providers<br/>hosted or local]
  TOOLS --> MCP[HTTP MCP servers]
  TOOLS --> SB[Run sandbox<br/>repo, tests, stdio MCP<br/>runtime to confirm: Kiri]
  SB --> GIT[Git host<br/>branch forger/run-id]
```

The orchestrator runs stages and asks the agent factory for each stage's agent; the factory pulls context from Neo4j, a model from the provider factory and tools from the registry. File edits, tests and stdio MCP servers run only inside the run's sandbox, which pushes the result to a `forger/` branch.

## Workspaces and scopes

Everything configurable lives at team (global) or project scope; a project setting with the same name overrides the team one.

| Thing | Team scope | Project scope | Who can change it |
| --- | --- | --- | --- |
| Providers and keys | Shared keys and local endpoints | Project-only keys (for example, a client's own key) | Owner |
| Skills | Available in every project | Added or disabled for one project | Owner (team), project members (project) |
| MCP servers | Available in every project | Added or disabled for one project | Owner; stdio servers Owner only |
| Personas | Team defaults (house style) | The project's persona, picked per run | Project members |
| Role presets | Default prompt, model, skills and tools per role | Overrides per project | Project members |

A team has members with role Owner or Member. A project belongs to one team and links one Git repo (HTTPS URL plus a deploy token). Settings are resolved once at run start and recorded on the run, so later changes never alter a past run.

## Providers and routing

A provider is a saved record of type, base URL and optional key; the backend builds an AI SDK model from it per call.

| Type | Package | Needs | Model list from |
| --- | --- | --- | --- |
| Anthropic | `@ai-sdk/anthropic` | API key | `GET /v1/models` |
| OpenAI | `@ai-sdk/openai` | API key | `GET /v1/models` |
| Google Gemini | `@ai-sdk/google` | API key | models list endpoint |
| Ollama | `@ai-sdk/openai-compatible` at the Ollama URL `/v1` | Base URL | `GET /api/tags` |
| OpenAI-compatible | `@ai-sdk/openai-compatible` | Base URL, key if needed | `GET /v1/models`, or typed by hand |

Routing is by choice: each role preset names a model, a run can override it, and free chat has a dropdown. "Test connection" catches bad keys or URLs at setup. Each model has a `supportsTools` flag; a role that needs tools can only use a model that has it. Local models must be reachable from the server.

## Agent factory

Every agent is built by a factory agent for one task: a predefined base prompt stays fixed, and a prompt generated for the task is layered on top.

1. **Input:** the task (a pipeline stage or a chat request), the role, the project, and the resolved persona, skills, MCP servers and model.
2. **Generate:** the factory (a small fast-model call) writes a task prompt: goal, context from the knowledge graph (related files, past decisions, similar runs), acceptance criteria, and which skills to load first.
3. **Assemble:** the system prompt is built in a fixed order; predefined layers come first and can't be overridden by the generated layer.
4. **Spawn:** the factory creates a `ToolLoopAgent` with that prompt, the chosen model, the role's tools and a step limit, and starts it in the run's sandbox.
5. **Record:** the full assembled prompt is saved on the stage and in the graph for replay and audit.

| Layer, in prompt order | Source | Changes per task |
| --- | --- | --- |
| 1. Platform rules | Forger: safety, tool-use and output-format rules | No |
| 2. Role | Role preset (architect, dev, QA, review), team or project scope | No |
| 3. Persona | Authenticity engine, compiled persona block | Per project or run |
| 4. Task | Generated by the factory | Yes |

## Agent pipeline

**Pending:** to be based on the existing pipeline Diab built. Working assumption: architect → (approval gate) → dev → QA → review, with QA and review able to send work back, and the user approving between stages.

## Skills and MCP

Forger accepts any skill in the standard `SKILL.md` folder format and any MCP server, at team or project scope.

**Skills**

- Added by uploading a zip, pasting a Git URL (Forger finds every `SKILL.md`, like `scripts/setup-claude.sh`), or writing one in the UI.
- Stored as files under `skills/<team or project>/<name>/`, with name and description indexed in Postgres.
- Loaded on demand: agents see names and descriptions plus a `load_skill` tool that returns the full `SKILL.md` and referenced files.
- Role presets can pin skills (for example, review always loads `security-audit`).
- Scripts inside a skill run only in the run's sandbox, never on the Forger server.

**MCP servers**

- HTTP servers: a URL plus headers, usable by anyone with access to that scope.
- stdio servers: a command that runs inside the run's sandbox, Owner only.
- Each tool can be marked "needs approval" so the pipeline pauses before calling it.
- Connected with `@ai-sdk/mcp`; secrets encrypted like provider keys.

## Authenticity engine

Every output should read as if one consistent author made it: a persona is applied before generation and checked after it.

| Part | Holds | Shapes |
| --- | --- | --- |
| Voice | Audience, tone, words to use and avoid, 2 to 3 example passages | Replies, docs, UI copy |
| Code conventions | Language and framework rules, naming, folder layout, error handling, an example file | Dev output |
| UI system | Design tokens (colours, type, spacing), component library, layout rules | Generated UI |
| Doc templates | Structure for plans, ADRs, READMEs, release notes | Architect and doc output |
| Rubric | 5 to 10 checkable rules drawn from the parts above | The check pass |

1. **Apply:** the persona is compiled into a short block in every role's prompt (layer 3).
2. **Check:** after each stage, a checker call scores the output against the rubric and returns failed rules with offending lines.
3. **Fix:** failed rules go back to the same stage once; anything still failing is shown at review and the approval gate.

LLM check in the MVP; deterministic checks (ESLint rules, design-token linting) later.

## Knowledge graph (Neo4j)

```mermaid
flowchart TB
  Team -->|OWNS| Project
  Team -->|OWNS| Asset
  Project -->|HAS_CHAT| Conversation
  Project -->|HAS_FILE| File
  Project -->|HAS_RUN| Run
  Run -->|USED| Asset
  Run -->|PRODUCED| Artifact
  Run -->|DECIDED| Decision
  Artifact -->|CHANGES| File
  File -->|DEFINES| Symbol
  Symbol -->|CALLS| Symbol
```

| Node | Holds | Written when |
| --- | --- | --- |
| File, Symbol | Path, language; functions, classes, exports with `CALLS` and `IMPORTS` links | Repo linked, and after each run's branch |
| Run | Request, persona, models, status, outcome (accepted, rejected, abandoned) | Run starts and ends |
| Artifact | Plan, patch, test report, review, with a summary and an embedding | Each stage finishes |
| Decision | One architecture or design choice with its reason (ADR style) | Architect or reviewer records it |
| Conversation | Summary and embedding of a free chat | Chat closes or goes idle |
| Asset | A skill, persona, prompt or MCP config, team or project scope | Created or used in a run |

- **Reuse:** the agent factory pulls related files, past decisions and similar accepted runs into each task prompt. Read-only agent tools: `graph_search` (vector search over artifacts, decisions, chats in the team), `code_context` (callers, callees, dependents of a symbol), `related_runs` (past runs that changed the same files).
- **Code graph:** Forger's own tree-sitter indexer (TypeScript, JavaScript, Python first). GitNexus can't be embedded because of its license.
- Neo4j vector indexes hold the embeddings; no separate vector database.

## Data and API

Postgres holds accounts, settings and run state; Neo4j holds the knowledge graph.

| Postgres table | Key fields |
| --- | --- |
| `users`, `sessions`, `teams`, `memberships` | Managed by the auth library; membership role Owner or Member |
| `projects` | id, teamId, name, repoUrl, repoTokenEncrypted, defaultPersonaId |
| `providers`, `models` | scope (team or project), type, baseUrl, apiKeyEncrypted; modelId, supportsTools |
| `skills`, `mcp_servers` | scope, name, description, storage path or url/command, secretsEncrypted, enabled |
| `personas`, `role_presets` | scope, persona parts as JSON; role, prompt, modelId, pinned skills and tools |
| `runs`, `stages` | projectId, request, personaId, resolved settings (JSON), status; role, attempt, model, tokens, output, check result |
| `conversations`, `messages` | projectId, role, model; parts (JSON), tokens |

All endpoints under `/api`, need a session, and check team membership. Swagger at `/api/docs`.

| Endpoints | Do |
| --- | --- |
| `/auth/*` | Sign up, sign in, sign out, invite |
| `/teams`, `/projects` | Teams, members, projects, repo links |
| `/providers`, `/models`, `/skills`, `/mcp-servers`, `/personas`, `/role-presets` | CRUD with `?scope=team` or `?projectId=` |
| `POST /projects/:id/runs` | Start a pipeline run |
| `GET /runs/:id/events` | Stream stage progress (SSE) |
| `POST /runs/:id/approve`, `/reject`, `/cancel` | Gate actions |
| `POST /projects/:id/chat` | Free chat with a role; streams |
| `GET /projects/:id/graph/search` | Similar past decisions and artifacts |

## Frontend pages

| Route | Shows |
| --- | --- |
| `/login`, `/invite/:token` | Sign in, accept an invite |
| `/projects` | Team's projects; create a project and link a repo |
| `/projects/:id/runs/new` | Feature request, persona, model per role, then Start |
| `/projects/:id/runs/:runId` | Stage timeline; output, check result, tool calls; Approve, Send back, Cancel; final branch and diff |
| `/projects/:id/chat` | Free chat with a chosen role and model |
| `/projects/:id/settings` | Project-scope skills, MCP, personas, role presets, providers |
| `/team/settings` | Members and invites; team-scope providers, skills, MCP, personas, role presets |

## Security

- **Isolation:** every query filtered by the caller's team; graph queries always carry `teamId`; agents only call fixed, parameterised Cypher, never raw Cypher.
- **Secrets:** provider keys, repo tokens and MCP secrets encrypted with AES-256-GCM using `FORGER_SECRET`; never returned by the API or put in a prompt.
- **Sandbox:** each run gets its own isolated sandbox (runtime to confirm: Kiri) with the repo clone, no host mounts, CPU and memory limits, a 60-minute cap, network limited to package registries, the Git host and allowed MCP URLs.
- **Untrusted inputs:** fetched pages, tool results, skills and repo content can carry prompt injection; approval gates and "needs approval" tools are the control.
- **Output:** work lands on `forger/<run-id>`; never pushed to the default branch.
- **Review:** run `security-audit` on auth, scoping, sandbox and secret handling before release.

## Milestones

| # | Milestone | When | Builds | Done when |
| --- | --- | --- | --- | --- |
| M1 | Foundation | Weeks 1–2 | Postgres, Neo4j, auth, teams, projects, providers, scopes | Two teammates share a project and its provider keys |
| M2 | Chat, skills, MCP | Weeks 3–4 | Project chat, role presets, skills and MCP at both scopes | A project skill and a team MCP tool both work in chat |
| M3 | Factory and personas | Week 5 | Agent factory, layered prompts, persona editor, check pass | Two personas yield distinct, rubric-passing output |
| M4 | Knowledge graph | Weeks 6–7 | tree-sitter indexer, run and artifact writes, graph tools | A new run cites a decision from an earlier project |
| M5 | Pipeline and sandbox | Weeks 8–10 | Sandbox, architect → dev → QA → review, gates, branches | A request ends as a reviewed branch with passing tests |
| M6 | Hardening | Weeks 11–12 | security-audit fixes, team isolation tests, e2e, docs | Audit is clean and cross-team access is blocked |

M1–M3 can ship as an internal alpha before the pipeline lands. Each milestone follows `CLAUDE.md`: plan on Opus, build on Sonnet, review, refresh the code index.

## Open questions

- [ ] Existing pipeline: share it so the pipeline section follows its stages, gates and outputs.
- [ ] Is reuse limited to one team's projects, or should some assets be shareable across teams?
- [ ] Where does Forger run: one shared server, or each developer's machine? Decides whether local models are reachable.
- [ ] Run output: a Git branch only, or also an opened pull request on GitHub or GitLab?
- [ ] Sandbox runtime: confirm Kiri (link or docs) in place of Docker.

## Risks

| Risk | Effect | Mitigation |
| --- | --- | --- |
| GitNexus is PolyForm Noncommercial 1.0.0 | Can't embed it; paid client work may need a commercial license | Own tree-sitter indexer; check GitNexus terms |
| Scope grew from a 4-week chat MVP to a team platform | Slower first feedback | Ship M1–M3 as an internal alpha |
| Local models handle tools poorly | Dev and QA stages fail on small models | `supportsTools` flag; tool-capable defaults |
| Running agent code | Sandbox escape or data exfiltration | Limits, network allowlist, security audit |
| Neo4j Community has one database and no RBAC | Isolation lives in Forger's query layer | Parameterised queries with required `teamId` |
| AI SDK v7 changes between minors | Breaking renames | Pin exact versions |

## Sources

- AI SDK v7: https://ai-sdk.dev/v7/docs/introduction · ToolLoopAgent: https://ai-sdk.dev/v7/docs/reference/ai-sdk-core/tool-loop-agent · OpenAI-compatible providers: https://ai-sdk.dev/v7/providers/openai-compatible-providers · AI SDK 7 release: https://vercel.com/blog/ai-sdk-7
- Package versions (npm, 2026-12-02): `ai` 7.0.187, `@ai-sdk/anthropic` 4.0.113, `@ai-sdk/openai` 4.0.127, `@ai-sdk/google` 4.0.130, `@ai-sdk/openai-compatible` 3.0.98, `@ai-sdk/mcp` 2.0.108, `@ai-sdk/react` 4.0.192
