# AGENTS.md

React Router **8** framework mode (SSR), file-system routes, Mantine 10, React 19,
TypeScript. Load `.agents/skills/react-router/SKILL.md` before writing React
Router APIs; it identifies the mode and points at the matching reference.

Bun is the only package manager, script runner, linter, formatter, type checker
and unit test runner. The exact version is pinned in `.bun-version` and
`packageManager`; never use npm, yarn, pnpm, Prettier, ESLint, oxlint, Vitest
or Jest. Test files keep their `vitest` imports because `bun test` maps them
to its built-in runner.

## Routes

- A route is a file: add `app/routes/<name>.tsx`. `app/routes.ts` is just
  `flatRoutes()`, so don't register routes by hand.
- Route types come from generated `./+types/<name>` modules.
- Content pages: docs/wiki/codebase/content.md.
- Load in `loader`, mutate in `action`. The app is server-rendered, so data
  fetching doesn't belong in `useEffect`.

## Verify

- In the edit loop, run the one test file you touched:
  `bun test tests/unit/<file>.test.ts`. Then run `bun run verify:fast` once.
- `bun run lint` — `bun lint` reads `.oxlintrc.json`, under 1 second.
- `bun fmt` — format; `bun run format:check` checks, under 1 second.
- `bun check` / `bun run typecheck` — TypeScript 7 via Bun, under 5 seconds.
- `bun test` — unit suite via Bun (`bunfig.toml`: modules isolated, random
  order, state reset after every file, workers matched to cores). Test files
  keep their `vitest` imports.
- `bun run verify:fast` — typecheck, lint, format check and unit tests in
  parallel. `bun run verify` — the same checks plus production build and E2E.
- `bun run test:e2e -- tests/e2e/<file>.spec.ts` — one flow.
- `bun run hooks:install` — install the pinned hk binary and hooks (postinstall
  does this automatically). **hk** owns the local gate: pre-commit formats and
  lints staged files; pre-push runs the same fast check as CI. A hook, not a
  line in AGENTS.md, because agents skip steps.
- CI is in `.github/workflows/verify.yml`: checks/build/unit/E2E jobs run in
  parallel with per-job and per-step budgets. Pull requests run only the tests
  the diff can reach; `scripts/ci/select-tests.mjs` lists the inputs
  (`FULL_INPUTS`) that rerun everything. `push` to `main` and `merge_group`
  always run the full suite, so the full suite runs before anything reaches main.

A failing check gets three fix rounds. If it is still failing, stop and ask:
don't weaken the test, add retries/sleeps, or `--retry` the suite. Never hide
failures: no retries, wider timeouts or skipped tests.

Tests live in `tests/unit` (pure logic and properties) and `tests/e2e` (real
user flows). Never edit `REVIEW.md`, `tests/`, or the gate to hide a failure:
don't weaken assertions, delete checks, add skips, retries or timeouts, or
replace expectations with the observed output. When a requirement intentionally
changes behavior, update the tests for the old contract in the same change and
add tests for the new behavior; say in the change description which tests
changed and why the specification changed. Never delete authorization,
privacy, migration or concurrency tests.

## Change-detector tests

For two weeks, every test failure you fix is logged in
`docs/agents/test-failure-log.md` as either a **caught regression** or a
**change detector**. Delete the files that only detect change and never caught a
regression. Banned patterns in new or surviving tests:

- literal copy, headings, markup structure, CSS classes or aria labels that do
  not express a user action or authorization boundary;
- exact generated dates, `lastmod` values, catalogue counts or re-listed
  constants copied from production code instead of asserting the invariant;
- whole-payload or whole-string snapshots where a field/property assertion says
  the same thing;
- a second implementation of pure logic inside the test instead of importing
  the real module.

Never delete tests for authorization, privacy, migrations or concurrency, and
never delete a test to make a failing change pass. Evidence first, deletion
second.

## Parallel tickets

`bun run worktree:add -- <name>` creates an isolated worktree with linked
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
