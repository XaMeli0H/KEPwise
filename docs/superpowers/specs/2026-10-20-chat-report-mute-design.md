# Жалоба на сообщение и «скрыть человека» в чате фирмы — спек (2026-10-20)

Дата: 20.10.2026. Статус: согласован в чате с владельцем, прошёл проверку
строителя и прогулку (правки 20.10 вечером), до кода.
Часть подготовки iOS-приложения к App Review (вторая часть —
`2026-10-20-face-id-app-lock-design.md`).

## 1. Зачем

Apple App Review Guideline 1.2 (User-Generated Content): приложение с контентом
от людей должно давать **пожаловаться** на него, **заблокировать** обидчика, а
разработчик — реагировать на жалобы (Apple называет 24 часа). Чат фирмы (202) —
закрытый круг сотрудников одной фирмы, но ревьюеры трактуют правило широко, и в
`mobile/appstore/review-notes.md` честно записано: «кнопки пожаловаться нет».
Это одна из двух вероятных причин отказа версии 1.0. Владелец решил (20.10):
кнопку даём, жалобы видит только платформа.

Успех: ревьюер за три секунды находит «Пожаловаться» в меню чужого сообщения,
видит список причин, после отправки сообщение исчезает у него, а в меню есть
«Скрыть сообщения этого человека». Владелец узнаёт о жалобе письмом, видит её в
кабинете вместе с текстом сообщения и **может удалить сообщение прямо из
кабинета** — в любое время, независимо от 3-часового окна чата и от того,
включила ли фирма доступ поддержке.

## 2. Решения владельца (20.10) и мои решения после прогулки

Владелец:
- **Получатель — только платформа**: кабинет `/platform` и письмо на
  `admin@kepwise.de`. Администраторы фирмы жалоб не видят и не узнают о них.
- **После жалобы**: сообщение сразу скрыто у пожаловавшегося; остальные видят его,
  пока его не удалит платформа (по жалобе) или админ фирмы (своим путём, в окне
  3 часа). Отдельный пункт «Скрыть сообщения этого человека» — личный мьют.
- **Причина**: выбор из списка одним нажатием + необязательный комментарий.

Мои решения (прогулка и проверка строителя 20.10; владелец может отменить):
- **Рычаг платформы — удаление по жалобе** отдельной функцией базы, без окна
  3 часа, без членства в фирме и без согласия фирмы на поддержку: жалоба — это
  обращение самого сотрудника фирмы, а Apple требует реакции разработчика.
  Удаление пишется в журнал доступа платформы (`platform_access_log`, фирма видит
  его в «Настройках»), надгробие в чате — «Удалено KEPwise по жалобе».
- **Стирание по ст. 17** (`chat_erase_user`) обнуляет в жалобах `author_id`,
  `author_name` и `body_snapshot` этого человека в этой фирме; причина,
  комментарий и «разобрано» остаются. Жалоба не основание хранить текст
  человека, который потребовал стереть себя.
- **Владельца и админа фирмы скрыть нельзя** — только пожаловаться. Чат —
  рабочий канал, распоряжение «завтра в 6:00» не должно молча пропасть.
  Записать строкой в `qa/decisions.md`.
- **Фирма ревьюера Apple — обычная, не `is_demo`**; в публичном демо (общий
  аккаунт посетителя и фирмы `is_demo`) обоих пунктов нет (как карточки push),
  действия отказывают `assertNotDemo`.
- **Сообщения хоста поддержки KEPwise** (роль `support` в ленте) пожаловать и
  скрыть нельзя — жалоба платформе на платформу бессмысленна, а мьют прятал бы
  ответы поддержки.

## 3. Цели, не-цели, анти-цели

**Цели**
- Пожаловаться на чужое неудалённое сообщение: причина из списка, комментарий ≤ 1000
  знаков; повторная жалоба того же человека на то же сообщение — не ошибка и не
  дубль (снова прячет сообщение, второго письма нет).
