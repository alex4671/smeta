# Карта кодовой базы стартера

Состояние: коммит `495d769` (рабочее дерево: добавлен только `docs/wiki/` и
`week-1-niche.md`). Документ описывает то, что есть в коде, а не то, что
планируется. Термины — по `GLOSSARY.md`.

## 1. Стек, рантайм, допущения деплоя

| Слой        | Факт                                                                                                                                                                                  |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Framework   | React Router 8.5.3, framework mode, `ssr: true` (`react-router.config.ts`), файловые маршруты через `flatRoutes()` (`app/routes.ts`)                                                  |
| UI          | React 19.3.1, Mantine 10.0.0-alpha.0 (`@mantine/core`, `@mantine/notifications`), `@tabler/icons-react` 3.53.0                                                                        |
| Язык        | TypeScript 7.0.2, strict, `verbatimModuleSyntax`, алиасы `~/*` → `./app/*`, `@emails/*` → `./emails/*`                                                                                |
| Сборка      | Vite 8.4.0 + `@react-router/dev` + React Compiler; `bun run build` → `build/client`, `build/server`                                                                                   |
| Прод-сервер | `server.js` → `srvx.serve` с `trustProxy: true`; middleware из `server/app.js`: статика `/assets/*` (immutable, 1 год), прочие файлы `build/client` (1 час), лог, gzip для SSR/данных |
| Node        | `>=24 <25`, Bun exact canary in `.bun-version`                                                                                                                                        |
| БД          | SQLite (better-sqlite3 13.2.0) + Drizzle 0.45.4; `DATABASE_URL` по умолчанию `./data/app.db`                                                                                          |
| Auth        | Better Auth 1.7.28 (email/пароль, Яндекс OAuth, верификация, сброс), drizzle-адаптер                                                                                                  |
| Биллинг     | YooKassa через собственный `fetch`-шлюз, без SDK (ADR-0002)                                                                                                                           |
| Почта       | Nightmail + React Email (`emails/`)                                                                                                                                                   |
| Валидация   | zod 4.6.7                                                                                                                                                                             |
| Тесты       | Bun test 5.1.2 + fast-check 4.11.0, Playwright 1.65.1 (chromium)                                                                                                                      |

Рантайм-допущения:

- **Один процесс на один файл БД** — ADR-0001 (`docs/adr/0001-sqlite-single-writer.md`).
  WAL, `busy_timeout = 5000`, `foreign_keys = ON` в `app/lib/db/db.server.ts`.
  Лимитеры в памяти процесса; кэш сессии в куки намеренно не включён.
- **Всё состояние подписки — наше** — ADR-0002: YooKassa не умеет подписки,
  продление делает внутрипроцессный тик, отмена — запись на нашей стороне.
- **Деньги — целые минорные единицы** (копейки). Провайдерский decimal
  производится только на границе шлюза.
- **Docker** (`Dockerfile`): multi-stage; в runtime копируются `package.json`,
  `node_modules` (prod), `server.js`, `server/`, `drizzle/`, `scripts/`, `build/`.
  Единственный записываемый каталог — том `/app/data`. `CMD` сначала гоняет
  `node scripts/migrate.mjs`, затем `exec node server.js`; healthcheck —
  `/api/health`.
- **Прод не читает `.env`**; переменные задаёт хост. `BETTER_AUTH_URL` —
  публичный origin, от него зависят куки и ссылки (`app/lib/auth/urls.ts`).
- **Env-переключатели биллинга**: `BILLING_RENEWALS_ENABLED` (по умолчанию on),
  `BILLING_ANNUAL_ENABLED` (on), `BILLING_ALLOW_TEST_PAYMENTS` (off),
  `BILLING_FISCAL_MODE` (`none`), `BILLING_TERMS_VERSION` (`2026-12-01`).

## 2. Карта маршрутов и паттерн auth-guard

Тип маршрута задаётся именем файла: `app/routes.ts` — только `flatRoutes()`.
Типы — из сгенерированных `./+types/<route-id>` (`Route.LoaderArgs`,
`Route.ActionArgs`, `Route.ComponentProps`, `Route.MiddlewareFunction`,
`Route.ErrorBoundaryProps`); генерация — `react-router typegen` внутри
`bun run typecheck`, каталог `.react-router/types` подключён в `tsconfig.json`.

