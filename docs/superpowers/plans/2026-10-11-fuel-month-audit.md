# Топливо: аудит по месяцам — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Раздел «Топливо» открывается списком месяцев со статусом; месяц проходят четырьмя шагами, закрывают отметкой с журналом, а старый месячный «Учёт по машинам» уходит.

**Architecture:** Правила аудита остаются по половинам счёта; месяц — чистая сборка двух половин (`src/lib/fuel-audit/month.ts`) над одним серверным загрузчиком (`month-server.ts`). Хранится только журнал событий месяца (append-only) и снимок решения у находки; статус и «осталось N» вычисляются. Читатели `fuel_entries` переводятся на `fuel_transactions` через одну чистую функцию.

**Tech Stack:** Next.js App Router (читать `node_modules/next/dist/docs/` перед кодом), Supabase (Postgres + RLS), TypeScript, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-11-fuel-month-audit-design.md` — читать целиком перед любой задачей; номера § ниже — оттуда.

## Global Constraints

- Работа только в worktree `~/Projects/kepwise-fuel`, ветка `feat/fuel-month-audit`. Коммитить списком файлов, не `git add -A`. Не пушить.
- Номер миграции — следующий свободный в `supabase/migrations/` **на момент создания файла** (245 — «Курьеры», 246+ — «Веркштат»; § 12). Старые миграции не редактировать. Миграцию делать по скиллу `new-migration`, проверять агентом `migration-guard`.
- Локальная база общая с другими сессиями: `npm run db:reset` — только после предупреждения владельца; по возможности накатывать миграцию через `psql` поверх.
- Файлы «Веркштата» и «Курьеров» не трогать (§ 12). `recomputeFindingsQuietly` и `halvesForDates` — имена и обязательные параметры не менять.
- Данные топлива лежат в головной организации: `fuelOrgId(session)` / `fuelHeadOf(orgId)`; запись — `canEditModule(session, "fuel")`.
- Ошибки из server actions — `new ActionError("код")`, на клиенте `errorCode(e)`.
- Даты: на сервере `todayIn(tz)`, никогда `new Date().toISOString().slice(0, 10)`.
- Растущие выборки — `readAll` с `.order()` и `.range()`. `.delete()`/`.update()` — с `.select("id")` и проверкой числа строк.
- i18n: каждый новый ключ — `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`, тон «ты», термины по `docs/i18n-glossary.md`. Коды правил на экране не показывать.
- Чтение ничего не пишет (страницы не вызывают пересчёт).
- После каждой задачи: `npm run test:run` и `npx tsc --noEmit` зелёные.

## Review Focus

1. **Сотрудник депо, не состоящий в головной,** видит то же «осталось N», что головной офис, и может закрыть месяц → тест загрузчика и гард-тест `closeMonth` (задачи 4, 6).
2. **Заправка 30.09 23:50 по Берлину** относится к сентябрю, а «идёт месяц» определяется по поясу фирмы → тесты `monthOf` и `monthStatus` (задача 2).
3. **Старые значения `checked`/`explained` в базе** после выкладки читаются как «В порядке» всюду: список, выгрузка, откат файла → тесты `normalizeStatus`, выгрузки и SQL-проверка отката (задачи 1, 2, 10).
4. **Закрытый месяц при тихо упавшем пересчёте** не показывает «Проверено» с живыми хвостами, а два параллельных пересчёта не пишут два `reopened` → тесты `monthStatus` и SQL-проверка `fuel_month_reopen` (задачи 1, 2).
5. **Фирма без единой выписки и фирма с «счета не сверяем»** получают осмысленный экран, а не пустой список и не вечное «Ждёт счёт» → тесты `monthStatus`/`monthSummary` и сид (задачи 2, 17).

---

## Фаза A — аудит по месяцам

### Task 1: Миграция и типы

**Files:**
- Create: `supabase/migrations/<ts>_<N>_fuel_audit_months.sql`
- Modify: `src/types/database.ts` (блок топлива)
- Modify: `src/lib/actions/platform.ts` (обнуление топлива, список таблиц ~L604–609, ~L696)
- Test: `src/lib/qa/` сторожа запускаются как есть; SQL-проверки — в шаге 3

**Interfaces:**
- Produces (SQL): таблица `fuel_audit_month_events(id, organization_id, month date, kind, half smallint, vehicle_id uuid, reason_code text, reason text, details jsonb, actor_id uuid, created_at)`; колонки `fuel_audit_settings.audit_start_month date`, `fuel_audit_settings.reconcile_invoices boolean not null default true`, `fuel_audit_findings.decided_details jsonb`; функция `fuel_month_reopen(p_org uuid, p_month date, p_code text, p_details jsonb) returns boolean`.
- Produces (TS): `FuelAuditFindingStatus = "open" | "ok" | "wrong_vehicle" | "violation" | "checked" | "explained"`; `FuelAuditMonthEventKind = "closed" | "reopened" | "vehicle_excluded" | "vehicle_included" | "half_accepted" | "half_unaccepted"`; `interface FuelAuditMonthEvent`; поля `audit_start_month: string | null`, `reconcile_invoices: boolean` в `FuelAuditSettings`; `decided_details: Record<string, string | number> | null` в `FuelAuditFinding`.

- [ ] **Step 1: Прочитать образцы.** Миграции 158 (страж находок), 170, 230 (`fuel_data_head_only`, `fuel_read_company_ids`, `fuel_edit_company_ids`, `delete_fuel_statement`, `delete_fuel_invoice`, `delete_organization_cascade`), 197 (`verified_uid`).

- [ ] **Step 2: Написать миграцию.** Содержимое, по пунктам:
  1. `fuel_audit_month_events`: `check (kind in (...6 значений))`; `check (extract(day from month) = 1)`; `half` обязателен и ∈ {1,2} у `half_*`, иначе null; `vehicle_id` обязателен у `vehicle_*` (без FK — § 3.3); `reason` непустой у `vehicle_excluded`, `half_accepted` и у `reopened` с `reason_code = 'manual'`; индекс `(organization_id, month, created_at)`. В триггер `fuel_data_head_only` добавить таблицу.
  2. RLS: `select` — `organization_id in (select fuel_read_company_ids())`; `insert` — `organization_id in (select fuel_edit_company_ids()) and actor_id = public.verified_uid() and reason_code in ('manual','verdict_returned')`. `revoke update, delete on ... from authenticated, anon`; политик update/delete нет.
  3. `fuel_month_reopen`: `security definer`, `revoke all ... from public, anon, authenticated`, `grant execute to service_role`; `pg_advisory_xact_lock(hashtext(p_org::text || p_month::text))`; вставляет `reopened` с `actor_id null`, только если последнее событие вида `closed`/`reopened` для месяца — `closed`; возвращает, вставила ли.
  4. `fuel_audit_settings`: две колонки; `check (audit_start_month is null or extract(day from audit_start_month) = 1)`; для каждой головной организации, у которой есть строки в `fuel_transactions`: `insert ... (organization_id, audit_start_month) values (..., '2026-09-01') on conflict (organization_id) do update set audit_start_month = excluded.audit_start_month where fuel_audit_settings.audit_start_month is null`.
  5. `fuel_audit_findings`: колонка `decided_details`; `check` статуса расширить до шести значений; в страже 158/170 (`before update`): при смене `status` на не-`open` — `new.decided_details := old.details`, при смене на `open` — `null`; пользовательской сессии менять `decided_details` напрямую запрещено (тот же код ошибки, что у `details`).
  6. `delete_fuel_statement`, `delete_fuel_invoice`: условие `f.status in ('checked','explained')` → `f.status <> 'open'` (тела взять последние: 230).
  7. `delete_organization_cascade`: добавить новую таблицу.

- [ ] **Step 3: Накатить и проверить запросами.** Накатить локально (`psql` поверх; `db:reset` — только с разрешения владельца). Проверки в `psql`:
  - под ролью `authenticated` `update`/`delete` на `fuel_audit_month_events` → `permission denied`;
  - `select fuel_month_reopen(org, '2026-09-01', 'new_invoice', '{}')` при пустом журнале → `false`; после вставки `closed` → `true`; повторный вызов → `false`;
  - находка со `status = 'ok'`: `delete_fuel_statement` её выписки → ошибка `statement_has_reviewed_findings`.
  Затем `npm run qa:grants && npm run qa:rls`. Ожидание: зелёные, новая таблица в отчёте с политиками select/insert.

- [ ] **Step 4: Агент `migration-guard`** на файл миграции; исправить находки.

- [ ] **Step 5: Типы и обнуление.** Обновить `src/types/database.ts` по блоку Interfaces. В `platform.ts` добавить `fuel_audit_month_events` в список стираемых при обнулении топлива (сервисный клиент; `.delete().select("id")`).

- [ ] **Step 6: Запустить** `npx tsc --noEmit && npm run test:run`. Ожидание: зелёные (старые значения статуса остались в типе, код компилируется).

- [ ] **Step 7: Commit** — `feat(fuel): миграция журнала месяцев аудита, снимка решения и начала аудита`. Текст миграции и запрос-проверку для облака сохранить в описании коммита: владелец применяет её сам **до** пуша.

### Task 2: Чистая логика месяца

**Files:**
- Create: `src/lib/fuel-audit/month.ts`
- Modify: `src/lib/fuel-audit/totals.ts` (добавить `halfMatches`)
- Test: `src/lib/fuel-audit/month.test.ts`, `src/lib/fuel-audit/totals.test.ts`

**Interfaces:**
- Consumes: `Totals`, `reconcile` из `totals.ts`; `invoicePeriodFor`, `addDays`, `daysInMonth` из `period.ts`; типы из задачи 1.
- Produces:

```ts
// totals.ts
export function halfMatches(totals: Pick<Totals, "count" | "netAmount" | "unpriced">,
  invoice: Pick<FuelInvoice, "net_total"> | null): boolean;
