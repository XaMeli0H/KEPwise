# Рабочее время: только часы — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** День в `/worktime` = дата + часы + код; K/U/UU/F — виртуальные из KEPwise; фото-этап и старые колонки вычищены; брутто — необязательная колонка доски.

**Architecture:** Миграция 233 стирает дни, удаляет колонки времени/фото, переименовывает `net_minutes` → `minutes` и переписывает функции 232. Виртуальные дни считает чистый TS (`virtual.ts`) поверх payload, не храня их. Отпечаток выгрузки считает TS и передаёт в `worktime_mark_exported`.

**Tech Stack:** Next.js (App Router, server actions — читать `node_modules/next/dist/docs/` при сомнении), Supabase/PostgREST + plpgsql, Vitest (`npm run test:run`), Tailwind.

**Spec:** `docs/superpowers/specs/2026-10-08-worktime-hours-only-design.md` (читать целиком; § ссылки ниже — на него).

## Global Constraints

- Ветка `feat/worktime-hours-only`; коммиты локально, **не пушить** (выпуск — `/ship` после применения 233 в облаке владельцем).
- Миграция: `supabase/migrations/20261008125000_233_worktime_hours_only.sql`; 232 не редактировать (хук).
- Перед `npm run db:reset` — `ListAgents`; если живы параллельные сессии kepwise — предупредить их через `SendMessage`.
- Каждая новая/переписанная функция: `security definer`, `set search_path = public`, `revoke all … from public, anon`, `grant execute … to authenticated` — как в 232; хелперы прав — через `verified_uid()`.
- Ошибки server action — `ActionError("код")`; даты — `todayIn(tz)` / `localToday()`; выборки растущих таблиц — `readAll`.
- i18n: каждый новый ключ — `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`; удалённые ключи — из всех 6 локалей; термины по `docs/i18n-glossary.md`; тон «ты».
- Часы: максимум 1440 мин/день (`duration_too_long`); ввод — `parseDuration` из `src/lib/worktime/parse.ts`.
- K/U/F — отсутствие по договору: `dailyContractMinutes(weekly_hours, week)`; UU — 0.
- Больничный без `ends_on` → виртуальная K только на `starts_on`.
- Виртуальные дни — только даты из `calendar` (рабочие дни недели фирмы) в пределах занятости.
- Коды ошибок SQL новые: `code_with_hours` (заменяет `code_with_times`); остальные — как в 232.

## Review Focus

1. Больничный и отпуск пересекаются с праздником и друг с другом — должен выиграть F, затем K > U > UU > other (тест в Task 3).
2. Провайдер (маска) открывает месяц с больничным и вводит часы в виртуальную X — сохраняется K, деньги скрыты, D-EMPTY не стреляет (тесты в Task 3 и Task 1).
3. Вставка столбца брутто длиннее числа строк под ячейкой / с пустыми и кривыми строками — лишнее не пишется, кривое показывается до записи (тест в Task 8).
4. Старая вкладка шлёт `starts_at` после деплоя — `bad_input`, ничего не записано (тест в Task 1).
5. Сотрудник из импорта без `weekly_hours`, в месяце только праздник — строка «тихая»: `no_records`, без D-EMPTY и без «нет часов по договору» (тест в Task 3).

---

### Task 1: Миграция 233

**Files:**
- Create: `supabase/migrations/20261008125000_233_worktime_hours_only.sql`
- Modify: `src/types/database.ts` (строки `worktime_days`, `worktime_employee_months`, `worktime_events`)
- Modify: `supabase/CLOUD.md` — не трогать (обновляется `npm run qa:cloud` после применения)