- Скрыть человека: его сообщения (прошлые и будущие) не видны мне, не считаются
  непрочитанными ни в чате, ни на значке иконки, не приходят push. Отмена — в
  Профиле.
- Платформа видит жалобу целиком: фирма, когда, причина, комментарий, **снимок
  текста сообщения на момент жалобы**, кто пожаловался, кто автор (имена —
  снимком, почты — по id), есть ли вложения; отмечает «разобрано»; **удаляет
  сообщение** кнопкой в строке жалобы; при включённом доступе поддержки может
  открыть чат фирмы.
- Письмо владельцу при каждой новой жалобе, с лимитами (§ 7).

**Не-цели**: автоматическая модерация и фильтры слов; жалобы на людей, а не на
сообщения; жалобы админам фирмы; уведомление автору о жалобе; жалобы на вложения
отдельно от сообщения; Android.

**Анти-цели** (провал, даже если «работает»)
- Жалоба видна админу фирмы или самому автору (утечка того, кто пожаловался).
- Скрытый человек узнаёт, что его скрыли.
- Сообщение после жалобы пропало у всех, а не только у пожаловавшегося.
- Непрочитанных «1» (в чате или на значке иконки), а в ленте пусто.
- Снимок текста жалобы доступен кому-то, кроме платформы и самого пожаловавшегося.
- Сессия поддержки может пожаловаться или скрыть — это не её чат.
- Ночная уборка чата или «Удалить аккаунт» падают из-за триггера жалоб.
- Ящик владельца и квота Resend забиты жалобами из демо или от одного человека.

## 4. Схема (миграция 274, по скиллу `new-migration`)

Обе таблицы — с `organization_id` **головной** фирмы (как `company_chat_messages`:
`coalesce(parent_id, id)`), RLS через `chat_company_ids()` и `public.verified_uid()`
(197: `auth.uid()` напрямую в политиках запрещён, сторож `db-second-factor.test.ts`).

### 4.1 `company_chat_reports` — жалобы (append-only)

| Колонка | Тип | Смысл |
|---|---|---|
| `id` | uuid pk | |
| `organization_id` | uuid → organizations, cascade | головная фирма чата |
| `message_id` | uuid null | составной FK `(message_id, organization_id)` → messages, `on delete set null (message_id)` — как у `company_chat_message_events` |
| `reporter_id` | uuid → auth.users, `on delete set null` | кто пожаловался |
| `reporter_name` | text | имя на момент жалобы (из `chat_directory`) |
| `author_id` | uuid null | автор сообщения на момент жалобы (снимок, без FK) |
| `author_name` | text null | имя автора на момент жалобы |
| `reason` | text check in (`abuse`, `threat`, `spam`, `personal_data`, `other`) | |
| `comment` | text null, check ≤ 1000 знаков | |
| `body_snapshot` | text null | текст сообщения, обрезан до 4000 знаков |
| `attachment_count` | smallint | сколько вложений было |
| `hidden` | boolean not null default true | скрыто ли у пожаловавшегося |
| `handled_at` / `handled_by` | timestamptz / uuid null → auth.users `on delete set null` | «разобрано» платформой |
| `created_at` | timestamptz default now() | |

- `unique (message_id, reporter_id)`; повтор — `on conflict … do update set
  hidden = true` (после «Показать снова» повторная жалоба снова прячет).
- Индексы: `(organization_id, created_at desc)`, `(reporter_id, organization_id)
  where hidden`, `(created_at desc)` для кабинета и лимита писем.
