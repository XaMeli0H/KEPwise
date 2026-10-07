# Рабочее время и минималка — этап 1 (ручной ввод и вся логика) — план

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** раздел `/worktime`: часы сотрудников по дням за месяц (ручной ввод с шаблоном будней), правки с журналом, проверки ArbZG/MiLoG, «минимум к оплате» и вердикт по ставке/окладу/брутто, выгрузка xlsx, ставки минималки в кабинете платформы, удаление через 2 года.

**Architecture:** миграция 232 — таблицы с записью только через `security definer`-функции (событие в журнале в той же транзакции) и чтение экрана одной функцией с маской для провайдера. Вся арифметика и проверки — чистые модули `src/lib/worktime/*` с тестами; сервер только читает payload, прогоняет его через чистую логику и отдаёт вид. UI — по образцу «Автопарк → Использование» (`UsageBoard`).

**Tech Stack:** Next.js (App Router, версия проекта — читать `node_modules/next/dist/docs/` перед кодом), Supabase Postgres + RLS, Vitest, ExcelJS, i18n в 6 локалях.

**Spec:** `docs/superpowers/specs/2026-10-07-worktime-mindestlohn-design.md` (редакция 2). Исполнитель читает спек и план вместе; номера §§ ниже — из спека.

## Global Constraints

