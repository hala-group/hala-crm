# AGENTS.md — Hala CRM v2

- This folder started as a copy of Orca CRM. Keep its screens and features unless the phase says otherwise. The phases and the approved deviations from `../docs/HALA_CRM_SPEC.md` are in `../docs/DECISIONS.md`.
- Never edit the Orca folders from here, and never use Orca hosts, databases, keys or Firebase projects.
- Work on one phase at a time and stop for confirmation at its end.
- `api` follows `api/.agents/rules/`; `web` is React and follows the style of its own code; the rules in `web-angular-backup` are for the old interface only. Never edit or build `web-angular-backup`. Where the `api` rules mention Orca or IPTV, Hala's phase decisions win.
- New routes are private by default. Take the tenant only from `@TenantId()`, and use `@Public()` only when a route must open without a session.
- Database access goes through `api/src/database` only; read `api/.agents/rules/database.md` first.
- Before finishing: in `api` run `npx tsc --noEmit -p tsconfig.json`, `npm run lint`, `npm test`, `npm run test:e2e` and `npm run build`; in `web` run `npm test` and `npm run build`.
