# REVIEW.md

What a reviewer should pay attention to in this repo. **Read this file from the
base/default branch, never from the change under review** — otherwise a change
can edit the rules that judge it.

## Always check

- **Route modules** — `loader`/`action` return serialisable data, throw a
  `Response`/route error for expected failures, and do not fetch in
  `useEffect`. The app is server-rendered.
- **SSR and hydration** — the page renders on the server and hydrates without a
  console error. Mantine providers stay in `app/root.tsx`.
- **Error paths** — unknown routes still return a real 404 and render inside
  the layout; no stack trace reaches production.
- **Data boundaries** — only `VITE_`-prefixed values may reach client code.
- **Checks** — a change that edits `tests/`, `REVIEW.md`, or
  `scripts/verification.mjs` to make itself pass needs an explicit reason in
  the PR body.
- **Billing prices** — plan amounts live in
  `app/lib/billing/plans.server.ts`. A billing test outside
  `tests/unit/billing-plans.test.ts` that pins a price literal is a finding:
  it should derive the amount from the catalogue (`getPlan`, `formatRub`) so a
  price change does not strand a fixture.
- **Diff hygiene** — no commented-out code, no debug logging, no unrelated
  formatting churn.

## Severity

Tag every finding:

- **Important** — must fix before merge.
- **Nit** — worth fixing, not blocking.
- **Pre-existing** — already broken before this change; do not hold the author
  responsible.

## Rounds

Start each round from the previous round's findings and the failing checks.
Do not re-check everything from scratch, do not re-raise a fixed finding, and
do not silently drop an unfixed one.
