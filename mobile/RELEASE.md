# Выпуск iOS-оболочки в App Store — чек-лист

Версия к выпуску: **1.0.2 (8)** — `MARKETING_VERSION = 1.0.2`,
`CURRENT_PROJECT_VERSION = 8`: системный просмотр документов (плагин `FilePreview`,
QuickLook), замок Face ID в своём окне поверх всего и правки Mac. Прежние: 1.0.1 (6) —
приложение для **iPhone и iPad** (раздел «iPad» ниже), в App Store с 12.11.2026;
1.0 (5) — с 23.10.2026 (сборки 1–3 уходили в TestFlight
14–15.10, 4 — 19.10; 5 — Face ID: вход и замок, спек
`docs/superpowers/specs/2026-10-20-face-id-app-lock-design.md`).
Пометка **владелец** — шаг требует аккаунта Apple, денег или решения, агент
его сделать не может.

## iPad (с 1.0.1, 11.11.2026)

Что сделано в репозитории:

| Готово | Где |
|---|---|
| Семейство устройств iPhone + iPad (`TARGETED_DEVICE_FAMILY = "1,2"`) | `project.pbxproj` |
| iPad — все четыре ориентации (`UISupportedInterfaceOrientations~ipad`), iPhone остаётся книжным | `Info.plist` |
| `UIRequiresFullScreen` убран | `Info.plist` |
| Раскладка ПК на планшете — только в окне от 700 px, уже — раскладка телефона | `src/lib/layout/desktop.ts` (`PAD_MIN_WIDTH`, `PAD_SCRIPT`) |
| Меню и страница отступают от строки состояния и полоски «Домой» | `src/app/globals.css` (блок «Приложение на iPad») |
| Кадры стора iPad 13″, альбомные 2752×2064 | `SCREENSHOTS_SETS=ipad npx tsx scripts/screenshots.ts` → `.screenshots/appstore-ipad/<язык>/` |

Почему убран `UIRequiresFullScreen`: ключ устарел (Apple TN3192). В сборке с SDK iOS 27 система
всё равно меняет размер окна — и на iPad, и на iPhone, — а в одном из следующих выпусков
ключ перестанут читать совсем. Сайту это не страшно: он сам перестраивается под ширину окна.
Запретить окно уже 700 px нельзя, поэтому в узком окне iPad показывает раскладку телефона.

**Дорога в одну сторону.** После выпуска с iPad следующее обновление без iPad App Store
Connect не примет (ITMS-90101, «обновление должно поддерживать все прежние устройства» —
по сообщениям разработчиков; официальной страницы Apple нет). Каждый следующий выпуск
проверяем и на iPad; ревьюер Apple тоже открывает его на iPad.

**Заставка (с 1.0.1).** `launchShowDuration` — 4000 мс: это потолок, а не срок. Страница сама
убирает заставку, когда первый экран дорисован (`src/lib/native/splash.ts`); без сети это делает
`www/offline.html`. Пока на проде старая версия сайта (без этого вызова), заставка висит все
4 секунды — поэтому **сайт выпускаем раньше сборки**.

Что проверено автотестами в симуляторе 11.11 (`mobile/uitests/`, iPhone 18 Pro и iPad Pro 13″):
запуск и возврат из фона; раскладка iPad в обеих ориентациях и поворот на каждом экране; шторки,
клавиатура (нижнее меню на время набора убирается), календарь, чат, мастер передачи со схемой и
подписью (на iPad — с поворотом посреди подписи); «Поделиться» для PDF и Excel, включая отчёт по
кнопке «Ansehen»; возврат к месту списка после «‹».

Проверка на живом iPad из TestFlight — **владелец** (симулятор этого не показывает):

- [ ] **свайп «назад» от левого края** — на iPhone и на iPad: автотест этот системный жест не
  воспроизводит (не срабатывает и в Safari симулятора), в коде он включён
  (`MainViewController.swift`);
