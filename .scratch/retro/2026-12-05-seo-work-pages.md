# Retro: SEO work-pages orchestrator run (2026-12-05)

Source: retrospective over orchestrator session `ses_db994fe1cffe3zlRMqxFDhxV7G`
and its implementer/debug sessions, covering commits `c3fafaf` (ten work
pages) and `77faeaa` (wiki) on top of `5fed128` (verify-speed rework).

User approved pursuing all candidates below (2026-12-05). Work must be
sequenced because several touch `AGENTS.md` and `docs/agents/verification.md`.

## 1. Full gate flakes under 3 E2E shards — APPROVED

Evidence: recurring failures on `estimate-import`, `price-import`,
`estimate-revisions`; each isolated spec passes; `E2E_SHARDS=1` green.
`playwright.config.ts` warns that >1 browser turns correct actions into
timing failures, yet `scripts/e2e-shards.mjs` defaults 3 locally.
Change: `scripts/verify.mjs` passes `E2E_SHARDS ?? "1"`; standalone
`test:e2e:sharded` keeps 3; update the `E2E_SHARDS` sentence in `AGENTS.md`
and the table in `docs/agents/verification.md`.

## 2. Stamp hashes HEAD, docs-only commit gets `Verified: none` — APPROVED

Evidence: `scripts/verify-fingerprint.mjs` hashes `git rev-parse HEAD`;
`docs/agents/verification.md` promises docs/.scratch edits do not invalidate;
`77faeaa` got `Verified: none`; `verification.mjs status` reports unusable.
Change: hash contents of non-doc tracked + untracked files (deleted file =
sentinel) so a commit does not change the fingerprint; add
`tests/unit/verification-fingerprint.test.ts` (code edit invalidates, docs
edit does not, commit does not). Document `Verification-Skip: <reason>` in
`AGENTS.md`. Stop telling agents to author the trailer; the hook owns it.

## 3. `content-seo.test.ts:241` hard-codes `2026-12-05` — APPROVED

Change: assert per-guide `updatedAt` occurrences (count per date) instead of
one literal date. Keep the assertion as strong as before. Do not weaken other
checks.

## 4. No guide contract test — APPROVED

Evidence: implementers hand-built validators for 6–7 sections, 6–7 numbered
errors, 7–9 checklist items, warning callout, `qty × price = sum`.
Change: add `tests/unit/guide-contract.test.ts`, scoped to the
`smeta-na-*` work-guide family, tolerating grouped rows. It must pass on the
current 20 guides. Judgement rules stay in `REVIEW.md`.

## 5. No documented way to spawn a subagent — APPROVED (global setup)

Evidence: orchestrator spent ~100 steps discovering
`opencode run --agent general --auto`; chief-of-staff SKILL says "spawn a
subagent" with no command. Verify `opencode run --help` before writing.
Change: short "Spawning" block in
`C:\Users\alkul\.agents\skills\chief-of-staff\SKILL.md` (exact recipe,
UTF-8 temp file for prompts, background run, read final report). Add a pointer
in `implement-spec/SKILL.md`: worktrees are optional when tickets share a
registry file; keep one tree and partition files.

## 6. Windows shell traps — APPROVED (global setup)

Evidence: no `bun` binary in PowerShell (Code Mode has Bun), `Get-Content`/
`Select-String` mangle Cyrillic, prompts passed via
`[IO.File]::ReadAllText(path, UTF8)`.
Change: three lines in `C:\Users\alkul\.config\opencode\AGENTS.md`
(use node/esbuild not `bun`; read tool or `rg` for Cyrillic; temp file for
multi-line prompts).

## 7. `plan.md` is 53 KB and truncates at Appendix B — APPROVED

Evidence: `read` returned 35,610 chars with `next: 455`; Appendix B is real
but looked empty. §4.1 describes a markdown-frontmatter pipeline never built.
Change: move the Appendix A page table to `.scratch/seo-ru/pages.md`, link it,
correct §4.1 to the TS-module pipeline, fix the spec sentence claiming
Appendix A lacks the ten work pages. Do not restructure other sections.

## Constraint

`docs/wiki/index.md` has the user's uncommitted SEO-line edit. Do not alter
that line and do not commit that file.
