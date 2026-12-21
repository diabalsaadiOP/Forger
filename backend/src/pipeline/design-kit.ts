// The look of every drawn screen comes from code, not from the model. The Design agent decides the design TOKENS (colors, type style,
// radius, density, direction); this file validates them (including contrast), turns them into one stylesheet with a fixed set of components,
// and wraps the markup a model writes into a complete, responsive HTML document. A small model that writes only markup with these classes
// produces consistent, readable screens; a model that invents its own CSS produces the thin, broken ones this replaces.

export type FontStyle = 'sans' | 'serif' | 'rounded' | 'mono';
export type DesignTokens = {
  direction: 'ltr' | 'rtl';
  lang: string;
  brandName: string;
  colors: Record<'bg' | 'surface' | 'text' | 'muted' | 'primary' | 'onPrimary' | 'accent' | 'border' | 'ok' | 'warn' | 'bad' | 'info', string>;
  fontStyle: FontStyle;
  radius: number;
  density: 'compact' | 'comfortable' | 'spacious';
};

export const DEFAULT_TOKENS: DesignTokens = {
  direction: 'ltr',
  lang: 'en',
  brandName: 'Product',
  colors: { bg: '#f6f7f9', surface: '#ffffff', text: '#1b2430', muted: '#5b6675', primary: '#2457d6', onPrimary: '#ffffff', accent: '#0f8a7e', border: '#d9dee6', ok: '#1b7f4b', warn: '#a35d00', bad: '#b3261e', info: '#1d62b8' },
  fontStyle: 'sans',
  radius: 8,
  density: 'comfortable',
};

