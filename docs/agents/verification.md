# Verification

How this repo closes the loop on agent-written changes. The short version:
evidence beats review, cheap checks run first, and checks are out of reach of
the change they judge.

## The loop

1. Make the change on the smallest surface that proves it works.
2. In the edit loop, run the one test file you touched:
   `bun test tests/unit/<file>.test.ts`.
3. Before committing, run `bun run verify:fast` (lint, format, typecheck and
   unit tests in parallel; budgets: lint < 1s, format < 1s, typecheck < 5s).
4. Run `bun run verify` once at the end of the task for the production build
   and Playwright. CI also runs the full suite for every `main` push and
   merge-queue entry.
5. Fix failures. A failing check gets **three rounds**; if it is still failing,
   stop and ask. Never make a check pass by weakening it: no skipped tests, no
   sleeps, no retries, no wider timeouts, no disabling rules.

## Tools

- Package manager, scripts, lint, format, typecheck and unit tests: **Bun**.
  The exact version is pinned in `.bun-version`; no npm/yarn/pnpm, Prettier,
  ESLint, oxlint, Vitest or Jest.
- Lint: `bun run lint` (`bun lint` reads `.oxlintrc.json`; categories
  correctness/suspicious/nursery are errors).
- Format: `bun fmt` / `bun run format:check`.
- Typecheck: `bun check` / `bun run typecheck` (TypeScript 7, incremental).
- Unit tests: `bun run test` / `bun test` — module isolation, random order,
  state reset after every file (`scripts/test-setup.ts`), workers matched to
  cores. Test files keep their `vitest` imports.
- E2E: Playwright against the production build; every shard has its own port,
  throwaway SQLite database and artifact folder. No retries anywhere.

## Local hooks

`bun run hooks:install` (also run by postinstall) installs pinned **hk**
2.16.0 and its Git hooks:

- `pre-commit` formats and lints staged files (`bun fmt`, `bun lint`).
- `pre-push` runs `bun run verify:fast`.

The hook is the gate, not a line in AGENTS.md, because agents skip steps.
Emergency bypass is `HK=0 git ...`.

## CI

`.github/workflows/verify.yml` runs on pull requests, pushes to `main` and
`merge_group`:

| Job                     | What runs                                                   | Budget                           |
| ----------------------- | ----------------------------------------------------------- | -------------------------------- |
| Lint, format, typecheck | three checks concurrently in one job, all failures listed   | lint 1s, format 1s, typecheck 5s |
| Build                   | production build                                            | running 35s                      |
| Unit (3 shards)         | `bun test` on timing-balanced shards, own SQLite per worker | 30s/shard                        |
| E2E (15 shards)         | Playwright on timing-balanced shards, own port/DB/artifacts | 75s/shard                        |

Every job: waiting < 5s, setup < 30s, job total < 60s (E2E < 120s); warm cache
runs fail the job when over budget. Checkout is blobless
(`filter: blob:none`); the pinned Bun binary, `node_modules` and Playwright
browser are cached and seeded by `main` pushes. `node_modules` is never saved
from a pull request.

Pull requests run only the tests the diff can reach. `scripts/ci/select-tests.mjs`
builds the import graph for unit files and route-import + URL reachability for
E2E. Any change to these inputs reruns everything (and the selection step prints
this list on every full run):

- `.github/workflows/**`, `.github/actions/**`
- `.bun-version`, `package.json`, `bun.lock`, `bunfig.toml`, `tsconfig.json`
- `vite.config.ts`, `react-router.config.ts`, `playwright.config.ts`
- `.oxlintrc.json`, `.oxfmtrc.json`, `.editorconfig`
- `scripts/**`, `drizzle/**`, `public/**`, `assets/**`, `app/root.tsx`
- `tests/helpers/**`, `tests/**/helpers.ts`, `tests/**/*helpers.ts`,
  `tests/**/*fixtures.ts`, `tests/**/*-fixture.ts`

A changed source file reached by no test also forces a full run. Full-suite runs
on `main` and in the merge queue record per-file timings; the next runs balance
shards from them, and every shard plan asserts every candidate file lands in
exactly one shard.

CI also reports audit metrics with `bun scripts/ci/audit-runs.mjs` (waiting,
setup, running p50/p95 over the last 150 runs), and fails jobs over budget via
`scripts/ci/budget.mjs` / `scripts/ci/job-budget.mjs`.

## Test failure evidence

`docs/agents/test-failure-log.md` records every test failure fixed during the
two-week window as a caught regression or change detector. Delete only files
that only detect change; never delete authorization, privacy, migration or
concurrency tests.
