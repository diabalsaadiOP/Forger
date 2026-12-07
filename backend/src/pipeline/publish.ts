import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HostGit } from '../sandbox/host-git.js';
import { inspectPatch } from './patch-guard.js';

export const NO_TOKEN_NOTICE = 'Not pushed: no repository token is set for this project.';
const AVAILABLE = 'The patch is available to download.';
const AUTHOR = { name: 'Forger', email: 'forger@localhost' };

export interface PublishInput {
  git: HostGit;
  /** Stored project value or https URL. */
  repoUrl: string;
  /** Only ever reaches host-side git through its environment. */
  token: string | null;
  branch: string;
  /** The commit the sandbox cloned: the branch starts there when it is still in the clone. */
  baseCommit?: string;
  /** The real diff, copied out of the sandbox as data. */
  patch: string;
  truncated: boolean;
  runId: string;
}

/** `pushed: true` only after `git push` succeeded. `notice` says why nothing was pushed. */
export type PublishOutcome = { pushed: true; notice: null } | { pushed: false; notice: string };

const notPushed = (notice: string): PublishOutcome => ({ pushed: false, notice });

/** A fixed vocabulary: git's own message is never shown, so no credential can ride along in it. */
function pushFailureReason(e: unknown): string {
  const m = e instanceof Error ? e.message : '';
  if (/authenticat|401|403|denied|permission|credential/i.test(m)) return 'authentication failed';
  if (/reject|non-fast-forward|protected|hook declined|already exists/i.test(m)) return 'the remote rejected the branch';
  return 'the remote could not be reached';
}

/**
 * Applies the sandbox patch on the host (fresh clone, hooks disabled, `git apply --check` first) onto `forger/<run-id>`,
 * commits it and pushes it. Refuses dangerous patches before anything touches the network.
 */
export async function publishBranch(i: PublishInput): Promise<PublishOutcome> {
  if (i.truncated) return notPushed('Not pushed: the patch is larger than 2 MB and was truncated. The truncated patch is available to download.');
  const refused = inspectPatch(i.patch);
  if (refused) return notPushed(`Not pushed: the change was refused (${refused}). ${AVAILABLE}`);
  if (!i.token) return notPushed(NO_TOKEN_NOTICE);

  const dir = await mkdtemp(join(tmpdir(), 'forger-publish-'));
  try {
    await i.git.clone(i.repoUrl, dir, { token: i.token });
    await i.git.createBranch(dir, i.branch, i.baseCommit).catch(() => i.git.createBranch(dir, i.branch));
    try {
      await i.git.applyPatch(dir, i.patch);
    } catch {
      return notPushed(`Not pushed: the patch no longer applies to the repository. ${AVAILABLE}`);
    }
    const sha = await i.git.commitAll(dir, `forger: ${i.runId}`, AUTHOR);
    if (!sha) return notPushed(`Not pushed: the change produced no commit. ${AVAILABLE}`);
    await i.git.push(dir, i.branch, { token: i.token });
    return { pushed: true, notice: null };
  } catch (e) {
    return notPushed(`Not pushed: the push failed (${pushFailureReason(e)}). ${AVAILABLE}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
