# KEPwise — нативная оболочка (iOS)

Оболочка на Capacitor 8 открывает **https://kepwise.de/fleet** в нативном окне. Всё
содержимое — тот же сайт: обновления едут обычным деплоем Vercel, без новой сборки
приложения. Пересобирать и заливать приложение нужно, только когда меняется сама
оболочка (иконка, разрешения, нативные функции).

Сайт эту папку не собирает и не проверяет (исключена в `tsconfig.json` и
`eslint.config.mjs`), у неё свой `package.json`.

## Что внутри

| Файл | Зачем |
|---|---|
| `capacitor.config.json` | Bundle ID `de.kepwise.app`, адрес сайта, разрешённые домены, `KEPwiseApp` в User-Agent |
| `www/offline.html` | Экран «Нет соединения» с кнопкой «Повторить» (6 языков), если сайт не открылся |
| `ios/App/App/Info.plist` | Разрешения камеры, геолокации, фото, Face ID; iPhone — портрет, iPad — все ориентации; без экспортного шифрования |
| `ios/App/App/PrivacyInfo.xcprivacy` | Манифест приватности для App Store: какие API плагинов трогают UserDefaults и даты файлов, что уходит на сервер; трекинга нет |
| `ios/App/App/App.entitlements` | `aps-environment` для push (в репозитории `development`, при архиве Xcode ставит `production`) |
| `ios/App/App/*.lproj/InfoPlist.strings` | Тексты запросов разрешений на de/ru/ro/en/tr/pl |
| `ios/App/App/BiometricLogin.swift` | Свой плагин `BiometricLogin`: почта и пароль для входа по Face ID в Keychain (только текущий набор лиц, только это устройство, без запасного кода) и нативная крышка-замок (`LockCover`: холодный старт, фон ≥ 5 минут, «Повторить» / «Выйти»; «Выйти» закрывает открытое поверх и ДЕРЖИТ крышку — выход отправляет и открывает `/login?signout=1`, а крышку снимает только гостевая страница входа, так что без сети крышка остаётся («нет связи — нажми «Выйти» ещё раз»; решение владельца №166); крышка живёт в своём окне выше всего, поэтому открытый документ или меню «Поделиться» оказываются под ней); тексты крышки — `*.lproj/Localizable.strings` |
| `ios/App/App/FilePreview.swift` | Свой плагин `FilePreview`: `open({ uri, title })` показывает файл из кэша приложения (только Caches) системным просмотром QuickLook (только из `Caches/downloads/`; PDF, фото в т. ч. HEIC, Word/Excel/PowerPoint, Pages/Numbers/Keynote, rtf/txt/csv — остальное, HTML/SVG/архивы, идёт в «Поделиться»; «Готово» или ✕ и «Поделиться», без Markup, ссылки в документах не открываются); отвечает только после показа; метод `cancel` (✕ на сайте, пока QuickLook поднимается): ожидающий `open` отвечает `cancelled` без запасного пути; поздний показ (после «Выйти», на странице входа) закрывается сам; сторожа и пути уборки не дают сеансу залипнуть; каждая попытка — своя папка `downloads/<id>/<имя>`; после закрытия файл удаляется; папка `downloads/` чистится при запуске приложения (нативно) и раз за сеанс (сайт); крышку замка снимает только заведомо гостевая страница входа (нет куки входа этого проекта и сессия прочитана без сбоя) |
| `scripts/icons.mjs` | Иконка и заставка из `kepwise-logo/NEW2/deliver` (`npm run icons`) |
| `appstore/metadata/<lang>/` | Черновики текстов стора на 6 языках: название, подзаголовок, описание, ключевые слова, ссылки, «Что нового» |
| `appstore/review-notes.md`, `appstore/age-rating.md` | Что сказать ревьюеру Apple (демо-аккаунт, риск 4.2), ответы анкеты рейтинга |
| `RELEASE.md` | Чек-лист выпуска в App Store: что сделано, что делает владелец, сомнительные места |

Ссылки на чужие домены открываются в Safari, а не внутри приложения.

## Запуск на Mac

Нужны Xcode (последний) и Node 22+.

```sh
cd mobile
npm ci
npx cap sync ios      # копирует www/ и конфиг в проект Xcode
npx cap open ios      # открывает ios/App/App.xcodeproj
```

В Xcode: цель **App** → **Signing & Capabilities** → **Team** — выбрать свою команду
разработчика. Подключить iPhone кабелем, выбрать его сверху и нажать ▶︎. На телефоне
один раз включить «Режим разработчика» (Настройки → Конфиденциальность и безопасность).

> Пока платный аккаунт не активирован, Xcode предложит «Personal Team». Для неё
> временно поменяйте Bundle Identifier на `de.kepwise.app.dev` — так основной
> `de.kepwise.app` останется свободным для платной команды. Приложение с Personal
> Team живёт на телефоне 7 дней.

## В TestFlight

