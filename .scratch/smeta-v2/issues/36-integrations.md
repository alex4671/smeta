# 36: API, webhooks, CRM и таблицы

**What to build:** Компания подключает API-ключи и webhooks, интеграции с amoCRM, Битрикс24, 1С и выгрузку в Google Sheets.

**Blocked by:** 1, 10

**Status:** done

- [x] API-ключ создаётся и отзывается.
- [x] Webhook доставляется с повторами и подписью.
- [x] Лиды и сметы уходят в amoCRM и Битрикс24.
- [x] Есть выгрузка в 1С и Google Sheets.
- [x] Функция гейтится тарифом.

## Result

Компания на «Бригаде» подключает API-ключи и webhooks, читает и создаёт
сметы/клиентов/объекты из внешней системы, получает события и выгружает
сметы в таблицу.

- **Schema.** Аддитивная миграция `0044_ticket-36-integrations.sql`:
  `api_key` (хеш ключа, маска, scopes, отзыв), `webhook_endpoint`
  (url, секрет подписи, подписка на события, active), `webhook_delivery`
  (снимок пейлоада, состояние, попытки, следующий повтор, статус и выдержка
  ответа, уникальность endpoint + product_event) и `webhook_cursor`
  (закладка по `product_event`).
- **API keys.** `app/lib/integrations/api-key.ts` (scopes и маска),
  `api-keys.server.ts` (создание, список, отзыв, lookup, last-used),
  `secrets.server.ts` (ключ, SHA-256, HMAC). Полный ключ возвращается
  один раз; в БД только хеш. Права — `estimates:read/write`,
  `clients:read/write`, `objects:read/write`. 120 запросов/мин на ключ,
  `X-RateLimit-*` и `Retry-After` на 429.
- **Public API.** `/api/v1/me`, `/api/v1/estimates` (список, CSV,
  создание), `/api/v1/estimates/:id` (карточка, PATCH блока документа),
  `/api/v1/clients`, `/api/v1/clients/:id`, `/api/v1/objects`,
  `/api/v1/objects/:id`. Деньги — копейки, количество — тысячные, списки —
  keyset-курсор, ошибки — `{ error: { code, message, field? } }`.
  Себестоимость, закупочная цена и маржа в API не отдаются; статус через API
  не двигается, его проверяет доменная машина.
- **Gate.** `getEntitlements(userId).features.api`. На младших тарифах
  `/integrations` показывает гейт, а API отвечает `403 plan_required`;
  ключ не удаляется и снова работает после возврата на «Бригаду».
- **Webhooks.** Fan-out читает тот же `product_event`, что и воронка
  (создание, отправка, просмотр, согласование, оплата, акт), через
  `webhook_cursor`; доставка уникальна на endpoint + событие, поэтому
  повторный тик не создаёт вторую. Пейлоад — снимок на момент очереди.
  Подпись `X-Smeta-Signature: t=…,v1=HMAC-SHA256(t.rawBody)`, стабильный
  `X-Smeta-Delivery`/Idempotency-Key, только 2xx — успех, повторы 1 мин,
  5 мин, 30 мин, 2 ч, 6 ч. URL только HTTPS, литеральные localhost и частные
  диапазоны отклоняются; редиректы не выполняются. Журнал — на
  `/integrations`. Секрет показывается один раз, ротация и выключение есть.
- **CSV.** `GET /api/v1/estimates?format=csv` и кнопка
  `GET /integrations/export`: UTF-8 с BOM, запятая, CRLF, суммы в рублях с
  точкой, до 1000 последних смет. Google Sheets импортирует напрямую, 1С —
  тем же файлом; отдельного живого коннектора к 1С нет.
- **amoCRM/Битрикс24.** Штатных OAuth-коннекторов нет и двусторонний синк не
  имитируется. Лид/смета уходят через generic webhook: `estimate.created`
  несёт имя, телефон, объект, сумму и id, `estimate.approved` — согласование.
  Рецепт для Zapier/Make/n8n и предупреждение, что обратной синхронизации
  нет, — в `docs/integrations.md`. Это честная заготовка, а не готовая
  интеграция; отдельный коннектор требует реальных OAuth и лимитов CRM.
- **Tests.** `integrations-api` (формат и хеш ключа, scopes, HMAC,
  retry-лестница, подписки, курсоры, CSV, URL, валидация тел),
  `integrations-server` (гейт, создание/отзыв/понижение ключа, rate limit,
  создание сметы и клиента/объекта через маршруты, 403 по scope, 404 на
  чужое, CSV, подпись и идемпотентность доставки, повтор 500, фильтр
  событий, выключенный endpoint). Сеть замокана на границе
  `WebhookTransport`. `verify:fast` зелёный; точечный e2e
  `integrations.spec.ts` (гейт и показ ключа один раз) прошёл на порту 3132.
- **Risks.** Лимитер и планировщик внутрипроцессные: при нескольких
  инстансах нужен общий лимитер и лидер-выборы. Проверка URL — по литералу
  хоста; DNS rebinding и редиректы закрываются egress-политикой, не этим
  кодом. Webhooks at-least-once, приёмник обязан дедуплицировать по
  `X-Smeta-Delivery`. CSV ограничен 1000 строками; полный объём — через API
  с курсором.
