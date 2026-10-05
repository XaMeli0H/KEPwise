# Дашборды «Сотрудники» и «Автопарк» на ПК — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** На ПК справа от колонки списка в `/employees` и `/fleet`, пока ничего не выбрано, —
дашборд раздела: плитки сегодня, «Требует внимания», неделя/свободные, два графика за
12 месяцев; чипы под поиском в колонке заменены меткой активного фильтра.

**Architecture:** Чистая логика в `src/lib/dashboard/*.ts` (без I/O, с тестами), серверные
загрузчики в `src/lib/dashboard/*-server.ts` (RLS-клиент, `readAll`, `cache()`), компоненты в
`src/components/dashboard/`. Страницы раздела при `listColumnShown` рендерят дашборд в
`hidden xl:block`, каждый блок — свой `<Suspense>`. Пробег — RPC-функция чтения в базе
(миграция 222).

**Tech Stack:** Next.js App Router (версия проекта — читать `node_modules/next/dist/docs/` при
сомнении), Supabase (RLS), Vitest, Tailwind, свои SVG без новых зависимостей.

**Spec:** `docs/superpowers/specs/2026-10-05-desktop-dashboards-design.md` — читать целиком
перед любой задачей; решения 1–15 и таблицы групп внимания — обязательны.

## Global Constraints