// true ⇔ invoice есть, unpriced === 0, |netAmount − net_total| ≤ max(0.01, 0.005 × count)

// month.ts
export type MonthKey = string; // "2026-09"
export type FindingVerdict = "open" | "ok" | "wrong_vehicle" | "violation";
export function normalizeStatus(s: FuelAuditFindingStatus): FindingVerdict; // checked, explained → ok
export function monthOf(occurredLocal: string): MonthKey;                    // по первым 7 символам локального времени
export function monthHalves(m: MonthKey): [{ from: string; to: string }, { from: string; to: string }];
export function isSetupNoTank(f: { details: Record<string, unknown> }): boolean; // details.reason === "no_tank"
export function findingMonth(f: Pick<FuelAuditFinding, "subject_kind" | "period_from" | "details">,
  txOccurredLocal: string | null): MonthKey | null; // no_tank → null
export function activeMarks(events: readonly FuelAuditMonthEvent[]): {
  excludedVehicles: Map<string, FuelAuditMonthEvent>;            // действующие vehicle_excluded
  acceptedHalves: Map<1 | 2, FuelAuditMonthEvent>;               // действующие half_accepted
  lastClose: FuelAuditMonthEvent | null;                         // последнее closed
  lastCloseOrReopen: FuelAuditMonthEvent | null;
  everClosed: boolean;
};
export type HalfState = { half: 1 | 2; hasInvoice: boolean; matches: boolean; netDiff: number | null;
  accepted: boolean; invoiceDate: string | null };
export type MonthInput = {
  month: MonthKey; today: string; auditStart: MonthKey; reconcile: boolean;
  events: readonly FuelAuditMonthEvent[];
  halves: [HalfState, HalfState];
  txCount: number;
  findings: readonly { id: string; rule: string; severity: FuelAuditSeverity; status: FuelAuditFindingStatus;
    resolved_gone: boolean; status_by: string | null; status_at: string | null; first_seen_at: string }[];
  /** машины с привязанными заправками в месяце */
  vehicles: readonly { id: string; lastOdometerAt: string | null; hasTwoPoints: boolean }[];
};
export type MonthSummary = { step1: number; step2: number; step3: number; step4: number; left: number;
  lateSoft: number; noConsumption: number; waitingInvoice: boolean };
export function monthSummary(input: MonthInput): MonthSummary;
export type MonthStatusKind = "before_start" | "running" | "reopened" | "closed" | "empty"
  | "waiting_invoice" | "in_work" | "ready";