- **Append-only триггер** `chat_reports_guard()` по образцу
  `chat_events_append_only` (202, строки 250–283), **с теми же исключениями**:
  - `DELETE` — только каскадом (`pg_trigger_depth() > 1`: удаление организации)
    или по метке `kepwise.chat_events_purge = on` (уборка старше 24 месяцев);
  - `UPDATE` — разрешены `hidden`, `handled_at`, `handled_by`; **каскады FK**
    `message_id → null`, `reporter_id → null`, `handled_by → null` при
    `pg_trigger_depth() > 1`; обнуление `author_id`, `author_name`,
    `body_snapshot` по метке `kepwise.chat_erase = on` (ст. 17, § 4.5);
    всё остальное — `raise exception 'chat_report_immutable' using errcode = '42501'`.
  - Сторож в `src/lib/qa/chat-guards.test.ts` (образец строки 156): текст
    миграции содержит `pg_trigger_depth() > 1` и `kepwise.chat_erase`.
- RLS (уточнено 21.10 по проверке безопасности и `migration-guard`): `select` —
  только свои строки действующего участника (`reporter_id = verified_uid() and
  organization_id in (select chat_company_ids())`), **без** ветки
  `is_platform_admin()` — платформа читает и пишет только служебным ключом;
  `insert` — то же условие; `update` для `authenticated` — своя строка, триггер
  пропускает только `hidden`.
- **Снимок строит база, не клиент**: `before insert` триггер
  `chat_reports_fill_snapshot` игнорирует клиентские значения и берёт
  `author_id`, `author_name`, `reporter_name`, `body_snapshot`, `attachment_count`
  из живого сообщения и `profiles`; проверяет членство, `message_id not null`,
  сообщение той же фирмы и не удалено, автор ≠ пожаловавшийся; ставит
  `hidden := true`, `handled_* := null`.
- Grants — колоночные: `insert (organization_id, message_id, reporter_id, reason,
  comment)`, `select` без `body_snapshot`, `author_id`, `handled_by`, `reporter_name`,
  `update (hidden)`. Через PostgREST `upsert()` невозможен (обновляет все
  колонки) — действие делает `insert`, при `23505` — `update({ hidden: true })`.
  `npm run qa:grants` колоночных грантов не видит — запрос ПОСЛЕ из шапки
  миграции (`has_column_privilege`) выполняется в облаке руками.
- Платформенные функции (только `service_role`): `chat_report_set_handled(p_id,
  p_admin, p_handled)` — «разобрано»/«вернуть», при стёртом авторе чистит
  `body_snapshot`; `chat_platform_delete_message(p_report)` — § 4.4.
- `chat_my_hidden_reports(p_company)` (для `authenticated`, свои строки
  действующего участника): список скрытых сообщений для Профиля с выдержкой
  (первая строка, 80 знаков); после стирания автора имя и выдержка — null.

### 4.2 `company_chat_mutes` — личный мьют

`(organization_id uuid → organizations cascade, user_id uuid → auth.users
cascade, muted_user_id uuid, muted_name text, created_at)`, первичный ключ по
`(organization_id, user_id, muted_user_id)`, `check (user_id <> muted_user_id)`.
`muted_user_id` без FK (бывший участник — не ошибка); `muted_name` — снимок имени
при мьюте (у обычного сотрудника нет `former` из `chat_directory`). RLS:
`select / insert / delete` только своих строк (`user_id = verified_uid()` и
`organization_id in (select chat_company_ids())`). Настройка, не история —
удаление строки допустимо; действие проверяет результат `.delete().select()`.

### 4.3 `chat_unread_counts_for(uuid)` — пересоздать (не обёртку)

После 262 тело подсчёта — `chat_unread_counts_for(p_user)`; обёртки
`chat_unread_counts()`, `chat_unread_badge_for`, `chat_unread_badge` зовут его и не
трогаются. Добавить условия: автор не в мьютах `p_user` этой фирмы, сообщение не
в жалобах `p_user` с `hidden`. Сторож в `chat-guards.test.ts`: миграция 274
содержит `create or replace function public.chat_unread_counts_for`.

### 4.4 Удаление платформой — `chat_platform_delete_message(p_report uuid)`