| URL                      | Файл                                       | Guard                                   |
| ------------------------ | ------------------------------------------ | --------------------------------------- |
| `/`                      | `app/routes/_index.tsx`                    | публичный; демо-действие `intent=greet` |
| `/login`                 | `app/routes/_auth.login.tsx`               | `_auth` layout, `requireGuest`          |
| `/signup`                | `app/routes/_auth.signup.tsx`              | `_auth` layout, `requireGuest`          |
| `/forgot-password`       | `app/routes/_recovery.forgot-password.tsx` | без guard (намеренно)                   |
| `/reset-password`        | `app/routes/_recovery.reset-password.tsx`  | без guard (намеренно)                   |
| `/verify-email`          | `app/routes/verify-email.tsx`              | публичный                               |
| `/auth/yandex`           | `app/routes/auth.yandex.tsx`               | публичный, loader-redirect              |
| `/api/auth/callback/*`   | `app/routes/api.auth.callback.$.tsx`       | Better Auth handler                     |
| `/api/logout`            | `app/routes/api.logout.ts`                 | resource route, POST + same-origin      |
| `/api/health`            | `app/routes/api.health.ts`                 | resource route, без auth                |
| `/api/webhooks/yookassa` | `app/routes/api.webhooks.yookassa.ts`      | resource route, IP allowlist внутри     |
| `/dashboard`             | `app/routes/_app.dashboard.tsx`            | `_app`                                  |
| `/account`               | `app/routes/_app.account.tsx`              | `_app`                                  |
| `/billing`               | `app/routes/_app.billing._index.tsx`       | `_app`                                  |
| `/billing/return`        | `app/routes/_app.billing.return.tsx`       | `_app`                                  |
| `/pro`                   | `app/routes/_app.pro.tsx`                  | `_app` + `hasProAccess` → 403-рендер    |
| `*`                      | `app/routes/$.tsx`                         | 404 из loader                           |

### Как работает guard

- `app/routes/_app.tsx` объявляет `export const middleware = [requiredAuth]` —
  это единственная точка гейта для всей авторизованной зоны. Loader layout'а
  вызывает `ensureBillingScheduler()` и возвращает `requireUser(context)`;
  именно эти данные читает `useUser()`.
- `requiredAuth` (`app/lib/auth/session.server.ts`) — `MiddlewareFunction<Response>`:
  читает сессию (кэш `WeakMap<Request, Promise<Session|null>>`), считает
  `sessionPhase`, при `guest` бросает `redirect(SIGN_IN_PATH)` (`/login`),
  иначе кладёт сессию в приватный `authContext`.
- Middleware, а не loader: лоадеры родителя и ребёнка выполняются параллельно,
  поэтому loader `_app` не может защитить дочерний маршрут.
- `requireSession(context): Session` и `requireUser(context): Session["user"]`
  **бросают `Error`**, если контекста нет: это ошибка разводки, а не гость
  (редирект уже сделал middleware). Ожидаемый отказ доступа — `throw redirect()`
  или `data(..., { status: 403 })`.
- `requireGuest(request): Promise<void>` — для `_auth`; вошедшего отправляет на
  `/dashboard`.
- `refreshSession(context, request)` — после мутации, меняющей пользователя,
  чтобы лоадеры того же документа увидели новое значение.
- `SIGN_IN_PATH = "/login"`, `SIGNED_IN_PATH = "/dashboard"`, `HOME_PATH = "/"`
  (`app/lib/auth/paths.ts`).

### Куда класть новую зону

- **Авторизованная зона**: файл с префиксом `_app.`. Одиночная страница —
  `app/routes/_app.estimates.tsx` (как `_app.pro.tsx`); раздел с вложенными
  страницами — layout `_app.estimates.tsx` (только `<Outlet />`) плюс
  `_app.estimates._index.tsx`, `_app.estimates.$id.tsx`. Префикс `_app`
  наследует middleware автоматически; guard в самой странице не дублируется.
- **Публичный маршрут**: файл **без** `_app`/`_auth` (например
  `app/routes/s.$token.tsx` → `/s/:token`) и без guard-вызовов. Если данные
  нужны только для рендера — loader; mutation — action; 404 — `data(null,{status:404})`.
- `_app.billing.tsx` — пример layout'а, который существует только чтобы
  `/billing/return` не наследовал оффер `/billing`.
- **Контентные страницы** (`/smeta-na-*`, `/shablony/*`, `/dlya-brigad`) —
  отдельный слой: модуль `Guide` в `app/content/guides/`, общий `GuidePage`,
  sitemap и JSON-LD из данных. Как добавить — [content.md](content.md).

## 3. Биллинг и entitlement

### Точные подписи

`app/lib/billing/entitlement.server.ts`:

