# 45: Убрать зависимость тестов от часового пояса и времени суток

**What to build:** Тест биллинговых продлений не должен падать в 00:00–03:00 локального времени. Сейчас он сравнивает UTC-форматированную дату с `toLocaleDateString("ru-RU")`. Привести тест и проверяемый код к одному часовому поясу, не ослабляя утверждения.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] Причина зафиксирована в тикете: где именно UTC встречается с локальным форматированием.
- [x] Тест проходит при TZ=UTC, Europe/Moscow и в локальной зоне, включая полночь.
- [x] Утверждения не ослаблены: проверяется та же бизнес-дата, а не «любая дата».
- [x] Найденные соседние тесты с той же ошибкой исправлены или перечислены.
- [x] `npm run verify:fast` зелёный.

## Result

**Root cause.** `renewals.server.ts` labels the billing period with `formatRuDate`, which deliberately prints UTC calendar parts so receipts, emails and provider descriptions do not drift with the server timezone. `billing-renewals.test.ts` compared that label with `oldEnd.toLocaleDateString("ru-RU")`, which prints local parts. In UTC+3, between 00:00 and 03:00 the local date is one day ahead of UTC, so the assertion failed (received `30.11.2026`, expected `01.12.2026`).

**Fix.** The product code is correct and was left unchanged. Commit `8cfd644` ("Fix tariff-era copy and e2e pins") replaced the local formatter in the test with `formatRuDate(oldEnd)`, so the same business date is still asserted in the app's timezone-stable convention. This branch adds a fixed-clock regression test at `2026-12-02T21:30:00.000Z` (00:30 in Moscow) that pins the UTC label `30.11.2026` and asserts the local label `01.12.2026` does not leak into the provider description.

**Sweep.** No other billing test uses `toLocaleDateString`, `toLocaleTimeString`, `toDateString`, or local `getDate`/`getMonth`/`getFullYear`. The renewal, charge-notice (email), dunning, refund and receipt tests already compare against `formatRuDate`, and app code formats dates only with UTC parts.

**Verification.** `npm run verify:fast`; `tests/unit/billing-renewals.test.ts` also run under `TZ=UTC`, `TZ=Europe/Moscow` and `TZ=America/New_York`.