`security definer`, `revoke all … from public, anon, authenticated; grant execute
… to service_role` — зовётся только служебным ключом из кабинета. По id жалобы:
сообщение уже удалено → ничего (idempotent); иначе надгробие `deleted_at = now()`,
`deleted_by = null`, `delete_kind = 'platform'`, `body = null`,
`attachment_count = 0`, событие `delete_platform` в журнал 202, возвращает пути
вложений (как `chat_delete_message`) для `removeChatObjects`. Для этого:
`alter table … drop constraint …_delete_kind_check; add constraint … check
(delete_kind in ('author','admin','erasure','platform'))`, то же для `action`
журнала (`delete_platform`). Окна 3 часа нет намеренно. Сторож 3-часового окна
(`chat-guards.test.ts:47`) относится к `chat_delete_message` и остаётся.

### 4.5 `chat_erase_user` — пересоздать

Под меткой `kepwise.chat_erase = on` дополнительно (уточнено 21.10: админ фирмы
не должен стиранием уничтожать улику до разбора платформой): для жалоб, где
`author_id = p_user`, — `author_id = null, author_name = null` сразу, а
`body_snapshot = null` только у разобранных (`handled_at is not null`); у
неразобранных текст живёт до «Разобрано» и чистится в `chat_report_set_handled`.
Для жалоб, где `reporter_id = p_user`, — `reporter_name = ''`. Автор, удаливший
свой аккаунт (`author_id = null` без стирания по ст. 17), трактуется так же —
ожидаемое поведение.

### 4.6 Уборка

`chat_purge_reports(p_now)` рядом с `chat_purge_events`: жалобы старше 24 месяцев,
под меткой `kepwise.chat_events_purge`; вызов из `retention-server.ts` в той же
последовательности.

### 4.7 Сид

В `scripts/seed-pilot.ts` сообщений чата сейчас нет — добавить 4–5 сообщений от
разных сотрудников пилотной фирмы (через `chat_post_message`, как делает демо-сид),
затем одну жалобу (от обычного сотрудника на сообщение коллеги, `abuse`, с
комментарием) и один мьют у того же сотрудника. `IMP01` остаётся голым.

## 5. Server actions — `src/lib/actions/chat-moderation.ts`

Гард — `requireChatAccess` (экспортировать из `chat.ts` или вынести), **плюс**:
сессия поддержки (`session.observerMode && session.supportMode`) → `errNoRightsHere`;
демо (`assertNotDemo`, как в `push.ts`). Биллинг-гейта нет: это защита человека,
не запись данных фирмы. Все отказы — `ActionError` с кодом.

- `reportChatMessage({ messageId, reason, comment })` → `{ ok: true }`.
  Читает сообщение обычным клиентом (RLS): нет → `errRecordGone`; своё,
  удалённое или автор — хост поддержки (`posted_from_org_id` не головная фирма,
  как `ChatRole === "support"`) → `errNoRightsHere`. **Лимит**: больше 20 жалоб
  этого человека за 24 часа (свои строки видны по RLS) → `chatReportLimit`.
  Имена — из `chat_directory` (`members`, иначе `chatFormerMember`). Вставка с
  `on conflict do update set hidden = true`; письмо (§ 7) только если строка
  **новая** (перед вставкой — `select id` своей строки по `message_id`).
  `revalidatePath("/platform")`.
- `unhideReportedMessage(messageId)` — своя строка, `hidden = false`.
- `muteChatUser(mutedUserId)` / `unmuteChatUser(mutedUserId)`; мьют себя,
  владельца или админа фирмы (роль из `chat_directory`), хоста поддержки —
  `errNoRightsHere`. `unmute` проверяет, что строка действительно удалена.
- `listChatModeration()` → `{ muted: {userId, name}[], hidden: {messageId,
  authorName, createdAt, excerpt}[] }` — скрытые только с `message_id not null`
  (стёртые сроком показывать нечего), `excerpt` — первая строка снимка.