- `hasProAccess(userId: string, now: Date = new Date()): Promise<boolean>`
- `entitlementPhase(row: EntitlementSubscription | null, now: Date, policy: EntitlementPolicy): EntitlementPhase`
- `entitlementGrantsAccess(phase: EntitlementPhase): boolean`
- `subscriptionGrantsAccess(row: EntitlementSubscription | null, now: Date, policy: EntitlementPolicy): boolean`
- `logEntitlementDecision(from: string, phase: EntitlementPhase): void`
- `EntitlementPhase = active | grace | dunning | test_denied | denied`;
  `EntitlementPolicy = { allowTestPayments; dunningDays; graceMs }`.

`hasProAccess` делает один `select` по `subscription.userId` (уникальный индекс),
строит фазу из строки и часов, пишет одну структурную строку лога, возвращает
boolean. Кэша нет — вызывать один раз на страницу в loader'е.

`app/lib/billing/plans.server.ts`:

- `getPlan(id: string | null | undefined): Plan | null`
- `listPlans({ annualEnabled }: { annualEnabled: boolean }): Plan[]`
- `planOffers({ annualEnabled }: { annualEnabled: boolean }): PlanOffer[]`
- `planForAmount(amountMinor: number, currency: string): Plan | null`
- `isPlanEnabled(plan: Plan, { annualEnabled }: { annualEnabled: boolean }): boolean`
- `formatRub(amountMinor: number): string` · `formatAmountMinor(amountMinor: number): string`
- `parseAmountMinor(value: unknown): number | null`
- `formatInterval(plan: Plan): string` · `monthWord(months: number): string`
- `addMonthsClamped(date: Date, months: number): Date`
- `calculateProRataRefund({ amountMinor, periodStart, periodEnd, at }): number`
- `PlanId = "pro-monthly" | "pro-annual" | "business-monthly" | "business-annual"`
- `Plan = { id; name; amountMinor; currency: "RUB"; interval; intervalMonths; annual }`

`app/lib/billing/subscription.server.ts`:

- `getBillingState(userId: string, now: Date = new Date()): Promise<BillingPageState>`
  (сначала `settleSubscriptions(now)`, затем строка + последние 20 платежей/возвратов)
- `getSubscriptionForUser(userId)`, `getPaymentForUser(paymentId, userId)`
- `subscriptionPhase(row, { now, dunningDays }): SubscriptionPhase`
- `transitionSubscription({ row, event, dunningDays }): SubscriptionTransition`
- `settleSubscriptions(now?: Date): Promise<number>`
- `runBillingAction(request: Request, formData: FormData, session: Session): Promise<BillingOutcome>`
  (`app/lib/billing/checkout.server.ts`); `BillingOutcome = { type: "result"; data; status } | { type: "redirect"; response }`
- интенты: `checkout | cancel-at-period-end | cancel-now | remove-card | resume-subscription`

`app/lib/billing/billing-view.server.ts`:

- `billingView(state: BillingPageState, { allowTestPayments }: BillingViewContext): BillingViewResult`
- `cancellationNotice(view: BillingView): BillingCancellationNotice`
- `billingViewGrantsAccess(view: BillingView): boolean`

`app/lib/billing/config.server.ts`: `billingConfig(): BillingConfig`,
`checkoutConfigurationError(config?): string | null`, `fiscalConfigIssues(config?): string[]`.

### Как потребляется каталог

1. Loader `/billing` берёт `billingConfig()` и `planOffers({ annualEnabled })`,
   отдаёт странице готовые `priceLabel`/`intervalLabel` — компонент не импортирует
   `.server`-модуль и не считает деньги.
2. Action получает от клиента только `planId`; цену берёт `getPlan(planId)`
   (fallback — `"pro-monthly"`), проверяет `isPlanEnabled`.
3. Checkout пишет `payment.amountMinor = plan.amountMinor` и кладёт цену в
   `consent.amountMinor`; idempotency key — `checkout:<paymentId>`.
4. Активация определяет купленный план по **замороженной** сумме:
   `planForAmount(row.amountMinor, row.currency)`.
5. Продление списывает `row.amountMinor` (цена на момент покупки), имя плана —
   `getPlan(row.planId)?.name`.
6. Возврат считается от `row.amountMinor`.

### Текущие цены

| PlanId             | amountMinor  | Отображение | Период     |
| ------------------ | ------------ | ----------- | ---------- |
| `pro-monthly`      | `99_000`     | 990 ₽       | 1 месяц    |
| `pro-annual`       | `1_009_800`  | 10 098 ₽    | 12 месяцев |
| `business-monthly` | `990_000`    | 9 900 ₽     | 1 месяц    |
| `business-annual`  | `10_098_000` | 100 980 ₽   | 12 месяцев |

Годовые = `месяц × 12 × 0.85`. Для 1 990 ₽/мес: `199_000` минорных единиц
(не `1_990_000`!), годовой при той же скидке — `2_029_800` (20 298 ₽).