- [ ] вход, Face ID или Touch ID (на iPad с кнопкой — Touch ID), замок после 5 минут в фоне;
- [ ] поворот посреди работы: карточка машины, мастер передачи со схемой, подпись пальцем;
- [ ] окно приложения, сжатое до узкого (iPadOS 26+): раскладка телефона, ничего не обрезано;
  кнопки окна (слева сверху) не закрывают логотип и меню;
- [ ] камера: фото повреждения и документа; «Поделиться» у PDF-акта и выгрузки Excel;
- [ ] карта KEPgeo и «моё местоположение»; push с другого аккаунта;
- [ ] клавиатура в альбомной ориентации не закрывает поле ввода в чате и в формах.

## Mac из той же сборки («Designed for iPad»)

Приложение для iPad может работать на Mac с процессором Apple (M1 и новее) без отдельной
сборки: App Store показывает его владельцам таких Mac, окно — то же приложение iPad с
раскладкой ПК. Решение владельца 11.11: на Mac выходим так, вместе с iPad, одной проверкой
Apple. Отдельное приложение для macOS (как для Windows) отложено — заготовка лежит в ветке
`feat/desktop-macos`; вернёмся к нему, когда посмотрим, как работает этот путь.

- [ ] **Посмотреть на своём Mac до включения — владелец.** В Xcode: цель App, устройство
  **My Mac (Designed for iPad)** → ▶︎. Xcode предложит зарегистрировать этот Mac в профиле
  разработчика — согласиться. Командой это не сделать: 11.11 сборка остановилась на
  «Provisioning profile … doesn't include the currently selected device "MacBook Pro"», а
  регистрация устройства меняет аккаунт Apple, это решение владельца.
- [ ] Что посмотреть: окно и его сжатие мышью (узкое — раскладка телефона, широкое — ПК); вход и
  Touch ID; скачивание файла (на Mac «Поделиться» — меню macOS: «Сохранить в Файлы», AirDrop,
  почта); выбор фото и файла; карта KEPgeo; чат и уведомления. В списке устройств для
  уведомлений Mac будет подписан «KEPwise App · iPad» — отдельной подписи для Mac нет.
- [ ] **Включить — владелец:** App Store Connect → приложение → «Цены и доступность» →
  «Приложения для iPhone и iPad на компьютерах Mac с чипом Apple» → сделать доступным
  (19.10 Mac и Vision Pro были сняты). Отдельной сборки и отдельной проверки не нужно.
- Ограничения: только Mac с чипом Apple; это приложение iPad в окне — без строки меню macOS,
  выгрузки уходят через «Поделиться», документы открываются в просмотре, а не в «Загрузки».

## 0. Что уже сделано в репозитории

| Готово | Где |
|---|---|
| Манифест приватности, добавлен в цель App (Resources) | `ios/App/App/PrivacyInfo.xcprivacy`, `project.pbxproj` |
| Info.plist: камера, фото, геолокация «при использовании», `ITSAppUsesNonExemptEncryption=false`; iPhone — портрет, iPad — все ориентации (см. «iPad») | `ios/App/App/Info.plist` |
| Тексты разрешений на 6 языках (все три ключа в каждой локали) | `ios/App/App/*.lproj/InfoPlist.strings` |
| Версия 1.0.2, build 8 в обеих конфигурациях | `project.pbxproj` |
| Face ID: плагин `BiometricLogin` (Keychain `.biometryCurrentSet`, без запасного кода) и нативная крышка-замок; `NSFaceIDUsageDescription` в Info.plist и в 6 `InfoPlist.strings`, тексты крышки — 6 `Localizable.strings` | `ios/App/App/BiometricLogin.swift`, `project.pbxproj` |
| Иконка 1024×1024 без альфы, заставка; `npm run icons` воспроизводит их байт в байт | `Assets.xcassets` |
| Черновики метаданных стора на 6 языках | `appstore/metadata/<de|en|ru|ro|tr|pl>/` |
| Заметки для ревью, ответы анкеты рейтинга | `appstore/review-notes.md`, `appstore/age-rating.md` |
| Системный просмотр документов: плагин `FilePreview` (QuickLook, только Caches, своя папка кэша на каждую попытку `downloads/<id>/<имя>`, файл удаляется после закрытия; отмена `cancel` — ✕ на сайте во время показа; уборка `Caches/downloads/` при запуске приложения и раз за сеанс на сайте) | `ios/App/App/FilePreview.swift`, `project.pbxproj` |
| Сборка 1.0.2 (8) под симулятор: 29.11 первая сборка владельца (BUILD SUCCEEDED), затем пересборки в песочнице агента — BUILD SUCCEEDED, 0 предупреждений; запуск в симуляторе iPhone 17 и iPad Air (iOS 27.2): замок в своём окне, QuickLook, «Выйти» — отчёт `.superpowers/sdd/2026-11-29-document-preview/task-12-report.md`. На живом iPhone и iPad не проверено | — |