- Телефон не меняется ни на пиксель: всё новое — только при `listColumnShown(...)` и внутри `hidden xl:block`.
- Дашборд видит тот, у кого право на раздел: `employeesListRight` / `fleetListRight`; права НЕ меняем.
- «Сегодня» — `todayIn(session.organization.timezone)`, никогда `new Date().toISOString().slice(0,10)` (сторож `utc-dates.test.ts`).
- Растущие таблицы (`leaves`, `sick_leaves`, `employees`, `vehicle_documents`) — только `readAll` с `.order()` и `.range()` (сторож `unbounded-select.test.ts`).
- Провайдер (`session.isPlatformAdmin`) больничных не видит никогда; право на больничные — `viewerCanSeeHealth` из `src/lib/reminders/personal.ts`.
- Новые i18n-ключи — только `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`, тон «ты», термины по `docs/i18n-glossary.md`.
- Графики — свои SVG, цвета токенами темы (`text-warning`/`bg-warning`, `danger`, `muted-foreground`), без библиотек.
- Шкала графика: круглый шаг 1·2·5×10ⁿ, не больше 4 делений; справа подпись «сейчас N».
- Отсутствия — рабочие дни по неделе компании (`session.company?.vacation_week ?? session.organization.vacation_week`) и праздникам земли (`holidaysBetween`, `resolveFederalState`) для ВСЕХ видов, включая больничный.
- Подпись под графиками трендов — «по нынешнему составу депо» (решение 14).
- Миграции в облако применяет владелец; файл 222 кладём в `supabase/migrations/`, после него `npm run db:reset` + `docker restart supabase_kong_kepwise` + `npm run seed`.
- Коммиты: автор `XaMeli0H <dizertot@gmail.com>`, в конце `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; `git add` только своих файлов, не `-A`.

## Review Focus

1. **Фирма из импорта вчера** (60 человек без `employed_since`, машины без истории пробега): численность = одна точка «сейчас 60», не 0; пробег — пустые месяцы без «0», подпись «данные с …». Тест — Task 2 (`headcountSeries` с `created_at` вчера) и Task 6 (`mileageSeries` без точек до окна).
2. **Механик (fleet без hr, без compliance, без insurance)** открывает «Сотрудники»: нет групп «Инструктаж» и «Нет скана больничного», полисов на шкале нет и есть строка «Полисы скрыты». Тест — Task 4 (`employeeAttentionGroups` с правами механика) и Task 7 (`deadlineItems` без полисов → `policiesHidden: true`).
3. **Полночь по Берлину** (00:30, UTC ещё вчера): окно «неделя» и текущий месяц трендов считаются от дня фирмы. Тест — Task 1 (`trendMonths` от `todayIn` на границе месяца) и Task 3 (`weekAbsences` с today = 1-е число).
4. **Аннулированная опечатка пробега** (1 111 395 км, `voided_at` не пуст): в график не попадает. Тест — Task 6 (SQL-проверка RPC на локальной базе + `mileageSeries`).
5. **Фильтр колонки при открытой карточке**: крестик метки чистит фильтр, карточка остаётся открытой. Тест — Task 9 (`EmployeeSearchList` вне корня: клик ✕ → `writeFilter('')`, `router.replace` не вызван).

---

### Task 1: Месяцы окна и шкала графика

**Files:**
- Create: `src/lib/dashboard/months.ts`
- Test: `src/lib/dashboard/months.test.ts`

**Interfaces:**
- Produces:
  - `type TrendMonth = { month: string /* "YYYY-MM" */; start: string; end: string /* последний день месяца или today для текущего */; current: boolean }`
  - `trendMonths(today: string, count = 13): TrendMonth[]` — от старого к новому, последний — текущий месяц с `end = today`.
  - `niceTicks(max: number, maxDivisions = 4): number[]` — от 0 до потолка с круглым шагом.
  - `clipDays(from: string, to: string | null, m: Pick<TrendMonth,"start"|"end">): [string, string] | null` — пересечение периода (открытый `to` = `m.end`) с месяцем.

- [ ] **Step 1: Write the failing tests**

```ts
it("13 месяцев, последний — текущий по сегодня", () => {
  const m = trendMonths("2026-10-05");
  expect(m).toHaveLength(13);
  expect(m[0]).toMatchObject({ month: "2025-10", start: "2025-10-01", end: "2025-10-31", current: false });
  expect(m[12]).toMatchObject({ month: "2026-10", start: "2026-10-01", end: "2026-10-05", current: true });
});
it("1-е число — текущий месяц из одного дня", () => {
  expect(trendMonths("2026-11-01")[12]).toMatchObject({ start: "2026-11-01", end: "2026-11-01" });
});
it("февраль високосного года", () => {
  expect(trendMonths("2028-03-10").find((x) => x.month === "2028-02")!.end).toBe("2028-02-29");
});
it("niceTicks: круглый шаг, не больше 4 делений", () => {
  expect(niceTicks(56)).toEqual([0, 20, 40, 60]);
  expect(niceTicks(118)).toEqual([0, 50, 100, 150]);
  expect(niceTicks(3)).toEqual([0, 1, 2, 3]);
  expect(niceTicks(0)).toEqual([0, 1]);
});
it("clipDays режет период месяцем, открытый — по end", () => {
  const oct = { start: "2026-10-01", end: "2026-10-05" };
  expect(clipDays("2026-09-28", "2026-10-02", oct)).toEqual(["2026-10-01", "2026-10-02"]);
  expect(clipDays("2026-10-03", null, oct)).toEqual(["2026-10-03", "2026-10-05"]);
  expect(clipDays("2026-08-01", "2026-08-10", oct)).toBeNull();
});
```

- [ ] **Step 2:** `npx vitest run src/lib/dashboard/months.test.ts` → FAIL (module not found).
- [ ] **Step 3:** Implement the four exports in `months.ts`. Даты — строками ISO и `Date.UTC`, без локального пояса.
- [ ] **Step 4:** `npx vitest run src/lib/dashboard/months.test.ts` → PASS.
- [ ] **Step 5:** Commit `feat(dashboard): месяцы окна трендов и шкала графика`.

---

### Task 2: Численность по месяцам

**Files:**
- Create: `src/lib/dashboard/headcount.ts`, `src/lib/dashboard/headcount-server.ts`
- Test: `src/lib/dashboard/headcount.test.ts`

**Interfaces:**
- Consumes: `trendMonths`, `TrendMonth` (Task 1).
- Produces:
  - `type StaffRow = { employed_since: string | null; internship_started_on: string | null; created_on: string /* created_at в поясе фирмы */; archived_on: string | null }`
  - `headcountSeries(rows: StaffRow[], months: TrendMonth[]): { values: (number | null)[]; dataStart: string | null /* "YYYY-MM" */ }` — `null` для месяцев до первого входа.
  - `loadHeadcountTrend(session: SessionContext): Promise<{ months: TrendMonth[]; values: (number|null)[]; dataStart: string | null }>` (`cache()`).

Правило (спек «Численность»): вход = `employed_since ?? internship_started_on ?? created_on`; человек в точке `m.end`, если вход ≤ `m.end` и (`archived_on` пуст или `archived_on` > `m.end`). `dataStart` = месяц самого раннего входа.

- [ ] **Step 1: Write the failing tests**

```ts
const months = trendMonths("2026-10-05");
it("импорт вчера без дат: одна точка, раньше — null", () => {
  const rows = Array.from({ length: 60 }, () => ({ employed_since: null, internship_started_on: null, created_on: "2026-10-04", archived_on: null }));
  const s = headcountSeries(rows, months);
  expect(s.values[12]).toBe(60);
  expect(s.values.slice(0, 12).every((v) => v === null)).toBe(true);
  expect(s.dataStart).toBe("2026-10");
});
it("архив в мае: в апреле есть, в мае на конец — нет", () => {
  const rows = [{ employed_since: "2025-01-01", internship_started_on: null, created_on: "2025-01-01", archived_on: "2026-05-20" }];
  const s = headcountSeries(rows, months);
  expect(s.values[months.findIndex((m) => m.month === "2026-04")]).toBe(1);
  expect(s.values[months.findIndex((m) => m.month === "2026-05")]).toBe(0);
});
it("прошедшая дата ухода без архива — в списке, значит в точке", () => {
  const rows = [{ employed_since: "2025-01-01", internship_started_on: null, created_on: "2025-01-01", archived_on: null }];
  expect(headcountSeries(rows, months).values[12]).toBe(1);
});
it("стажёр без договора входит по началу практики", () => {
  const rows = [{ employed_since: null, internship_started_on: "2026-09-14", created_on: "2026-09-10", archived_on: null }];
  const s = headcountSeries(rows, months);
  expect(s.values[months.findIndex((m) => m.month === "2026-08")]).toBeNull();
  expect(s.values[months.findIndex((m) => m.month === "2026-09")]).toBe(1);
});
```

- [ ] **Step 2:** `npx vitest run src/lib/dashboard/headcount.test.ts` → FAIL.
- [ ] **Step 3:** Implement `headcountSeries`. Then `loadHeadcountTrend`: guard `employeesListRight(session)` иначе `throw new ActionError("Forbidden")`; `createClient()`; `readAll` по `employees` (`id, employed_since, internship_started_on, created_at, archived_at`, `.eq("organization_id", session.organization.id)`, `.order("id")`); `dateIn(created_at, tz)`, `dateIn(archived_at, tz)`; `trendMonths(todayIn(tz))`. Без `scopeOrgIds`, без `beginReportExport`.
- [ ] **Step 4:** `npx vitest run src/lib/dashboard/headcount.test.ts` → PASS.
- [ ] **Step 5:** Commit `feat(dashboard): численность по месяцам по списку программы`.

---

### Task 3: Отсутствия — по месяцам и на 7 дней вперёд

**Files:**
- Create: `src/lib/dashboard/absences.ts`, `src/lib/dashboard/absences-server.ts`
- Test: `src/lib/dashboard/absences.test.ts`

**Interfaces:**
- Consumes: `trendMonths`, `clipDays` (Task 1); `workdaysInclusive`, `VacationWeek` (`src/lib/scheduling/vacation.ts`); `leaveKind` logic — виды `vacation | unpaid | other | sick` (`src/lib/personnel/absence-history.ts`, `AbsenceKind`); `isBirthdaySoon` (`src/lib/reminders/birthday.ts`).
- Produces:
  - `type AbsenceRow = { employee_id: string; kind: AbsenceKind; starts_on: string; ends_on: string | null }`
  - `absenceSeries(rows: AbsenceRow[], months: TrendMonth[], week: VacationWeek, holidays: ReadonlySet<string>): { vacation: number[]; sick: number[]; other: number[] }` — `other` = `unpaid` + `other`.
  - `type WeekLine = { employeeId: string; name: string; kind: AbsenceKind | "birthday"; from: string; to: string }`
  - `weekAbsences(rows: AbsenceRow[], names: Map<string,string>, birthdays: { id: string; name: string; birth_date: string | null }[], today: string): WeekLine[]` — окно `today … addDays(today, 7)`, периоды обрезаны окном, отсортировано по `from`, затем по `name`.
  - `loadAbsenceTrend(session): Promise<{ months; vacation; sick: number[] | null /* null — нет права */; other }>` и `loadWeekAbsences(session): Promise<WeekLine[]>` (`cache()`).

- [ ] **Step 1: Write the failing tests**

```ts
const months = trendMonths("2026-10-05");
const noHol = new Set<string>();
it("отпуск через границу месяца делится по рабочим дням", () => {
  const s = absenceSeries([{ employee_id: "a", kind: "vacation", starts_on: "2026-08-27", ends_on: "2026-09-04" }], months, "mon_fri", noHol);
  expect(s.vacation[months.findIndex((m) => m.month === "2026-08")]).toBe(2); // чт, пт
  expect(s.vacation[months.findIndex((m) => m.month === "2026-09")]).toBe(4); // пн–чт
});
it("больничный тоже в рабочих днях, открытый — по сегодня", () => {
  const s = absenceSeries([{ employee_id: "a", kind: "sick", starts_on: "2026-10-01", ends_on: null }], months, "mon_fri", noHol);
  expect(s.sick[12]).toBe(3); // чт 1, пт 2, пн 5
});
it("unpaid и other — в «прочее»", () => {
  const s = absenceSeries([
    { employee_id: "a", kind: "unpaid", starts_on: "2026-09-07", ends_on: "2026-09-07" },
    { employee_id: "b", kind: "other", starts_on: "2026-09-08", ends_on: "2026-09-08" },
  ], months, "mon_fri", noHol);
  expect(s.other[months.findIndex((m) => m.month === "2026-09")]).toBe(2);
});
it("неделя в пятницу — до следующей пятницы, прошедшее не показываем", () => {
  const rows = [
    { employee_id: "a", kind: "vacation" as const, starts_on: "2026-10-01", ends_on: "2026-10-08" },
    { employee_id: "b", kind: "vacation" as const, starts_on: "2026-09-28", ends_on: "2026-10-01" },
    { employee_id: "c", kind: "vacation" as const, starts_on: "2026-10-09", ends_on: "2026-10-20" },
  ];
  const names = new Map([["a", "Ciobotaru"], ["b", "Drozdz"], ["c", "Plesca"]]);
  const w = weekAbsences(rows, names, [], "2026-10-02");
  expect(w.map((l) => [l.name, l.from, l.to])).toEqual([["Ciobotaru", "2026-10-02", "2026-10-08"], ["Plesca", "2026-10-09", "2026-10-09"]]);
});
it("1-е число месяца — окно от дня фирмы", () => {
  const w = weekAbsences([{ employee_id: "a", kind: "sick", starts_on: "2026-10-31", ends_on: "2026-10-31" }], new Map([["a", "X"]]), [], "2026-11-01");
  expect(w).toEqual([]);
});
it("день рождения в окне", () => {
  const w = weekAbsences([], new Map(), [{ id: "p", name: "Plesca", birth_date: "1990-10-08" }], "2026-10-05");
  expect(w).toEqual([{ employeeId: "p", name: "Plesca", kind: "birthday", from: "2026-10-08", to: "2026-10-08" }]);
});
```

- [ ] **Step 2:** `npx vitest run src/lib/dashboard/absences.test.ts` → FAIL.
- [ ] **Step 3:** Implement pure functions. Loaders: guard `employeesListRight`; `createClient()`; волной — `readAll` `leaves` (`employee_id, leave_type, starts_on, ends_on`, `.gte("ends_on", months[0].start)`), `readAll` `sick_leaves` (`employee_id, starts_on, ends_on`, `.or(\`ends_on.is.null,ends_on.gte.${months[0].start}\`)`) — для всех, кроме провайдера (раздел видят admin/hr/fleet, и всем им RLS отдаёт больничные — 116); провайдеру выборку не делать и вернуть `sick: null`; `employees` активные (`id, full_name, birth_date`, без архива). Неделя/праздники — как в карточке (`src/app/(app)/employees/[id]/page.tsx:538-544`). Неделя берёт больничные из той же выборки.
- [ ] **Step 4:** `npx vitest run src/lib/dashboard/absences.test.ts` → PASS.
- [ ] **Step 5:** Commit `feat(dashboard): дни отсутствий по месяцам и «нет на неделе»`.

