# Business, Authenticity and Design workflow

Adapted from the `diabalsadi/app-pipeline` method (OP business documentation and OP Authenticity). It runs **before the Architect** and every step ends at a founder approval.

## Added after the first version

- **Multi-round interview:** the Interview agent reports a confidence (0 to 100) after each round and keeps asking until it is 90 or more, the founder continues (`POST /runs/:id/answers` with `done: true`), or 8 rounds have passed. The answers accumulate and are re-read every round.
- **Researcher** (after the Interview, only when a `TAVILY_API_KEY` is set): searches the web for what the interview left open, reports with sources checked against what the searches really returned (an invented link is removed), and the report is approved like the other documents (kind `research`). Without a key the stage is not added and the run says why.
- **Design screens:** the Design agent also draws each screen as HTML. The HTML is made inert (no scripts, handlers, external loads) before it is stored, and shown in a sandboxed iframe; the approved screens are kept on the design document (`project_docs.screens`).
- **Resume:** `POST /runs/:id/resume` continues a failed or cancelled run where it stopped (the foundation step, the Architect, back to a gate, or Dev again from the approved plan), instead of starting a new run.
- **Chat:** web search is off unless the user allows it for a message; a chat answer can be saved to a project's memory only on the user's choice.

## When it runs

- **A project's first run** (no approved documents): Interview, then Business, Authenticity, Design.
- **Later runs:** a triage call (small, medium, large) decides which of the three documents to refresh. A small change refreshes none. A failed triage never blocks a run. Missing documents are always added.
- The decision and its reason are stored in `artifacts.foundation` and shown on the run page.

## Steps and gates

1. **Interview** (first run only): the agent reads the uploads, the repository (read-only tools in a short sandbox) and earlier answers, and asks only about gaps (at most 6 questions). The founder answers (any question may be "I don't know"): `POST /runs/:id/answers`.
2. **Business, Authenticity, Design:** each is drafted from the repository, the uploads, the answers and the documents approved before it. The run waits at a *review* gate: approve (`POST /runs/:id/approve`, the document becomes the project's current version in `project_docs`) or send back with a reason (`POST /runs/:id/reject`, the same agent rewrites it seeing the old draft and the reason).
3. **Authenticity gate:** the model scores 16 dimensions (0 generic, 1 assumed, 2 evidenced). The pass rules are computed in code (`pipeline/foundation-flow.ts`): no 0, average at least 1.5 of 2, the critical four (Audience, Culture & Values, Language & Script, Trust & Compliance) at 2, generic test resolved. A score of 2 without a stated source counts as 1; 3 is never claimed automatically. A draft that does not pass gets one round of follow-up questions about its weakest dimensions, then goes to the founder with the failing rules shown. Approval is the signature, so the founder may approve a draft that does not pass.
4. The approved Authenticity document also creates the project's persona ("<Project> (from authenticity)") and makes it the project's default.

## What the other agents see

Architect, Dev, QA and Review get the approved documents as one delimited, bounded `<project_foundation>` block (prompt layer "4 · Project foundation"). Review reports `foundationCheck`: pass, drift (a drift means changes requested) or profile change needed. Uploads are *not* put in those prompts: they feed the foundation agents and are searchable in chat and the Architect's graph search (Artifact nodes with no run).

## Data

- `project_docs`: uploads and the three foundation documents (one row per kind per project, versioned). Deleting a project deletes them and their graph nodes.
- Run state: `runs.artifacts.foundation` (`FoundationState`), exposed as `RunDetail.foundation`.
- Model calls are counted in `token_usage` with source `foundation`.

## Uploads

`POST /projects/:id/documents` with `{ name, contentBase64 }` (JSON, up to a 5 MB file; only that route has the larger body limit, see `foundation/upload-body.ts`). Types: md, markdown, txt, csv, json, pdf, docx. The extension and the file signature are checked; a docx is refused when its central directory declares more than 50 MB unpacked, a PDF with more than 300 pages; text is capped at 200,000 characters; at most 30 uploads per project.

## Known limits (`shortcut:` comments in the code)

- Each foundation agent opens its own short repository clone.
- Approval and storing the approved document are two writes, not one transaction.
- Document text is untrusted: it is always passed to a model inside a delimited data block, never executed or used as a path.

## Engineering standards (how Dev writes code)

`backend/standards/` holds the rules Dev and Review are given: `general.md` always (the 9 rules), plus `frontend.md` (Next.js, TypeScript, Tailwind), `backend.md` (NestJS, TypeScript, Zod) and `mobile.md` (Expo) when the request or plan touches that stack (`pipeline/standards.ts`).

After every Dev attempt the pipeline measures the change before QA sees it (`pipeline/standards-check.ts`, `standards-gate.ts`): component files over 150 lines, other files over 300, functions over 40 lines, hex colors outside the design tokens, `console.log`, secrets in code, request input without a validation library, tests with no assertion that can fail, 30 or more new lines with no test file, images without `alt`, clickable `<div>`s, JavaScript in a new codebase, missing `lint`/`typecheck`/`test` scripts, and a failing `npm run lint` or `typecheck`. Any finding sends the work back to Dev with the reasons; two send-backs end the run with the reasons.

To change a rule, edit the markdown (what the model is told) and the limits in `LIMITS` (what is enforced).

## Live preview and live edits (chat page, local-folder projects)

**Live preview** (`backend/src/preview/`): Start in the chat runs the project's dev server on this machine and shows it in a frame (desktop or phone, reload, open in a tab); an Expo app also shows a QR code for Expo Go. It starts only on a click, runs only dev servers built from known tools (`preview-plan.ts`), with a scrubbed environment, on localhost, and installs dependencies with `--ignore-scripts`.

**Live edit** (`backend/src/live-edit/`): describe one change and the model edits the project's files while the app reloads; each file write is reported with its diff. It needs a clean git folder. The model can only read, list, search and write files, through `FolderSession`, which keeps every path inside the folder (no `..`, absolute paths or symlinks) and off git, `.env`, dependencies and workflow files, and allows at most 8 files per edit. The engineering standards check runs on the result (only problems the edit adds are blamed on it); a failure is sent back once, then the edit is restored exactly. A good edit is committed on its own, so **Undo** is a revert commit, allowed only while it is still the latest commit. A request that is too big becomes a run.
