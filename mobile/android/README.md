# Android-обёртка «Смета» (TWA)

Статус на 2026-12-03: конфиг и серверная проверка лежат в репозитории;
сборка APK/AAB, подпись и публикация требуют Android SDK, JDK и аккаунтов
магазинов. В репозитории нет ни сертификата, ни ключей, ни доступов к
RuStore/Google Play, поэтому «приложение уже в сторе» здесь не утверждается.

## Что это

Trusted Web Activity (TWA): нативное Android-приложение-оболочка открывает
существующий сайт в Chrome Custom Tab без адресной строки. Отдельного
нативного кода, второй базы и второй бизнес-логики нет:

- вход, список смет, редактор, PDF и публичные ссылки — те же веб-маршруты;
- cookies и сессия общие с Chrome, поэтому вход не дублируется;
- service worker и IndexedDB PWA продолжают работать: офлайн-черновик
  редактора ведёт себя так же, как в браузере;
- deep links на `/estimates/*` открывают приложение, публичные `/s/*` и
  юридические страницы остаются в браузере.

Оболочка требует браузер с Custom Tabs (обычно Chrome). WebView-фолбэк
намеренно не включается: второй движок означал бы вторую реализацию входа,
куки и офлайна. Минимальная версия Android — 7.0 (API 23), target SDK 36.

## Состав

- `mobile/android/` — Gradle-проект приложения. `LauncherActivity` берётся
  из `com.google.androidbrowserhelper:androidbrowserhelper`; своего Java/Kotlin
  кода нет.
- `app/lib/mobile/assetlinks.server.ts` — чистый сборщик Digital Asset Links.
- `app/routes/[.]well-known.assetlinks[.]json.ts` — отдаёт
  `/.well-known/assetlinks.json` из переменных окружения.
- `scripts/sync-mobile-icons.mjs` — копирует иконки PWA в Android-ресурсы.
- `tests/unit/mobile-app.test.ts` — конфиг, deep links, иконки и assetlinks.

## Настройки

Перед релизом замените плейсхолдер `smeta.example.ru` на реальный HTTPS-хост.
Он задаётся в одном месте для сборки — `mobile/android/gradle.properties`:

```properties
smetaAppHost=smeta.example.ru
smetaVersionCode=1
smetaVersionName=1.0.0
```

Хост должен:

- отдавать сайт по HTTPS без редиректа на другой домен;
- отдавать `/.well-known/assetlinks.json` с package id и отпечатком
  сертификата;
- совпадать с `BETTER_AUTH_URL` продакшена, иначе вход и письма будут
  ссылаться на другой origin.

Package id — `ru.smeta.app`. Он записан в трёх местах, которые обязаны
совпадать:

1. `mobile/android/app/build.gradle.kts` — `namespace` и `applicationId`;
2. `ANDROID_APP_PACKAGE` на сервере (по умолчанию `ru.smeta.app`);
3. `tests/unit/mobile-app.test.ts` проверяет, что значения не разъехались.

Если package id меняется, это ломает ассоциацию со старыми установками:
новый package — новое приложение в сторе.

Имя приложения — `mobile/android/app/src/main/res/values/strings.xml`
(«Смета»). Тема — `res/values/styles.xml` (AppCompat, нужен
`LauncherActivity`), цвета — `res/values/colors.xml`; они совпадают с
`public/manifest.json`.

Иконки и splash не рисуются заново: это те же PNG из `public/icons/`.
После изменения иконки PWA выполните:

```bash
bun run mobile:icons
```

Скрипт копирует `public/icons/icon-512.png` в
`res/drawable-nodpi/ic_launcher.png` и `splash.png`. Тест сравнивает файлы
побайтно, поэтому забытая копия не пройдёт проверку.

## Digital Asset Links

Android проверяет, что сайт разрешает именно этому package и сертификату
открывать свои ссылки. Ответ собирается на сервере и **никогда** не содержит
выдуманный отпечаток:

