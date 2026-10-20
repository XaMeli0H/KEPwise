# Жалоба на сообщение и «скрыть человека» — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** В чате фирмы появляются «Пожаловаться» и «Скрыть сообщения этого человека»; жалобы видит и разбирает (вплоть до удаления сообщения) только платформа.

**Architecture:** Миграция 274 добавляет две таблицы (`company_chat_reports` append-only, `company_chat_mutes`), пересоздаёт `chat_unread_counts_for`, даёт платформе функцию удаления по жалобе. Чистая логика фильтрации ленты и push — в `src/lib/chat/moderation.ts`; server actions — `src/lib/actions/chat-moderation.ts` (+ две платформенные в `platform.ts`); UI — пункты меню и шторка в чате, раздел в Профиле, секция в кабинете.

**Tech Stack:** Next.js 16 (App Router, server actions), Supabase (Postgres, RLS, PostgREST), vitest + testing-library, Resend.

**Spec:** `docs/superpowers/specs/2026-10-20-chat-report-mute-design.md`

## Global Constraints

- Все таблицы с `organization_id` головной фирмы; RLS через `chat_company_ids()` и `public.verified_uid()`, никакого `auth.uid()` в политиках (сторож `src/lib/qa/db-second-factor.test.ts`).
- Отказы из server actions — только `new ActionError("<ключ i18n>")` из `src/lib/actions/action-error.ts`.
- Новые ключи i18n — только через `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`; немецкие термины: «Melden», «Nachrichten dieser Person ausblenden», «Wieder anzeigen».
- Даты в UI — `formatDateTime(iso, timezone, locale)`; «сегодня» никогда через `toISOString`.
- Миграцию в облако применяет владелец; код, зависящий от 274, не пушится до «применена» (`supabase/CLOUD.md`).
- Лимиты из спека: комментарий ≤ 1000 знаков, снимок ≤ 4000 графем, 20 жалоб на человека в сутки, 10 писем в час на платформу, уборка жалоб — 24 месяца, кабинет — 50 последних.
- Коммиты: `git add` по явному списку файлов; сообщение заканчивается строкой `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`.

## Review Focus

1. Повторная жалоба после «Показать снова» — сообщение снова скрыто, второго письма нет (Task 3, тест действия с `on conflict`).
2. Скрытый автор пишет — на значке иконки и синей кнопке «0», push не приходит (Task 1 сторож на `chat_unread_counts_for`; Task 2 тест `pickPushRecipients` с `mutedBy`).
3. Каскады `reporter_id → null` (удаление аккаунта) и `message_id → null` (срок хранения) не роняют триггер (Task 1 сторож по тексту миграции).
4. В `read_only` фирме долгое нажатие на чужое сообщение открывает меню с «Пожаловаться» (Task 5 тест `menuEnabled`).
5. Мьют владельца/админа и хоста поддержки отказывает `errNoRightsHere` (Task 2 тест `canMuteAuthor`, Task 3 тест действия).

---

### Task 1: Миграция 274, сторожа, типы

**Files:**
- Create: `supabase/migrations/20261020150000_274_chat_reports_mutes.sql`
- Modify: `src/lib/chat/chat-guards.test.ts` (добавить `describe`)
- Modify: `src/types/database.ts` (рядом с `ChatMessage`, строка ~2940)

**Interfaces:**
- Produces: таблицы `company_chat_reports`, `company_chat_mutes` (колонки — спек § 4.1–4.2); функции `chat_platform_delete_message(p_report uuid) returns text[]` (только `service_role`), `chat_purge_reports(p_now timestamptz) returns integer`; пересозданные `chat_unread_counts_for(p_user uuid)`, `chat_erase_user(p_company uuid, p_user uuid)`; значения `delete_kind = 'platform'`, `action = 'delete_platform'`.
- Produces типы: `ChatReportReason = "abuse" | "threat" | "spam" | "personal_data" | "other"`, `interface ChatReport`, `interface ChatMute`; `ChatDeleteKind` расширить `"platform"`.

- [ ] **Step 1: Сторожа в `src/lib/chat/chat-guards.test.ts`** — новый `describe("чат: жалобы и мьют (274)")`, читающий `supabase/migrations/20261020150000_274_chat_reports_mutes.sql` как текст (`m274`), с тестами:

