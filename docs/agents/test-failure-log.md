# Test failure log

Two-week evidence window for `AGENTS.md`. Every test failure fixed during the
window gets one row. Labels:

- **caught regression** — the test failed for a real behavior/security/data bug.
- **change detector** — the test only failed because intended code/text/layout
  changed and no user-visible contract broke.

Files that only accumulate change-detector rows are deleted after the window;
files with any caught regression stay. Never delete authorization, privacy,
migration or concurrency tests.

| Date | Test file | Failure fixed                            | Label | Evidence / PR |
| ---- | --------- | ---------------------------------------- | ----- | ------------- |
| —    | —         | Window starts with the CI speedup change | —     | —             |
