# Заметки для App Review — KEPwise 1.0.2 (8)

Что вписать в App Store Connect → версия → **App Review Information** и что
держать в голове, когда придёт ответ ревьюера. Английский блок внизу — готовый
текст для поля «Notes». Плейсхолдеры `<…>` заполняет владелец.

## Что это за приложение

Рабочий инструмент для сотрудников фирм-субподрядчиков курьерской и посылочной
доставки (KEP) в Германии: автопарк, Check-up, акты передачи, повреждения,
рекламации, топливные карты, кадры, недельный план туров, чат фирмы, карта
KEPgeo. Аккаунты заводит фирма-клиент в «Команде и правах»; публичной
регистрации нет. Бизнес-приложение, не потребительское.

## Демо-аккаунт — владелец

Ревьюеру нужен вход, иначе отказ по **2.1 (App Completeness)**. Поля
«Sign-in required» → **Yes**:

- User name: `<demо-e-mail>` — **владелец**
- Password: `<пароль>` — **владелец**
- Аккаунт должен быть: обычный сотрудник (не админ, не платформенный), в
  демо-фирме с заполненными данными (машины, туры, чат с сообщениями), **без
  включённого второго фактора** — у ревьюера нет нашего телефона, а с
  включённым 2FA сессия aal1 не пускает никуда (решение владельца 28.09). Если
  в демо-фирме карточка «Включить уведомления» скрыта (так задумано по спеку
  push § 3.1), ревьюер уведомлений не увидит — либо дать ему аккаунт в
  обычной тестовой фирме, либо описать в Notes, что push включается в
  «Настройки → Профиль → Уведомления».
- **Владельцу сделать до отправки:** завести у одной из машин демо-фирмы ревьюера документ с
  PDF-файлом (пример для «Open document» в английском Notes) — проверить и завести, если нет.
- **Отправлять 1.0.2 на проверку Apple только после выпуска сайта** (`/ship`): оболочка
  грузит kepwise.de, и без нового кода на проде просмотр документов, описанный в Notes,
  не появится.
- Фирма ревьюера — **обычная, не `is_demo`**: у `is_demo` нет секции
  «Безопасность» и карточки push, а Face ID включается именно в Профиле.
- Подписка демо-фирмы — `full` (не `read_only`), иначе половина кнопок
  отвечает «только чтение» и ревьюер решит, что приложение сломано.
- В чате фирмы ревьюера должны быть сообщения **обычного сотрудника** (не
  владельца и не админа фирмы): скрыть владельца/админа нельзя, и без такого
  сообщения ревьюер не увидит пункт «Hide this person's messages» (1.2 block).
  Сообщения заводить прямой вставкой, как делает `seedChatModeration` в
  `scripts/seed-pilot.ts`.

## Главный риск — 4.2 Minimum Functionality («это просто сайт»)

Честно: оболочка открывает `https://kepwise.de/fleet` в WKWebView; весь
интерфейс — веб. Apple отклоняет «repackaged websites» по 4.2, и такие
приложения иногда получают отказ на первом же ревью.

Что в приложении есть **нативного** и что надо назвать в Notes:

1. **Push через APNs** с бейджем на иконке (`@capacitor/push-notifications`,
   `@capawesome/capacitor-badge`) — WKWebView браузерный push не умеет, это
   единственный способ доставить сообщение чата на экран блокировки.
2. **Геолокация** системным диалогом (`@capacitor/geolocation`): своя позиция
   на карте KEPgeo, место аварии в акте.
3. **Файлы через системное меню «Поделиться»** (`@capacitor/filesystem` +
   `@capacitor/share`): Excel/PDF уходят в «Файлы», WhatsApp, почту — в
   браузере на iPhone это невозможно без потери экрана.
4. **Системный просмотр документов** (свой плагин `FilePreview`, QuickLook,
   версия 1.0.2): документы сотрудников и машин, сканы и PDF открываются тем
   же экраном, что в «Файлах» и «Почте» — все страницы, щипок, «Готово» или ✕,
   «Поделиться»; открываются и Word/Excel/PowerPoint.
5. **Вход по Face ID / Touch ID и замок приложения**: галочка на экране входа,
   данные остаются в Keychain устройства (только по биометрии, без запасного
   кода), замок при холодном старте и через 5 минут в фоне, на крышке
   «Повторить» и «Выйти»; включается и выключается в «Настройки → Профиль →
   Face ID». Face ID никогда не заменяет код второго фактора. У ревьюера на
   тестовом устройстве должен быть заведён Face ID.
