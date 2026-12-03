# Мобильное приложение после PWA

## 2026-12-03, ветка feat/ticket-37-mobile-app

Тикет 37 сделан как Android Trusted Web Activity (TWA): нативная оболочка
открывает существующий сайт, а не повторяет его. Вход, список смет, редактор,
PDF, публичные ссылки и офлайн-черновик остаются веб-слоем; отдельной базы и
второй бизнес-логики нет.

Что лежит в репозитории:

- `mobile/android/` — Gradle-проект на
  `com.google.androidbrowserhelper:androidbrowserhelper`. Своего Java/Kotlin
  кода нет.
- Package id `ru.smeta.app`, имя «Смета», host в
  `mobile/android/gradle.properties` (плейсхолдер `smeta.example.ru`
  заменяется перед релизом).
- Иконка и splash — побайтные копии `public/icons/icon-512.png`;
  `npm run mobile:icons` синхронизирует их.
- Deep links: `autoVerify` intent-filter только на
  `https://<host>/estimates/*`. Публичные `/s/*` и юридические страницы
  остаются в браузере.
- `/.well-known/assetlinks.json` собирается из
  `ANDROID_APP_PACKAGE` и `ANDROID_APP_CERT_SHA256`. Без сертификата
  отдаётся пустой список без кэша; выдуманный отпечаток не подставляется.
- `tests/unit/mobile-app.test.ts` проверяет package/host, deep links,
  разрешения, иконки и Digital Asset Links.

Ручные шаги, которые нельзя сделать из репозитория:

1. Заменить host, собрать APK/AAB с JDK 17 и Android SDK 36, подписать
   release-ключом.
2. Прописать SHA-256 upload-ключа и Play App Signing (и ключа RuStore, если
   он пере-подписывает) в `ANDROID_APP_CERT_SHA256`.
3. Создать аккаунты разработчика, пройти модерацию и заполнить карточки в
   Google Play и RuStore. Availability, data safety, target API и закрытое
   тестирование зависят от текущих правил магазинов.

Push:

- нативного push нет: notification delegation, FCM и `google-services.json`
  не настроены;
- `WEB_PUSH_*` — заглушка, канал `push` в outbox уходит в `skipped`
  (`unconfigured`), пока транспорт не реализован;
- существующие email/Telegram-уведомления и веб-интерфейс не менялись.
  Системный push — отдельный тикет, а не «уже работает».

Проверки: `npm run verify:fast`; APK в CI не собирается, потому что на
машине агента нет Android SDK. Подробности сборки и подписи —
`mobile/android/README.md`.

## Ссылки

- [Тикет 37](../../../.scratch/smeta-v2/issues/37-mobile-app.md)
- [PWA и мобильный ввод](mvp-status.md)
- [Android-обёртка: сборка и публикация](../../../mobile/android/README.md)
