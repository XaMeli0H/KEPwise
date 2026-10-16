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
| `ios/App/App/Info.plist` | Разрешения камеры, геолокации, фото; только iPhone, портрет; без экспортного шифрования |
| `ios/App/App/*.lproj/InfoPlist.strings` | Тексты запросов разрешений на de/ru/ro/en/tr/pl |
| `scripts/icons.mjs` | Иконка и заставка из `kepwise-logo/NEW2/deliver` (`npm run icons`) |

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

Проверка: открыть сборку (build 2) на iPhone, войти, дать разрешение на уведомления,
свернуть приложение и отправить сообщение в чат другим аккаунтом — на экране блокировки
должно прийти уведомление, на иконке — число; тап открывает нужный чат.

## Геоданные

Плагин `@capacitor/geolocation` (в JS — `window.Capacitor.Plugins.Geolocation`:
`checkPermissions`, `requestPermissions`, `getCurrentPosition`, `watchPosition`,
`clearWatch`). Запрос разрешения показывает системный диалог с текстом
`NSLocationWhenInUseUsageDescription` (оболочка 1.0 (3)): показать тебя на карте
KEPgeo и записать место аварии. Для старых сборок (до 1.0 (3)) плагина нет —
сайт обязан откатываться на `navigator.geolocation`.

## Дальше (не сделано)

- Проверить в приложении скачивание PDF/Excel-выгрузок.
- Android — та же оболочка, `npx cap add android`.
