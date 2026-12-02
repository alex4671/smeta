# 44: Изоляция e2e по worktree

**What to build:** Каждый git worktree может независимо запускать Playwright: свой порт, свой файл БД, teardown убивает только свой сервер. Это инфраструктурная правка, а не продуктовый тикет.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] Порт и URL берутся из env (например `E2E_PORT`, по умолчанию 3100); два worktree с разными портами не конфликтуют.
- [x] БД берётся из env (например `E2E_DATABASE_URL`), по умолчанию `./data/app.db`; миграции и сиды используют её.
- [x] Global teardown завершает только сервер своего порта, а не любой слушатель 3100.
- [x] `npm run test:e2e` без env ведёт себя как раньше; в docs/agents/verification.md описано, как запускать в worktree.
- [x] Проверено двумя параллельными запусками (или одним запуском на нестандартном порту) без падения.

## Result

`tests/e2e/env.ts` — единственный источник настроек запуска:

- `E2E_PORT` (по умолчанию 3100) задаёт Playwright `baseURL`, `PORT` и `url` webServer.
- `E2E_DATABASE_URL` (по умолчанию `./data/app.db`, с фолбэком на `DATABASE_URL`) передаётся миграции и серверу как `DATABASE_URL`; сырые SQL-сиды читают его же.
- `E2E_SERVER_PID_FILE` — внутренний: `scripts/e2e-serve.mjs` пишет pid в `node_modules/.cache/smeta-e2e/server-<port>.pid` перед импортом `server.js`, а global teardown завершает только этот pid и только если он всё ещё слушает свой порт. Файл лежит внутри worktree, поэтому чужой сервер не трогается; запуск, переиспользовавший уже живой сервер, файла не пишет и ничего не убивает.

Проверка: два параллельных `npm run test:e2e` (health на 3201 с `./data/e2e-3201.db` и landing на 3202 с `./data/e2e-3202.db`) — оба зелёные, каждый teardown остановил свой pid. Плюс `npm run verify:fast`.
