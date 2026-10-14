# Reklamationen GLS — ядро: план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Довести существующий модуль жалоб до первой очереди ТЗ GLS: поля Task Report, посылки, тип в два уровня, срок в рабочих днях, итоги, лента, определение водителя.

**Architecture:** Расширяем `complaints` (старые колонки живут, синхронизирует триггер), две новые таблицы, definer-функции дают праву `claims` узкий доступ к водителям и турам. Вся оценка (срок, водитель, переходы статусов) — чистые функции с тестами; server actions только гард + запись + журнал.

**Tech Stack:** Next.js (App Router, server actions — читать `node_modules/next/dist/docs/` перед новым API), Supabase Postgres + RLS, Vitest, Anthropic SDK (Haiku vision).

**Spec:** `docs/superpowers/specs/2026-10-14-gls-reklamationen-core-design.md` — читать целиком перед любой задачей; разделы цитируются ниже по названию.

## Global Constraints

- Право модуля — `claims`; запись только через `canEditModule(session, "claims")`; ошибки — `new ActionError("код")`.
- Даты: сервер — `todayIn(session.organization.timezone)`, клиент — `localToday()`; никогда `toISOString().slice(0,10)`.
- Выборки жалоб и комментариев — `readAll` с `.order()` + `.range()`.
- `.delete()` / `.update()` с `.select("id")` и проверкой длины.
- i18n: каждый ключ через `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`; термины GLS (Task, Fälligkeit, POD Unstimmigkeit, ASE, PaketShop, Umverfügung, Abholung, Befragung, Ermahnung) не переводятся.
- Рабочие дни жалоб — пн–пт всегда; срок = конец дня (поступление + 3 р.д.) в поясе фирмы.
- Миграции: номер — следующий свободный на момент написания (на `main` последняя 256; сверить `git ls-tree origin/<ветки>` других worktree). Старые миграции не править. После каждой — `npm run db:reset`.
- Миграцию пользователь применяет в облаке сам; код, зависящий от неё, не пушится до записи в `supabase/CLOUD.md`.
- Коммиты: автор `XaMeli0H <dizertot@gmail.com>`, последняя строка `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`. Пуш — только по просьбе.

## Review Focus

1. Сотрудник **только с `claims: edit`** (без fleet/hr/scheduling) открывает список, форму и карточку — имена водителей, туры, кандидаты и история видны. → тест в Task 2 (смоук `claims_only_sees_drivers`) и прогон в Task 12.
2. Старый код (ассистент `update_complaint_status`, `demo/seed.ts`) пишет только `type` / `internal_status` — новые колонки не портятся. → смоук Task 1 `legacy_insert_keeps_values`, `legacy_status_update_keeps_kind`.
3. Жалоба получена в пятницу перед праздником / 31.12 — срок не попадает на выходной и праздник. → тест Task 3 `addWorkingDays`.
4. Доставка 38 дней назад, тур с тех пор переименован и сменил водителя — подставляется водитель на дату, а не нынешний. → тест Task 4 `renamed tour, regular changed after date`.
5. Повторный Task Report с тем же TSK, но другими пробелами — не создаёт дубль. → смоук Task 1 `task_key_unique_ignores_spaces` + тест Task 6.

---

### Task 1: Миграция A — колонки, бэкфилл, триггеры, новые таблицы

**Files:**
- Create: `supabase/migrations/<ts>_257_complaints_gls_core.sql`
- Create: `scripts/complaints-smoke.sql` (образец — `scripts/workshop-smoke.sql`: `begin … rollback`, `set local role authenticated` + `request.jwt.claims`, последняя строка `COMPLAINTS SMOKE OK`)
- Modify: `src/types/database.ts` (тип `Complaint`, новые `ComplaintParcel`, `ComplaintComment`, юнионы `ComplaintKind`, `ComplaintStatus`, `ComplaintResolution`, `ComplaintDriverSource`)

**Interfaces:**
- Produces: колонки и таблицы ровно по разделу спека «Модель данных»; TS-типы:
  `ComplaintKind = "information"|"not_received"|"wrong_delivery"|"ase_place"|"parcelshop"|"not_delivered"|"redirect_ignored"|"pickup"|"damage"|"other"`,
  `ComplaintStatus = "open"|"waiting_gls"|"resolved"|"lost"|"no_consequence"|"archived"`,
  `ComplaintResolution = "signature"|"lost"|"answered"`,
  `ComplaintDriverSource = "gls_name"|"plan"|"flex_help"|"regular_logged"|"regular_current"|"manual"`,
  `GlsFlags = { warning?: boolean; interview?: boolean; geo_match?: boolean }`.

