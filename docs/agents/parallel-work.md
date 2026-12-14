# Parallel work

Two implementers can run at once only when their files barely overlap. The
task graph tells you when: a ticket becomes parallel-safe as soon as its
blockers are done and it does not sit on another ticket's path.

## When to fan out

Good: the design ticket is done and two leaves start from the same commit —
PDF and templates in the «Смета» MVP both started after the editor.

Bad: both branches would edit the editor route, the schema or the shared
domain module. Keep those in one worktree; a merge conflict costs more than
the wait.

## Create a worktree

From the integration branch:

```bash
bun run worktree:add -- ticket-03-templates
```

It creates `feat/ticket-03-templates` in the temp directory, links the
installed `node_modules`, copies `.env`, and prints absolute paths. A fresh
`bun install --frozen-lockfile` is not needed.

## Ports and databases

Each worktree must use its own port and database:

```bash
E2E_PORT=3117 bun run test:e2e -- tests/e2e/estimate-editor.spec.ts
```

A full `bun run verify` starts `E2E_SHARDS` processes on `E2E_PORT + n`. Give
worktrees spaced base ports (3117, 3127, 3137) so two sharded runs never
overlap.

`data/e2e.db` is per worktree and is deleted before every run, so a dev server
on `data/app.db` never blocks migrations and two test runs cannot seed each
other.

## Integrate

The implementer merges the integration tip into its branch first, then the
integration branch fast-forwards:

```bash
git merge feat/smeta-mvp          # inside the ticket worktree
git checkout feat/smeta-mvp       # inside the integration worktree
git merge --ff-only feat/ticket-03-templates
```

If the fast-forward fails, the integration branch moved: merge its tip into the
ticket branch, re-run the targeted tests, and try again. Do not force it.

## Clean up

```bash
git worktree remove --force <printed path>
git branch -d feat/ticket-03-templates
```
