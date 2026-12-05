# Verification

How this repo closes the loop on agent-written changes. The short version:
evidence beats review, cheap checks run first, and checks are out of reach of
the change they judge.

## The loop

1. Make the change on the smallest surface that proves it works.
2. In the edit loop, run the one test file you touched:
   `npm run test -- tests/unit/<file>.test.ts`. Then run `npm run verify:fast`
   before committing: typegen, `tsc`, oxlint, the oxfmt check, Vitest and
   fast-check. A passing run writes `.verify/fast.json`, so the pre-commit
   hook does not repeat the same four checks.
3. Run `npm run verify` **once, at the end of the task**, before committing:
   the same checks plus Playwright against the production build on a real
   server. The checks run concurrently, so this is roughly the slowest check
   rather than the sum of the five. Don't re-run it after every edit — use
   `verify:fast` for that.
4. Fix failures. A failing check gets **three rounds**. If it is still failing,
   stop and bring in a human with the command, the output, and what was tried.
5. The gate stamps the commit with
   `Verified: typecheck, lint, format, unit, build, e2e`. If verification did
   not run, the commit says `Verified: none`.

Never make a check pass by weakening it. No skipped tests, no sleeps, no
`--retry`, no `any`, no disabling the rule. If a check is wrong, say so.

## Test types, and when to use each

| Type         | Where                               | Use it for                                                                                                                                  |
| ------------ | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| End-to-end   | `tests/e2e/*.spec.ts` (Playwright)  | Real user flows: the page renders, the form submits, the 404 path works. Hard to fool.                                                      |
| Property     | `tests/unit/*.test.ts` (fast-check) | Invariants that must hold for every input: round-trips, never-negative, always non-empty, production never leaks a stack.                   |
| Example/unit | `tests/unit/*.test.ts` (Vitest)     | One concrete case that is easier to read as an example than as a property.                                                                  |
| Differential | `tests/unit/*.test.ts`              | Migrations and rewrites: run old and new with the same generated inputs, compare normalised output, keep an allow-list of intended changes. |

Prefer an end-to-end test when only one kind is practical: it either works for
a user or it does not.

## Ownership

The person who owns a piece of code writes its checks, and tunes them until
they flag what the owner would flag. When a check pulls in a reviewer, it must
say why in the failure message, so the reviewer does not have to reconstruct it
from the diff.

## Where checks run

| Trigger                       | What runs                                                              | Cost    |
| ----------------------------- | ---------------------------------------------------------------------- | ------- |
| `git commit` (local)          | `.githooks/pre-commit` → full/fast stamp skip or `npm run verify:fast` | 0–75s   |
| `git commit` (local)          | `.githooks/commit-msg` → stamp / gate                                  | instant |
| `npm run verify`              | all five checks concurrently; E2E builds once + 1 isolated shard       | ~6 min  |
| push to `main` / pull request | `.github/workflows/verify.yml` → `npm run verify`                      | CI      |
| save a file                   | nothing                                                                | —       |

The pre-commit hook is the automatic fast gate. It does not run E2E and does
not write the stamp. Emergency bypass: `SKIP_VERIFY_FAST=1 git commit ...`
(use it only when the hook itself is broken).

The hook first asks `node scripts/verification.mjs stamp-valid`. A valid stamp
means a full `npm run verify` already covered this exact tree, so the fast
checks would repeat work; the hook skips them. Any edit invalidates the
fingerprint and the fast gate runs again.

If the full stamp is stale, the hook asks `fast-valid`: a passing
`npm run verify:fast` on this exact tree already ran every fast check, so
repeating it buys nothing. This skips duplicate work, not the full gate: the
commit trailer stays `Verified: none` until `npm run verify` covers the tree.

## Keeping the loop fast

The gate is also the loop for an agent, so its fixed costs are measured and
kept down deliberately:

- `scripts/typecheck.mjs` skips `react-router typegen` when the route files
  and route config are unchanged, and `tsc` is incremental (build info under
  `node_modules/.cache`). A warm typecheck is ~4s instead of ~20s.
- `scripts/verify.mjs` starts typecheck, lint, format, unit and E2E together.
  The checks do not read each other's output, so the gate waits for the
  slowest one instead of summing them. Output is buffered per check and
  replayed only on failure, so a green run stays one line per check.
- `pretypecheck` removes `build/` so TypeScript never reads a previous run's
  emitted `.js`. The full gate removes it once before the checks start and
  sets `VERIFY_KEEP_BUILD=1`, so the pre-step does not delete the build E2E
  writes beside it.
- Vitest keeps one worker per file (`threads`). `vmThreads` reuses one import
  graph across files and measured ~2x faster, but this suite writes
  `process.env` directly; files sharing a worker then see each other's values
  and the suite becomes order-dependent.

If a change makes one of these slower, fix it or explain why in the PR: the
next agent pays for it on every task.

## E2E isolation

