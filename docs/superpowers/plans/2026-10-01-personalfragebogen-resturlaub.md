# Personalfragebogen + Resturlaub — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** перенос неиспользованного отпуска между годами (остаток на дату, неизвестный перенос, ручная правка) и выгрузка DATEV-Personalfragebogen Sigma из карточки сотрудника в PDF с новыми полями сотрудника.

**Architecture:** часть 1 — новая таблица `employee_vacation_years` (214) и чистый «гроссбух» `src/lib/scheduling/vacation-ledger.ts`, который считает цепочку лет; все экраны остатка зовут его. Часть 2 — поля на `employees` + hr-only таблица `employee_hr_health` (215), чистые функции разбора адреса и пробелов анкеты, PDF на `@react-pdf/renderer` по образцу Unfallbericht, отдача через route handler по образцу досье сотрудника.

**Tech Stack:** Next 16 App Router, Supabase (Postgres + RLS), vitest, `@react-pdf/renderer`, i18n 6 локалей (`npm run i18n:add`).

**Spec:** `docs/superpowers/specs/2026-10-01-personalfragebogen-resturlaub-design.md` — читать целиком перед любой задачей; таблица маппинга граф PDF — там.

## Global Constraints

- Каждая прикладная таблица — `organization_id` + RLS через `member_org_ids()` / `module_org_ids()` / `edit_org_ids()`; гард в action — `getSessionContext()` + `canEditModule`.
- Миграции — только новые файлы (214, 215) через скилл `new-migration`; после каждой `npm run db:reset`; применённые не правим.
- `updated_at` — триггер `set_updated_at()`.
- Растущие таблицы (`leaves`) — только через `readAll` (`src/lib/supabase/paged.ts`) с `.order()`.
- Даты: сервер — `todayIn(org.timezone)`, клиент — `localToday()`; никакого `toISOString().slice(0,10)`.
- Ошибки action — `new ActionError("код")`, на клиенте `errorCode(e)`.
- `.delete()` с зависимой логикой — с `.select("id")` и проверкой.
- Новые i18n-ключи — сразу 6 локалей через `npm run i18n:add`; немецкие термины по `docs/i18n-glossary.md` (`Resturlaub`, `Personalfragebogen` не переводятся).
- `app-guide.ts` правится в том же коммите, что меняет поведение.
- Данные ст. 9 (Schwerbehinderung) — не в `audit_log` значением, не в `ai.*`, не в досье, не провайдеру.
- В тестах, сиде и примерах — только выдуманные данные (не данные из образца бланка).
- Коммиты: автор XaMeli0H, хвост `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`; не пушить.

## Review Focus

1. **Сохранение карточки без касания полей отпуска** (сменили телефон) не должно писать ни якорь, ни ручной перенос — тест в Task 3.
2. **Полночь 31.12→01.01 по Берлину** при UTC-сервере: год берётся из tz, `startYear` из `created_at` тоже по tz — тест в Task 2 (`startYearOf`) и Task 3.
3. **Диспетчер с `fleet: edit` зовёт hr-only action напрямую** (Schwerbehinderung, PDF-route) — отказ `ActionError`/403 — guard-тесты в Task 8 и Task 10.
4. **Виды занятости вне Vollzeit/Teilzeit** (`borrowed`, `managing_director`, `unknown`) и сотрудник без единого поля — PDF собирается без падения, графы пустые — тест в Task 10.
5. **Импорт старым шаблоном с колонкой «Adresse»** поверх уже разделённого адреса переписывает все три поля — тест в Task 9.

---

## Часть 1 — Resturlaub

### Task 1: Миграция 214 `employee_vacation_years`

**Files:**
- Create: `supabase/migrations/<ts>_214_vacation_years.sql` (имя по шаблону `new-migration`)
- Modify: `src/types/database.ts` (тип `EmployeeVacationYear`)