```ts
it("жалобы: триггер пропускает каскады FK и стирание ст. 17", () => {
  expect(m274).toMatch(/pg_trigger_depth\(\) > 1/);
  expect(m274).toMatch(/kepwise\.chat_erase/);
  expect(m274).toMatch(/kepwise\.chat_events_purge/);
});
it("непрочитанное считает тело chat_unread_counts_for, не обёртка", () => {
  expect(m274).toContain("create or replace function public.chat_unread_counts_for");
  expect(m274).not.toContain("create or replace function public.chat_unread_counts()");
  expect(m274).toMatch(/company_chat_mutes[\s\S]*company_chat_reports/);
});
it("удаление платформой — только служебным ключом и без окна", () => {
  const f = m274.slice(m274.indexOf("function public.chat_platform_delete_message"));
  expect(f).toMatch(/grant execute on function public\.chat_platform_delete_message\(uuid\) to service_role/);
  expect(f).not.toMatch(/interval/);
  expect(m274).toContain("'platform'");
  expect(m274).toContain("'delete_platform'");
});
it("политики без auth.uid()", () => {
  expect(m274).not.toMatch(/auth\.uid\(\)/);
  expect(m274).toMatch(/grant select, insert, update \(hidden\) on public\.company_chat_reports to authenticated/);
});
```

- [ ] **Step 2: Запустить** `npx vitest run src/lib/chat/chat-guards.test.ts` — ожидается FAIL (файла миграции нет).

- [ ] **Step 3: Написать миграцию** по шаблону скилла `new-migration` (шапка-журнал решений; `begin; … commit;`), содержание — спек § 4.1–4.6 дословно по колонкам, политикам и grants. Особые места:
  - `unique (message_id, reporter_id)`; индексы `(organization_id, created_at desc)`, `(reporter_id, organization_id) where hidden`, `(created_at desc)`;
  - триггер `chat_reports_guard()` (`before update or delete`): DELETE — пропуск при `pg_trigger_depth() > 1` или `current_setting('kepwise.chat_events_purge', true) = 'on'`; UPDATE — пропуск, если меняются только `hidden`/`handled_at`/`handled_by`, или каскад (`pg_trigger_depth() > 1` и обнулился `message_id`/`reporter_id`/`handled_by`), или `current_setting('kepwise.chat_erase', true) = 'on'` и обнулились только `author_id`/`author_name`/`body_snapshot`; иначе `raise exception 'chat_report_immutable' using errcode = '42501'`; `revoke all on function … from public, anon, authenticated`;
  - `company_chat_mutes` с `user_id … references auth.users (id) on delete cascade`;
  - `chat_unread_counts_for`: тело из 262 + `and not exists (select 1 from public.company_chat_mutes mu where mu.organization_id = c.cid and mu.user_id = p_user and mu.muted_user_id = msg.author_id) and not exists (select 1 from public.company_chat_reports rp where rp.message_id = msg.id and rp.reporter_id = p_user and rp.hidden)`;
  - `alter table public.company_chat_messages drop constraint company_chat_messages_delete_kind_check` (имя сверить через `\d` после `db:reset` на 273 или в 202; если имя иное — взять фактическое) и новый check с `'platform'`; то же для `company_chat_message_events_action_check` с `'delete_platform'`;
  - `chat_platform_delete_message(p_report uuid)`: `security definer`, ищет жалобу и живое сообщение; возвращает пути вложений как `chat_delete_message` (скопировать его `select … storage_path` часть), ставит `deleted_at = now(), deleted_by = null, delete_kind = 'platform', body = null, attachment_count = 0`, удаляет строки вложений так же, как `chat_delete_message`, пишет событие `delete_platform` с `actor_id = null`; `revoke all … from public, anon, authenticated; grant execute … to service_role`;
  - `chat_erase_user`: тело из 202 + под меткой `kepwise.chat_erase` строка `update public.company_chat_reports set author_id = null, author_name = null, body_snapshot = null where organization_id = p_company and author_id = p_user;`;
  - `chat_purge_reports(p_now)`: как `chat_purge_events` (202), порог `p_now - interval '24 months'`.

- [ ] **Step 4: Агент `migration-guard`** на файл; исправить находки.

- [ ] **Step 5: Локально** — `node_modules/@supabase/cli-darwin-arm64/bin/supabase-go db reset` (в worktree `npm run db:reset` падает, памятка проекта), затем `docker restart supabase_kong_kepwise`, затем `npm run seed`. Ожидается: миграция применилась без ошибок, сид прошёл.