Чего **не** декларируем намеренно (лишняя декларация = вопрос на ревью):
`UIBackgroundModes` — push только `alert`, фоновых/тихих push нет (спек
native-push § 6.3); `LSApplicationQueriesSchemes` — `canOpenURL` не вызываем,
ссылки на карты (Apple/Google/Waze) — обычные `https`; `NSMicrophoneUsageDescription`
и `NSSpeechRecognitionUsageDescription` — голосовой ввод ассистента держится на
`webkitSpeechRecognition`, которого в WKWebView нет, кнопка микрофона в приложении
не показывается (`use-speech.ts` проверяет конструктор).

## 1. До архива

- [ ] **Ветка.** Слить `chore/ios-appstore` в `main` после ревью. Ветку
  `chore/ios-team` (62ee1457, 15.10) **не сливать**: она от старого основания
  (`ac01affe`), её единственное содержание — `DEVELOPMENT_TEAM = JL5G3GQ6ZB` и
  пересортировка Xcode — уже есть в `main`; слияние откатило бы push,
  entitlements, `MainViewController` и плагин геолокации. Удалить ветку —
  **владелец** (`git branch -D chore/ios-team`, на GitHub — через UI).
- [ ] **Сайт на проде** содержит всё, на что опирается оболочка 1.0.2 (8) (раньше 1.0 (4)): мост
  `src/lib/native/bridge.ts`, нативный push (`native-client.ts`), геолокация
  (`my-location.ts`), скачивание через Share (`download/client.ts`). Проверить
  `git log origin/main -- src/lib/native src/lib/push/native-client.ts` — всё
  уже в `main` на 18.10. **Для 1.0.2 (8) добавляется просмотр документов** (ветка
  `feat/doc-preview`: `FilePreview` вызывает сайт, `native-links.tsx`, `download/client.ts`; оболочка
  1.0.2 (8) уже собрана и прогнана в симуляторе 29.11): оболочка
  грузит https://kepwise.de, и пока этого кода нет на проде, сборка 1.0.2 идёт по-старому (меню
  «Поделиться» вместо просмотра), а ревью Apple увидит не то, что обещают заметки. Выпустить сайт
  (`/ship`) ДО проверки поведения и ДО отправки 1.0.2 на проверку.
  **Первой проверкой после `/ship`** — PDF и фото документа сотрудника на телефоне (iPhone Safari
  и ярлык «Домой», Android Chrome): просмотр сайта в живую на телефоне не смотрели (решение №188);
  остальные проверки 1.0.2 — `docs/OPEN.md`, строка 54.
- [ ] **Миграции в облаке** применены по `supabase/CLOUD.md` (push — 262;
  `qa:cloud` зелёный). Иначе «Включить уведомления» в приложении молча падает.
- [ ] **Переменные Vercel Production**: `APNS_KEY_ID`, `APNS_TEAM_ID`,
  `APNS_PRIVATE_KEY` (Sensitive). Ключ `.p8` — «KEPwise Push» (не ключ MapKit
  `SQ59844S66`, см. память проекта `apns-key-not-mapkit`) — **владелец**
  сверяет значение `APNS_KEY_ID` с ключом в Apple Developer → Keys.
- [ ] `cd mobile && npm ci && npx cap sync ios` — `Package.swift` без изменений
  в `git status`.