**Interfaces:**
- Produces: таблица `public.employee_vacation_years(organization_id, employee_id, year, entitlement_days numeric(6,2) null, adjustment numeric(6,2) not null default 0, balance_days numeric(6,2) null, balance_as_of date null, carryover_override numeric(6,2) null check (>= 0), updated_by uuid references auth.users on delete set null, created_at, updated_at)`; `unique(employee_id, year)`; check `(balance_days is null) = (balance_as_of is null)`; check `balance_as_of is null or extract(year from balance_as_of) = year`.
- TS-тип `EmployeeVacationYear` с теми же полями (numeric → `number`).

- [ ] **Step 1:** Вызвать скилл `new-migration`, написать миграцию: таблица; индекс `(organization_id, employee_id)`; триггер `set_updated_at`; RLS-политики **копией** `employees select` / `employees select for compliance` / `employees write` из `116_rls_set_returning_helpers.sql:209-222` (те же модули, `edit_org_ids('fleet') or edit_org_ids('hr')` на запись); `grant select, insert, update, delete to authenticated`.
- [ ] **Step 2:** В той же миграции перенос: `insert … select organization_id, id, vacation_adjustment_year, vacation_days_adjustment from employees where vacation_days_adjustment <> 0 and vacation_adjustment_year is not null on conflict do nothing`. Колонки на `employees` не трогать (комментарий: удаление после выпуска).
- [ ] **Step 3:** Переобъявить `ai.vacation_balance` (текущая версия — `149_…sql:666-686`): `adjustment` = `coalesce(vy.adjustment,0)` из строки года, новая колонка `carryover_override`, год = `extract(year from (now() at time zone o.timezone))` через join `organizations o`. Комментарий к колонке: «null — расчёт, не ноль». Права витрины — как в 149.
- [ ] **Step 4:** `npm run db:reset` — без ошибок; `npm run qa:rls && npm run qa:grants` — зелёные.
- [ ] **Step 5:** Агент `migration-guard` по файлу; исправить находки.
- [ ] **Step 6:** Тип в `database.ts`; `npx tsc --noEmit` чисто. Commit `feat(vacation): таблица отпуска по годам (214)`.

### Task 2: Чистый гроссбух `vacation-ledger.ts`

**Files:**
- Create: `src/lib/scheduling/vacation-ledger.ts`, `src/lib/scheduling/vacation-ledger.test.ts`
- Modify: `src/lib/scheduling/vacation.ts` (экспорт `usedSince`)

**Interfaces:**
- Consumes: `proratedEntitlement`, `vacationDaysUsed`, `workdaysInclusive`, `VacationOpts`, `VacationLeaveLite` из `vacation.ts`; `vacationBase` из `personnel/internship.ts`.
- Produces:
```ts
export type VacationYearRow = Pick<EmployeeVacationYear,
  "year" | "entitlement_days" | "adjustment" | "balance_days" | "balance_as_of" | "carryover_override">;
export interface VacationLedgerInput {
  entitlement: number | null;              // текущее vacation_days_per_year
  leaves: VacationLeaveLite[];             // все отпуска с startYear
  rows: VacationYearRow[];
  startYear: number;
  baseYear: number | null;                 // год vacationBase (null — стажёр/нет даты)
  opts: Omit<VacationOpts, "adjustment" | "adjustmentYear">;
}
export interface VacationYearBalance {
  year: number;
  mode: "anchor" | "legacy" | "computed";
  carry: number; carryIsManual: boolean; carryUnknown: boolean;
  entitlement: number | null;              // пропорциональное право года
  used: number; usedFromCarry: number; carryLeft: number;
  remaining: number;
  anchor: { date: string; days: number } | null;
}
export function vacationYearBalance(input: VacationLedgerInput, year: number): VacationYearBalance | null;
export function anchorForShown(shown: number, leaves: VacationLeaveLite[], asOf: string,
  opts: VacationLedgerInput["opts"]): { balance_days: number; balance_as_of: string };
export function startYearOf(createdAtIso: string, timezone: string): number;
// vacation.ts:
export function usedSince(leaves: VacationLeaveLite[], year: number, fromIso: string,
  opts?: Pick<VacationOpts, "countStatuses" | "week" | "holidays">): number;
```
- Формулы — спек «Как считается год». `null` — нет права и нет якоря в году. Год «известен» — три правила спека; год `< startYear` неизвестен. Права года: `row.entitlement_days ?? input.entitlement`. Перенос неотрицателен.

