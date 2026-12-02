# 09: Статусы, поиск и фильтры смет

**What to build:** Смета живёт в явной машине состояний: черновик, отправлена, просмотрена, согласована, в работе, завершена, архив, плюс отклонение с причиной. Список из десятков смет ищется, фильтруется и сортируется на сервере.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] Недопустимый переход статуса отклоняется сервером.
- [x] Публичные действия двигают статус только по разрешённым переходам.
- [x] Поиск и фильтры работают по статусу, клиенту, объекту и дате.
- [x] Список не грузит все строки смет и выдерживает 30+ документов.
- [x] Чужая смета по-прежнему 404.

## Result

Машина состояний, серверный список и UI готовы. `verify:fast` зелёный на
смерженном дереве, профильные e2e зелёные.

- **Status machine.** `app/lib/estimates/status.ts` — чистый автомат:
  `draft → sent → viewed → approved → in_progress → completed`, плюс
  `rejected` (обязательная причина) и `archived`. Разрешены `archive` из
  любого живого статуса, `unarchive → draft`, `reopen` из `rejected` в
  `draft`; повторный `view` — идемпотентный no-op, сохраняющий первый
  `viewedAt`. Все пары статус×событие проверены табличным тестом.
- **Persistence.** `app/lib/estimates/status.server.ts`:
  `moveEstimateStatus(userId, id, event, { reason })` проверяет владельца и
  пишет `status`, `sentAt`, `viewedAt`, `approvedAt`, `completedAt`,
  `rejectedAt`/`rejectionReason`, `archivedAt` одним условным UPDATE
  (текущий статус в WHERE), поэтому два гонящихся перехода дают одного
  победителя. Невалидный переход — `{ applied: false, reason:
  "invalid_transition" }` без записи; чужой или неизвестный id — `not_found`
  (роут отдаёт 404). Дубликат сметы всегда создаётся как `draft` без
  унаследованных дат и причины.
- **Public API.** `applyPublicEstimateStatus(estimateId, event, { reason })`
  принимает только `view | approve | reject` и идёт через тот же автомат;
  `send/start/complete/archive` публично недоступны. Тикет 12 согласует или
  отклоняет через него, тикет 18 не должен менять статус актом.
- **Schema.** Аддитивная миграция `0011_estimate-statuses.sql`: `status`
  (`draft` по умолчанию), `sent_at`, `viewed_at`, `approved_at`,
  `completed_at`, `rejected_at`, `rejection_reason`, `archived_at`, индекс
  `(user_id, status, created_at)`. Старые строки получают `draft`; чтение
  неизвестного значения тоже даёт `draft`.
- **List query.** `listEstimatePage(userId, query)` и URL-контракт
  `app/lib/estimates/list-query.ts`: поиск по названию, номеру, клиенту,
  объекту и адресу (регистронезависимо для кириллицы через SQLite-функцию
  `casefold`), фильтры `status`, `scope=active|archived|all`, `from`/`to`
  по дате создания, сортировки `newest|oldest|amount|status`, страница в 20
  строк с зажимом номера страницы. Итог считается в SQL из строк
  (`sum(round_half_up(qty*price/1000))` плюс скидка или наценка), секции и
  позиции в список больше не грузятся; агрегат проверяется на safe integer.
  Старый `listEstimates` оставлен как чтение всех смет владельца без секций.
- **UI.** `/estimates`: бейдж статуса, поиск, фильтр статуса, архивный
  scope, даты, сортировка, счётчик «Показано N–M из K», пагинация, пустые
  состояния «Пока нет смет» и «Ничего не найдено». Архив — отдельная кнопка
  с подтверждением и возвратом; удаление не тронуто. Форма фильтров
  перемонтируется по URL, поэтому «Сбросить» очищает поля. Проверено на
  360 px.
- **Tests.** `estimate-status` (таблица переходов, подписи, публичные
  события), `estimate-status-server` (полный путь, причина отклонения,
  архив, чужой id, публичный API, сброс копии), `estimate-list` (30 смет,
  страницы, SQL-итоги, поиск, статусы, архив, даты, сортировки),
  `estimate-list-query`, `estimate-list-route` (loader и archive/delete,
  409/404), `tests/e2e/estimate-statuses.spec.ts` (26 смет, поиск,
  статус-фильтр, архив с подтверждением, 31 смета на 360 px).
- **Verification.** `npm run verify:fast` — зелёный на ветке и повторно на
  смерженном дереве. Профильные e2e (`estimate-statuses`, `estimates`) —
  зелёные. Полный `npm run verify` — см. отчёт родительской сессии; до
  merge он падал на чужом устаревшем тексте в `billing-refund`, после merge
  этот тест обновлён.

Заметки:

- **10 (клиенты и объекты).** Поиск уже покрывает `client_name`,
  `object_name` и `address`; после появления FK нужно либо искать по
  связанным таблицам, либо оставить денормализованный текст для списка.
- **12 (согласование).** Вызывать `applyPublicEstimateStatus(id, "view" |
  "approve" | "reject", { reason })`; возврат в работу после отклонения —
  `moveEstimateStatus(..., "reopen")` или отдельный публичный сценарий.
  Повторный `view` безопасен и не перезаписывает первый `viewedAt`.
- **18 (акт).** Акт не двигает статус сметы: завершение остаётся событием
  `complete`, начало работ — `start`.