---

### Task 4: Группы «Требует внимания»

**Files:**
- Create: `src/lib/dashboard/attention.ts`, `src/lib/dashboard/attention-server.ts`
- Test: `src/lib/dashboard/attention.test.ts`

**Interfaces:**
- Consumes: `Reminder`, `getReminders`, `mayReceiveVacationReminder` (`src/lib/reminders/query.ts`); `viewerCanSeeHealth` (`personal.ts`); `reminderTitle`, `reminderDetail` (`src/lib/reminders/detail.ts`); `EmployeeRoster.docList/obList` (`roster-view.tsx`).
- Produces:
  - `type AttentionGroup = { id: AttentionGroupId; severity: "red" | "yellow"; count: number; items: { label: string; href: string; note?: string }[]; href?: string; summary?: string /* сводная группа: готовый текст без имён */ }`
  - `type AttentionGroupId = "empDocs" | "onboarding" | "sickNote" | "briefing" | "vacationCarry" | "service" | "vehicleDocs" | "missingReg" | "inspection" | "extinguisher" | "damage" | "policies" | "tasks"`
  - `type AttentionRights = { health: boolean; compliance: boolean; vacationCarry: boolean; fleet: boolean; inspection: boolean; insurance: boolean }`
  - `groupReminders(reminders: Reminder[], rights: AttentionRights, section: "employees" | "fleet", locale: Locale): AttentionGroup[]` — красные сначала; `count` = число РАЗНЫХ `href` без query/hash.
  - `employeeAttentionGroups(session, roster: EmployeeRoster): Promise<AttentionGroup[]>`; `fleetAttentionGroups(session, serviceRows: { id: string; plate: string; kmLeft: number }[]): Promise<AttentionGroup[]>`.