- [ ] **Step 1: тесты** (`describe("vacationYearBalance")`, без праздников, `mon_fri`, `prorated: true`):
```ts
// A legacy → перенос: employedSince 2018-01-01, startYear 2026, rows [{2026, adjustment 4}]
//   отпуск 2026: 10 рабочих дней; 2027: 5
expect(b2026).toMatchObject({ mode: "legacy", remaining: 20 });
expect(b2027).toMatchObject({ mode: "computed", carry: 20, carryUnknown: false, entitlement: 26,
  used: 5, usedFromCarry: 5, carryLeft: 15, remaining: 41 });
// B импорт без остатка: employedSince 2018-01-01, startYear 2026, rows []
expect(vacationYearBalance(B, 2027)).toMatchObject({ carry: 0, carryUnknown: true });
// C принят 2026-03-01 (baseYear 2026 = startYear), 2 дня отпуска → entitlement 2026 = 22, 2027 carry 20
// D якорь: anchorForShown(12, [отпуск 2026-08-03..07], "2026-07-14") → { balance_days: 17, balance_as_of: "2026-07-14" }
//   + добавлен отпуск 2026-02-02..06 → remaining 12 (не изменился); убран августовский → 17
//   + в году якоря строки carry нет: mode "anchor", carry 0, carryUnknown false
// E override: rows 2027 { carryover_override: 0 } → carry 0, carryIsManual true
// F перерасход: remaining 2026 = −3 → carry 2027 = 0
// G снимок права: rows 2026 { entitlement_days: 26 }, entitlement 28 → entitlement 2026 = 26, 2027 = 28
// H три года цепочки 2026→2027→2028 без отпусков, принят 2026-01-01 → remaining 2028 = 78
// I отпуск 2026-12-29..2027-01-04 → used 2026 = 3, used 2027 = 2 (01.01 не праздник без holidays; 2027-01-01 — пятница)
// J нет права и нет якоря → null
```
`describe("startYearOf")`: `startYearOf("2026-12-31T23:30:00Z", "Europe/Berlin") === 2027`; `startYearOf("2026-12-31T22:30:00Z","Europe/Berlin") === 2026`.
- [ ] **Step 2:** `npx vitest run src/lib/scheduling/vacation-ledger.test.ts` — FAIL (нет модуля).
- [ ] **Step 3:** Реализовать. Цепочка итеративно от `min(startYear, …)` до `year`; кэш по годам внутри вызова.
- [ ] **Step 4:** Тест PASS; `npx vitest run src/lib/scheduling` — старые тесты зелёные.
- [ ] **Step 5:** Commit `feat(vacation): гроссбух отпуска по годам с переносом`.

### Task 3: Загрузка и запись — сервер, форма, actions

**Files:**
- Create: `src/lib/scheduling/vacation-ledger-server.ts`
- Modify: `src/lib/personnel/card-form.ts` (+ `card-form.test.ts`), `src/lib/actions/employees.ts` (create 104-159, `setEmployeeDetails` 173-280, `saveEmployeeCard` 326-409), `src/lib/personnel/erasure.ts` (новая таблица в список дочерних — делает Task 8; здесь не трогать)