**Interfaces — Produces (контракт для TS):**
- `worktime_days`: `id, organization_id, employee_id, work_date, minutes int null (0..1440), code, absent_minutes, source ('manual'|'template'), confirmed, updated_by, updated_at`.
- `worktime_save_days(p_org, p_employee, p_days jsonb, p_source, p_reason) → uuid|null`; элемент `{date, minutes, code, absent_minutes, clear}`; любой другой ключ → `bad_input`.
- `worktime_save_employee_month(...)`: `p_fields` без `written_total_minutes` (ключ → `bad_input`).
- `worktime_mark_exported(p_org uuid, p_month date, p_snapshot jsonb)`; `p_snapshot = {employee_id: {worked:int, absence:int|null, paid:int|null}}`; у маскированного → `support_session_forbidden`.
- Payload (`worktime_month` / `worktime_employee_month`): `days[]` = `{employee_id, work_date, minutes, code, absent_minutes, source, confirmed, edited}`; `employee_months[]` без `written_total_minutes`; нет `prev_days`; `absences[].kind` ∈ `vacation|unpaid|other|sick|hidden` (больничные маскированному — `hidden`, тот же фильтр дат); `export_snapshot` — объект из `p_snapshot` или null; `member_ids_without_hours` — см. Step 3.

- [ ] **Step 1: Написать миграцию — данные и схема**

Порядок в файле:
1. `insert into audit_log` (как пишет 232 при служебных действиях; посмотреть формат в 232/`worktime_purge_expired`) с числом строк, затем `delete from worktime_days; delete from worktime_events where kind not in ('pay_terms_added','pay_terms_voided'); delete from worktime_employee_months; delete from worktime_months;` — триггер append-only `worktime_events_append_only` на время удаления обойти тем же способом, что 232 в `worktime_purge_expired` (прочитать его).
2. `drop function worktime_net_minutes(time,time,integer)`.
3. `alter table worktime_days drop constraint worktime_days_code_without_times, drop constraint worktime_days_absent_only_sa_su, drop constraint worktime_days_not_empty`; `drop column starts_at, ends_at, pause_minutes, written_minutes, recorded_on, scan_id`; `rename column net_minutes to minutes`; `add constraint worktime_days_minutes_range check (minutes between 0 and 1440)`; `add constraint worktime_days_code_with_hours check (code not in ('U','UU','WE','FREI') or coalesce(minutes,0) = 0)`; вернуть `absent_only_sa_su` как было; `add constraint worktime_days_not_empty check (num_nonnulls(minutes, code, absent_minutes) > 0)`; `source` check → `('manual','template')`.
4. `worktime_employee_months drop column written_total_minutes`; `worktime_events drop column scan_id`, `source` check → `('manual','template')`.

- [ ] **Step 2: Переписать функции снимка и записи**

`create or replace` для: `worktime_day_snapshot` (ключи `date, minutes, code, absent_minutes, source, confirmed`), `worktime_day_now`, `worktime_employee_month_snapshot` (без `written_total_minutes`), `worktime_put_day`, `worktime_save_days`, `worktime_confirm_days`, `worktime_move_days`, `worktime_undo_batch`, `worktime_save_employee_month`, `worktime_add_to_month`, `worktime_void_pay_terms`, `worktime_purge_expired` — каждую скопировать из 232 и убрать удалённые колонки. Особое в `worktime_save_days`:
- ключи элемента проверять: `exists (select 1 from jsonb_object_keys(v_el) k where k not in ('date','minutes','code','absent_minutes','clear'))` → `bad_input`;
- `minutes > 1440` → `duration_too_long`; `< 0` → `bad_input`;
- U/UU/WE/FREI при `minutes > 0` → `code_with_hours`;
- `X` принимается у маскированного, если у дня сохранён `K` **или** на дату есть больничный (`sick_leaves`: `starts_on <= d and (ends_on >= d or (ends_on is null and starts_on = d))`) → сохраняется `K`.

`worktime_confirm_days`: до подтверждения стереть неподтверждённые дни шаблона сотрудника за месяц на датах отсутствия (одобренный отпуск любого вида или больничный по правилу выше) — `day_cleared`, `reason = 'absence'`, в том же batch; остальное как в 232.

- [ ] **Step 3: Переписать `worktime_payload` и `worktime_mark_exported`**