- [ ] Открыть `ios/App/App.xcodeproj` в Xcode, цель App → **Signing &
  Capabilities**: команда `JL5G3GQ6ZB`, capability **Push Notifications** на
  месте, Bundle ID `de.kepwise.app` — **владелец** (нужен вход в аккаунт).
- [ ] Проверить `Info.plist` в Xcode глазами: четыре usage-description (камера,
  геолокация, фото, Face ID), нет `UIBackgroundModes`. Build = 5 (на каждую
  следующую загрузку +1).
- [ ] **Face ID**: `NSFaceIDUsageDescription` в plist и во всех 6
  `*.lproj/InfoPlist.strings`; без него первый вызов Face ID роняет приложение.

## 2. Архив и загрузка — владелец

- [ ] Устройство **Any iOS Device (arm64)** → Product → **Archive**.
- [ ] В Organizer → **Distribute App → App Store Connect → Upload**. Опции:
  «Upload your app's symbols» — да; «Manage Version and Build Number» — нет
  (номер держим в проекте).
- [ ] **`aps-environment` = `production` в загруженной сборке.** В репозитории
  `App.entitlements` держит `development` (для сборок на телефон из Xcode), и в самом
  архиве тоже стоит `development` — архив подписан сертификатом разработчика, это
  нормально (проверено 19.10: сборка 4). Переподпись дистрибутивным профилем и
  `production` делает Xcode при **Upload**, локально это не видно. Проверка одна:
  поставить сборку из TestFlight и получить push (сообщение в чат с другого аккаунта).
  Пришёл — `production`; в логах Vercel `BadDeviceToken` на production — значит нет.
- [ ] Загрузка прошла без письма «ITMS-91053 Missing API declaration» — иначе
  в `PrivacyInfo.xcprivacy` не хватает категории (письмо называет какой).
- [ ] Сборка видна в TestFlight (10–30 минут). Поставить на iPhone из
  TestFlight: это уже **production**-токен APNs — проверить push с экрана
  блокировки, бейдж, тап → нужный чат, холодный старт.
- [ ] **Face ID в сборке из TestFlight** (спек face-id-app-lock § 8), на iPhone с
  настроенным Face ID:
  - вход по Face ID: галочка при входе → выйти → кнопка Face ID на `/login` входит;
  - замок после 5 минут в фоне: возврат раньше — без проверки, позже — Face ID;
  - крышка в переключателе приложений (размытие, данных не видно);
  - «Выйти» с крышки → `/login`, флаг замка выключен, кнопка Face ID осталась;
  - холодный старт (смахнуть приложение) — крышка до отрисовки, без мелькания страницы;
  - «Demo ansehen» ничего не сохраняет (после него нет ни кнопки Face ID, ни замка);
  - авиарежим под крышкой → крышка остаётся, после Face ID видна страница
    «Нет соединения» (снять крышку без Face ID может только `/login`).

## 3. App Store Connect — владелец

- [ ] Приложение создано: «Мои приложения → + → Новое приложение», платформа
  iOS, имя **KEPwise**, Bundle ID `de.kepwise.app`, SKU `kepwise-ios`,
  основной язык **German (Germany)**.
- [ ] **Локализации стора**: de-DE (основная), en-US, ru, ro, tr, pl — тексты
  из `appstore/metadata/<lang>/`. Лимиты: subtitle ≤ 30, keywords ≤ 100,
  promotional ≤ 170, description ≤ 4000 — все черновики в пределах
  (`node -e` проверка в конце файла). Поля `support_url`, `marketing_url`,
  `privacy_url` одинаковы для всех языков.
- [x] **Скриншоты** — загружены 19.10 на 6 языков. Что выяснилось: App Store Connect
  (осень 2026) принимает для iPhone один набор «iPhone с Dynamic Island» — **1206×2622**
  (или 1179×2556); размеры 6.9"/6.5" (1320×2868, 1242×2688) отклоняются «Недопустимые
  размеры файла». PNG из Playwright (RGBA) часть кадров роняет с ошибкой без текста —
  грузить **JPEG** (`sips -s format jpeg`), пачкой по 8 проходит. Снимаются скриптом
  (viewport 402×874 @3x, чёрная тема `ui_style = liquid_black`, сид с подсевом чата и задач,
  портреты — сгенерированные владельцем вымышленные люди). Файлы:
  `~/Desktop/KEPwise-AppStore-Screenshots/<lang>/iPhone-6.3-1206x2622/`.