// --- color math ---
const HEX = /^#[0-9a-f]{6}$/i;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const toRgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const toHex = (rgb: number[]) => `#${rgb.map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('')}`;
const channel = (v: number) => {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
export const luminance = (hex: string) => {
  const [r, g, b] = toRgb(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};
/** WCAG contrast ratio, 1 to 21. */
export const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};
export const mix = (a: string, b: string, t: number) => toHex(toRgb(a).map((v, i) => v + (toRgb(b)[i]! - v) * t));
/** `fg` moved toward black or white (whichever helps) until it reaches `min` contrast on `bg`. */
export function ensureContrast(fg: string, bg: string, min: number): string {
  if (contrast(fg, bg) >= min) return fg;
  const target = luminance(bg) > 0.4 ? '#000000' : '#ffffff';
  for (let t = 0.1; t <= 1.0001; t += 0.1) {
    const c = mix(fg, target, t);
    if (contrast(c, bg) >= min) return c;
  }
  return target;
}
const bestOn = (bg: string) => (contrast('#ffffff', bg) >= contrast('#111111', bg) ? '#ffffff' : '#111111');

const hex = (v: unknown, fallback: string) => (typeof v === 'string' && HEX.test(v.trim()) ? v.trim().toLowerCase() : fallback);
const word = (v: unknown, max: number, fallback: string) => (typeof v === 'string' && v.trim() ? v.replace(/[<>&"'`\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) : fallback);

/**
 * Tokens from whatever the model returned: anything missing or malformed becomes the default, and the colors are corrected so the screens are
 * readable whatever the model chose: text 7:1 is not needed, but 4.5:1 (WCAG AA) is guaranteed for text, muted text, the primary button label,
 * and the status colors on the surface.
 */
export function normalizeTokens(raw: unknown): DesignTokens {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const c = (r.colors && typeof r.colors === 'object' ? r.colors : {}) as Record<string, unknown>;
  const d = DEFAULT_TOKENS.colors;
  const bg = hex(c.bg, d.bg);
  const surface = hex(c.surface, d.surface);
  const primary = hex(c.primary, d.primary);
  const colors = {
    bg,
    surface,
    text: ensureContrast(hex(c.text, d.text), bg, 7), // body text on the page background, and below it on the surface
    muted: ensureContrast(hex(c.muted, d.muted), surface, 4.5),
    primary,
    onPrimary: contrast(hex(c.onPrimary, bestOn(primary)), primary) >= 4.5 ? hex(c.onPrimary, bestOn(primary)) : bestOn(primary),
    accent: hex(c.accent, d.accent),
    border: hex(c.border, d.border),
    ok: ensureContrast(hex(c.ok, d.ok), surface, 4.5),
    warn: ensureContrast(hex(c.warn, d.warn), surface, 4.5),
    bad: ensureContrast(hex(c.bad, d.bad), surface, 4.5),
    info: ensureContrast(hex(c.info, d.info), surface, 4.5),
  };
  colors.text = ensureContrast(colors.text, surface, 7);
  const direction = r.direction === 'rtl' ? 'rtl' : 'ltr';
  const lang = typeof r.lang === 'string' && /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(r.lang) ? r.lang : direction === 'rtl' ? 'ar' : 'en';
  return {
    direction,
    lang,
    brandName: word(r.brandName, 40, DEFAULT_TOKENS.brandName),
    colors,
    fontStyle: (['sans', 'serif', 'rounded', 'mono'] as const).find((f) => f === r.fontStyle) ?? 'sans',
    radius: typeof r.radius === 'number' && Number.isFinite(r.radius) ? clamp(Math.round(r.radius), 0, 24) : DEFAULT_TOKENS.radius,
    density: (['compact', 'comfortable', 'spacious'] as const).find((x) => x === r.density) ?? 'comfortable',
  };
}

const FONT_STACKS: Record<FontStyle, string> = {
  sans: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  serif: 'Georgia, "Iowan Old Style", "Times New Roman", serif',
  rounded: 'ui-rounded, "SF Pro Rounded", "Segoe UI", system-ui, sans-serif',
  mono: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
};
const ARABIC = '"Segoe UI", Tahoma, "Noto Naskh Arabic", "Noto Sans Arabic", "Geeza Pro", Arial, sans-serif';
const SPACE = { compact: 6, comfortable: 10, spacious: 14 } as const;

/** The whole stylesheet of a screen: variables from the tokens, then the fixed component set (logical properties, so right-to-left just works). */
export function kitCss(t: DesignTokens): string {
  const c = t.colors;
  const s = SPACE[t.density];
  const font = t.direction === 'rtl' ? ARABIC : FONT_STACKS[t.fontStyle];
  const soft = (hexColor: string) => mix(hexColor, c.surface, 0.88);
  return `
:root{--bg:${c.bg};--surface:${c.surface};--surface2:${mix(c.surface, c.bg, 0.5)};--text:${c.text};--muted:${c.muted};--primary:${c.primary};--on-primary:${c.onPrimary};--accent:${c.accent};--border:${c.border};--ok:${c.ok};--warn:${c.warn};--bad:${c.bad};--info:${c.info};--ok-soft:${soft(c.ok)};--warn-soft:${soft(c.warn)};--bad-soft:${soft(c.bad)};--info-soft:${soft(c.info)};--primary-soft:${soft(c.primary)};--r:${t.radius}px;--s:${s}px;--font:${font}}
*{box-sizing:border-box}html,body{margin:0}body{background:var(--bg);color:var(--text);font:15px/1.5 var(--font);-webkit-font-smoothing:antialiased}
h1,h2,h3,p{margin:0}a{color:var(--primary);text-decoration:none}
.app{display:grid;grid-template-columns:232px 1fr;min-height:100vh}
.sidebar{background:var(--surface);border-inline-end:1px solid var(--border);padding:calc(var(--s)*2);display:flex;flex-direction:column;gap:var(--s)}
.brand{display:flex;align-items:center;gap:var(--s);font-weight:700;font-size:17px;padding:var(--s);margin-block-end:var(--s)}
.brand .logo{width:30px;height:30px;border-radius:var(--r);background:var(--primary);color:var(--on-primary);display:grid;place-items:center;font-weight:700}
.nav{display:flex;flex-direction:column;gap:2px}.nav a{display:flex;align-items:center;gap:var(--s);padding:calc(var(--s)*.9) calc(var(--s)*1.2);border-radius:var(--r);color:var(--muted);font-weight:500}
.nav a[aria-current="page"]{background:var(--primary-soft);color:var(--primary);font-weight:700}
.sidebar .spacer{flex:1}
.main{display:flex;flex-direction:column;min-width:0}
.topbar{display:flex;align-items:center;justify-content:space-between;gap:calc(var(--s)*2);padding:calc(var(--s)*1.4) calc(var(--s)*3);background:var(--surface);border-block-end:1px solid var(--border)}
.content{padding:calc(var(--s)*3);display:flex;flex-direction:column;gap:calc(var(--s)*2.4);max-width:1180px;width:100%}
.page-header{display:flex;align-items:flex-start;justify-content:space-between;gap:calc(var(--s)*2);flex-wrap:wrap}
.h1{font-size:26px;line-height:1.2;font-weight:700;letter-spacing:-.01em}.h2{font-size:18px;font-weight:700}.h3{font-size:15px;font-weight:700}
.muted{color:var(--muted)}.small{font-size:13px}
.stack{display:flex;flex-direction:column;gap:calc(var(--s)*1.4)}.row{display:flex;align-items:center;gap:var(--s);flex-wrap:wrap}.between{justify-content:space-between}.grow{flex:1}
.grid{display:grid;gap:calc(var(--s)*1.8)}.cols-2{grid-template-columns:repeat(2,minmax(0,1fr))}.cols-3{grid-template-columns:repeat(3,minmax(0,1fr))}.cols-4{grid-template-columns:repeat(4,minmax(0,1fr))}
.card{background:var(--surface);border:1px solid var(--border);border-radius:calc(var(--r)*1.4);padding:calc(var(--s)*2.2);display:flex;flex-direction:column;gap:calc(var(--s)*1.4)}
.card-title{font-weight:700;font-size:15px}.card.flush{padding:0;gap:0;overflow:hidden}.card.flush>.card-title{padding:calc(var(--s)*1.6) calc(var(--s)*2.2);border-block-end:1px solid var(--border)}
.stat{display:flex;flex-direction:column;gap:4px}.stat .value{font-size:28px;font-weight:700;letter-spacing:-.02em}.stat .label{color:var(--muted);font-size:13px}.stat .delta{font-size:13px;font-weight:600}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;border:1px solid var(--border);background:var(--surface);color:var(--text);font:inherit;font-weight:600;padding:calc(var(--s)*.9) calc(var(--s)*1.7);border-radius:var(--r);cursor:pointer;min-height:38px}
.btn.primary{background:var(--primary);border-color:var(--primary);color:var(--on-primary)}.btn.danger{background:var(--bad);border-color:var(--bad);color:#fff}.btn.ghost{background:transparent;border-color:transparent;color:var(--primary)}.btn.sm{min-height:30px;padding:4px 10px;font-size:13px}.btn.block{width:100%}
.field{display:flex;flex-direction:column;gap:6px}.field label{font-weight:600;font-size:13px}.hint{color:var(--muted);font-size:12.5px}
.input,.select,.textarea{width:100%;font:inherit;color:var(--text);background:var(--surface);border:1px solid var(--border);border-radius:var(--r);padding:calc(var(--s)*.95) calc(var(--s)*1.3);min-height:40px}.textarea{min-height:88px}
.check{display:flex;align-items:center;gap:var(--s)}
.table{width:100%;border-collapse:collapse;font-size:14px}.table th{text-align:start;font-weight:600;color:var(--muted);font-size:12.5px;padding:calc(var(--s)*1.1) calc(var(--s)*1.6);border-block-end:1px solid var(--border);background:var(--surface2)}.table td{padding:calc(var(--s)*1.3) calc(var(--s)*1.6);border-block-end:1px solid var(--border)}.table tr:last-child td{border-block-end:0}
.badge{display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:700;padding:3px 9px;border-radius:99px;background:var(--surface2);color:var(--muted)}.badge.ok{background:var(--ok-soft);color:var(--ok)}.badge.warn{background:var(--warn-soft);color:var(--warn)}.badge.bad{background:var(--bad-soft);color:var(--bad)}.badge.info{background:var(--info-soft);color:var(--info)}.badge.primary{background:var(--primary-soft);color:var(--primary)}
.alert{display:flex;gap:var(--s);padding:calc(var(--s)*1.4) calc(var(--s)*1.8);border-radius:var(--r);border:1px solid var(--border);background:var(--surface2)}.alert.info{background:var(--info-soft);border-color:var(--info);color:var(--text)}.alert.ok{background:var(--ok-soft);border-color:var(--ok)}.alert.warn{background:var(--warn-soft);border-color:var(--warn)}.alert.bad{background:var(--bad-soft);border-color:var(--bad)}
.tabs{display:flex;gap:var(--s);border-block-end:1px solid var(--border)}.tabs a{padding:calc(var(--s)*1.1) calc(var(--s)*1.6);color:var(--muted);font-weight:600;border-block-end:2px solid transparent;margin-block-end:-1px}.tabs a[aria-current="page"]{color:var(--primary);border-color:var(--primary)}
.chip{display:inline-flex;align-items:center;padding:4px 11px;border-radius:99px;border:1px solid var(--border);background:var(--surface);font-size:13px;font-weight:500}.chip.active{background:var(--primary-soft);border-color:var(--primary);color:var(--primary);font-weight:700}
.avatar{width:36px;height:36px;border-radius:50%;background:var(--primary-soft);color:var(--primary);display:grid;place-items:center;font-weight:700;font-size:13px;flex:none}
.list{display:flex;flex-direction:column}.list .item{display:flex;align-items:center;gap:calc(var(--s)*1.4);padding:calc(var(--s)*1.4) 0;border-block-end:1px solid var(--border)}.list .item:last-child{border-block-end:0}
.kv{display:grid;grid-template-columns:auto 1fr;gap:calc(var(--s)*.8) calc(var(--s)*2)}.kv dt{color:var(--muted)}.kv dd{margin:0;font-weight:600}
.progress{height:8px;border-radius:99px;background:var(--surface2);overflow:hidden}.progress>span{display:block;height:100%;background:var(--primary);border-radius:99px}
.empty{display:flex;flex-direction:column;align-items:center;text-align:center;gap:var(--s);padding:calc(var(--s)*5) calc(var(--s)*2);color:var(--muted)}.empty .glyph{font-size:34px}
.steps{display:flex;gap:calc(var(--s)*1.4);flex-wrap:wrap}.steps .step{display:flex;align-items:center;gap:var(--s);color:var(--muted);font-weight:600}.steps .step.done,.steps .step.current{color:var(--text)}.steps .dot{width:26px;height:26px;border-radius:50%;border:2px solid var(--border);display:grid;place-items:center;font-size:12px}.steps .done .dot{background:var(--ok);border-color:var(--ok);color:#fff}.steps .current .dot{border-color:var(--primary);color:var(--primary)}
.divider{height:1px;background:var(--border);border:0;margin:0}
.toolbar{display:flex;align-items:center;gap:var(--s);flex-wrap:wrap}.row>.input,.row>.select,.toolbar>.input,.toolbar>.select{width:auto;flex:1 1 180px;max-width:320px}
.kbd{font:12px ui-monospace,Menlo,monospace;border:1px solid var(--border);border-bottom-width:2px;border-radius:5px;padding:1px 6px;background:var(--surface2)}
.num{font-variant-numeric:tabular-nums}
@media (max-width:760px){.app{grid-template-columns:1fr}.sidebar{flex-direction:row;overflow:auto;border-inline-end:0;border-block-end:1px solid var(--border);padding:var(--s)}.sidebar .spacer,.brand{display:none}.nav{flex-direction:row}.content{padding:calc(var(--s)*1.8)}.cols-2,.cols-3,.cols-4{grid-template-columns:1fr}.topbar{padding:var(--s) calc(var(--s)*1.8)}.table{display:block;overflow-x:auto}}
`.trim();
}

/** The component vocabulary, as the model is told it: the classes and the markup shape of each. Keep in step with kitCss. */
export const KIT_GUIDE = `
You write ONLY the markup that goes inside <body>. Styling comes from a stylesheet that is already there; use its classes and do not write a <style> block (a few inline style="" attributes for one-off spacing are fine). No <script>, no external files or links, no images by URL (use emoji, CSS shapes or inline <svg> for icons).
Page shell (use it for app screens):
<div class="app"><aside class="sidebar"><div class="brand"><span class="logo">F</span>Brand</div><nav class="nav"><a href="#" aria-current="page">Check-in</a><a href="#">Rooms</a></nav><div class="spacer"></div><div class="row"><span class="avatar">AB</span><div><div class="h3">Name</div><div class="muted small">Role</div></div></div></aside><main class="main"><header class="topbar"><div class="h3">Section</div><div class="row"><input class="input" placeholder="Search"><button class="btn primary">Action</button></div></header><div class="content"> ...page... </div></main></div>
Page header: <div class="page-header"><div class="stack"><h1 class="h1">Title</h1><p class="muted">One line of context</p></div><div class="row"><button class="btn">Secondary</button><button class="btn primary">Primary</button></div></div>
Layout: .stack (vertical gap) .row (horizontal, wraps) .between .grow .grid with .cols-2 .cols-3 .cols-4 (one column on phones).
Cards: <div class="card"><div class="card-title">Title</div>...</div>; a table card: <div class="card flush"><div class="card-title">Title</div><table class="table"><thead><tr><th>Col</th></tr></thead><tbody><tr><td>Cell</td></tr></tbody></table></div>
Numbers: <div class="card stat"><span class="label">Arrivals today</span><span class="value num">24</span><span class="delta" style="color:var(--ok)">+3 vs yesterday</span></div>
Buttons: .btn .btn.primary .btn.danger .btn.ghost, size .sm, full width .block. Forms: <div class="field"><label>Label</label><input class="input"><span class="hint">Help</span></div>, .select, .textarea, <label class="check"><input type="checkbox"> Text</label>.
Status: <span class="badge ok|warn|bad|info|primary">Text</span>; messages: <div class="alert info|ok|warn|bad">...</div>; <div class="tabs"><a href="#" aria-current="page">One</a><a href="#">Two</a></div>; <span class="chip active">Filter</span>.
Lists and details: <div class="list"><div class="item"><span class="avatar">AB</span><div class="grow"><div class="h3">Name</div><div class="muted small">Detail</div></div><span class="badge ok">Status</span></div></div>; <dl class="kv"><dt>Key</dt><dd>Value</dd></dl>; <div class="progress"><span style="width:60%"></span></div>; steps: <div class="steps"><div class="step done"><span class="dot">✓</span>Done</div><div class="step current"><span class="dot">2</span>Now</div><div class="step"><span class="dot">3</span>Next</div></div>; empty state: <div class="empty"><div class="glyph">🗂</div><div class="h3">Nothing yet</div><p>Explain what to do.</p><button class="btn primary">Start</button></div>.
Colors only through variables if you need one: var(--primary) var(--text) var(--muted) var(--ok) var(--warn) var(--bad) var(--border) var(--surface2).`.trim();

// --- the wrapper and the quality gate ---

/** A complete HTML document: the kit's stylesheet, the page direction and language, a viewport, and the (already sanitized) body markup. */
export function wrapScreen(bodyHtml: string, tokens: DesignTokens, title: string): string {
  const safeTitle = title.replace(/[<>&"]/g, '').slice(0, 60);
  return `<!doctype html><html lang="${tokens.lang}" dir="${tokens.direction}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${safeTitle}</title><style>${kitCss(tokens)}</style></head><body>${bodyHtml}</body></html>`;
}

const KIT_CLASSES = ['app', 'sidebar', 'nav', 'topbar', 'content', 'page-header', 'h1', 'h2', 'h3', 'card', 'card-title', 'stat', 'btn', 'field', 'input', 'select', 'table', 'badge', 'alert', 'tabs', 'chip', 'avatar', 'list', 'item', 'kv', 'progress', 'empty', 'steps', 'grid', 'stack', 'row', 'muted'];
const PLACEHOLDER = /lorem ipsum|john doe|jane doe|your name here|sample text|placeholder text|example\.com|foo bar|test user|user@email/i;

/** Why a drawn screen is not good enough (empty list = fine). The reasons go back to the model on the retry. */
export function screenIssues(fragment: string): string[] {
  const issues: string[] = [];
  const text = fragment.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const elements = (fragment.match(/<[a-z][a-z0-9-]*[\s>/]/gi) ?? []).length;
  const used = new Set((fragment.match(/class="([^"]*)"/g) ?? []).flatMap((m) => m.slice(7, -1).split(/\s+/)));
  const kit = KIT_CLASSES.filter((k) => used.has(k)).length;
  if (fragment.length < 1800 || elements < 25) issues.push('The screen is too thin: draw the whole page with its real structure (a header, the main content, details, actions), not a single box.');
  if (text.length < 180) issues.push('There is too little real content: fill the screen with realistic names, numbers, dates and labels.');
  if (kit < 5) issues.push('Use the provided components (card, table, badge, btn, field, list, stat, tabs...) instead of plain unstyled markup.');
  if (!/<h1|class="[^"]*\bh1\b/.test(fragment)) issues.push('The page needs a title (h1 with class h1).');
  if (PLACEHOLDER.test(text)) issues.push('Remove placeholder content ("Lorem ipsum", "John Doe", example.com): use realistic local content.');
  if (/<style[\s>]/i.test(fragment) && fragment.replace(/<style[\s\S]*?<\/style>/gi, '').length < 1200) issues.push('Do not write your own stylesheet: use the provided classes.');
  return issues;
}
