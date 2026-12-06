# Forger UI design (MVP)

This folder is the source of truth for the MVP's UI. Build the frontend to match it.

- **Screens:** `screens/<screen>-dark.html` and `screens/<screen>-light.html` are static HTML mockups. Open them in a browser, or read the markup for exact spacing, sizes and colors. The `.png` next to each is a 1440 px wide screenshot.
- **Tokens:** `tokens.css` holds every color in both themes as CSS variables, plus fonts and radii.
- **Living design:** https://claude.ai/artifact/JUCjzQDBUVZtBfn8sz8EPK is the editable canvas. If it changes, this folder is re-exported from it.
- **Product context:** `../mvp-plan.md` explains what each screen does.

## How to build from this

1. Copy `tokens.css` into `frontend/src/app/` and import it from `globals.css`. Map the variables into Tailwind v4 with `@theme` (for example `--color-panel: var(--panel)`), so components use classes like `bg-panel`, never raw hex values.
2. Themes: dark is the default. Light applies with `data-theme="light"` on `<html>`. Add a toggle in the user menu and remember the choice.
3. Build the shared pieces first (see Components), then the screens in the order below.
4. The mockups use inline styles only because they are mockups. In the app, use Tailwind classes and components.
5. All text in the mockups (project names, files, models, numbers) is sample data. Wire screens to the API in `../mvp-plan.md`; don't hard-code it.
6. After each screen, compare it with its PNG in both themes (`webapp-testing` skill), and check it at phone width: the sidebar stacks above the content.

## Screens

| # | Screen | Route | Mockup | Key states to build |
|---|---|---|---|---|
| 1 | Projects | `/projects` | `projects-*.html` | Empty (no projects), list, project status badge (idle, running, waiting for approval) |
| 2 | New run | `/projects/:id/runs/new` | `new-run-*.html` | Persona picker, model per role, validation on empty request |
| 3 | Run, waiting for approval | `/projects/:id/runs/:runId` | `run-approval-*.html` | Stage list states (done, current, gate, pending); Approve, Send back, Cancel |
| 4 | Run, complete | same route, finished run | `run-complete-*.html` | Stage strip with attempts and send-backs; changed files; QA, review and graph summaries |
| 5 | Project chat | `/projects/:id/chat` | `chat-*.html` | Streaming reply, collapsible tool calls, source chips, "Start a run from this" |
| 6 | Project settings | `/projects/:id/settings` | `settings-*.html` | Tabs; Skills tab with add-by-Git-URL and scope badges. Other tabs follow the same table pattern |

Screens 3 and 4 are the same page in two states. Stage progress arrives over SSE (`GET /runs/:id/events`).

## Components

| Component | Where | Notes |
|---|---|---|
| App shell | All screens | 232 px sidebar (logo, team switcher, nav, user), fluid content, max width 1120 px |
| Button | All | Primary: `--accent` background, `--onaccent` text, 600 weight. Secondary: transparent with `--border2`. Height 38 to 42 px, radius 8 px |
| Card / panel | All | `--panel` background, 1 px `--border`, radius 12 px, 16 to 20 px padding |
| Badge / status pill | Projects, runs | Text in a status color on that color at 10% opacity, fully rounded. Colors: `--good` done, `--warn` waiting, `--info` running, `--bad` failed |
| Chip | Projects, chat | 1 px `--border2`, radius 6 px, 12 px text |
| Stage list | Run screens | Vertical (in progress) and horizontal strip (complete). Gate = diamond in `--warn` |
| Data table | Projects, settings | Header in `--muted`, rows split by `--divider`, scrolls sideways on small screens |
| Tool-call block | Run, chat | Monospace 12 px; collapsible in chat |
| Section label | Side panels | 12 px uppercase, `--muted`, 0.06em letter spacing |

## Type

- Inter for UI text: 14 px body, 26 px page titles (600), 15 to 17 px section titles (600), 12 to 13 px secondary text.
- JetBrains Mono for code, branches, file paths, skill and tool names.
- Load both with `next/font/google`.

## Accessibility

- Use real `<button>`, `<a>`, `<label>` and `<input>` elements, as the mockups do.
- Text colors in both themes meet 4.5:1 contrast on their backgrounds. Keep to the tokens so this holds.
- Status is never shown by color alone: every status has a word or an icon too.