**Interfaces:**
- Consumes: Task 2.
- Produces:
```ts
// vacation-ledger-server.ts
export async function loadVacationLedgers(supabase: SupabaseClient, org: { id: string; timezone: string;
  vacation_week: VacationWeek; federal_state: string | null },
  employees: { id: string; created_at: string; vacation_days_per_year: number | null; vacation_prorated: boolean;
    employed_since: string | null; internship_started_on: string | null; employed_until: string | null }[],
): Promise<Map<string, VacationLedgerInput>>;   // одна выборка leaves (readAll) + одна rows; праздники startYear…year+1
// card-form.ts — заменяет vacationAdjustmentPatch
export function vacationYearPatch(args: {
  balanceRaw: string; balanceShownRaw: string;
  carryRaw: string; carryShownRaw: string; carryReset: boolean;
  ledger: VacationLedgerInput; year: number; today: string;
}): { anchor?: { balance_days: number; balance_as_of: string }; carryover_override?: number | null };
```
Правила `vacationYearPatch` (спек «Карточка, форма»): пусто или равно показанному (±0.005) → не пишем; изменены оба → только `anchor`; `carryReset` → `carryover_override: null`; ввод округляется до 0.5.

- [ ] **Step 1: тесты** в `card-form.test.ts`: (1) оба поля равны показанным → `{}`; (2) баланс 12 при показанном 20 → `anchor` с `balance_as_of === today`; (3) перенос 4 при показанном 20 → `{ carryover_override: 4 }`; (4) оба изменены → только `anchor`; (5) `carryReset` → `{ carryover_override: null }`; (6) «7,3» → 7.5. Старые тесты `vacationAdjustmentPatch` удалить вместе с функцией.
- [ ] **Step 2:** FAIL → реализовать → PASS.
- [ ] **Step 3:** В `saveEmployeeCard`: заменить `vacationAdjustmentPatch` на `vacationYearPatch`; запись `upsert` в `employee_vacation_years` по `(employee_id, year)` с `updated_by`; при смене `vacation_days_per_year` — для лет `startYear…year−1` без `entitlement_days` записать старое значение (`upsert`, `ignoreDuplicates: false`, только колонка `entitlement_days` у строк, где она null). Каждое изменение — `recordAuditEvent` с `entityType: "employee"`, action `vacation_anchor_set` / `vacation_carry_set` / `vacation_entitlement_snapshot`, payload `{ employee_id, year, before, after }`.
- [ ] **Step 4:** Создание сотрудника (104-159): остаток при создании → `anchorForShown` в строку года (если `baseYear <= year`); иначе не пишем. Колонки `vacation_days_adjustment/_year` больше не писать нигде (`grep -rn "vacation_days_adjustment" src` — только types, erasure, тесты).
- [ ] **Step 5:** `npx vitest run src/lib/personnel src/lib/actions` зелёные; `npx tsc --noEmit`. Commit `feat(vacation): остаток на дату и ручной перенос в карточке`.

### Task 4: Экраны отпуска

**Files:**
- Modify: `src/app/(app)/employees/[id]/page.tsx` (загрузка 228-233, расчёт 495-513, факты 630-645, форма 946-992), `src/app/(app)/scheduling/page.tsx` (71-138), `src/components/scheduling/leave-manager.tsx` (146-151), `src/components/scheduling/leave-split-hint.tsx` (57-60), форма отпуска (подсказка «до DD.MM учтено»), `src/lib/i18n/messages.ts`

**Interfaces:** Consumes Task 2, 3 (`loadVacationLedgers`, `vacationYearBalance`).