- [ ] **Step 1: Скилл `new-migration`** — шаблон файла и порядок облака оттуда.
- [ ] **Step 2: Смоук-секции (падающие)** в `scripts/complaints-smoke.sql`:
  - `backfill_status`: строки 017-вида (`resolved`; `submitted`; `accepted`+`open`; `rejected`+`in_progress`; `open`) → `resolved`(closed_at=updated_at) / `waiting_gls` / `waiting_gls` / `waiting_gls` / `open`; `gls_status` исходных строк не изменился.
  - `backfill_legacy`: незакрытая не-information → `due_legacy = true`, `due_at is null`.
  - `legacy_insert_keeps_values`: insert без `kind`/`status`, `type='damage'`, `internal_status='resolved'` → `kind='damage'`, `status='resolved'`, `closed_at` не null, `type` остался `damage`.
  - `legacy_status_update_keeps_kind`: строка `kind='wrong_delivery'`; update только `internal_status='resolved'` → `kind` = `wrong_delivery`, `status='resolved'`.
  - `gls_only_update_keeps_status`: `status='lost'`; update `gls_status='accepted'` → `status` = `lost`.
  - `new_writes_old`: update `status='waiting_gls'` → `internal_status='in_progress'`, `gls_status='submitted'`; update `status='open'` → `closed_at`, `resolution` null.
  - `task_key_unique_ignores_spaces`: `'TSK DE2000 0204344'` и `'tskde2000  0204344'` в одной организации → 23505; в другой — ок.
  - `parcel_base`: `'481529158714'` → `'48152915871'`; `'48152915871'` → тот же; `'48 1529 158714'` → `'48152915871'`.
  - `photo_path_own_org`: insert комментария / update `source_photo_paths` с путём `<чужая org>/complaints/x.jpg` → исключение; `<своя>/complaints/x.jpg` → ок.
  - `comments_append_only`: под `authenticated` update и delete `complaint_comments` → permission denied.
  - `org_change_guard`: update `organization_id` у `complaint_parcels` / `complaint_comments` под `authenticated` → отказ.
- [ ] **Step 3:** `npm run db:reset` с пустой миграцией → смоук падает на первой секции.
- [ ] **Step 4: Написать миграцию** в порядке «колонки → бэкфилл → триггеры» (спек, Н2). Генерируемые: `parcel_base = case when d ~ '^\d{12}$' then left(d,11) else d end`, где `d = regexp_replace(parcel_number,'\s','','g')`; `gls_task_key = upper(regexp_replace(gls_task_no,'\s','','g'))`. Триггер синхронизации — правила раздела «Синхронизация старых колонок» дословно. Триггер путей — `every path like organization_id::text || '/complaints/%'`. RLS новых таблиц — копия политик `complaints` на хелперах `verified_uid()`-семейства; `revoke update, delete on complaint_comments from authenticated`; `zzz_org_change_guard` на обе таблицы (как в 194).
- [ ] **Step 5:** `npm run db:reset && docker exec -i supabase_db_kepwise psql -U postgres -d postgres -v ON_ERROR_STOP=1 < scripts/complaints-smoke.sql` → `COMPLAINTS SMOKE OK`; `npm run qa:grants` зелёный.
- [ ] **Step 6:** Типы в `database.ts`; `npx tsc --noEmit` без новых ошибок.
- [ ] **Step 7: Агент `migration-guard`** по файлу; исправить находки.
- [ ] **Step 8: Commit** `feat(complaints): миграция 257 — поля GLS, итоги, посылки, лента`.

### Task 2: Миграция B — видимость для claims, история, перевод, витрина ИИ

**Files:**
- Create: `supabase/migrations/<ts>_258_complaints_claims_visibility.sql`
- Modify: `scripts/complaints-smoke.sql` (новые секции), реестр функций `qa:rls` (`scripts/qa-rls.mjs` — по образцу соседних записей)