- [ ] **Step 6: Типы** в `src/types/database.ts`:

```ts
export type ChatReportReason = "abuse" | "threat" | "spam" | "personal_data" | "other";
export interface ChatReport { id: string; organization_id: string; message_id: string | null; reporter_id: string | null; reporter_name: string; author_id: string | null; author_name: string | null; reason: ChatReportReason; comment: string | null; body_snapshot: string | null; attachment_count: number; hidden: boolean; handled_at: string | null; handled_by: string | null; created_at: string; }
export interface ChatMute { organization_id: string; user_id: string; muted_user_id: string; muted_name: string; created_at: string; }
```
и `ChatDeleteKind` → добавить `"platform"`.

- [ ] **Step 7: Проверить** — `npx vitest run src/lib/chat/chat-guards.test.ts src/lib/qa` зелёные; `npx tsc --noEmit` без ошибок; `npm run qa:grants` и `npm run qa:rls` зелёные (в миграции есть `revoke`).

- [ ] **Step 8: Commit** — `git add supabase/migrations/20261020150000_274_chat_reports_mutes.sql src/lib/chat/chat-guards.test.ts src/types/database.ts` → `feat(chat): миграция 274 — жалобы на сообщения, личный мьют, удаление платформой`.

### Task 2: Чистая логика модерации и правило push

**Files:**
- Create: `src/lib/chat/moderation.ts`, `src/lib/chat/moderation.test.ts`
- Modify: `src/lib/chat/push-rules.ts:66-85` (`pickPushRecipients`), `src/lib/chat/push-rules.test.ts`
- Modify: `src/lib/chat/rules.ts:47` (`tombstoneKey`)

**Interfaces:**
- Produces:
  - `export const REPORT_REASONS = ["abuse","threat","spam","personal_data","other"] as const;`
  - `export const REPORT_REASON_KEYS: Record<ChatReportReason, string>` → `chatReportReasonAbuse|Threat|Spam|PersonalData|Other`
  - `export const REPORT_DAILY_LIMIT = 20; export const REPORT_COMMENT_MAX = 1000; export const REPORT_SNAPSHOT_MAX = 4000;`
  - `export function canReportMessage(m: { author_id: string | null; deleted_at: string | null }, ctx: { userId: string; isSupport: boolean; isDemo: boolean; authorRole: ChatRole | undefined }): boolean` — чужое, не удалённое, `authorRole !== "support"`, не `isSupport`, не `isDemo`.
  - `export function canMuteAuthor(m, ctx)` — то же плюс `authorRole` не `"owner"`/`"admin"`.
  - `export function applyModeration<T extends { id: string; author_id: string | null }>(messages: T[], mod: { mutedAuthors: Set<string>; hiddenMessages: Set<string> }): T[]`
  - `export function reportSnapshot(body: string | null): string | null` — обрезка до 4000 графем (`Intl.Segmenter`, как `graphemeCount` в `src/lib/chat/attachments.ts` или где он живёт — найти `graphemeCount`).
  - `export function reportExcerpt(snapshot: string | null): string` — первая непустая строка, ≤ 80 знаков.
  - `pickPushRecipients(input & { mutedBy?: Set<string> })` — `mutedBy` содержит id людей, скрывших автора; они пропускаются с причиной `"muted_author"` (расширить `PushSkipReason`).
  - `tombstoneKey("platform") === "chatDeletedByPlatform"`.

- [ ] **Step 1: Тесты** `src/lib/chat/moderation.test.ts`:

