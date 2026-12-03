# Интеграции, API и webhooks

Публичный API и исходящие webhooks доступны на тарифе «Бригада»: это флаг
`api` в карте возможностей (`app/lib/billing/entitlements.ts`). Ключ,
созданный на «Бригаде», перестаёт работать при понижении тарифа: ответ
`403 plan_required`, сам ключ не удаляется, а уже настроенные webhooks
перестают отправляться: новые доставки не ставятся в очередь, а поставленные
раньше закрываются как `skipped` с причиной `plan_required`.

Настройки — `/integrations`. Ключ и секрет webhook показываются один раз, при
создании или смене секрета. Значения хранятся так:

- API-ключ — только SHA-256 хеш и маска для списка.
- Секрет webhook — в БД, потому что сервер должен подписывать каждый запрос;
  в браузер и логи он не попадает.
- Пейлоады, URL и секреты не пишутся в журнал событий.

## Аутентификация

```http
Authorization: Bearer smeta_sk_...
```

Допустим и `X-API-Key`, но `Authorization: Bearer` — основной способ.
Проверить ключ на установке: `GET /api/v1/me` вернёт `keyId` и `scopes`.

Права (scopes) выдаются отдельно на чтение и запись:

| Scope                            | Что разрешает                           |
| -------------------------------- | --------------------------------------- |
| `estimates:read`                 | список и карточка смет, CSV             |
| `estimates:write`                | создание сметы и правка блока документа |
| `clients:read` / `clients:write` | клиенты                                 |
| `objects:read` / `objects:write` | объекты                                 |

Лимит — 120 запросов в минуту на ключ. Заголовки `X-RateLimit-Limit`,
`X-RateLimit-Remaining`; при 429 есть `Retry-After`. Лимитер
внутрипроцессный, как и остальные лимиты приложения: при нескольких
инстансах нужен общий счётчик.

## Единицы

- Деньги — целые копейки: 100 ₽ = `10000`.
- Количество — целые тысячные: 12,5 = `12500`.
- Даты документа — строка `ГГГГ-ММ-ДД`, остальные даты — ISO 8601.
- `status` — `draft`, `sent`, `viewed`, `approved`, `in_progress`,
  `completed`, `rejected`, `archived`.

## Ошибки

```json
{
  "error": {
    "code": "invalid_request",
    "message": "Укажите title.",
    "field": "title"
  }
}
```

| HTTP | code                 | Когда                                    |
| ---- | -------------------- | ---------------------------------------- |
| 400  | `invalid_request`    | битый JSON, неверное поле, плохой cursor |
| 401  | `unauthorized`       | нет ключа, ключ отозван или неверен      |
| 403  | `forbidden`          | у ключа нет нужного scope                |
| 403  | `plan_required`      | у владельца нет возможности `api`        |
| 404  | `not_found`          | чужой или отсутствующий объект           |
| 405  | `method_not_allowed` | неподдерживаемый метод, есть `Allow`     |
| 413  | `payload_too_large`  | тело больше 256 КБ                       |
| 429  | `rate_limited`       | исчерпан лимит ключа                     |
| 500  | `server_error`       | непредвиденная ошибка                    |

Чужой объект всегда 404, а не 403: API не подтверждает существование строки
другого владельца.

## Пагинация

`GET /api/v1/estimates?limit=50&cursor=...` и так же для клиентов и объектов.
`limit` — 1–100, по умолчанию 50. В ответе:

```json
{ "data": [ ... ], "nextCursor": "eyJhdCI6..." }
```

`nextCursor: null` — страница последняя. Курсор непрозрачный: не собирайте
его сами и не меняйте. Это keyset-пагинация по времени создания и id, поэтому
новые строки между запросами не сдвигают страницы.

## Сметы

### Список

`GET /api/v1/estimates?status=approved&limit=50`

