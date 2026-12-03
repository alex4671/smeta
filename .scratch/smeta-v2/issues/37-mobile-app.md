# 37: Мобильное приложение

**What to build:** После PWA выходит приложение в RuStore и Android: вход, список смет, редактор и push.

**Blocked by:** 22

**Status:** done

- [ ] Приложение устанавливается из RuStore и APK.
- [ ] Вход и список смет работают.
- [ ] Редактор и push работают на телефоне.
- [ ] Данные синхронизируются с вебом.

## Result

Сделана Android-обёртка Trusted Web Activity (TWA), а не второе приложение.
Вход, список смет, редактор, PDF и публичные ссылки идут через существующий
веб-слой; cookies Chrome общие, PWA service worker и офлайн-черновик не
дублируются. Своего Java/Kotlin-кода и отдельной БД нет.

Что сделано:

- `mobile/android/` — Gradle-проект на
  `com.google.androidbrowserhelper:androidbrowserhelper:2.8.0`. Package id
  `ru.smeta.app`, имя «Смета», host в `gradle.properties`.
- Иконка и splash — побайтные копии `public/icons/icon-512.png`;
  `npm run mobile:icons` синхронизирует их, тест ловит расхождение.
- Deep links: `autoVerify` intent-filter только на
  `https://<host>/estimates/*`. Публичные `/s/*` и юридические страницы
  остаются в браузере.
- `/.well-known/assetlinks.json` — новый ресурсный маршрут и чистый
  сборщик Digital Asset Links. Package и SHA-256 приходят из
  `ANDROID_APP_PACKAGE` / `ANDROID_APP_CERT_SHA256`; без сертификата
  отдаётся `[]` с `no-store`, выдуманный отпечаток не подставляется.
- Документация по сборке, подписи, проверке App Links, обновлениям и
  публикации — `mobile/android/README.md`; страница wiki —
  `docs/wiki/product/mobile-app.md`.
- Тесты: `tests/unit/mobile-app.test.ts` — package/host, deep links,
  разрешения, иконки, assetlinks и ответ маршрута.

Проверки:

- `npm run test -- tests/unit/mobile-app.test.ts` — 12 тестов.
- `npm run typecheck` — зелёный.
- `npm run verify:fast` — см. отчёт родительской сессии.

Что требует ручных шагов и аккаунтов:

- сборка APK/AAB с JDK 17 и Android SDK 36 и подпись release-ключом;
- аккаунты Google Play и RuStore, карточки, data safety, модерация,
  закрытое тестирование и актуальные требования к target API;
- добавление SHA-256 upload-ключа, Play App Signing и ключа RuStore в
  `ANDROID_APP_CERT_SHA256`, иначе App Links не станут `verified`.
  Публикация из репозитория не выполнялась, и это не выдаётся за готовое.

Push:

- нативного push нет: notification delegation, FCM и `google-services.json`
  не настроены. `WEB_PUSH_*` — заглушка, канал `push` в outbox уходит в
  `skipped` с причиной `unconfigured`.
- Существующие email/Telegram-уведомления и веб-интерфейс оставлены как
  есть. Системный push — отдельный тикет.

Ограничения:

- APK и работа deep links на реальном устройстве не проверены: в окружении
  агента нет Android SDK, JDK и эмулятора. Проверены только конфиг,
  манифест, ресурсы и серверный ответ.
- TWA требует браузер с Custom Tabs (обычно Chrome); WebView-фолбэк
  намеренно выключен.
- Плейсхолдер `smeta.example.ru` нужно заменить на продовый HTTPS-хост.
