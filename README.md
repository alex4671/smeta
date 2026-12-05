# Смета за 5 минут

Веб-сервис для бригадиров, прорабов и ИП в отделке: собрать смету из разделов
и позиций, посчитать итог, скачать аккуратный PDF и отправить заказчику ссылку
без регистрации. Бесплатный тариф — до трёх смет; «Смета» за 1 990 ₽/мес снимает
лимит, убирает подпись сервиса и включает логотип.

Стек: React Router 8 (framework mode, SSR), React 19, Mantine 10, TypeScript,
SQLite через Drizzle и Better Auth.

## Локальный запуск

Нужны Node.js 24 и npm 11.

```bash
npm install
cp .env.example .env.local   # заполните BETTER_AUTH_SECRET и DATABASE_URL
npm run db:migrate
npm run dev
```

Приложение откроется на <http://localhost:5173>. Минимально нужны
`DATABASE_URL` (по умолчанию `./data/app.db`) и `BETTER_AUTH_SECRET`
(сгенерировать: `npm run auth:secret`). ЮKassa, Яндекс OAuth и Nightmail
необязательны для локальной работы: без их ключей соответствующие кнопки
возвращают понятную ошибку, а остальное приложение работает.

Проверить production-сборку локально:

```bash
npm run build
PORT=3000 npm start
```

`npm start` не читает `.env.local` — переменные нужно задать в окружении.
В Docker образ собирается из `Dockerfile`; шрифты PDF лежат в `assets/fonts`
и копируются отдельным слоем.

## Проверки

```bash
npm run verify:fast   # typegen, tsc, oxlint, oxfmt и unit-тесты
npm run verify        # то же + production build + Playwright
npm run test:e2e -- tests/e2e/mvp-journey.spec.ts   # один сценарий
```

`npm run verify` запускается один раз перед коммитом и пишет штамп
`.verify/last-run.json`. Хуки включаются командой `npm run hooks:install`:
pre-commit прогоняет `verify:fast`, commit-msg добавляет trailer `Verified:`.

## Структура

- `app/routes/` — файловые маршруты: лендинг, сметы, редактор, профиль,
  оплата, публичная страница `/s/:token`.
- `app/lib/estimates/` — домен сметы, шаблоны, PDF и ссылки.
- `app/lib/billing/` — тарифы, подписка, платежи и entitlement.
- `tests/unit/` — чистые модули и property-тесты; `tests/e2e/` — реальные
  пользовательские сценарии.
- `docs/wiki/` — решения и карта кодовой базы; `GLOSSARY.md` — язык домена.

## Документация

- `AGENTS.md` — правила работы с репозиторием и проверками.
- `docs/wiki/index.md` — продукт, решения и кодовая база.
- `.scratch/smeta-mvp/spec.md` — утверждённая спека MVP и тикеты.