6. **Экран «Нет соединения»** с кнопкой «Повторить» (`www/offline.html`).
7. Свайп «назад» от края, статус-бар следует оформлению, тактильный отклик,
   клавиатура без скачков вёрстки.

Смягчения, которые можно применить **до** подачи (решает владелец):

- Подать как **бизнес-приложение для сотрудников клиентов**, не как
  потребительское: это снимает часть претензий 4.2 — ревьюеры мягче к
  инструментам закрытого круга пользователей.
- Рассмотреть **Unlisted App Distribution** (приложение по прямой ссылке, не в
  поиске App Store; запрос в App Store Connect → Pricing and Availability →
  Unlisted). Ревью проходит так же, но формат подходит именно для «приложения
  для сотрудников фирм-клиентов». Минус — публично в сторе не найти.
- Если придёт отказ 4.2 — ответить в Resolution Center перечислением пунктов
  1–5 с видео (push на экране блокировки, диалог геолокации, «Поделиться»);
  параллельно ускорить следующий нативный островок из серии спеков
  (нативная карта или камера с досылкой).

## Остальные пункты, о которых спросят

- **3.1.3(b) / оплата.** Покупок в приложении нет. На пилотной стадии (решение
  владельца 19.10) доступ для всех фирм бесплатный, счета не выставляются, оператор —
  частное лицо. В App Store Connect → Pricing: **Free**; статус **Trader (DSA): No** —
  денег сервис не берёт. Когда появятся платные договоры, статус Trader и этот
  абзац меняются. На лендинг оболочка не ходит (стартует с `/fleet`).
- **5.1.1(v) Account deletion.** С v0.91.0 (20.10) есть самостоятельное удаление:
  Settings → Profile → «Delete account» (пароль → «Delete permanently»); та же
  кнопка на экране «нет доступа». Вход снимается во всех фирмах, кадровая карточка
  и журналы остаются у работодателя (statutory retention). Ответ ревьюеру, если
  спросит: «users can delete their account in Settings → Profile; employer records
  are retained under statutory retention (HGB/AO)».
  **Демо-аккаунт не должен быть владельцем (Inhaber) демо-фирмы** — владельцу
  удаление отвечает «передай фирму через поддержку», и ревьюер сочтёт функцию
  неработающей. Платформенный кабинет делает владельцем введённый адрес, так что
  `appreview@` почти наверняка Inhaber: завести служебного владельца и перекинуть
  `is_owner` SQL-ом (рецепт — спек `docs/superpowers/specs/2026-10-20-self-account-deletion-design.md`).
  **После каждого раунда ревью** аккаунт мог быть удалён ревьюером: на карточке
  сотрудника «Создать аккаунт» на тот же адрес, пароль поставить **тот же**, что в
  App Store Connect. Пустышка (ревьюер оставил пробег → учётная запись не стёрта,
  а обезличена и забанена) — норма, чистить не надо.
- **5.1.1 Data collection** — ответы анкеты App Privacy должны совпадать с
  `ios/App/App/PrivacyInfo.xcprivacy` (список там же, с комментариями).
- **1.2 User-Generated Content** — чат фирмы: закрытый круг (сотрудники одной
  фирмы), публичного UGC нет. Есть всё, что просит 1.2: **report** — долгое
  нажатие на чужое сообщение → «Melden» (причина + комментарий), жалоба уходит
  оператору KEPwise (админы фирмы её не видят), сообщение сразу скрывается у
  пожаловавшегося; **block** — «Nachrichten dieser Person ausblenden» / «Hide
  this person's messages» (владельца
  и админа фирмы скрыть нельзя); оператор реагирует и может удалить сообщение
  (фирма видит это в журнале доступа). Отмена скрытия — «Настройки → Профиль →
  Чат: скрытое».
  Плюс удаление автором и админом и отзыв доступа работодателем.
- **Export compliance.** Только HTTPS/TLS системными средствами, своей
  криптографии нет → `ITSAppUsesNonExemptEncryption = false` в Info.plist,
  вопрос при загрузке не задаётся.
- **Push.** Уведомления — только по действию людей (сообщение чата,
  напоминание о сроке), без маркетинга, включаются человеком явно; выключить
  можно в приложении и в настройках iOS.