### Всё, что кодирует старые цены или PlanId

**Модули приложения (обязательно к правке):**

- `app/lib/billing/plans.server.ts` — единственный источник сумм и `PlanId`;
  комментарий про `990 × 12 × 0.85` тоже врёт после смены.
- `app/lib/billing/checkout.server.ts:479` — строковый fallback `"pro-monthly"`.
- `app/lib/db/billing-schema.ts` — `planId: text`, без enum: схему менять не нужно.
- `app/routes/_app.billing._index.tsx` — рендерит `offer.priceLabel`, литералов
  цены нет (кроме «0 ₽» у бесплатной карточки).

**Единственный тест, который пинит цены** (так записано в `REVIEW.md`):
`tests/unit/billing-plans.test.ts` — суммы `99_000 / 1_009_800 / 990_000 /
10_098_000`, метки `"990 ₽"`, `"10 098 ₽"`, `"9 900 ₽"`, `"100 980 ₽"`,
порядок `listPlans` и четыре `PlanId`.

**Тесты, которые фиксируют PlanId, но не сумму** (смена цены их не ломает,
удаление/переименование плана — ломает):

`tests/unit/`: `account-phase`, `billing-activation`, `billing-annual`,
`billing-cancellation`, `billing-checkout`, `billing-checkout-preparation`,
`billing-dunning`, `billing-emails`, `billing-fixtures`, `billing-infra-state`,
`billing-initial-after-stop`, `billing-money-flow`, `billing-receipts`,
`billing-refunds`, `billing-renewal-attempt`, `billing-renewal-attempt-flow`,
`billing-renewal-policy`, `billing-renewals`, `billing-scheduler`,
`billing-settlement`, `billing-subscription-stop`,
`billing-subscription-stop-adapters`, `billing-subscription-transition`,
`billing-view`, `billing-webhook`.

`tests/e2e/`: `billing-helpers.ts` (импортирует все четыре плана через
`getPlan`), `billing-annual.spec.ts` (метки всех четырёх планов, порядок
радиокнопок, невалидный `pro-lifetime`), `billing-checkout.spec.ts` и
`billing-refund.spec.ts` (метка `proMonthly`).

**Литералы, не привязанные к каталогу** (не сломаются, но это stale-числа):
`tests/unit/billing-return-view.test.ts:220` (`"990 ₽"` в возврате),
`tests/unit/billing-activation.test.ts:706`, `tests/unit/billing-view.test.ts:44`,
`tests/unit/billing-emails.test.ts` — `"490 ₽"`; превью `emails/*.tsx`.

**Документы** (исторические, не переписывать — wiki датирована):
`docs/wiki/codebase/baseline.md`, `docs/wiki/decisions/2026-12-02-pricing.md`,
`docs/wiki/product/mvp-scope.md`, `week-1-niche.md`.

### Последствия смены цены

- **Checkout**: клиент присылает `planId`; цена — серверная. Смена каталога
  меняет только новые чеки. Ожидающий платёж старой цены перестаёт проходить
  `pendingPaymentMatchesPlan` (planId + amount + currency) → закрывается как
  `superseded` и создаётся новый: двойного списания нет.
- **Webhook**: телу не доверяем; объект перезапрашивается, применяется по
  `providerPaymentId`; цены в теле не участвуют.
- **Renewal**: списывается замороженный `row.amountMinor`; существующие
  подписчики продолжат платить 990 ₽. Массовый перевод на 1 990 ₽ — отдельная
  миграция/операция, которой в коде нет.
- **Активация платежа, созданного до смены цены**: `planForAmount` вернёт
  `null`, и переход возьмёт условия строки (`row.planId`, `row.amountMinor`),
  то есть старый платёж активируется по старой цене. Это ожидаемо.
- **Consent**: в строке хранится сумма и хэш формулировки; текст про цену не
  говорит, но `BILLING_TERMS_VERSION` — версия документа, её нужно поднимать
  при изменении оферты.

## 4. Конвенции БД

- Схема: `app/lib/db/schema.ts` (auth, **перезаписывается целиком** командой
  `bun run auth:generate`) и `app/lib/db/billing-schema.ts` (домен биллинга).
  `app/lib/db/db.server.ts` экспортирует `schema = { ...authSchema, ...billingSchema }`
  и `db = drizzle({ client, schema })`.
- Новая таблица → новый файл `app/lib/db/<domain>-schema.ts` + добавить в
  `schema` в `db.server.ts` + путь в `schema: [...]` в `drizzle.config.ts`.
  **Никогда** не писать домен в `schema.ts` — генератор auth это удалит.
