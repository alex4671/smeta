---
name: verify
description: Boot and exercise this app end to end before declaring a change done. Use when finishing a change, before committing, when a check fails, or when asked to verify, smoke test, or run the app.
license: MIT
---

# Verify

Evidence, not assertion. Run the app the way a user would and report what
actually happened.

## Fast loop

Run this while iterating. It is the cheap gate.

```bash
npm run verify:fast
```

It runs `react-router typegen`, `tsc`, oxlint, the oxfmt check, Vitest and
fast-check. Fix anything it reports before touching the browser. Use
`npm run lint:fix` and `npm run format` for mechanical fixes, not for
suppressing a rule.

## Full loop

Run this once, at the end of the task, before the commit. Don't re-run it after
every edit — that's what the fast loop is for.

```bash
npm run verify
```

It adds Playwright against `npm run build && npm run start` on port 3100: the
home page, a real 404, and a hydration/console-error check. On success it writes
`.verify/last-run.json`, which the commit gate reads.

## Exercising a specific change

The smoke suite is a floor, not the whole check. For the flow you changed:

1. `npm run dev` and open `http://localhost:5173`.
2. Drive the changed flow in a browser: click, submit, navigate back, reload.
3. Watch the browser console. A hydration warning is a failure, not noise.
4. Add the flow to `tests/e2e/` if it is not covered.

Use `npm run test:e2e -- tests/e2e/smoke.spec.ts` to run one file. Read the
trace and screenshot under `test-results/` when it fails; they say what broke,
not just that a timeout expired.

## When a check fails

- Fix the cause. Do not add a retry, a sleep, `.skip`, or a weaker assertion.
- Three rounds maximum. If it is still failing, stop and report: the command,
  the output, the hypotheses tried.
- Never edit `REVIEW.md`, `tests/`, or `scripts/verification.mjs` to make the
  change pass. Those judge the change and are read from the base branch.

## Done means

- `npm run verify` exits 0.
- The changed flow was exercised, not just compiled.
- No new console errors, failed requests, or hydration warnings.
- The commit carries a `Verified:` trailer (or an explicit
  `Verification-Skip: <reason>`). The trailer names the checks: typecheck,
  lint, format, unit, build, e2e.
