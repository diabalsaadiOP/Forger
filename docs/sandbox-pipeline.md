# Pipeline on the sandbox: integration spec

Read `docs/sandbox.md` (the sandbox, its threat model and interfaces), `docs/backend-agents-ai.md` (AI rules) and `docs/backend-agents.md` first. The pipeline today (`backend/src/pipeline/`, `backend/src/runs/`) produces text only: Dev writes a proposed patch without seeing the repo, QA does a "desk check", nothing is pushed. This work gives the agents the real thing. The existing text pipeline stays as the **fallback**.

## Modes

A run is in one of two modes, chosen when the build phase starts and stored on the run (`artifacts.mode`):

- `sandbox`: a sandbox session opens, the repo is real, tests really run, the patch is the real `git diff`, the branch is pushed.
- `text`: exactly today's behavior, used when the sandbox cannot be used: the runtime binary or image is missing, the repo URL is not a usable `https` URL or cannot be cloned (the seeded `optimum/*` projects point at repositories that do not exist), the sandbox queue is full beyond a wait limit, or the install fails fatally. The reason is stored and shown in the run's `notice` ("Sandbox unavailable: <short reason>. Ran as a text-only proposal."). All the existing honesty rules apply in this mode (QA headline `Desk check ...no tests were run`, `branchPushed: false`).

## Architect (planning phase)

The plan is grounded in the real repo when it can be: the Architect gets read-only tools `read_file`, `list_files`, `search_files` (plus the existing `graph_search`) over a **short-lived sandbox session opened without the install step** (`prepare({ install: false })`: clone, copy in, no network, closed as soon as the plan is written, so nothing waits at the approval gate holding a container). If that session cannot open, plan with `graph_search` only, exactly as today. Step limit 12.

## Build phase (after approval), mode `sandbox`

One session for the whole phase: `SandboxService.open(...)` with the project's `repoUrl` (https://github.com/owner/repo.git from the stored `github.com/owner/repo`), `token` from `REPO_CREDENTIALS.getToken` (it is only passed to host-side git, never to the container), base branch default, then `prepare()` (clone, install with network, network detached, verified). Install detection covers the repo root and one level of subdirectories (a monorepo like this one has `frontend/` and `backend/`, each with a `package-lock.json`), at most 3 install commands.

- **Dev**: a tool loop (`stopWhen: stepCountIs(25)`) with `read_file`, `list_files`, `search_files`, `write_file`, `run_command` in `/workspace`. It reads the real code, makes the change, runs the build or tests itself, and ends with a short structured summary. **The artifact is the real diff**: `session.diff()` and `changedFiles()` with `git diff --numstat` counts, never the model's description of what it did. If the workspace has no change, Dev failed to deliver: send back once, then fail the run with a clear notice.
- **QA**: a tool loop (`stepCountIs(15)`) in the same workspace with `read_file`, `list_files`, `search_files`, `run_command` (no `write_file`). It finds the project's test command (it reads `package.json`; the runs it makes are recorded) and runs it. **The verdict is grounded in the recorded command results, not in the model's words**: the orchestrator records every `run_command` call (command, exit code, bounded output). `testsRun` is true only when at least one test command ran. If any test command ended non-zero the verdict is `fail` whatever the model wrote (the model's text is kept as detail), and if no test command ran the headline says so plainly ("No tests were run: <why>") and the verdict cannot be `pass`. The stored headline never claims a pass the evidence does not support.
- **Review**: reads the real diff (given in a delimited data block, bounded; the full diff stays available through the read tools) with the read-only tools (`stepCountIs(10)`), and returns approve or changes with notes, as today.
- **Loop**: QA failing or Review asking for changes sends the same session back to Dev with the feedback, at most 2 send-backs in total (the existing rule and notices), all in the same workspace.
- **Publish** (after Review approves): inside the container `git add -A` and `git commit` (identity `Forger <forger@localhost>`, no hooks), `git format-patch`/diff copied out with `copyOut` as **data**; on the host, in the clone that `prepare()` made, apply it to a new branch `forger/<run-id>` with hooks disabled (`-c core.hooksPath=/dev/null`) and `git apply --check` first, then commit and push with `HostGit.push` using the token via environment only. **Refuse to push** (and say why in the notice, keeping the patch available) when the patch touches `.git/`, `.gitmodules`, `.github/workflows/`, git hooks, or a path outside the repo, is larger than 2 MB, or adds a symlink; when there is no token, push is skipped with the notice "Not pushed: no repository token is set for this project." Push failures are reported without echoing any credential. Set `RunDetail.branchPushed = true` only after a successful push, and `result.files` from the real numstat.
- **Cleanup**: `session.close()` in a `finally`, on done, failed, cancelled, error and abort; cancel aborts the in-flight model call, the running command and the sandbox. Nothing may outlive the run. Restart recovery (`recoverInterrupted`) also asks the sandbox service to clean up orphaned containers of dead owners.

## Progress the UI can show

While a run is `running`, `stages[]` meta and `notice` carry the phase: `Preparing sandbox`, `Installing dependencies`, `Dev working`, `QA running tests`, `Reviewing`, `Publishing branch`. The frontend already polls every 3 seconds.

## API and data

- `GET /api/runs/:id/patch`: `text/plain` download of the run's stored patch (404 when there is none), `Content-Disposition: attachment; filename="<run-id>.patch"`, `X-Content-Type-Options: nosniff`, team scoped. The patch is stored on the run (`artifacts`), capped at 2 MB (a larger one is stored truncated with a flag and is not pushed).
- `RunDetail` gains `qa.commands` in the result: the commands QA really ran and their exit codes (`result.qa.commands: { command: string; exitCode: number; timedOut: boolean }[]`, output stays server side but a bounded tail of the last failing command is included in `qa.detail`), `result.branchUrl?: string` (`https://github.com/<owner>/<repo>/tree/forger/<run-id>` only after a successful push), `result.patchAvailable: boolean`, `mode: 'sandbox' | 'text'`. Keep every existing field and the 404, 409 and 400 behavior. Mirror in `frontend/src/lib/api/types.ts` as optional fields.
- New columns need a migration: **do not generate or run migrations** (the orchestrator does).

## Frontend

The run page shows the real thing: in `sandbox` mode, QA lists the commands it ran with an exit-code word and icon (not only color), the "Proposal only" note is replaced by the branch link ("Open on GitHub", from `branchUrl`, only when pushed) and a "Download patch" button, and a failed push or a skipped push shows its reason. In `text` mode nothing changes from today. Phase text from `notice`/stage meta shows while running.

## Testing

- Unit and e2e tests use a **fake `SandboxService`/session** (scripted tool results) and a scripted `MockLanguageModelV4`: both modes, the fallback reasons, the grounded QA verdict (a failing test command overrides a model that says pass, no command means no pass), real-diff artifacts, the send-back loop in one workspace, cancel mid-tool and cleanup in every exit path (assert `close()` was called exactly once), publish refusals (workflow file, symlink, oversize, no token), push failure without leaking the token (marker scan on responses, logs and stored text), and `GET /runs/:id/patch`.
- One container-backed test (`*.container-spec.ts`, `RUN_SANDBOX_TESTS=1`) drives the whole build phase with the scripted model against a **local bare repository** fixture and a real Podman sandbox: Dev's scripted tool calls edit a file and a test, QA's scripted calls run `node --test`, the branch lands in the bare repository and `git log` there shows the commit. No Gemini in any default test.
- A live run with Gemini is done by the orchestrator, not by you.
- The database rules, live-call rules and message board of the earlier docs apply.
