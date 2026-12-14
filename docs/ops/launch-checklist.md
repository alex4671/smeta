# Что осталось до публичного запуска

Дата: 2026-12-05. Состояние на коммите `696e188` (включает `f274861`
«Change color»). Это handoff для следующей сессии: проверочный деплой уже
работает, публичный запуск с реальными платежами — нет.

## Сейчас работает

- Сайт: <https://smeta.kulchenko.space> — 200, HTTPS, HTTP→HTTPS 308.
- `/api/health` — 200, миграции и планировщики запущены.
- Dokploy: проект `smeta`, сервис `smeta`, приложение
  `smeta-app-azqyui`, домен `smeta.kulchenko.space`, том
  `smeta-data:/app/data`.
- Образ: `ghcr.io/alex4671/smeta:latest` из GitHub Actions
  (`.github/workflows/build-image.yml`). На сервере не собирать: 4 ГБ RAM
  и 2 CPU, сборка отменяется.
- Бэкап: ежедневный volume backup в R2, 00:00 UTC, keep 7, контейнер
  останавливается на время копирования. Один прогон и restore в чистый том
  проверены.
- Полный `bun run verify` в GitHub Actions на `696e188` — success.
- Dokploy MCP: `opencode mcp list` → `✓ dokploy connected`
  (`.opencode/opencode.json`, пресет `core`, ключ исключён из git).
- QA-аккаунт после проверки удалён; база чистая.

Подробности деплоя и MCP: [deploy.md](deploy.md).

## P0 — без этого нельзя принимать реальные деньги

- [ ] **Юридические реквизиты.** Заполнить `app/lib/legal/operator.ts`:
      название/ФИО, ИНН, ОГРНИП/ОГРН, адрес, банк, счёт. Проверить тексты
      оферты/политики/возвратов/согласий у юриста, убрать баннер
      `LEGAL_DRAFT_NOTE` из `app/components/legal/LegalDocumentPage.tsx`,
      поднять версии `app/lib/legal/version.ts` и `BILLING_TERMS_VERSION`.
      Сейчас в документах остаются `[ИНН]`, `[ОГРНИП]` и баннер «Черновик».
      Владелец: прислать реквизиты и подтверждение юридической проверки.
- [ ] **Яндекс OAuth.** Добавить в приложение Яндекс OAuth redirect URI
      `https://smeta.kulchenko.space/api/auth/callback/yandex`, проверить
      вход через `/auth/yandex` на боевом домене. Ключи
      `YANDEX_CLIENT_ID/SECRET` уже в Dokploy env. Без этого вход по email
      работает, Яндекс — нет.
- [ ] **ЮKassa.** Сейчас тестовый магазин. До реальных денег: боевые ключи,
      вебхук `https://smeta.kulchenko.space/api/webhooks/yookassa`,
      `BILLING_ALLOW_TEST_PAYMENTS=false`, фискальный режим и чеки,
      `BILLING_FISCAL_MODE`, проверка IP allowlist, один реальный платёж и
      возврат. Владелец: доступ к кабинету ЮKassa и решение по юрлицу/чекам.
- [ ] **Подтверждение почты.** Включить
      `AUTH_REQUIRE_EMAIL_VERIFICATION=true` в Dokploy environment,
      передеплоить и проверить: регистрация → письмо → вход. Домен
      `st.kulchenko.space` в Nightmail проверен (DKIM/SPF).
- [ ] **Аналитика и SEO.** Яндекс.Метрика (счётчик, CSP `mc.yandex.ru`,
      consent, цели `signup`, `estimate_created`, `share_link_copied`,
      `estimate_approved`, `payment_succeeded`, `audit_created`), Яндекс
      Вебмастер и GSC (`YANDEX_VERIFICATION`, `GOOGLE_SITE_VERIFICATION`),
      UTM. Нужны ID счётчика и доступы.
- [ ] **Мониторинг.** Внешний uptime на `/api/health`, алерт на 503 и
      `stale`, контроль диска и ретенции логов. Сейчас есть только Docker
      healthcheck.

## P1 — безопасность и 152-ФЗ

Основание: `.scratch/launch/security-readiness.md`.

- [ ] **clientIp / rate limit** (`app/lib/auth/rate-limit.server.ts`).
      Убедиться, что Traefik перезаписывает `X-Forwarded-For`; иначе клиент
      может подделать IP. Без заголовка все попадают в bucket `unknown`.
- [ ] **SSRF в webhook** (`app/lib/integrations/webhook-url.ts`,
      `webhooks.server.ts`). Резолвить host и отклонять private/link-local/
      loopback/metadata на момент доставки, пиннить IP.
- [ ] **152-ФЗ.** DeepSeek/Telegram/Nightmail либо выключить в проде, либо
      добавить в политику и согласия с целями/странами; consent на форме
      `/audit`; consent на лид-форме `/b/:slug`; подтвердить локализацию
      первичной БД/uploads в РФ; уведомление РКН о трансграничной передаче.