- В `platform.ts` после `requirePlatform()` + `createAdminClient()`:
  `markChatReportHandled(id, handled)` (запись в журнал доступа
  `chat_report_handled`) и `deleteReportedMessage(reportId)` → rpc
  `chat_platform_delete_message` + `removeChatObjects` + журнал
  `chat_report_delete` (с `organization_id` фирмы — фирма видит строку в
  «Настройках»). Оба — `revalidatePath("/platform")`.

## 6. Чистая логика — `src/lib/chat/moderation.ts` (+ тесты рядом)

- `REPORT_REASONS` и ключи i18n к ним; `REPORT_DAILY_LIMIT = 20`.
- `canReportMessage(m, { userId, isSupport, isDemo, authorRole })` — чужое, не
  удалённое, не хост поддержки, не сессия поддержки, не демо.
- `canMuteAuthor(m, { userId, authorRole, … })` — то же плюс роль автора не
  `owner`/`admin`.
- `applyModeration(messages, { mutedAuthors: Set, hiddenMessages: Set })` —
  фильтр ленты; применяется **сразу после получения** сообщений на каждой точке
  входа (первая страница, `fetchOlder`, живые события — до счётчика «N новых
  ниже» в `chat-screen.tsx:420`).
- `reportSnapshot(body)` — обрезка до 4000 графем.
- `tombstoneKey("platform")` → `chatDeletedByPlatform` («Удалено KEPwise по
  жалобе»).
- `push-rules.ts`: `pickPushRecipients` получает `mutedBy: Set<userId>` и
  выкидывает их с причиной `"muted_author"`; `notify-server.ts` читает
  `company_chat_mutes` по `muted_user_id = author` в той же волне, что участники.

## 7. Письмо владельцу

`sendEmail(to, subject, html)` из `src/lib/email/send.ts` (Resend; без ключа
тихо ничего — остаётся кабинет). Адрес — `process.env.PLATFORM_ALERT_EMAIL`,
по умолчанию `admin@kepwise.de`. Текст по-русски: фирма, дата в поясе фирмы,
причина, комментарий, снимок (первые 500 знаков), имена и почты пожаловавшегося и
автора (`emailsByUserIds`), ссылка `/platform#chat-reports`.

Лимиты: из фирм `is_demo` писем нет; не больше **10 писем в час** платформой
всего (считать жалобы за последний час служебным клиентом; сверх — только
кабинет, в кабинете такие строки помечены «письмо не отправлялось»). Отказ почты
действие не роняет (`console.error`).

## 8. UI

**Чат (`chat-screen.tsx`, `MessageMenu`)** — под реакциями: «Пожаловаться»
(иконка `flag`) при `canReportMessage`, «Скрыть сообщения этого человека» при
`canMuteAuthor`. Условие открытия меню (`menu=` в строке ~779) расширить: `||
canReportMessage(...)` — иначе в `read_only` фирме долгое нажатие ничего не даёт.
`ChatScreen` получает `moderation` (мьюты, скрытые id) и роли авторов
(`directory.members[].role`) — `chat/page.tsx` добавляет запросы в ту же волну
`Promise.all`.

**Лист жалобы (`src/components/chat/report-sheet.tsx`)** — нижняя шторка как
`MessageMenu`: заголовок, цитата (две строки), пять причин крупными
кнопками-радио, комментарий (textarea, счётчик до 1000), «Отправить», «Отмена».
После отправки: сообщение убирается из состояния, тост `chatReportSent`
(«Жалоба отправлена. Сообщение скрыто у вас»). `chatReportLimit` — тост с
объяснением. Ошибка — тост по `errorCode(e)`.

**Скрыть человека** — `confirm`: «Скрыть сообщения {name}? Увидите их снова,
если включите в Профиле». Да → действие, из состояния пропадают все его
сообщения, тост `chatMutedToast`.