export function monthStatus(input: MonthInput, summary: MonthSummary): MonthStatusKind;
export function objectionDeadline(halves: readonly HalfState[]): string | null; // max(invoiceDate) + 30 дней
export function monthRange(first: MonthKey, last: MonthKey): MonthKey[];       // от новых к старым
```

Правила, которые тесты закрепляют (все из § 3.4–3.5):
- принятие половины действует, только если `details.net_diff` события равен текущему `netDiff` (для `no_invoice: true` — пока счёта нет);
- шаг 3: машина считается, если нет действующего исключения и `lastOdometerAt` раньше `addDays(последний день месяца, −7)` либо `null`;
- шаг 2 — открытые A9; шаг 4 — открытые `hard`/`soft` кроме A9; `info` и `resolved_gone` не считаются;
- «мягкая после закрытия»: месяц закрывали, `severity = soft`, `status_by === null`, и `first_seen_at` или `status_at` позже `lastClose.created_at` → в `lateSoft`, не в `step4`;
- `waitingInvoice` — `reconcile` и есть половина без счёта и без действующего принятия;
- порядок `monthStatus` — таблица § 3.4, строки 1–8.

- [ ] **Step 1: Написать падающие тесты.** Минимальный набор (каждый — отдельный `it`):

```ts
expect(monthOf("2026-09-30T23:50")).toBe("2026-09");
expect(monthHalves("2026-09")).toEqual([{ from: "2026-09-01", to: "2026-09-15" }, { from: "2026-09-16", to: "2026-09-30" }]);
expect(monthHalves("2026-02")[1].to).toBe("2026-02-28");
expect(normalizeStatus("explained")).toBe("ok");
expect(halfMatches({ count: 100, netAmount: 5000.4, unpriced: 0 }, { net_total: 5000 })).toBe(true);   // допуск 0,50
expect(halfMatches({ count: 100, netAmount: 5000.6, unpriced: 0 }, { net_total: 5000 })).toBe(false);
expect(halfMatches({ count: 1, netAmount: 50, unpriced: 1 }, { net_total: 50 })).toBe(false);
expect(halfMatches({ count: 1, netAmount: 50, unpriced: 0 }, null)).toBe(false);
// monthStatus: today "2026-09-30" → "running"; today "2026-10-01", месяц "2026-08", auditStart "2026-09" → "before_start"
// закрыт + left 0 → "closed"; закрыт, события reopened нет, left 2 → "reopened"
// reconcile false, счетов нет, left 0 → "ready" (не "waiting_invoice")
// нет заправок, счетов и находок → "empty"; нет заправок, одна открытая hard-находка → "in_work"
// принятие с net_diff 12.4 при текущем 12.4 → половина не в step1; при текущем 30 → в step1
// машина с lastOdometerAt "2026-10-12T09:00" в месяце "2026-09" → не в step3; "2026-09-20T09:00" → в step3
// soft, status_by null, first_seen_at позже closed → lateSoft 1, step4 0; тот же случай с hard → step4 1
// soft, возвращён человеком (status_by задан) после closed → step4 1
expect(objectionDeadline([{ ...h1, invoiceDate: "2026-09-18" }, { ...h2, invoiceDate: "2026-10-02" }])).toBe("2026-11-01");
```

- [ ] **Step 2: Запустить** `npx vitest run src/lib/fuel-audit/month.test.ts src/lib/fuel-audit/totals.test.ts` — FAIL (нет модуля).
- [ ] **Step 3: Реализовать** `month.ts` и `halfMatches` по сигнатурам выше. Модуль чистый: без импорта клиентов Supabase и `Date.now()`.
- [ ] **Step 4: Запустить** те же тесты — PASS.
- [ ] **Step 5: Commit** — `feat(fuel): чистая логика месяца аудита — статус, «осталось», сверка половины`.

### Task 3: Снимок решения и гашение при изменившейся находке

**Files:**
- Create: `src/lib/fuel-audit/verdict-snapshot.ts`
- Modify: `src/lib/fuel-audit/findings-server.ts` (запись находок: участок upsert и чтение `stored`)
- Test: `src/lib/fuel-audit/verdict-snapshot.test.ts`

**Interfaces:**
- Produces: `verdictStillHolds(rule: string, decided: Record<string, string | number> | null, current: Record<string, string | number>): boolean`; `snapshotDelta(decided, current): { field: "count" | "liters" | "consumption" | "km"; was: number; now: number } | null` (первое выросшее поле в этом порядке).

Правило: решение гаснет, если выросло хотя бы одно из числовых полей, которые правило реально кладёт в `details` (сверено по `rules.ts`): `count` (A9), `liters` (A1–A8, A9; допуск 0,5), `consumption` (N; допуск 0,5), `km` (P, K; допуск 1). Поля, которого нет в обоих снимках, сравнение не касается. `decided === null` (решение вынесено до миграции) → держится.

- [ ] **Step 1: Тесты.**

```ts
expect(verdictStillHolds("A9", { count: 1 }, { count: 6 })).toBe(false);
expect(verdictStillHolds("A9", { count: 6 }, { count: 4 })).toBe(true);   // стало меньше — решение в силе
expect(verdictStillHolds("N", { liters: 180 }, { liters: 180.3 })).toBe(true);
expect(verdictStillHolds("N", { liters: 180 }, { liters: 360 })).toBe(false);
expect(verdictStillHolds("A1", null, { liters: 40 })).toBe(true);
expect(verdictStillHolds("N", { consumption: 12.1 }, { consumption: 14.8 })).toBe(false);
expect(verdictStillHolds("K", { km: 2100 }, { km: 2100 })).toBe(true);
expect(snapshotDelta({ count: 1 }, { count: 6 })).toEqual({ field: "count", was: 1, now: 6 });
```

- [ ] **Step 2: Запустить** — FAIL.
- [ ] **Step 3: Реализовать** функции; `details` правил не менять.
- [ ] **Step 4: Встроить в пересчёт.** В `recomputeFindings`: в выборку `stored` добавить `id, status, decided_details`; после upsert для строк со статусом не `open`, у которых `verdictStillHolds` дал `false`, выполнить сервисным клиентом `update({ status: "open", status_by: null, status_at: <сейчас> })` (примечание `note` не трогать; триггер очистит `decided_details` — поэтому прежний снимок положить в `details.prev_decided` тем же update, вместе с `details.prev_status`). Проверить число обновлённых строк.
- [ ] **Step 5: Запустить** `npx vitest run src/lib/fuel-audit` — PASS.
- [ ] **Step 6: Commit** — `feat(fuel): решение по находке гаснет, если её содержание выросло`.

### Task 4: Серверный загрузчик месяцев

**Files:**
- Create: `src/lib/fuel-audit/month-server.ts`
- Test: `src/lib/fuel-audit/month-server.guard.test.ts`

**Interfaces:**
- Consumes: `MonthInput`, `monthSummary`, `monthStatus`, `monthRange`, `monthHalves`, `halfMatches`; `fuelHeadOf`; `createAdminClient`; `summarize` из `totals.ts`; `readAll`; `parseAuditSettings`.
- Produces:

```ts
export type MonthView = { month: MonthKey; input: MonthInput; summary: MonthSummary; status: MonthStatusKind;
  deadline: string | null; closedBy: string | null; closedAt: string | null; reopenEvent: FuelAuditMonthEvent | null };