```ts
it("пожаловаться можно только на чужое живое сообщение не от поддержки", () => {
  const base = { userId: "me", isSupport: false, isDemo: false, authorRole: null as ChatRole };
  expect(canReportMessage({ author_id: "x", deleted_at: null }, base)).toBe(true);
  expect(canReportMessage({ author_id: "me", deleted_at: null }, base)).toBe(false);
  expect(canReportMessage({ author_id: "x", deleted_at: "2026-10-20T00:00:00Z" }, base)).toBe(false);
  expect(canReportMessage({ author_id: "x", deleted_at: null }, { ...base, authorRole: "support" })).toBe(false);
  expect(canReportMessage({ author_id: "x", deleted_at: null }, { ...base, isSupport: true })).toBe(false);
  expect(canReportMessage({ author_id: "x", deleted_at: null }, { ...base, isDemo: true })).toBe(false);
});
it("владельца и админа скрыть нельзя, пожаловаться — можно", () => {
  const ctx = { userId: "me", isSupport: false, isDemo: false, authorRole: "owner" as ChatRole };
  expect(canMuteAuthor({ author_id: "x", deleted_at: null }, ctx)).toBe(false);
  expect(canReportMessage({ author_id: "x", deleted_at: null }, ctx)).toBe(true);
  expect(canMuteAuthor({ author_id: "x", deleted_at: null }, { ...ctx, authorRole: "admin" })).toBe(false);
  expect(canMuteAuthor({ author_id: "x", deleted_at: null }, { ...ctx, authorRole: null })).toBe(true);
});
it("applyModeration убирает скрытых авторов и скрытые сообщения, порядок сохраняет", () => {
  const msgs = [{ id: "1", author_id: "a" }, { id: "2", author_id: "b" }, { id: "3", author_id: "c" }];
  expect(applyModeration(msgs, { mutedAuthors: new Set(["b"]), hiddenMessages: new Set(["3"]) }).map((m) => m.id)).toEqual(["1"]);
});
it("снимок режется по графемам до 4000, пустое — null", () => {
  expect(reportSnapshot(null)).toBeNull();
  expect(reportSnapshot("👨‍👩‍👧".repeat(4001))!.length).toBe("👨‍👩‍👧".repeat(4000).length);
});
it("выдержка — первая непустая строка, не длиннее 80", () => {
  expect(reportExcerpt("\n\nпривет\nещё")).toBe("привет");
  expect(reportExcerpt("x".repeat(100)).length).toBe(80);
});
```
и в `push-rules.test.ts`: `it("скрывший автора push не получает")` — `pickPushRecipients({ memberIds: ["u1","u2"], authorId: "a", reads: new Map(), messageAt: now, now: Date.now(), mutedBy: new Set(["u2"]) })` → `["u1"]`. В `rules`-тесте (где тестируется `tombstoneKey`) — `expect(tombstoneKey("platform")).toBe("chatDeletedByPlatform")`.

- [ ] **Step 2: Запустить** `npx vitest run src/lib/chat/moderation.test.ts src/lib/chat/push-rules.test.ts` — FAIL.

- [ ] **Step 3: Реализовать** `moderation.ts`, правки `push-rules.ts` (`pushSkipReason` получает `mutedBy` и возвращает `"muted_author"` до проверки `read.muted`) и `rules.ts`.

- [ ] **Step 4: Запустить** те же тесты + `npx vitest run src/lib/chat` — PASS.

- [ ] **Step 5: Commit** — `feat(chat): правила жалоб и мьюта, push не идёт скрывшему автора`.

### Task 3: Server actions, письмо, push-получатели, уборка

**Files:**
- Create: `src/lib/actions/chat-moderation.ts`, `src/lib/actions/chat-moderation.test.ts`
- Create: `src/lib/email/chat-report.ts` (чистое: `chatReportEmail(input) → { subject, html }`), `src/lib/email/chat-report.test.ts`
- Create: `src/lib/chat/moderation-server.ts` (`readChatModeration`, server-only)
- Modify: `src/lib/actions/chat.ts:38` — `export` у `requireChatAccess` (и типа `ChatSession`), `removeChatObjects`
- Modify: `src/lib/actions/platform.ts` (рядом с `markFeedbackHandled`, строка ~931)
- Modify: `src/lib/chat/notify-server.ts:69-125` (мьюты в волне участников)
- Modify: `src/lib/chat/retention-server.ts:43-50` (после `chat_purge_events`)
- Modify: `src/lib/i18n/action-errors.ts` только если там ведётся список кодов (проверить `errorCode`).