```bash
ANDROID_APP_PACKAGE=ru.smeta.app
ANDROID_APP_CERT_SHA256=AA:BB:CC:...:FF
```

Несколько сертификатов перечисляются через запятую или пробел: например,
upload-ключ и ключ Play App Signing. Пока переменная пуста, сервер отдаёт
`[]` с `Cache-Control: no-store`; приложение просто ещё не ассоциировано.
Некорректный отпечаток игнорируется и пишется в лог, а не превращается в
валидную на вид ассоциацию.

Получить SHA-256:

```bash
keytool -list -v -keystore mobile/android/keys/release.keystore -alias smeta
```

В выводе нужна строка `SHA256:`. В `ANDROID_APP_CERT_SHA256` попадают
только сами байты через двоеточие, без подписи `SHA256:`.

Проверка ответа:

```bash
curl -s https://smeta.ru/.well-known/assetlinks.json
```

Ожидаемый JSON:

```json
[
  {
    "relation": ["delegate_permission/common.handle_all_urls"],
    "target": {
      "namespace": "android_app",
      "package_name": "ru.smeta.app",
      "sha256_cert_fingerprints": ["AA:BB:...:FF"]
    }
  }
]
```

Ответ кэшируется на час, когда список непустой. После смены сертификата
проверка на устройстве может занять больше времени; старый отпечаток нельзя
удалять, пока им подписаны установленные версии.

## Сборка

Нужны JDK 17 и Android SDK с platform 36. В репозитории нет Android SDK,
JDK и эмулятора, поэтому CI проверяет только конфиг; APK собирается вручную
или в Android-сборке.

```bash
cd mobile/android
./gradlew assembleDebug
```

Debug-сборка не подписана релизным ключом и не проходила проверку App Links;
она годится только для ручного запуска.

Релиз читает ключ из переменных окружения (PowerShell):

```powershell
$env:SMETA_KEYSTORE_PATH = "C:\keys\smeta-release.keystore"
$env:SMETA_KEYSTORE_PASSWORD = "..."
$env:SMETA_KEY_ALIAS = "smeta"
$env:SMETA_KEY_PASSWORD = "..."
./gradlew assembleRelease -PsmetaAppHost=smeta.ru -PsmetaVersionCode=2 -PsmetaVersionName=1.0.1
```

Можно положить `mobile/android/keystore.properties` (он в `.gitignore`) с
ключами `storeFile`, `storePassword`, `keyAlias`, `keyPassword`. Без
полного набора ключей release-сборка останется неподписанной и не должна
уходить в стор.

Результат: `mobile/android/app/build/outputs/apk/release/app-release.apk`
(и AAB — `bundleRelease`). Альтернатива — открыть `mobile/android` в
Android Studio и собрать через Build > Generate Signed Bundle / APK.

## Подпись

Ключ создаётся один раз и хранится вне репозитория:

```bash
keytool -genkeypair -v -keystore mobile/android/keys/release.keystore \
  -alias smeta -keyalg RSA -keysize 2048 -validity 10000
```

- `mobile/android/keys/`, `*.jks` и `*.keystore` уже в `.gitignore`.
- Сделайте резервную копию ключа и паролей: потеря upload-ключа означает
  новую заявку на сброс в Google Play.
- Google Play App Signing пере-подписывает APK своим ключом. В
  `ANDROID_APP_CERT_SHA256` добавьте **оба** отпечатка: upload-ключа и
  сертификата Play App Signing из консоли.
- RuStore принимает APK, подписанный вашим ключом; если магазин
  пере-подписывает сборку, его отпечаток тоже должен быть в assetlinks.
- Смена ключа без обновления assetlinks ломает deep links у уже
  установленных приложений. Планируйте ротацию как миграцию, а не как
  обычный релиз.

## Deep links и вход

В `AndroidManifest.xml` один `intent-filter` с `autoVerify`:

```xml
<data
    android:scheme="https"
    android:host="${appHost}"
    android:pathPrefix="/estimates" />
```