- [ ] **Step 1:** Ключи (`npm run i18n:add`, 6 локалей): `vacationCarryFrom` («Resturlaub aus {year}»), `vacationCarryUnknown` («unbekannt — bitte eintragen»), `vacationCarryManual`, `vacationCarryReset` («Berechnung übernehmen»), `vacationEntitlementYear` («Anspruch {year}»), `vacationUsedPlanned`, `vacationLeftTotal` («Übrig gesamt»), `vacationFromCarry` («davon aus {year}: {days}»), `vacationAnchorNote` («Stand am {date} manuell eingetragen»), `vacationBeforeAnchorHint`, `vacationBothFieldsHint`, `leaveRemainingWithCarry` («noch {days} Tage ({carry} aus {year})»), `leaveRemainingCarryUnknown`. **Переименовать значение** `vacationBalance` во всех 6 локалях: de «Urlaub übrig heute (gesamt)», ru «Осталось дней отпуска сегодня (всего)» (остальные — по смыслу, без слова-аналога Resturlaub).
- [ ] **Step 2:** Карточка: факты по макету спека (строка переноса скрыта при `carry===0 && !carryIsManual && !carryUnknown`; режим `anchor` — одна строка с `vacationAnchorNote`; право — пропорциональное, не сырое поле). Форма: поле переноса только в `mode !== "anchor"` и при `baseYear <= year`; скрытые `*_shown`; кнопка сброса → `carryReset`.
- [ ] **Step 3:** `/scheduling`: `loadVacationLedgers` для всех одним вызовом; подпись по ключам выше. `leave-split-hint`: разделить заявку по годам, сравнить с `remaining(Y)` и `remaining(Y+1)` (тест на чистую функцию разделения — `splitLeaveByYear(from, to, week, holidays): {year: number, days: number}[]` в `vacation.ts`, кейс 29.12–04.01).
- [ ] **Step 4:** Браузер (скилл `local-stack`, `npm run dev`): под обычным сотрудником с `hr: edit` открыть карточку сотрудника из сида с прошлогодним отпуском — видна строка переноса; поменять телефон и сохранить — перенос не стал «manuell»; `IMP01` — блок без падения. Скриншот блока.
- [ ] **Step 5:** `npm run test:run` зелёный. Commit `feat(vacation): перенос в карточке и «Отсутствиях»`.

### Task 5: Напоминание «остаток не вписан» и справочник ассистента

**Files:**
- Create: `src/lib/reminders/vacation-block.ts`, `src/lib/reminders/vacation-block.test.ts`
- Modify: `src/lib/reminders/query.ts` (рядом с `briefingReminders(` ~1334), `src/lib/assistant/app-guide.ts` (ОТПУСК ~2601, 49-53, 524), `src/lib/assistant/datasets.ts` (182-201), `docs/i18n-glossary.md`

**Interfaces:**
```ts
export function vacationBalanceReminders(input: { today: string; missing: number }): Reminder[];
// одна строка key "vacation-balance-missing", category как у кадровых, severity "yellow",
// href "/employees", только если today ∈ [YYYY-12-01 … (YYYY+1)-03-31] и missing > 0
```
`missing` = активные сотрудники, у кого `vacationYearBalance(…, year+1 если декабрь, иначе year).carryUnknown`. Маршрутизация — `hr`/`scheduling` edit (как у кадровых напоминаний в query.ts).

- [ ] **Step 1:** Тесты: 30.11 → []; 01.12 с missing 3 → одна строка; 31.03 → строка; 01.04 → []; missing 0 → [].
- [ ] **Step 2:** FAIL → реализовать → PASS; подключить в query.ts.
- [ ] **Step 3:** `app-guide.ts`: перенос есть, не сгорает, считается сам; «unbekannt» и где вписать; поле «Urlaub übrig heute» = остаток на дату, отпуска до даты не списываются; в витрине переноса нет — разницу объясняет строка «Resturlaub aus …», остаток самому не считать; ограничения (смена недели, земли, даты договора, пропорции пересчитывает прошлые годы). `datasets.ts`: `carryover_override`. Глоссарий: `Resturlaub`, `Personalfragebogen`.
- [ ] **Step 4:** `npm run test:run` (сторожа app-guide, glossary, keys-exist). Commit `feat(vacation): напоминание о невписанном остатке, справочник ассистента`.

## Часть 2 — Personalfragebogen

### Task 6: Миграция 215 — поля сотрудника, здоровье, перевод между депо

**Files:**
- Create: `supabase/migrations/<ts>_215_personalfragebogen_fields.sql`
- Modify: `src/types/database.ts`

