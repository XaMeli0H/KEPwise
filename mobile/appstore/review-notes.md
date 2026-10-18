# Заметки для App Review — KEPwise 1.0 (4)

Что вписать в App Store Connect → версия → **App Review Information** и что
держать в голове, когда придёт ответ ревьюера. Английский блок внизу — готовый
текст для поля «Notes». Плейсхолдеры `<…>` заполняет владелец.

## Что это за приложение

Рабочий инструмент для сотрудников фирм-субподрядчиков курьерской доставки
(GLS и другие сети) в Германии: автопарк, Check-up, акты передачи, повреждения,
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
- Подписка демо-фирмы — `full` (не `read_only`), иначе половина кнопок
  отвечает «только чтение» и ревьюер решит, что приложение сломано.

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
4. **Экран «Нет соединения»** с кнопкой «Повторить» (`www/offline.html`).
5. Свайп «назад» от края, статус-бар следует оформлению, тактильный отклик,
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

- **3.1.3(b) Enterprise Services.** Покупок в приложении нет; доступ покупает
  фирма по договору вне App Store. Это разрешено для сервисов, продаваемых
  организациям. В приложении не должно быть ссылок «купить/подписаться» — на
  лендинг оболочка не ходит (стартует с `/fleet`), в описании цены нет.
- **5.1.1(v) Account deletion.** Требуется только для приложений с
  регистрацией. Здесь аккаунт создаёт работодатель; удаляет — он же
  («Команда и права»). Если ревьюер спросит — ответ: «accounts are created and
  removed by the employer's administrator; there is no self-service sign-up».
- **5.1.1 Data collection** — ответы анкеты App Privacy должны совпадать с
  `ios/App/App/PrivacyInfo.xcprivacy` (список там же, с комментариями).
- **1.2 User-Generated Content** — чат фирмы: закрытый круг (сотрудники одной
  фирмы), сообщения удаляет автор и админ фирмы, доступ отзывается
  работодателем. Публичного UGC нет. Если спросят про «report/block» — честно:
  нет кнопки «пожаловаться», есть удаление и отзыв доступа админом.
  **Владелец** решает, нужна ли кнопка жалобы до подачи.
- **Export compliance.** Только HTTPS/TLS системными средствами, своей
  криптографии нет → `ITSAppUsesNonExemptEncryption = false` в Info.plist,
  вопрос при загрузке не задаётся.
- **Push.** Уведомления — только по действию людей (сообщение чата,
  напоминание о сроке), без маркетинга, включаются человеком явно; выключить
  можно в приложении и в настройках iOS.
- **Геолокация.** Только «при использовании», только по запросу
  человека (кнопка «моё положение», шаг «место аварии»).
- **Юридические страницы** (`/datenschutz`, `/impressum`,
  `/nutzungsbedingungen`) на проде помечены «Entwurf» с плейсхолдерами —
  осознанное решение владельца до первых продаж (AGENTS.md). Ревьюер открывает
  Privacy Policy URL по ссылке: плашка «Entwurf — keine Rechtsberatung» и
  `<Firma / Betreiber>` в первом абзаце — повод для вопроса по **5.1.1(i)**.
  **Владелец** решает: заполнить реквизиты до подачи или принять риск.
- **Datenschutz и APNs.** Страница говорит, что содержимое push
  «verschlüsselt übermittelt (Web Push, RFC 8291)». Для приложения это не так:
  по решению В1 (спек push, 15.10) заголовок и 40 знаков превью уходят в Apple
  открытым текстом. Абзац надо дополнить — **владелец** (юридический текст).

## Категория и рейтинг

- Primary category: **Business**. Secondary: **Productivity**.
- Age rating: **4+** — ответы анкеты в `age-rating.md`.
- Copyright: `© 2026 <юрлицо владельца>` — **владелец**.
- Contact (App Review): имя, телефон, e-mail — **владелец**.

## Текст для поля «Notes» (английский, вставить как есть, заменив `<…>`)

```
KEPwise is a business tool for employees of parcel-delivery subcontractors in
Germany (fleet, vehicle handover protocols, damage reports, fuel cards, HR,
weekly tour plan, company chat, live vehicle map). Accounts are created by the
employer's administrator; there is no public sign-up and no in-app purchase —
companies subscribe by contract outside the app.

Demo account (regular employee of a demo company, 2FA disabled):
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
  - Offline screen with retry when the server is unreachable.
  - Camera / photo library for damage photos, documents and chat attachments.

Only HTTPS with system TLS is used; no proprietary encryption.
The app is iPhone-only, portrait. Supported UI languages: de, en, ru, ro, tr, pl.
```