Маппинг (спек, таблицы групп):
- employees: `empDocs` ← `roster.docList` (ключ `docExpiring`), `onboarding` ← `roster.obList` (ключ `onboardingIncomplete`) — всегда при праве на раздел; `sickNote` ← категория `sick_note` при `rights.health`; `briefing` ← `briefing` при `rights.compliance`; `vacationCarry` ← `vacation` при `rights.vacationCarry` (сводная).
- fleet: `service` ← `serviceRows` (`kmLeft ≤ 2000`, отрицательный = просрочено, красным), НЕ категория `service` движка; `vehicleDocs` ← `document` с key `vdoc-*`, кроме `vdoc-missing-reg`; `missingReg` ← `vdoc-missing-reg` (сводная); `inspection` ← `inspection` с key `inspection-*`; `extinguisher` ← `inspection` с key `fx-*`; `damage` ← `damage` при `rights.inspection`; `policies` ← `insurance` при `rights.insurance`; `tasks` ← `task`. Всё fleet — при `rights.fleet`.
- `getReminders` вызывать РОВНО как `routedReminders` (`personal.ts:62-70`), чтобы `cache()` склеил вызов с колокольчиком. `visibleReminders` и dismissals НЕ применять.

- [ ] **Step 1: Write the failing tests**

```ts
const mech: AttentionRights = { health: false, compliance: false, vacationCarry: false, fleet: true, inspection: false, insurance: false };
const rem = (category: string, key: string, href: string, severity: "red" | "yellow" = "yellow") =>
  ({ key, category, title: "T", detail: "", href, severity, actionRequired: true }) as Reminder;
it("механик: нет больничных, инструктажей, полисов", () => {
  const g = groupReminders([
    rem("sick_note", "sick-note-1", "/employees/a?leave=1#x"),
    rem("briefing", "brief-1", "/compliance-management/briefings"),
    rem("insurance", "policy-end-1", "/insurance/1"),
  ], mech, "employees", "ru");
  expect(g).toEqual([]);
});
it("огнетушитель — отдельная группа от обхода", () => {
  const g = groupReminders([rem("inspection", "inspection-v1", "/inspection/v1"), rem("inspection", "fx-v1-2026-11", "/inspection/v1")], mech, "fleet", "ru");
  expect(g.map((x) => x.id).sort()).toEqual(["extinguisher", "inspection"]);
});
it("count — разные объекты, не строки", () => {
  const g = groupReminders([rem("document", "vdoc-1", "/fleet/v1"), rem("document", "vdoc-2", "/fleet/v1"), rem("document", "vdoc-3", "/fleet/v2")], mech, "fleet", "ru");
  expect(g[0]).toMatchObject({ id: "vehicleDocs", count: 2 });
});
it("сводная «нет Zulassung» — своей группой без имён", () => {
  const g = groupReminders([rem("document", "vdoc-missing-reg", "/fleet")], mech, "fleet", "ru");
  expect(g[0].id).toBe("missingReg");
  expect(g[0].summary).toBeTruthy();
});
it("красные выше жёлтых", () => {
  const g = groupReminders([rem("task", "task-1", "/fleet/v1"), rem("inspection", "inspection-v2", "/inspection/v2", "red")], mech, "fleet", "ru");
  expect(g[0].severity).toBe("red");
});
```

- [ ] **Step 2:** `npx vitest run src/lib/dashboard/attention.test.ts` → FAIL.
- [ ] **Step 3:** Implement. Права: `health = viewerCanSeeHealth(session)`, `compliance = isAdmin(session) || hasModuleAccess(session,"compliance")`, `vacationCarry = mayReceiveVacationReminder(session)`, `fleet = fleetListRight(session)`, `inspection = isAdmin || hasModuleAccess(session,"inspection")`, `insurance = isAdmin || hasModuleAccess(session,"insurance")`. Подписи групп — новые ключи `dashAttn<Id>` (i18n:add, 6 локалей); `empDocs`/`onboarding` — существующие `docExpiring`/`onboardingIncomplete` (тот же текст, что на телефоне — нужен сторожу `qa:desktop`).
- [ ] **Step 4:** `npx vitest run src/lib/dashboard/attention.test.ts src/lib/i18n` → PASS.
- [ ] **Step 5:** Commit `feat(dashboard): группы «Требует внимания» со своим правом у каждой`.

---

### Task 5: Миграция 222 — показания на концы месяцев

**Files:**
- Create: `supabase/migrations/20261005120000_222_fleet_month_end_odometers.sql`

**Interfaces:**
- Produces: `public.fleet_month_end_odometers(p_org uuid, p_bounds timestamptz[]) returns table (bound timestamptz, vehicle_id uuid, odometer integer, recorded_at timestamptz)` — для каждой границы `b` и каждой машины организации (включая архивные) последнее показание с `recorded_at < b and voided_at is null` и его момент (нужен, чтобы отличить пропуск в показаниях от стоянки). `language sql stable security invoker`, `set search_path = public`; `revoke all … from public; grant execute … to authenticated`.

Тело (алгоритм задан здесь, чтобы шёл по индексу `vehicle_odometer_entries_org_vehicle_time_idx`):

```sql
select b.bound, v.id, e.odometer, e.recorded_at
from unnest(p_bounds) as b(bound)
cross join public.vehicles v
cross join lateral (
  select o.odometer, o.recorded_at from public.vehicle_odometer_entries o
  where o.organization_id = p_org and o.vehicle_id = v.id
    and o.voided_at is null and o.recorded_at < b.bound
  order by o.recorded_at desc limit 1
) e
where v.organization_id = p_org;
```