- Миграции: `bun run db:generate` (drizzle-kit generate) → SQL в `drizzle/` +
  `drizzle/meta/_journal.json`; применяются `bun run db:migrate` локально и
  `node scripts/migrate.mjs` в Docker/e2e (`migrate(db, { migrationsFolder: "./drizzle" })`).
  `db:push` — только для быстрой локальной итерации, в поставку не идёт.
- Идентификаторы: `text("id").primaryKey()`; приложение генерирует
  `randomUUID()` (`node:crypto`), auth-таблицы — Better Auth.
- Время: `integer(name, { mode: "timestamp_ms" })`; `created_at` —
  `default (cast(unixepoch('subsecond') * 1000 as integer))`; `updated_at` —
  тот же default + `$onUpdate(() => new Date())`. Всё UTC, отображение —
  `formatRuDate` (dd.mm.yyyy по UTC).
- Деньги: **только integer minor units**, имена полей `amountMinor`, валюта
  отдельной колонкой. Никаких `real`/`numeric` с рублями.
- FK: `.references(() => user.id, { onDelete: "cascade" })`; индексы на
  `userId` и на поля фильтрации/сортировки; уникальные — там, где инвариант
  (например `subscription_userId_unique`).
- Безопасное добавление при одном писателе: только аддитивно (новая таблица,
  nullable-колонка или колонка с default); SQLite не умеет `ADD COLUMN NOT NULL`
  без default. Backfill — отдельными `UPDATE` в той же миграции (пример —
  `drizzle/0003_parallel_stellaris.sql`). Никаких переписываний таблиц на живых
  данных. Сеть (провайдер) никогда не вызывается внутри транзакции; гонки
  закрываются условным `UPDATE` с проверкой числа затронутых строк
  (`renewalClaimedAt`, ADR-0002).
- Миграции выполняются на старте контейнера; при нескольких контейнерах на одном
  файле это нарушает ADR-0001 — сначала Postgres.

## 5. Конвенции форм и actions

- **Intent-паттерн**: один `z.enum([...])`/`z.literal` на маршрут или модуль,
  `safeParse(formData.get("intent"))`; ошибка → `data({ error: "Неизвестное действие." }, { status: 400 })`.
  Примеры: `checkout.server.ts` (5 интентов), `account.server.ts`, `_index.tsx`.
- **Route — тонкий адаптер**: парсит контекст, зовёт `run*Action(request, formData, session)`,
  маппит `{ type: "result" | "redirect" }`: `throw outcome.response` для редиректа,
  `data(outcome.data, { status: outcome.status, headers })` для результата.
  Валидация и вызовы Better Auth живут в `*.server.ts`, не в маршруте.
- **Ожидаемые отказы** — `data()` или `throw new Response(...)` со статусом;
  не bare `Error` (иначе 500 и потеря статуса).
- **Same-origin**: обычные document-actions покрыты проверкой React Router
  (плюс `ALLOWED_ACTION_ORIGINS` и `trustProxy` в `server.js`). Resource route
  (файл без компонента) — вне этой проверки: вызывать
  `isSameOriginRequest(request)` (`app/lib/security/same-origin.server.ts`) и
  отвечать 403. Вебхук этого не делает осознанно (ADR-0002).
- **Кнопки**: `useNavigation()` + `submissionPhase(navigation, { path, intent })`
  из `app/lib/utils/forms.ts`; на странице с несколькими формами — свой intent
  на каждую, иначе крутятся все кнопки. `useFetcher()` — для действия без
  навигации (пример `_index.tsx`: `fetcher.Form`, `fetcher.state`,
  `fetcher.data ?? actionData`).
- **Без JS**: формы — `<Form method="post">` из react-router; SSR-фолбэк
  уведомления — `<p class="no-script-fallback">` внутри `Notification`.
- **Уведомления**: `<Notification type title message resetKey link />`
  (`app/components/Notification.tsx`) — сам показывает toast и SSR-фолбэк;
  `resetKey={actionData}` обязателен, чтобы повторная отправка показала снова.
  Императивно — `notify({ type, message })` / `dismiss(id)` из
  `app/lib/utils/notifications.ts` (один toast за раз).
- **Копировать как образец**: `app/routes/_app.account.tsx` (loader +
  action + `refreshSession` + несколько интентов + `Notification`),
  `app/routes/_index.tsx` (fetcher), `app/routes/$.tsx` (404),
  `app/routes/_app.pro.tsx` (403-рендер вместо редиректа).

## 6. Конвенции UI

