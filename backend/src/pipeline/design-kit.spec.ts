import { DEFAULT_TOKENS, contrast, ensureContrast, kitCss, normalizeTokens, screenIssues, wrapScreen } from './design-kit.js';

const good = `<div class="app"><aside class="sidebar"><div class="brand"><span class="logo">H</span>Hotel Desk</div><nav class="nav"><a href="#" aria-current="page">Check-in</a><a href="#">Rooms</a></nav></aside><main class="main"><header class="topbar"><div class="h3">Morning shift</div><button class="btn primary">New check-in</button></header><div class="content"><div class="page-header"><div class="stack"><h1 class="h1">Today's arrivals</h1><p class="muted">24 guests are expected before 6 pm today in Amman.</p></div></div><div class="grid cols-3"><div class="card stat"><span class="label">Arrivals</span><span class="value num">24</span></div><div class="card stat"><span class="label">Rooms ready</span><span class="value num">18</span></div><div class="card stat"><span class="label">Cleaning</span><span class="value num">7</span></div></div><div class="card flush"><div class="card-title">Guest list</div><table class="table"><thead><tr><th>Guest</th><th>Room</th><th>Status</th></tr></thead><tbody><tr><td>Khaled Al-Ali</td><td>204</td><td><span class="badge ok">Ready</span></td></tr><tr><td>Layla Haddad</td><td>311</td><td><span class="badge warn">Cleaning</span></td></tr><tr><td>Omar Yousef</td><td>310</td><td><span class="badge info">Expected</span></td></tr></tbody></table></div><div class="card"><div class="field"><label>Passport number</label><input class="input" value="N1234567"><span class="hint">Stored under the data protection law</span></div><div class="alert info">Ask for the guest's consent before saving.</div></div><div class="card"><div class="card-title">Payment</div><dl class="kv"><dt>Total</dt><dd class="num">180.000 JOD</dd><dt>Paid</dt><dd class="num">60.000 JOD</dd></dl><div class="progress"><span style="width:33%"></span></div><div class="row"><span class="chip active">Cash</span><span class="chip">Card</span></div></div></div></main></div>`;

