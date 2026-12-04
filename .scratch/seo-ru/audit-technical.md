# Технический SEO-аудит: «Смета»

**Дата:** 4 декабря 2026  
**Репозиторий:** `C:\Users\alkul\OneDrive\Desktop\portfolio\smeta`  
**Коммит:** `d7bb967` (`Speed up the verification gate`)  
**Стек:** React Router 8 (framework mode, SSR), React 19, Mantine 9, SQLite/Drizzle, Vite 8.  
**Режим:** только чтение. Код приложения не менялся; создан этот отчёт.

---

## 0. Краткое резюме

1. **Индексация в целом продумана лучше, чем у типичного MVP:** `/s/:token` закрыт `noindex` + `X-Robots-Tag` + `no-store`; тонкие страницы индекса цен получают `noindex, follow`; отключённая страница бригады отдаёт настоящий 404; catch-all отдаёт 404, а не «мягкую» 200.
2. **Но у публичного сайта нет `robots.txt` и `sitemap.xml`.** Для нового домена это главный блокер: Яндекс и Google не получают карту обхода, а страницы бригад вообще не имеют внутренних ссылок.
3. **Canonical есть только у индекса цен.** У лендинга, `/demo`, `/audit` и `/b/:slug` его нет. Плюс canonical индекса цен строится из `request.url.href` вместе с query-параметрами — `?utm_source=...` создаёт «свой» canonical на каждый источник.
4. **Структурированных данных нет вообще** (`schema.org`, JSON-LD, BreadcrumbList, Organization, SoftwareApplication, FAQPage, Dataset, LocalBusiness). Для Яндекса это не только сниппеты, но и понимание сущности «сервис смет».
5. **Публичный лид-магнит `/audit` — сирота:** он индексируется (`index, follow`), но на него нет ни одной ссылки с лендинга или из футера. Внутренняя навигация ведёт на него только из авторизованного шелла, который краулер не видит.
6. **Аналитики нет:** ни Яндекс.Метрики, ни GA, ни целей. Внутренние `product_event` — это серверная воронка для дашборда, а не источник данных для поисковой оптимизации.
7. **Юридические страницы закрыты `noindex`.** Сейчас это правильно, потому что в `LEGAL_OPERATOR` стоят заглушки `[ИП Фамилия…]`; после заполнения реквизитов оферту/политику/возвраты лучше открыть — это сигнал доверия.
8. **Производительность приемлемая, но есть две системные вещи:** Figtree подключён только с латиницей, поэтому весь русский текст рисуется системным fallback-шрифтом; и публичные HTML-страницы не получают явный `Cache-Control`.
9. **Реальный продакшн-домен в репозитории не найден.** `smeta.ru` встречается только как пример в `mobile/android/README.md` и как конкурент в `week-1-niche.md`; это не домен этого проекта. Живую версию проверить нельзя.
10. **Турбо-страницы Яндекса — мёртвый канал.** В 2026 году их не нужно ни внедрять, ни поддерживать; в коде их нет, и это правильно.

---

## Топ-10 правок по соотношению «эффект / усилие»

| #   | Правка                                                                                                                        | Эффект                                                             | Усилие    | Приоритет |
| --- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | --------- | --------- |
| 1   | `robots.txt` как resource route: закрыть `/api/`, `/s/`, `/audit/`, токены, указать `Sitemap` и `Clean-param`                 | Снимает риск индексации приватных URL, задаёт правила для Яндекса  | 2–3 ч     | **P0**    |
| 2   | Динамический `sitemap.xml`: лендинг, `/demo`, `/audit`, `/ceny`, опубликованные регионы/категории, включённые страницы бригад | Даёт поисковикам полный обход и «последнюю милю» до страниц бригад | 1 день    | **P0**    |
| 3   | Единый `PUBLIC_ORIGIN` + canonical на лендинге, `/demo`, `/audit`, `/ceny` (без query)                                        | Убирает дубли по `www`, кастомным доменам и UTM                    | 0,5 дня   | **P0**    |
| 4   | Верификация Яндекс.Вебмастера и Google Search Console (meta-тег из env)                                                       | Без неё нет диагностики, региона, ИКС и переобхода                 | 1–2 ч     | **P0**    |
| 5   | JSON-LD: `Organization`, `WebSite`, `SoftwareApplication` + `Offer`, `FAQPage`                                                | Сущность бренда, тарифы, FAQ; богаче сниппеты Яндекса              | 1 день    | **P1**    |
| 6   | Вернуть `/audit` в перелинковку: футер + блок на лендинге + ссылка из индекса цен                                             | Убирает сироту у самого конверсионного публичного входа            | 2–3 ч     | **P1**    |
| 7   | Canonical + `LocalBusiness` для `/b/:slug`; решить судьбу кастомных доменов                                                   | Консолидация дублей, локальная сущность бригады                    | 1 день    | **P1**    |
| 8   | Исправить грамматику и длину title/H1 категорий: «Цены на Укладка плитки» → «Укладка плитки — Москва: 1 800 ₽ за м²»          | Сотни страниц получают нормальные заголовки в выдаче               | 2–4 ч     | **P1**    |
| 9   | Яндекс.Метрика с consent-гейтом, CSP и целями (регистрация, смета, ссылка, согласование, оплата)                              | Появляется измерение поведения и конверсий                         | 1–1,5 дня | **P1**    |
| 10  | CWV: кириллический шрифт (или отказ от Figtree), `loading="lazy"`/размеры изображений, Brotli, кэш публичных HTML             | LCP/CLS и нормальная типографика для RU                            | 2 дня     | **P2**    |

---

## 1. Что публично и что индексируется

### 1.1. Инвентарь публичных URL (по коду, без продакшна)

| URL                                                                         | Назначение                      | Сейчас                                                                                                     | Должно быть                                                                               | Canonical        |
| --------------------------------------------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------- |
| `/`                                                                         | Лендинг                         | 200, `index` не задан (значит индексируется), canonical нет                                                | index, canonical                                                                          | **нет**          |
| `/demo`                                                                     | Демо-редактор                   | 200, canonical нет                                                                                         | index, canonical, OG                                                                      | **нет**          |
| `/audit`                                                                    | Лид-магнит «проверить смету»    | 200, `robots: index, follow`, canonical нет                                                                | index, canonical, OG, ссылки с лендинга                                                   | **нет**          |
| `/ceny`                                                                     | Хаб индекса цен                 | 200; `index`, если есть хотя бы один регион, иначе `noindex, follow`                                       | index при наличии данных                                                                  | есть, но с query |
| `/ceny/:region`                                                             | Регион                          | 200; `index`, если есть опубликованная группа, иначе `noindex, follow`; 404 для неизвестного региона       | index только при данных                                                                   | есть, но с query |
| `/ceny/:region/:category`                                                   | Регион + категория              | 200; `index` при цифрах, иначе `noindex, follow`; 404 для неизвестной пары                                 | index только при цифрах                                                                   | есть, но с query |
| `/b/:slug`                                                                  | Публичная страница бригады      | 200 и `index, follow`, если страница включена и есть entitlement; иначе 404; preview — `noindex, nofollow` | index, canonical, OG, LocalBusiness                                                       | **нет**          |
| `/s/:token`                                                                 | Публичная смета по ссылке       | `noindex, nofollow` + `X-Robots-Tag` + `no-store`; неизвестный токен — 404                                 | никогда не индексировать                                                                  | не нужен         |
| `/s/:token/pdf`, `/acts/...`, `/contracts/...`, `/photos/...`               | PDF/фото по токену              | `X-Robots-Tag: noindex, nofollow`                                                                          | никогда не индексировать                                                                  | не нужен         |
| `/legal`, `/legal/offer`, `/legal/privacy`, `/legal/refunds`, consents      | Юридические документы           | `noindex, nofollow`                                                                                        | пока реквизиты-заглушки — noindex; после заполнения — index для оферты/политики/возвратов | нет              |
| `/login`, `/signup`, `/forgot-password`, `/reset-password`, `/verify-email` | Вход/регистрация/восстановление | 200, `index` не задан; слабые description                                                                  | `noindex, follow`                                                                         | не нужен         |
| `/audit/:token`, `/audit/:token/full`                                       | Результаты проверки             | `noindex, nofollow`                                                                                        | никогда не индексировать                                                                  | не нужен         |
| `/team/join/:token`                                                         | Приглашение                     | `noindex, nofollow`                                                                                        | никогда не индексировать                                                                  | не нужен         |
| `/api/*`                                                                    | API и health                    | 200/401/404, без `X-Robots-Tag`                                                                            | `Disallow` + `X-Robots-Tag`                                                               | не нужен         |
| `/sitemap.xml`, `/robots.txt`                                               | —                               | **отсутствуют**                                                                                            | добавить                                                                                  | —                |

### 1.2. Проблемы индексации

#### SEO-01. Нет `robots.txt` — P0

**Что не так.** В `public/` только `favicon.ico`, `icons/`, `manifest.json`, `smeta-sample.pdf`, `sw.js`. Файла `public/robots.txt` нет, resource route для него тоже нет (в `app/routes/` нет `robots[.]txt.ts`).

**Почему важно.** Яндекс.Вебмастер и Google Search Console используют `robots.txt` как первый источник правил. Без него:

- `/api/*`, `/s/*`, `/audit/*`, `/team/join/*`, фото по токену и PDF не закрыты на уровне обхода (сейчас они защищены `X-Robots-Tag`, но это второй рубеж);
- нет ссылки на `sitemap.xml`;
- нельзя задать `Clean-param` для UTM-меток, которые иначе плодят дубли в статистике Яндекса.

**Где.** `public/` (файла нет), `app/routes.ts:1-4`.

**Исправление.** Добавить `app/routes/robots[.]txt.ts`:

```ts
// app/routes/robots[.]txt.ts
import type { Route } from "./+types/robots[.]txt";
import { publicOrigin } from "../lib/seo/origin.server";

export function loader({ request }: Route.LoaderArgs) {
  const origin = publicOrigin(request);
  const host = new URL(origin).host;
  const body = `# robots.txt для Сметы