- Тема: `app/styles/theme.ts` → `theme` (`createTheme`), подключена в
  `app/root.tsx` вместе с `v8CssVariablesResolver`. Шрифт — `"Figtree Variable"`
  (`app/styles/fonts.css`, preload в root), `defaultRadius: "sm"`,
  `primaryColor: "adaptive"` (виртуальный: чёрный в light, белый в dark),
  `autoContrast`, `cursorType: "pointer"`.
- Палитра: `app/styles/colors.ts` → `colorOverride` — OKLCH-кортежи
  (slate/gray/zinc/neutral/stone/mauve/olive/mist/taupe/red/orange/amber/yellow/
  lime/green/emerald/teal/cyan/sky/blue/indigo/violet/purple/fuchsia/pink/rose).
  Использовать имена Mantine (`c="dimmed"`, `color="red"`, `variant="light"`).
- CSS: глобальные `app/styles/app.css`, `fonts.css`; CSS-модуль ровно один —
  `app/styles/Switch.module.css` (через `Switch.extend({ classNames })`).
  Новый компонент по умолчанию — Mantine props/`style`; `*.module.css` рядом с
  компонентом допустим, но паттерна пока нет. Inline-`style` разрешён CSP.
- Адаптив: `Container size="xl" py={{ base: "xl", sm: 80 }}`,
  `SimpleGrid cols={{ base: 1, sm: 2, lg: N }}`, `w={420} maw="100%"`.
  Брейкпоинты Mantine: base/sm/md/lg/xl.
- Русский текст: нейтрально-профессиональное «вы» (в середине фразы со строчной),
  без восклицаний; заголовки `<Title order={1} size="h3">`; ошибка говорит, что
  делать («Деньги не списаны; попробуйте через минуту.»); даты `formatRuDate`,
  деньги `formatRub`; тире — «—», диапазон — «–». Заголовки страниц имеют
  суффикс «– Starter» — его придётся заменить на имя продукта.
- Иконки: `@tabler/icons-react`, **глубокий импорт на иконку**
  (`import IconUser from "@tabler/icons-react/icons/IconUser"`), `stroke={2}`;
  набор — весь Tabler, дерево не тянется.
- CSP (нельзя нарушать): `script-src 'self' 'nonce-…'` — любой inline-`<script>`
  обязан получить `nonce` из root-loader'а; `style-src 'self' 'unsafe-inline'`;
  `img-src 'self' data: blob:`; `font-src 'self' data:`; `connect-src 'self'`;
  `form-action 'self'`; `frame-ancestors 'none'`; внешних CDN нет.
  Метаданные/CSP задаются в `app/entry.server.tsx` и root-middleware.

## 7. Тесты и верификация

- `tests/unit/*.test.ts` — Bun test, `environment: "node"`, `DATABASE_URL=:memory:`
  (`vitest.config.ts`, env задаётся до импорта модулей), `retry: 0`,
  `hookTimeout: 30_000`. Биллинговые сьюты в `beforeAll` импортируют `db` и
  вызывают `migrate(db, { migrationsFolder: "./drizzle" })`, в `beforeEach`
  удаляют строки в порядке FK и сеют пользователя. Сеть мокается на одном шве:
  `vi.mock("../../app/lib/billing/gateway.server", ...)`.
- Свойства — fast-check в тех же файлах (деньги, даты, refund, ошибки).
- `tests/e2e/*.spec.ts` — Playwright, chromium, `baseURL http://127.0.0.1:3100`;
  `webServer` сам делает `node scripts/migrate.mjs && bun run build && bun run start`
  с `BILLING_RENEWALS_ENABLED=false`; `retries` только в CI; трейс/скрин при падении.
- Хелперы: `tests/e2e/helpers.ts` — `signUp/signIn/signOut`, `userIdFor`,
  `seedResetToken`, `removePasswordCredential`; каждый credential-flow получает
  свой `x-forwarded-for`, иначе 50 регистраций/час на один IP. Биллинг —
  `tests/e2e/billing-helpers.ts`: `seedSubscription`, `seedPayment`,
  `formatPlanPrice`, `offerLabel`, планы из каталога. Записи — сырым SQL через
  better-sqlite3 в `./data/app.db`, провайдер не вызывается.
- Часы: общего «fixed clock» хелпера нет. Чистые функции принимают `now: Date`
  параметром (`hasProAccess`, `getBillingState`, `entitlementPhase`,
  `settleSubscriptions` и т. д.); e2e считает даты от `Date.now()`.
- Один тест: `bun test tests/unit/billing-plans.test.ts` (или
  `bun x vitest run <path>`); e2e — `bun run test:e2e -- tests/e2e/billing-checkout.spec.ts`.