**Interfaces:**
- Produces: колонки `employees` по таблице спека (`address_street`, `address_postal_code`, `address_city`, `birth_name`, `birth_place`, `gender` check m/w/d, `nationality` ISO-2 check `^[A-Z]{2}$`, `probation`, `probation_months` 1–6, `other_employment`, `other_employment_marginal`); SQL-функция `public.split_address_line(text) returns table(street text, postal_code text, city text)` (immutable, `revoke all from public`); таблица `public.employee_hr_health(organization_id, employee_id unique, severe_disability boolean null, updated_by → auth.users on delete set null, created_at, updated_at)`.

- [ ] **Step 1:** `new-migration`. Колонки; `split_address_line` по строгому правилу спека; backfill `update employees set (address_street, address_postal_code, address_city) = (select … from split_address_line(address)) where address <> ''`.
- [ ] **Step 2:** `employee_hr_health`: RLS select — `organization_id in (select member_org_ids()) and organization_id in (select module_org_ids('hr')) and not public.is_platform_admin()`; all — то же с `edit_org_ids('hr')`. Триггер `set_updated_at`.
- [ ] **Step 3:** Переобъявить `move_employee_to_location` — взять **последнюю** версию (`grep -l move_employee_to_location supabase/migrations | sort | tail -1`, сейчас 194) целиком и добавить перенос `organization_id` у `employee_vacation_years` и `employee_hr_health`.
- [ ] **Step 4:** `npm run db:reset`; проверка разбора: `psql … -c "select * from split_address_line(x)"` для всех тест-строк спека — совпадает с ожиданием Task 7. `qa:rls`, `qa:grants` зелёные; `migration-guard`.
- [ ] **Step 5:** Типы; commit `feat(personnel): поля Personalfragebogen и hr-only здоровье (215)`.

### Task 7: Разбор адреса в TS

**Files:**
- Create: `src/lib/personnel/address.ts`, `src/lib/personnel/address.test.ts`, `src/lib/personnel/address-cases.ts`

**Interfaces:**
```ts
export function splitAddressLine(raw: string): { street: string; postalCode: string; city: string; parsed: boolean };
export function isGermanPostalCode(v: string): boolean;   // ^\d{5}$
export const ADDRESS_CASES: { input: string; street: string; postalCode: string; city: string }[];
```
- [ ] **Step 1:** `ADDRESS_CASES` — строки спека (7 шт.) с ожидаемым результатом; тест прогоняет все. FAIL → реализовать (та же логика, что SQL Task 6) → PASS.
- [ ] **Step 2:** Если ожидания разошлись с SQL из Task 6 Step 4 — чинить SQL новой миграцией нельзя до применения: 215 ещё не в облаке, правится сама. Commit `feat(personnel): разбор адреса одной строкой`.

### Task 8: Карточка — новые поля, Schwerbehinderung, утечки

**Files:**
- Create: `src/lib/personnel/employee-card-columns.ts`, `src/lib/actions/employee-health.ts`, `src/lib/actions/employee-health.guard.test.ts`
- Modify: `src/app/(app)/employees/[id]/page.tsx` (select 214, блоки «Личные данные»/«Занятость»), `src/lib/actions/employees.ts` (`setEmployeeDetails`, `saveEmployeeCard` — новые поля, валидация PLZ-подсказкой, `weekly_hours` 0–80), `src/components/personnel/add-employee-form.tsx`, `src/lib/actions/employee-data.ts` (выгрузка 41, стирание ~293), `src/lib/personnel/erasure.ts` + `erasure.test.ts`, `src/lib/i18n/messages.ts`

