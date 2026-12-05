# 04: Интеграция — registry, хаб, ссылка на цены

**What to build:** 10 страниц становятся публичными: sitemap, JSON-LD,
хаб `/smeta-na-remont` со ссылками на все работы, блок `/ceny` на каждой.

**Blocked by:** 01, 02, 03.

**Status:** ready-for-agent

- [ ] `app/content/guides/works.ts` собирает 10 модулей в `WORK_GUIDES`.
- [ ] `app/content/guides/index.ts` добавляет `...WORK_GUIDES` в `GUIDES`.
- [ ] Маршрут `/smeta-na-remont` рендерит карточки всех работ из
      `WORK_GUIDES` (не дублировать список вручную).
- [ ] Общий блок `WorkGuideLinks` со ссылкой на `/ceny`; подключить его
      как `children` во все 10 маршрутов.
- [ ] `npm run typecheck`; `npm run test -- tests/unit/content-seo.test.ts`;
      `npm run test:e2e -- tests/e2e/content-pages.spec.ts`.
- [ ] Проверить, что в sitemap 20 URL и все lastmod = 2026-12-05.
