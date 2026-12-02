# 08: Версии сметы и сравнение

**What to build:** Перед отправкой бригадир сохраняет неизменяемую версию сметы, сравнивает версии по строкам и итогу и восстанавливает старую версию, не теряя текущую.

**Blocked by:** 3

**Status:** done

- [ ] Версия — полный неизменяемый снимок реквизитов, строк и итогов.
- [ ] Сравнение показывает добавленные, удалённые и изменённые строки и разницу итога.
- [ ] Восстановление создаёт новую версию, а не переписывает старую.
- [ ] Согласование, акт и PDF могут ссылаться на конкретную версию.

## Result

- Snapshot: `estimate_revision` stores an immutable JSON snapshot (schema
  version 1) of the document fields, adjustment, ordered sections and lines
  (id, kind, material links/norm/waste, cost, visibility, resolved quantity),
  and the totals shown. The row also carries a monotonic per-estimate number,
  note, author, kind (`manual`/`send`/`restore`) and timestamp. Hard-deleting
  the estimate leaves the snapshot readable by revision id.
- API for approval/PDF: `createEstimateRevision(userId, estimateId, { label, kind })`,
  `getEstimateRevisionForUser`, `getEstimateRevisionByIdForUser`,
  `compareEstimateRevisions` and `restoreEstimateRevision` in
  `app/lib/estimates/revisions.server.ts`; `revisionSnapshotToPdfSource` is the
  pure PDF seam. The owner PDF and both public share routes render
  `?revision=<id>`, and each version row links to its PDF.
- Compare matching rule: a line is the same line when its stable item id
  matches; snapshots preserve the live ids and restore writes them back, so a
  line keeps its identity through edits and restores. The comparison reports
  added/removed/changed lines with changed field keys and the totals delta.
- Restore replaces sections and lines in one transaction, writes the snapshot
  ids back, updates the document fields, unlinks deleted price items and
  appends a new `restore` version. Earlier versions are untouched.
- Tests: `tests/unit/estimate-revisions.test.ts` (immutability, monotonic
  numbers, compare, restore, hard-delete survival, ownership),
  `tests/unit/estimate-revisions-routes.test.ts` (route intents and 404s),
  `tests/e2e/estimate-revisions.spec.ts` (save → edit → compare → restore).
