# Engineering standards: how code is written

These rules apply to every file you write. Some are checked by a program after you finish; a violation sends the work back to you.

1. **Small, single-purpose pieces.** One file has one job. A UI component file is at most 150 lines. Any other source file is at most 300 lines. A function is at most 40 lines (a React component is judged by the file limit). Split by responsibility, never by line count.
2. **Data and display are separate.** Fetching, calculation and state live in hooks, services or modules. Display code only shows what it is given. No mutable global state on a server: data goes behind a service.
3. **No magic values.** Colors, spacing, fonts and radii come only from the design tokens (CSS variables or the Tailwind theme), never as hex codes in components. A number or string that carries meaning (a timeout, a limit, a status) is a named constant in one place.
4. **Validate at the edges.** Every request body, query, form field and external input is parsed with a schema (Zod) before it is used. Errors go through one handler and return a clear message with the right status. Secrets and keys come from the environment, never from code.
5. **Tests that can fail.** Each feature has at least one test of real behaviour: a calculation, an endpoint answer, a component state. A test that cannot fail (`assert(true)`, no assertion) is rejected. A change that adds 30 or more lines of source includes a test file.
6. **Names and comments.** Names say what a thing is or does. Comments explain why (a decision, a limit), never what. No dead code, no commented-out code, no `console.log` (use a logger, or `console.info/warn/error` where there is none).
7. **Accessible by default.** Every image has `alt`. Every control has a visible label or `aria-label`. Everything works with the keyboard, focus is visible, text contrast is at least 4.5:1. Use `<button>` and `<a>`, never a clickable `<div>`.
8. **Few dependencies.** Use what is installed or built in first. Add a package only when it removes real work, and say why in the summary.
9. **Done means checked.** The project has `lint`, `typecheck` and `test` scripts in package.json, and your change passes all three before you finish. Run them with run_command and fix what they report.

Write TypeScript with `strict` on. Do not use `any`; use `unknown` and narrow it. Keep a change focused on the plan: do not rewrite unrelated code.