**Interfaces:**
- Consumes: Task 1 таблицы/функции и типы; Task 2 `canReportMessage`, `canMuteAuthor`, `reportSnapshot`, `REPORT_DAILY_LIMIT`, `REPORT_COMMENT_MAX`.
- Produces:
  - `reportChatMessage(input: { messageId: string; reason: ChatReportReason; comment?: string }): Promise<{ ok: true }>`
  - `unhideReportedMessage(messageId: string): Promise<{ ok: true }>`
  - `muteChatUser(mutedUserId: string): Promise<{ ok: true }>`; `unmuteChatUser(mutedUserId: string): Promise<{ ok: true }>`
  - `listChatModeration(): Promise<{ muted: { userId: string; name: string }[]; hidden: { messageId: string; authorName: string; createdAt: string; excerpt: string }[] }>`
  - `readChatModeration(supabase, companyId, userId): Promise<{ mutedAuthors: string[]; hiddenMessages: string[] }>` — серверный помощник для `chat/page.tsx` (в `src/lib/chat/moderation-server.ts`, два запроса в `Promise.all`).
  - В `platform.ts`: `markChatReportHandled(id: string, handled: boolean): Promise<void>`, `deleteReportedMessage(reportId: string): Promise<{ ok: true; alreadyDeleted: boolean }>`; журнал — `logPlatformAction(userId, orgId, "chat_report_handled" | "chat_report_delete")`.
  - `chatReportEmail({ companyName, createdAt, timezone, reason, comment, snapshot, reporter: { name, email }, author: { name, email }, cabinetUrl }): { subject: string; html: string }`; получатель — `process.env.PLATFORM_ALERT_EMAIL ?? "admin@kepwise.de"`.
  - Коды отказов: `errSessionExpired`, `chatProviderClosed`, `errNoRightsHere`, `errRecordGone`, `chatReportLimit`, `errValueUnsupported` (неизвестная причина / длинный комментарий), демо — как в `assertNotDemo`.

- [ ] **Step 1: Тесты действий** (`chat-moderation.test.ts`, с моками `@/lib/auth/session`, `@/lib/supabase/server`, `@/lib/email/send` по образцу `src/lib/push/push-actions.test.ts`):

```ts
it("своё сообщение — errNoRightsHere", …)             // message.author_id === session.userId
it("сессия поддержки — errNoRightsHere", …)            // observerMode && supportMode
it("повтор по тому же сообщению: hidden=true, письма нет", …) // select вернул свою строку → upsert без sendEmail
it("21-я жалоба за сутки — chatReportLimit", …)
it("мьют владельца — errNoRightsHere", …)              // chat_directory role owner
it("unmute проверяет, что строка удалена", …)         // delete().select() → [] → errRecordGone
it("письмо не уходит из is_demo фирмы и после 10 писем за час", …)
```
и `chat-report.test.ts`: тема содержит название фирмы, html — причину, комментарий, первые 500 знаков снимка, обе почты, ссылку на `/platform#chat-reports`.

- [ ] **Step 2: Запустить** — FAIL.

- [ ] **Step 3: Реализовать** действия по спеку § 5 и § 7 (порядок в `reportChatMessage`: гард → `assertNotDemo` → прочитать сообщение (`company_chat_messages` select `id, author_id, deleted_at, body, attachment_count, posted_from_org_id`) → `chat_directory` для роли и имён → проверки → лимит (count своих строк за 24 ч) → `select id` своей строки по `message_id` → `upsert({ …, hidden: true }, { onConflict: "message_id,reporter_id" })` → если строки не было и фирма не `is_demo` и писем за час < 10 (admin client `count` по `created_at > now-1h`) → `sendEmail`). `deleteReportedMessage`: `requirePlatform()` → admin `rpc("chat_platform_delete_message", { p_report })` → `removeChatObjects(paths)` → `logPlatformAction` → `revalidatePath("/platform")`.

- [ ] **Step 4: `notify-server.ts`** — в `Promise.all` с `membersRes` добавить запрос `company_chat_mutes` (`select user_id`, `eq organization_id companyId`, `eq muted_user_id authorId`, `limit MAX_ROWS`) и передать `mutedBy` в `pickPushRecipients`. `retention-server.ts` — после `chat_purge_events` тот же блок для `chat_purge_reports`.

- [ ] **Step 5: Проверить** — `npx vitest run src/lib/actions/chat-moderation.test.ts src/lib/email src/lib/chat` PASS; `npx tsc --noEmit`; агент `security-guard` на `src/lib/actions/chat-moderation.ts` и правки `platform.ts`.

- [ ] **Step 6: Commit** — `feat(chat): действия жалобы и мьюта, письмо владельцу, удаление платформой`.

### Task 4: Ключи i18n (6 локалей)

**Files:**
- Modify: `src/lib/i18n/messages.ts` только через `npm run i18n:add`.