Элемент списка: `id`, `title`, `number`, `status`, `statusLabel`,
`clientId`, `objectId`, `clientName`, `objectName`, `totalMinor`,
`sectionCount`, `createdAt`, `updatedAt`. `totalMinor` считается тем же SQL,
что и в интерфейсе.

### Карточка

`GET /api/v1/estimates/:id` — документ, разделы и строки. В строке есть
`quantityMilli`, `unitPriceMinor`, `totalMinor`, `kind`, `clientVisible`.
Себестоимость, закупочная цена и маржа в API не отдаются.

### Создание

`POST /api/v1/estimates`

```json
{
  "title": "Ремонт кухни",
  "clientName": "Мария",
  "clientPhone": "+7 900 000-00-00",
  "objectName": "Кухня на Ленина",
  "address": "ул. Ленина, 1",
  "sections": [
    {
      "title": "Работы",
      "items": [
        {
          "name": "Плитка",
          "unit": "м²",
          "quantityMilli": 12500,
          "unitPriceMinor": 100000
        }
      ]
    }
  ]
}
```

До 50 разделов и 500 строк за запрос. Если передан `clientId` или
`objectId`, карточка должна принадлежать владельцу ключа, а её имя/телефон
или адрес подставятся в снимок документа. Смета создаётся в статусе `draft`
и подчиняется лимиту смет тарифа.

### Правка

`PATCH /api/v1/estimates/:id` — только блок документа: `title`, `number`,
`documentDate`, `validUntil`, `clientId`, `objectId`, `clientName`,
`clientPhone`, `objectName`, `address`, `note`. Непереданные поля
сохраняются. Статус через API не меняется: переходы проверяет доменная машина
состояний, и обход её из интеграции запрещён намеренно.

## Клиенты и объекты

- `GET /api/v1/clients`, `GET /api/v1/clients/:id`
- `POST /api/v1/clients` — `name` обязателен, `phone`, `note`,
  `nextAction` необязательны.
- `PATCH /api/v1/clients/:id` — любые из этих полей.
- `GET /api/v1/objects`, `GET /api/v1/objects/:id`
- `POST /api/v1/objects` — `name` обязателен, `address`, `clientId`,
  `note` необязательны.
- `PATCH /api/v1/objects/:id` — любые из этих полей.

Создание и правка идут через те же доменные функции, что интерфейс, поэтому
предупреждение о похожем имени возвращается как `duplicate: true`, а не
склеивает карточки.

## CSV для Google Sheets и 1С

- `GET /api/v1/estimates?format=csv` (нужен `estimates:read`).
- Или кнопка на `/integrations`: `GET /integrations/export` под сессией.

Формат: UTF-8 с BOM, запятая, CRLF, суммы в рублях с точкой. Колонки:
`id,title,number,status,client,object,created_at,total_rub`. Выгружается до
1000 последних смет; для полного объёма используйте API с `nextCursor`.

Google Sheets: «Файл → Импорт → Загрузить». 1С: загрузка из файла с теми же
колонками; при необходимости переименуйте заголовки в правилах обмена.
Отдельного живого коннектора к 1С нет — это честная выгрузка, а не
двусторонняя синхронизация.

## Webhooks

Создание: `/integrations`. События:

| Событие                     | Когда                      |
| --------------------------- | -------------------------- |
| `estimate.created`          | смета создана              |
| `estimate.sent`             | впервые отправлена клиенту |
| `estimate.viewed`           | клиент открыл ссылку       |
| `estimate.approved`         | клиент согласовал          |
| `estimate.payment_received` | пришла оплата по смете     |
| `estimate.act_issued`       | выставлен акт              |

Подписка — `*` или выбранные события. URL только HTTPS; литеральные
localhost и частные диапазоны отклоняются. Это первая линия защиты, а не
полный SSRF-контроль: на проде исходящий трафик стоит ограничить egress-
политикой.

### Пейлоад

