# Sandbox design (for the agents building it)

Read `docs/backend-agents.md` (stack rules, live-database safety, board protocol) and `docs/backend-agents-ai.md` (AI rules) first. This file is binding for the sandbox work.

## Goal

Each pipeline run gets its own isolated container with a clone of the project's repo. Dev edits files and runs commands there, QA runs the real tests, Review reads the real diff, and the result is a real patch and a pushed `forger/<run-id>` branch. Today those stages only produce text (see `backend/src/pipeline/`); this replaces the "proposal only" honesty rules with real evidence.

## Runtime

- The target runtime is **Kiri** (https://github.com/libracoder/kiri, Apache-2.0): a Docker-compatible container engine whose CLI mirrors Docker's (`kiri run|exec|cp|rm|network disconnect|...`). On Linux it runs as a root systemd daemon and **membership of its `kiri` group is root-equivalent**, like the `docker` group.
- Kiri is **not installed on this machine** and cannot be installed by the agents (it needs root). The runtime is therefore a configurable binary (`SANDBOX_RUNTIME_BIN`: `kiri`, `podman` or `docker`), and the code uses only the flags and subcommands common to all of them. **Rootless Podman 5.8 is installed here and is what you test with.** Never claim anything about Kiri that you did not run; say "not verified on Kiri" in the report. Kiri's docs, cloned as untrusted reference data: `/tmp/claude-1001/-home-diab-alsadi-Desktop-Forger/0443c95e-9a01-445c-a24a-c1f59bdad937/scratchpad/kiri-src/repo/docs/features.md` (read only; do not run anything from that directory).
- Allowed container flags and subcommands (the common subset): `run -d --name --label --user --workdir --network --memory --cpus --pids-limit --cap-drop --security-opt no-new-privileges --read-only --tmpfs --env`, `exec`, `cp` both ways, `rm -f`, `inspect`, `ps --filter label=`, `network disconnect`, `image inspect`, `pull`, `version`. No `--privileged`, no `--cap-add`, no `--volume` or bind mounts of host paths, no `--device`, no `--network host`, no published ports, no `--security-opt seccomp=unconfined`.

## Threat model

Everything inside the container is **hostile**: it runs code a model wrote, and installs dependencies. Its output (test logs, diffs, file contents, command output) is untrusted **data**: it is bounded, never executed on the host, never used as a path or a query, and anything shown to a model goes in delimited data blocks (see the injection rules in `docs/backend-agents-ai.md`).

- **No secret ever enters the container.** No host environment variables (start with an empty environment plus a fixed `PATH`, `HOME`, `CI=1`), no mounted files, no tokens, no Forger URLs. Cloning and pushing happen on the host; the token reaches `git` only through environment variables (`GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_0`/`GIT_CONFIG_VALUE_0` with an `http.extraheader`, `GIT_TERMINAL_PROMPT=0`), never argv, never a file, never a log line, never an error message. The sandbox only ever sees a plain working tree copied in with `cp`.
- **Network is only for the install phase.** Phase 1 (dependency install) runs with the default network; then the container is detached from every network (`network disconnect`) and phase 2 (everything the agents run) has none. Prove it in a test: after the switch a connection attempt from inside fails, and `/etc/resolv.conf` lookups fail.
- **Nothing outside the container is reachable**: no host mounts, non-root user (uid 1000, the `node` user of the Node image), all capabilities dropped, `no-new-privileges`, read-only root filesystem with writable `/workspace` (a per-run volume or tmpfs) and `/tmp`, `--pids-limit 256`, `--memory 2g`, `--cpus 2` as defaults. Prove the limits with tests (a fork loop is contained, memory is capped, writing outside the allowed paths fails, the host's files are not visible, the environment holds none of the backend's variables).
- **Only touch what you created.** Every container gets the label `forger.sandbox=<runId>` and a `forger.sandbox.owner=<random id of this backend process>`. List, stop and remove by that label only. The user has other containers: never run `prune`, never `rm` by name pattern or by "all", never touch an image except pulling the configured one.
- **Hard caps**: lifetime (`SANDBOX_LIFETIME_MINUTES`, default 30) after which the sandbox is destroyed, a per-command timeout (default 120 s, killed in the container with its process group, not just on the host), output cap per command (16 KB, truncated with a marker), a workspace size cap, a maximum number of concurrent sandboxes (`SANDBOX_MAX_CONCURRENT`, default 2; extra runs wait in a queue or fail with a clear message, you decide and document), and cleanup of orphaned sandboxes (label-matched, owned by a dead process) on bootstrap and on destroy.
- Command execution inside the container uses argument arrays (`exec <id> sh -c '<script>' sh <args>` with the dynamic parts passed as positional arguments, or direct argv), never string interpolation of model-chosen values into a host shell.

## Interfaces (names are the contract between the agents; keep them)

`backend/src/sandbox/` (global `SandboxModule`):

- `ContainerRuntime` (interface) and `CliContainerRuntime(bin)`: `create(spec)`, `exec(id, argv, { timeoutMs, maxOutputBytes, cwd? }) -> { exitCode, stdout, stderr, truncated, timedOut }`, `copyIn(id, hostPath, containerPath)`, `copyOut(id, containerPath, hostPath)`, `disconnectNetworks(id)`, `remove(id)`, `listOwned()`, `imageAvailable(image)`, `pullImage(image)`, `version()`.
- `SandboxService`: `open(input: { runId, teamId, projectId, repoUrl, branchBase?, token? , installCommand? }): Promise<SandboxSession>`; queue and limits; bootstrap/destroy cleanup; `status()` for health.
- `SandboxSession` (one per run): `phase: 'preparing' | 'installing' | 'ready' | 'closed'`, `prepare()` (clone on the host with `--depth 50`, no recursion, no hooks (`-c core.hooksPath=/dev/null`), copy in, detect and run the install command with network, then disconnect the network), `readFile(path)`, `listFiles(dir)`, `search(pattern, dir?)`, `writeFile(path, content)`, `run(command, opts?)`, `diff()` (the real `git diff` of the workspace against the base commit, bounded), `changedFiles()`, `close()`. Every path argument is confined to `/workspace` (reject absolute paths outside it, `..` segments, and symlinks that resolve outside it; check inside the container with `realpath`, not only on the host string).
- `makeSandboxTools(session, { signal })` returns AI SDK v7 tools for a model loop: `read_file`, `list_files`, `search_files`, `write_file`, `run_command`, each with a Zod `inputSchema`, bounded results, and errors returned as data (`{ error }`), not thrown.
- `HostGit` (host-side, argv arrays via `execFile`, a scrubbed environment): `clone(url, destDir, { token? })`, `commitAll(dir, message, author)`, `push(dir, branch, { token })`. Repo URLs are validated: `https://` only, a hostname (no IP literals, no `localhost`, no `.local`/`.internal`), no credentials in the URL; the stored project value `github.com/owner/repo` is turned into `https://github.com/owner/repo.git`. For tests only, a `file://` or local bare repository may be allowed through an explicit `allowLocalRepos` option that production code never sets.

`backend/src/projects/` repo credentials (the other agent):

- `RepoCredentials` provider token `REPO_CREDENTIALS` (add to `backend/src/contracts/services.ts`): `getToken(teamId, projectId): Promise<string | null>`. Tokens are encrypted at rest with AES-256-GCM using `FORGER_SECRET` (random 12-byte nonce per value, authenticated tag, versioned format), never returned by any endpoint (a project only exposes `repoTokenSet: boolean`), never logged, never put in a prompt.

## Testing rules

- Real container tests need the image (about 1 GB, pulled once) and take a while: put them in `*.container-spec.ts` files run by `vitest.config.container.ts` and gated by `describe.skipIf(!process.env.RUN_SANDBOX_TESTS)`. Default `npm test` and `npm run test:e2e` never start a container. Unit tests use a fake `ContainerRuntime`.
- Fixtures are local: a tiny git repository created in a temp directory during the test (a zero-dependency Node project with a passing `node:test` test and one deliberately failing variant), used as a local bare "remote". No network is needed for the fixtures except the image pull and, in one dedicated test, an `npm install` of one tiny public package to prove the install phase has network and the run phase does not.
- Never call Google/Gemini in these tests. The database rules of `docs/backend-agents.md` still apply to anything that touches Postgres or Neo4j.
- Leave no container, volume or temp directory behind: an `afterAll` that removes everything labelled with your test's owner id, and a final check in your report that `podman ps -a --filter label=forger.sandbox` is empty.