**Interfaces:**
- Produces (SQL, все `security definer`, `set search_path = public`, `revoke all from public, anon`, `grant execute to authenticated`):
  - `complaint_people(p_org uuid, p_on date) returns table(id uuid, full_name text, is_active bool, worked_on_date bool)`
  - `complaint_people_names(p_org uuid, p_ids uuid[]) returns table(id uuid, full_name text)`
  - `complaint_tours(p_org uuid) returns table(id uuid, tour_number text, is_archived bool)`
  - `complaint_driver_evidence(p_org uuid, p_on date, p_tour_numbers text[]) returns table(employee_id uuid, full_name text, is_active bool, source text, tour_number text, logged_at timestamptz, absent bool)` — `source ∈ plan | flex_help | regular_logged | regular_current`; для `regular_logged` отдаёт **все** события `assigned`/`unassigned` тура (оценка в коде), `logged_at` = `created_at` события.
  - Переопределены: `audit_entity_events` (ветка `complaint`), `move_employee_to_location` (от версии 245), `ai.complaints`.

- [ ] **Step 1: Смоук-секции (падающие):**
  - `claims_only_sees_drivers`: пользователь `claims: edit` без других модулей → `complaint_people` и `complaint_tours` непусты; прямой `select from employees` — 0 строк.
  - `no_claims_sees_nothing`: участник без `claims` → все четыре функции 0 строк.
  - `names_only_drivers_or_referenced`: офисный не-водитель без жалоб → не возвращается; водитель → возвращается.
  - `evidence_window`: `p_on = current_date - 181` → 0 строк; `current_date + 1` → 0 строк.
  - `evidence_renamed_tour`: тур «6400» переименован в «6500» после даты (событие `updated` с `from/to`) → запрос по `'6400'` на дату находит этот тур.
  - `evidence_absent`: кандидат с отпуском/больничным на дату → `absent = true`; соседний день → `false`.
  - `audit_complaint_branch`: неадмин `claims` получает события жалобы; без `claims` — `forbidden`.
  - `move_keeps_conflicting_task`: в целевом депо уже есть жалоба с тем же `gls_task_key` → перевод сотрудника проходит, конфликтная жалоба остаётся, `complaints_kept = 1`; лента и посылки остальных переехали.
- [ ] **Step 2:** прогон смоука → падает на новых секциях.
- [ ] **Step 3: Написать миграцию.** Окно `p_on` — `between current_date - 180 and current_date`. Отсутствие — по тем же таблицам, что отпуск/больничный в `tourenplanung/board.ts` (только факт, без причины). Номер тура на дату: тур, у которого `tour_number = n` и нет события `updated` с `from.tour_number = n` после `p_on`, **или** тур с событием `updated` после `p_on`, где `from.tour_number = n`.
- [ ] **Step 4:** `db:reset` + смоук → `COMPLAINTS SMOKE OK`; `npm run qa:rls` и `qa:grants` зелёные.
- [ ] **Step 5: Агент `migration-guard`**; исправить.
- [ ] **Step 6: Commit** `feat(complaints): миграция 258 — водители для claims, история, перевод`.

### Task 3: Чистая логика — срок, номера, причины, переходы

**Files:**
- Create: `src/lib/scheduling/working-days.ts` + `.test.ts`
- Create: `src/lib/complaints/deadline.ts` + `.test.ts`
- Create: `src/lib/complaints/reason-map.ts` + `.test.ts`
- Create: `src/lib/complaints/status.ts` + `.test.ts`
- Modify: `src/lib/complaints/calc.ts` (удалить `isOverdue` по `updated_at` после Task 10; здесь — не трогать)

**Interfaces:**
- Produces:
  - `addWorkingDays(date: string, n: number, holidays: ReadonlyMap<string, unknown>): string` — пн–пт, ISO-даты.
  - `computeDueAt(input: { receivedOn: string; kind: ComplaintKind; documentDueAt?: string | null }, holidays: ReadonlyMap<string, unknown>, timeZone: string): { dueAt: string | null; fromDocument: boolean }` — `dueAt` ISO с поясом (конец дня 23:59:59 в `timeZone`).
  - `deadlineState(c: { status: ComplaintStatus; kind: ComplaintKind; due_at: string | null; due_legacy: boolean }, now: Date, today: string, holidays): { tone: "none"|"ok"|"today"|"overdue"|"legacy"|"uncomputed"; workdaysLeft?: number; daysOverdue?: number }`
  - `normalizeTaskNo(s: string): string` (одиночные пробелы, trim), `taskKey(s: string): string` (как в БД), `parcelBase(s: string): string` (как в БД).
  - `suggestKind(carrier: string, category: string, reason: string): ComplaintKind | null` — таблица ТЗ 5.3; неизвестное → `null` (форма покажет «Прочее» как выбор человека).
  - `isClosed(s: ComplaintStatus): boolean`; `allowedActions(s: ComplaintStatus): ("answered"|"close"|"reopen")[]` — `open` → answered, close; `waiting_gls` → close, reopen; закрытые и `archived` → reopen.