/** ВЫЗЫВАТЬ ТОЛЬКО ПОСЛЕ ГАРДА ПРАВА НА ТОПЛИВО. Читает сервисным клиентом по всем локациям компании. */
export async function loadMonthViews(anyOrgId: string, tz: string, months: readonly MonthKey[]): Promise<MonthView[]>;
export async function firstFuelMonth(anyOrgId: string): Promise<MonthKey | null>;
export async function auditStartMonth(anyOrgId: string): Promise<MonthKey | null>; // настройка, иначе firstFuelMonth
export async function actorNames(ids: readonly string[]): Promise<Map<string, string>>; // только full_name
```

Чтения (одна волна `Promise.all`, всё по голове и списку локаций компании, как `loadCompany` в `findings-server.ts`): заправки месяцев (`voided_at is null`, с `vehicle_id`, `resolution`, `occurred_local`, деньгами), `fuel_invoices` + даты счетов из `fuel_statements`, находки (по `period_from` в окне и по заправкам окна), журнал месяцев, настройки, по каждой машине с заправками — момент последней неаннулированной точки и число точек до конца месяца (`vehicle_odometer_entries`, все локации компании).

- [ ] **Step 1: Гард-тест** по образцу `finding-details.guard.test.ts`: исходник `month-server.ts` импортирует `createAdminClient`, не импортирует `getSessionContext`, начинается с `import "server-only"`, а каждая из экспортируемых функций зовёт `fuelHeadOf`.
- [ ] **Step 2: Запустить** — FAIL.
- [ ] **Step 3: Реализовать.** Для одного месяца — не больше двух волн запросов; для списка из 12 месяцев — те же запросы по общему окну, раскладка по месяцам в памяти.
- [ ] **Step 4: Запустить** гард-тест и `npx tsc --noEmit` — PASS.
- [ ] **Step 5: Commit** — `feat(fuel): единый загрузчик месяцев аудита по всей компании`.

### Task 5: Что открывает закрытый месяц

**Files:**
- Create: `src/lib/fuel-audit/month-reopen.ts` (чистое), `src/lib/fuel-audit/month-reopen-server.ts`
- Modify: `src/lib/fuel-audit/findings-server.ts` (`recomputeFindings`, `recomputeFindingsQuietly` — необязательный параметр), `src/lib/actions/fuel-invoices.ts`, `src/lib/actions/fuel-statements.ts`, `src/lib/actions/fuel-prices.ts` (`saveInvoice`, `clearInvoice`), `src/lib/actions/fuel-audit.ts` (`saveAuditSettings`, `recomputeAuditNow`)
- Test: `src/lib/fuel-audit/month-reopen.test.ts`

**Interfaces:**
- Consumes: `MonthView`, `loadMonthViews`.
- Produces:

```ts
export type ReopenCode = "new_invoice" | "new_statement" | "file_rolled_back" | "invoice_total_changed"
  | "new_hard_findings" | "odometer_missing";
export type ReopenHint = { code: "new_invoice" | "new_statement" | "file_rolled_back" | "invoice_total_changed";
  docFrom: string; docTo: string; docNo?: string };