`worktime_payload`: формат по Interfaces. `member_ids_without_hours`: сотрудник без сохранённых дней в месяце **и** не так, что каждый день от 1-го числа до `min(вчера в поясе фирмы, конец месяца)` покрыт отсутствием (одобренный отпуск, больничный с `ends_on`; без `ends_on` — только `starts_on`). Если месяц ещё не начался или вчера < 1-го — как раньше. `history.worked_minutes` — `sum(minutes)`. `worktime_month_changed`: если читает `month_exported.after` как минуты — привести к новому снимку (`changed_employee_ids` по событиям — без изменений).

`worktime_mark_exported(p_org, p_month, p_snapshot)`: `drop function` старой сигнатуры; проверка формы `p_snapshot` (объект, ключи uuid сотрудников состава, значения — объекты с `worked`), маска → `support_session_forbidden`; событие `month_exported` с `after = p_snapshot`.

- [ ] **Step 4: Применить локально и проверить**

Run: `npm run db:reset && npm run qa:grants && npm run qa:rls`
Expected: сброс без ошибок; `qa:grants`/`qa:rls` зелёные.

Ручные SQL-проверки (psql локальной базы, как в скилле `new-migration`): `worktime_save_days` с элементом `{"date":"2026-10-05","starts_at":"08:00"}` → `bad_input`; `{"date":"2026-10-05","minutes":480,"code":"U"}` → `code_with_hours`; `{"date":"2026-10-05","minutes":1500}` → `duration_too_long`; `{"date":"2026-10-05","minutes":510}` → batch id и строка `minutes=510`.

- [ ] **Step 5: Обновить `src/types/database.ts`** под новые колонки (руками, по образцу соседних таблиц), `npx tsc --noEmit` покажет все места кода, которые чинят Task 2–9 — список сохранить в отчёт задачи.

- [ ] **Step 6: Агент `migration-guard`** на файл 233; находки уровня E исправить.

- [ ] **Step 7: Commit**

```bash
git add supabase/migrations/20261008125000_233_worktime_hours_only.sql src/types/database.ts
git commit -m "feat(worktime): 233 — только часы, без времени и фото"
```

---

### Task 2: Типы и модель дня

**Files:**
- Modify: `src/lib/worktime/types.ts`, `src/lib/worktime/model.ts`, `src/lib/worktime/money.ts`
- Delete: `src/lib/worktime/gross-paste.ts`, `src/lib/worktime/gross-paste.test.ts`
- Test: `src/lib/worktime/model.test.ts`, `src/lib/worktime/money.test.ts`

**Interfaces — Produces:**
```ts
// types.ts
export interface DayEntry { date: string; minutes: number | null; code: DayCode | null; absentMinutes: number | null }
export interface DayRecord extends DayEntry {
  source: "manual" | "template" | "kepwise"; // "kepwise" = виртуальный день
  confirmed: boolean; edited: boolean;
}
// model.ts
export function dayError(e: DayEntry): "code_with_hours" | "absent_without_code" | null
export function absenceMinutes(d: DayRecord, dailyContract: number | null): number | null
// money.ts (перенос из gross-paste.ts, тело без изменений)
export function parseAmountCents(raw: string): number | null
```
`netMinutes` удаляется. `absenceMinutes`: K/F с `minutes > 0` → 0; иначе K/U/F → `dailyContract`; UU/WE/FREI/SA → 0; SU → `absentMinutes`; X → null.

- [ ] **Step 1: Тесты** — в `model.test.ts` заменить тесты времени на: `dayError({code:"U",minutes:480})` → `"code_with_hours"`; `dayError({code:"K",minutes:180})` → `null`; `absenceMinutes(K без minutes, 480)` → 480; `absenceMinutes(K, minutes 180, 480)` → 0; `absenceMinutes(F, null contract)` → null; `absenceMinutes(UU, 480)` → 0. Перенести тесты `parseAmountCents` из `gross-paste.test.ts` в `money.test.ts` (`"2.502,00"` → 250200, `"1800"` → 180000, `"abc"` → null).
- [ ] **Step 2:** `npx vitest run src/lib/worktime/model.test.ts src/lib/worktime/money.test.ts` — FAIL.
- [ ] **Step 3:** реализовать; `pay-block.tsx` импорт `parseAmountCents` → из `@/lib/worktime/money`.
- [ ] **Step 4:** те же тесты — PASS.
- [ ] **Step 5: Commit** `refactor(worktime): день — минуты и код, parseAmountCents в money`.

