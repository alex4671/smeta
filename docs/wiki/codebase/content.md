# Контентные страницы

Состояние: 2026-12-05, коммиты `c3fafaf` (десять страниц про работы) и
`77faeaa` (wiki). Источник истины — `app/content/guides/types.ts` и
`tests/unit/content-seo.test.ts`; этот файл только объясняет поток.

## Поток

Публичная SEO-страница — это данные, а не JSX. Объект `Guide` рендерит
`GuidePage` (`app/components/content/GuidePage.tsx`); маршрут передаёт гайд и,
если нужно, блоки. Метаданные, JSON-LD и sitemap считаются из данных.

- `GUIDES` (`app/content/guides/index.ts`) — реестр всех страниц; порядок в
  массиве — порядок, в котором читатель встречает гайды.
- `WORK_GUIDES` (`app/content/guides/works.ts`) — десять «смет на работу»;
  в `GUIDES` они попадают через `...WORK_GUIDES`. Хаб `/smeta-na-remont`
  строит индекс из `WORK_GUIDES`; sitemap и тесты читают `GUIDES`. Поэтому
  work-страницу регистрируй в `works.ts`, остальные — в `index.ts`.
- `contentSitemapEntries` (`app/lib/seo/content.ts`) превращает `GUIDES` в
  `loc` + `lastmod`; `app/routes/sitemap[.]xml.ts` добавляет лендинг,
  `/demo`, `/audit`, `/ceny` (когда есть регионы) и страницы из БД.
- `contentMeta` даёт title, description, robots, canonical и OG/Twitter;
  `contentJsonLd` — Article, FAQPage и BreadcrumbList. Оба вызываются в
  `meta` маршрута, вручную ничего не дублируется.

## Поля `Guide`

| Поле                       | Что задаёт                                                |
| -------------------------- | --------------------------------------------------------- |
| `slug`                     | id для тестов и `guideBySlug`; не URL                     |
| `path`                     | URL, canonical и `loc` в sitemap                          |
| `title`                    | `<title>` и `og:title`                                    |
| `description`              | meta description, OG и `Article.description`              |
| `h1`                       | H1, `Article.headline` и карточка на хабе работ           |
| `lead`                     | лид-абзац под H1                                          |
| `publishedAt`, `updatedAt` | даты в подписи, `datePublished`/`dateModified`, lastmod   |
| `author`                   | подпись и `author` в JSON-LD; тест требует `GUIDE_AUTHOR` |
| `sections`                 | «Содержание», H2, абзацы, списки, таблицы, callout        |
| `faq`                      | «Частые вопросы» и `FAQPage`                              |
| `related`, `breadcrumbs`   | «Читайте дальше» и `BreadcrumbList`                       |

## Как добавить страницу

1. Создай `app/content/guides/<slug>.ts` и экспортируй `Guide`; автора бери
   из `GUIDE_AUTHOR`.
2. Зарегистрируй модуль: work-страницу — в `works.ts` (`WORK_GUIDES`),
   остальные — в `index.ts` (`GUIDES`).
3. Создай тонкий маршрут `app/routes/<path>.tsx`: `loader` отдаёт
   `{ url: canonicalUrl(request, guide.path) }`, `meta` — `contentMeta` плюс
   `{ "script:ld+json": contentJsonLd(...) }`, компонент — `<GuidePage
   guide={guide}>{children}</GuidePage>`. Тип — из `./+types/<route-id>`.
   Если файлы сгруппированы под pathless-layout `_marketing`, имя —
   `_marketing.<name>.tsx`; префикс `_` не меняет URL.
4. Sitemap и JSON-LD править не нужно — они читают `GUIDES` и поля гайда.
5. Итерация: `npm run test -- tests/unit/content-seo.test.ts`; перед коммитом
   один раз `npm run verify:fast`.

## Дополнительные ссылки

`GuidePage` принимает `intro` (между лидом и содержанием, например карточки
на `/shablony`) и `children` (после секций, до FAQ). На `/smeta-na-remont`
так живут индекс работ и блок цен, на work-страницах — `WorkGuideLinks`.

`/ceny` нельзя положить в `related`: тест допускает только пути из `GUIDES`
плюс `/`, `/demo`, `/signup`, а `/ceny` — отдельный data-driven маршрут, не
`Guide`. Ссылку добавляй через `children`, как `WorkGuideLinks`
(`app/components/content/WorkGuideLinks.tsx`): один компонент, чтобы текст и
адрес не расходились по страницам. То же ограничение — для `breadcrumbs`.

## Проверки новой страницы

- title ≤ 60 (> 10), description ≤ 150 (> 40) символов; H1 в одну строку;
  `author === GUIDE_AUTHOR`; даты `YYYY-MM-DD`, `updatedAt >= publishedAt`;
- не меньше 3 секций, каждая непустая и с абзацем, списком, таблицей или
  callout; в таблице ширина строки равна числу заголовков;
- FAQ 3–5, ответ длиннее 20 символов; `related` 2–4;
- `related` и `breadcrumbs` — только из белого списка; первая крошка `/`,
  последняя — `path`; slug и path уникальны; страница один раз в sitemap.

Ловушка: строка ~241 теста требует ровно `GUIDES.length` вхождений
`<lastmod>2026-12-05</lastmod>`. Страница с другой датой уронит тест — тесты не
правим, это вопрос к базовой ветке.

## Грабли

- Реестр общий: два параллельных исполнителя правят один `index.ts` или
  `works.ts` и конфликтуют. Разводи работу по worktree или коммить по очереди.
- §4.1 плана (`.scratch/seo-ru/plan.md`) описывает `app/content/**/*.md` с
  frontmatter и рендер Markdown — этот конвейер так и не построили. Реальный
  конвейер — TS-модули и `GuidePage`; `.md`-контент не создавай.
- `WORK_GUIDES` развёрнут в `GUIDES`: гайд только в `index.ts` попадёт в
  sitemap, но не в хаб; только в `works.ts` — наоборот.

## Ссылки

- Форма данных: `app/content/guides/types.ts`.
- Контракт и границы: `tests/unit/content-seo.test.ts`.
- [Карта кодовой базы](repo-map.md)