describe('normalizeTokens: whatever a model returns, the screens stay readable', () => {
  it('falls back to the defaults for nothing, garbage and wrong types', () => {
    for (const raw of [undefined, null, 'x', 5, [], {}, { colors: 'red', radius: 'big', density: 'huge', direction: 'sideways' }]) expect(normalizeTokens(raw)).toEqual(DEFAULT_TOKENS);
  });

  it('keeps a valid choice: colors, direction, language, brand, radius and density', () => {
    const t = normalizeTokens({ direction: 'rtl', lang: 'ar', brandName: ' فندق <b>"عمّان"</b> ', fontStyle: 'serif', radius: 12.4, density: 'compact', colors: { primary: '#0B6E4F', bg: '#F4F1EA', surface: '#FFFDF8', text: '#26231D' } });
    expect(t).toMatchObject({ direction: 'rtl', lang: 'ar', fontStyle: 'serif', radius: 12, density: 'compact' });
    expect(t.colors.primary).toBe('#0b6e4f');
    expect(t.brandName).toBe('فندق bعمّان/b'); // no markup characters can reach the stylesheet or the page
  });

  it('clamps the radius and rejects odd language codes', () => {
    expect(normalizeTokens({ radius: 500 }).radius).toBe(24);
    expect(normalizeTokens({ radius: -3 }).radius).toBe(0);
    expect(normalizeTokens({ lang: 'en"><script>' }).lang).toBe('en');
    expect(normalizeTokens({ direction: 'rtl', lang: 'x' }).lang).toBe('ar');
  });

  it('guarantees contrast: pale text on a pale page, a pale status color, and an unreadable button label are all corrected', () => {
    const t = normalizeTokens({ colors: { bg: '#ffffff', surface: '#ffffff', text: '#cccccc', muted: '#dddddd', primary: '#ffeb3b', onPrimary: '#ffffff', ok: '#aaffaa', warn: '#ffee99', bad: '#ffcccc', info: '#ccddff' } });
    expect(contrast(t.colors.text, t.colors.surface)).toBeGreaterThanOrEqual(7);
    expect(contrast(t.colors.muted, t.colors.surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t.colors.onPrimary, t.colors.primary)).toBeGreaterThanOrEqual(4.5);
    for (const k of ['ok', 'warn', 'bad', 'info'] as const) expect(contrast(t.colors[k], t.colors.surface), k).toBeGreaterThanOrEqual(4.5);
  });

  it('works on a dark theme too (text is lightened, not darkened)', () => {
    const t = normalizeTokens({ colors: { bg: '#0f1318', surface: '#171d25', text: '#445566', muted: '#334455', primary: '#4c8dff' } });
    expect(contrast(t.colors.text, t.colors.surface)).toBeGreaterThanOrEqual(7);
    expect(t.colors.text.slice(1)).toMatch(/^[a-f0-9]{6}$/);
    expect(parseInt(t.colors.text.slice(1, 3), 16)).toBeGreaterThan(0x44);
  });

  it('ensureContrast leaves a good pair alone and reaches the target otherwise', () => {
    expect(ensureContrast('#111111', '#ffffff', 7)).toBe('#111111');
    expect(contrast(ensureContrast('#bbbbbb', '#ffffff', 4.5), '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });
});

describe('kitCss and wrapScreen', () => {
  it('turns the tokens into variables and uses logical properties, so right-to-left needs no second stylesheet', () => {
    const css = kitCss(normalizeTokens({ colors: { primary: '#0b6e4f' }, radius: 10, density: 'spacious' }));
    expect(css).toContain('--primary:#0b6e4f');
    expect(css).toContain('--r:10px');
    expect(css).toContain('--s:14px');
    expect(css).toContain('border-inline-end');
    expect(css).not.toMatch(/margin-left|margin-right|padding-left|padding-right|text-align:left|text-align:right/);
  });

  it('uses an Arabic-capable font stack for right-to-left and never an external font', () => {
    expect(kitCss(normalizeTokens({ direction: 'rtl' }))).toContain('Noto Naskh Arabic');
    expect(kitCss(DEFAULT_TOKENS)).not.toMatch(/https?:|@import|url\(/);
  });

  it('wraps a body into a complete, responsive document with the language and direction set', () => {
    const doc = wrapScreen('<h1 class="h1">Hi</h1>', normalizeTokens({ direction: 'rtl', lang: 'ar' }), 'Check <in>');
    expect(doc).toMatch(/^<!doctype html><html lang="ar" dir="rtl">/);
    expect(doc).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">');
    expect(doc).toContain('<title>Check in</title>');
    expect(doc).toContain('<body><h1 class="h1">Hi</h1></body>');
    expect(doc).toContain('@media (max-width:760px)');
  });
});

describe('screenIssues: what is not good enough to show a founder', () => {
  it('accepts a real, full page', () => {
    expect(screenIssues(good)).toEqual([]);
  });

  it('refuses a thin screen, one without content, one without the components, and one without a title', () => {
    expect(screenIssues('<div><p>Hello</p></div>').join(' ')).toMatch(/too thin/);
    expect(screenIssues(`<div class="x">${'<span>a</span>'.repeat(40)}</div>`).join(' ')).toMatch(/too little real content/);
    expect(screenIssues(`<div>${'<p>Some real looking sentence about a guest checking in today.</p>'.repeat(30)}</div>`).join(' ')).toMatch(/provided components/);
    expect(screenIssues(good.replace('<h1 class="h1">', '<p class="x">').replace('</h1>', '</p>')).join(' ')).toMatch(/needs a title/);
  });

  it('refuses placeholder content and a screen that brings its own stylesheet instead of the kit', () => {
    expect(screenIssues(good.replace('Khaled Al-Ali', 'John Doe')).join(' ')).toMatch(/placeholder/);
    expect(screenIssues(good.replace('Layla Haddad', 'Lorem ipsum dolor')).join(' ')).toMatch(/placeholder/);
    expect(screenIssues(`<style>.a{color:red}</style>${'<div class="a">x</div>'.repeat(5)}`).join(' ')).toMatch(/own stylesheet|too thin/);
  });
});