---

### Task 3: Виртуальные дни и сборка строки

**Files:**
- Create: `src/lib/worktime/virtual.ts`, `src/lib/worktime/virtual.test.ts`
- Modify: `src/lib/worktime/view.ts`, `src/lib/worktime/checks.ts` (`KepwiseAbsence` + `"hidden"`), `src/lib/worktime/view.test.ts`

**Interfaces:**
- Consumes: `DayRecord` (Task 2), payload по Task 1.
- Produces:
```ts
// virtual.ts
export interface VirtualInput {
  month: string; workdays: ReadonlySet<string>; holidays: ReadonlySet<string>;
  range: { start: string | null; end: string | null };
  absences: ReadonlyMap<string, KepwiseAbsence>; // из absenceMap
  saved: Readonly<Record<string, DayRecord>>;
  masked: boolean;
}
/** Дата → виртуальный день (source "kepwise", confirmed true, edited false). "other" → в closedDates, без записи. */
export function virtualDays(i: VirtualInput): { days: Record<string, DayRecord>; closedDates: Set<string> }
// view.ts
export interface ExportFingerprint { worked: number; absence: number | null; paid: number | null }
export function rowFingerprint(row: EmployeeRowView): ExportFingerprint
// EmployeeRowView: + virtualDates: string[]; exportDelta: { before: ExportFingerprint; after: ExportFingerprint } | null;
// - writtenTotalMinutes
```

Правила `virtualDays`: дата ∈ `workdays`, в `range`, нет сохранённого дня **или** сохранённый день `source==="template" && !confirmed` и на дату есть отсутствие/праздник. Праздник → F; иначе по `absences`: sick → K, hidden → X, vacation → U, unpaid → UU, other → `closedDates`. `absenceMap`: больничный с `ends_on === null` → только `starts_on`; `ABSENCE_RANK.hidden = ABSENCE_RANK.sick`.

`buildRow`: `days` = сохранённые ⊕ виртуальные (виртуальный заменяет неподтверждённый шаблонный); `workedMinutes` = сумма `minutes` всех дней; отсутствие — по всем дням (виртуальные включительно); `status === "no_records"` и `anyRecord` для D-EMPTY — только по сохранённым; `contractMissing` — только если `daily === null` и (есть сохранённый день или виртуальная K/U); M-AVG6 — виртуальные не считаются в `recordCount` и `workedMinutes`. Убрать `prev_days`, `writtenTotal`, `hhmm`. `exportDelta`: `payload.export_snapshot?.[id]` против `rowFingerprint(row)`; разница по `paid` (или `worked`, если `paid` null у обоих) → delta. Плашка месяца `changedAfterExport` = `payload.changed_after_export || rows.some(r => r.exportDelta)`.

- [ ] **Step 1: Тесты `virtual.test.ts`:**
  - больничный 05–09.10 (пн–пт), неделя ÷5 → K на 5 дат, сб/вс нет;
  - больничный с `ends_on: null`, `starts_on: 05.10` → K только 05.10;
  - 03.10 праздник + отпуск 01–09.10 → 03.10 F, остальные U (только рабочие дни);
  - отпуск + больничный на одной дате → K;
  - сохранённый день с часами на дате отпуска → виртуального нет;
  - неподтверждённый шаблонный день на дате больничного → виртуальная K;
  - `other` → нет записи, дата в `closedDates`;
  - masked, `hidden` → X;
  - дата до `range.start` → нет записи.
- [ ] **Step 2: Тесты `view.test.ts`** (заменить тесты времени/Summe/prev_days): сотрудник `weekly_hours: null`, только праздник 03.10 → `status "no_records"`, нет D-EMPTY, `money.reason` не `no_contract_hours`; сотрудник 40 ч, больничный 2 дня + 18 ч работы → `workedMinutes 1080`, `absenceMinutes 960`; маска + `hidden` → `days[d].code === "X"`, `money.reason === "masked"`; `export_snapshot` с `paid` 9000 и текущим 9960 → `exportDelta` и `changedAfterExport === true`.
- [ ] **Step 3:** `npx vitest run src/lib/worktime/virtual.test.ts src/lib/worktime/view.test.ts` — FAIL.
- [ ] **Step 4:** реализовать.
- [ ] **Step 5:** те же — PASS.
- [ ] **Step 6: Commit** `feat(worktime): K/U/F из KEPwise — виртуальные дни`.

