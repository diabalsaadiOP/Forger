import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** The engineering standards (backend/standards/*.md) Dev and Review are given: the general rules always, plus the stack the work is in. */
export type StandardsKind = 'general' | 'frontend' | 'backend' | 'mobile';

const dir = () => resolve(process.env.FORGER_STANDARDS_DIR ?? join(process.cwd(), 'standards'));
const cache = new Map<string, string>();

function load(kind: StandardsKind): string {
  const key = `${dir()}/${kind}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  let text = '';
  try {
    text = readFileSync(join(dir(), `${kind}.md`), 'utf8').trim();
  } catch {
    // a missing file is an empty standard: the run still works, only without that guidance
  }
  cache.set(key, text);
  return text;
}

const MOBILE = /\b(react native|expo|ios|android|mobile app|flutter|app store|play store)\b/i;
const FRONTEND = /\b(web ?site|web app|webpage|page|screen|ui|dashboard|react|next\.?js|frontend|interface|css|tailwind|component|\.tsx|\.jsx)\b/i;
const BACKEND = /\b(api|backend|server|endpoint|database|rest|nest(js)?|express|auth|controller|service|migration|\.entity)\b/i;

/** Which stacks a piece of work touches, from its request and plan text (not from the long approved documents, which mention everything). */
export function stacksOf(text: string): StandardsKind[] {
  return (['frontend', 'backend', 'mobile'] as const).filter((k) => (k === 'mobile' ? MOBILE : k === 'frontend' ? FRONTEND : BACKEND).test(text));
}

/** The standards text for this work, and the names of the documents used (shown on the run). Empty when no standards files exist. */
export function standardsFor(text: string): { text: string; names: StandardsKind[] } {
  const names = (['general', ...stacksOf(text)] as StandardsKind[]).filter((k) => load(k));
  return { text: names.map(load).join('\n\n'), names };
}