- Гейт: `bun run verify:fast` (typegen+tsc, bun lint, bun fmt --check, Bun test) →
  `bun run verify` один раз в конце (+ build + Playwright), он же пишет
  `.verify/last-run.json` и `Verified:`-трейлер. `.githooks/pre-commit` сначала
  спрашивает `node scripts/verification.mjs stamp-valid`, иначе гоняет
  `verify:fast`; `.githooks/commit-msg` вызывает `verification.mjs gate`.
  Режим — `.verify-gate.json` (`observe`). Обходы: `Verification-Skip: <reason>`,
  `SKIP_VERIFY_FAST=1`.
- **Нельзя править, чтобы пройти проверку**: `REVIEW.md`, `tests/`,
  `scripts/verification.mjs`, `.verify-gate.json`. `REVIEW.md` отдельно
  фиксирует: цену пинит только `tests/unit/billing-plans.test.ts`, остальные
  тесты обязаны выводить сумму из каталога. Смена цены — осознанное продуктовое
  изменение отдельным коммитом, а не «подгонка тестов».

## 8. Ограничения для PDF и публичных ссылок

- **CSP**: бинарный ответ PDF не рендерится как документ, но всё равно получает
  заголовки root-middleware (`applySecurityHeaders`) и CSP из `entry.server`.
  `object-src 'none'` и `frame-ancestors 'none'` означают: PDF нельзя
  встраивать через `<object>/<iframe>`; только ссылка/скачивание.
- **Статика**: `server/app.js` отдаёт `/assets/*` из `build/client/assets`
  (immutable, 1 год) и остальное из `build/client` (1 час). `public/` попадает
  в `build/client` при сборке — **рантайм туда писать нельзя**. Единственный
  записываемый каталог в контейнере — том `/app/data`.
- **Шрифт для @react-pdf/renderer**: пакета в зависимостях ещё нет; TTF с
  кириллицей должен оказаться доступен процессу в проде. `Dockerfile` копирует
  только `build/`, `drizzle/`, `scripts/`, `server/`, `server.js`,
  `package.json`, `node_modules`. Способ доставки шрифта (импорт `?url` +
  чтение из `build/client`, `data:`-URL, или отдельный `COPY` в образ) —
  **не решён**, проверить до спеки.
- **Бинарный ответ**: resource route (файл без default export) с loader'ом,
  возвращающим `new Response(Buffer|ReadableStream, { headers })`; задать
  `Content-Type: application/pdf`, `Content-Disposition` (для кириллицы —
  `filename*=UTF-8''…`), `Content-Length`, `Cache-Control`. `entry.server`
  обрабатывает только документы (включая HEAD), поэтому HEAD для PDF route надо
  обработать самому или принять 405.
- **Кэш**: авторизованный PDF — `Cache-Control: private, no-store`; публичная
  ссылка после отзыва должна переставать работать сразу, поэтому либо
  `no-store`, либо `private, max-age=0, must-revalidate` + проверка отзыва.
- **Auth ресурса**: PDF под `_app` наследует `requiredAuth`; принадлежность
  проверять как в `/billing/return` — чужая строка = 404, не 403. Публичный
  маршрут не вызывает `requireUser`; неизвестный/отозванный токен — 404.
- **Rate limiting**: `consumeRateLimit(key: string, rule: RateLimitRule, now = Date.now()): RateLimitResult`
  и `clientIp(request): string` из `app/lib/auth/rate-limit.server.ts`
  (per-process `Map`, `AUTH_RATE_LIMITS` — пример набора правил). Для публичных
  ссылок/PDF набора нет — добавить свой ключ (ip + token).
- **Токены**: готового генератора share-токенов нет. Ближайшее:
  `createNonce(): string` (18 байт base64, `app/lib/security/nonce.ts`) и
  `randomUUID()` в тестах/аккаунте. Для ссылки нужен свой модуль на
  `node:crypto` (`randomBytes(32).toString("base64url")`), хранение хэша и
  `revokedAt`, сравнение через `timingSafeEqual`.
- **Абсолютный URL ссылки**: `appUrl(): string` / `appLink(path: string): string`
  (`app/lib/auth/urls.ts`, читают `BETTER_AUTH_URL`) — не собирать из
  `request.url` вручную.

## 9. Рекомендация по шву для домена «смета»

Размещение:

- `app/lib/db/estimates-schema.ts` — таблицы `estimate`, `estimate_section`,
  `estimate_item`, `price_item`, `share_link`; подключить в `db.server.ts` и
  `drizzle.config.ts`.
- `app/lib/estimates/totals.ts` — чистая арифметика (без `.server`, без БД):
  построчная сумма, итоги разделов, скидка/наценка, общий итог.