**Interfaces:**
- Produces ключи (значение — смысл по-русски; немецкий по глоссарию; остальные локали — перевод исполнителя):
  `chatReport` («Пожаловаться» / de «Melden»), `chatReportTitle` («Пожаловаться на сообщение»), `chatReportReasonAbuse` («Оскорбление»), `chatReportReasonThreat` («Угроза»), `chatReportReasonSpam` («Спам»), `chatReportReasonPersonalData` («Личные данные»), `chatReportReasonOther` («Другое»), `chatReportCommentPlaceholder` («Комментарий (необязательно)»), `chatReportSend` («Отправить жалобу»), `chatReportSent` («Жалоба отправлена. Сообщение скрыто у тебя»), `chatReportLimit` («Слишком много жалоб за сутки, попробуй завтра»), `chatReportHint` («Жалобу увидит только поддержка KEPwise, не твоя фирма»), `chatMute` («Скрыть сообщения этого человека» / de «Nachrichten dieser Person ausblenden»), `chatMuteConfirm` («Скрыть сообщения {name}? Увидишь их снова, если включишь в Профиле»), `chatMutedToast` («Сообщения скрыты. Вернуть — в «Настройки → Профиль»»), `chatModerationTitle` («Чат: скрытое»), `chatModerationMuted` («Скрытые люди»), `chatModerationHidden` («Скрытые сообщения»), `chatModerationEmpty` («Ничего не скрыто»), `chatShowAgain` («Показать снова» / de «Wieder anzeigen»), `chatDeletedByPlatform` («Удалено KEPwise по жалобе»), `chatFormerMember` (если ключа ещё нет — «Бывший участник»), `chatReportsInbox` («Жалобы на сообщения»), `chatReportsEmpty` («Жалоб нет»), `chatReportDelete` («Удалить сообщение»), `chatReportDeleteConfirm` («Удалить это сообщение у всех в фирме? Отменить нельзя»), `chatReportMessageGone` («Сообщение уже удалено»), `chatReportAuthorErased` («Автор стёрт»), `chatReportNoEmail` («Письмо не отправлялось»), `chatReportOpenChat` («Открыть чат фирмы»), `chatReportReporter` («Пожаловался»), `chatReportAuthor` («Автор»), `chatReportAttachments` («Вложений: {n}»), `accessChatReportHandled` («Жалоба на сообщение отмечена разобранной»), `accessChatReportDelete` («Сообщение удалено по жалобе»).

- [ ] **Step 1:** Проверить, какие ключи уже есть: `grep -n "chatFormerMember\|handledDone\|markHandled" src/lib/i18n/messages.ts` — существующие не добавлять, в UI использовать их.
- [ ] **Step 2:** Добавить каждый отсутствующий ключ командой `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`.
- [ ] **Step 3:** `npx vitest run src/lib/i18n` — PASS (паритет, глоссарий, кириллица в нерусских локалях).
- [ ] **Step 4: Commit** — `feat(i18n): ключи жалоб и мьюта в чате`.

### Task 5: Чат — меню, шторка жалобы, фильтр ленты

**Files:**
- Create: `src/components/chat/report-sheet.tsx`, `src/components/chat/report-sheet.test.tsx`
- Modify: `src/components/chat/chat-screen.tsx` (props строка 47; `menu=` ~779; `MessageMenu` ~1100; `setMessages` точки: 298, 376, 389, 392, 416, 478, 502, 590, 601 — обернуть входящие списки `applyModeration`), `src/components/chat/chat-screen.test.tsx` (если есть; иначе создать минимальный)
- Modify: `src/app/(app)/chat/page.tsx:75-86` (волна) и `:147-166` (props)

**Interfaces:**
- Consumes: Task 2 (`canReportMessage`, `canMuteAuthor`, `applyModeration`, `REPORT_REASONS`, `REPORT_REASON_KEYS`), Task 3 (`reportChatMessage`, `muteChatUser`, `readChatModeration`), Task 4 ключи.
- Produces: `ChatScreen` новые props `moderation: { mutedAuthors: string[]; hiddenMessages: string[] }` и `isDemo: boolean`; `ReportSheet({ message, onClose, onSent }: { message: ChatFeedMessage; onClose: () => void; onSent: () => void })`; `MessageMenu` новые props `onReport: (() => void) | null`, `onMute: (() => void) | null`.
- Экспортировать из `chat-screen.tsx` чистую `export function menuEnabled(m, ctx: { canWrite; userId; isAdmin; now; canReport }): boolean` = прежнее условие `|| ctx.canReport`.

