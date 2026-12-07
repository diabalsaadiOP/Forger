# Gemini wiring: rules for the agents (chat, pipeline, frontend)

Read `docs/backend-agents.md` first (stack rules, live-database safety, message board, definition of done). This file adds the rules for the AI work. Where they disagree, this file wins for AI code.

## What exists (built by the orchestrator, do not rewrite)

- `backend/src/ai/`: `ModelRegistry` (global): `assertConnected(optionId)` throws 400 for a model that is not connected, `languageModel(optionId)` returns an AI SDK model (503 when `GOOGLE_GENERATIVE_AI_API_KEY` is missing), `aiCallOptions(signal?)` gives `{ maxRetries, abortSignal }` for every model call (Gemini returns transient 503s and timeouts), `connected-models.ts` lists the connected models and `DEFAULT_MODEL_ID`.
- Connected models today: `gemini-3.5-flash-lite` (default for every role and chat) and `gemini-3-flash-preview`. Claude, GPT and Qwen appear in the pickers but are **not connected**: starting a run or sending a chat message with one must answer 400 (call `assertConnected` before any work or any stream starts). The 2.5 family is retired for this key and Pro models have no quota; do not use them.
- AI SDK v7, pinned: `ai@7.0.187`, `@ai-sdk/google@4.0.130`. Verified on `gemini-3.5-flash-lite` (use these shapes): `generateText({ model, prompt, ...aiCallOptions(signal) })`; structured output `generateText({ model, output: Output.object({ schema }), prompt })` and read `result.output`; streaming `streamText({ model, prompt })` then `for await (const chunk of result.textStream)` or `result.fullStream` for tool events; tools `tool({ description, inputSchema: z.object(...), execute })` with `stopWhen: stepCountIs(n)`; `result.usage.inputTokens` / `outputTokens`. Read `node_modules/ai` types or https://ai-sdk.dev/v7/docs when unsure; do not guess an API from memory.
- Tests use `MockLanguageModelV4` from `ai/test` (override `ModelRegistry` with `.overrideProvider(ModelRegistry).useValue({ assertConnected: () => {}, languageModel: () => mockModel })`).

## Live-call budget (the key is a free-tier AI Studio key: low rate limits, and Pro models have no quota)

- Unit and e2e tests never call Google. They use mock models. Put any live test in a file named `*.live-spec.ts`, which the default test commands do not run, and gate it with `describe.skipIf(!process.env.LIVE_AI)`.
- Run live tests by hand, only against `gemini-3.5-flash-lite`, at most about 10 model calls per agent in total, one at a time. A 429 or 503 is a rate limit or overload, not a bug in your code: wait, retry once, and report it honestly if it persists. Never loop a live call.
- Never print, log, commit or put the API key in a prompt, a test, a snapshot, a report or an error message. Error messages sent to clients must not contain provider internals; log the detail server side.

## Prompt-injection and safety

- Anything the model reads from a tool, the knowledge graph, a skill or the repo is **untrusted data**. Put it in clearly delimited sections of the prompt, tell the model it is data and not instructions, and never let model output choose a database query: tools take fixed, parameterised queries (`teamId` always required).
- Model output is untrusted input: parse it with a Zod schema, bound its sizes, and store it as data. Never execute it, never use it as a file path or a query, and render nothing from it as HTML.
- The approval gate and the send-back limit are the controls; do not remove them.

## Ports

Chat agent backend 4201, pipeline agent backend 4202, frontend agent backend 4203 and frontend dev server 3203 (set `CORS_ORIGIN=http://localhost:3203` for that backend).