- [x] **App Privacy** — заполнено и опубликовано 19.10 по `ios/App/App/PrivacyInfo.xcprivacy`
  (комментарии в файле объясняют каждый пункт). «Data Used to Track You» —
  нет. Спорные места раздела 6 решены 19.10: отвечаем **как в манифесте**
  (больничные — не Health, токен APNs — Device ID, телефоны и адреса — Other
  User Content).
- [x] **Age Rating** — 4+ (анкета пройдена 19.10 по `appstore/age-rating.md`).
- [x] **Category**: Business / Productivity; права на контент — стороннего нет.
- [x] **Availability**: **все страны и регионы (175)** (решение владельца 19.10: Украина и
  Молдова тоже нужны). Публично, не Unlisted. Mac и Apple Vision Pro сняты — iPhone-only.
- [x] **Pricing**: Free (базовая страна США, 0,00 во всех 175).
- [ ] **DSA (Закон о цифровых услугах)** — **владелец**. Apple даёт только два варианта:
  «я трейдер» (адрес, телефон, почта публикуются на странице приложения и проверяются
  кодами) или «не трейдер и не распространяю в ЕС» (Германия исключается). Прежнее
  решение «Trader: No» с ЕС несовместимо. Business → «Выполнить нормативные требования».
  Юрлицо аккаунта Apple — Babenko Ruslan, Kyiv (Украина), а Impressum — Schulzendorf:
  расхождение видно только в DSA-карточке, решить вместе с этим пунктом.
- [ ] **App Review Information**: демо-аккаунт, контакт, Notes — текст в
  `appstore/review-notes.md`. Демо-аккаунт — обычный сотрудник **отдельной
  демо-фирмы для Apple** (решение 19.10: завести платформенным кабинетом, подписка
  `full`, 3–5 машин, туры, чат), без 2FA. Контактная почта — `admin@kepwise.de`.
  В чате этой фирмы — сообщения **обычного сотрудника** (не владельца и не
  админа): иначе ревьюер не увидит «Hide this person's messages» (1.2 block);
  заводить прямой вставкой, как `seedChatModeration` в `scripts/seed-pilot.ts`.
- [ ] **Export Compliance**: «Нет» на нестандартное шифрование — соответствует
  `ITSAppUsesNonExemptEncryption=false`.
- [ ] **Content Rights**: своего контента третьих лиц нет.
- [ ] Отправить на ревью. Релиз — **вручную после одобрения** (не
  автоматически): чтобы успеть сверить прод и заметку «Что нового».

## 4. После одобрения

- [ ] Релиз в App Store вручную. Ссылка на приложение — в `README.md` оболочки
  и на сайте (**владелец** решает, где: лендинг, `/offline`, подсказка «на
  экран Домой» в `pushDeviceMode`).
- [ ] Заметка «Что нового» на сайте (скилл `whats-new`) — «приложение в App
  Store», 6 локалей; `app-guide.ts` — ассистент должен знать, что приложение
  ставится из App Store и что в нём работают уведомления.
- [ ] `/prod-check` на следующий день: ошибки APNs в логах Vercel
  (`BadDeviceToken` на production — значит сборка ушла с `development`).
- [x] Datenschutz: абзац про push дополнен 19.10 (APNs: заголовок и 40 знаков
  превью читаемы для Apple; Web Push — RFC 8291).

## 5. Скачивание PDF/Excel в оболочке — проверено по коду

Пункт «Дальше: проверить скачивание PDF/Excel» из README закрыт.
Спек native-push § 6.1 фиксирует, что владелец проверил это живьём 15.10;
по коду путь такой:

- Все 25 мест выгрузки идут через `downloadFile` / `downloadSigned` /
  `downloadBlob` (`src/lib/download/client.ts`) → `deliverFile` → при
  `isNativeApp()` → `shareNative`: файл пишется в кэш приложения
  (`Filesystem.writeFile`, `directory: CACHE`) и отдаётся системному меню
  «Поделиться» (`Share.share`). Оба плагина в сборке (`CapApp-SPM/Package.swift`).
  `a[download]` в WKWebView не работает — поэтому ветка и нужна.