- [ ] **Step 1: Тесты:**
  - `addWorkingDays("2026-09-04", 3, empty)` (пт) → `"2026-09-09"` (ср); с праздником `2026-10-05` в карте `addWorkingDays("2026-10-02", 3, h)` → `"2026-10-08"`; `addWorkingDays("2026-12-30", 3, holidaysBetween(2026,2027,"BE"))` → `"2027-01-05"`.
  - `computeDueAt({receivedOn:"2026-09-07", kind:"not_received"}, empty, "Europe/Berlin")` → `dueAt` = `2026-09-10T23:59:59+02:00` в UTC (`2026-09-10T21:59:59.000Z`), `fromDocument:false`; с `documentDueAt:"2026-09-10T08:53:52+02:00"` → оно и `true`; `kind:"information"` → `null`.
  - `deadlineState`: information → `none`; `due_legacy` → `legacy`; `open` без `due_at` и не legacy → `uncomputed`; срок сегодня → `today`; вчера → `overdue`, `daysOverdue:1`; `waiting_gls` с прошедшим сроком → `none`.
  - `taskKey("TSK DE2000 0204344") === taskKey("tskde2000  0204344")`; `parcelBase("481529158714") === "48152915871"`.
  - `suggestKind("GLS","POD Unstimmigkeit","Paket an falscher Adresse zugestellt")` → `"wrong_delivery"`; `("GLS","Service Qualität – Info","Beschwerde Zusteller:in")` → `"information"`; `("GLS","x","y")` → `null`; `("DPD", …)` → `null`.
  - `allowedActions` — по таблице выше.
- [ ] **Step 2:** `npx vitest run src/lib/scheduling/working-days.test.ts src/lib/complaints/` → FAIL.
- [ ] **Step 3:** Реализация (таблица причин — ТЗ 5.3 из спека, без угадывания DPD/Hermes).
- [ ] **Step 4:** те же тесты → PASS.
- [ ] **Step 5: Commit** `feat(complaints): срок в рабочих днях, ключи номеров, подсказка типа`.

### Task 4: Чистая логика — определение водителя

**Files:**
- Create: `src/lib/complaints/driver-resolve.ts` + `.test.ts`

**Interfaces:**
- Consumes: строки `complaint_driver_evidence` (Task 2) как
  `EvidenceRow = { employee_id: string; full_name: string; is_active: boolean; source: "plan"|"flex_help"|"regular_logged"|"regular_current"; tour_number: string; logged_at: string | null; absent: boolean; event?: "assigned"|"unassigned" }`.
- Produces:
  `resolveComplaintDriver(input: { on: string; byReceivedDate: boolean; glsName?: string; nameIndex: Map<string, string[]>; evidence: EvidenceRow[] }): DriverResolution`
  `DriverResolution = { driverId: string | null; source: ComplaintDriverSource | null; needsCheck: boolean; candidates: { employeeId: string; fullName: string; reason: "plan"|"flex_help"|"regular_logged"|"regular_current"|"gls_name"|"same_day_change"; tourNumber?: string; absent: boolean; inactive: boolean }[]; together: boolean }`
  (`nameIndex` — ключ `nameRefKeys` → **все** id с этим ключом; `together` = законно двое на тур-день.)

