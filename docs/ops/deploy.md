# Деплой: Dokploy и образ из GHCR

Дата первой записи: 2026-12-05.

Продолжение и открытые задачи: [launch-checklist.md](launch-checklist.md).

## Что где работает

- Панель: <https://panel.kulchenko.space> (Dokploy).
- Сервер: `109.73.193.151`, 2 CPU, 4 ГБ RAM, один экземпляр приложения.
- Проект: `smeta`, окружение `production`, сервис `smeta`.
- Домен: `https://smeta.kulchenko.space` → контейнер, порт `3000`,
  Let's Encrypt.
- Данные: named volume `smeta-data` → `/app/data` (SQLite и uploads).
- Почта: Nightmail, домен `st.kulchenko.space` проверен (DKIM/SPF),
  отправитель `hello@st.kulchenko.space`.

Сборка на самом сервере не проходит: при 4 ГБ RAM и загруженном хосте
Docker-сборка отменяется. Поэтому образ собирает GitHub Actions, а Dokploy
только запускает готовый образ.

## Образ

Workflow: `.github/workflows/build-image.yml`.

- Триггер: push в `main` (кроме docs/scratch/markdown) и ручной запуск.
- Образы: `ghcr.io/alex4671/smeta:latest` и
  `ghcr.io/alex4671/smeta:<sha>`.
- Пакет GHCR приватный. Для pull в Dokploy нужен GitHub PAT с
  `read:packages`; он хранится в Dokploy → Registry, не в репозитории.
- После успешной сборки workflow вызывает
  `DOKPLOY_DEPLOY_WEBHOOK`, если секрет задан в GitHub.

## Переменные окружения

Значения задаются в Dokploy → сервис `smeta` → Environment и не коммитятся.

Обязательные:

| Переменная                | Значение                                     |
| ------------------------- | -------------------------------------------- |
| `NODE_ENV`                | `production`                                 |
| `PORT`                    | `3000`                                       |
| `DATABASE_URL`            | `./data/app.db`                              |
| `UPLOAD_DIR`              | `./data/uploads` (только без Object Storage) |
| `BETTER_AUTH_URL`         | `https://smeta.kulchenko.space`              |
| `PUBLIC_ORIGIN`           | `https://smeta.kulchenko.space`              |
| `BETTER_AUTH_SECRET`      | 64 hex, `bun run auth:secret`                |
| `AUTH_TRUSTED_PROXY_HOPS` | `1`                                          |
| `TRUST_PROXY`             | `1` для вебхука ЮKassa за Traefik            |

Интеграции:

- `NIGHTMAIL_API_KEY`, `NIGHTMAIL_FROM_EMAIL` — вход и уведомления.
- `YANDEX_CLIENT_ID`, `YANDEX_CLIENT_SECRET` — вход через Яндекс.
- `YANDEX_ACCESS_KEY_ID`, `YANDEX_SECRET_ACCESS_KEY`, `YANDEX_BUCKET` —
  фото и планы этажей в Yandex Object Storage. Чтобы включить бакет, уберите
  `UPLOAD_DIR` из окружения сервиса: заданный `UPLOAD_DIR` принудительно
  оставляет файлы на локальном диске.
- `YOOKASSA_SHOP_ID`, `YOOKASSA_SECRET_KEY` — тестовый магазин на
  2026-12-05; `BILLING_ALLOW_TEST_PAYMENTS=false`.
- `BILLING_FISCAL_MODE=none`, `BILLING_TERMS_VERSION=2026-12-02`.
- `ANALYTICS_OWNER_EMAILS` — email владельца для `/analytics`.

Проверочный деплой 2026-12-05 использует `AUTH_REQUIRE_EMAIL_VERIFICATION=false`,
чтобы тестировщики не зависели от почты. Перед публичным запуском включить
`true` и проверить письмо, ссылку и повторную отправку.

## Первый деплой

1. Push в `main`; дождаться зелёного `build-image`.
2. В Dokploy добавить Registry `ghcr.io` с GitHub PAT (`read:packages`).
3. В сервисе выбрать источник Docker, образ
   `ghcr.io/alex4671/smeta:latest`, Registry `ghcr.io`.
4. Проверить домен, порт `3000`, HTTPS и volume `smeta-data:/app/data`.
5. Deploy. Контейнер сам применяет миграции и запускает `server.js`.
6. Проверить `/api/health`, лендинг, регистрацию, смету, PDF и публичную
   ссылку.

## Проверки после деплоя

```bash
curl -fsS https://smeta.kulchenko.space/api/health
curl -fsS https://smeta.kulchenko.space/robots.txt
curl -fsS https://smeta.kulchenko.space/sitemap.xml | head
curl -fsS -o /dev/null -w "%{http_code}\n" https://smeta.kulchenko.space/
```

Ожидается: `200`, `Sitemap: https://smeta.kulchenko.space/sitemap.xml`,
абсолютные `<loc>` на боевом домене, health с миграциями и heartbeat.

## Бэкапы

- Dokploy → Volume Backups → ежедневный бэкап `smeta-data` в S3/R2.
- SQLite копировать вместе с `-wal` (ADR-0001) или через
  `VACUUM INTO`; uploads — отдельным снапшотом.
- Раз в релиз проверять restore в пустой volume: миграции, health, чтение
  известной сметы и фото.
- Политика удаления аккаунта удаляет и файлы uploads; бэкапы живут по
  retention, поэтому удаление из бэкапов — отдельная операция.

## Откат

- Деплой тега `ghcr.io/alex4671/smeta:<previous-sha>`.
- Миграции только вперёд; destructive SQL в `drizzle/` не используется.
- При откате кода на старую схему проверить, что миграции совместимы.

## Dokploy MCP

Проект подключает официальный сервер `@dokploy/mcp` (stdio, `bun x -y`).
Конфигурация лежит в `.opencode/opencode.json` и исключена из git через
`.git/info/exclude`: файл содержит `DOKPLOY_API_KEY`, его нельзя коммитить.

- `DOKPLOY_URL=https://panel.kulchenko.space`
- `DOKPLOY_API_KEY` — ключ из Dokploy → Profile → API/CLI Keys.
- `DOKPLOY_TOOL_PRESET=core` — project, server, application. Расширять через
  `deploy` или `DOKPLOY_ENABLED_TAGS`, иначе сервер отдаёт 508 инструментов
  и клиент может не загрузить каталог.

Проверка: `opencode mcp list` должен показать `✓ dokploy connected`.
Ключ даёт полный доступ к Dokploy API; при утечке отозвать его в профиле и
сгенерировать новый.

## Открытые задачи на 2026-12-05

- Добавить `https://smeta.kulchenko.space/api/auth/callback/yandex` в
  redirect URI приложения Яндекс OAuth.
- Прописать вебхук ЮKassa тестового магазина на
  `https://smeta.kulchenko.space/api/webhooks/yookassa`.
- Поставить Яндекс.Метрику, Вебмастер и GSC; обновить CSP и политику.
- Включить `AUTH_REQUIRE_EMAIL_VERIFICATION=true` после проверки письма.
- Заполнить остальные юридические реквизиты и убрать баннер «Черновик» до
  публичного запуска и реальных платежей.
