/**
 * What a project's live preview may run, decided from its package.json files. Nothing here starts anything. The command comes from a fixed
 * list of dev servers: a `dev` or `start` script written by a model is only run when it is built from known tools and has none of the shell
 * constructs that chain in something else (pipes, redirects, command substitution, background jobs).
 */
export interface ProcessPlan {
  name: 'web' | 'api';
  /** Relative to the project folder; '.' is the root. */
  dir: string;
  command: string[];
  /** The command as one line, shown to the user before it runs. */
  display: string;
  /** The port the process is told to listen on and that is waited for (absent for `api`: it uses its own default). */
  port?: number;
}
export interface PreviewPlan {
  kind: 'web' | 'expo';
  processes: ProcessPlan[];
}
export type PlanResult = { ok: true; plan: PreviewPlan } | { ok: false; reason: string };

interface Pkg {
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}
export interface PlanInput {
  /** The text of `<dir>/package.json`, or null when there is none. */
  read: (dir: string) => string | null;
  port: number;
}

const DEV_TOOLS = /^(vite|next|nuxt|astro|expo|react-scripts|webpack|webpack-dev-server|parcel|node|nodemon|tsx|ts-node|nest|concurrently|npm|npx|npm-run-all|run-p|run-s|serve|http-server|live-server)$/;
const CHAINING = /[;|`><\n\r]|\$\(|(?<!&)&(?!&)/;
const DIRS = ['client', 'web', 'frontend', 'app', 'mobile', '.'];

/** The first word of each `&&` step must be a known dev tool (after leading VAR=value assignments), and nothing may chain or redirect. */
export function isAllowedScript(script: string): boolean {
  if (!script.trim() || CHAINING.test(script)) return false;
  return script.split('&&').every((step) => {
    const words = step.trim().split(/\s+/);
    while (words[0] && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) words.shift();
    return DEV_TOOLS.test(words[0] ?? '');
  });
}

function parse(text: string | null): Pkg | null {
  try {
    return text ? (JSON.parse(text) as Pkg) : null;
  } catch {
    return null;
  }
}

/** Flags that make a known dev server listen on the chosen port, on this machine only. Unknown tools read PORT from the environment. */
function portFlags(script: string, port: number): string[] {
  const tool = script.trim().split(/\s+/).find((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w));
  if (tool === 'vite') return ['--port', String(port), '--host', '127.0.0.1', '--strictPort'];
  if (tool === 'next') return ['-p', String(port), '-H', '127.0.0.1'];
  return [];
}

export function planPreview({ read, port }: PlanInput): PlanResult {
  let blocked: string | null = null;
  for (const dir of DIRS) {
    const pkg = parse(read(dir));
    if (!pkg) continue;
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    if ('expo' in deps) {
      const command = ['npx', 'expo', 'start', '--web', '--port', String(port)];
      return { ok: true, plan: { kind: 'expo', processes: [{ name: 'web', dir, command, display: command.join(' '), port }] } };
    }
    for (const name of ['dev', 'start']) {
      const script = pkg.scripts?.[name];
      if (!script) continue;
      if (!isAllowedScript(script)) {
        blocked = `The ${name} script in ${dir === '.' ? 'package.json' : `${dir}/package.json`} uses a command the preview does not run ("${script.slice(0, 80)}").`;
        continue;
      }
      const flags = portFlags(script, port);
      const command = ['npm', 'run', name, ...(flags.length ? ['--', ...flags] : [])];
      const processes: ProcessPlan[] = [{ name: 'web', dir, command, display: command.join(' '), port }];
      // a web app in a subfolder usually talks to a server at the root: start that too, with its own defaults
      const root = parse(read('.'));
      const api = dir !== '.' && root?.scripts?.start && isAllowedScript(root.scripts.start) ? ['npm', 'run', 'start'] : null;
      if (api) processes.push({ name: 'api', dir: '.', command: api, display: api.join(' ') });
      return { ok: true, plan: { kind: 'web', processes } };
    }
  }
  return { ok: false, reason: blocked ?? 'No dev server found: the project needs a package.json with a dev or start script (or an Expo app).' };
}