- Ветка `feat/worktime`. Коммиты в ветке — по задачам; **push, слияние в `main` и облако — только по команде владельца**. Автор коммитов — `XaMeli0H <dizertot@gmail.com>`; сообщение заканчивается строкой `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Миграция этапа 1 — **одна**: `supabase/migrations/2026100712xxxx_232_worktime.sql`, метка времени > `20261006131000`. 233 — этап 2, 234 — запас, **235+ не брать** (ветка P-touch).
- Локальная база общая с сессией P-touch: **перед `npm run db:reset` предупредить владельца**; после чужого сброса — свой `db:reset` и `npm run seed`. Второй dev-сервер — `next dev -p 3001`.
- Мультиарендность: у каждой таблицы `organization_id`, кроме платформенной `minimum_wage_rates`.
- RLS — хелперы 197: `member_org_ids()`, `module_org_ids('worktime')`, `edit_org_ids('worktime')`, `verified_uid()`, `is_platform_admin()`, `member_org_ids_direct()`. Не `current_user_has_module` из старого шаблона.
- Ошибки server actions — `new ActionError("код")`; на клиенте `errorCode(e)` из `@/lib/i18n/action-errors`.
- Даты: сервер `todayIn(org.timezone)` (`src/lib/i18n/datetime.ts`), клиент `localToday()` (`src/lib/i18n/local-date.ts`); месяц — строка `YYYY-MM` (`resolveMonth`, `shiftMonth`, `monthBounds` из `src/lib/fleet-usage/calendar.ts`). Никакого `toISOString().slice(0,10)`.
- Растущие таблицы читаются только через `readAll` (`src/lib/supabase/paged.ts`) — или одной функцией базы.
- Ничего не `select("*")` в RSC-payload: только нужные поля.
- Каждый новый ключ i18n — сразу в 6 локалях: `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`; термины по `docs/i18n-glossary.md` (`Stundenzettel`, `Mindestlohn`, `Minijob`, коды `K/U/UU/F/SA/SU` не переводятся).
- Время храним в минутах (int), деньги — в центах (int). Округление не в пользу работодателя: минуты как записаны.
- Коды дня и их правила — ровно таблица § 3.1 спека.
- Пороги закона: день > 600 мин — нарушение; > 480 — информация; пауза ≥ 30 мин при > 360, ≥ 45 мин при > 540; отдых ≥ 660 мин (600–659 — предупреждение); среднее за 6 мес. ≤ 480 мин на Werktag; запись ≤ 7 дней.
- Ставки минималки (сид миграции): 2024-01-01 — 1241 цент / минджоб 53800; 2025-01-01 — 1282 / 55600; 2026-01-01 — 1390 / 60300; 2027-01-01 — 1460 / 63300.

## Review Focus

1. **Смена через полночь и 31-е число** (22:00–06:00 в последний день месяца): часы относятся к дате начала, D-REST считает отдых через границу месяца. → тесты в Task 4 и Task 5.
2. **Уволенный и уже архивированный сотрудник, стажёр до договора** — в таблице месяца, а не пропадают. → тест `monthMembers` в Task 4.
3. **Месяц без ставки платформы** (2023 или 2028 без записи) — «ставка не задана», а не минимум €0. → тест в Task 6.
4. **Неоднозначный ввод** (`0,5` в Pause, `8,3` в Dauer, `161,30` в Summe) никогда не выбирается молча. → тесты в Task 3.
5. **Бухгалтер только с `worktime`** (без `hr`/`scheduling`) видит сотрудников и одобренные отсутствия; провайдер видит часы, но `K` и деньги скрыты. → SQL-проверка в Task 1 под сид-пользователями `wt-office` и платформенным админом.

---

### Task 1: Миграция 232 — таблицы, права, функции записи и чтения

**Files:**
- Create: `supabase/migrations/2026100712xxxx_232_worktime.sql`

**Interfaces:**
- Produces (SQL, все `security definer set search_path = public`, `revoke all ... from public, anon; grant execute ... to authenticated`, ошибки `raise exception '<code>' using errcode = 'P0001'`):
  - `worktime_require(p_org uuid, p_level text)` — внутренний (без grant), `'view'|'edit'` по образцу `inventory_require` (224:208–232).
  - `worktime_net_minutes(p_start time, p_end time, p_pause int) returns int immutable` — `null`, если нет начала или конца; Ende < Beginn → +1440; минус пауза (null = 0).
  - `worktime_save_days(p_org uuid, p_employee uuid, p_days jsonb, p_source text, p_reason text) returns uuid` (batch_id). `p_days` — массив `{date, starts_at, ends_at, pause_minutes, code, absent_minutes, written_minutes, recorded_on, clear}`; `p_source in ('manual','template')`; `confirmed = p_source <> 'template'`; `net_minutes` — через `worktime_net_minutes`; `< 0` → `'negative_time'`; запрещённые сочетания кода и времени (§ 3.1) → `'code_with_times'`.
  - `worktime_confirm_days(p_org uuid, p_employee uuid, p_month date) returns int`
  - `worktime_move_days(p_org uuid, p_from_employee uuid, p_to_employee uuid, p_from date, p_to date, p_shift_days int, p_replace boolean, p_reason text) returns uuid` — конфликт на цели без `p_replace` → `'target_has_days'`.
  - `worktime_undo_batch(p_org uuid, p_batch uuid, p_reason text) returns uuid` — восстанавливает `before` каждого события пакета новыми событиями `batch_undone`.
  - `worktime_save_employee_month(p_org uuid, p_employee uuid, p_month date, p_fields jsonb, p_reason text)` — поля `written_total_minutes, gross_cents, paid_on, note`.
  - `worktime_add_to_month(p_org uuid, p_employee uuid, p_month date)` — `added_manually = true`.
  - `worktime_save_month(p_org uuid, p_month date, p_paid_on date)`
  - `worktime_set_tracking(p_org uuid, p_employee uuid, p_tracking boolean, p_reason text)`
  - `worktime_add_pay_terms(p_org uuid, p_employee uuid, p_valid_from date, p_kind text, p_amount_cents int) returns uuid`
  - `worktime_void_pay_terms(p_org uuid, p_terms uuid, p_reason text)` — пустая причина → `'reason_required'`.
  - `worktime_mark_exported(p_org uuid, p_month date)` — сам считает итоги `sum(net_minutes)` по сотрудникам и пишет их в `after` события `month_exported`.
  - `worktime_month(p_org uuid, p_month date) returns jsonb` и `worktime_employee_month(p_org uuid, p_employee uuid, p_month date) returns jsonb` — форма payload ниже.
  - `worktime_purge_expired(p_before date) returns jsonb` — только `service_role`.
- Payload `worktime_month` (ключи snake_case, Task 8 типизирует как `MonthPayload`):
  `{ masked: bool, exported_at, paid_on, export_snapshot: {employee_id: minutes}|null, changed_after_export: bool, changed_employee_ids: uuid[], changed_months: date[], prev_days: [{employee_id, work_date, ends_at}], employees: [{id, full_name, employee_code, employment_type, weekly_hours, start: coalesce(internship_started_on, employed_since), end: coalesce(employed_until, archived_at::date), tracking, tracking_reason, added_manually}], days: [{employee_id, work_date, starts_at, ends_at, pause_minutes, code, absent_minutes, net_minutes, written_minutes, recorded_on, source, confirmed, edited}], employee_months: [...], absences: [{employee_id, starts_on, ends_on, kind: 'vacation'|'unpaid'|'other'|'sick'}], history: [{employee_id, month, worked_minutes, record_count, absence_dates: date[]}], pay_terms: [...]|null }`.
  `employees` — по правилу § 6.1 (пересечение занятости с месяцем независимо от архива, плюс есть дни, плюс `added_manually`; `tracking=false` возвращаются с флагом — фильтрует TS). `history` — 5 предыдущих месяцев + текущий. `prev_days` — последний день прошлого месяца с `ends_at` (для D-REST через границу). `changed_months` — выгруженные месяцы организации, где после `exported_at` есть события **или** запись/отмена в `minimum_wage_rates`, действующая на этот месяц (§ 5.4: правка ставки платформой). `changed_after_export` для текущего месяца считается так же. `absences` — только одобренные `leaves` и все `sick_leaves`, без диагноза и сканов. `edited` = у дня есть событие `day_set` после первого. `masked` = `is_platform_admin()` и `p_org` не в `member_org_ids_direct()`: тогда `code='K'` отдаётся как `'X'` (скрыто), `pay_terms = null`, `gross_cents = null`.

- [ ] **Step 1: Предупредить владельца о `db:reset`** (общая база с P-touch) и дождаться «да».

- [ ] **Step 2: Написать миграцию.** Шапка-комментарий: номер, зачем, решения 07.10. В одном `begin; … commit;`:
  1. Таблицы § 5.1 и § 5.4 спека, колонки ровно оттуда. FK на `employees`: `worktime_days`, `worktime_events`, `worktime_employee_months` — `on delete restrict`; `employee_pay_terms`, `worktime_employee_settings` — `on delete cascade`. `actor`/`created_by` → `auth.users on delete set null`. Уникальности: `worktime_days (employee_id, work_date)`; `worktime_employee_months (employee_id, month)`; `worktime_months (organization_id, month)`; `worktime_employee_settings (employee_id)`; `minimum_wage_rates (valid_from) where voided_at is null`. Check `month = date_trunc('month', month)`.
  2. Индексы с `organization_id` первым; `worktime_events (organization_id, month)`, `(batch_id)`.
  3. RLS: на всех таблицах организации — только select-политика `organization_id in (select member_org_ids()) and organization_id in (select module_org_ids('worktime')) and not (select is_platform_admin())`; `revoke all ... from anon, authenticated; grant select ... to authenticated`. `minimum_wage_rates`: select для `authenticated` всем, записи нет.
  4. `set_updated_at` на `worktime_days`, `worktime_employee_months`, `worktime_months`, `worktime_employee_settings`; `zzz_org_change_guard` на каждой таблице организации; триггер неизменности `worktime_events` по образцу `inventory_events_append_only()` (223:825–870), пропускающий удаление только под флагом `kepwise.worktime_purge` и смену организации под `kepwise.move`.
  5. Функции из Interfaces. Каждая пишущая: `worktime_require(p_org,'edit')`; проверка, что каждый сотрудник принадлежит `p_org` (`'not_found'`); если у месяца `exported_at` не null и причина пуста → `'reason_required'`; событие с `actor = verified_uid()`, `actor_name` = `profiles.full_name` (или email) на момент правки.
  6. Сид `minimum_wage_rates` — значения из Global Constraints, `source` — ссылка BMAS / Minijob-Zentrale.
  7. Полная копия `move_employee_to_location` из `20261001140000_215_personalfragebogen_fields.sql:182` + `update ... set organization_id = p_target where employee_id = p_employee` для пяти таблиц worktime под `set_config('kepwise.move','on',true)` после переноса `employees` (комментарий 215 о порядке).
  8. Бэкфилл по образцу 207:128–143, но без условия `parent_id is null`: у кого `module_access->>'hr' in ('view','edit')` и нет ключа `worktime` → тот же уровень; строка в `audit_log` с `action = 'worktime_access_migrated'`.

- [ ] **Step 3: Применить локально.** Run: `npm run db:reset && npm run seed` → Expected: без ошибок.

- [ ] **Step 4: Проверить запись через функции и отказ напрямую.** В `psql "$(supabase status -o env | grep DB_URL | cut -d= -f2-)"` под ролью `authenticated` с JWT сид-админа: `insert into worktime_days ...` → `permission denied`; `select worktime_save_days(...)` с днём 05:00–14:00, пауза 60 → `net_minutes = 480`, одно событие `day_set`; день 22:00–06:00, пауза 30 → `450`; пауза 600 при 5:00–14:00 → `negative_time`.

- [ ] **Step 5: Коммит.**
```bash
git add supabase/migrations/*_232_worktime.sql
git commit -m "feat(worktime): миграция 232 — учёт рабочего времени, ставки минималки, журнал"
```

---

### Task 2: Типы и ключ модуля `worktime`

**Files:**
- Modify: `src/types/database.ts` (`ModuleKey` 274–300, `MODULE_KEYS` 350; типы таблиц 232)
- Modify: `src/lib/team/module-access.ts` (`MODULES` 9–13, `MODULE_HELP` 54)
- Modify: `src/lib/auth/home.ts` (`HOMES` 13–27: `["worktime", "/worktime"]`)
- Modify: `src/app/(app)/tools/page.tsx:62-67` (ссылка только при `admin || hasModuleAccess(session, "worktime")`)
- Modify: `src/lib/activity/aggregate.ts:32` (`["/worktime", "worktime"]`)
- Modify: `src/lib/personnel/erasure.ts` (`ERASURE_KEEP_REFS` += `worktime_days.employee_id`, `worktime_events.employee_id`, `worktime_employee_months.employee_id`, все `why: "restrict"`)
- Modify: `scripts/seed-pilot.ts` (`USERS`: `eval` += `worktime: "edit"`; новые `wt-office@kepwise.local` — только `worktime: "edit"`, `wt-view@kepwise.local` — только `worktime: "view"`; данные учёта — в Task 15)
- Modify: `src/lib/actions/employee-data.ts` (при обезличивании удалить `employee_pay_terms` и `worktime_employee_settings` админ-клиентом; в DSGVO-экспорт добавить дни и ставки сотрудника)
- Test: `src/lib/team/module-access.test.ts`, `src/lib/auth/home.test.ts`, `src/lib/personnel/erasure.test.ts`

**Interfaces:**
- Produces: `ModuleKey` включает `"worktime"`; типы `WorktimeDayRow`, `WorktimeEventRow`, `WorktimeEmployeeMonthRow`, `WorktimeMonthRow`, `EmployeePayTermsRow`, `WorktimeEmployeeSettingsRow`, `MinimumWageRateRow` в `src/types/database.ts`.

- [ ] **Step 1: Тесты.** В `module-access.test.ts`: `worktime` в `MODULES`, есть `MODULE_HELP.worktime`, есть в `MODULE_KEYS`, нет в `VIEW_ONLY_MODULES`. В `home.test.ts`: `homePathFor((m) => m === "worktime")` → `"/worktime"`. `erasure.test.ts` уже сверяет `restrict`-ссылки миграций со списком — он упадёт без правки `erasure.ts`.
- [ ] **Step 2: Run** `npx vitest run src/lib/team/module-access.test.ts src/lib/auth/home.test.ts src/lib/personnel/erasure.test.ts` → FAIL.
- [ ] **Step 3: Реализовать** правки из Files. i18n: `npm run i18n:add -- worktime "Arbeitszeit" "Рабочее время" "Timp de lucru" "Working time" "Çalışma süresi" "Czas pracy"`, `helpWorktimeOpens`, `helpWorktimeRisk` (риск: «открывает ставки, оклады и брутто сотрудников»).
- [ ] **Step 4: Run** те же тесты + `npm run test:run -- src/lib/i18n` → PASS.
- [ ] **Step 5: Коммит** `feat(worktime): ключ модуля, типы, защита учёта при удалении сотрудника`.

---

### Task 3: Разбор ввода — `parse.ts`

**Files:**
- Create: `src/lib/worktime/parse.ts`, `src/lib/worktime/parse.test.ts`

**Interfaces:**
- Produces:
```ts
export type Parsed<T> = { ok: true; value: T } | { ok: false; reason: "empty" | "invalid" | "ambiguous"; options?: T[] };
export function parseClock(raw: string): Parsed<string>;      // "HH:MM"
export function parsePause(raw: string): Parsed<number>;      // минуты
export function parseDuration(raw: string): Parsed<number>;   // минуты (Dauer, Summe)
export function resolveAmbiguous(p: Parsed<number>, expected: number | null): Parsed<number>;
export function formatMinutes(min: number): string;           // 510 → "8:30", 9825 → "163:45"
```

- [ ] **Step 1: Тесты** (`it.each`):
  - `parseClock`: `"5"`→`"05:00"`, `"5:00"`, `"5.00"`, `"5,00"`→`"05:00"`, `"5:000"`→`"05:00"`, `"530"`→`"05:30"`, `"1430"`→`"14:30"`, `"6.30"`→`"06:30"`, `"16,30"`→`"16:30"`, `" 14:00 "`→`"14:00"`, `""`→empty, `"25:00"`, `"14:75"`, `"abc"`→invalid.
  - `parsePause`: `"1"`→60, `"1:00"`→60, `"0,45"`, `"0.45"`, `"0:45"`, `"45"`→45, `"30"`→30, `"0,5"`→ambiguous `[30, 50]`, `"1,5"`→ambiguous `[90, 110]`, `"800"`→invalid.
  - `parseDuration`: `"8"`→480, `"8:30"`, `"8,30"`, `"8.30"`→510, `"8,3"`→ambiguous `[498, 510]`, `"163,75"`→9825, `"161,30"`→ambiguous `[9678, 9690]`, `"10."`→600, `"179"`→10740.
  - `resolveAmbiguous(parseDuration("8,3"), 510)` → `{ok:true, value:510}`; с `expected=null` остаётся ambiguous; `resolveAmbiguous(parseDuration("161,30"), 9690)` → 9690.
  - `formatMinutes(9825)` → `"163:45"`.
- [ ] **Step 2: Run** `npx vitest run src/lib/worktime/parse.test.ts` → FAIL.
- [ ] **Step 3: Реализовать.** Правила: разделители `:` `.` `,`; ровно две цифры после разделителя ≤ 59 — минуты (для Duration ещё «десятичные часы», если > 59: `163,75`); одна цифра после разделителя — ambiguous (десятичные часы / минуты×10); `5:000` — лишний хвостовой ноль отбрасывается; целое без разделителя: в Clock 1–2 цифры — часы, 3–4 — ЧММ; в Pause ≤ 9 — часы, 10–180 — минуты.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Коммит** `feat(worktime): разбор времени и длительности как на листах`.

---

### Task 4: Модель дня и месяца — `model.ts`

**Files:**
- Create: `src/lib/worktime/types.ts`, `src/lib/worktime/model.ts`, `src/lib/worktime/model.test.ts`

**Interfaces:**
- Produces:
```ts
export type DayCode = "K" | "U" | "UU" | "F" | "SA" | "SU" | "WE" | "FREI" | "X"; // X — скрыто маской
export interface DayEntry { date: string; startsAt: string | null; endsAt: string | null; pauseMinutes: number | null;
  code: DayCode | null; absentMinutes: number | null; writtenMinutes: number | null; recordedOn: string | null }
export interface DayRecord extends DayEntry { netMinutes: number | null; source: "manual" | "template" | "scan"; confirmed: boolean; edited: boolean }
export const CODE_RULES: Record<Exclude<DayCode, "X">, { paid: boolean; fullDay: boolean; times: "forbidden" | "worked" | "partial" }>;
export function netMinutes(startsAt: string | null, endsAt: string | null, pauseMinutes: number | null): number | null;
export function dayError(e: DayEntry): "negative_time" | "code_with_times" | "absent_without_code" | null;
export function dailyContractMinutes(weeklyHours: number | null, week: VacationWeek): number | null; // weekly*60/(5|6)
export function absenceMinutes(d: DayRecord, dailyContract: number | null): number | null; // null = не посчитать
export interface MemberInput { id: string; start: string | null; end: string | null; tracking: boolean; addedManually: boolean; hasDays: boolean }
export function monthMembers(employees: MemberInput[], month: string): { included: string[]; trackingOff: string[] };
```
  `CODE_RULES` — ровно § 3.1: K paid/full/worked, U paid/full/forbidden, UU unpaid/full/forbidden, F paid/full/worked, SA unpaid/partial/partial, SU paid/partial/partial, WE —/full/forbidden, FREI unpaid/full/forbidden.

- [ ] **Step 1: Тесты:** `netMinutes("05:00","14:00",60)`→480; `("22:00","06:00",30)`→450; `("05:00","14:00",null)`→540; `("05:00",null,60)`→null; `dayError` с паузой 600 при 5–14 → `negative_time`; `U` с временем → `code_with_times`; `K` с временем → null; `SU` с `absentMinutes` и временем → null; `absentMinutes` без SA/SU → `absent_without_code`. `dailyContractMinutes(40,"mon_fri")`→480, `(40,"mon_sat")`→400, `(null,…)`→null. `absenceMinutes`: `U` без времени при 480 → 480; `UU` → 0; `SU` 120 → 120; `K` с временем → 0; `U` при `dailyContract=null` → null. `monthMembers` для `2026-02`: start `2026-03-01` → нет; start null/end `2026-02-15` (архив) → да; `start` стажировки `2026-02-20` → да; end `2026-01-31` без дней → нет, с `hasDays` → да; `addedManually` → да; `tracking=false` → в `trackingOff`, не в `included`.
- [ ] **Step 2: Run** `npx vitest run src/lib/worktime/model.test.ts` → FAIL.
- [ ] **Step 3: Реализовать** (`VacationWeek` из `@/types/database`).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Коммит** `feat(worktime): модель дня, коды и состав месяца`.

---

### Task 5: Проверки закона — `law.ts`, `checks.ts`

**Files:**
- Create: `src/lib/worktime/law.ts`, `src/lib/worktime/law.test.ts`, `src/lib/worktime/checks.ts`, `src/lib/worktime/checks.test.ts`

**Interfaces:**
- Consumes: `DayRecord`, `CODE_RULES`, `monthMembers` (Task 4); `publicHolidays`, `holidaysBetween` (`src/lib/scheduling/holidays.ts`); `addDays`, `weekday` (`@/lib/tourenplanung/week`).
- Produces:
```ts
// law.ts
export const LAW = { maxDaily: 600, regularDaily: 480, break6: { after: 360, min: 30 }, break9: { after: 540, min: 45 },
  rest: 660, restWarn: 600, avgMonths: 6, recordDays: 7 } as const;
export function werktage(month: string, state: FederalState | null, range: { start: string | null; end: string | null }, neutralDates: Set<string>): number; // пн–сб без праздников земли, в пределах занятости, минус дни отсутствия
export function lastBankDayOfNextMonth(month: string): string; // пн–пт без праздников Hessen (Frankfurt)
// checks.ts
export type FindingCode = "D-DAUER" | "D-DAUER-MONTH" | "D-PART" | "D-CODE" | "D-10H" | "D-8H" | "D-BREAK" | "D-REST" | "D-SUNDAY"
  | "D-EMPTY" | "D-WE" | "D-ABS" | "D-OUT" | "D-LATE" | "M-SUM" | "M-MILO" | "M-AVG6" | "M-MINIJOB" | "M-PAYDATE" | "M-TYPE";
export interface Finding { code: FindingCode; severity: "E" | "W" | "I"; date?: string; params?: Record<string, string | number> }
export interface CheckInput { month: string; days: DayRecord[]; prevDayEnd: { date: string; endsAt: string } | null;
  workdays: Set<string>; holidays: Set<string>; range: { start: string | null; end: string | null };
  kepwiseAbsences: Map<string, "vacation" | "unpaid" | "other" | "sick">; writtenTotal: number | null }
export function dayFindings(input: CheckInput): Finding[];
export interface AvgInput { history: { month: string; workedMinutes: number; recordCount: number; werktage: number }[] }
export function avgFinding(input: AvgInput): Finding | null; // П при < 6 месяцев с записями, Е при полных 6
```
- [ ] **Step 1: Тесты `law.test.ts`:** `werktage("2026-02","BE",{start:null,end:null},new Set())` → 24 (пн–сб февраля 2026 без праздников); с `range.end = "2026-02-14"` → 12; `lastBankDayOfNextMonth("2026-03")` → `"2026-04-30"`; `("2026-11")` → `"2026-12-31"`.
- [ ] **Step 2: Тесты `checks.test.ts`** (по одному `it` на код): 05:00–16:30 пауза 15 → `D-BREAK` E и `D-10H` нет (net 675? — 11:30−0:15=675 → `D-10H` E тоже); 06:30–16:30 пауза 45 (net 555) → нет `D-BREAK`, есть `D-8H` I; Dauer 600 при net 555 → `D-DAUER`; во всех рабочих строках Dauer = net + 60 → одно `D-DAUER-MONTH`, без построчных; `prevDayEnd` 23:00 и Beginn 08:00 → `D-REST` E (540), 21:30→08:00 → W (630); работа 2026-02-01 (вс) → `D-SUNDAY` W; пустой пн 2026-02-02 при наличии других записей → `D-EMPTY`, при нуле записей — нет; `WE` 2026-02-03 → `D-WE`; отпуск KEPwise на дату с часами → `D-ABS`; `K` без больничного в KEPwise → `D-ABS`; запись после `range.end` → `D-OUT`; `recordedOn` = день + 8 → `D-LATE` E; `writtenTotal` 9825 при сумме 9975 → `M-SUM`; ночная смена 31.01 22:00–06:00 считается к 31.01. `avgFinding`: 6 месяцев по 500 мин/Werktag → E; 2 месяца по 500 → W с `params.months = 2`; 6 месяцев по 470 → null.
- [ ] **Step 3: Run** `npx vitest run src/lib/worktime/law.test.ts src/lib/worktime/checks.test.ts` → FAIL.
- [ ] **Step 4: Реализовать.** `M-MILO`, `M-MINIJOB`, `M-PAYDATE`, `M-TYPE` здесь не считаются — они в Task 6 и сборке вида (Task 8).
- [ ] **Step 5: Run** → PASS.
- [ ] **Step 6: Коммит** `feat(worktime): проверки ArbZG и § 17 MiLoG`.

---

### Task 6: Деньги и ставки — `money.ts`, `rates.ts`

**Files:**
- Create: `src/lib/worktime/rates.ts`, `src/lib/worktime/rates.test.ts`, `src/lib/worktime/money.ts`, `src/lib/worktime/money.test.ts`

**Interfaces:**
- Produces:
```ts
// rates.ts
export interface WageRate { id: string; validFrom: string; wageCents: number; minijobLimitCents: number; voidedAt: string | null }
export function rateFor(month: string, rates: WageRate[]): WageRate | null;          // действует на 1-е число месяца, неотменённая
export function missingNextYearRate(rates: WageRate[], today: string): boolean;      // с 1 ноября и нет ставки с 1 января следующего года
export interface PayTerm { id: string; validFrom: string; kind: "hourly" | "monthly"; amountCents: number; createdAt: string; voidedAt: string | null }
export function payTermFor(month: string, terms: PayTerm[]): PayTerm | null;          // последняя неотменённая с validFrom ≤ конца месяца; ничья — по createdAt
// money.ts
export interface MoneyInput { workedMinutes: number; absenceMinutes: number | null; rate: WageRate | null; term: PayTerm | null; grossCents: number | null }
export interface MoneyResult { minimumCents: number | null; absenceMinimumCents: number | null;
  verdict: "pass" | "fail" | "rate_ok_hours_unknown" | "rate_low" | "none"; shortfallCents: number | null;
  basis: "gross" | "monthly" | "hourly" | "none"; reason: "no_rate" | "no_contract_hours" | null }
export function money(input: MoneyInput): MoneyResult;
export function minijobFinding(input: { employmentType: string; earningsCents: number | null; workedMinutes: number; rate: WageRate | null }): Finding | null;
```
- [ ] **Step 1: Тесты `rates.test.ts`:** `rateFor("2026-02", seed)` → 1390; `("2027-01")` → 1460; `("2023-12")` → null; отменённая 2026-строка + новая 2026-строка → новая; `missingNextYearRate` на `2026-10-31` → false, на `2027-11-01` без 2028 → true, с 2028 → false. `payTermFor`: запись `valid_from 2026-12-01` отменена, `2025-12-01` активна → для `2027-01` берётся 2025-12; две записи одной даты → более поздняя по `createdAt`.
- [ ] **Step 2: Тесты `money.test.ts`:** 9840 мин (164 ч), ставка 1390, без оплаты → `minimumCents = 227960`, verdict `none`; оклад 222400 при 10800 мин (180 ч) → `fail`, `shortfallCents = 27800`; оклад 300000 при 9840 → `pass`; почасовая 1500 → `rate_ok_hours_unknown`; почасовая 1300 → `rate_low`; брутто 250200 при 10800 → `pass` с `basis = "gross"`; `rate = null` → `minimumCents = null`, `reason = "no_rate"`; `absenceMinutes = null` → `absenceMinimumCents = null`, `reason = "no_contract_hours"`; отпуск 480 мин + работа 9360 при окладе 222400 → в знаменателе 9840. `minijobFinding`: `mini_job`, 2700 мин × 1390 = 62550 > 60300 → W; `unknown` → null.
- [ ] **Step 3: Run** `npx vitest run src/lib/worktime/rates.test.ts src/lib/worktime/money.test.ts` → FAIL.
- [ ] **Step 4: Реализовать.** Центы считаются `Math.round(minutes * wageCents / 60)`.
- [ ] **Step 5: Run** → PASS.
- [ ] **Step 6: Коммит** `feat(worktime): минимум к оплате и вердикт по ставке, окладу, брутто`.

---

### Task 7: Шаблон будней и вставка брутто — `template.ts`, `gross-paste.ts`

**Files:**
- Create: `src/lib/worktime/template.ts`, `template.test.ts`, `gross-paste.ts`, `gross-paste.test.ts`

**Interfaces:**
- Consumes: `monthCalendar`, `MonthDay` (`src/lib/fleet-usage/calendar.ts`), `DayEntry` (Task 4).
- Produces:
```ts
export interface TemplateInput { calendar: MonthDay[]; range: { start: string | null; end: string | null }; existing: Set<string>;
  absences: Map<string, "vacation" | "unpaid" | "other" | "sick">; startsAt: string; endsAt: string; pauseMinutes: number; federalStateMissing: boolean }
export function templateDays(input: TemplateInput): { days: DayEntry[]; notes: ("no_federal_state" | "other_leave")[] };
export interface PasteEmployee { id: string; name: string; code: string | null }
export function parseGrossPaste(text: string, employees: PasteEmployee[]): { matched: { employeeId: string; cents: number; line: number }[]; unmatched: { line: number; text: string; reason: "no_employee" | "bad_amount" | "duplicate" }[] };
```
- [ ] **Step 1: Тесты `template.test.ts`** (февраль 2026, `mon_fri`, BE): 20 рабочих дней с временем; `existing` с 2026-02-03 → он пропущен; `range.end = 2026-02-13` → только до 13-го; отпуск 2026-02-10 → `code U` без времени; больничный → `K`; `unpaid` → `UU`; `other` → дня нет и note `other_leave`; праздник (декабрь 2026, 25.12) → `F`; `federalStateMissing` → note `no_federal_state`.
- [ ] **Step 2: Тесты `gross-paste.test.ts`:** строки `"6434\t2.502,00"`, `"Frank Ziegel;2502"`, `"IMP01 1 234,56"` → центы 250200 / 250200 / 123456 (немецкий и простой формат); неизвестное имя → `no_employee`; `"6434\tabc"` → `bad_amount`; один сотрудник дважды → вторая строка `duplicate`; поиск по `code` раньше имени, имя без учёта регистра и порядка «фамилия имя».
- [ ] **Step 3: Run** `npx vitest run src/lib/worktime/template.test.ts src/lib/worktime/gross-paste.test.ts` → FAIL.
- [ ] **Step 4: Реализовать.**
- [ ] **Step 5: Run** → PASS.
- [ ] **Step 6: Коммит** `feat(worktime): шаблон будней и вставка брутто столбцом`.

---

### Task 8: Сервер — загрузка вида и server actions

**Files:**
- Create: `src/lib/worktime/require-server.ts`, `src/lib/worktime/load-server.ts`, `src/lib/worktime/view.ts`, `src/lib/worktime/view.test.ts`, `src/lib/actions/worktime.ts`

**Interfaces:**
- Consumes: SQL-функции Task 1; Tasks 3–7.
- Produces:
```ts
// require-server.ts ("server-only"), по образцу src/lib/inventory/require-server.ts
export async function requireWorktimeView(): Promise<OrgSessionContext>;
export async function requireWorktimeEdit(): Promise<OrgSessionContext>;  // canEditModule; иначе assertCanWrite при праве → ActionError("errNoRightsHere")
export function worktimeDbError(error: { code?: string; message: string }): ActionError; // P0001-коды → ключи i18n errWorktime*
// view.ts (чистая сборка: payload + ставки + календарь → вид)
export interface EmployeeRowView { employeeId: string; name: string; code: string | null; employmentType: string; days: Record<string, DayRecord>;
  workedMinutes: number; absenceMinutes: number | null; money: MoneyResult; findings: Finding[];
  status: "no_records" | "ok" | "findings" | "unconfirmed"; exportDelta: { before: number; after: number } | null; trackingReason: string | null }
export interface WorktimeMonthView { month: string; calendar: MonthDay[]; federalStateMissing: boolean; masked: boolean; exportedAt: string | null;
  changedAfterExport: boolean; changedMonths: string[]; paidOn: string | null; rows: EmployeeRowView[]; trackingOff: EmployeeRowView[]; unknownTypeCount: number; rate: WageRate | null }
export function buildMonthView(payload: MonthPayload, rates: WageRate[], calendar: MonthDay[], state: FederalState | null, week: VacationWeek): WorktimeMonthView;
// load-server.ts
export async function loadWorktimeMonth(session: OrgSessionContext, month: string): Promise<WorktimeMonthView>;
export async function loadWorktimeEmployee(session: OrgSessionContext, employeeId: string, month: string): Promise<WorktimeEmployeeView>; // + journal, payTerms, nextEmployeeId, nextWithoutHoursId
// actions/worktime.ts ("use server"; каждое — requireWorktimeEdit(), rpc, worktimeDbError, revalidatePath("/worktime","layout"))
export async function saveDays(employeeId: string, month: string, days: DayEntry[] | { date: string; clear: true }[], reason?: string): Promise<{ batchId: string }>;
export async function applyTemplate(employeeId: string, month: string, t: { startsAt: string; endsAt: string; pauseMinutes: number }): Promise<{ batchId: string; notes: string[] }>;
export async function confirmMonth(employeeId: string, month: string): Promise<number>;
export async function moveDays(input: { fromEmployeeId: string; toEmployeeId: string; from: string; to: string; shiftDays: number; replace: boolean; reason?: string }): Promise<{ batchId: string }>;
export async function undoBatch(batchId: string, reason?: string): Promise<void>;
export async function saveEmployeeMonth(employeeId: string, month: string, fields: { writtenTotalMinutes?: number | null; grossCents?: number | null; paidOn?: string | null; note?: string | null }, reason?: string): Promise<void>;
export async function addEmployeeToMonth(employeeId: string, month: string): Promise<void>;
export async function saveMonthPaidOn(month: string, paidOn: string | null): Promise<void>;
export async function setTracking(employeeId: string, tracking: boolean, reason: string): Promise<void>;
export async function addPayTerms(employeeId: string, input: { validFrom: string; kind: "hourly" | "monthly"; amountCents: number }): Promise<void>;
export async function voidPayTerms(termsId: string, reason: string): Promise<void>;
export async function applyGrossPaste(month: string, rows: { employeeId: string; cents: number }[]): Promise<number>;
export async function markMonthExported(month: string): Promise<void>;
```
  `applyTemplate` строит дни через `templateDays` на сервере (календарь, праздники, отсутствия — из payload) и пишет одним `worktime_save_days(..., 'template', null)`; провайдер в маскированном месяце → `ActionError("errWorktimeTemplateMasked")`.
- [ ] **Step 1: Тесты `view.test.ts`** на фикстуре payload (3 сотрудника): статус `no_records` у голого; `unconfirmed`, если есть день `confirmed=false`; `exportDelta` из `export_snapshot` и текущих сумм; `unknownTypeCount` = 1; `tracking=false` уходит в `trackingOff`; маскированный payload (`masked=true`, `code='X'`) — `money.verdict = "none"`, у `X` нет `D-ABS`; `paid_on` фирмы `2026-04-02` для `2026-02` → `M-PAYDATE` (последний банковский день марта — 31.03); минджобер выше границы → `M-MINIJOB`; `D-REST` по `prev_days` (31.01 до 23:00, 01.02 с 08:00). `view.ts` добавляет `M-MILO`, `M-MINIJOB`, `M-PAYDATE`, `M-TYPE` к находкам `checks.ts`.
- [ ] **Step 2: Run** `npx vitest run src/lib/worktime/view.test.ts` → FAIL.
- [ ] **Step 3: Реализовать** `view.ts`, затем `require-server.ts`, `load-server.ts` (один `rpc("worktime_month")` + `from("minimum_wage_rates").select("id, valid_from, wage_cents, minijob_limit_cents, voided_at")`, календарь `monthCalendar(month, week, state)`, `week`/`state` как в `src/lib/fleet-usage/load-server.ts:173–175`), `actions/worktime.ts`. Ключи ошибок: `npm run i18n:add` для `errWorktimeNegativeTime`, `errWorktimeCodeWithTimes`, `errWorktimeTargetHasDays`, `errWorktimeReasonRequired`, `errWorktimeTemplateMasked`.
- [ ] **Step 4: Run** `npx vitest run src/lib/worktime` и `npx tsc --noEmit` → PASS / без ошибок.
- [ ] **Step 5: Коммит** `feat(worktime): загрузка месяца и действия записи`.

---

### Task 9: Экран месяца — таблица (ПК) и список (телефон)

**Files:**
- Modify: `src/app/(app)/worktime/page.tsx` (заглушку заменить)
- Create: `src/components/worktime/month-board.tsx`, `month-list.tsx`, `month-header.tsx`, `findings-text.tsx`
- Modify: `src/lib/layout/desktop.ts` (`isWidePage`: `/fleet/usage` или `/worktime`, но не `/worktime/<id>`), `src/lib/layout/desktop.test.ts`

**Interfaces:**
- Consumes: `loadWorktimeMonth`, `WorktimeMonthView` (Task 8).
- Produces: `MonthBoard({ view, canEdit, subscriptionReadOnly })`, `MonthList({ view })`, `FindingsText({ findings, locale })` — текст замечания по `FindingCode` (ключи `wtFinding<Code>` с параметрами) — используется в Task 10.

- [ ] **Step 1: Тест `desktop.test.ts`:** `isWidePage("/worktime")` → true, `("/worktime/abc")` → false, `("/fleet/usage")` → true.
- [ ] **Step 2: Run** `npx vitest run src/lib/layout/desktop.test.ts` → FAIL; реализовать; → PASS.
- [ ] **Step 3: Страница** по образцу `src/app/(app)/fleet/usage/page.tsx`: гард литералом `hasModuleAccess(session, "worktime")` (для `qa:map`), иначе `redirect(homePath(session))`; `month = resolveMonth(searchParams.month, todayIn(org.timezone))`; `<Suspense key={month}>`; шапка: месяц ‹ › (рядом — список `changedMonths` «исправлены после выгрузки: янв 2026 …» ссылками), «Выгрузить» (Task 12), «Брутто из Excel» (Task 11), «Дата выплаты», фильтры `all|no_hours|findings|unconfirmed|tracking_off` (`?f=`); плашки: «изменено после выгрузки DD.MM — выгрузи заново», «у N не указан вид занятости» (ссылка `/employees`), «праздники не учтены: не указана земля», «данные о больничных и оплате скрыты для поддержки» (masked), «бумажные листы храните 2 года».
- [ ] **Step 4: `MonthBoard`** — по образцу `UsageBoard`: сотрудники × дни (часы `formatMinutes`, код буквой, `X` — «·»), закреплённая первая колонка, выходные/праздники затенены, дни шаблона бледнее, значок «исправлено», справа Часы · Минимум · Вердикт/первое замечание; клик по клетке — редактор дня (Task 10, `DayEditorPopover`), по имени — `/worktime/<id>?month=`. **`MonthList`** (до `lg`) — строка: имя, часы, статус. Пустые состояния словами (§ 9 спека): нет сотрудников; месяц без записей.
- [ ] **Step 5: i18n** всех строк экрана через `npm run i18n:add` (6 локалей).
- [ ] **Step 6: Проверка глазами.** `npm run dev -- -p 3001` (если 3000 занят P-touch), войти сид-пользователем `wt-office` (Task 14), открыть `/worktime` на ширине 1440 и 390 — таблица и список, плашки, пустое состояние у месяца без данных. Читать `textContent` после догрузки (страница стримится).
- [ ] **Step 7: Коммит** `feat(worktime): экран месяца — таблица на ПК и список на телефоне`.

---

### Task 10: Страница сотрудника за месяц — ввод, шаблон, оплата, журнал

**Files:**
- Create: `src/app/(app)/worktime/[employeeId]/page.tsx`, `src/components/worktime/day-row-editor.tsx`, `day-editor-popover.tsx`, `employee-month.tsx`, `template-dialog.tsx`, `move-days-dialog.tsx`, `pay-block.tsx`, `journal-list.tsx`, `tracking-toggle.tsx`

**Interfaces:**
- Consumes: `loadWorktimeEmployee`; actions Task 8; `parseClock`, `parsePause`, `formatMinutes` (Task 3); `FindingsText` (Task 9).
- Produces: `DayRowEditor({ entry, onSave, disabled })` — одна строка ввода, используется и в `DayEditorPopover` таблицы месяца.

- [ ] **Step 1: Страница** — гард литералом `hasModuleAccess(session, "worktime")`; `employeeId` — UUID, иначе `notFound()`; сотрудник не в организации → `notFound()`.
- [ ] **Step 2: `DayRowEditor`:** поля Beginn · Pause · Ende · Код · Dauer (необязательно) · aufgezeichnet am; рядом с полем — распознанное значение («= 05:30», «= 0:45»); `ambiguous` — выбор из `options` до сохранения; сохранение при уходе со строки через `saveDays`; ошибка — строка красная, введённое не теряется; Tab по полям, Enter — следующая строка; «Как вчера»; «Стереть день».
- [ ] **Step 3: `EmployeeMonth`:** дни месяца с днём недели и пометкой праздника; итоги (часы, отсутствие, минимум, вердикт с честной формулировкой для почасовой ставки); «Summe на листе»; кнопки «Заполнить будни» (`TemplateDialog`: Beginn/Pause/Ende → `applyTemplate`, показать `notes`), «Подтвердить месяц» (`confirmMonth`), «Отменить последнее действие» (последний `batch_id` из журнала → `undoBatch`), «Перенести/сдвинуть дни» (`MoveDaysDialog` → `moveDays`, на `errWorktimeTargetHasDays` — вопрос «заменить?» → `replace: true`); «Следующий сотрудник» / «Следующий без часов». Для выгруженного месяца любое действие спрашивает причину.
- [ ] **Step 4: `PayBlock`:** история ставок/окладов (отменённые зачёркнуты, с причиной), «Добавить» (`addPayTerms`), «Отменить» с причиной (`voidPayTerms`); брутто и дата выплаты месяца (`saveEmployeeMonth`) с подсказкой «что засчитывается»; в маске — «скрыто для поддержки». **`TrackingToggle`** — «учёт не ведётся» с причиной (`setTracking`). **`JournalList`** — события: что было → что стало, `actor_name`, время, причина.
- [ ] **Step 5: `DayEditorPopover`** в `MonthBoard` (Task 9) — `DayRowEditor` во всплывающем окне.
- [ ] **Step 6: i18n** строк через `npm run i18n:add`.
- [ ] **Step 7: Проверка глазами** (390 и 1440, пользователь `wt-office`): ввести `5`, `1`, `14` → 05:00 / 60 / 14:00, часы 8:00; `0,5` в паузе спрашивает; шаблон на февраль заполняет будни и `U` по отпуску сида; «Отменить последнее действие» снимает шаблон; сдвиг дней на +1; ставка с неверной датой отменяется; журнал показывает всё.
- [ ] **Step 8: Коммит** `feat(worktime): страница сотрудника — ввод по дням, шаблон, оплата, журнал`.

---

### Task 11: Брутто из Excel, дата выплаты фирмы, «добавить в месяц»

**Files:**
- Create: `src/components/worktime/gross-paste-dialog.tsx`, `paid-on-dialog.tsx`, `add-to-month-dialog.tsx`
- Modify: `src/components/worktime/month-header.tsx`

**Interfaces:**
- Consumes: `parseGrossPaste` (Task 7), `applyGrossPaste`, `saveMonthPaidOn`, `addEmployeeToMonth` (Task 8).

- [ ] **Step 1: `GrossPasteDialog`:** textarea → предпросмотр (`parseGrossPaste` на клиенте по списку сотрудников месяца): сопоставленные с суммами, несопоставленные с причиной; «Записать N» → `applyGrossPaste`.
- [ ] **Step 2: `PaidOnDialog`** → `saveMonthPaidOn`; **`AddToMonthDialog`** — поиск по всем сотрудникам организации, включая архив (имя, Pers.-Nr.) → `addEmployeeToMonth`.
- [ ] **Step 3: i18n**, проверка глазами: вставка трёх строк из теста Task 7 даёт 2 сопоставления и 1 ошибку; дата выплаты меняет M-PAYDATE.
- [ ] **Step 4: Коммит** `feat(worktime): брутто столбцом, дата выплаты, добавить сотрудника в месяц`.

---

### Task 12: Выгрузка xlsx и «выгружен»

**Files:**
- Create: `src/lib/worktime/sheet.ts`, `sheet.test.ts`, `src/app/api/reports/worktime/route.ts`
- Modify: `src/lib/reports/registry.ts:35` (`{ id: "worktime_export", group: "exports", titleKey: "wtExportTitle", descKey: "wtExportDesc", href: "/worktime", module: "worktime", format: "xlsx" }`)
- Modify: `src/components/worktime/month-header.tsx`

**Interfaces:**
- Consumes: `loadWorktimeMonth`, `WorktimeMonthView`; `beginReportExport` (`src/lib/reports/export-db-server.ts:40`), `xlsxResponse`, `exportFileName` (`src/lib/export/workbook.ts`), `markMonthExported`.
- Produces: `buildWorktimeSheets(view: WorktimeMonthView): { overview: { headers: string[]; rows: (string | number)[][] }; days: { headers: string[]; rows: (string | number)[][] } }` — заголовки **по-немецки** при любой локали: overview `["Pers.-Nr.", "Name", "01.02", …, "Stunden", "Abwesenheit", "Mindestlohn-Minimum €", "Ergebnis"]`; days `["Pers.-Nr.", "Name", "Datum", "Beginn", "Pause", "Ende", "Stunden", "Kürzel", "aufgezeichnet am"]`.

- [ ] **Step 1: Тест `sheet.test.ts`:** фикстура из `view.test.ts` → в overview строка на каждого из `rows` (без `trackingOff`), «Stunden» `"161:30"`, в days ночная смена записана датой начала, `X` (маска) выгружается как пусто.
- [ ] **Step 2: Run** → FAIL; реализовать; → PASS.
- [ ] **Step 3: Route** `GET /api/reports/worktime?month=YYYY-MM` по образцу `src/app/api/reports/fleet-usage/route.ts`: `beginReportExport(session, { module: "worktime", report: "worktime_export", details: { month } })`, ExcelJS два листа, закреплённая шапка, `xlsxResponse`.
- [ ] **Step 4: Кнопка:** с правом правки — «Выгрузить» = `markMonthExported(month)` и переход на route; только просмотр — «Скачать» без пометки. Плашка «изменено после выгрузки» и `exportDelta` у строк (Task 9) проверяются: выгрузить → изменить день → плашка и «в выгрузке 8:00 → сейчас 8:30».
- [ ] **Step 5: Журнал для Zoll.** `buildJournalSheet(events: JournalEvent[]): { headers: string[]; rows: (string | number)[][] }` в `sheet.ts` (заголовки `["Zeitpunkt", "Datum", "Änderung", "vorher", "nachher", "durch", "Grund"]`) + тест; route принимает `&employee=<uuid>` и тогда отдаёт журнал сотрудника за месяц; кнопка «Журнал (xlsx)» на странице сотрудника (Task 10).
- [ ] **Step 6: Коммит** `feat(worktime): выгрузка месяца и журнала в xlsx, отметка «выгружен»`.

---

### Task 13: Кабинет платформы — ставки минималки

**Files:**
- Create: `src/app/(app)/platform/minimum-wage/page.tsx`, `src/components/platform/minimum-wage-section.tsx`, `src/lib/actions/platform-minimum-wage.ts`
- Modify: `src/components/layout/app-shell.tsx:182-188` (`cabinetTabs` += `/platform/minimum-wage`)

**Interfaces:**
- Consumes: `requirePlatformPage` (`src/lib/auth/platform-page.ts`), `requirePlatform` (`src/lib/auth/platform-guard.ts`), `createAdminClient`, `missingNextYearRate` (Task 6).
- Produces: `addMinimumWageRate(input: { validFrom: string; wageCents: number; minijobLimitCents: number; source: string }): Promise<void>`, `voidMinimumWageRate(id: string, reason: string): Promise<void>` — обе `requirePlatform()`, `createAdminClient()`, запись в `platform_access_log` (`action: "minimum_wage_add" | "minimum_wage_void"`), `revalidatePath("/platform/minimum-wage")`; дубль `valid_from` → `ActionError("errWageRateExists")`; пустая причина → `ActionError("errReasonRequired")`.

- [ ] **Step 1: Страница:** `const gate = await requirePlatformPage("/platform/minimum-wage"); if (!gate.ok) return gate.screen;` — история (с отменёнными), форма добавления (евро → центы), отмена с причиной; жёлтая строка при `missingNextYearRate(rates, todayIn("Europe/Berlin"))`.
- [ ] **Step 2: i18n**, проверка глазами под платформенным админом сида на admin-хосте (как `/platform/stats`): добавить ставку 2028, отменить её с причиной — история показывает обе.
- [ ] **Step 3: Коммит** `feat(platform): ставки минималки в кабинете`.

---

### Task 14: Удаление через 2 года и напоминание

**Files:**
- Create: `src/lib/worktime/retention.ts`, `retention.test.ts`, `src/lib/worktime/retention-server.ts`, `src/lib/reminders/worktime-block.ts`, `worktime-block.test.ts`
- Modify: `src/app/api/platform/subscriptions-sweep/route.ts` (шаг `guarded("worktime retention", () => sweepWorktime())`, ключ `worktime` в `done`)
- Modify: `src/lib/reminders/query.ts` (`ReminderCategory` += `"worktime"`, `REMINDER_RESPONSIBILITY.worktime = "hr"`, блок по образцу inventory 1686–1699, viewer-гейт `hasModuleAccess(…, "worktime")` через `engineFlagArgs` в `src/lib/reminders/personal.ts:58`), `src/app/(app)/reminders/page.tsx:15-60` (`categoryLabel`)

**Interfaces:**
- Produces:
```ts
export function retentionStatus(month: string, today: string): "keep" | "warn" | "delete"; // delete с 1-го числа месяца month+25; warn за 30 дней до этого
export function purgeBefore(today: string): string;                                       // первое число самого раннего хранимого месяца
export async function sweepWorktime(now?: Date): Promise<{ orgs: number; deleted: number; errors: number }>;
export function worktimeReminders(input: { oldestMonth: string | null; today: string; canWrite: boolean }): Reminder[]; // key `worktime-retention-${month}`
```
  `sweepWorktime` — `createAdminClient().rpc("worktime_purge_expired", { p_before: purgeBefore(today) })`; функция базы удаляет дни, `worktime_employee_months`, события этих месяцев (флаг `kepwise.worktime_purge`), `worktime_months`, и возвращает счётчики по организациям; на каждую организацию — `audit_log` через `buildAuditEvent({ organizationId, actorId: null, entityType: "worktime", action: "retention_purged", payload: { month, rows } })`.
- [ ] **Step 1: Тесты `retention.test.ts`:** `retentionStatus("2026-02","2028-02-28")` → `"warn"`, `("2026-02","2028-01-29")` → `"warn"` (30 дней до 01.03.2028), `("2026-02","2028-01-28")` → `"keep"`, `("2026-02","2028-03-01")` → `"delete"`; `purgeBefore("2028-03-01")` → `"2026-03-01"`. `worktime-block.test.ts`: `oldestMonth "2026-02"`, today `2028-02-10` → один yellow reminder; `null` → пусто.
- [ ] **Step 2: Run** → FAIL; реализовать; → PASS.
- [ ] **Step 3: Проверка:** локально вставить сид-день `2024-01-10`, вызвать `sweepWorktime(new Date("2026-03-01"))` из `npx tsx` → день удалён, строка `audit_log` есть, дни 2024-02+ на месте.
- [ ] **Step 4: Коммит** `feat(worktime): удаление учёта через 2 года и напоминание за 30 дней`.

---

### Task 15: Сиды, ассистент, сторожа

**Files:**
- Modify: `scripts/seed-pilot.ts` (функция `seedWorktime(orgId, userIdByEmail)` после `seedInventory`, через `signInSeedUser` + `rpcOrThrow`; пользователи — Task 2)
- Modify: `src/lib/demo/seed.ts` (блок worktime по образцу inventory 1137–1180, сервисным ключом)
- Modify: `src/lib/assistant/app-guide.ts` (раздел «РАБОЧЕЕ ВРЕМЯ (/worktime …)» вместо строки «В РАЗРАБОТКЕ» 3137; маршруты `/worktime`, `/worktime/…`, `/platform/minimum-wage` не нужен — платформенные исключены)
- Modify: `qa/map.json` — только `npm run qa:map`

- [ ] **Step 1: `seedWorktime`** — прошлый месяц относительно сегодняшнего для 7 водителей «GLS Pilot»: ровный месяц 05:00–14:00/60; Dauer = время + 60 во всех строках; работа в воскресенье и пустой понедельник; день 06:30–17:30/45 (> 10 ч); день 06:00–13:00/0 (без паузы); минджобер (`employment_type = mini_job`) на 2700 мин; дни шаблона без подтверждения; уволенный 15-го. Ставки: оклад 222400 у одного (вердикт fail), почасовая 1500 у другого, отменённая запись у третьего; брутто у одного; `tracking=false` у офисного. Идемпотентно (счётчик → «already seeded»). `IMP01` не трогать.
- [ ] **Step 2: Демо-сид** — тот же набор в упрощённом виде; `npm run qa:demo` → PASS.
- [ ] **Step 3: `app-guide.ts`** — раздел по § 10 спека: откуда часы, минимум, почему Dauer не считается, коды дня (§ 3.1), шаблон и подтверждение, исправление/отмена/перенос, выгрузка и «изменено после выгрузки», почасовая ставка без брутто, бумагу хранить 2 года, удаление через 2 года, ставки задаёт платформа.
- [ ] **Step 4: Run** `npm run db:reset && npm run seed && npm run qa:map && npx vitest run src/lib/assistant` → PASS (предупредить владельца о `db:reset`).
- [ ] **Step 5: SQL-проверка Review Focus 5:** под `wt-office` `select worktime_month(<org>, '<прошлый месяц>')` → сотрудники и `absences` непустые; под платформенным админом без членства → `masked = true`, нет `'K'`, `pay_terms` null.
- [ ] **Step 6: Коммит** `feat(worktime): сид, демо, справочник ассистента`.

---

### Task 16: Полная проверка ветки

- [ ] **Step 1:** `npm run lint && npm run test:run && npm run build` → без ошибок.
- [ ] **Step 2:** `npm run qa:grants && npm run qa:rls && npm run qa:map && npm run qa:routes && npm run qa:timing` → PASS; `/worktime` TTFB в ориентире 130–180 мс.
- [ ] **Step 3: Браузер** (Playwright MCP, закрыть вкладки после), под `wt-office` (обычный сотрудник), 1440 и 390: три момента § 9 спека — пустой месяц, ошибка и отмена, правка выгруженного месяца; под `wt-view` — кнопки правки недоступны и сказано почему; под админом сида — бэкфилл `hr → worktime` виден в «Команде».
- [ ] **Step 4:** агенты `slice-check` и `integration-seams` по ветке; находки — исправить и повторить Step 1.
- [ ] **Step 5:** `/qa` по `docs/QA.md`.
- [ ] **Step 6: Отчёт владельцу.** Выпуск (`whats-new` v0.59.0 или следующая — по договорённости с P-touch, сверка метки миграции с `supabase/CLOUD.md`, миграция 232 владельцу текстом в чат, `/ship`) — **только по команде владельца**.
