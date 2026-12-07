# AGENTS.md — medflow-ai-frontend

Frontend rules (React 19 + Vite + TS). Root rules in `../AGENTS.md` still apply. Standards: `../docs/frontend-code-standards.md`, `../.claude/rules/frontend-ui-consistency.md`, `skill://ui-ux-pro-max`.

## Commands (run from `medflow-ai-frontend/`)

- Dev: `npm run dev`
- Format check / fix: `npm run format:check` / `npm run format`
- Lint (oxlint): `npm run lint`
- Type check: `npx tsc -b` (also run by `npm run build`)
- Unit tests (vitest): `npm run test`
- E2E (Playwright): `npm run test:e2e` (first time: `npm run test:e2e:install`)
- Gate: `format:check` + `lint` before commit, `test` before push, `tsc -b` clean.

## Hard rules — UI/UX & Design System

- **Semantic tokens**: use theme tokens in `src/index.css` (`bg-canvas`, `text-ink`, `text-sub`, `border-border`, `bg-primary`, `text-primary`, `text-navy`) instead of ad-hoc hex values (`bg-[#F8FAFC]`, `text-[#0A2540]`).
- **Icon discipline**: use `lucide-react` vector icons consistently (never emojis or scattered `/assets/*.svg` files for UI controls); add `aria-hidden="true"` on decorative icons beside text and `aria-label` on icon-only buttons.
- **Shell templates**: Patient screens use `AppHeader` + `PatientFooter` (`max-w-7xl`); Clinical Workbench screens (`reception`, `doctor`, `diagnostic`, `pharmacy`) use the collapsible `260px/68px` Sidebar + `h-16` Header + 4 Stat Cards + Queue/Worklist Table + Quick Actions pattern with `@/shared/ui/{card,badge,button,modal,input}`.
- **No duplicate feature folders**: reuse canonical feature directories; never create parallel feature folders for the same domain.
- **API calls**: every axios call goes through `apiClient` (`src/shared/lib/axios.ts`); `<resource>.api.ts` holds typed calls, components never call axios directly (`../.claude/rules/api-contract-and-errors.md`).