- [ ] **Удаление аккаунта и бэкапы.** Код удаляет uploads, но бэкапы живут
      по retention; описать удаление из бэкапов.
- [ ] **`NODE_ENV=production`.** Dockerfile его ставит; `bun run start` без
      него включает dev-семантику. Не запускать прод вручную без `NODE_ENV`.

## P1 — продукт и доверие

Основание: `.scratch/launch/product-readiness.md`.

- [ ] **Публичная страница на Free** (`app/lib/i18n/messages.ts`): блок
      оплаты сначала обещает оплату, затем пишет «недоступна». На Free скрыть
      блок или нейтрально объяснить, что исполнитель не подключил оплату.
- [ ] **Незавершённый checkout** (`/billing`, `/account`): состояние
      «Ожидает оплаты» выглядит как выбранный тариф. Добавить «Оформление не
      завершено», отмену заявки и автоистечение pending.
- [ ] **Демо** (`app/components/demo/DemoEditor.tsx`): текст обещает
      сохранение в браузере, но правки теряются без «Сохранить». Автосохранять
      или переписать обещание.
- [ ] **Тарифные гейты.** `features.priceBook` и `features.telegram` всё
      ещё никто не читает. Либо гейтить прайс-лист и Telegram на Free, либо
      убрать их из продающих текстов (из highlights уже убраны).
- [ ] **Поддержка.** Email `al.kulchenko@gmail.com` добавлен в футер и
      legal. Нет страницы контактов, Telegram и срока ответа/SLA; «Приоритетная
      поддержка» убрана из «Бизнеса».
- [ ] **Дубли H1 и английские aria-label** на `/login`, `/signup`
      (`app/components/AuthCard.tsx`), OG-обложка 1200×630 вместо 512×512.

## P2/P3 из аудитов

- `.scratch/launch/ops-readiness.md`
- `.scratch/launch/product-readiness.md`
- `.scratch/launch/security-readiness.md`

Там перечислены остальные P2/P3: лендинг/FAQ, demo, пустые состояния,
SEO-мелочи, письма, лимиты, UX.

## Как продолжить деплой

1. `git push origin main` → GitHub Actions `build-image` собирает
   `ghcr.io/alex4671/smeta:latest` и `:<sha>`.
2. Дождаться зелёного `build-image`.
3. Задеплоить: Dokploy UI → сервис `smeta` → Deploy, либо MCP
   `application-deploy` с `applicationId=4qNZxc7O3V_hpBhG-LuWB`.
4. Проверить `/api/health`, лендинг, вход, смету, PDF, публичную ссылку.

MCP:

```sh
opencode mcp list          # ✓ dokploy connected
```

Инструменты: `application-one`, `application-deploy`,
`application-saveEnvironment`, `domain-*`, `deployment-*`. Пресет
`core`; расширить — `DOKPLOY_TOOL_PRESET=deploy` в
`.opencode/opencode.json`.

## Как проверить

```sh
curl -fsS https://smeta.kulchenko.space/api/health
curl -fsS https://smeta.kulchenko.space/robots.txt
curl -fsS https://smeta.kulchenko.space/sitemap.xml | head
curl -sSI http://smeta.kulchenko.space/ | head -3   # 308 → https
```

Ожидается: health 200, sitemap с `https://smeta.kulchenko.space`,
308 на HTTP, `/data/app.db` → 404, `POST /api/health` → 405.

## Открытые решения владельца

- Реквизиты и юридическая проверка документов.
- Боевая ЮKassa: когда и на каком юрлице, фискальный режим.
- Яндекс.Метрика: номер счётчика и согласие на cookie-баннер.
- Цена: каталог 0/690/1 490/2 990/6 990; в старых текстах/wiki ещё
  встречается 1 990 ₽ — проверить перед рекламой.
- Оставлять ли `smeta.kulchenko.space` или переезжать на отдельный домен.

## Грабли

- Не собирать образ в Dokploy на этом сервере — только GHCR.
- SQLite — один писатель; одна реплика. Второй контейнер сломает данные.
- Volume backup останавливает контейнер на время копирования.
- `.opencode/opencode.json` содержит Dokploy API key и исключён через
  `.git/info/exclude`; при потере ключа создать новый в Profile →
  API/CLI Keys.
- `AUTH_REQUIRE_EMAIL_VERIFICATION=false` сейчас: любой email получает
  доступ без подтверждения.
- `BILLING_ALLOW_TEST_PAYMENTS=false`: тестовый платёж не выдаёт доступ.
- GitHub Actions secret `DOKPLOY_DEPLOY_WEBHOOK` не задан: после сборки
  образа деплой запускается вручную.
- Бэкап в R2 содержит тестовые данные QA-аккаунта до удаления; живёт по
  retention (7 копий).