---

### Task 4: Проверки

**Files:**
- Modify: `src/lib/worktime/checks.ts`, `src/lib/worktime/finding-text.ts`, `src/components/worktime/findings-text.tsx`, `src/lib/worktime/law.ts` (убрать неиспользуемые константы перерыва/отдыха/`recordDays`)
- Test: `src/lib/worktime/checks.test.ts`, `src/lib/worktime/finding-text.test.ts`, `src/lib/worktime/law.test.ts`

**Interfaces:**
- Consumes: `DayRecord` (Task 2), `closedDates` (Task 3).
- Produces: `CheckInput` без `prevDayEnd`, `writtenTotal`; `+ closedDates: ReadonlySet<string>`; `+ savedCount: number` (для `anyRecord`). `FindingCode` без `D-REST, D-BREAK, D-PART, D-LATE, D-DAUER, D-DAUER-MONTH, M-SUM`.

D-10H/D-8H — по `d.minutes`. D-EMPTY: пропускать даты из `days` (любой источник) и `closedDates`; включается только при `savedCount > 0`. D-ABS для виртуальных не считать (они и есть отсутствие). D-SUNDAY: `hasWork` = `minutes > 0`.

- [ ] **Step 1: Тесты:** удалить тесты снятых кодов; добавить: день `minutes 660` → D-10H; день `minutes 540` → D-8H; `savedCount 0` и пустые рабочие дни → нет D-EMPTY; `savedCount 1`, пустой прошедший день из `closedDates` → нет D-EMPTY; сохранённый день `minutes 480` без кода на дате отпуска → D-ABS `work_on_absence`; сохранённый K `minutes 180` на дате больничного → нет D-ABS.
- [ ] **Step 2:** `npx vitest run src/lib/worktime/checks.test.ts src/lib/worktime/finding-text.test.ts src/lib/worktime/law.test.ts` — FAIL.
- [ ] **Step 3:** реализовать; в `view.ts` передать `closedDates`, `savedCount`.
- [ ] **Step 4:** PASS.
- [ ] **Step 5: Commit** `refactor(worktime): проверки без времени начала и конца`.

---

### Task 5: Ввод дня, шаблон, «Как вчера»

**Files:**
- Modify: `src/lib/worktime/day-input.ts`, `src/lib/worktime/template.ts`
- Test: `src/lib/worktime/day-input.test.ts`, `src/lib/worktime/template.test.ts`

**Interfaces — Produces:**
```ts
// day-input.ts
export interface DayDraft { hours: string; code: string; absent: string }
export type DraftField = "hours" | "absent";
export const EMPTY_DRAFT: DayDraft = { hours: "", code: "", absent: "" };
export function draftFrom(e: DayEntry | null | undefined): DayDraft
export function readDraft(date: string, d: DayDraft, virtual: DayRecord | null): DraftResult // entry: DayEntry | null (null = стереть)
export function previousEntry(days: Record<string, DayRecord>, date: string): DayRecord | null // ближайший раньше date, source !== "kepwise", minutes > 0
export function copyDraft(prev: DayRecord): DayDraft // hours + code (+absent)
// template.ts
export interface TemplateInput { calendar; range; existing: Set<string>; blocked: Set<string> /* даты виртуальных дней */; minutes: number }
export function templateDays(i: TemplateInput): { days: DayEntry[] }
```
`readDraft` с `virtual`: часы в виртуальную K/F/X → код сохраняется; в U/UU → код снимается; пустые часы и пустой код → `entry: null`. «0» без кода → `minutes: 0`. Часы > 1440 → поле `hours` в ошибке `duration_too_long`. `TemplateNote`/`absences`/`federalStateMissing` из шаблона убираются (виртуальные дни делает Task 3).