```json
{
  "id": "estimate.payment:9b1...",
  "type": "estimate.payment_received",
  "occurredAt": "2026-12-03T12:00:00.000Z",
  "apiVersion": "2026-12-03",
  "data": {
    "estimate": {
      "id": "8c2...",
      "title": "Ремонт кухни",
      "number": "12/2026",
      "status": "approved",
      "clientId": "...",
      "objectId": "...",
      "clientName": "Мария",
      "clientPhone": "+7 900 000-00-00",
      "objectName": "Кухня",
      "address": "ул. Ленина, 1",
      "totalMinor": 1250000,
      "createdAt": "...",
      "updatedAt": "..."
    },
    "payment": {
      "id": "...",
      "amountMinor": 400000,
      "paidAt": "...",
      "method": "transfer",
      "status": "succeeded",
      "provider": null
    }
  }
}
```

Пейлоад — снимок на момент постановки в очередь: последующая правка сметы не
меняет уже отправленное тело. `data.payment` есть только у оплаты,
`data.act` — только у акта.

### Подпись

Заголовки:

```
X-Smeta-Signature: t=1764763200,v1=5f2c...
X-Smeta-Timestamp: 1764763200
X-Smeta-Event: estimate.approved
X-Smeta-Delivery: 0d9e...
Idempotency-Key: 0d9e...
```

Подпись — HMAC-SHA256 по строке `<t>.<сырое тело>` секретом приёмника,
lowercase hex. Проверка на Node:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

function verify(secret, header, rawBody) {
  const match = /^t=(\d+),v1=([0-9a-f]+)$/.exec(header);
  if (!match) return false;
  const [, t, v1] = match;
  const expected = createHmac("sha256", secret)
    .update(t + "." + rawBody)
    .digest("hex");
  return (
    expected.length === v1.length &&
    timingSafeEqual(Buffer.from(expected), Buffer.from(v1))
  );
}
```

Проверяйте и свежесть `t` (например, ±5 минут), чтобы старый запрос нельзя
было переиграть. Тело нужно проверять до JSON-разбора.

### Повторы и идемпотентность

Успех — только 2xx. Остальное повторяется: 1 мин, 5 мин, 30 мин, 2 ч, 6 ч,
затем доставка остаётся `failed`. `X-Smeta-Delivery` не меняется между
повторами: храните его и не создавайте вторую сущность по тому же
идентификатору. Журнал доставок виден на `/integrations`.

### Интеграции с amoCRM и Битрикс24

Готовых живых коннекторов в этой версии нет, и двусторонний синк не
имитируется. Рабочий путь:

1. Создайте webhook на свой приёмник (Zapier, Make, n8n или собственный
   сервис).
2. Подпишитесь на `estimate.created` (лид) и `estimate.approved` (сделка).
3. Из пейлоада возьмите `data.estimate.clientName`, `clientPhone`, `title`,
   `totalMinor` и `id`; создайте контакт и сделку в CRM.
4. Изменения из CRM обратно в смету не приходят: API для этого не
   предназначен, а статус сметы двигает только продукт.

Это документированная заготовка, а не готовая интеграция. Если нужен
штатный коннектор, он делается отдельным тикетом с реальными OAuth и
лимитами CRM.

## Переменные окружения

```
# Как часто внутрипроцессный планировщик отправляет webhooks.
WEBHOOK_INTERVAL_MS=30000
```

Секреты интеграций не читаются из окружения: API-ключ и секрет webhook
генерируются в приложении и хранятся в БД. `BETTER_AUTH_URL` на подпись не
влияет.

## Ограничения

- API-лимит и планировщик работают в одном процессе; при горизонтальном
  масштабировании нужен общий лимитер и лидер-выборы для тика.
- URL проверяется по литералу хоста; DNS rebinding и редиректы закрываются
  сетевой политикой, а не этим кодом. Редиректы намеренно не выполняются
  (`redirect: "manual"`).
- Webhooks — at-least-once, не exactly-once. Дедупликация на стороне
  приёмника обязательна.
- CSV — снимок списка, не инкрементальный экспорт. Для больших объёмов
  используйте API с курсором.