**Профиль (`/settings/profile`)** — раздел «Чат: скрытое» между push и ИИ
(`src/components/settings/chat-moderation-section.tsx`): скрытые люди с
«Показать снова»; скрытые сообщения — автор, дата, первая строка текста,
«Показать снова». Пустое — `chatModerationEmpty`. Только у участника фирмы с
чатом, не в демо.

**Кабинет (`/platform`)** — `ChatReportsSection`
(`src/components/platform/chat-reports-section.tsx`) рядом с `feedbackInbox`,
`<details id="chat-reports">` со счётчиком неразобранных: последние 50,
неразобранные сверху; строка: фирма, дата, причина, комментарий, снимок
(сворачиваемый после 300 знаков), «вложений: N», пожаловался (имя + почта),
автор (имя + почта; «автор стёрт», если `author_id` null), состояние сообщения
(«в чате» / «удалено» с видом надгробия), кнопки **«Удалить сообщение»**
(подтверждение; только пока сообщение живо), «Разобрано / Вернуть», и «Открыть
чат фирмы» — только при включённом доступе поддержки (`companySupportState`),
тем же механизмом, что `OrgRow`; в ссылке `created_at` жалобы, чтобы лента
открылась рядом (если чат это умеет — иначе оставить обычную ссылку). Пустое —
`chatReportsEmpty`.

## 9. Время

- Сообщение стёрто сроком → `message_id = null`; кабинет пишет «сообщение уже
  удалено», Профиль строку не показывает.
- Жалобы старше 24 месяцев — уборка (§ 4.6).
- Автор стёрт по ст. 17 — § 4.5; уволен — имя из снимка.
- Удаление аккаунта пожаловавшегося — каскад `reporter_id → null`, имя из снимка.
- Даты — `formatDateTime` в поясе фирмы; «сегодня» нигде через `toISOString`.

## 10. Три момента

- **Пусто**: кабинет без жалоб; Профиль без скрытого; фирма с одним участником;
  фирма из импорта на 60 человек (аккаунтов нет — ничего не меняется).
- **Ошибка человека**: пожаловался не на то — «Показать снова»; повторно
  пожаловался — снова скрыто, письма нет; скрыл не того — «Показать снова»;
  «Разобрано» случайно — «Вернуть»; «Удалить сообщение» — с подтверждением,
  необратимо (как у админа).
- **Через время**: срок хранения, стирание ст. 17, удаление аккаунта, 24 месяца,
  лимит писем, ночная уборка не падает.

## 11. Справочник ассистента, «Что нового», i18n, QA

- `app-guide.ts`: «Пожаловаться», «Скрыть человека», что видит платформа, что
  админы фирмы не видят, где отменить, кого скрыть нельзя.
- `whats-new`: версия **0.93.0** (вместе с Face ID): два пункта в меню сообщения
  и раздел в Профиле.
- i18n: все ключи сразу в 6 локалей через `npm run i18n:add`; по-немецки
  «Melden», «Nachrichten dieser Person ausblenden», «Wieder anzeigen».
- `mobile/appstore/review-notes.md`: абзац 1.2 переписать — report, block,
  реакция платформы с удалением; текст Notes дополнить строкой про «Report / Hide
  this person»; фирма ревьюера — обычная.
- `qa/decisions.md`: строка про «владельца и админа скрыть нельзя».
- После миграции: `db:reset`, `qa:grants`, `qa:rls`, `qa:cloud`; код, зависящий
  от 274, не пушить до «применена в облаке».

## 12. Что оставлено строителю

- Имена иконок, порядок пунктов, вёрстка шторки и секции кабинета.
- Данные Профиля — с сервера или клиентским действием.
- Как `notify-server` присоединяет мьюты.
- Переход из кабинета в чат «рядом с датой» — только если лента уже умеет
  открываться по курсору; иначе обычная ссылка.