`npm run verify` builds once and runs the suite as **one** isolated shard:
more than one browser turns correct actions into timing failures, so the gate
defaults to a reproducible run. `npm run test:e2e:sharded` runs `E2E_SHARDS`
shards (default 3 locally, 2 in CI), and `E2E_SHARDS=2` opts the gate in.
Every shard gets its own port (`E2E_PORT + n`), SQLite file
(`data/e2e-<port>-shard-<n>.db`) and artifact folder
(`test-results/port-<basePort>/shard-<n>`); HTML reports go to
`playwright-report/port-<basePort>/shard-<n>`. The port in the names keeps two
gates on one checkout from resetting or locking each other's files; `build/`
is still shared, so two full gates must not run at once. Sharding is by spec
file, not by test, so tests inside one file keep their order and database.
`npm run test:e2e:sharded` runs the sharded suite without `verify:fast`.

Each run has its own `data/e2e.db` by default; `scripts/reset-e2e-db.mjs`
deletes it before the server migrates, so a dev server on `data/app.db`
cannot block the run. Set `E2E_PORT` when two worktrees run Playwright at the
same time:

```bash
E2E_PORT=3117 npm run test:e2e -- tests/e2e/<file>.spec.ts
```

`preserveOutput: "always"` keeps the trace of a failed run when the next run
starts, and the web server's stdout is ignored so a full run stays readable.

CI uploads `playwright-report/` and `test-results/` when the job fails, so
the screenshot and trace are available from the run.

## Running E2E in a worktree

Parallel worktrees share the machine, so give each run its own port and its own
SQLite file:

```bash
E2E_PORT=3201 E2E_DATABASE_URL=./data/e2e-3201.db npm run test:e2e
```

A sharded run uses `E2E_PORT + 0..N-1`, so give each worktree a spaced base
port (3201, 3211, 3221) rather than neighbouring ones.

| Variable           | Default         | Used by                                                   |
| ------------------ | --------------- | --------------------------------------------------------- |
| `E2E_PORT`         | `3100`          | Playwright `baseURL`, webServer `PORT` and `url`          |
| `E2E_DATABASE_URL` | `./data/e2e.db` | migration, server (as `DATABASE_URL`) and SQL seeds       |
| `E2E_SHARDS`       | `1`             | E2E processes; `verify` uses 1, `test:e2e:sharded` 3/2 CI |

With no env set the defaults keep a normal run isolated: the test database is
`./data/e2e.db`, never the dev `./data/app.db`. `DATABASE_URL` is still
honoured as a fallback when `E2E_DATABASE_URL` is not set, but only when its
path contains `e2e`; anything else falls back to the safe default.

The server records its pid in `node_modules/.cache/smeta-e2e/server-<port>.pid`
(per checkout, git-ignored). `globalTeardown` stops only that pid, and only if
it still listens on this run's port; because the record lives in the checkout, a
run never stops another worktree's server, and a run that reused an already
running server writes no record and leaves that server alone. Two worktrees on
the same port still collide, so pick a distinct `E2E_PORT` per worktree.

## The commit gate

`.verify-gate.json` holds the mode:

- `off` — no gate, no trailer.
- `observe` — logs what would have been blocked and still writes the
  `Verified:` trailer. **Start here**, for at least a week.
- `enforce` — blocks the commit until `npm run verify` passes.

Install the hooks once per clone:

```bash
npm run hooks:install
```

This enables both `.githooks/pre-commit` and `.githooks/commit-msg`.

A passing run writes `.verify/last-run.json`, fingerprinted against the working
tree. Code, tests and config count; files under `docs/`, `.scratch/` and
`*.md` are excluded, so a wiki edit after a green run does not force the
whole gate to run again. The fingerprint hashes the contents of the non-docs
tracked and untracked files, not `HEAD`, so committing the verified tree keeps
the stamp valid; a deleted file still invalidates it.

Escape hatches, in order: run `npm run verify`; or add
`Verification-Skip: <reason>` to the commit message; or, after two blocks in a
session, the gate lets the next commit through so the agent cannot get stuck.

## GitHub enforcement

Requiring the `Verify` check on `main` and enforcing `.github/CODEOWNERS`
needs branch protection or repository rulesets. GitHub does **not** offer
either for private repositories on the Free plan; enable GitHub Pro or make the
repository public. Until then, the check and CODEOWNERS are advisory: run
`npm run verify` locally and respect the commit gate.

## Turning misses into rules

When a bug reaches a human, do not just fix it:

1. If the same issue shows up in at least two changes, and it is visible from a
   diff, propose a rule in `REVIEW.md` or a row in
   `docs/agents/reliability-checklist.md`.
2. Replay the bug against the reviewers. If a check should have caught it, add
   that check to `tests/`; if a human should have, add the trigger and the
   question to the checklist.
3. Delete checks that no longer earn their runtime. Suites, skills and markdown
   only grow unless someone prunes them.