- [ ] **Step 1: Тесты:** `readDraft("2026-10-05", {hours:"8,3",code:"",absent:""}, null).entry.minutes === 510`; `{hours:"3"}` с виртуальной K → `code "K", minutes 180`; `{hours:"8"}` с виртуальной U → `code null, minutes 480`; `{hours:"25"}` → ошибка `hours`; `previousEntry` пропускает виртуальную U и день только с кодом; `templateDays({minutes:510, blocked:{05.10}, existing:{06.10}})` заполняет рабочие дни кроме 05 и 06.
- [ ] **Step 2:** `npx vitest run src/lib/worktime/day-input.test.ts src/lib/worktime/template.test.ts` — FAIL.
- [ ] **Step 3:** реализовать.
- [ ] **Step 4:** PASS.
- [ ] **Step 5: Commit** `refactor(worktime): ввод дня — часы и код, шаблон по часам`.

---

### Task 6: Server actions и выгрузка данных сотрудника

**Files:**
- Modify: `src/lib/actions/worktime.ts`, `src/lib/actions/employee-data.ts`, `src/lib/actions/employee-data.export.test.ts`, `src/lib/worktime/load-server.ts` (если нужно для отпечатка)
- Test: `src/lib/worktime/require-server.test.ts` (если затронут), `employee-data.export.test.ts`

**Interfaces:**
- Consumes: формат функций Task 1; `DayEntry` (Task 2); `templateDays` (Task 5); `buildMonthView`, `rowFingerprint` (Task 3).
- Produces: `saveDays(employeeId, month, days: DayEntry[], reason?)` шлёт `{date, minutes, code, absent_minutes}` / `{date, clear:true}`; `applyTemplate(employeeId, month, minutes: number, reason?)`; `saveEmployeeMonth` без `writtenTotalMinutes`; `markMonthExported(month)` — грузит месяц (`loadWorktimeMonth`), строит отпечаток `{[row.employeeId]: rowFingerprint(row)}` по `rows`, шлёт `p_snapshot`; маска → `ActionError("errWorktimeSupportSession")` до RPC. `applyGrossPaste` — без изменений (его использует колонка Task 8).

`employee-data.ts`: выборка `worktime_days` — `work_date, minutes, code, absent_minutes, source, confirmed`; `worktime_employee_months` без `written_total_minutes`; `worktime_events` без `scan_id`.

- [ ] **Step 1:** обновить `employee-data.export.test.ts` под новые колонки (ожидаемые ключи без `scan_id`, `written_total_minutes`).
- [ ] **Step 2:** `npx vitest run src/lib/actions/employee-data.export.test.ts` — FAIL.
- [ ] **Step 3:** реализовать actions и `employee-data.ts`.
- [ ] **Step 4:** `npx vitest run src/lib/actions src/lib/worktime && npx tsc --noEmit` — PASS / 0 ошибок в `src/lib`.
- [ ] **Step 5: Commit** `refactor(worktime): actions под 233, отпечаток выгрузки`.

---

### Task 7: Экран сотрудника за месяц

**Files:**
- Modify: `src/components/worktime/day-row-editor.tsx`, `day-editor-popover.tsx`, `employee-month.tsx`, `template-dialog.tsx`, `use-worktime-write.tsx` (если шлёт старые поля)

**Interfaces:**
- Consumes: `DayDraft`, `readDraft`, `previousEntry`, `copyDraft` (Task 5); `saveDays`, `applyTemplate`, `saveEmployeeMonth` (Task 6); `row.days` с `source "kepwise"` (Task 3).

Строка: `Datum · Stunden · Code` (+ «отсутствовал» у SA/SU). `DAY_GRID` — три колонки (+ условная). Виртуальная строка: тот же вид, бейдж `wtFromKepwise` («aus KEPwise»), `title` — `wtFromKepwiseHintHr` при праве `hr`, иначе `wtFromKepwiseHintNoHr` (право брать из сессии, как соседние экраны: `hasModuleAccess(session,'hr')` на странице, проп вниз). Из `employee-month.tsx` убрать блок Summe. `template-dialog`: одно поле «часы на будний день». Удалить чтение `recordedOn`/`netMinutes`.