- [ ] **Step 1:** Скилл `new-migration` (шаблон, сверка). Написать файл.
- [ ] **Step 2:** Агент `migration-guard` на файл → без замечаний уровня блокер.
- [ ] **Step 3:** `npm run db:reset && docker restart supabase_kong_kepwise && npm run seed` → OK.
- [ ] **Step 4:** Проверка RLS и аннулирования на локальной базе (`PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres`): вставить показание с `voided_at = now()` и `odometer = 1111395` на машину сида; вызвать функцию с границей `now() + interval '1 day'` под `set local role authenticated` + `request.jwt.claims` сотрудника сида — ожидается прежнее показание, не 1111395; под JWT чужой фирмы — 0 строк. Удалить тестовую строку.
- [ ] **Step 5:** `npm run qa:grants` → зелёный.
- [ ] **Step 6:** Commit `feat(db): 222 — показания пробега на концы месяцев (функция чтения)`. В облако — владелец до пуша (порядок `new-migration`).

---

### Task 6: Пробег по месяцам

**Files:**
- Create: `src/lib/dashboard/mileage.ts`, `src/lib/dashboard/mileage-server.ts`
- Test: `src/lib/dashboard/mileage.test.ts`

**Interfaces:**
- Consumes: `trendMonths` (Task 1); RPC `fleet_month_end_odometers` (Task 5).
- Produces:
  - `type EndReading = { boundIndex: number /* 0 = начало первого месяца окна, i = конец months[i-1] */; vehicleId: string; odometer: number; recordedAt: string }`
  - `mileageSeries(readings: EndReading[], monthCount: number): { km: (number | null)[]; dataStart: string | null }` — `km[i]` в километрах; месяц без единой машины с базой — `null`.
  - `monthBounds(months: TrendMonth[], tz: string): string[]` — `monthCount + 1` границ (начало первого месяца, затем начало каждого следующего дня после `end`), ISO в UTC от полуночи пояса фирмы.
  - `loadMileageTrend(session): Promise<{ months: TrendMonth[]; km: (number|null)[]; dataStart: string | null }>` (`cache()`).

Правила (спек «Пробег»), по каждой машине:
- нет показания на границе i — месяц i (между границами i и i+1) у машины не считается;
- месяц i — **пропуск**, если показание на границе i+1 записано раньше границы i (в месяце не было ни одной точки); стоянка с новыми точками того же значения — не пропуск, это честный 0;
- пропуски копятся; первая не-пропущенная дельта делится поровну на накопленные пропуски и свой месяц; пропуски в конце окна (текущий месяц без точек) остаются 0;
- отрицательная дельта — 0; `km[i]` = сумма по машинам, `null` — если ни у одной машины месяц не считается.

- [ ] **Step 1: Write the failing tests**

```ts
// bound 0 = 2026-07-01, 1 = 08-01, 2 = 09-01, 3 = 10-01 (UTC для простоты)
const B = ["2026-07-01", "2026-08-01", "2026-09-01", "2026-10-01"];
// recordedAt — день, когда записано последнее показание до этой границы
const r = (boundIndex: number, odometer: number, recordedAt: string, vehicleId = "v1") =>
  ({ boundIndex, vehicleId, odometer, recordedAt: `${recordedAt}T12:00:00Z` });
it("обычные месяцы суммируются по машинам", () => {
  const s = mileageSeries([r(0, 1000, "2026-06-28"), r(1, 3000, "2026-07-28"), r(0, 500, "2026-06-28", "v2"), r(1, 1500, "2026-07-28", "v2")], 1);
  expect(s.km).toEqual([3000]);
});
it("машина без показания до окна в первом месяце не считается", () => {
  expect(mileageSeries([r(1, 90000, "2026-07-28")], 1).km).toEqual([null]);
});
it("пропуск в показаниях делится поровну", () => {
  // точка 28.06 = 1000, в июле и августе точек нет, 28.09 = 4000
  const s = mileageSeries([r(0, 1000, "2026-06-28"), r(1, 1000, "2026-06-28"), r(2, 1000, "2026-06-28"), r(3, 4000, "2026-09-28")], 3);
  expect(s.km).toEqual([1000, 1000, 1000]);
});
it("стоянка с точками того же значения — честный ноль, не пропуск", () => {
  const s = mileageSeries([r(0, 1000, "2026-06-28"), r(1, 1000, "2026-07-28"), r(2, 4000, "2026-08-28")], 2);
  expect(s.km).toEqual([0, 3000]);
});
it("отрицательная разница — ноль", () => {
  expect(mileageSeries([r(0, 5000, "2026-06-28"), r(1, 4000, "2026-07-28")], 1).km).toEqual([0]);
});
it("monthBounds — полночь Берлина в UTC", () => {
  const b = monthBounds(trendMonths("2026-10-05"), "Europe/Berlin");
  expect(b).toHaveLength(14);
  expect(b[0]).toBe("2025-09-30T22:00:00.000Z");
  expect(b[13]).toBe("2026-10-05T22:00:00.000Z");
});
```

- [ ] **Step 2:** `npx vitest run src/lib/dashboard/mileage.test.ts` → FAIL.
- [ ] **Step 3:** Implement. Loader: guard `fleetListRight`; `createClient().rpc("fleet_month_end_odometers", { p_org, p_bounds })`; ошибка → `throw` (блок покажет свою границу ошибки, страница жива). Полночь пояса — через `tzOffsetMinutes` (`src/lib/i18n/datetime.ts`).
- [ ] **Step 4:** `npx vitest run src/lib/dashboard/mileage.test.ts` → PASS.
- [ ] **Step 5:** Замер на `npm run seed:heavy`: вызов RPC из `psql` с `explain analyze` ≤ 150 мс. Больше — записать цифру в отчёт задачи, не оптимизировать молча.
- [ ] **Step 6:** Commit `feat(dashboard): пробег парка по месяцам`.