User-agent: *
Allow: /
Disallow: /api/
Disallow: /s/
Disallow: /audit/
Disallow: /team/join/
Disallow: /b/*/photos/
Disallow: /verify-email
Disallow: /forgot-password
Disallow: /reset-password

# Яндекс: не считать UTM-метки частью URL
Clean-param: utm_source&utm_medium&utm_campaign&utm_term&utm_content&yclid&gclid&fbclid&from&ref /

# Host — устаревшая директива; основной зеркал задаётся в Вебмастере.
# Оставлена для совместимости старых инструкций.
Host: ${host}

Sitemap: ${origin}/sitemap.xml
`;

  return new Response(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
```

`publicOrigin` — новый server-only модуль:

```ts
// app/lib/seo/origin.server.ts
/**
 * Канонический origin сайта. В продакшне задаётся PUBLIC_ORIGIN (или
 * BETTER_AUTH_URL), чтобы canonical/sitemap не зависели от Host и www.
 */
export function publicOrigin(request: Request): string {
  const configured = process.env.PUBLIC_ORIGIN ?? process.env.BETTER_AUTH_URL;

  if (configured?.trim()) {
    try {
      return new URL(configured.trim()).origin;
    } catch {
      // некорректный env — падаем на origin запроса, но не роняем страницу
    }
  }

  return new URL(request.url).origin;
}
```

**Трудозатраты.** 2–3 ч, включая unit-тест на содержимое и `Content-Type`.

---

#### SEO-02. Нет `sitemap.xml` — P0

**Что не так.** Sitemap отсутствует. Страницы бригад `/b/:slug` не имеют входящих ссылок с публичных страниц: они живут только по внешним ссылкам/QR владельца. Индекс цен связан внутренними ссылками, но поисковик всё равно должен получить полный список опубликованных регионов и категорий.

**Почему важно.** Для Яндекса sitemap — основной способ узнать о новых URL и переобойти изменённые. Особенно критично для:

- 89 регионов × категории (динамические страницы);
- страниц бригад, которые появляются и исчезают по переключателю `enabled`;
- десятков страниц, которые не должны попасть в sitemap (`/s/`, `/audit/`, тонкие `ceny`).

**Где.** `app/routes/` (файла нет), данные — `app/lib/price-index/index.server.ts`, `app/lib/db/brigade-schema.ts:40-85`.

**Исправление.** Добавить `app/routes/sitemap[.]xml.ts`:

```ts
// app/routes/sitemap[.]xml.ts
import { eq } from "drizzle-orm";

import type { Route } from "./+types/sitemap[.]xml";
import { getBrandSettings } from "../lib/brand/brand-settings.server";
import { getEntitlements } from "../lib/billing/entitlement.server";
import { allows } from "../lib/billing/entitlements";
import { brigadePage } from "../lib/db/brigade-schema";
import { db } from "../lib/db/db.server";
import { priceIndexAggregate } from "../lib/db/price-index-schema";
import { isPriceIndexPublished } from "../lib/price-index/aggregate";
import { findRegion } from "../lib/price-index/regions";
import { publicOrigin } from "../lib/seo/origin.server";

type Entry = { loc: string; lastmod?: string };

