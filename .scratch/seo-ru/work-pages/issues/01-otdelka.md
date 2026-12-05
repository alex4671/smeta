# 01: Работы по отделке — плитка, штукатурка, ванная

**What to build:** три страницы «Смета на …» на конвейере `GuidePage`:
`/smeta-na-plitku`, `/smeta-na-shtukaturku`, `/smeta-na-vannuyu`.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] Модули `app/content/guides/smeta-na-plitku.ts`, `smeta-na-shtukaturku.ts`,
      `smeta-na-vannuyu.ts` по контракту спеки.
- [ ] Маршруты `app/routes/smeta-na-plitku.tsx` и т.д. по образцу
      `app/routes/smeta-na-remont.tsx` (loader/meta/default).
- [ ] Плитка: подготовка, гидроизоляция, укладка стен/пола, подрезка,
      затирка, запас 10–15%, сложная раскладка.
- [ ] Штукатурка: подготовка, маяки, толщина, механическая/ручная, углы и
      откосы, площадь минус проёмы, материалы.
- [ ] Ванная: демонтаж, гидроизоляция, сантехника, электрика, вентиляция,
      плитка, потолок, приборы; пакет «под ключ» vs по позициям.
- [ ] У каждой: пример таблицы с итогом и callout «Пример, подставьте свои
      цены», 5–7 ошибок, чек-лист, 5 FAQ, 4 related, крошки.
- [ ] Проверки: `npm run typecheck`, `npx oxlint <новые файлы>`,
      `npx oxfmt --check <новые файлы>`. Не коммитить, не трогать registry.