- [ ] **Step 1: Тесты** (каждый — именованный `it`):
  - `gls name, single match` → driverId, `source:"gls_name"`, `needsCheck:false`.
  - `gls name ambiguous (two employees same key)` → driverId null, два кандидата `gls_name` (U4).
  - `garbage name "N/A" / "Jo"` → имя игнорируется.
  - `plan replacement wins over regular` → `plan`.
  - `plan + flex_help same tour-day` → driverId null, два кандидата, `together:true`.
  - `regular_logged: assigned before date, nothing after` → `regular_logged`, `needsCheck:false`.
  - `renamed tour, regular changed after date` (assigned A до даты, assigned B после) → A.
  - `events only after date` → null, кандидатов нет (U1а).
  - `assigned on the delivery day` → null, оба кандидата `same_day_change` (U1в).
  - `no events at all → regular_current` → driverId, `needsCheck:true`.
  - `two tour numbers point to different people` → null, оба кандидата с `tourNumber`.
  - `byReceivedDate` → `needsCheck:true` при любом источнике.
  - `absent flag passes through to candidate` → `absent:true`.
- [ ] **Step 2:** `npx vitest run src/lib/complaints/driver-resolve.test.ts` → FAIL.
- [ ] **Step 3:** Реализация по таблице «знает / предполагает» спека.
- [ ] **Step 4:** PASS.
- [ ] **Step 5: Commit** `feat(complaints): определение водителя по дате и турам`.

### Task 5: Серверное чтение через definer-функции

**Files:**
- Create: `src/lib/complaints/people-server.ts`
- Modify: `src/lib/complaints/query.ts` (имена водителей через `complaint_people_names`; `getComplaintDrivers` → `getComplaintPeople`; новые поля в `ComplaintListItem`; `overdue` → `deadline` из `deadlineState`)

**Interfaces:**
- Consumes: Task 2 RPC, Task 3 `deadlineState`, Task 4 `resolveComplaintDriver`.
- Produces:
  - `getComplaintPeople(orgId: string, on: string): Promise<{ id: string; full_name: string; is_active: boolean; worked_on_date: boolean }[]>`
  - `getComplaintPeopleNames(orgId: string, ids: string[]): Promise<Map<string, string>>`
  - `getComplaintTours(orgId: string): Promise<{ id: string; tour_number: string; is_archived: boolean }[]>`
  - `resolveDriverServer(orgId: string, input: { deliveredAt?: string | null; receivedOn: string; tourNumbers: string[]; glsName?: string }, timeZone: string): Promise<DriverResolution>` — дата доставки в поясе фирмы; без неё — `receivedOn` и `byReceivedDate:true`.
  - `orgHolidays(session): Promise<{ holidays: Map<string, HolidayKey>; stateMissing: boolean }>` — через `holidaysByOrg` для текущей организации, годы текущий−1…текущий+1.
  - `ComplaintListItem` получает `deadline: ReturnType<typeof deadlineState>`, `tourNumber: string` (из `gls_tour_no`).
- [ ] **Step 1:** Реализация; сбой RPC в `getComplaints` при `strict` → throw (как сейчас).
- [ ] **Step 2:** `npx vitest run src/lib/complaints src/lib/qa` и `npx tsc --noEmit` → зелёные (сторожа `unbounded-select`, `utc-dates`, `audit-log-read`).
- [ ] **Step 3: Commit** `feat(complaints): водители и туры для claims через функции базы`.

### Task 6: Server actions

**Files:**
- Modify: `src/lib/actions/complaints.ts`
- Modify: `src/lib/complaints/photo-paths.ts` (`deletableComplaintPaths(paths, companyOrgIds)`)
- Modify: `src/lib/actions/complaints.guard.test.ts`