**Interfaces:**
```ts
export const EMPLOYEE_CARD_COLUMNS = "id, …" as const;   // явный список, тип строки выводится через supabase-типы
export async function setSevereDisability(employeeId: string, value: boolean | null): Promise<void>;
// гард: getSessionContext; canEditModule(session,"hr") || isAdmin; platform → ActionError("forbidden");
// upsert employee_hr_health; recordAuditEvent action "severe_disability_changed", payload { employee_id } — без значения
```
- [ ] **Step 1: guard-тест** `employee-health.guard.test.ts` (образец `complaints.guard.test.ts`): `fleet: edit` без hr → `ActionError("forbidden")`; платформенная сессия → отказ; hr edit → upsert; payload журнала не содержит `severe_disability`.
- [ ] **Step 2:** FAIL → реализовать → PASS.
- [ ] **Step 3:** `select("*")` → `EMPLOYEE_CARD_COLUMNS` (все колонки, которые страница использует, плюс новые; `tsc` должен падать при пропуске). Поля в форме, ключи i18n (по полю: label + варианты пола/да/нет; страны — существующий список `licence_country`). Schwerbehindert рендерится только при `hasModuleAccess(session,"hr")` и не-платформе; у провайдера — «für Anbieter gesperrt».
- [ ] **Step 4:** Выгрузка DSGVO: `severe_disability` только при hr/админе фирмы. Стирание: `employee_hr_health` и `employee_vacation_years` в явный список удаления с `.select("id")`; новые колонки employees — в `erasure.ts`; `erasure.test.ts` — проверка, что список дочерних таблиц содержит обе.
- [ ] **Step 5:** `npm run test:run`; commit `feat(personnel): поля анкеты в карточке, Schwerbehinderung только для «Кадров»`.

### Task 9: Импорт и выгрузка

**Files:**
- Modify: `src/lib/import/schema.ts`, `template-schema.ts` (+ test), `values.ts`, `insert-values.ts`, `update-patch.ts` (+ test), `clearing.ts`, `export-rows.ts`, маппинг ИИ-импорта (`grep -rln "licence_country" src/lib/import src/lib/actions/import.ts`)

- [ ] **Step 1: тесты** в `update-patch.test.ts`: (1) колонка «Adresse» = «Oststr. 18, 07548 Gera» → все три поля; (2) «Adresse» неразборная поверх существующих PLZ/Ort → `address_street` = строка, `address_postal_code` = '', `address_city` = ''; (3) пустые новые ячейки не стирают; (4) `nationality` «ro» → «RO». В `template-schema.test.ts`: шаблон содержит новые колонки и **не** содержит Schwerbehinderung.
- [ ] **Step 2:** FAIL → провести поля через все файлы → PASS. Выгрузка с данными компании отдаёт новые колонки.
- [ ] **Step 3:** Commit `feat(import): новые поля сотрудника в шаблоне и выгрузке`.

### Task 10: Пробелы, PDF, кнопка

**Files:**
- Create: `src/lib/personnel/personalfragebogen-gaps.ts` (+ test), `src/lib/reports/personalfragebogen/{document.tsx,build-server.ts,file-name.ts,file-name.test.ts,build-server.test.ts}`, `src/app/api/reports/personalfragebogen/route.ts`, `src/components/personnel/personalfragebogen-block.tsx`
- Modify: `next.config.ts` (`outputFileTracingIncludes["/api/reports/personalfragebogen"]`), `src/app/(app)/employees/[id]/page.tsx`, `messages.ts`