- [ ] **Step 1: Тесты** — `report-sheet.test.tsx`: пять причин отрисованы (`REPORT_REASON_KEYS` значения как тексты ключей), «Отправить» заблокирована без причины, после выбора и нажатия зовётся `reportChatMessage` с `{ messageId, reason, comment }` и `onSent`; комментарий длиннее 1000 режется счётчиком. В `chat-screen.test.tsx`: `menuEnabled({ canWrite: false, userId: "me", isAdmin: false, now, canReport: true })` → `true`; `applyModeration` применён к `props.initial` (рендер с `moderation.mutedAuthors=["b"]` не показывает текст сообщения автора b).

- [ ] **Step 2: Запустить** — FAIL.

- [ ] **Step 3: Реализовать**: в `MessageMenu` два пункта под реакциями (иконки `flag` и ближайшая «скрыть» из `AppIcon` — проверить список имён в `src/components/ui/app-icon.tsx`); `onReport` открывает `ReportSheet` (та же шторка-портал, стиль `MessageMenu`), `onSent` → `setMessages((cur) => cur.filter((x) => x.id !== m.id))` и `setNotice(t("chatReportSent"))`; `onMute` → `confirm(tFormat("chatMuteConfirm", { name }))` → `muteChatUser` → добавить автора в `mutedAuthors` состояние → `setMessages(applyModeration)` → notice. Состояние модерации — `useState` из props; `applyModeration` на каждом входе сообщений и в `useMemo` ленты. В `chat/page.tsx`: `readChatModeration(supabase, companyId, session.userId)` в первую волну `Promise.all`, `isDemo={isDemoSession(session)}`.

- [ ] **Step 4: Проверить** — `npx vitest run src/components/chat` PASS; `npx tsc --noEmit`; `npm run lint`.

- [ ] **Step 5: Визуальная проверка** (регламент): `npm run dev` в worktree (порт из скилла `local-stack`), вход обычным сотрудником сида (не админом), чат → долгое нажатие на чужое сообщение → меню с двумя пунктами → жалоба → сообщение пропало, тост; скриншот через Playwright MCP в `.playwright-mcp/` (потом удалить).

- [ ] **Step 6: Commit** — `feat(chat): «Пожаловаться» и «Скрыть человека» в меню сообщения`.

### Task 6: Профиль — раздел «Чат: скрытое»

**Files:**
- Create: `src/components/settings/chat-moderation-section.tsx`, `src/components/settings/chat-moderation-section.test.tsx`
- Modify: `src/app/(app)/settings/profile/page.tsx:114-128` (после push-секции, до ИИ)

**Interfaces:**
- Consumes: Task 3 `listChatModeration`, `unmuteChatUser`, `unhideReportedMessage`; Task 4 ключи.
- Produces: `ChatModerationSection({ timezone }: { timezone: string })` — клиентский, грузит `listChatModeration()` в `useEffect`, два списка с кнопками «Показать снова», пустое состояние `chatModerationEmpty`.

- [ ] **Step 1: Тест** — с моком действий: при пустом ответе — текст `chatModerationEmpty`; при `muted=[{userId:"b",name:"Боб"}]` кнопка «Показать снова» зовёт `unmuteChatUser("b")` и строка исчезает; `hidden` показывает `excerpt` и дату.
- [ ] **Step 2:** FAIL → реализовать → PASS.
- [ ] **Step 3:** В `page.tsx` секция рендерится при `Boolean(session.membership) && !demo` (переменная `demo` там уже есть), `id="chat-moderation"`, иконка `chat`.
- [ ] **Step 4:** `npx vitest run src/components/settings` PASS; `npx tsc --noEmit`.
- [ ] **Step 5: Commit** — `feat(profile): раздел «Чат: скрытое» — вернуть скрытых людей и сообщения`.

### Task 7: Кабинет платформы — секция жалоб