- `app/lib/estimates/templates.ts` — три шаблона как данные.
- `app/lib/estimates/pdf-view.server.ts` — чистая view-модель PDF (секции,
  позиции, итоги, логотип, контакты, реквизиты, разрывы страниц).
- `app/lib/estimates/pdf.server.ts` — единственный импорт `@react-pdf/renderer`;
  рендер в Buffer.
- `app/lib/estimates/share-token.server.ts` — выпуск/проверка/отзыв токена.
- `app/lib/estimates/estimates.server.ts` — чтение/запись с проверкой владельца.
- Маршруты: `_app.estimates.tsx` (+ `_index`, `new`, `$id`),
  `_app.estimates.$id.pdf.tsx`, `_app.prices.tsx`; публичные —
  `s.$token.tsx` и `s.$token.pdf.tsx`.

Минимальный набор тестовых швов:

1. `computeEstimate` — unit + fast-check: `line = qty × price`, итог = сумма
   строк и разделов, скидка/наценка не делает итог отрицательным, округление
   до копейки детерминировано, пустая смета = 0.
2. `estimatePdfView` — unit-снапшот: порядок, итоги, отсутствие логотипа/контактов,
   длинные названия и неразрывные строки (проверить «плохими» данными).
3. `share-token.server.ts` — unit: формат/энтропия, валидный токен → смета,
   отозванный/неизвестный → null, чужой пользователь не получает доступ.
4. Поведение маршрутов — e2e: `/estimates` без входа → `/login`; чужая смета →
   404; сохранение меняет итог на странице; `/s/<token>` без входа → 200;
   после отзыва → 404; PDF отдаёт `application/pdf`; бесплатный аккаунт
   получает 403/paywall на PDF и публичную ссылку.
5. Один интеграционный тест на гейт: `hasProAccess` управляет PDF/share, а не
   клиентский флаг.

## 10. Риски и открытые вопросы

- **Граница бесплатного тарифа** не решена (сколько смет, водяной знак, закрыта
  ли публичная ссылка) — `docs/wiki/product/mvp-scope.md`, раздел открытых
  вопросов. Это определяет, где вообще вызывается `hasProAccess`.
- **Судьба «Бизнес» 9 900 ₽ и годовых планов** не решена. Удаление планов
  ломает `PlanId`, `listPlans`-тест и ~6 сьютов; в `Plan` нет флага
  «продаётся» (хотя `GLOSSARY.md` его обещает) — либо добавить флаг, либо
  оставить лишние планы вне оффера.
- **Смена цены 990 → 1 990 ₽** механически ломает только
  `tests/unit/billing-plans.test.ts` и комментарий в `plans.server.ts`. Но
  `AGENTS.md` запрещает править `tests/`, а `REVIEW.md` разрешает ровно этот
  файл — решение должно быть явным (отдельный коммит «pricing»), иначе агент
  застрянет между двумя правилами.
- **Существующие подписчики** останутся на 990 ₽: продление берёт
  замороженную сумму. Нужна ли миграция/грейс — вопрос продукта.
- **Точность количества** не задана: `12,5 м²` нельзя хранить как рубли.
  Нужно решить представление (целые тысячные/десятитысячные) и правило
  округления строки; в репозитории такой конвенции нет.
- **Порядок скидки и наценки**, база для процента (раздел/итог), округление на
  каждом шаге или в конце — влияет на копейки и на PDF; зафиксировать в спеке.
- **PDF-шрифт и его лицензия** + доставка в образ (см. §8) — блокер для
  серверного PDF; без этого `@react-pdf/renderer` не отрендерит кириллицу.
- **Логотип**: писать в `public/` нельзя, том только `/app/data`; хранить в БД
  (BLOB/data URL) или файлом в data-каталоге — влияет на бэкапы и на
  `img-src`.
- **Публичная ссылка**: токен в URL; `Referrer-Policy` —
  `strict-origin-when-cross-origin` (утечки пути нет), но отзыв должен
  действовать мгновенно (кэш), а страница — `noindex`.
- **Лимитер per-process**: публичные PDF/ссылки легко превращаются в
  неограниченный генератор CPU; нужен отдельный набор правил и, возможно,
  кэш готового PDF.
- **Миграции на старте контейнера** при rolling deploy: два контейнера на одном
  SQLite-файле нарушают ADR-0001.
- **`bright`** используется в `theme.ts` (`c: "bright"`) и `app.css`, но не
  объявлен в `colors.ts`/`theme.colors` — существующая несогласованность темы;
  новый UI на неё опираться не должен.
- **Спеки ещё нет**: `.scratch/smeta-mvp/spec.md` отсутствует; по
  `docs/agents/issue-tracker.md` тикеты — `.scratch/smeta-mvp/issues/NN-*.md`.