---

### Task 7: Сроки на 90 дней и «Свободны сегодня»

**Files:**
- Create: `src/lib/dashboard/deadlines.ts`, `src/lib/dashboard/deadlines-server.ts`
- Modify: `src/lib/fleet/fleet-view.tsx` (`FleetRoster` + поле `free`, `service`)
- Test: `src/lib/dashboard/deadlines.test.ts`, дополнить `src/lib/fleet/fleet-view` тест, если есть, иначе тест на чистую функцию `freeToday`.

**Interfaces:**
- Consumes: `policyDeadlines`/`PolicyDeadlineInput` (`src/lib/insurance/deadlines.ts`) — только как источник ДАТ, своё окно 90 дней; `SERVICE_DOC_TYPES` (`src/lib/fleet/service-doc-types.ts`); `getFxDuesByVehicle`, `fxTone`; `driverAwayText`.
- Produces:
  - `type DeadlineItem = { date: string; kind: "hu" | "registration" | "insuranceDoc" | "leasing" | "warranty" | "maintenancePackage" | "policyEnd" | "policyNotice" | "extinguisher"; vehicleId: string | null; plate: string | null; label?: string; overdue: boolean }`
  - `deadlineItems(input: { docs: { vehicle_id: string; doc_type: string; expires_on: string | null }[]; policies: PolicyDeadlineInput[] | null; fx: Map<string,string>; plates: Map<string,string>; today: string }): { items: DeadlineItem[]; policiesHidden: boolean }` — окно `today … today+90`; просроченные документы (кроме `SERVICE_DOC_TYPES`) — `overdue: true`; гарантия/пакет — только будущие в окне; машины не из `plates` (архив) — выкинуть; `policies === null` → `policiesHidden: true`.
  - `deadlineMonths(items, today): { month: string; items: DeadlineItem[] }[]` — три месяца, просроченные — в начале первого.
  - `FleetRoster.free: { id: string; plate: string; reason: string /* driverAwayText или ключ "dashNoDriver" переведённый */ }[]`; `FleetRoster.service: { id: string; plate: string; kmLeft: number }[]` (из `vehicle_health.km_until_service`, только `hasServiceBase`).
  - `loadDeadlines(session): Promise<ReturnType<typeof deadlineItems>>` (`cache()`).

- [ ] **Step 1: Write the failing tests**

```ts
const plates = new Map([["v1", "KW BL 43"], ["v2", "KW BL 75"]]);
it("истёкшая гарантия не идёт, будущая в окне — идёт", () => {
  const r = deadlineItems({ docs: [
    { vehicle_id: "v1", doc_type: "warranty", expires_on: "2024-01-01" },
    { vehicle_id: "v2", doc_type: "warranty", expires_on: "2026-11-20" },
  ], policies: [], fx: new Map(), plates, today: "2026-10-05" });
  expect(r.items.map((i) => i.vehicleId)).toEqual(["v2"]);
});
it("просроченный HU — overdue, вне окна 90 дней — нет", () => {
  const r = deadlineItems({ docs: [
    { vehicle_id: "v1", doc_type: "tuv_hu", expires_on: "2026-09-30" },
    { vehicle_id: "v2", doc_type: "tuv_hu", expires_on: "2027-03-01" },
  ], policies: [], fx: new Map(), plates, today: "2026-10-05" });
  expect(r.items).toEqual([expect.objectContaining({ vehicleId: "v1", overdue: true })]);
});
it("архивная машина не идёт", () => {
  const r = deadlineItems({ docs: [{ vehicle_id: "v9", doc_type: "tuv_hu", expires_on: "2026-10-20" }], policies: [], fx: new Map(), plates, today: "2026-10-05" });
  expect(r.items).toEqual([]);
});
it("без права на полисы — пометка", () => {
  expect(deadlineItems({ docs: [], policies: null, fx: new Map(), plates, today: "2026-10-05" }).policiesHidden).toBe(true);
});
it("третий месяц окна не пуст для полиса через 80 дней", () => {
  const policy = { /* поля PolicyDeadlineInput из src/lib/insurance/deadlines.ts */ expires_on: "2026-12-24", vehicle_id: "v1" } as PolicyDeadlineInput;
  const r = deadlineItems({ docs: [], policies: [policy], fx: new Map(), plates, today: "2026-10-05" });
  const dec = deadlineMonths(r.items, "2026-10-05").find((m) => m.month === "2026-12")!;
  expect(dec.items).toEqual([expect.objectContaining({ kind: "policyEnd", date: "2026-12-24" })]);
});
```

- [ ] **Step 2:** `npx vitest run src/lib/dashboard/deadlines.test.ts` → FAIL.
- [ ] **Step 3:** Implement. Loader: guard `fleetListRight`; волной — `readAll` `vehicle_documents` (`vehicle_id, doc_type, expires_on`, `.not("expires_on","is",null).lte("expires_on", today+90)`), `insurance_policies` только при `isAdmin || hasModuleAccess(session,"insurance")` иначе `null`, `getFxDuesByVehicle`, номера неархивных машин. В `loadFleetRoster` добавить `free` и `service` из уже прочитанных данных (без новых запросов).
- [ ] **Step 4:** `npx vitest run src/lib/dashboard/deadlines.test.ts src/lib/fleet` → PASS.
- [ ] **Step 5:** Commit `feat(dashboard): сроки на 90 дней и свободные машины`.

---

### Task 8: Компоненты дашборда

**Files:**
- Create: `src/components/dashboard/tiles.tsx`, `attention-card.tsx`, `list-card.tsx`, `trend-chart.tsx`, `deadline-strip.tsx`, `block-skeleton.tsx`
- Test: `src/components/dashboard/trend-chart.test.tsx`, `attention-card.test.tsx`