**Files:**
- Create: `src/components/platform/chat-reports-section.tsx`, `src/components/platform/chat-reports-section.test.tsx`
- Modify: `src/app/(app)/platform/page.tsx` (волна строка ~136-156: `admin.from("company_chat_reports").select("*").order("created_at",{ascending:false}).limit(50)`; карта `ACCESS_ACTION_KEY` — `chat_report_handled: "accessChatReportHandled"`, `chat_report_delete: "accessChatReportDelete"`; рендер после `feedbackInbox`)

**Interfaces:**
- Consumes: Task 3 `markChatReportHandled`, `deleteReportedMessage`; Task 1 тип `ChatReport`; Task 4 ключи; `emailsByUserIds` для почт; `orgName` карта на странице; `companySupportState` — для показа ссылки «Открыть чат».
- Produces: `ChatReportsSection({ reports, orgNames, emails, supportOpen, timezone, locale })` где `reports: (ChatReport & { messageAlive: boolean })[]` (`messageAlive` — страница узнаёт одним запросом `company_chat_messages.select("id").in("id", ids).is("deleted_at", null)` админ-клиентом), `supportOpen: Record<orgId, boolean>`; `emailed: boolean` считать на странице как «не is_demo и порядковый номер письма за час ≤ 10» — упростить: показывать `chatReportNoEmail` только для фирм `is_demo`.

- [ ] **Step 1: Тест** — пустой список → `chatReportsEmpty`; строка с `handled_at=null` идёт раньше разобранной; при `messageAlive=false` кнопки «Удалить сообщение» нет и виден `chatReportMessageGone`; `author_id=null` → `chatReportAuthorErased`.
- [ ] **Step 2:** FAIL → реализовать (серверные формы `action={async () => {"use server"; …}}` как у feedback; подтверждение удаления — `confirm`-диалог клиентской кнопкой-обёрткой, образец `src/components/ui/confirm-dialog.tsx`) → PASS.
- [ ] **Step 3:** `npx tsc --noEmit`; `npm run lint`; визуально: вход платформенным админом сида → `/platform` → секция с посевной жалобой → «Удалить сообщение» → в чате фирмы надгробие «Удалено KEPwise по жалобе».
- [ ] **Step 4: Commit** — `feat(platform): жалобы на сообщения в кабинете, удаление по жалобе`.

### Task 8: Сид и документы

**Files:**
- Modify: `scripts/seed-pilot.ts` (новая `seedChatModeration(orgId, userIdByEmail)` после `seedWorktime`, строка ~5554; сообщения — прямой `insert` в `company_chat_messages` админ-клиентом, как `src/lib/demo/seed.ts:2314`)
- Modify: `src/lib/assistant/app-guide.ts` (раздел чата, рядом со строкой 134), `mobile/appstore/review-notes.md` (абзац 1.2 и текст Notes), `qa/decisions.md` (строка про владельца/админа)

- [ ] **Step 1:** Сид: 5 сообщений от трёх сотрудников пилотной фирмы (не `IMP01`), одна жалоба (reporter — обычный водитель, reason `abuse`, comment «Это уже не первый раз», снимок = body), один мьют того же водителя на другого водителя. `npm run seed` проходит; `qa:map` не требует правок (новых маршрутов нет).
- [ ] **Step 2:** `app-guide.ts`: абзац «Пожаловаться и скрыть человека» — куда уходит жалоба (только поддержка KEPwise, не админы фирмы), что сообщение скрывается только у пожаловавшегося, кого скрыть нельзя (владелец, админ, поддержка), где отменить («Настройки → Профиль → Чат: скрытое»), что поддержка может удалить сообщение по жалобе и фирма увидит это в журнале доступа. `npx vitest run src/lib/assistant` PASS.
- [ ] **Step 3:** `review-notes.md` — абзац 1.2 переписать по спеку § 11; в Notes добавить строку `Report / hide: long-press any colleague's message → "Report" (reason + comment) or "Hide this person"; reports go to the KEPwise operator, who can remove the message; undo in Settings → Profile → Chat.`; «Демо-аккаунт» — фирма обычная, не демо.
- [ ] **Step 4:** `qa/decisions.md` — пункт «Владельца и админа фирмы в чате скрыть нельзя (20.10)» с «Почему» и «Пересматривать».
- [ ] **Step 5: Commit** — `docs(chat): сид жалоб, справочник ассистента, заметки для ревью`.

> «Что нового» 0.93.0 и CHANGELOG — в общем релизном шаге плана Face ID (Task 8 там), одной записью на оба изменения.