**Interfaces:**
- Consumes: Task 3, Task 5.
- Produces (все `"use server"`, гард `requireClaimsAccess`):
  - `ComplaintInput` расширен полями спека: `parcelNumber: string` (обязателен, иначе `ActionError("parcel_required")`), `extraParcels?: string[]`, `deliveredAt?: string|null` (локальное `YYYY-MM-DDTHH:mm`), `deliveredInfo?`, `deliveryAddress?`, `kind: ComplaintKind`, `carrierCategory?`, `carrierReason?`, `glsTaskNo?`, `glsTaskStatus?`, `documentDueAt?: string|null`, `glsTourNo?`, `glsVehicleNo?`, `glsDriverName?`, `glsFlags?`, `infoRaw?`, `handwrittenNote?`, `taskEvents?`, `parcelEvents?`, `driverSource?: ComplaintDriverSource|null`, `driverByReceivedDate?: boolean`. Старые `type`/`glsStatus`/`internalStatus` из входа убираются (их ведёт триггер).
  - `addComplaint(input): Promise<string>` — считает `due_at` сервером; `gls_task_key`-дубль → `ActionError("complaint_task_exists:<id>")`; `tour_id` — только если тур с номером уже есть (`findTourByNumber` через `complaint_tours`, без создания).
  - `updateComplaint(input & { id })` — пересчёт срока, если `due_from_document=false` и поменялись `kind`/`occurredOn`; смена `driver_id` → журнал `complaint_driver_changed {from,to,source}`; доп. посылки — заменить набор (delete с `.select("id")` + insert).
  - `markAnswered(id, note?: string, filePaths?: string[])`, `closeComplaint(id, resolution: "signature"|"lost", note?, filePaths?)`, `reopenComplaint(id, due: { dueOn?: string; documentDueAt?: string })` — проверка по `allowedActions`, иначе `ActionError("complaint_bad_transition")`; журнал `complaint_status_changed`; комментарий с файлом — в ленту.
  - `addComplaintComment(id, body: string, filePaths: string[])`, `cancelComplaintComment(commentId)` — автор или админ, служебным ключом, файлы удаляются, журнал `complaint_comment_removed`; иначе `ActionError("comment_cancel_denied")`.
  - `findComplaintDuplicates(input: { glsTaskNo?: string; parcelNumbers: string[]; carrierReason?: string }): Promise<{ byTask?: { id: string; status: ComplaintStatus }; byParcel: { id: string }[] }>`
  - `previewDriver(input)` → `resolveDriverServer` (для формы), `previewDueAt(input)` → `{ dueAt, stateMissing }`.
  - `deleteComplaint` — порядок спека «Удаление жалобы»; пути через `deletableComplaintPaths(…, company_org_ids)`.
- [ ] **Step 1: Тесты-гарды** в `complaints.guard.test.ts` (по образцу существующих): каждое новое действие без права → `ActionError`; `closeComplaint` из `resolved` → `complaint_bad_transition`; `cancelComplaintComment` чужим не-админом → `comment_cancel_denied`; `deletableComplaintPaths(["<другая фирма>/complaints/a.jpg"], [own])` → `[]`, путь соседнего депо компании → принят.
- [ ] **Step 2:** `npx vitest run src/lib/actions/complaints.guard.test.ts src/lib/complaints` → FAIL.
- [ ] **Step 3:** Реализация.
- [ ] **Step 4:** PASS; `npm run test:run` — сторожа `action-error`, `delete-result` зелёные.
- [ ] **Step 5: Агент `security-guard`** по `src/lib/actions/complaints.ts`; исправить.
- [ ] **Step 6: Commit** `feat(complaints): итоги, лента, срок и журнал водителя в действиях`.

### Task 7: Vision и пакетная загрузка

**Files:**
- Modify: `src/lib/assistant/complaint-photo.ts` (+ тест нормализации `complaint-photo.test.ts`, создать если нет)
- Modify: `src/lib/complaints/batch.ts` (+ `batch.test.ts`), `src/components/complaints/photo-batch.tsx`, `src/app/(app)/complaints/from-photos/page.tsx`

**Interfaces:**
- Produces: `ComplaintExtraction` с полями раздела спека «Распознавание»; `toComplaintInput(e: ComplaintExtraction, today: string): Partial<ComplaintInput>`; дубль в пакете — по `taskKey`, затем `parcelBase`.
- [ ] **Step 1: Тесты нормализации:** `parcelNumber "48152915871 4"` → `"481529158714"`; `glsVehicleNo` и `tourNumber` раздельно; `deliveredAt "31.07.2026 10:41:46"` → `"2026-07-31T10:41"`; флаги из `infoRaw` с «Y (Befragung)», «N (Ermahnung)», «Geodaten stimmen überein» → `{interview:true, warning:false, geo_match:true}`; мусорные `taskEvents` (не массив) → `[]`; длинные строки обрезаются.
- [ ] **Step 2:** FAIL → реализация (схема инструмента + нормализация; описание `parcelNumber` больше не отрезает контрольную цифру; Abholung-субподрядчик — явно «not ours»).
- [ ] **Step 3:** Пакет: карточка заполняет новые поля, дубль по TSK показывает ссылку «уже есть». PASS `batch.test.ts`.
- [ ] **Step 4: Commit** `feat(complaints): распознавание Task Report и Paketdaten целиком`.