- **Геолокация.** Только «при использовании», только по запросу
  человека (кнопка «моё положение», шаг «место аварии»).
- **Юридические страницы** (`/datenschutz`, `/impressum`,
  `/nutzungsbedingungen`): 19.10 вписан оператор — частное лицо, Am Kirschgarten 3,
  15732 Schulzendorf, `admin@kepwise.de`; плашки «Entwurf» и `<Firma / Betreiber>`
  убраны, абзац про push говорит честно про APNs (заголовок и 40 знаков превью
  читаемы для Apple). Ревьюер открывает Privacy Policy URL — страница должна
  открываться без заглушек.

## Категория и рейтинг

- Primary category: **Business**. Secondary: **Productivity**.
- Age rating: **4+** — ответы анкеты в `age-rating.md`.
- Copyright: `© 2026 <имя владельца>` (частное лицо, фирмы пока нет — решение 19.10).
- Contact (App Review): имя и телефон — **владелец**; e-mail — `admin@kepwise.de`.
- Support URL / Marketing URL: `https://kepwise.de`; Privacy Policy URL:
  `https://kepwise.de/datenschutz` (оператор и адрес вписаны 19.10, плашки «Entwurf» нет).

## Текст для поля «Notes» (английский, вставить как есть, заменив `<…>`)

```
KEPwise is a business tool for employees of parcel-delivery subcontractors in
Germany (fleet, vehicle handover protocols, damage reports, fuel cards, HR,
weekly tour plan, company chat, live vehicle map). Accounts are created by the
employer's administrator; there is no public sign-up and no in-app purchase.
During the current pilot phase access is free of charge for all companies — no
payments are taken in or outside the app.

Demo account (regular employee of a dedicated review company — not the public demo, 2FA disabled):
  E-mail:   <demo e-mail>
  Password: <password>

Native functionality beyond the web experience:
  - Push notifications via APNs for company-chat messages and deadline
    reminders, with unread badge on the app icon (WKWebView cannot receive web
    push). Enable: first screen card "Enable notifications" or Settings →
    Profile → Notifications. Test: send a chat message from a second account.
  - Location (when in use) via the system dialog: own position on the KEPgeo
    map (map → locate button) and accident location in the accident report.
  - Excel/PDF exports are handed to the iOS share sheet (Files, WhatsApp,
    Mail) — e.g. Fleet → vehicle → handover protocol → PDF.
  - Documents (employee and vehicle documents, scans, PDF and Office files)
    open in the native iOS document viewer (QuickLook) with page navigation,
    pinch zoom, "Done"/close (✕) and the share button — e.g. Fleet → vehicle → Documents →
    "Open document".
  - Face ID / Touch ID login (checkbox on the login screen, credentials stay in
    the device Keychain, readable only with biometrics) and an app lock on cold
    start and after 5 minutes in background (cover with "Retry" / "Sign out";
    biometrics only, no passcode fallback).
    Turn on/off: Settings → Profile → Face ID. Face ID must be enrolled on the
    test device. Face ID never replaces the second factor. The review account
    belongs to a regular company (not a demo company).
  - Report / hide: long-press any colleague's message → "Report" (reason +
    comment) or "Hide this person's messages"; reports go to the KEPwise
    operator, who can remove the message; undo in Settings → Profile →
    Chat: hidden.
    Hiding is offered for regular colleagues' messages; messages from the
    company owner/admin can be reported but not hidden.
  - Offline screen with retry when the server is unreachable.
  - Camera / photo library for damage photos, documents and chat attachments.

AI features (assistant, document and photo recognition) are optional: before the
first use of any AI feature the app shows a consent dialog naming the provider
(Anthropic, Claude) and the data that will be sent; nothing is sent before the
user agrees, and consent can be withdrawn at any time in Settings → Profile.

Account deletion: Settings → Profile → "Delete account" (password confirmation).
Login ends in all companies; the employer keeps employee records under statutory
retention (HGB/AO). If the demo account gets deleted during review, e-mail
admin@kepwise.de — it is restored within hours.

Only HTTPS with system TLS is used; no proprietary encryption.
The app runs on iPhone (portrait) and iPad (all orientations), and on Apple-silicon Macs as an iPad app. Supported UI languages: de, en, ru, ro, tr, pl.
```