Это покрывает `/estimates`, `/estimates/new` и `/estimates/<id>`. Ссылки
вида `https://smeta.ru/s/<token>` намеренно не открывают приложение: это
публичная страница заказчика, ей не нужен установленный APK.

Проверка на устройстве:

```bash
adb shell pm get-app-links ru.smeta.app
adb shell am start -a android.intent.action.VIEW \
  -d "https://smeta.ru/estimates/123"
```

Статус должен быть `verified`. Если ссылка открывается в браузере:

1. проверьте, что `assetlinks.json` доступен без авторизации и редиректа;
2. сравните package id и SHA-256 с установленным APK;
3. убедитесь, что домен в манифесте совпадает с доменом ссылки;
4. после изменения assetlinks очистите данные Chrome/приложения или
   подождите кэш.

Вход не дублируется: TWA использует cookies Chrome. Если пользователь не
вошёл, `/estimates/...` приведёт на обычный экран входа, после которого
редактор откроется по deep link.

## Обновления

Веб обновляется независимо от APK: TWA каждый раз загружает текущий сайт.
Новая версия оболочки нужна только при изменении нативных настроек,
иконок, package id, target SDK или зависимостей:

1. поднимите `smetaVersionCode` (обязательно) и `smetaVersionName`;
2. соберите и подпишите AAB/APK;
3. загрузите в магазин и раскатайте поэтапно;
4. старые версии продолжают открывать актуальный сайт — принудительного
   обновления нет.

Если ломается сам контракт (host/package/подпись), старые установки теряют
App Links. Держите старый assetlinks, пока доля старых версий не упадёт.

## Push: чего нет

Нативного push в этой оболочке нет и он не имитируется:

- `androidbrowserhelper` не настроен на Notification Delegation;
- нет `google-services.json`, FCM-проекта и серверного отправителя;
- `WEB_PUSH_PUBLIC_KEY` и `WEB_PUSH_PRIVATE_KEY` в `.env.example` — заглушка,
  транспорт web push ещё не реализован;
- канал `push` в outbox уведомлений существует, но без настроенного
  транспорта помечается `skipped` с причиной `unconfigured`.

В приложении остаются обычные веб-уведомления внутри интерфейса и
существующие email/Telegram-каналы. Если понадобится системный push, это
отдельный тикет: FCM + notification delegation для TWA либо переход на
нативную обёртку с серверным отправителем. Показывать «push работает» нельзя.

## Публикация: ручные шаги

Ни Google Play, ни RuStore нельзя опубликовать из репозитория. Нужны
аккаунты, юридические данные и модерация:

- **Google Play**: аккаунт разработчика, App Signing, privacy policy URL,
  Data safety, content rating, target API не ниже текущего требования,
  скриншоты и описание; для новых личных аккаунтов — закрытое тестирование
  с заданным числом тестировщиков и сроком (проверьте актуальные правила).
- **RuStore**: аккаунт разработчика, модерация, описание и скриншоты,
  политика конфиденциальности, актуальные требования к target API. Платежи
  и RuStore SDK для TWA не используются: подписка оплачивается на сайте.
- **Оба магазина**: проверьте, что публичная оферта, политика
  конфиденциальности и согласия доступны по HTTPS; что приложение не
  запрашивает лишних разрешений (сейчас только `INTERNET`); что домен и
  assetlinks живые.

## Проверки

```bash
bun run verify:fast
```

Тест `tests/unit/mobile-app.test.ts` проверяет:

- package id и хост в Gradle и манифесте;
- `autoVerify`, HTTPS и `pathPrefix="/estimates"`;
- `usesCleartextTraffic="false"` и единственное разрешение `INTERNET`;
- побайтное совпадение иконок и splash с `public/icons`;
- сборку assetlinks, нормализацию отпечатков, пустой ответ без сертификата и
  ответ маршрута.

E2E и сборка APK в CI не запускаются: на машине агента нет Android SDK.