1. App Store Connect → «Мои приложения» → **+** → новое приложение, Bundle ID `de.kepwise.app`.
2. В Xcode: устройство **Any iOS Device (arm64)** → Product → **Archive**.
3. Окно Organizer → **Distribute App** → **App Store Connect** → Upload.
4. Через 10–30 минут сборка появится в App Store Connect → TestFlight.
   Внутренние тестеры (до 100, без ревью) — сразу; внешние по публичной ссылке —
   после Beta App Review.

Перед каждой новой загрузкой увеличить **Build** (`CURRENT_PROJECT_VERSION`) в
настройках цели; **Version** (`MARKETING_VERSION`) — когда меняется оболочка заметно.
Сейчас в проекте **1.0 (4)**: сборки 1–3 ушли в TestFlight 14–15.10.

## В App Store

Порядок целиком — `RELEASE.md`: что уже в репозитории (манифест приватности,
Info.plist, версия, метаданные), что делает владелец в App Store Connect
(приложение, скриншоты, демо-аккаунт для ревью, анкеты приватности и рейтинга),
что проверить после одобрения. Тексты стора — `appstore/metadata/<lang>/`,
заметки для ревьюера и ответы анкеты — `appstore/`.

Главный риск ревью — 4.2 «просто сайт»: оболочка открывает kepwise.de в
WKWebView. Что в ней нативного и как отвечать — `appstore/review-notes.md`.

Сборку без подписи можно проверить из терминала (нужен Xcode):

```sh
cd mobile && npm ci && npx cap sync ios
xcodebuild -project ios/App/App.xcodeproj -scheme App -sdk iphonesimulator \
  -configuration Debug -destination 'generic/platform=iOS Simulator' \
  CODE_SIGNING_ALLOWED=NO build
```

## Уведомления (APNs)

Плагины: `@capacitor/push-notifications` (регистрация, токен) и
`@capawesome/capacitor-badge` (число на иконке; в JS это `Badge` — `set({count})`,
`clear()`, `checkPermissions()`, `requestPermissions()`). Права на push прописаны в
`ios/App/App/App.entitlements` (`aps-environment` = `development`; при архиве для
App Store Xcode сам ставит `production`). Свайп «назад» делает `MainViewController`; отступы от «чёлки» делает сам сайт.

Сервер шлёт в APNs, когда заданы все три переменные Vercel (иначе APNs выключен,
в лог пишется одно предупреждение). Тема `apns-topic` = `de.kepwise.app` зашита в
коде (`APNS_TOPIC` в `src/lib/push/apns-server.ts`):

| Переменная | Значение |
|---|---|
| `APNS_KEY_ID` | `SQ59844S66` |
| `APNS_TEAM_ID` | `JL5G3GQ6ZB` |
| `APNS_PRIVATE_KEY` | содержимое ключа `.p8` целиком (файл в репозиторий не кладём, `*.p8` в `.gitignore`) |

Сборка из Xcode на телефон получает токен для **sandbox**-хоста
(`api.sandbox.push.apple.com`); TestFlight и App Store — для боевого
(`api.push.apple.com`). Сервер шлёт сначала на боевой хост и при ответе
`BadDeviceToken` один раз повторяет на sandbox (успех — строка запоминает `sandbox`).

Проверка: открыть сборку (build 3) на iPhone, войти, дать разрешение на уведомления,
свернуть приложение и отправить сообщение в чат другим аккаунтом — на экране блокировки
должно прийти уведомление, на иконке — число; тап открывает нужный чат.

## Геоданные

Плагин `@capacitor/geolocation` (в JS — `window.Capacitor.Plugins.Geolocation`:
`checkPermissions`, `requestPermissions`, `getCurrentPosition`, `watchPosition`,
`clearWatch`). Запрос разрешения показывает системный диалог с текстом
`NSLocationWhenInUseUsageDescription` (оболочка 1.0 (3)): показать тебя на карте
KEPgeo и записать место аварии. Для старых сборок (до 1.0 (3)) плагина нет —
сайт обязан откатываться на `navigator.geolocation`.

## Скачивание файлов

Выгрузки (Excel, PDF) в приложении идут через системное меню «Поделиться»: сайт
забирает файл сам (`src/lib/download/client.ts` → `deliverFile` → при
`isNativeApp()` плагины `Filesystem` + `Share`), потому что `a[download]` в
WKWebView не работает. Проверено владельцем 15.10 и по коду 18.10.

«Открыть» файл (документы людей и машин, сканы, фото, PDF-отчёты) — не выгрузка:
в приложении 1.0.2+ это системный просмотр QuickLook (плагин `FilePreview`), в
старой версии — просмотр на сайте с «Поделиться». Ссылки на хранилище больше не
уходят в Safari: их перехватывает сайт (`src/components/native/native-links.tsx`).
При запуске приложение чистит папку `downloads/` в Caches — остатки прерванных
отправок не копятся. Подробности — `RELEASE.md`, раздел 5.

## Дальше (не сделано)

- Android — та же оболочка, `npx cap add android`.