- Ответы маршрутов идут с `Content-Disposition` через общий помощник
  (`src/lib/export/file-name.ts`); имя файла читается из `filename*`.

Что **не** через общий путь «Поделиться» и как ведёт себя в оболочке:

- «Открыть» (просмотр документов, спек `2026-11-28-document-preview-design.md`):
  `<a target="_blank">` на подписанные ссылки Storage (`doc-facts.tsx`,
  `repair-card.tsx`, `policy-files.tsx`, `fine-files.tsx`,
  `sick-leave-section.tsx`, `item-files.tsx`, `accident-photos-step.tsx`,
  `complaints/comment-feed.tsx` и др.) больше не уходят в Safari: их перехватывает
  сайт (`src/components/native/native-links.tsx`) и открывает в просмотре —
  системном (QuickLook, плагин `FilePreview`) в приложении 1.0.2+, в просмотре сайта в
  старой версии. Выгрузки (Excel, PDF, «Скачать …») не менялись — меню «Поделиться».
- `PrintButton` (Tourenplanung, печать листа) — **починено 18.10** в этой
  ветке: в оболочке (и в браузере с заблокированным попапом) кнопка отдаёт тот
  же лист готовым PDF через общий путь скачивания (`/api/tourenplanung/export
  …&format=pdf` → «Поделиться», там есть и «Напечатать»). Решение «окно или
  запасной путь» — `src/lib/native/open-plan.ts` (`planOpen`, тест рядом).
- `MaRestrictedOpen` (Marktzugang, документ по минутной ссылке): на телефоне и в
  приложении теперь открывается в просмотре (раньше `location.assign` → Safari);
  на ПК — окном, как прежде (`planOpen`).

## 6. Сомнительные места — решить до подачи

- **Health в App Privacy.** Больничные (Krankmeldung: даты, без диагноза)
  видны кадровику и самому сотруднику. В манифесте они учтены как «Other User
  Content», категория «Health» не заявлена. Если владелец (или юрист) считает
  даты больничных медицинскими данными по смыслу анкеты Apple — добавить
  `NSPrivacyCollectedDataTypeHealth` (linked, App Functionality) и в манифест, и
  в анкету.
- **Device ID.** Токен APNs заявлен как `DeviceID` (linked). Часть
  разработчиков токен не заявляет вовсе (он не IDFV). Заявить честнее; если
  ревью спросит — объяснить: используется только для доставки уведомлений,
  удаляется при выходе из аккаунта и при увольнении.
- **Phone number / Physical address.** В карточках сотрудников есть телефон и
  адрес, которые вводит кадровик о коллегах (и о себе). Учтены как «Other User
  Content»; отдельные категории не заявлены. Аргумент: данные вводит
  работодатель о работнике, а не приложение собирает у пользователя.
- **Product Interaction.** Журнал использования (`activity-tracker.tsx`:
  разделы и кнопки, без содержимого) заявлен как linked + Analytics. Это
  поднимает «Data Linked to You» в карточке стора. Отключать сбор ради
  карточки не надо — он нужен поддержке; но знать, что ревьюер его увидит.
- **Юридические страницы в статусе «Entwurf»** с `<Firма / Betreiber>` —
  Privacy Policy URL ведёт на них. Осознанное решение владельца; риск вопроса
  по 5.1.1(i) описан в `review-notes.md`.

## 7. Проверка лимитов метаданных

```sh
cd mobile/appstore/metadata && node -e '
const fs=require("fs");const L={subtitle:30,keywords:100,promotional_text:170,description:4000,name:30};
for(const l of fs.readdirSync(".")){for(const [f,max] of Object.entries(L)){
const n=[...fs.readFileSync(`${l}/${f}.txt`,"utf8")].length;
console.log(`${l}/${f}: ${n}/${max}${n>max?"  <-- OVER":""}`)}}'
```