function xmlEscape(value: string): string {
  return value.replace(
    /[<>&'"]/g,
    (character) =>
      ({
        "<": "&lt;",
        ">": "&gt;",
        "&": "&amp;",
        "'": "&apos;",
        '"': "&quot;",
      })[character]!,
  );
}

function dateOnly(value: Date | null | undefined): string | undefined {
  return value ? value.toISOString().slice(0, 10) : undefined;
}

export async function loader({ request }: Route.LoaderArgs) {
  const origin = publicOrigin(request);

  const rows = await db.select().from(priceIndexAggregate);
  const regions = new Map<
    string,
    { lastmod: Date; categories: Map<string, Date> }
  >();

  for (const row of rows) {
    if (!isPriceIndexPublished(row)) continue;

    const region = findRegion(row.region);
    if (!region) continue;

    const current = regions.get(region.code) ?? {
      lastmod: row.updatedAt,
      categories: new Map<string, Date>(),
    };

    current.categories.set(row.categorySlug, row.updatedAt);

    if (row.updatedAt.getTime() > current.lastmod.getTime()) {
      current.lastmod = row.updatedAt;
    }

    regions.set(region.code, current);
  }

  const entries: Entry[] = [
    { loc: origin + "/" },
    { loc: origin + "/demo" },
    { loc: origin + "/audit" },
    ...(regions.size > 0 ? [{ loc: origin + "/ceny" }] : []),
  ];

  for (const [code, region] of regions) {
    entries.push({
      loc: origin + "/ceny/" + code,
      lastmod: dateOnly(region.lastmod),
    });

    for (const [category, updatedAt] of region.categories) {
      entries.push({
        loc: origin + "/ceny/" + code + "/" + category,
        lastmod: dateOnly(updatedAt),
      });
    }
  }

  const pages = await db
    .select({
      slug: brigadePage.slug,
      userId: brigadePage.userId,
      updatedAt: brigadePage.updatedAt,
    })
    .from(brigadePage)
    .where(eq(brigadePage.enabled, true));

  for (const page of pages) {
    const entitlements = await getEntitlements(page.userId);
    if (!allows(entitlements, "publicPage")) continue;

    // Страницу с подтверждённым своим доменом не кладём в sitemap основного
    // домена: её канонический URL — на домене владельца.
    const brand = await getBrandSettings(page.userId);
    if (brand?.customDomain && brand.domainVerifiedAt) continue;

    entries.push({
      loc: origin + "/b/" + page.slug,
      lastmod: dateOnly(page.updatedAt),
    });
  }

  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries
  .map(
    (entry) =>
      `  <url><loc>${xmlEscape(entry.loc)}</loc>${
        entry.lastmod ? `<lastmod>${entry.lastmod}</lastmod>` : ""
      }</url>`,
  )
  .join("\n")}
</urlset>`;

  return new Response(body, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=3600",
    },
  });
}
```

**Важно:**

- `getEntitlements` в цикле — N+1. Страниц бригад на старте немного; если станет много, заменить одним join к подписке или кэшировать на 5–10 минут.
- Не включать `/legal/*` (noindex), `/login`, `/signup`, `/s/*`, `/audit/*`, PDF и фото.
- Если URL станет больше 50 000, сделать `sitemap-index.xml` и шарды по регионам.
- Для кастомных доменов владельцев нужен отдельный host-aware sitemap; см. SEO-04.

**Трудозатраты.** 1 день с тестами в `tests/unit/seo-routes.test.ts` и e2e-проверкой `curl`.

---

#### SEO-03. Canonical отсутствует на лендинге, `/demo`, `/audit`; у индекса цен он с query — P0

**Что не так.**

- `app/lib/landing/meta.ts:30-49` возвращает title/description/OG, но не `rel=canonical` и не `robots`.
- `app/routes/demo.tsx:15-24` — только title и description.
- `app/routes/audit._index.tsx:47-56` — title, description, `robots`, но без canonical.
- `app/lib/price-index/seo.ts:15-17` делает canonical, но `app/routes/ceny._index.tsx:20`, `ceny.$region.tsx:35`, `ceny.$region_.$category.tsx:57` передают `new URL(request.url).href` — вместе с `?utm_source=...`, `?yclid=...` и любым мусором.

**Почему важно.** Canonical — основной инструмент склейки дублей. Сейчас:

- `https://example.ru/?utm_source=ya` и `https://example.ru/` — разные canonical на лендинге (его вообще нет);
- `https://www.example.ru/` и `https://example.ru/` — разные документы;
- кастомный домен владельца, открывший `/ceny`, получает canonical на самом кастомном домене;
- каждая UTM-метка создаёт отдельный canonical на страницах индекса цен, что противоречит `Clean-param`.

**Где.** `app/lib/landing/meta.ts:30-49`, `app/routes/demo.tsx:15-24`, `app/routes/audit._index.tsx:47-56`, `app/routes/ceny._index.tsx:20`, `app/routes/ceny.$region.tsx:35`, `app/routes/ceny.$region_.$category.tsx:57`.

**Исправление.** В `landingMeta`:

```ts
// app/lib/landing/meta.ts
export function landingMeta({ url }: LandingMetaInput = {}) {
  const canonicalUrl = url ? new URL("/", url).toString() : null;
  const origin = canonicalUrl ? new URL(canonicalUrl).origin : null;
  const image = origin ? origin + "/og/cover-1200x630.png" : null;

  return [
    { title: LANDING_TITLE },
    { name: "description", content: LANDING_DESCRIPTION },
    { name: "robots", content: "index, follow" },
    ...(canonicalUrl
      ? [{ tagName: "link", rel: "canonical", href: canonicalUrl }]
      : []),
    { property: "og:type", content: "website" },
    { property: "og:site_name", content: PRODUCT_NAME },
    { property: "og:locale", content: "ru_RU" },
    { property: "og:title", content: LANDING_TITLE },
    { property: "og:description", content: LANDING_DESCRIPTION },
    ...(canonicalUrl ? [{ property: "og:url", content: canonicalUrl }] : []),
    ...(image
      ? [
          { property: "og:image", content: image },
          { property: "og:image:type", content: "image/png" },
          { property: "og:image:width", content: "1200" },
          { property: "og:image:height", content: "630" },
          { property: "og:image:alt", content: PRODUCT_NAME },
        ]
      : []),
    { name: "twitter:card", content: "summary_large_image" },
    ...(image ? [{ name: "twitter:image", content: image }] : []),
  ];
}
```

В лендере лендинга заменить `ogUrl` на канонический origin:

```ts
// app/routes/_index.tsx
import { publicOrigin } from "../lib/seo/origin.server";

// ...
return {
  signedIn: session !== null,
  ogUrl: publicOrigin(request) + "/",
  example,
  pricing,
};
```

Для `/demo` и `/audit` добавить в loader:

```ts
// app/routes/demo.tsx
import { publicOrigin } from "../lib/seo/origin.server";

export async function loader({ request }: Route.LoaderArgs) {
  const session = await optionalSession(request);

  return {
    signedIn: session !== null,
    initialDraft: createDemoDraft(),
    canonicalUrl: publicOrigin(request) + "/demo",
  };
}

export function meta({ loaderData }: Route.MetaArgs) {
  const url = loaderData?.canonicalUrl;

  return [
    { title: "Демо-редактор сметы – Смета" },
    {
      name: "description",
      content:
        "Попробуйте редактор сметы без регистрации: реквизиты, позиции, количество, цены и итог.",
    },
    { name: "robots", content: "index, follow" },
    ...(url ? [{ tagName: "link", rel: "canonical", href: url }] : []),
    ...(url
      ? [
          { property: "og:type", content: "website" },
          { property: "og:url", content: url },
          { property: "og:title", content: "Демо-редактор сметы – Смета" },
          {
            property: "og:description",
            content:
              "Редактор сметы без регистрации: позиции, количество, цены и итог.",
          },
        ]
      : []),
    { name: "twitter:card", content: "summary" },
  ];
}
```

Для `/audit` — аналогично, `canonicalUrl: publicOrigin(request) + "/audit"` в обоих ветках loader (гость и авторизованный).

Для индекса цен заменить в трёх loader'ах:

```ts
// app/routes/ceny.$region_.$category.tsx (и аналогично в двух других)
import { publicOrigin } from "../lib/seo/origin.server";

const pathname = new URL(request.url).pathname.replace(/\/+$/, "") || "/";

return {
  ...view,
  url: publicOrigin(request) + pathname,
};
```

**Трудозатраты.** 3–4 ч, включая тесты canonical без query.

---

#### SEO-04. `/b/:slug`: нет canonical, OG и Twitter; кастомные домены создают дубли — P1

**Что не так.**

- `app/routes/b.$slug.tsx:79-104` возвращает title/description/robots, но не canonical, не OG, не Twitter.
- `app/routes/b.$slug.tsx:132` разрешает индексацию включённой страницы, но не сообщает поисковику, какой URL считать главным.
- Один и тот же бригадный контент доступен:
  - на основном домене: `https://smeta.example/b/master`;
  - на подтверждённом домене владельца: `https://master.ru/b/master` (лендинг на кастомном домене редиректит `/` → `/b/master`, `app/routes/_index.tsx:107-111`).
- У кастомного домена нет своего sitemap/robots, поэтому поисковик может выбрать любой из двух URL.

**Почему важно.** Дубли размывают ссылочный вес и приводят к тому, что в выдаче оказывается не тот домен, который продвигает владелец. Для white-label это ещё и репутационная проблема: клиент видит `smeta.example` вместо своего бренда.

**Где.** `app/routes/b.$slug.tsx:79-104`, `app/routes/b.$slug.tsx:132`, `app/routes/_index.tsx:107-111`, `app/lib/brand/domain.ts` (алиасы `www`).

**Исправление.** Добавить canonical в loader и meta:

```ts
// app/routes/b.$slug.tsx
type LoaderData = {
  view: PublicBrigadeView;
  preview: boolean;
  indexable: boolean;
  canonicalUrl: string;
};

// в loader после resolved/page:
const origin =
  resolved.brand.domainPhase === "verified" && resolved.brand.customDomain
    ? "https://" + resolved.brand.customDomain
    : (
        process.env.PUBLIC_ORIGIN ??
        process.env.BETTER_AUTH_URL ??
        new URL(request.url).origin
      ).replace(/\/+$/, "");

return {
  view,
  preview,
  indexable: resolved.page.enabled && !preview,
  canonicalUrl: origin + "/b/" + resolved.page.slug,
} satisfies LoaderData;
```

```ts
// meta
const view = loaderData.view;
const url = loaderData.canonicalUrl;

return [
  { title: view.name + " — бригада" },
  {
    name: "description",
    content:
      view.description ||
      "Прайс, выполненные объекты, отзывы и контакты бригады " +
        view.name +
        ".",
  },
  {
    name: "robots",
    content: loaderData.indexable ? "index, follow" : "noindex, nofollow",
  },
  { tagName: "link", rel: "canonical", href: url },
  { property: "og:type", content: "website" },
  { property: "og:url", content: url },
  { property: "og:title", content: view.name + " — бригада" },
  {
    property: "og:description",
    content:
      view.description ||
      "Прайс, объекты, отзывы и контакты бригады " + view.name + ".",
  },
  { name: "twitter:card", content: "summary" },
];
```

Дополнительно выбрать одну стратегию для кастомных доменов:

- **Рекомендуется:** canonical на кастомный домен, а основной sitemap не включает такие страницы (уже учтено в SEO-02); для кастомного домена отдавать host-aware `/sitemap.xml` и `/robots.txt`.
- **Проще на старте:** canonical всегда на основной домен, кастомный домен считать зеркалом. Тогда white-label теряет SEO-преимущество, но дублей нет.

**Трудозатраты.** 3–4 ч на canonical/OG; 1 день на host-aware sitemap для кастомных доменов.

---

#### SEO-05. Тонкие страницы `ceny` отдают 200 + `noindex` — P2

**Что не так.** `getRegionIndex` возвращает страницу, если в регионе есть строки агрегата, даже когда все они ниже порога публикации (`app/lib/price-index/index.server.ts:128`); `getCategoryIndex` — аналогично (`:154`). Такая страница отвечает 200 с текстом «мало данных» и `noindex, follow` (`app/lib/price-index/seo.ts:19-24`, `:127`).

**Почему важно.** Для поисковика это «мягкий 404»: страница существует, но не несёт ценности. `noindex` спасает от индексации, но такие URL всё равно могут попадать в краулинг, если на них есть внешние ссылки. Плюс они не должны попадать в sitemap — это уже учтено в SEO-02.

**Где.** `app/lib/price-index/index.server.ts:128`, `:154`; `app/lib/price-index/seo.ts:127`; `app/routes/ceny.$region.tsx:92-97`; `app/routes/ceny.$region_.$category.tsx:99-103`.

**Исправление.** Если данных нет вообще — 404 (уже есть для неизвестного региона/категории). Если строки есть, но ни одна не опубликована — вернуть 404 или 410, а не 200:

```ts
// app/routes/ceny.$region.tsx
const published = view.groups.some((group) => group.published);

if (!published) {
  throw new Response("Мало данных", {
    status: 404,
    headers: { "X-Robots-Tag": "noindex, nofollow" },
  });
}
```

Либо оставить 200, но добавить в `<head>` `X-Robots-Tag` (не только meta), чтобы страница не индексировалась даже при отключённом meta. Решение продуктовое: 404 честнее для SEO, 200 полезнее для пользователя, пришедшего по прямой ссылке.

**Трудозатраты.** 2–3 ч + тесты.

---

#### SEO-06. `/login`, `/signup`, recovery и verify-email индексируются как тонкие страницы — P2

**Что не так.** В `app/routes/_auth.login.tsx:38-42` и `_auth.signup.tsx:38-42` только title/description, без `robots`. Description — «Войдите в панель управления» и «Создайте аккаунт в приложении»: это шаблонные фразы, которые не дают поисковой ценности. `verify-email.tsx` тоже без `noindex`.

**Почему важно.** Эти страницы не должны конкурировать с лендингом и засорять индекс. Особенно `verify-email` с токеном в query — его не нужно показывать в выдаче.

**Где.** `app/routes/_auth.login.tsx:38-42`, `app/routes/_auth.signup.tsx:38-42`, `app/routes/verify-email.tsx` (meta), `_recovery.*`.

**Исправление.**

```ts
// app/routes/_auth.login.tsx
export function meta() {
  return [
    { title: "Вход – Смета" },
    { name: "description", content: "Вход в аккаунт Сметы." },
    { name: "robots", content: "noindex, follow" },
  ];
}
```

Аналогично для signup, forgot/reset password, verify-email. Не закрывайте их в `robots.txt`: иначе краулер не увидит `noindex`.

**Трудозатраты.** 1 ч.

---

## 2. `robots.txt` и `sitemap.xml`

### 2.1. Что должно быть в robots

- `User-agent: *`, `Allow: /`.
- `Disallow: /api/` — JSON API и health не должны попадать в индекс.
- `Disallow: /s/` — приватные сметы по токену.
- `Disallow: /audit/` — результаты проверки (сам `/audit` разрешён).
- `Disallow: /team/join/` — приглашения.
- `Disallow: /b/*/photos/` — фото по токену.
- `Disallow: /verify-email`, `/forgot-password`, `/reset-password`.
- `Clean-param` для UTM/клик-идентификаторов (Яндекс).
- `Sitemap: https://<origin>/sitemap.xml`.
- `Host` — legacy; основной зеркал в Вебмастере.

### 2.2. Что должно быть в sitemap

- `/`, `/demo`, `/audit`.
- `/ceny` — только если есть хотя бы один опубликованный регион.
- `/ceny/:region` — только регионы с опубликованными группами.
- `/ceny/:region/:category` — только пары с опубликованными цифрами.
- `/b/:slug` — только `enabled = true`, с entitlement `publicPage`, без подтверждённого кастомного домена (или в host-aware sitemap этого домена).
- `lastmod` — из `priceIndexAggregate.updatedAt` / `brigadePage.updatedAt`.
- Не включать `noindex`-страницы, `/legal/*`, `/login`, `/signup`, `/s/*`, PDF, фото.

### 2.3. Кэш и мониторинг

- `Cache-Control: public, max-age=3600, s-maxage=3600` для обоих файлов.
- В Вебмастере добавить sitemap и включить «Переобход страниц».
- В Search Console — `Sitemaps` + `URL Inspection` для 5–10 ключевых URL.
- Проверять `lastmod` и `404` в sitemap раз в неделю; sitemap не должен содержать URL, отдающие 404/301.

---

## 3. Метаданные

### 3.1. Что уже хорошо

- `app/root.tsx:125` — `<html lang="ru">` (для публичной сметы язык подставляется из locale).
- `app/root.tsx:128` — viewport.
- `app/root.tsx:129` — `theme-color`.
- `app/root.tsx:130` — manifest.
- Лендинг: title 51 символ, description 167 — в пределах, но description лучше сократить до ~150.
- Индекс цен: title/description уникальны для региона/категории, есть canonical и OG.
- `b.$slug`: title и description есть, robots корректно переключается.
- `s.$token`: title/description есть, noindex.

### 3.2. SEO-07. Description лендинга длинноват, title можно усилить — P2

**Что не так.** `app/lib/landing/meta.ts:7-12`:

- title: «Смета — смета, которую заказчик согласует и оплатит» — 51 символ, но слово «смета» повторяется.
- description: 167 символов; в Яндексе и Google хвост может обрезаться.

**Почему важно.** Сниппет — это CTR. Повтор «Смета — смета» выглядит как автогенерация.

**Где.** `app/lib/landing/meta.ts:7-12`.

**Исправление.**

```ts
export const LANDING_TITLE = "Смета для бригад: заказчик согласует и оплатит";

export const LANDING_DESCRIPTION =
  "Соберите смету и отправьте заказчику ссылку. PDF, публичная страница, график платежей и учёт оплат. Демо без регистрации, три сметы бесплатно.";
```

**Трудозатраты.** 15 мин + обновить `tests/unit/landing-meta.test.ts`.

---

### 3.3. SEO-08. OG/Twitter неполные: квадратная иконка вместо обложки, нет картинок у ряда страниц — P2

**Что не так.**

- `app/lib/landing/meta.ts:18` использует `/icons/icon-512.png` как OG-картинку 512×512 и `twitter:card: summary`.
- `app/lib/price-index/seo.ts:26-35` вообще не отдаёт `og:image` и `twitter:image`.
- `b.$slug` и `/demo` не отдают OG.
- `og:image` 512×512 подходит для `summary`, но не для `summary_large_image`; для соцсетей нужна обложка 1200×630.

**Почему важно.** Картинка увеличивает CTR в соцсетях и мессенджерах, откуда приходят ссылки на сметы и статьи. Для Яндекса OG не критичен, но для распространения ссылок — да.

**Где.** `app/lib/landing/meta.ts:18`, `app/lib/price-index/seo.ts:26-35`, `b.$slug.tsx:79-104`, `demo.tsx:15-24`.

**Исправление.** Добавить `public/og/cover-1200x630.png` и передавать его в meta. В `price-index/seo.ts` расширить `social`:

```ts
function social(
  title: string,
  description: string,
  url: string,
  image?: string,
) {
  return [
    { property: "og:type", content: "website" },
    { property: "og:site_name", content: SITE },
    { property: "og:locale", content: "ru_RU" },
    { property: "og:title", content: title },
    { property: "og:description", content: description },
    { property: "og:url", content: url },
    ...(image
      ? [
          { property: "og:image", content: image },
          { property: "og:image:width", content: "1200" },
          { property: "og:image:height", content: "630" },
          { property: "og:image:alt", content: SITE },
        ]
      : []),
    {
      name: "twitter:card",
      content: image ? "summary_large_image" : "summary",
    },
    ...(image ? [{ name: "twitter:image", content: image }] : []),
  ];
}
```

В вызовах передавать `new URL("/og/cover-1200x630.png", url).toString()`.

**Трудозатраты.** 1–2 ч + дизайн обложки.

---

### 3.4. SEO-09. Favicon только `.ico`; нет явных `<link rel="icon">` — P2

**Что не так.** В `public/` только `favicon.ico` 15 КБ. В `app/root.tsx` нет `<link rel="icon">`, только `apple-touch-icon` на 192. Яндекс и Google могут брать favicon из `/favicon.ico`, но для сниппетов и PWA лучше явные размеры.

**Где.** `public/favicon.ico`, `app/root.tsx:130-131`.

**Исправление.** Добавить `public/icons/favicon-32.png`, `favicon-180.png`, `favicon.svg` и в root:

```tsx
<link rel="icon" href="/favicon.ico" sizes="any" />
<link rel="icon" href="/icons/favicon-32.png" type="image/png" sizes="32x32" />
<link rel="apple-touch-icon" href="/icons/favicon-180.png" />
```

**Трудозатраты.** 30 мин.

---

### 3.5. SEO-10. Юридические страницы: `noindex` сейчас оправдан, но не навсегда — P2

**Что не так.** `legal.offer.tsx:32`, `legal.privacy.tsx:26`, `legal.refunds.tsx:26`, `legal.consents.*`, `legal._index.tsx:28` — все `noindex, nofollow`. При этом `app/lib/legal/operator.ts:8-16` содержит заглушки `[ИП Фамилия…]`, `[ИНН]`, `[ОГРНИП]`.

**Почему важно.** Пока реквизиты — заглушки, индексировать нельзя: это выглядит как недоделанный сайт и подрывает доверие. Но после заполнения оферта/политика/возвраты — сильный сигнал E-E-A-T и доверия для платежей и Яндекса. `consents` можно оставить `noindex`, потому что они дублируют политику.

**Где.** `app/routes/legal.offer.tsx:32`, `legal.privacy.tsx:26`, `legal.refunds.tsx:26`, `app/lib/legal/operator.ts:8-16`.

**Исправление.** После заполнения реквизитов:

- `legal/offer`, `legal/privacy`, `legal/refunds` — `index, follow` + canonical.
- `legal/consents/*`, `legal` index — оставить `noindex`.
- Добавить `Organization` JSON-LD с реальными `legalName`, `taxID`, `address`.

**Трудозатраты.** 1 ч после заполнения реквизитов.

---

### 3.6. SEO-11. Грамматика и длина title/H1 категорий — P1

**Что не так.** `app/lib/price-index/seo.ts:114-116` строит:

- `Цены на ${categoryLabel} в регионе ${regionName} — медиана ...`
- при `categoryLabel = "Укладка плитки"` получается «Цены на Укладка плитки в регионе Москва…».

`app/routes/ceny.$region_.$category.tsx:95` повторяет ту же ошибку в H1: `"Цены на " + label + ": " + name`.

**Почему важно.** Это шаблон для всех категорийных страниц — десятки/сотни URL с грамматически неверным заголовком в выдаче. Плюс длинные title обрезаются: «Цены на Укладка плитки в регионе Санкт-Петербург — медиана 1 800 ₽ за м²» — около 88 символов.

**Где.** `app/lib/price-index/seo.ts:114-116`, `app/routes/ceny.$region_.$category.tsx:95`.

**Исправление.**

```ts
// app/lib/price-index/seo.ts
const title = hasFigures
  ? `${categoryLabel} — ${regionName}: ${formatRub(medianMinor)} за ${unit}`
  : `${categoryLabel} — ${regionName}: цены пока нет`;
```

```tsx
// app/routes/ceny.$region_.$category.tsx
<PriceIndexShell
  title={label + " — " + name}
  intro="Медианная цена и диапазон половины цен по обезличенным прайс-листам подрядчиков региона."
>
```

Для региона:

```ts
const title = published
  ? `Цены на ремонт — ${regionName}`
  : `Цены на ремонт — ${regionName}: мало данных`;
```

**Трудозатраты.** 2–4 ч + обновить тесты `price-index-routes`.

---

## 4. Структурированные данные

Сейчас в коде **нет ни одного JSON-LD** (проверено поиском по `schema.org`, `ld+json`, `BreadcrumbList`, `Organization`). React Router 8 поддерживает `{"script:ld+json": ...}` в `meta` — это подтверждено типом `MetaDescriptor` в `node_modules/react-router`.

### 4.1. SEO-12. Нет `Organization` и `WebSite` — P1

**Что не так.** Поисковики не получают сущность бренда: название, логотип, сайт, контакты. Нет `WebSite`, поэтому нет базы для будущего `SearchAction` и понимания домена.

**Почему важно.** Для Яндекса `Organization`/`WebSite` помогают связать бренд с доменом и сформировать «быстрые ссылки»; для Google — это база knowledge panel и понимание издателя.

**Где.** `app/routes/_index.tsx:143-145`, `app/lib/landing/meta.ts`.

**Исправление.** В `meta` лендинга:

```ts
// app/routes/_index.tsx
const origin = loaderData?.ogUrl ? new URL(loaderData.ogUrl).origin : null;

const jsonLd = origin
  ? [
      {
        "@context": "https://schema.org",
        "@type": "Organization",
        "@id": origin + "/#organization",
        name: "Смета",
        url: origin + "/",
        logo: origin + "/icons/icon-512.png",
        // Заполнить после реальных реквизитов:
        // legalName: "ИП ...",
        // taxID: "...",
        // address: { "@type": "PostalAddress", "addressCountry": "RU", "addressLocality": "..." },
      },
      {
        "@context": "https://schema.org",
        "@type": "WebSite",
        "@id": origin + "/#website",
        url: origin + "/",
        name: "Смета",
        inLanguage: "ru-RU",
        publisher: { "@id": origin + "/#organization" },
      },
    ]
  : [];

return [
  ...landingMeta({ url: loaderData?.ogUrl }),
  ...(jsonLd.length > 0 ? [{ "script:ld+json": jsonLd }] : []),
];
```

**Не добавляйте `SearchAction`**, пока на сайте нет публичного поиска. Ссылка `?q={search_term_string}` на несуществующий поиск — невалидная разметка. Когда появится `/search`, добавить:

```json
{
  "@type": "SearchAction",
  "target": "https://example.ru/search?q={search_term_string}",
  "query-input": "required name=search_term_string"
}
```

**Трудозатраты.** 3–4 ч.

---

### 4.2. SEO-13. Нет `SoftwareApplication` + `Offer` — P1

**Что не так.** Тарифы есть на странице, но не в разметке. Для SaaS `SoftwareApplication` с `offers` — корректнее, чем `Product`, и даёт поисковику цены и категорию.

**Почему важно.** Яндекс и Google могут показывать цену/«бесплатно» в сниппете; это также связывает лендинг с тарифной моделью.

**Где.** `app/routes/_index.tsx` (loader отдаёт `pricing`), `app/lib/landing/pricing.ts:29-45` (тип `LandingPlanCard`).

**Исправление.** Добавить числовую цену в карточку:

```ts
// app/lib/landing/pricing.ts
export type LandingPlanCard = {
  // ...
  priceMinor: number;
};

const FREE_CARD: LandingPlanCard = {
  // ...
  priceMinor: 0,
};

cards.push({
  // ...
  priceMinor: tier.monthly.amountMinor,
});
```

Затем в JSON-LD:

```ts
{
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "Смета",
  applicationCategory: "BusinessApplication",
  operatingSystem: "Web",
  inLanguage: "ru-RU",
  url: origin + "/",
  description:
    "Сервис смет для ремонтных бригад: редактор, PDF, публичная ссылка, согласование и учёт оплат.",
  offers: loaderData.pricing.cards.map((card) => ({
    "@type": "Offer",
    name: card.name,
    price: String(card.priceMinor / 100),
    priceCurrency: "RUB",
    url: origin + "/signup",
    availability: "https://schema.org/InStock",
  })),
}
```

Не добавляйте `aggregateRating`, пока нет реальных публичных отзывов с рейтингом.

**Трудозатраты.** 3–4 ч.

---

### 4.3. SEO-14. Нет `FAQPage` — P1

**Что не так.** На лендинге есть 9–10 вопросов (`faqEntries`, `app/routes/_index.tsx:385-470`), но они не размечены.

**Почему важно.** Яндекс может показывать «быстрые ответы»; Google с 2023 ограничивает FAQ rich results для гос/медицины, но разметка всё равно помогает понять страницу. Главное — вопросы и ответы должны совпадать с видимым текстом.

**Где.** `app/routes/_index.tsx:385-470`, `meta` на `:143`.

**Исправление.** В `meta`:

```ts
const faq = faqEntries({ annualEnabled: loaderData.pricing.annualEnabled });

const faqPage = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: faq.map((entry) => ({
    "@type": "Question",
    name: entry.question,
    acceptedAnswer: { "@type": "Answer", text: entry.answer },
  })),
};
```

и добавить `faqPage` в массив JSON-LD. `faqEntries` — function declaration, поэтому доступна из `meta`, объявленного выше.

**Трудозатраты.** 2 ч.

---

### 4.4. SEO-15. Нет `BreadcrumbList` и видимых хлебных крошек — P1

**Что не так.** В индексе цен есть ссылки «Все регионы и категории», но нет визуальных крошек и разметки. У `/b/:slug` нет ни того, ни другого.

**Почему важно.** Яндекс показывает хлебные крошки в сниппете; Google использует `BreadcrumbList` для навигации. Это также улучшает внутреннюю перелинковку.

**Где.** `app/components/price-index/PriceIndexShell.tsx:26-40` (только логотип), `app/routes/ceny.$region_.$category.tsx:95`.

**Исправление.** Добавить helper:

```ts
// app/lib/seo/jsonld.ts
export function breadcrumbList(items: Array<{ name: string; url: string }>) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}
```

В `meta` категории:

```ts
const origin = new URL(loaderData.url).origin;
const base = origin + "/ceny";

const crumbs = breadcrumbList([
  { name: "Смета", url: origin + "/" },
  { name: "Цены по регионам", url: base },
  { name: loaderData.name, url: base + "/" + loaderData.code },
  { name: loaderData.label, url: loaderData.url },
]);

return [...priceIndexCategoryMeta({/* ... */}), { "script:ld+json": crumbs }];
```

Визуально — Mantine `Breadcrumbs` в `PriceIndexShell` с теми же ссылками. Для `/b/:slug` достаточно `Смета → {name}`; не придумывайте `/b` индекс, которого нет.

**Трудозатраты.** 3–4 ч.

---

### 4.5. SEO-16. Нет `Dataset` для индекса цен — P2

**Что не так.** Индекс цен — это датасет с медианами, p25/p75 и числом наблюдений, но он не размечен.

**Почему важно.** Google Dataset Search и семантические парсеры смогут понять, что это набор данных, а не просто статья. В Яндексе богатых сниппетов для Dataset нет, но разметка безвредна и полезна для цитирования.

**Где.** `app/lib/price-index/seo.ts:38-56`, `:58-81`, `:83-131`.

**Исправление.** В `priceIndexIndexMeta`:

```ts
{
  "@context": "https://schema.org",
  "@type": "Dataset",
  name: "Индекс цен на ремонтные работы по регионам России",
  description:
    "Медианные цены на работы из обезличенных прайс-листов подрядчиков: регион, категория, единица измерения, p25/p75 и число наблюдений.",
  url,
  creator: { "@type": "Organization", name: "Смета" },
  isAccessibleForFree: true,
  license: new URL("/legal/offer", url).toString(),
  spatialCoverage: { "@type": "Place", name: "Россия" },
  variableMeasured: [
    { "@type": "PropertyValue", name: "Медианная цена", unitText: "RUB" },
    { "@type": "PropertyValue", name: "25-й перцентиль", unitText: "RUB" },
    { "@type": "PropertyValue", name: "75-й перцентиль", unitText: "RUB" },
    { "@type": "PropertyValue", name: "Число наблюдений" },
  ],
}
```

Для региональной/категорийной страницы `spatialCoverage` — `{ "@type": "Place", name: regionName }`, `variableMeasured` можно сузить до категории.

**Трудозатраты.** 2–3 ч.

---

### 4.6. SEO-17. Нет `LocalBusiness` для страниц бригад — P1

**Что не так.** `/b/:slug` — это фактически карточка локального подрядчика: имя, телефон, адрес, прайс, объекты, отзывы. Разметки нет.

**Почему важно.** Локальный бизнес — сильный сценарий для Яндекса (Карты, локальная выдача). Даже без Карт `LocalBusiness` помогает связать страницу с городом/услугой.

**Где.** `app/routes/b.$slug.tsx:79-104`, `view.contacts` в `:250-300`, `view.logo`.

**Исправление.** В `meta` (только если контакты реально показаны):

```ts
const business = {
  "@context": "https://schema.org",
  "@type": "GeneralContractor",
  "@id": url + "#business",
  name: view.name,
  url,
  description: view.description || undefined,
  image: origin + "/og/cover-1200x630.png",
  priceRange: "₽₽",
  ...(view.contacts.phone ? { telephone: view.contacts.phone } : {}),
  ...(view.contacts.email ? { email: view.contacts.email } : {}),
  ...(view.contacts.address
    ? {
        address: {
          "@type": "PostalAddress",
          streetAddress: view.contacts.address,
          addressCountry: "RU",
        },
      }
    : {}),
};
```

Не добавляйте `aggregateRating` и `Review` автоматически: отзывы в бригадной странице вводит владелец, и без модерации это риск «фейковых» сниппетов. Если появятся реальные проверенные отзывы — можно добавить `Review`, но только с видимым автором и датой.

**Трудозатраты.** 4–5 ч.

---

## 5. Семантика и внутренние ссылки

### 5.1. SEO-18. `/audit` — сирота, хотя это главный публичный лид-магнит — P1

**Что не так.** `/audit` отдаёт `index, follow` (`app/routes/audit._index.tsx:55`), но:

- на лендинге нет ссылки на `/audit` (поиск по `_index.tsx` не находит);
- в `SiteFooter` только `/ceny` и юридические ссылки (`app/components/SiteFooter.tsx:7-16`);
- ссылка на `/audit` есть только в авторизованном шелле `_app.tsx:160`, который краулер не видит.

**Почему важно.** Это страница с высоким коммерческим интентом («проверить смету»), но поисковик не получает ни одного внутреннего сигнала. Она может индексироваться только по внешним ссылкам, которых на старте нет.

**Где.** `app/routes/audit._index.tsx:55`, `app/components/SiteFooter.tsx:7-16`, `app/routes/_index.tsx` (нет ссылки).

**Исправление.** В `SiteFooter`:

```ts
export const PUBLIC_FOOTER_LINKS = [
  { href: "/ceny", label: "Цены по регионам" },
  { href: "/audit", label: "Проверить смету" },
  { href: "/demo", label: "Демо-редактор" },
] as const;
```

На лендинге — блок после FAQ или рядом с демо:

```tsx
<Paper withBorder radius="md" p="lg">
  <Stack gap="sm">
    <Title order={2} size="h4">
      Проверьте чужую смету бесплатно
    </Title>
    <Text c="dimmed">
      Загрузите CSV/XLSX или вставьте строки — найдём дубли, ошибки арифметики и
      завышения. Без регистрации.
    </Text>
    <Button component={Link} to="/audit" variant="light" w="fit-content">
      Проверить смету
    </Button>
  </Stack>
</Paper>
```

В `PriceIndexShell` добавить ссылку «Проверить свою смету» рядом с CTA.

**Трудозатраты.** 2–3 ч.

---

### 5.2. SEO-19. Нет визуальных крошек и ссылки на индекс цен со страниц бригад — P2

**Что не так.** `PriceIndexShell` содержит только логотип и CTA; страницы бригад — только контент и подпись сервиса. Нет крошек, нет ссылки на `/ceny`.

**Почему важно.** Внутренние ссылки распределяют вес и помогают краулеру. Крошки — ещё и навигация для пользователя.

**Где.** `app/components/price-index/PriceIndexShell.tsx:26-40`, `app/routes/b.$slug.tsx` (низ страницы).

**Исправление.** В `PriceIndexShell` принимать `breadcrumbs` и рендерить Mantine `Breadcrumbs`; в `b.$slug` добавить:

```tsx
<Anchor component={Link} to="/ceny" size="sm">
  Цены на ремонт по регионам
</Anchor>
```

Подпись `SERVICE_ATTRIBUTION` сделать ссылкой на `/` (если white-label разрешает):

```tsx
<Anchor component={Link} to="/" size="xs" c="dimmed">
  {SERVICE_ATTRIBUTION}
</Anchor>
```

**Трудозатраты.** 3–4 ч.

---

### 5.3. SEO-20. H1/H2 в целом корректны, но есть мелкие правки — P2

**Что не так.**

- Лендинг: один H1, H2 по секциям — хорошо.
- `/ceny`: H1 в `PriceIndexShell`, H2 «Как считается индекс» — хорошо.
- Категория: H1 с грамматической ошибкой (SEO-11).
- `/b/:slug`: H1 — имя бригады, H2 «Прайс-лист», «Выполненные объекты», «Отзывы», «Оставить заявку» — хорошо.
- `/demo`: H1 в `DemoEditor:234` — хорошо.
- `/audit`: H1 «Проверить смету» — хорошо.
- 404: H1 «404» — нормально, но нет description/robots; для 404 не критично.

**Исправление.** Исправить H1 категории; на `/legal` H1 — заголовок документа; на `/legal` индексе H1 «Юридические документы». Больше структурных правок не требуется.

**Трудозатраты.** 1 ч (входит в SEO-11).

---

## 6. Скорость и Core Web Vitals

### 6.1. Замеры текущей сборки

Сборка в `build/client` (коммит `d7bb967`), gzip — через .NET GZipStream:

| Файл                              |    Raw |  Gzip |
| --------------------------------- | -----: | ----: |
| `assets/root-*.css`               | 253 КБ | 37 КБ |
| `assets/entry.client-*.js`        | 214 КБ | 66 КБ |
| `assets/jsx-runtime-*.js`         | 122 КБ | 40 КБ |
| `assets/root-*.js`                |  69 КБ | 20 КБ |
| `assets/_index-*.js` (лендинг)    |  42 КБ | 13 КБ |
| `figtree-latin-wght-normal.woff2` |  20 КБ |     — |
| `figtree-latin-wght-italic.woff2` |  20 КБ |     — |

Ориентир для первого захода на лендинг: ~139 КБ JS gzip + 37 КБ CSS gzip. Это нормально для Mantine-приложения, но не «лёгкий» лендинг.

### 6.2. SEO-21. Figtree не содержит кириллицу — весь русский текст на fallback-шрифте — P2

**Что не так.** `app/styles/fonts.css:10-56` подключает только `figtree-latin` и `figtree-latin-ext` с `unicode-range` без кириллицы (`U+0400-045F` отсутствует). `app/styles/theme.ts:92` и `app/styles/app.css:75` задают `"Figtree Variable", sans-serif`. В результате:

- русский текст рисуется системным `sans-serif` (Segoe UI/Arial/Roboto) — разный на Windows/Android/macOS;
- `app/root.tsx:138-145` предзагружает латинский файл с `fetchPriority="high"`, хотя для русского текста он не используется;
- 20 КБ трафика и приоритет отданы шрифту, который не влияет на первый экран.

**Почему важно.** Это не прямой ranking-фактор, но влияет на визуальную стабильность, воспринимаемую скорость и качество дизайна. Плюс `font-display: optional` означает, что при медленной сети латиница тоже останется fallback.

**Где.** `app/styles/fonts.css:10-56`, `app/styles/theme.ts:92`, `app/styles/app.css:75`, `app/root.tsx:138-145`.

**Исправление.** Вариант A — подключить шрифт с кириллицей (Inter/Manrope/Onest):

```bash
npm i @fontsource-variable/inter
```

```css
/* app/styles/fonts.css */
@font-face {
  font-family: "Inter Variable";
  font-style: normal;
  font-display: swap;
  font-weight: 100 900;
  src: url("@fontsource-variable/inter/files/inter-cyrillic-wght-normal.woff2")
    format("woff2-variations");
  unicode-range: U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116;
}
```

Обновить `theme.ts` и `app.css` на `"Inter Variable"`, preload — кириллический файл, а не латинский.

Вариант B — оставить Figtree только для латиницы (логотип/цифры), а основной текст перевести на `system-ui`; убрать preload латиницы, чтобы не тратить 20 КБ.

**Трудозатраты.** 4–6 ч с проверкой CLS.

---

### 6.3. SEO-22. Изображения без размеров и lazy-loading — P2

**Что не так.**

- `app/routes/b.$slug.tsx:250-265`: логотип `h={56} w="auto"` без intrinsic width/height.
- `app/routes/b.$slug.tsx:330-345`: фото объектов `h={140} w="100%"` без `loading="lazy"`.
- `app/routes/s.$token.tsx` (логотип) — аналогично.

**Почему важно.** Логотип без размеров даёт CLS, фото ниже первого экрана грузятся сразу и конкурируют с LCP. Для мобильного трафика это заметно.

**Где.** `app/routes/b.$slug.tsx:250-265`, `:330-345`, `app/routes/s.$token.tsx` (Image логотипа).

**Исправление.**

```tsx
<Image
  src={view.logo}
  alt={"Логотип " + view.name}
  h={56}
  w="auto"
  fit="contain"
  loading="eager"
  decoding="async"
  style={{ alignSelf: "flex-start", aspectRatio: "auto" }}
/>
```

Для фото:

```tsx
<Image
  src={photo.url}
  alt={"Фото объекта " + object.name}
  h={140}
  w="100%"
  fit="cover"
  loading="lazy"
  decoding="async"
/>
```

Лучше генерировать превью 320/640 px на сервере и отдавать `srcset`; сейчас фото отдаются как есть.

**Трудозатраты.** 3–4 ч.

---

### 6.4. SEO-23. Только gzip, без Brotli; публичные HTML без явного кэша — P2

**Что не так.**

- `server/app.js:162-180` — gzip для динамических ответов; статика — через `srvx/static`, тоже gzip. Brotli нет.
- `server/app.js:236-255` (`applyDynamicCacheHeaders`) добавляет `private, no-store` только при наличии cookie; анонимные публичные страницы не получают `Cache-Control` вообще.

**Почему важно.** Brotli даёт ещё −15–20% к HTML/JS/CSS. Явный `Cache-Control` для анонимных публичных страниц позволяет CDN/прокси отдавать их быстрее и снижает TTFB.

**Где.** `server/app.js:162-180`, `:236-255`, `:315-321`.

**Исправление.**

- На прокси/CDN включить Brotli (`gzip` оставить для старых клиентов).
- Для анонимных документов:

```js
// server/app.js, в applyDynamicCacheHeaders после проверки cookie
if (!cookie) {
  headers.set(
    "cache-control",
    "public, max-age=0, s-maxage=300, stale-while-revalidate=86400",
  );
}
```

Осторожно: `Vary: Cookie` уже стоит; CDN должен не кэшировать ответы с `Set-Cookie`. Для страниц с сессией — оставить `private, no-store`.

**Трудозатраты.** 3–4 ч + настройка CDN.

---

### 6.5. SEO-24. Пересборка индекса цен в запросе может давать TTFB-пики — P2

**Что не так.** `ensurePriceIndexFresh` в `app/lib/price-index/rebuild.server.ts:169-190` при устаревшем индексе запускает `rebuildPriceIndex` прямо в обработке запроса. Первый запрос краулера после часа простоя может ждать полную пересборку.

**Почему важно.** Медленный TTFB на десятках страниц подряд — плохой сигнал для краулера и пользователей. Яндекс может снизить частоту обхода.

**Где.** `app/lib/price-index/rebuild.server.ts:169-190`, вызовы в `ceny.*.tsx`.

**Исправление.** Разогревать индекс после деплоя/по расписанию, а в запросе отдавать stale-данные:

```ts
// псевдокод: если rebuild идёт, не блокировать запрос
const state = await getPriceIndexState();
if (state) {
  void ensurePriceIndexFresh(); // fire-and-forget, следующий запрос увидит новый
  return state;
}
```

Либо запускать `rebuildPriceIndex` в `boot()` и в шедулере, а `ensurePriceIndexFresh` оставить только для dev.

**Трудозатраты.** 4–6 ч.

---

## 7. Яндекс-специфика

### 7.1. SEO-25. Нет верификации Яндекс.Вебмастера и Google Search Console — P0

**Что не так.** В `app/root.tsx` нет meta-тега верификации; в `public/` нет файла вида `yandex_*.html`; в env нет переменной. Подтвердить сайт можно только через DNS, но это не описано в docs/ops.

**Почему важно.** Без Вебмастера нет:

- региона сайта и ИКС;
- диагностики индексации и ошибок;
- переобхода и sitemap-отчётов;
- информации о быстрых ссылках и сниппетах.

**Где.** `app/root.tsx:120-150`, `.env.example`.

**Исправление.** Добавить в root loader:

```ts
export function loader({ context }: Route.LoaderArgs) {
  return {
    nonce: context.get(nonceContext),
    yandexVerification: process.env.YANDEX_VERIFICATION ?? null,
    googleVerification: process.env.GOOGLE_SITE_VERIFICATION ?? null,
  };
}
```

В `<head>`:

```tsx
{
  data?.yandexVerification ? (
    <meta name="yandex-verification" content={data.yandexVerification} />
  ) : null;
}
{
  data?.googleVerification ? (
    <meta name="google-site-verification" content={data.googleVerification} />
  ) : null;
}
```

В `.env.example`:

```env
# Публичные токены верификации (можно коммитить, это не секреты)
# YANDEX_VERIFICATION=
# GOOGLE_SITE_VERIFICATION=
```

**Трудозатраты.** 1–2 ч.

---

### 7.2. SEO-26. Регион сайта и ИКС — вне кода — P1

**Что не так.** В коде нет и не должно быть `geo.region`: Яндекс не использует meta-гео для региона сайта. Регион задаётся в Вебмастере.

**Почему важно.** Для запросов «смета Москва», «смета СПб» регион влияет на локальную выдачу. Но сервис федеральный; жёсткая привязка к Москве может ухудшить видимость в других регионах.

**Где.** Вне репозитория: Яндекс.Вебмастер → «Регион сайта».

**Исправление.**

- Выбрать регион по месту регистрации ИП/офиса (или не указывать, если стратегия федеральная).
- ИКС смотреть только в Вебмастере; из кода его не получить.
- Для локальных страниц бригад (`/b/:slug`) регион должен идти из профиля владельца; сейчас `PublicBrigadeView` не содержит `region`. Добавить поле в `app/lib/brigade/brigade.server.ts:387-410` и использовать в title/`LocalBusiness.areaServed`.

**Трудозатраты.** 2–3 ч на добавление региона в brigade view; настройка Вебмастера — 15 мин.

---

### 7.3. SEO-27. Яндекс.Метрики нет; целей нет — P1

**Что не так.** Поиск по `metrika`, `mc.yandex`, `ym(` не находит ничего. Внутренняя аналитика `app/lib/analytics/*` — серверная, для `/analytics`; она не даёт данных о поисковом трафике, поведении и конверсиях в Метрике.

**Почему важно.** Без Метрики нельзя:

- видеть, какие страницы индекса цен приводят трафик;
- считать конверсии «визит → регистрация → смета → ссылка → согласование → оплата»;
- использовать «Вебвизор»/карту скроллинга (с ограничениями по PII).

**Где.** `app/root.tsx` (точки подключения), `app/lib/security/csp.ts:19-23`, `app/routes/legal.privacy.tsx:84`, `:179-190`.

**Исправление.** Порядок:

1. Обновить политику: сейчас `legal.privacy.tsx:84` прямо говорит «Сторонние трекеры и рекламные пиксели … не подключены», а `:184` — «Сторонних рекламных cookies нет». После подключения Метрики это станет неверно.
2. Добавить consent-баннер (localStorage `smeta_analytics_consent`), грузить счётчик только после согласия.
3. Разрешить домены в CSP:

```ts
// app/lib/security/csp.ts
"script-src 'self' 'nonce-" + nonce + "' https://mc.yandex.ru",
"img-src 'self' data: blob: https://mc.yandex.ru",
"connect-src 'self' https://mc.yandex.ru",
```

4. В root после согласия:

```tsx
{
  metrikaId && analyticsConsent ? (
    <script
      nonce={nonce}
      dangerouslySetInnerHTML={{
        __html: `
        (function(m,e,t,r,i,k,a){m[i]=m[i]||function(){(m[i].a=m[i].a||[]).push(arguments)};
        m[i].l=1*new Date();
        for (var j=0;j<document.scripts.length;j++){if(document.scripts[j].src===r){return;}}
        k=e.createElement(t),a=e.getElementsByTagName(t)[0],k.async=1,k.src=r,a.parentNode.insertBefore(k,a)})
        (window,document,"script","https://mc.yandex.ru/metrika/tag.js","ym");
        ym(${metrikaId},"init",{
          clickmap:true,
          trackLinks:true,
          accurateTrackBounce:true,
          webvisor:false
        });
      `,
      }}
    />
  ) : null;
}
```

`webvisor:false` обязателен: Вебвизор может записывать ввод в формы (имена, телефоны, суммы). Не включайте его без отдельной оценки 152-ФЗ.

5. Цели: `signup`, `estimate_created`, `share_link_copied`, `estimate_approved`, `payment_succeeded`, `audit_created`. Клиентский helper:

```ts
// app/lib/analytics/metrika.ts
declare global {
  interface Window {
    ym?: (id: number, action: string, ...args: unknown[]) => void;
  }
}

export function reachGoal(goal: string): void {
  if (typeof window === "undefined") return;

  const id = Number(import.meta.env.VITE_YANDEX_METRIKA_ID);
  if (Number.isFinite(id) && id > 0) window.ym?.(id, "reachGoal", goal);
}
```

Вызывать после успешных действий: регистрация (добавить `?signup=1` в redirect и обработать на дашборде), создание сметы, копирование ссылки, согласование, оплата. Не отправлять в Метрику названия смет, имена и телефоны.

**Трудозатраты.** 1–1,5 дня, включая юридический текст и проверку CSP.

---

### 7.4. SEO-28. Турбо-страницы — мертвы, внедрять не нужно — P2

**Что не так.** В репозитории нет Turbo/RSS-фидов, и это правильно. Яндекс закрыл программу Турбо-страниц; отдельного формата для сайтов больше нет.

**Почему важно.** Не тратить время на устаревшую интеграцию. В 2026 году ставка — обычный быстрый SSR + sitemap + структурированные данные.

**Где.** Вне кода.

**Исправление.** Ничего не делать. Если в будущем появится RSS для контента — это будет обычный RSS, не Turbo.

**Трудозатраты.** 0.

---

### 7.5. SEO-29. Яндекс.Бизнес/Карты — организационные действия — P2

**Что не так.** Для оператора сервиса нет карточки Яндекс.Бизнеса; для бригад — тем более (это пользовательские данные).

**Почему важно.** Карточка оператора помогает брендовой выдаче и доверию. Карточки бригад могут дать локальный трафик, но их должен создавать сам владелец, а не платформа автоматически.

**Где.** Вне кода.

**Исправление.**

- Создать карточку Яндекс.Бизнеса для ИП/сервиса, указать сайт, категорию «Программное обеспечение»/«Бухгалтерские услуги» (по факту).
- В интерфейсе бригады добавить подсказку владельцу: «Создайте карточку в Яндекс.Бизнесе и укажите ссылку на вашу страницу».
- Не публиковать адреса и телефоны клиентов платформы без их согласия.

**Трудозатраты.** 1–2 ч организационно.

---

## 8. Аналитика

### 8.1. Что есть

- Серверные события `app/lib/analytics/product-event.ts:5-15`: `estimate.created`, `estimate.sent`, `estimate.viewed`, `estimate.approved`, `estimate.payment_received`, `estimate.act_issued`.
- Дашборд `/analytics` (`_app.analytics.tsx`), noindex, allowlist.
- Это хорошо для продукта, но **не заменяет** Метрику/GA для SEO: нет источника трафика, запросов, страниц входа.

### 8.2. SEO-30. Нет клиентской аналитики и целей — P1

**Что не так.** Ни Метрики, ни GA, ни пикселей. Конверсии не измеряются.

**Почему важно.** Без данных нельзя понять, какие страницы индекса цен и какие title дают регистрации. SEO-работа будет слепой.

**Где.** `app/root.tsx`, `app/lib/security/csp.ts`, `app/routes/legal.privacy.tsx`.

**Исправление.** Внедрить Метрику по SEO-27. Для GA (если нужно):

- только после consent;
- `anonymize_ip: true`;
- не отправлять PII;
- учесть 152-ФЗ и трансграничную передачу; для RU-аудитории Метрика приоритетнее.

**Трудозатраты.** Входит в SEO-27.

### 8.3. События конверсии

| Цель                | Где вызывать                                                                | Что не отправлять   |
| ------------------- | --------------------------------------------------------------------------- | ------------------- |
| `signup`            | после успешной регистрации (`_auth.signup.tsx:148-152` + редирект с флагом) | email, имя          |
| `estimate_created`  | после создания сметы (`_app.estimates.new` / demo save)                     | название, суммы     |
| `share_link_copied` | `ShareLinkPanel` после копирования                                          | токен, URL          |
| `estimate_approved` | публичная страница после успешного action                                   | имя/телефон клиента |
| `payment_succeeded` | страница возврата/вебхук                                                    | сумма, id платежа   |
| `audit_created`     | после `/audit` action                                                       | текст сметы         |

Для событий, которые происходят на сервере, можно использовать серверные цели Метрики (offline conversions) или отправлять только факт события без PII.

---

## 9. Мультиязычность и PWA

### 9.1. SEO-31. Hreflang нет — и сейчас не нужен — P2

**Что не так.** Публичный контент только на русском. Публичная смета `/s/:token` поддерживает `?lang=en/tr/de/uz` и cookie, но она `noindex`, поэтому hreflang не требуется.

**Почему важно.** Если позже появятся публичные страницы на других языках, `?lang=` + cookie — плохой SEO-паттерн: поисковик не сможет обойти языковые версии. Нужны отдельные пути (`/en/...`) и `hreflang`.

**Где.** `app/lib/i18n/locale.ts`, `app/routes/s.$token.tsx:280-310`.

**Исправление.** Пока ничего. При локализации:

- `/ru/ceny/...`, `/en/prices/...` (или поддомены);
- `<link rel="alternate" hreflang="ru-RU" href="...">` и `x-default`;
- не использовать cookie для выбора индексируемого языка.

**Трудозатраты.** 0 сейчас; 2–3 дня при локализации.

---

### 9.2. SEO-32. PWA не вредит SEO, но есть мелочи — P2

**Что не так.**

- `public/manifest.json` корректный: `name`, `short_name`, `lang: "ru"`, `start_url: "/"`, `scope: "/"`, `display: "standalone"`, иконки 192/512.
- `public/sw.js` кэширует HTML network-first и ассеты cache-first; приватные `/s/`, `/api/`, PDF исключены — хорошо.
- `VERSION = "v1"` нужно менять при каждом деплое, иначе старый shell может жить долго.
- `start_url: "/"` открывает лендинг, а не дашборд; для установленного приложения это лишний шаг, но на SEO не влияет.

**Почему важно.** Service worker не влияет на краулеров (они не исполняют SW), но может отдавать пользователям устаревшие цены/страницы. Для SEO-гигиены достаточно версионирования.

**Где.** `public/manifest.json`, `public/sw.js:10-12`.

**Исправление.** Подставлять версию сборки в `VERSION` (например, `v2026-12-04`) или генерировать `sw.js` в build-хуке. Для установленного приложения можно сделать `start_url: "/dashboard"`, но только если дашборд доступен без логина (сейчас нет) — лучше оставить `/`.

**Трудозатраты.** 1–2 ч.

---

## 10. Безопасность и гигиена, влияющая на SEO

### 10.1. SEO-33. HTTPS/HSTS только при `https` в запросе — P1

**Что не так.** `app/lib/security/headers.ts:17-22` ставит HSTS только если `new URL(request.url).protocol === "https:"`. За прокси это зависит от `trustProxy` и `X-Forwarded-Proto`.

**Почему важно.** Если прокси не передаёт протокол, приложение считает запрос HTTP: не отдаёт HSTS, строит http-canonical, ломает Origin-проверки. Для SEO это дубли `http://`/`https://` и потеря сигналов.

**Где.** `app/lib/security/headers.ts:17-22`, `server.js:8-20`, `server/app.js`.

**Исправление.** На прокси:

- всегда `X-Forwarded-Proto: https`;
- редирект `http → https` 301 на уровне прокси;
- HSTS `max-age=31536000; includeSubDomains; preload` (только после проверки всех поддоменов).

В приложении оставить текущую логику, но добавить проверку в health/ops.

**Трудозатраты.** 1–2 ч инфраструктуры.

---

### 10.2. SEO-34. `www`/apex и кастомные домены — дубли — P1

**Что не так.** Нет редиректа `www → apex` (или наоборот). `domainAliases` в `app/lib/brand/domain.ts:104-115` специально принимает оба варианта, то есть кастомный домен работает и с `www`, и без. Canonical у `/b/:slug` отсутствует (SEO-04), у остальных страниц — с request host (SEO-03).

**Почему важно.** `www.example.ru` и `example.ru` — разные хосты для поисковика. Без 301 и canonical это два сайта с одинаковым контентом.

**Где.** `app/lib/brand/domain.ts:104-115`, `server/app.js`, `app/routes/_index.tsx:103-111`.

**Исправление.** На прокси:

```nginx
server {
  server_name www.example.ru;
  return 301 https://example.ru$request_uri;
}
```

Для кастомных доменов: выбрать один канонический хост (обычно apex) и 301 с `www`; в приложении canonical уже будет указывать на сохранённый `brand.customDomain` (SEO-04).

**Трудозатраты.** 1–2 ч.

---

### 10.3. SEO-35. Trailing slash может давать 200-дубли — P2

**Что не так.** Нет редиректа на URL без завершающего слэша. React Router, скорее всего, отдаст `/ceny/` тем же маршрутом, что `/ceny`, с 200.

**Почему важно.** `/ceny` и `/ceny/` — дубли; canonical может помочь, но 301 надёжнее.

**Где.** `app/root.tsx:80-110` (middleware), `app/routes.ts`.

**Исправление.** В root middleware:

```ts
import { redirect } from "react-router";

export const middleware: Route.MiddlewareFunction[] = [
  async ({ request, context }, next) => {
    const url = new URL(request.url);

    if (
      (request.method === "GET" || request.method === "HEAD") &&
      url.pathname !== "/" &&
      url.pathname.endsWith("/")
    ) {
      url.pathname = url.pathname.replace(/\/+$/, "");
      return redirect(url.toString(), 301);
    }

    // ... существующая логика nonce/формы
  },
];
```

Проверить, что редирект не ломает `/.well-known/assetlinks.json` и статику.

**Трудозатраты.** 2–3 ч + e2e.

---

### 10.4. SEO-36. `/api/*` не закрыт от индексации — P2

**Что не так.** `app/routes/api.health.ts` отдаёт 200 JSON; API v1 — 401/200. `X-Robots-Tag` на них нет. В `robots.txt` их тоже нет (файла нет).

**Почему важно.** Если на `/api/health` или `/api/v1/...` появится внешняя ссылка, поисковик может попытаться индексировать JSON. Это мусор в индексе и лишняя нагрузка.

**Где.** `app/lib/security/headers.ts:8-23`, `app/routes/api.health.ts`, `app/routes/api.v1.*`.

**Исправление.** Добавить в `applySecurityHeaders` параметр `pathname`:

```ts
export function applySecurityHeaders(
  headers: Headers,
  { https, pathname }: { https: boolean; pathname?: string },
): Headers {
  // ...
  if (pathname?.startsWith("/api/")) {
    headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  // ...
}
```

И передавать `pathname` в `app/root.tsx:92-110` и `entry.server.tsx` при вызове. Плюс `Disallow: /api/` в robots.

**Трудозатраты.** 2 ч.

---

### 10.5. SEO-37. Файл подтверждения кастомного домена не отдаётся приложением — P2

**Что не так.** `app/lib/brand/domain.ts:24` объявляет `DOMAIN_VERIFICATION_FILE = "/.well-known/smeta-verification.txt"`, а `verifyDomainByFile` (`brand-settings.server.ts:220-230`) читает этот файл с домена владельца. Но в `app/routes/` есть только `.well-known/assetlinks.json`; route для `smeta-verification.txt` отсутствует. Если DNS уже указывает на приложение, файл вернёт 404, и файловый способ подтверждения не сработает — останется только TXT.

**Почему важно.** Это не SEO-ранжирование, но блокирует чистую настройку кастомных доменов, а значит и white-label SEO-сценарий.

**Где.** `app/lib/brand/domain.ts:24`, `app/lib/brand/brand-settings.server.ts:220-230`, `app/routes/[.]well-known.assetlinks[.]json.ts` (есть), route для verification — нет.

**Исправление.** Добавить `app/routes/[.]well-known.smeta-verification[.]txt.ts`:

```ts
import type { Route } from "./+types/[.]well-known.smeta-verification[.]txt";
import { findBrandByHostForVerification } from "../lib/brand/brand-settings.server";

export async function loader({ request }: Route.LoaderArgs) {
  const host = new URL(request.url).host;
  const token = await findBrandByHostForVerification(host);

  if (!token) return new Response("Not found", { status: 404 });

  return new Response(token, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
```

Потребуется функция поиска по `customDomain` без проверки `domainVerifiedAt` (сейчас `findVerifiedBrandByHost` ищет только подтверждённые).

**Трудозатраты.** 4–6 ч.

---

## 11. Чек-лист внедрения по неделям

### Неделя 1 — «Чтобы поисковик вообще увидел сайт»

- [ ] Задать `PUBLIC_ORIGIN` (или `BETTER_AUTH_URL`) = продакшн-origin без слэша.
- [ ] Настроить HTTPS, `X-Forwarded-Proto`, 301 `http → https`, 301 `www → apex`.
- [ ] Добавить `app/routes/robots[.]txt.ts` (SEO-01).
- [ ] Добавить `app/routes/sitemap[.]xml.ts` (SEO-02).
- [ ] Добавить `publicOrigin` и canonical на лендинг/`/demo`/`/audit`/`ceny` (SEO-03).
- [ ] Добавить `YANDEX_VERIFICATION` и `GOOGLE_SITE_VERIFICATION` в root (SEO-25).
- [ ] Подтвердить сайт в Яндекс.Вебмастере и Search Console; указать регион; проверить главное зеркало.
- [ ] Отправить sitemap; проверить «Страницы в поиске» и «Диагностику».

### Неделя 2 — «Чтобы страницы выглядели в выдаче»

- [ ] JSON-LD `Organization` + `WebSite` (SEO-12).
- [ ] JSON-LD `SoftwareApplication` + `Offer` (SEO-13).
- [ ] JSON-LD `FAQPage` (SEO-14).
- [ ] `BreadcrumbList` + визуальные крошки (SEO-15).
- [ ] Canonical/OG для `/b/:slug` (SEO-04).
- [ ] Исправить title/H1 категорий (SEO-11).
- [ ] Вернуть `/audit` в футер и на лендинг (SEO-18).
- [ ] Проверить разметку в валидаторе Яндекса и Rich Results Test.

### Неделя 3 — «Чтобы измерять и не нарушать приватность»

- [ ] Обновить `legal.privacy` и consent-тексты под Метрику (SEO-27).
- [ ] Добавить consent-баннер и загрузку Метрики после согласия.
- [ ] Разрешить `mc.yandex.ru` в CSP (`script-src`, `img-src`, `connect-src`).
- [ ] Настроить цели: регистрация, смета, ссылка, согласование, оплата, аудит.
- [ ] Закрыть `noindex` логин/регистрацию/восстановление/verify-email (SEO-06).
- [ ] Решить судьбу юридических страниц: оставить noindex или открыть после заполнения реквизитов (SEO-10).
- [ ] Добавить `LocalBusiness` для бригад (SEO-17).

### Неделя 4 — «Чтобы было быстро и чисто»

- [ ] Кириллический шрифт или отказ от Figtree; убрать лишний preload (SEO-21).
- [ ] `loading="lazy"`, `decoding="async"`, размеры изображений (SEO-22).
- [ ] Brotli на прокси/CDN + `Cache-Control` для анонимных публичных HTML (SEO-23).
- [ ] Разогрев индекса цен вне запроса (SEO-24).
- [ ] 301 для trailing slash (SEO-35).
- [ ] `X-Robots-Tag` для `/api/*` (SEO-36).
- [ ] Host-aware sitemap/robots для кастомных доменов (SEO-04).
- [ ] Проверить Lighthouse mobile для `/`, `/ceny/moskva`, `/b/:slug`, `/audit`.
- [ ] Настроить еженедельный отчёт: sitemap, 404, indexed pages, запросы, конверсии.

---

## 12. Что нельзя проверить без продакшн-домена

Следующее проверяется только на реальном хосте (после деплоя):

1. **Фактические коды ответов и редиректы:** 200/301/302/404/410, `http → https`, `www → apex`, trailing slash, кастомные домены.
2. **HSTS и `X-Forwarded-Proto`:** приходит ли `Strict-Transport-Security`, не ломается ли Origin.
3. **Canonical на реальном хосте:** не подставляет ли прокси `http://` или внутренний host.
4. **`robots.txt` и `sitemap.xml`:** отдаются ли с правильным `Content-Type`, доступны ли без авторизации, не режет ли их WAF/CDN.
5. **Сжатие:** gzip/Brotli, `Content-Encoding`, реальный размер HTML.
6. **Кэш:** `Cache-Control`, `Vary: Cookie`, поведение CDN с `Set-Cookie`.
7. **TTFB и Core Web Vitals:** field-данные, CrUX, «Скорость сайта» в Метрике, Lighthouse на прод-сборке.
8. **Индексация:** сколько URL в индексе, какие исключены, есть ли «мягкие 404», дубли, «страница недоступна».
9. **Яндекс.Вебмастер:** регион, ИКС, быстрые ссылки, диагностика, переобход, sitemap-ошибки.
10. **Верификация:** проходит ли meta-тег/файл, не вырезает ли его CSP/прокси.
11. **Метрика:** загружается ли `tag.js`, нет ли блокировок CSP, фиксируются ли цели.
12. **Кастомные домены:** TLS, редиректы, доступность `/.well-known/smeta-verification.txt`, host-aware sitemap.
13. **Яндекс.Бизнес/Карты:** можно проверить только в интерфейсе Яндекса.
14. **Реальные данные индекса цен:** пороги 10 наблюдений/3 подрядчика, количество опубликованных регионов/категорий.
15. **Юридические реквизиты:** заполнены ли `LEGAL_OPERATOR`, можно ли снимать `noindex`.

---

## 13. Приложение: команды для проверки после деплоя

```bash
# Заголовки главной
curl -sI https://example.ru/ | grep -iE 'HTTP/|cache-control|content-encoding|strict-transport|vary'

# robots и sitemap
curl -s https://example.ru/robots.txt
curl -s https://example.ru/sitemap.xml | head -40

# Приватная смета
curl -sI https://example.ru/s/TOKEN | grep -iE 'HTTP/|x-robots-tag|cache-control'

# API
curl -sI https://example.ru/api/health

# Проверка редиректов
curl -sI http://example.ru/ | grep -i location
curl -sI https://www.example.ru/ | grep -i location
curl -sI https://example.ru/ceny/ | grep -i location
```

```bash
# Локальные размеры бандла
npm run build
# затем в build/client/assets:
# - самый большой CSS/JS
# - gzip-размеры
```

```bash
# Быстрая проверка типов и тестов после правок
npm run typecheck
npm run test -- tests/unit/seo-routes.test.ts
npm run test:e2e -- tests/e2e/price-index.spec.ts
```

**Валидаторы:**

- Яндекс.Вебмастер → «Валидатор микроразметки».
- Google Rich Results Test.
- Schema.org Validator.
- PageSpeed Insights / Lighthouse (mobile).

---

## 14. Итоговая оценка

| Область                      | Оценка   | Комментарий                                                         |
| ---------------------------- | -------- | ------------------------------------------------------------------- |
| Индексация приватных страниц | **9/10** | `/s/`, PDF, фото, audit-результаты закрыты правильно                |
| robots/sitemap               | **1/10** | отсутствуют                                                         |
| Canonical                    | **4/10** | есть только у индекса цен, и тот с query                            |
| Метаданные                   | **6/10** | title/description есть, но не у всех; OG неполные                   |
| Структурированные данные     | **0/10** | нет JSON-LD                                                         |
| Внутренние ссылки            | **5/10** | `/audit` — сирота; бригады без входящих ссылок                      |
| Скорость                     | **6/10** | SSR streaming, immutable assets; но шрифт, gzip-only, нет кэша HTML |
| Яндекс-специфика             | **2/10** | нет верификации, Метрики, региона; Турбо не нужен                   |
| Аналитика                    | **2/10** | есть внутренняя воронка, нет поисковой аналитики                    |
| PWA/мультиязычность          | **7/10** | PWA аккуратный; hreflang не нужен                                   |

**Главный вывод:** база для SEO уже неплохая — SSR, осмысленные URL, закрытые приватные страницы, noindex для тонких. Не хватает «верхнего слоя»: robots/sitemap, canonical, структурированных данных, перелинковки и измерения. Это 2–3 недели работы, а не переписывание приложения.