### Task 8: Форма жалобы

**Files:**
- Modify: `src/components/complaints/complaint-form.tsx` (разбить: создать `src/components/complaints/driver-block.tsx`, `parcels-field.tsx`, `gls-document-fields.tsx`)
- Modify: `src/app/(app)/complaints/new/page.tsx`, `src/app/(app)/complaints/[id]/edit/page.tsx` (данные волной `Promise.all`: туры, люди на дату, праздники)

**Interfaces:**
- Consumes: Task 5 (`getComplaintTours`, `getComplaintPeople`, `orgHolidays`), Task 6 (`previewDriver`, `previewDueAt`, `findComplaintDuplicates`, `addComplaint`, `updateComplaint`).
- [ ] **Step 1:** Секции 1–6 раздела спека «Экраны → Форма»; блок «Водитель» — источник, «проверить», кандидаты (`together` — без красного), ручной выбор (уволенные с пометкой); пустые состояния U9 дословно по смыслу спека; срок с пояснением «земля не задана» для `stateMissing`; дубль TSK → «Эта задача уже есть» + ссылка + «Вернуть в работу», если закрыта.
- [ ] **Step 2:** i18n-ключи (`npm run i18n:add`), `npm run test:run` (`messages`, `keys-exist`, `glossary`).
- [ ] **Step 3: Визуальная проверка** под аккаунтом «только claims: edit» (Task 12 сид; до него — локально временно выдать право): создать жалобу из теста ТЗ (TSK DE2000 0204344, посылка 481529158714, доставка 31.07.2026 10:41, туры 6472/6474) на ширине телефона; скриншот, убрать после.
- [ ] **Step 4: Commit** `feat(complaints): форма с документом GLS, посылками, сроком и водителем`.

### Task 9: Список и карточка

**Files:**
- Modify: `src/app/(app)/complaints/page.tsx`, `src/app/(app)/complaints/[id]/page.tsx`
- Create: `src/components/complaints/deadline-badge.tsx`, `close-actions.tsx`, `comment-feed.tsx`, `complaint-history.tsx`
- Delete: `src/components/complaints/status-form.tsx` (заменён `close-actions`)

**Interfaces:**
- Consumes: Task 3 `deadlineState`, `allowedActions`; Task 5; Task 6 действия; `src/lib/audit/entity-events.ts` (`entityType: "complaint"`, без strict — при отказе блок скрыт).
- [ ] **Step 1:** Список: вкладки «Активные · Ждут GLS · Закрытые» (`?view=`), сортировка активных по сроку, бессрочные в конце, бейдж срока по `tone`, пустое состояние на каждую вкладку. Вкладка статистики остаётся.
- [ ] **Step 2:** Карточка — раздел спека «Экраны → Карточка»; события задачи/посылки в `<details>`; лента с загрузкой файла (путь `<org>/complaints/…` через `uploadComplaintPhoto`) и «Отменить» у своих (и у всех для админа); без права — ни кнопок, ни поля ввода.
- [ ] **Step 3:** i18n; `npm run test:run`.
- [ ] **Step 4: Визуальная проверка** трёх моментов: пусто (новая фирма), ошибся (закрыть → вернуть в работу; отменить комментарий с файлом), через время (просроченная, старая без срока). Под «только claims: edit» и под `claims: view` (кнопок нет).
- [ ] **Step 5: Commit** `feat(complaints): вкладки по статусу, срок, итоги, лента и история`.

### Task 10: Напоминания

**Files:**
- Modify: `src/lib/reminders/query.ts` (~604–622, ~1124, ~1234), `src/lib/reminders/query.engine.test.ts`
- Modify: `src/lib/complaints/calc.ts` (удалить `isOverdue`/`daysSince`, если больше не используются)

**Interfaces:**
- Consumes: Task 3 `deadlineState`, Task 5 `orgHolidays`.
- [ ] **Step 1: Тесты** в `query.engine.test.ts`: `open` со сроком сегодня → напоминание тона «сегодня» с текстом «TSK…, тур …, водитель …»; просроченная → красное; `due_legacy`, `information`, `waiting_gls`, без `due_at` → нет напоминания; получатель — ответственный `claims` (существующая маршрутизация).
- [ ] **Step 2:** FAIL → реализация (выборка `status = 'open' and due_at is not null and due_at < конец сегодняшнего дня`, через `readAll`).
- [ ] **Step 3:** PASS; `npm run qa:timing` в пределах ориентира.
- [ ] **Step 4: Commit** `feat(complaints): напоминания по сроку ответа GLS`.

