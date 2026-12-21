// Screens are drawn by a model, so their HTML is untrusted. The browser shows each one in a sandboxed iframe with a strict CSP (frontend),
// and this makes the HTML inert before it is stored: no scripts, no embedded content, no external loads, no event handlers.

export const MAX_SCREENS = 6;
export const MAX_SCREEN_BYTES = 40_000;

const DROP_BLOCKS = /<(script|style\b[^>]*\bsrc|iframe|object|embed|applet|noscript|template)\b[\s\S]*?<\/\1\s*>/gi;
// Form CONTROLS are kept: a mockup needs its inputs and buttons, and in a sandboxed iframe (no scripts, no `allow-forms`) they cannot submit
// anything. The <form> element itself and every action attribute are removed.
const DROP_TAGS = /<\/?(script|iframe|object|embed|applet|link|base|meta|frame|frameset|form|svg:script)\b[^>]*>/gi;
const EVENT_ATTRS = /\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi;
const SCRIPT_URLS = /\s+(href|src|xlink:href|action|formaction|srcset|poster|background)\s*=\s*("|')?\s*(javascript|data:text\/html|vbscript)[^"'>\s]*("|')?/gi;
const EXTERNAL_ATTR = /\s+(src|srcset|poster|background|action|formaction|formmethod|formtarget|autofocus)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi;
const BOOLEAN_ATTRS = /\s+(autofocus|autoplay)(?=[\s>/=])/gi; // a mockup must not steal focus from the page around it
const CSS_EXTERNAL = /(@import[^;]*;?)|url\(\s*(['"]?)(?!data:image\/)[^)]*\2\s*\)/gi;
const CSS_EXPRESSION = /expression\s*\(|behavior\s*:|-moz-binding\s*:/gi;

/** Inert HTML for one screen, or undefined when nothing usable is left. A form control is replaced by nothing: a mockup shows, it does not submit. */
export function safeMockup(html: string): string | undefined {
  let out = html.replace(/\0/g, '').slice(0, MAX_SCREEN_BYTES * 2);
  // repeat until stable: removing a tag can join the pieces around it into a new one
  for (let i = 0; i < 3; i++) {
    const before = out;
    out = out.replace(DROP_BLOCKS, '').replace(DROP_TAGS, '').replace(EVENT_ATTRS, '').replace(SCRIPT_URLS, '').replace(EXTERNAL_ATTR, '').replace(BOOLEAN_ATTRS, '').replace(CSS_EXTERNAL, '').replace(CSS_EXPRESSION, '');
    if (out === before) break;
  }
  out = out.trim().slice(0, MAX_SCREEN_BYTES);
  if (!/<\w/.test(out) || out.replace(/<[^>]*>/g, '').trim().length < 3) return undefined;
  return out;
}

export type Mockup = { name: string; html: string };

/** At most MAX_SCREENS screens with a name and inert HTML; a screen that is empty after cleaning is dropped. */
export function safeScreens(screens: { name: string; html: string }[]): Mockup[] {
  return screens
    .slice(0, MAX_SCREENS)
    .flatMap((s) => {
      const html = safeMockup(s.html);
      return html ? [{ name: Array.from(s.name.replace(/[<>]/g, '')).filter((c) => c.charCodeAt(0) >= 32).join('').trim().slice(0, 60) || 'Screen', html }] : [];
    });
}