**Interfaces:**
```ts
export type PfbGap = { key: string; anchor: string };     // key — i18n-ключ поля, anchor — id поля формы
export function personalfragebogenGaps(e: PfbEmployee, health: { severe_disability: boolean | null } | "hidden",
  company: { legal_name: string }): PfbGap[] | "agency";  // "agency" для employment_type borrowed
export function personalfragebogenFileName(last: string, first: string): string; // Personalfragebogen_Mihaica_Razvan.pdf, умляуты как unfallbericht/file-name.ts
export async function buildPersonalfragebogenFile(session: SessionContext, employeeId: string): Promise<{ url: string; fileName: string }>;
// route GET ?employee=<id> → JSON {url,fileName}; runtime "nodejs"; гард: hr view/edit по ЛОКАЦИИ СОТРУДНИКА
// (по образцу dossierRightsOfMembership) или админ, платформа — да, без здоровья; иначе 403
```
- [ ] **Step 1: тесты пробелов:** голый сотрудник → содержит name, address_street, birth_date, social_security_number, tax_id, health_insurance, iban, employed_since, weekly_hours, nationality, company_legal_name…; при пустой SV — ещё birth_place, gender (birth_name не входит); при заполненной SV — birth_place/gender нет; `health === "hidden"` → нет пункта severe_disability; `borrowed` → `"agency"`; всё заполнено → `[]`.
- [ ] **Step 2: тесты маппинга** в `build-server.test.ts` через чистую `pfbFields(input): Record<string,string|boolean|null>`: Elterneigenschaft — `children_count 2` → `"ja"`, `0` → null, `null` → null; Praktikum — `internship_started_on === employed_since` → оба null, `2026-06-08 < 2026-06-11` → начало `08.06.2026`, конец `10.06.2026`; `employment_type "managing_director"` → Vollzeit/Teilzeit null; `mini_job` → Teilzeit + «Minijob»; Firma пусто при пустом legal_name (никогда `organizations.name`); `gender "d"` → «divers»; Resturlaub-строка только при известном переносе > 0.
- [ ] **Step 3:** FAIL → реализовать `pfbFields`, gaps, file-name → PASS.
- [ ] **Step 4:** `document.tsx` — три страницы по бланку (заголовки и подписи граф дословно из спека/бланка, серый фон граф работодателя, подвал «Erstellt mit KEPwise am {date} · Seite n/3»); `build-server.ts` по образцу `unfallbericht/build-server.ts` (`registerReportFonts`, `renderToBuffer`, загрузка в `report-exports`, `recordReportExport`). Legal name: корень `parent_id` → `ma_company_profiles.legal_name`. Данные сервисным ключом после гарда, явный список колонок.
- [ ] **Step 5: guard-тест route:** fleet-only → 403; hr view → 200; чужая организация → 403.
- [ ] **Step 6:** Блок в карточке: список пробелов ссылками-якорями (только `hr: edit`), зелёная строка при `[]`, «Lohnabrechnung über den Verleiher» при `"agency"`, кнопка «PDF herunterladen» всегда.
- [ ] **Step 7:** `npm run build` → проверить `.next/server/app/api/reports/personalfragebogen/route.js.nft.json` содержит `.ttf`. Браузер: скачать PDF у заполненного и у `IMP01`, открыть, сверить с бланком глазами (скриншот страниц).
- [ ] **Step 8:** Commit `feat(personnel): Personalfragebogen в PDF`.

### Task 11: Сид, справочник, общий прогон

**Files:**
- Modify: `scripts/seed-pilot.ts`, `src/lib/demo/seed.ts`, `src/lib/assistant/app-guide.ts`

- [ ] **Step 1:** Сид: у 2–3 сотрудников заполнены новые поля (выдуманные), у одного — отпуск прошлого года и строка года с якорем; `IMP01` остаётся голым. Демо — то же для демо-фирмы.
- [ ] **Step 2:** `app-guide.ts`: блок Personalfragebogen (где, кто, что не печатается, почему Kinderfreibeträge пусто), новые поля карточки.
- [ ] **Step 3:** `npm run db:reset && npm run seed` (по `local-stack`); `npm run lint && npm run test:run && npm run build`; `npm run qa:map qa:routes qa:rls qa:grants`.
- [ ] **Step 4:** Агенты `integration-seams`, затем `i18n-parity`, `security-guard`; исправить находки.
- [ ] **Step 5:** Commit `chore: сид и справочник для анкеты и переноса отпуска`. Миграции 214/215 — пользователю полным текстом для SQL Editor (скилл `new-migration`), «Что нового» — при выпуске.