i18n (6 локалей): добавить `wtColHoursDay` («Stunden»), `wtFromKepwise`, `wtFromKepwiseHintHr`, `wtFromKepwiseHintNoHr`, `wtTemplateHours`, `wtTemplateHint` (новый текст: «Gefüllt werden nur leere Werktage — Urlaub, Krankheit und Feiertage kommen automatisch aus KEPwise.»); удалить `wtFieldStart`, `wtFieldEnd`, `wtFieldPause`, `wtFieldRecorded`, `wtRecordedOnly`, `wtTemplateNeedTimes`, ключи Summe/Dauer, `wtJRecorded` и снятых находок (`wtFindingDRest|DBreak|DPart|DLate|DDauer*|MSum`) — полный список собрать `grep -n "wtField\|wtFinding\|Summe" src/lib/i18n/messages.ts` против использования.

- [ ] **Step 1:** реализовать компоненты и ключи.
- [ ] **Step 2:** `npm run test:run` — PASS (паритет, `keys-exist`, glossary).
- [ ] **Step 3: Визуальная проверка** (скилл `local-stack`, dev): под обычным сотрудником с правом `worktime` — месяц с отпуском и больничным: виртуальные U/K видны, ввод «8,3» сохраняет 8:30, «3» в K сохраняет K + 3:00, «Как вчера» после отпуска копирует последний рабочий день; скриншот строки.
- [ ] **Step 4: Commit** `feat(worktime): экран сотрудника — часы и код`.

---

### Task 8: Доска месяца — колонка «Брутто»

**Files:**
- Modify: `src/components/worktime/month-board.tsx`, `month-actions.tsx`, `src/lib/worktime/board.ts`
- Create: `src/lib/worktime/gross-column.ts`, `src/lib/worktime/gross-column.test.ts`
- Delete: `src/components/worktime/gross-paste-dialog.tsx`
- Modify: `qa/map.json` (`npm run qa:map` пересоберёт)

**Interfaces:**
- Consumes: `applyGrossPaste(month, rows, reason?)`, `saveEmployeeMonth` (Task 6); `parseAmountCents` (Task 2).
- Produces:
```ts
// gross-column.ts
/** Вставка столбца: строки текста → суммы по порядку видимых строк начиная с startIndex. */
export function spreadGross(text: string, rowIds: readonly string[], startIndex: number):
  { rows: { employeeId: string; cents: number }[]; bad: number[] /* номера строк текста */; overflow: number }
```
Пустая строка текста = «пропустить этого сотрудника» (сдвиг на одну строку, порядок Excel сохраняется). Строк больше, чем сотрудников ниже → `overflow`, лишние не пишутся. Кривая сумма → в `bad`, запись блокируется до исправления.

Колонка «Брутто» между «Часы» и «Минимум» (`SUMMARY_GRID` → 4 колонки). Ячейка: `input` с суммой (`formatCents`), Enter/Tab — `saveEmployeeMonth({grossCents})` и фокус на следующую строку; пусто = `grossCents: null`. `onPaste` с переводом строки → `spreadGross`, подтверждение «Записать N сумм: <первый> … <последний>?» (+ «N строк не распознано» / «M лишних»), затем `applyGrossPaste`. Маска → ячейка «скрыто», `readOnly`. Пустое брутто — «—» без тона; в `verdictSay` нет предупреждения «нет брутто». Кнопку «Брутто из Excel» и диалог удалить.

i18n: `wtColGross`, `wtGrossPasteConfirm` («{n} Beträge eintragen: {first} … {last}?»), `wtGrossPasteBad`, `wtGrossPasteOverflow`, `wtGrossHidden`; удалить ключи диалога (`grep -n "wtGrossPaste\|wtGross" messages.ts`).

