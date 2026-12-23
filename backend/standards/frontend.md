# Web frontend: Next.js, TypeScript, Tailwind

- Next.js App Router, TypeScript strict, Tailwind. A page file only composes: data loading and layout. Features live in `components/<feature>/` with one component per file.
- Server components by default; add `"use client"` only to the smallest component that needs state or effects. Fetch on the server, not in `useEffect`, unless it must react to the user.
- State: keep it local; lift it only as far as two siblings need it. More than 5 `useState` in one component means it should be split or use a reducer or a hook (`useDraftTimer`, `usePackOpening`).
- Styling: Tailwind classes that use the project's theme tokens (`bg-surface`, `text-muted`). Define tokens once (CSS variables in `tokens.css` or `tailwind.config`), from the Design stage's colors, type and spacing. No hex codes and no inline `style` for colors.
- Every screen has loading, empty and error states, not only the happy path.
- Forms use real `<form>`, `<label>`, and disable the submit while pending; show server errors next to the field.
- Images: `next/image` with `alt`. Icons that carry meaning have a text label or `aria-label`.
- Tests: Vitest and Testing Library for logic and component states (what the user sees after an action).
- Scripts: `dev`, `build`, `lint` (ESLint), `typecheck` (`tsc --noEmit`), `test` (Vitest).