export function reopenReason(view: MonthView, hint: ReopenHint | null): { code: ReopenCode; details: Record<string, string | number> } | null;
export function monthsOfHalves(halves: readonly string[]): MonthKey[];
export function closedMonthsToSkip(halves: readonly string[], closed: ReadonlySet<MonthKey>): string[]; // половины без закрытых месяцев
export async function reopenClosedMonths(anyOrgId: string, tz: string, halves: readonly string[], hint: ReopenHint | null): Promise<number>;
// recomputeFindings(orgId, tz, opts: { halves?: string[]; reopenHint?: ReopenHint; skipClosed?: boolean })
```

`reopenReason`: `null`, если статус не «закрыт с хвостами» (`view.status !== "reopened"` или уже есть событие `reopened` после последнего `closed`). Иначе по тому, что блокирует: `step1 > 0` → код из `hint`, если период документа пересекает месяц, иначе `invoice_total_changed`; `step2 + step4 > 0` → `new_hard_findings` с `details.count`; `step3 > 0` → `odometer_missing`.

- [ ] **Step 1: Тесты** `reopenReason`, `monthsOfHalves`, `closedMonthsToSkip`:

```ts
expect(monthsOfHalves(["2026-08-H2", "2026-09-H1", "2026-09-H2"])).toEqual(["2026-08", "2026-09"]);
expect(closedMonthsToSkip(["2026-08-H2", "2026-09-H1"], new Set(["2026-08"]))).toEqual(["2026-09-H1"]);
// закрытый сентябрь, step1 = 1, hint new_invoice за 01–15.09 → { code: "new_invoice", details: { doc_no } }
// закрытый август, step1 = 1, тот же hint (счёт сентябрьский) → code "invoice_total_changed"
// закрытый месяц, только lateSoft > 0, left = 0 → null
// закрытый месяц, step4 = 2 → { code: "new_hard_findings", details: { count: 2 } }
```

- [ ] **Step 2: Запустить** — FAIL. **Step 3: Реализовать** чистую часть — PASS.
- [ ] **Step 4: Серверная часть.** `reopenClosedMonths` → `loadMonthViews` по месяцам половин → `reopenReason` → `db.rpc("fuel_month_reopen", ...)` сервисным клиентом. В конце `recomputeFindings` звать её (ошибку — в лог, результат пересчёта не портить). При `skipClosed: true` перед проходом исключить половины закрытых месяцев через `closedMonthsToSkip`; при полном проходе (`halves === undefined`) с `skipClosed` — взять все половины от начала аудита и исключить закрытые.
- [ ] **Step 5: Вызовы.** Импорт и откат счёта/выписки передают `reopenHint` с периодом и номером документа. `saveInvoice`/`clearInvoice` зовут `reopenClosedMonths` с `invoice_total_changed`. `saveAuditSettings` и `recomputeAuditNow` (остаётся для платформы) зовут пересчёт с `skipClosed: true`. Остальные ~30 вызовов не менять.
- [ ] **Step 6: Запустить** `npm run test:run` — PASS. **Step 7: Commit** — `feat(fuel): закрытый месяц открывается только от существенного`.

### Task 6: Действия месяца и новые решения

**Files:**
- Create: `src/lib/actions/fuel-month.ts`, `src/lib/actions/fuel-month.guard.test.ts`
- Modify: `src/lib/actions/fuel-audit.ts` (`setFindingStatus`, `assignFindingVehicle`, `undoFindingAssignment`), `src/lib/actions/fuel-transactions.ts` (`overrideVehicle`), `src/lib/i18n/action-errors` (новые коды)
- Test: `src/lib/actions/fuel-audit.guard.test.ts` (дополнить)

**Interfaces:**
- Consumes: `loadMonthViews`, `recomputeFindings`, `insertOdometerPoint` (`src/lib/fleet/odometer-point.ts`), `fuelOrgId`, `canEditModule`, `refuseEdit` (как в `fuel-odometer.ts`).
- Produces (все `"use server"`, возвращают `{ ok: boolean; error?: string }`):

```ts
closeMonth(month: string)
reopenMonth(month: string, reason: string)
excludeVehicles(month: string, vehicleIds: string[], reason: string)
includeVehicle(month: string, vehicleId: string)
acceptHalf(month: string, half: 1 | 2, reason: string)   // снимок: details.net_diff либо details.no_invoice = true
unacceptHalf(month: string, half: 1 | 2)
addMonthOdometer(vehicleId: string, odometer: number)
```

Правила:
- общий гард `requireFuelEdit()` (право записи на топливо + `canWrite`; в «Все локации» — отказ `allLocPickToEdit`, как делает `canEditModule`);
- `month` проверять регуляркой `^\d{4}-(0[1-9]|1[0-2])$`; месяц раньше начала аудита или ещё не закончившийся → `fuelMonthNotClosable`;
- `closeMonth`: `await recomputeFindings(orgId, tz, { halves: [H1, H2] })` → `loadMonthViews` → при `summary.left > 0 || summary.waitingInvoice` → `throw new ActionError("fuelMonthNotReady")`; вставка `closed` с `details: { excluded, no_consumption, accepted_halves }`;
- причины: обрезать до 500 символов, пустая → `fuelReasonRequired`;
- `excludeVehicles`: не больше 200 id, каждый — машина компании с заправками в этом месяце; `details.plate` на каждое событие;
- `addMonthOdometer`: машина должна принадлежать компании (любая локация); точка пишется в организацию машины сервисным клиентом после гарда, `source: "manual"`, момент — сейчас; значение меньше последнего показания → `odoNotGrowing`; затем `await recomputeFindings` по половинам вокруг сегодняшней даты (±16 дней, как `halvesAround`);
- `setFindingStatus`: принимает только `open | ok | wrong_vehicle | violation`; читает `severity`; `hard` + пустой комментарий при не-`open` → `findingNoteRequired`; `wrong_vehicle` только при `subject_kind = 'transaction'`; при возврате в `open` в закрытом месяце — вставка `reopened` с `reason_code: "verdict_returned"`; после записи `await recomputeFindings` не нужен (статус не вход правил);
- `assignFindingVehicle`, `undoFindingAssignment`, `overrideVehicle`: заменить `recomputeFindingsQuietly` на `await recomputeFindings(...)` по затронутой половине (с `try/catch` и логом), чтобы экран увидел новое N.

- [ ] **Step 1: Гард-тесты** по образцу `fuel-invoices.guard.test.ts`: каждое из семи действий зовёт `requireFuelEdit` до первого обращения к базе и использует `fuelOrgId(session)`; `closeMonth` содержит `recomputeFindings(` раньше `.insert(`; в файле нет `throw new Error(`.
- [ ] **Step 2: Запустить** — FAIL. **Step 3: Реализовать** действия и правки. Коды ошибок добавить в словарь ошибок и в 6 локалей (`fuelMonthNotReady`, `fuelMonthNotClosable`, `fuelReasonRequired`, `odoNotGrowing` — если такого ещё нет).
- [ ] **Step 4: Запустить** `npm run test:run` (включая `action-error.test.ts`, `delete-result.test.ts`, `keys-exist.test.ts`) — PASS.
- [ ] **Step 5: Агент `security-guard`** на `src/lib/actions/fuel-month.ts` и правки `fuel-audit.ts`; исправить находки.
- [ ] **Step 6: Commit** — `feat(fuel): закрытие месяца, пометки, приём расхождения, три решения у находки`.

### Task 7: Пороги — начало аудита и «счета не сверяем»

**Files:**
- Modify: `src/lib/fuel-audit/audit-settings.ts`, `src/lib/actions/fuel-audit.ts` (`AuditSettingsInput`, `saveAuditSettings`), `src/components/fuel-audit/audit-settings-form.tsx`, `src/app/(app)/fuel/settings/page.tsx`
- Test: `src/lib/fuel-audit/audit-settings.test.ts`

**Interfaces:**
- Produces: в `AuditSettings` поля `auditStartMonth: string | null` (формат `"2026-09"`), `reconcileInvoices: boolean`; умолчания `null` и `true`.

- [ ] **Step 1: Тесты** `parseAuditSettings`: `{ audit_start_month: "2026-09-01" }` → `auditStartMonth "2026-09"`; отсутствие колонок → `null` и `true`; `reconcile_invoices: false` → `false`.
- [ ] **Step 2: FAIL → Step 3: реализовать** разбор, сохранение (месяц начала не позже текущего; пишется первым числом), два поля в форме: выбор месяца и переключатель с пояснением «у фирмы без счетов Hoyer шаг „Счета“ не показывается».
- [ ] **Step 4:** `npm run test:run` — PASS. **Step 5: Commit** — `feat(fuel): начало аудита и «счета не сверяем» в порогах`.

### Task 8: Вкладки раздела и список месяцев

**Files:**
- Create: `src/app/(app)/fuel/layout.tsx` (вкладки), `src/components/fuel-audit/fuel-tabs.tsx`, `src/components/fuel-audit/month-list.tsx`, `src/components/fuel-audit/audit-menu.tsx` («⋯»), `src/lib/fuel-audit/month-text.ts` (ключи подписей статусов и причин), `src/lib/fuel-audit/month-text.test.ts`
- Rewrite: `src/app/(app)/fuel/audit/page.tsx`
- Modify: `src/app/(app)/cards/page.tsx` (→ `redirect("/fuel/audit")`), `src/app/(app)/cards/registry/page.tsx` и `cards/handovers/page.tsx` (вкладки + «Реестр карт в PDF» в меню), `src/lib/auth/home.ts` (`HOMES`: топливо → `/fuel/audit`), `src/components/layout/app-shell.tsx` (href пункта → `/fuel/audit`, `match` прежний), `qa/map.json`
- Delete: `src/components/fuel-audit/audit-recompute.tsx`

**Interfaces:**
- Consumes: `loadMonthViews`, `firstFuelMonth`, `auditStartMonth`, `monthRange`, `requireFuelRead`.
- Produces: `statusLabelKey(kind: MonthStatusKind): string`; `reopenReasonText(locale, ev: FuelAuditMonthEvent): string`; `monthTitle(locale, month: MonthKey): string`; `sortMonths(views: MonthView[]): MonthView[]` (порядок § 4.2).

- [ ] **Step 1: Прочитать** `node_modules/next/dist/docs/` про layouts и `redirect` в этой версии; посмотреть, как вкладки сделаны в хабах (`grep -rn "role=\"tablist\"" src/components`), и взять тот же компонент.
- [ ] **Step 2: Тесты** `month-text.test.ts`: `sortMonths` ставит `reopened`, `in_work`, `ready`, `waiting_invoice` выше `running`, а `closed` — ниже, внутри групп от новых к старым; `reopenReasonText` для `new_invoice` с `details.doc_no = "RE-123"` содержит `RE-123`; для `manual` возвращает `ev.reason`.
- [ ] **Step 3: FAIL → реализовать** `month-text.ts`.
- [ ] **Step 4: Страница списка.** Гард `requireFuelRead`; окно 12 месяцев (`?before=YYYY-MM` для «Раньше»); месяцы до начала — одна свёрнутая строка (`<details>`); блок «Не хватает данных» (находки `isSetupNoTank`, открытые) со ссылкой на машины; заглушка для фирмы без выписок с кнопкой «Загрузить выписку Hoyer» только при праве записи, иначе текст «попроси того, кто ведёт топливо». Все запросы — одной волной.
- [ ] **Step 5: i18n** всех новых строк в 6 локалей; удалить ключи плиток хаба, которые больше не используются (сторож `keys-exist.test.ts` покажет).
- [ ] **Step 6: Проверка глазами.** По скиллу `local-stack` поднять dev; под сотрудником с «Топливо: чтение» и под сотрудником с «Топливо: запись» открыть `/fuel/audit`, `/cards` (редирект), все четыре вкладки; телефонная ширина и компьютер. Стримящиеся страницы читать после догрузки.
- [ ] **Step 7:** `npm run test:run && npm run qa:map && npm run qa:routes` — PASS. **Step 8: Commit** — `feat(fuel): вкладки раздела и список месяцев аудита`.

### Task 9: Экран месяца

**Files:**
- Create: `src/app/(app)/fuel/audit/[month]/page.tsx`, `src/app/(app)/fuel/audit/[month]/loading.tsx`, `src/components/fuel-audit/month/step-invoices.tsx`, `step-binding.tsx`, `step-odometer.tsx`, `step-findings.tsx`, `month-footer.tsx`, `month-journal.tsx`, `reason-dialog.tsx`
- Modify: `src/components/fuel-audit/finding-actions.tsx` (три решения), `finding-list.tsx`, `src/lib/fuel-audit/findings-query.ts` (убрать `AuditTab`, `matchesTab`, `auditKpi`, `buildRating`, `RATING_TOP`, `repeatKey`, `getRepeatKeys`, `auditHref` и их тесты; добавить `sortForMonth`), `src/lib/fuel/vehicle-link.ts` + тест
- Test: `src/lib/fuel-audit/findings-query.test.ts`, `src/lib/fuel/vehicle-link.test.ts`

**Interfaces:**
- Consumes: `loadMonthViews`, действия задачи 6, `explainDiff`, `readiness.ts` (`UNASSIGNED_BLOCK_SHARE`, плашка), `odometer-journal.tsx`, `voidOdometerEntry`, `getFindingDetails`.
- Produces: `sortForMonth(rows: FindingRow[]): FindingRow[]` — сначала `hard`, внутри по литрам (`details.liters`, по убыванию; находки без литров — после), затем `soft` тем же порядком. Суммы в `details` нет, литры — её честная замена; `vehicleHref(session, vehicle: { id: string; organization_id: string }): string | null` — `/fleet/<id>`, только если есть право `fleet` или `maintenance` и `vehicle.organization_id === session.organization.id`, иначе `null`.

- [ ] **Step 1: Тесты.** `sortForMonth`: hard с 20 л выше soft с 500 л; среди hard 90 л выше 20 л; hard без `liters` — после hard с литрами. `vehicleHref`: право `fuel` без `fleet` → `null`; `fleet` + чужая локация → `null`; `fleet` + своя → `/fleet/<id>`.
- [ ] **Step 2: FAIL → реализовать** чистую часть — PASS.
- [ ] **Step 3: Страница.** `params.month` проверять регуляркой, иначе `notFound()`; гард чтения; месяц до начала аудита открывается только на чтение, без кнопок. Шапка: статус, полоса прогресса (`left` от суммы единиц на момент открытия), «осталось N», причина и дата у «Открыт снова», строка «расход не проверен у N машин из M» при `noConsumption > 0`.
- [ ] **Step 4: Шаги** строго по § 4.3: (1) скрыт при `reconcile === false`; у половины — счёт, «сходится / расходится на X €», `explainDiff`, «Загрузить файл» (`/fuel/transactions/import`), «Принять расхождение» / «Счёта не будет», отмена; (2) группы A9, «Указать машину», решение у группы, плашка и «Показать все (N)» при доле непривязанных > 1/3; (3) «Внести» (поле + `addMonthOdometer`), «Вне аудита» с выбором нескольких машин, «Журнал пробега» (существующий компонент), подпись источника «трекер / вручную», помеченные с «Вернуть в аудит»; (4) открытые → с решением (подпись «кто, когда», «Вернуть») → «После закрытия появилось» → «Не хватает данных». У находки с `details.prev_decided` — строка «Данные изменились после решения: было X, стало Y. Прежнее решение: …» (`snapshotDelta`).
- [ ] **Step 5: Низ.** «Закрыть месяц» (активна при `left === 0 && !waitingInvoice` и праве записи; иначе серая с подписью); «Открыть снова» с обязательной причиной; «Журнал месяца» — события, подряд идущие одинаковые системные схлопнуть. Где действие недоступно — текст причины: только чтение / подписка в режиме чтения / «Все локации».
- [ ] **Step 6: i18n** новых строк; удалить ключи `auditTab*`, `auditRecompute`, рейтинга.
- [ ] **Step 7: Проверка глазами** на сиде задачи 17 (сделать её сидовую часть раньше, если экран нечем наполнить): пройти месяц «в работе» от N до 0 под сотрудником с правом записи, закрыть, открыть снова; под «чтением» убедиться, что кнопок нет и причина написана; сотрудник депо видит то же N. Скриншоты телефона и компьютера; временные файлы убрать.
- [ ] **Step 8:** `npm run test:run && npm run qa:map` — PASS. **Step 9: Commit** — `feat(fuel): экран месяца — четыре шага, закрытие, журнал`.

### Task 10: «Заправки» по месяцу и выгрузка аудита

**Files:**
- Modify: `src/app/(app)/fuel/transactions/page.tsx`, `src/components/fuel-audit/period-picker.tsx` (заменить на месячные стрелки `month-picker.tsx`), `src/lib/fuel-audit/filters.ts`, `src/lib/fuel-audit/period.ts` (не удалять функции, которыми пользуются отчёты и планировка — `addDays` и пр.), `src/components/fuel-audit/transaction-actions.tsx` (убрать «Привязать заново»), `src/lib/fuel-audit/audit-export-rows.ts`, `audit-export-server.ts`
- Delete: `src/components/fuel-audit/invoice-form.tsx` — только если шаг 1 его не использует
- Test: `src/lib/fuel-audit/audit-export-rows.test.ts`, `src/lib/fuel-audit/filters.test.ts`

**Interfaces:**
- Produces: `transactionsHref(month: MonthKey, filter, query)`; в строке выгрузки аудита колонки `month`, `monthClosedBy`, `monthClosedAt`; `STATUS_KEY` покрывает `ok`, `wrong_vehicle`, `violation`, а `checked`/`explained` проходят через `normalizeStatus`.

- [ ] **Step 1: Тесты.** Строка выгрузки находки со статусом `explained` даёт ту же подпись, что `ok`; находка сентября в закрытом месяце несёт имя и дату закрывшего; `transactionsHref("2026-09", …)` содержит `month=2026-09`, а не `preset=`.
- [ ] **Step 2: FAIL → реализовать.** Страница: `?month=YYYY-MM` (по умолчанию текущий), стрелки «предыдущий / следующий», фильтры и поиск прежние; блок «Сверка со счётом» убрать. Старые ссылки с `preset=`/`anchor=` приводить к месяцу якоря.
- [ ] **Step 3:** `npm run test:run` — PASS; глазами — журнал за сентябрь, стрелки, выгрузка открывается. **Step 4: Commit** — `feat(fuel): заправки по месяцу, новые решения в выгрузке аудита`.

### Task 11: Колокольчик

**Files:**
- Create: `src/lib/fuel-audit/month-bell.ts` (чистое), `src/lib/fuel-audit/month-bell.test.ts`
- Modify: `src/lib/reminders/query.ts` (только дописать свой блок; старый блок «fuel» не трогать до задачи 16)

**Interfaces:**
- Produces:

```ts
export type BellMonth = { month: MonthKey; closed: boolean; hasBothInvoices: boolean; deadline: string | null };
export function fuelBellLine(months: readonly BellMonth[], today: string, reconcile: boolean):
  { count: number; firstMonth: MonthKey; tone: "info" | "warn" } | null;
```

Правила (§ 6): берутся три последних завершённых месяца от начала аудита; месяц считается «не закрыт», если последнее событие не `closed`; месяц без обоих счетов при включённой сверке попадает в счёт только с 11-го дня после своего конца; `warn` — если до `deadline` любого незакрытого осталось ≤ 7 дней (и он не прошёл).

- [ ] **Step 1: Тесты:** все закрыты → `null`; сентябрь не закрыт, сегодня `2026-10-05`, счетов нет → `null`; то же `2026-10-11` → `{ count: 1, firstMonth: "2026-09", tone: "info" }`; срок `2026-10-30`, сегодня `2026-10-24` → `warn`; `reconcile: false`, не закрыт, `2026-10-02` → `count 1`.
- [ ] **Step 2: FAIL → реализовать.** В `reminders/query.ts`: только для `canEditModule(session, "fuel")`; два запроса (журнал месяцев и счета за три месяца) по голове; одна строка на компанию и в «Все локации»; href `/fuel/audit`; тексты «Топливо: {месяц} не закрыт» / «Топливо: не закрыто {n} месяца».
- [ ] **Step 3:** `npm run test:run` — PASS; `npm run qa:timing` — TTFB в ориентире 130–180 мс. **Step 4: Commit** — `feat(fuel): строка незакрытого месяца в напоминаниях`.

---

## Фаза B — уход старого учёта

### Task 12: Месячное топливо по заправкам и досье

**Files:**
- Create: `src/lib/fuel-audit/monthly-fuel.ts`, `src/lib/fuel-audit/monthly-fuel.test.ts`
- Modify: `src/lib/reports/vehicle/collect-server.ts` (~L110, ~L181) и его типы/тесты

**Interfaces:**
- Consumes: `buildIntervals`, `consumptionForPeriod`, `OdoPoint`, `FuelRow` из `consumption.ts`.
- Produces:

```ts
export type MonthlyFuel = { month: MonthKey; product: FuelProduct; liters: number; netAmount: number | null;
  km: number | null; per100: number | null; source: "transactions" | "entries" };
export function monthlyFuelByVehicle(
  txs: readonly { occurred_local: string; occurred_at: string; liters: number; product: FuelProduct; net_amount: number | null }[],
  points: readonly OdoPoint[],
  legacy: readonly { period_month: string; liters: number | null; km: number | null }[],
): MonthlyFuel[];
```

Правило: по месяцу — заправки, если они есть; иначе старая месячная запись (`source: "entries"`, продукт — основной вид топлива машины). Километры и расход — только для основного топлива; у AdBlue `km` и `per100` — `null`.

- [ ] **Step 1: Тесты:** месяц с двумя заправками дизеля 40 и 60 л и точками 10 000 → 11 000 км → `liters 100`, `km 1000`, `per100 10`; месяц без заправок, но со старой записью 80 л / 900 км → `source "entries"`; месяц и с тем и с другим → только `transactions`; AdBlue → `per100 null`.
- [ ] **Step 2: FAIL → реализовать → PASS.**
- [ ] **Step 3: Досье.** Раздел топлива читать через `monthlyFuelByVehicle`; заправки — из головы по `vehicle_id` (`readAll`). Проверить PDF досье машины с заправками за сентябрь—октябрь: раздел не пуст.
- [ ] **Step 4: Commit** — `feat(reports): топливо в досье машины считается по заправкам`.

### Task 13: Витрина ассистента по заправкам

**Files:**
- Create: `supabase/migrations/<ts>_<N>_ai_fuel_fills.sql`
- Modify: `src/lib/assistant/datasets.ts`, `src/lib/assistant/tools.ts`, `src/lib/assistant/execute.ts` (~L325–370, ~L559)

**Interfaces:**
- Produces: `ai.fuel_fills(vehicle_id, fleet_number, plate_number, month date, product, liters, net_amount, fills int, km int, per_100 numeric)` — машина × месяц × продукт; инструмент чтения `list_fuel_audit_months` (месяц, статус, осталось, кто и когда закрыл) поверх `loadMonthViews`.

- [ ] **Step 1: Прочитать** миграции 160 (`ai.fuel`) и 124 (`ai.fuel_cards`) и последнюю правку `ai_run_query` (239): витрина не применяет RLS — права проверяются хелперами внутри определения, по образцу `ai.fuel_cards` после 230.
- [ ] **Step 2: Миграция** по скиллу `new-migration`; километры — разность показаний на границах месяца, как в `ai.fuel` (160). Проверить в `psql`: пользователь без права на топливо получает ноль строк; пользователь депо видит строки компании.
- [ ] **Step 3: Агент `migration-guard`.**
- [ ] **Step 4: Код.** Убрать `propose_add_fuel_entry` и `list_fuel_overview`; сводку затрат перевести на `ai.fuel_fills`; `ai.fuel` в `datasets.ts` описать как «история до перехода на заправки, новые месяцы — в `ai.fuel_fills`»; добавить `list_fuel_audit_months` (гард права на топливо).
- [ ] **Step 5:** `npm run test:run` (сторожа ассистента) — PASS. **Step 6: Commit** — `feat(assistant): топливо по заправкам и статус месяцев аудита`. Миграцию и запрос-проверку — владельцу.

### Task 14: Расход в реестре карт

**Files:**
- Modify: `src/lib/cards/query.ts` (~L94, ~L107), потребители в `src/app/(app)/cards/registry/**`
- Test: `src/lib/cards/logic.test.ts` (или соседний тест запроса)

**Interfaces:**
- Consumes: `monthlyFuelByVehicle`, `AuditSettings.normTolerancePercent`.
- Produces: `overNorm(per100: number | null, norm: number | null, tolerancePercent: number): boolean`.

Не менять `limitProgress`, `limitTone`, `TONE_RAIL` (§ 12).

- [ ] **Step 1: Тесты:** `overNorm(11.6, 10, 15)` → `true`; `overNorm(11.5, 10, 15)` → `false`; `overNorm(null, 10, 15)` → `false`; `overNorm(12, null, 15)` → `false`.
- [ ] **Step 2: FAIL → реализовать.** Факт л/100 км и значок — за последний завершённый месяц по заправкам; `getFuelMonthForVehicles`/`earliestFuelEntryMonth` из `src/lib/fuel/query.ts` в реестре больше не используются.
- [ ] **Step 3:** тесты PASS; глазами — реестр карт: расход у машины с заправками виден. **Step 4: Commit** — `feat(cards): расход в реестре карт считается по заправкам`.

### Task 15: Убрать старый «Учёт по машинам»

**Files:**
- Delete: `src/app/(app)/fuel/page.tsx`, `src/app/(app)/fuel/[vehicleId]/**`, `src/components/fuel/fuel-entry-form.tsx`, `fuel-history-row.tsx`, `fuel-chart.tsx` (если больше не используются), `src/lib/actions/fuel.ts`, `src/lib/actions/fuel.guard.test.ts`, `src/app/api/fuel/export/**`, неиспользуемое в `src/lib/fuel/` (`calc.ts`, `query.ts`, `month-point.ts`, `window.ts` — каждый файл удалять только после `grep` на импорты)
- Create: `src/app/(app)/fuel/page.tsx` → `redirect("/fuel/audit")`; `src/app/(app)/fuel/[vehicleId]/page.tsx` → `redirect("/fuel/audit")` (каталоги `audit`, `analytics`, `prices`, `settings`, `transactions` статические и имеют приоритет над динамическим сегментом — проверить в документации этой версии Next)
- Modify: `src/lib/reminders/query.ts` (убрать категорию «fuel» ~L588–590, ~L1163–1180), `src/lib/reports/registry.ts` (`fuel_export`), `src/lib/platform/weekly-report.ts` (`fuelRisers`) и его шаблон, `src/lib/actions/import.ts`, `src/app/api/import/analyze/route.ts`, шаблон и выгрузка импорта (лист месячного топлива), `src/lib/activity/event-labels.ts`, `src/lib/site.ts`, `src/lib/layout/desktop.ts`, `src/lib/activity/aggregate.ts` (оставить `/fuel` там, где он означает раздел), `qa/map.json`, `qa/unbounded-select-debt.txt`

- [ ] **Step 1: Опись.** `grep -rn "fuel_entries\|getFuelOverview\|addFuelEntry\|fuel/export\|cardsFuelLog\|fuel-entry:" src scripts qa` — выписать каждое место и решение: удалить / оставить чтение (досье, `ai.fuel`, перенос между фирмами `src/lib/linked/**`, обнуление `platform.ts`, `reset-points.ts`) .
- [ ] **Step 2: Удалить и поправить** по описи. Импорт: убрать сущность из шаблона, анализа, обеих веток записи и выгрузки одним коммитом.
- [ ] **Step 3: Редиректы.** `/fuel` и `/fuel/<uuid>` ведут на `/fuel/audit`; `/fuel/audit`, `/fuel/transactions` открываются как раньше.
- [ ] **Step 4:** `npx tsc --noEmit && npm run test:run && npm run qa:map && npm run qa:routes` — PASS; `grep -rn "\"/fuel\"" src` — остались только редирект и списки разделов.
- [ ] **Step 5: Commit** — `refactor(fuel): старый месячный учёт по машинам убран`.

### Task 16: Сид и демо

**Files:**
- Modify: `scripts/seed-pilot.ts` (~L1660–1760, только блок топлива), `src/lib/demo/seed-fuel.ts`, `src/lib/demo/seed.ts` (только свой блок), `scripts/qa-demo.ts` при необходимости

- [ ] **Step 1: Сид пилота.** Состояния относительно `today` сида: месяц «проверено» (событие `closed` от обычного сотрудника с правом записи); последний завершённый месяц «в работе» с хвостом на каждом шаге (половина без счёта, карта без держателя → A9, машина без показания в конце месяца, открытые hard и soft находки); месяц «открыт снова» (закрыт, затем системное `reopened` c `new_invoice`); месяцы «до начала аудита»; отдельная фирма без единой выписки; фирма с `reconcile_invoices = false`. Новые `fuel_entries` не создавать; старые оставить. Разнородные строки вставлять раздельно (PostgREST подставляет NULL в пакетной вставке).
- [ ] **Step 2: Демо.** Прошлые месяцы закрыты, последний завершённый — в работе; `fuel_entries` не создаются; в конце — `recomputeFindings`.
- [ ] **Step 3:** предупредить владельца, затем `npm run db:reset` и сид по скиллу `local-stack`; открыть `/fuel/audit` под обычным сотрудником и под `IMP01`-фирмой без данных — все статусы видны.
- [ ] **Step 4: Commit** — `chore(seed): месяцы аудита топлива во всех состояниях`.

### Task 17: Ассистент, реестр решений, «Что нового»

**Files:**
- Modify: `src/lib/assistant/app-guide.ts` (~L763–806, ~L1454–1600, ~L1764, ~L1815, ~L1914, ~L1940), `qa/decisions.md` (три записи — § 6 спека), `CHANGELOG.md`, заметка по скиллу `whats-new`

- [ ] **Step 1: Справочник ассистента.** Переписать хаб и аудит под § 3–4 спека. Обязательные утверждения дословно по смыслу: закрытие ничего не блокирует; мягкие находки после закрытия месяц не открывают; пробег вносится сегодняшним числом и засчитывается прошлому месяцу; аудит ведётся с месяца начала; у фирмы с «счета не сверяем» шага «Счета» нет; месячного учёта по машинам больше нет, расход считается по заправкам.
- [ ] **Step 2:** `npx vitest run src/lib/assistant/app-guide.test.ts src/lib/i18n` — PASS.
- [ ] **Step 3: `qa/decisions.md`** — переписать «Топливо: перекрёстные ссылки убраны», «Готовность периода к аудиту» (21.09 → закрытие без расчёта расхода разрешено, экран это пишет; § 9 п. 1), «Находка переживает удаление заправки» (условие `status <> 'open'`).
- [ ] **Step 4: Скилл `whats-new`** — версия, журнал, пункты в 6 локалях: только то, что человек увидит (месяцы, шаги, закрытие, три решения, пропал «Учёт по машинам»).
- [ ] **Step 5:** `npm run test:run` — PASS. **Step 6: Commit** — `docs(release): топливо — аудит по месяцам`.

### Task 18: Сквозная проверка

- [ ] **Step 1:** агент `slice-check` (семь слоёв) → исправить.
- [ ] **Step 2:** агент `integration-seams` (стыки: загрузчик ↔ экран ↔ `closeMonth`; пересчёт ↔ `fuel_month_reopen`; `normalizeStatus` ↔ выгрузка ↔ откат; сид ↔ статусы) → исправить.
- [ ] **Step 3:** агент `i18n-parity`.
- [ ] **Step 4:** `/qa` — сторожа, четыре ревьюера, проверка находок. Основной прогон — сотрудник с «Топливо: запись», сотрудник с «Топливо: чтение», сотрудник депо; фирма без выписок.
- [ ] **Step 5:** `npm run build` — зелёная; телефон — по скиллу `local-stack` (`build && start`).
- [ ] **Step 6:** слить свежий `main`, сверить номера миграций с очередью (§ 12), заново `npm run test:run`.
- [ ] **Step 7:** отдать владельцу полный текст обеих миграций и запросы-проверки. Пуш — только по его команде (`/ship`), после `npm run qa:cloud`.
- [ ] **Step 8 (после выпуска):** полный пересчёт находок из платформенного кабинета; открыть `/fuel/audit` на проде под «Пилот 1».