**Interfaces:**
- Consumes: типы Tasks 1–7; `niceTicks`.
- Produces (все серверные, кроме `AttentionCard`/`ListCard` — клиентские из-за «Ещё N»):
  - `DashTiles({ tiles: { label: string; n: number; href: string; pressed: boolean; tone?: string; small?: boolean }[] })` — ссылки `Link replace` с `aria-pressed` (сторож N2), текст «N label» как плитки телефона.
  - `AttentionCard({ title: string; groups: AttentionGroup[]; okText: string; moreLabel: (n: number) => string })` — 4 группы, «Ещё N» раскрывает на месте; пусто — `okText`.
  - `ListCard({ title; lines: { text: string; href?: string }[]; emptyText; limit = 6; moreLabel })`.
  - `TrendChart({ title: string; months: TrendMonth[]; series: { key: string; label: string; values: (number|null)[]; className: string }[]; stacked?: boolean; nowLabel: string; footnote?: string; locale: Locale })` — SVG `viewBox`, столбики; `null` — пустой столбик без подписи; оси `niceTicks`; подписи месяцев первого и последнего; `aria-label` с «сейчас N».
  - `DeadlineStrip({ months: ReturnType<typeof deadlineMonths>; locale; hiddenNote?: string })`.
  - `BlockSkeleton({ h: string })`.

- [ ] **Step 1: Write the failing tests** — `trend-chart.test.tsx`: рендер с `values: [null, …, 56]` → в разметке нет `0` у пустых месяцев, есть текст «сейчас 56», подписи шкалы `0 20 40 60`; stacked из трёх серий — высота стопки = сумме. `attention-card.test.tsx`: 6 групп → видно 4 и кнопка «Ещё 2»; клик — 6; пустой массив → `okText`.
- [ ] **Step 2:** `npx vitest run src/components/dashboard` → FAIL.
- [ ] **Step 3:** Implement. Стиль — карточки `rounded-2xl bg-card p-4 shadow-sm`, как текущее «Внимание» на странице. Тёмная тема — только токены.
- [ ] **Step 4:** `npx vitest run src/components/dashboard` → PASS.
- [ ] **Step 5:** Commit `feat(dashboard): плитки, внимание, списки, графики SVG, шкала сроков`.

---

### Task 9: Колонка: чипы → метка активного фильтра

**Files:**
- Modify: `src/components/personnel/employee-search-list.tsx`, `src/components/fleet/fleet-search-list.tsx`, `src/app/(app)/employees/@list/default.tsx`, `src/app/(app)/fleet/@list/default.tsx`
- Test: `src/components/personnel/employee-search-list.test.tsx` (создать или дополнить), `src/components/fleet/fleet-search-list.test.tsx`

**Interfaces:**
- Produces: новый проп обоих списков `chips?: "all" | "active"` (по умолчанию `"all"` — поведение прежнее). `"active"`: чипы не рисуются, а при активном фильтре — метка «<label> ✕» (`button`, `aria-label` = `t("clearFilter")`-подобный ключ, новый `dashClearFilter`). `filters` проп остаётся — он же список допустимых значений.
- Клик ✕: на корне (`onRoot`) — `router.replace(root)` (у автопарка — без своей оси, вторая сохраняется); вне корня — только `writeFilter(key, …)`, адрес не трогаем.

- [ ] **Step 1: Write the failing tests**

```tsx
it("chips=active: чипов нет, при фильтре — метка с крестиком", () => { /* render с filters и ?status=vacation на /employees → нет aria-pressed кнопок, есть кнопка «Отпуск ✕» */ });
it("вне корня ✕ чистит память, адрес не меняет", () => { /* pathname /employees/abc, stored "vacation" → клик ✕ → router.replace не вызван, readFilter(key) === "" */ });
it("без filters метки нет и фильтр из адреса не применяется", () => { /* как сейчас */ });
it("автопарк: ✕ стадии сохраняет ⚡", () => { /* /fleet?stage=free&fuel=electric → ✕ на стадии → replace("/fleet?fuel=electric") */ });
```

(моки `next/navigation` — как в существующем `fleet-search-list.test.tsx`.)

- [ ] **Step 2:** `npx vitest run src/components/personnel src/components/fleet` → FAIL.
- [ ] **Step 3:** Implement; в обоих `@list/default.tsx` передать `chips="active"`.
- [ ] **Step 4:** `npx vitest run src/components/personnel src/components/fleet` → PASS.
- [ ] **Step 5:** Commit `feat(layout): колонка без чипов — метка активного фильтра`.

---

### Task 10: Дашборд «Сотрудники»

**Files:**
- Create: `src/components/dashboard/employees-dashboard.tsx`
- Modify: `src/app/(app)/employees/page.tsx`

**Interfaces:**
- Consumes: Tasks 2, 3, 4, 8; `loadEmployeeRoster`.
- Produces: `EmployeesDashboard({ session, statusFilter }: { session: SessionContext; statusFilter: EmployeeStatus | null })` — серверный; разметка-корень `<div data-dash className="hidden xl:block …">`.

Раскладка (вариант B, слайд 10 колоды): заголовок «Обзор: сотрудники» + дата и «текущее депо»; плитки `доступны · в отпуске · на больничном · всего` (провайдеру без больничного + `sickProviderBlocked`); ряд: «Требует внимания» | «Нет на неделе»; ряд: «Численность» | «Дни отсутствий» (легенда отпуск/больничный/прочее, подпись «рабочие дни», «по нынешнему составу депо», у провайдера — «Больничные скрыты»). Каждый блок — свой `<Suspense fallback={<BlockSkeleton/>}>`. Ширина корня `xl:max-w-6xl`.