- [ ] **Step 1: Тесты `gross-column.test.ts`:** `spreadGross("2.502,00\n1.800,00", [a,b,c], 1)` → `[{b,250200},{c,180000}]`; `"100\n\n300"` с `[a,b,c]`, 0 → a и c, b пропущен; `"1\n2\n3"` с `[a,b]`, 0 → `overflow 1`; `"abc"` → `bad [0]`, `rows []`.
- [ ] **Step 2:** `npx vitest run src/lib/worktime/gross-column.test.ts` — FAIL.
- [ ] **Step 3:** реализовать функцию и UI.
- [ ] **Step 4:** `npm run test:run && npm run qa:map` — PASS.
- [ ] **Step 5: Визуальная проверка:** доска октября, ввод суммы + Enter переводит фокус, вставка двух строк из буфера → подтверждение → суммы и вердикты обновились; под провайдером — «скрыто»; скриншот.
- [ ] **Step 6: Commit** `feat(worktime): брутто колонкой на доске, без окна вставки`.

---

### Task 9: Выгрузка xlsx и журнал

**Files:**
- Modify: `src/lib/worktime/sheet.ts`, `src/lib/worktime/journal-view.ts`, `src/app/api/reports/worktime/route.ts` (если читает удалённое)
- Test: `src/lib/worktime/sheet.test.ts`, `src/lib/worktime/journal-view.test.ts`

**Interfaces:** Consumes `EmployeeRowView` (Task 3). Лист «Tage»: колонки Datum, Stunden, Code, Abwesenheit, Quelle («aus KEPwise» у `source "kepwise"`); итоги — отработано, отсутствие, к оплате. `describeDay(snapshot)` — `"8:30 · K"` / `"8:30"` / `"U"`; ветки времени, Dauer, «aufgezeichnet» удалить.

- [ ] **Step 1: Тесты:** лист дня с виртуальной U и рабочим днём 8:30 → две строки, у U «aus KEPwise»; заголовок без Beginn/Ende; `describeDay({date, minutes:510, code:null})` → содержит «8:30».
- [ ] **Step 2:** `npx vitest run src/lib/worktime/sheet.test.ts src/lib/worktime/journal-view.test.ts` — FAIL.
- [ ] **Step 3:** реализовать.
- [ ] **Step 4:** PASS.
- [ ] **Step 5: Commit** `refactor(worktime): выгрузка и журнал — часы и код`.

---

### Task 10: Сиды, ассистент, документы

**Files:**
- Modify: `src/lib/demo/seed.ts`, `scripts/seed-pilot.ts`, `src/lib/assistant/app-guide.ts`, `docs/superpowers/specs/2026-10-07-worktime-mindestlohn-design.md` (шапка), `src/lib/worktime/retention*.ts` (если читают удалённое)

- Сиды: дни — `minutes` (+ код только SA/SU/WE/FREI), K/U/F не писать; IMP01 без дней; демо с одним брутто — сохранить как есть через новую колонку `gross_cents`.
- `app-guide.ts`, раздел РАБОЧЕЕ ВРЕМЯ: строка дня — часы и код; K/U/UU/F сами из отпусков, больничных и праздников, по договору (полная ставка 8:00); больничный без даты окончания — только первый день; брутто — колонка на доске, необязательно; запись времени по § 17 MiLoG ведётся на листе DATEV, KEPwise считает часы и оплату; убрать «этап 1 — только ручной ввод» и всё про фото листов.
- Шапка старого спека: «08.10: этап 2 (фото) отменён; строка дня — см. `2026-10-08-worktime-hours-only-design.md`».

- [ ] **Step 1:** правки.
- [ ] **Step 2:** `npm run db:reset && npm run seed` (точная команда — скилл `local-stack`), `npm run test:run`, `npx tsc --noEmit`, `npm run lint` — всё зелёное; `grep -rn "starts_at\|written_total\|scan_id\|net_minutes" src scripts | grep -i worktime` → пусто.
- [ ] **Step 3: Commit** `docs(worktime): сиды, справочник ассистента, отмена фото-этапа`.

---

### После плана (вне задач)

`integration-seams` → `/qa` → `whats-new` (v0.64.0) → владелец применяет 233 в облаке (полный текст + запрос-проверка `select column_name from information_schema.columns where table_name='worktime_days'`) → `npm run qa:cloud` → `/ship`.
