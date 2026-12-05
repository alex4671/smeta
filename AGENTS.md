# AGENTS.md

React Router **8** framework mode (SSR), file-system routes, Mantine 10, React 19,
TypeScript. Load `.agents/skills/react-router/SKILL.md` before writing React
Router APIs; it identifies the mode and points at the matching reference.

## Routes

- A route is a file: add `app/routes/<name>.tsx`. `app/routes.ts` is just
  `flatRoutes()`, so don't register routes by hand.
- Route types come from generated `./+types/<name>` modules.
- Content pages: docs/wiki/codebase/content.md.
- Load in `loader`, mutate in `action`. The app is server-rendered, so data
  fetching doesn't belong in `useEffect`.

## Verify

Verification is the gate. Run the cheapest check that can fail first, not the
whole gate after every edit:

- Batch independent work: put several shell commands in one `execute` call
  instead of one call per command, and don't re-run a check after every edit.
  Finish a coherent slice, then run the narrowest check that covers it.
- In the edit loop, run the one test file you touched:
  `npm run test -- tests/unit/<file>.test.ts`. Then run `verify:fast` once
  before the commit.
- `npm run verify:fast` — typegen, `tsc`, oxlint, the oxfmt check, Vitest and
  fast-check unit/property tests. The unit suite dominates (~70s); `tsc` is
  incremental and route types are regenerated only when a route file or the
  route config changes, so typecheck is ~5s on a warm tree.
- `npm run verify` — the same checks plus Playwright against the production
  build and a real SSR server. The five checks run **concurrently**, so the
  gate waits for the slowest one instead of summing them. E2E builds once and
  runs **one** isolated shard, because extra browsers turn correct actions into
  timing failures. Opt into more with `E2E_SHARDS` or
  `npm run test:e2e:sharded` (default 3 locally and 2 in CI); each shard gets
  its own port, SQLite file and artifacts. Run the gate **once, at the end of
  the task** (before the commit), not after each edit — it is the slowest check
  and also writes the commit stamp.
- `npm run test:e2e -- tests/e2e/<file>.spec.ts` — one flow while debugging.
  `npm run test:e2e:sharded` runs the whole suite the same way `verify` does.
- `npm run lint:fix` and `npm run format` — mechanical fixes. Config lives in
  `.oxlintrc.json` and `.oxfmtrc.json`.
- `.githooks/pre-commit` runs `verify:fast` on every commit;
  `.github/workflows/verify.yml` runs the full `verify` on `main` and PRs.

A failing check gets three fix rounds. If it is still failing, stop and ask:
don't weaken the test, add retries/sleeps, or `--retry` the suite.

Tests live in `tests/unit` (pure logic and properties) and `tests/e2e` (real
user flows). Never edit `REVIEW.md`, `tests/`, or the gate to make a change
pass — they judge the change and are read from the base branch.

The commit hook owns the `Verified:` trailer: don't author or edit it. If a
commit must skip the gate, put `Verification-Skip: <reason>` in the message.
Modes live in `.verify-gate.json` (`off` → `observe` → `enforce`); enable the
hook with `npm run hooks:install`. See `docs/agents/verification.md` and
`docs/agents/reliability-checklist.md`.

## Parallel tickets

`npm run worktree:add -- <name>` creates an isolated worktree with linked
modules, its own E2E port and database. Use it when two unblocked tickets do
not touch the same modules. See `docs/agents/parallel-work.md`.

## Working docs

- **Issues and specs** — before implementing a feature, read
  `.scratch/<feature>/spec.md`; one file per ticket under `issues/`.
  See `docs/agents/issue-tracker.md`.
- **Triage** — five canonical roles, label string equal to the role name.
  See `docs/agents/triage-labels.md`.
- **Domain** — when naming a concept or making an architectural decision,
  check `GLOSSARY.md` and `docs/adr/`; flag conflicts with an ADR instead of
  overriding it. See `docs/agents/domain.md`.