- [ ] **Step 1:** В `page.tsx` при `column`: старые плитки/«Внимание» оставить с `xl:hidden` (телефон без изменений), добавить `<EmployeesDashboard>` после `emptyCall`-блока, только если `!emptyCall`. Обёртку страницы при `column` — `xl:max-w-6xl` вместо `xl:max-w-3xl`.
- [ ] **Step 2:** Новые ключи через `i18n:add` (заголовки блоков, «сейчас {n}», «Ещё {n}», «Всё в порядке», «На неделе все на месте», «рабочие дни», «по нынешнему составу депо», «данные с {month}», «Больничные скрыты», виды отсутствий в строке недели, 🎂). `npx vitest run src/lib/i18n` → PASS.
- [ ] **Step 3:** `npm run lint && npx tsc --noEmit` → чисто.
- [ ] **Step 4:** Визуальная проверка (свой порт): `npm run build && PORT=3100 npm run start`; своя вкладка Playwright на `http://localhost:3100/employees`, 1440 px, светлая и тёмная тема: блоки на месте, клик по плитке «в отпуске» фильтрует колонку и показывает метку «Отпуск ✕», клик по имени открывает карточку. Скриншоты — в `.playwright-mcp/`, удалить после.
- [ ] **Step 5:** Commit `feat(employees): дашборд раздела на ПК`.

---

### Task 11: Дашборд «Автопарк»

**Files:**
- Create: `src/components/dashboard/fleet-dashboard.tsx`
- Modify: `src/app/(app)/fleet/page.tsx`

**Interfaces:**
- Consumes: Tasks 4, 6, 7, 8; `loadFleetRoster`, `fleetStageCounts`.
- Produces: `FleetDashboard({ session, stageFilter, electricOnly })`, корень `data-dash`, `hidden xl:block`.

Раскладка (слайд 12): плитки — 5 стадий `VEHICLE_STAGE_FILTERS` (+ ⚡ маленькой, только при `electricCount > 0`), ссылки строятся тем же `buildHref` (две оси), числа — `fleetStageCounts(cards, electricOnly)`; провайдеру `fleetSickHiddenProvider`; ряд: «Требует внимания» | «Свободны сегодня» (`roster.free`, «Все машины в работе»); ряд: «Пробег, тыс. км» (подпись текущего месяца «<месяц>, по <день>») | «Сроки на 90 дней» (`DeadlineStrip`, «Полисы скрыты: нет права»).

- [ ] **Step 1:** Встроить в `page.tsx` как в Task 10 (старые плитки — `xl:hidden` уже стоят; `xl:max-w-6xl`). Вынести `buildHref` в функцию модуля, чтобы его брал и дашборд.
- [ ] **Step 2:** Ключи через `i18n:add`; `npx vitest run src/lib/i18n` → PASS.
- [ ] **Step 3:** `npm run lint && npx tsc --noEmit` → чисто.
- [ ] **Step 4:** Визуальная проверка как в Task 10 на `/fleet`: ⚡ + стадия комбинируются, числа плиток = числам при ⚡, шкала сроков без UVV.
- [ ] **Step 5:** Commit `feat(fleet): дашборд раздела на ПК`.

---

### Task 12: Сторож `qa:desktop` — узкое исключение

**Files:**
- Modify: `scripts/qa-desktop.mjs`

**Interfaces:**
- Produces: нормализация N6: на ПК второй снимок с `[data-dash]` скрытым; «только ПК: строка/элемент» считаются по снимку БЕЗ дашборда, «только телефон: …» — по полному снимку ПК (всё телефонное обязано быть на ПК, в т. ч. найтись в дашборде).

- [ ] **Step 1:** Implement N6 по образцу N3 (`collect(page, exclude, { dash: "hide" })`), описать в шапке файла рядом с N3.
- [ ] **Step 2:** Прод-сборка на :3100 (`npm run build`, перезапуск — скилл `local-stack`), `npm run qa:desktop` → 0 расхождений, проход пустой фирмы и IMP01 — как раньше. Если расходится строка телефона «Документы истекают (N): …» — привести текст группы в дашборде к телефонному, не расширять исключение.
- [ ] **Step 3:** Commit `test(qa): qa:desktop — дашборд ПК вне «только ПК», телефонное обязано быть`.

---

### Task 13: Три момента под разными правами

**Files:** без новых файлов, кроме найденных фиксов.

- [ ] **Step 1:** На прод-сборке :3100 пройти `/employees` и `/fleet` под аккаунтами сида: кадровик (hr без compliance), механик (fleet без hr/insurance), админ, провайдер (платформенный), пустая фирма (`empty@kepwise.local`), диспетчер/бригадир (раздела нет → переход на свой раздел, дашборда нет). Каждый случай сверить со спеком (таблицы групп, «скрыты» подписи).
- [ ] **Step 2:** `npm run seed:heavy` → `npm run qa:timing` на `/employees` и `/fleet`: TTFB в пределах ориентира 130–180 мс (блоки стримятся). Время блока трендов из лога сервера ≤ 250 мс; больше — записать цифру в отчёт (ночной снимок — отдельной задачей, вне релиза).
- [ ] **Step 3:** Агент `integration-seams` на ветку → исправить находки.
- [ ] **Step 4:** Commit фиксов `fix(dashboard): …` по каждой находке.

---

### Task 14: Справочник ассистента, «Что нового», журнал

**Files:**
- Modify: `src/lib/assistant/app-guide.ts`, `src/lib/i18n/messages.ts` (`whatsNew*`), `src/lib/whats-new.ts`, `CHANGELOG.md`

- [ ] **Step 1:** `app-guide.ts`: что показывает дашборд каждого раздела на ПК, откуда цифры (численность — по списку, не по договору; отсутствия — рабочие дни; пробег — по журналу без аннулированных; сроки — 90 дней, UVV у машин нет), кто что видит, что чипы под поиском заменены плитками и меткой «✕».
- [ ] **Step 2:** Скилл `whats-new`: версия `v0.57.0`, пункты про дашборды и фильтр плиткой; `WHATS_NEW_VERSION = "0.57.0"`.
- [ ] **Step 3:** `npx vitest run src/lib/whats-new.test.ts src/lib/assistant src/lib/i18n` → PASS; `npm run lint && npm run test:run && npm run build` → зелёное.
- [ ] **Step 4:** Commit `docs: v0.57.0 — дашборды на ПК: справочник, «Что нового», журнал`. Пуш — только по команде владельца, после того как он применит 222 в облаке и `qa:cloud` её подтвердит.