Push утром ответственному — **не в этом плане** (спек допускает отдельной задачей); записать в ROADMAP в Task 13.

### Task 11: Читатели старых полей

**Files:**
- Modify: `src/lib/assistant/datasets.ts`, `src/lib/assistant/execute.ts`, `src/components/assistant/proposal-card.tsx`, `src/app/api/complaints/export/route.ts`, `src/lib/complaints/stats.ts` (+ `stats.test.ts`), `src/app/api/assistant/suggestions/route.ts`, `src/lib/platform/weekly-report.ts`, `src/lib/complaints/labels.ts`

**Interfaces:**
- Consumes: Task 1 типы, Task 5 `getComplaintPeopleNames`.
- [ ] **Step 1:** `stats.test.ts`: разбивка по `kind`; «закрыто» = `isClosed(status)`. FAIL → реализация → PASS.
- [ ] **Step 2:** Выгрузка — колонки: TSK, посылки, поступление, доставка, тур, водитель, тип KEPwise, категория/причина GLS, срок, статус, итог, дата закрытия. Ассистент и предложения читают `kind`/`status`; `update_complaint_status` ассистента вызывает `markAnswered`/`closeComplaint`/`reopenComplaint` вместо `updateComplaint({glsStatus, internalStatus})`.
- [ ] **Step 3:** `npm run test:run`, `npx tsc --noEmit`, `scripts/assistant-eval.ts` по жалобам (если запускается локально).
- [ ] **Step 4: Commit** `refactor(complaints): ассистент, выгрузка и отчёты на новых полях`.

### Task 12: Сид

**Files:**
- Modify: `scripts/seed-pilot.ts`, `src/lib/demo/seed.ts`

- [ ] **Step 1:** Пилот: жалобы-сцены из раздела спека «Слои» (в сроке, срок сегодня, просроченная, Information, `due_legacy`, `waiting_gls`, закрытые `signature` и `lost`, с двумя посылками, с двумя кандидатами на тур-день, с отменённым комментарием); тур с переименованием и сменой водителя после даты; аккаунт **«только claims: edit»** (почта по образцу соседних аккаунтов сида); `IMP01` без изменений.
- [ ] **Step 2:** Демо-сид пишет `kind`, `status`, `due_at`.
- [ ] **Step 3:** `npm run db:reset` (скилл `local-stack`) → сид проходит; войти под «только claims» — список, карточка, форма с кандидатами работают.
- [ ] **Step 4: Commit** `chore(seed): жалобы GLS всех состояний и аккаунт только с Claims`.

### Task 13: Справочник ассистента, решения, заметка

**Files:**
- Modify: `src/lib/assistant/app-guide.ts` (раздел Claims), `qa/decisions.md`, `docs/ROADMAP.md` (снос старых колонок и триггера; push по сроку; вторая–четвёртая очереди), `CHANGELOG` / `whatsNew*` (скилл `whats-new`)

- [ ] **Step 1:** `app-guide.ts`: срок (3 р.д., пн–пт, праздники земли, Fälligkeit из бумаги), итоги и «Вернуть в работу», источники водителя и «проверить», лента и отмена, «старая, без срока», что `claims` видит имена водителей.
- [ ] **Step 2:** `qa/decisions.md` — решения владельца 14.10 (пересмотр 111 по именам для `claims`; Fahrzeug-Nr = тур; старые без срока; жалобы едут с водителем).
- [ ] **Step 3:** Скилл `whats-new` (заметный релиз, 6 локалей).
- [ ] **Step 4:** `npm run test:run` → зелёный (`app-guide.test`, `whats-new.test`).
- [ ] **Step 5: Commit** `docs(complaints): справочник ассистента, решения и «Что нового»`.

### После плана

- Агент `slice-check`, затем `integration-seams` (стыки: триггер ↔ ассистент ↔ демо-сид; RPC ↔ `move_employee_to_location`; срок ↔ напоминания).
- `/qa`; миграции 257–258 — полным текстом пользователю для облака + запрос-проверка; `npm run qa:cloud`; затем `/ship`.
