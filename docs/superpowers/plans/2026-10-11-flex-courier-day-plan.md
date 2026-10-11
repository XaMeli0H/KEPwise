# Курьеры FLEX: план дня и месячный лист — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Вкладка «День» в `/tourenplanung` — план дня курьеров FLEX с одной формой назначения; во вкладке «Лист» — месячный лист курьеры × дни с выгрузкой PDF и Excel.

**Architecture:** Одна append-only таблица `courier_day_entries` (как `tour_plan_entries`, 135). Состояние курьера в день не хранится: чистый TS (`courier.ts`) складывает доску (`buildBoard`), отсутствия и записи дня; месяц (`courier-month.ts`) строится из тех же дней. Доска, `loadPeriod` и `loadTourDays` не меняются — на них стоит аудит топлива.

**Tech Stack:** Next.js App Router (перед кодом читать `node_modules/next/dist/docs/`), Supabase/PostgREST + plpgsql, Vitest + Testing Library (`npm run test:run`), Tailwind, ExcelJS, тот же PDF-рендер, что в `src/lib/reports/render/pdf.tsx`.

**Spec:** `docs/superpowers/specs/2026-10-11-flex-courier-day-plan-design.md` (читать целиком; § ниже — на него).

## Global Constraints

- Ветка `XaMeli0H/flex`, не переименовывать. Коммиты локально, **списком файлов** (без `git add -A`), **не пушить**. Сообщение коммита заканчивать `Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>`.
- Миграция — `supabase/migrations/20261011120000_245_courier_day_entries.sql`. Перед созданием: `git fetch origin && ls supabase/migrations | tail -1` и по каждой ветке из `git branch -r`. 246–249 заняты Веркштатом, 250+ — топливом. Старые миграции не редактировать (хук).
- **Не трогать:** `src/app/(app)/fuel/**`, `src/app/(app)/cards/page.tsx`, `src/lib/fuel/**`, `src/lib/fuel-audit/**`, `src/lib/actions/fuel*.ts`, `src/components/fuel*/**`, `src/app/api/fuel/**`, `src/lib/cards/**`, `src/app/(app)/workshop/**`, `src/app/(app)/maintenance/**`, `src/lib/workshop/**`, `src/lib/maintenance/**`, `src/lib/actions/{maintenance,workshop,service-plan}.ts`, `src/components/{workshop,maintenance}/**`. Нужна правка там — остановиться и сказать владельцу.
- **Не менять сигнатуры и поведение:** `buildBoard`, `loadPeriod`, `loadWeek`, `loadTourDays`, `addDays`, `isGone`, `notStarted` — только добавлять рядом. Вызовы `recomputeFindingsQuietly` в `tourenplanung.ts` не трогать.
- Общие файлы (`messages.ts`, `app-guide.ts`, `qa/map.json`, `src/types/database.ts`, `src/lib/demo/seed.ts`, `scripts/seed-pilot.ts`) — только дописывать свой кусок.
- **Локальная база общая на три сессии.** `npm run db:reset` не запускать. Миграцию накатывать поверх: `psql` по адресу из скилла `local-stack`. Dev-сервер — не на 3000 (занят), порт сверить перед запуском.
- Ошибки server action — `new ActionError("код")`; на клиенте `errorCode(e)`. Даты — `todayIn(tz)` / `localToday()`. Выборки растущих таблиц — `readAll` с `.order()` и `.range()`. `.delete()` — с `.select("id")`.
- i18n: каждый ключ — `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`; тон «ты»; термины по `docs/i18n-glossary.md`. Ниже даны DE и RU — остальные четыре локали переводить по смыслу.
- Подписи в PDF и Excel — немецкие во всех локалях (файл уходит наружу), как у недельного листа.
- Значения из спека: заметка ≤ 500 знаков; своё название места ≤ 60; дней за один вызов 1–7; подсказки мест — 12 месяцев; коды `DEP`, `U`, `UU`, `FR`, `K`, `A`, `—`; помощь — `<номер>+`; несколько туров — `<номер>*`.
- UI-задачи заканчиваются реальной проверкой глазами (скриншот в `.context/`, потом удалить) под обычным сотрудником с правом `scheduling: edit`, не под админом.

## Review Focus

1. Курьера поставили на тур в «Турах» уже после назначения в другое депо — в отчёт идёт тур, запись остаётся видимой с «убрать», а не теряется молча (тест в Task 2).
2. Воскресенье, суббота при пятидневке, праздник: запись в такой день показывается, пустой день не «не заполнено», Stammfahrer в такой день не «ведёт» (тесты в Task 2 и Task 3).
3. Названия мест «Depot Köln», «Köln Süd», «Kölner Hof» — три разных сокращения, ни одно не `DEP` (тест в Task 3).
4. Два диспетчера сохраняют один день одновременно или двойное нажатие «Сохранить» — одна живая строка, наружу не выходит 23505 (проверка SQL в Task 1, тест в Task 5).
5. Отпуск на день, где отпуск уже есть, — отказ `leaveOverlap`, прежнее назначение дня не снято (тест в Task 5).

---

### Task 1: Миграция 245 и типы

**Files:**
- Create: `supabase/migrations/20261011120000_245_courier_day_entries.sql`
- Modify: `src/types/database.ts` (после `TourPlanEntry`)

**Interfaces — Produces:**
- Таблица `courier_day_entries`: `id, organization_id, plan_date date, employee_id, kind text, tour_id uuid null, place_org_id uuid null, label text not null default '', note text not null default '', created_by, created_at, removed_by, removed_at`.
- `set_courier_days(p_org uuid, p_employee uuid, p_dates date[], p_kind text, p_tour uuid, p_place_org uuid, p_label text, p_note text) returns integer` — security invoker; `p_kind is null` = только снять. Возвращает число вставленных строк.
- `move_employee_to_location` — та же сигнатура и тот же ответ, что в 232.
- Типы: `CourierDayKind = "tour_help" | "own_depot" | "other_place" | "frei" | "note"`; `CourierDayEntry` с полями таблицы (`label: string`, `note: string`).

- [ ] **Step 1: Сверить номер.** `git fetch origin && for b in $(git branch -r | grep -v HEAD); do git ls-tree -r --name-only $b supabase/migrations | tail -1; done`. Ожидание: выше 244 ничего нет. Есть 245 — взять следующий свободный вне 246–249 и поправить имя файла во всём плане.

- [ ] **Step 2: Написать миграцию.** Образец построчно — `20260913220000_135_tour_plan_entries.sql`. Шапка-комментарий по шаблону `.claude/skills/new-migration/template.sql` (зачем, решение, модуль `scheduling`). `begin; … commit;`. Решения:
  - `organization_id … on delete cascade`; `employee_id → employees on delete cascade`; `tour_id → tours on delete set null`; `place_org_id → organizations on delete set null`; `created_by`, `removed_by → auth.users on delete set null`.
  - Check: `kind in ('tour_help','own_depot','other_place','frei','note')`; `char_length(note) <= 500`; `char_length(label) <= 60`; `kind not in ('tour_help','own_depot','other_place') or label <> ''`; `kind <> 'note' or note <> ''`.
  - Индексы: `(organization_id, plan_date)`; уникальный `(organization_id, plan_date, employee_id) where removed_at is null`.
  - Триггер update «только отмена» — копия `tour_plan_entries_only_remove`: пропуск обнуления из FK-действия (`pg_trigger_depth() > 1`) для `tour_id`, `place_org_id`, `created_by`, `removed_by`; смена `organization_id` только под `kepwise.move`; `removed_by := auth.uid()`.
  - Триггер insert: `created_by := auth.uid()`; сотрудник той же локации; у `tour_help` `tour_id` обязателен и тур той же локации; у `own_depot` `place_org_id := new.organization_id`; у `other_place` с `place_org_id` — локация той же компании (`coalesce(parent_id, id)` совпадает) и не своя.
  - RLS: три политики как в 135 (select — участник с `scheduling` или админ; insert и update — `current_user_can_edit_module(organization_id, 'scheduling')`). `revoke delete on … from authenticated, anon`.
  - `set_courier_days`: `array_length(p_dates,1)` вне 1..7 → `raise exception 'bad_input'`; снять живые строки `(p_org, p_employee, any(p_dates))`; при `p_kind is not null` вставить по строке на дату. `revoke all … from public, anon; grant execute … to authenticated`.
  - `move_employee_to_location`: `create or replace` — тело скопировать из `20261007120000_232_worktime.sql:2166-2298` без изменений и добавить в блок под `kepwise.move` рядом с `worktime_*`: `update public.courier_day_entries set organization_id = p_target where employee_id = p_employee;`. Перед копированием `grep -ln "function public.move_employee_to_location" supabase/migrations/*.sql | tail -1` — если последняя редакция уже не 232, копировать из неё.

- [ ] **Step 3: Агент `migration-guard`** на файл (мультиарендность, RLS, append-only). Находки исправить.

- [ ] **Step 4: Накатить локально поверх** (без `db:reset`) и проверить руками в psql: вторая живая строка на тот же день → 23505; `update … set note` → отказ триггера; `update … set removed_at = now()` → проходит; `select set_courier_days(...)` дважды подряд с одними аргументами → одна живая строка, вторая в истории (Review Focus 4).

- [ ] **Step 5: Типы** в `src/types/database.ts`; `npx tsc --noEmit` — чисто.

- [ ] **Step 6:** `npm run qa:grants && npm run qa:rls` — зелёные. Commit: `feat(tourenplanung): миграция 245 — дни курьеров FLEX`.

Текст миграции владельцу и запрос-проверка — в самом конце (Task 11), одной передачей.

---

### Task 2: Состояние курьера в день (чистая логика)

**Files:**
- Create: `src/lib/tourenplanung/courier.ts`, `src/lib/tourenplanung/courier.test.ts`

**Interfaces:**
- Consumes: `Board`, `BoardEmployee`, `BoardLeave`, `Absence`, `absenceOn`, `isGone`, `notStarted` из `./board`; `CourierDayEntry` из Task 1.
- Produces:

```ts
export type CourierState =
  | { kind: "outside" }                       // ещё не вышел / уже ушёл
  | { kind: "absent"; absence: Absence }
  | { kind: "drives"; tours: { tour_id: string; tour_number: string }[] }
  | { kind: "rides_with"; driver_name: string; tours: { tour_id: string; tour_number: string }[] }
  | { kind: "tour_help"; tour_id: string | null; tour_number: string; no_driver: boolean }
  | { kind: "own_depot" }
  | { kind: "other_place"; label: string }
  | { kind: "frei" }
  | { kind: "unassigned" };

export interface CourierDay {
  employee_id: string;
  name: string;
  date: string;
  is_flex: boolean;
  state: CourierState;
  /** Живая запись дня, включая «только заметка». */
  entry: CourierDayEntry | null;
  /** Запись места есть, но в отчёт идёт не она: человек ведёт тур, едет с водителем или отсутствует. */
  shadowed: boolean;
  note: string;
}

export interface CourierInput {
  board: Board;                    // buildBoard по тем же датам
  employees: BoardEmployee[];      // все сотрудники локации, не только водители
  absences: BoardLeave[];
  entries: CourierDayEntry[];      // только живые
  workdays: ReadonlySet<string>;   // рабочие дни фирмы среди дат
  orgId: string;
  tz: string | null;
}

export function workdaySet(dates: string[], week: VacationWeek, holidays: ReadonlyMap<string, unknown>): Set<string>;
export function courierDays(input: CourierInput): CourierDay[];   // по всем датам board.days, только курьеры
export function dayList(days: CourierDay[], date: string): {
  unassigned: CourierDay[]; assigned: CourierDay[]; absent: CourierDay[]; exFlex: CourierDay[];
};
export function consecutiveRuns(dates: string[]): string[][];     // подряд идущие календарные дни
/** Кто ведёт тур в день, тем же правилом, что «drives»: tour_id → дата → имена. Форма по нему закрывает «помогает». */
export function tourDriversByDate(board: Board, workdays: ReadonlySet<string>): Record<string, Record<string, string[]>>;
```

Правила (§ 3.1, § 3.2), которые сигнатура не определяет:
- Курьер = `is_flex` **или** есть живая запись на любую из дат.
- «Ведёт» — из `board.tours[*].cells[*].people`, где `!absent && !gone && !displaced`; человек с `kind === "stamm"` считается только если дата в `workdays`.
- «Едет с» — строка человека в `board.people` с клеткой `intern_ok`; туры — туры его водителя в этот день.
- Приоритет: outside → absent → drives → rides_with → запись (`tour_help`/`own_depot`/`other_place`/`frei`) → unassigned. Запись `note` состояния не меняет.
- `own_depot` с `place_org_id !== orgId` (человека перевели) → `other_place` с `label` записи.
- `tour_help.tour_number` — живой номер из доски, если тур на ней есть, иначе `entry.label`; `no_driver` — на туре в этот день никто не «ведёт».
- `dayList`: `exFlex` — не FLEX с живой записью; `outside` в списки не попадает; `absent` — и FLEX, и не FLEX.
- `workdaySet`: не воскресенье, не суббота при `mon_fri`, нет в `holidays`.

- [ ] **Step 1: Тесты** (фабрики `emp`, `tour`, `entry` взять по образцу `board.test.ts`; доску строить настоящим `buildBoard`). Имена и что утверждают:
  - `FLEX без записи — unassigned; не FLEX без записи — нет в списке`
  - `FLEX без галочки водителя, закреплённый за туром, — drives` (в `board.people` его нет)
  - `замена на чужом туре — drives; вытесненный Stammfahrer — unassigned`
  - `Stammfahrer в воскресенье не drives; запись flex в воскресенье — drives` (Review Focus 2)
  - `поставлен на тур после назначения в депо Köln — state drives, shadowed true, entry остался` (Review Focus 1)
  - `заболел после назначения — absent, shadowed true`
  - `FLEX-стажёр с живой парой — rides_with и туры водителя`
  - `tour_help: водитель тура в отпуске — no_driver true`
  - `own_depot с чужим place_org_id — other_place с label`
  - `запись note — состояние unassigned, note заполнен`
  - `человек ушёл 15-го — 16-е outside и не в dayList`
  - `снята галочка FLEX, запись есть — dayList.exFlex`
  - `consecutiveRuns(["2026-10-12","2026-10-13","2026-10-15"])` → `[["2026-10-12","2026-10-13"],["2026-10-15"]]`
  - `workdaySet: суббота при mon_fri не рабочая, при mon_sat рабочая; праздник не рабочий`
  - `tourDriversByDate: тур с заболевшим водителем без замены — пустой список на этот день; с заменой — имя замены`
- [ ] **Step 2:** `npx vitest run src/lib/tourenplanung/courier.test.ts` — падают (модуля нет).
- [ ] **Step 3:** Реализовать `courier.ts`.
- [ ] **Step 4:** Тот же запуск — зелёный; `npx tsc --noEmit`.
- [ ] **Step 5:** Commit `feat(tourenplanung): состояние курьера FLEX в день`.

---

### Task 3: Таблица месяца (чистая логика)

**Files:**
- Create: `src/lib/tourenplanung/courier-month.ts`, `src/lib/tourenplanung/courier-month.test.ts`

**Interfaces:**
- Consumes: `CourierDay`, `CourierState` из Task 2.
- Produces:

```ts
export type MonthCellKind = "drives" | "help" | "place" | "own" | "U" | "UU" | "FR" | "K" | "A" | "unfilled" | "blank";
export interface MonthCell { date: string; kind: MonthCellKind; code: string; note: boolean }
export interface MonthRow { employee_id: string; name: string; cells: MonthCell[]; unfilled: number }
export interface CourierMonth {
  days: { date: string; workday: boolean }[];
  rows: MonthRow[];
  /** Только сокращения мест этого месяца: код → полное название. */
  legend: { code: string; label: string }[];
  unfilled: number;
  trackingFrom: string | null;
  /** Лист «по дням» и список заметок экрана: по дате, затем по имени. */
  details: { date: string; name: string; where: string; note: string }[];
}
export function placeCodes(labels: string[]): Map<string, string>;
export function buildCourierMonth(days: CourierDay[], opts: {
  dates: string[]; workdays: ReadonlySet<string>; today: string;
  trackingFrom: string | null;
  /** Файл наружу: K → A, заметки дней отсутствия не идут. */
  external: boolean;
  /** Слова для колонки «где был» (экран — по локали, файл — немецкие). */
  where: (s: CourierState) => string;
}): CourierMonth;
```

Правила (§ 6.3, § 6.4):
- Коды: drives один тур — номер; несколько — `<первый>*`; `tour_help` и `rides_with` — `<номер>+`; `own_depot` — `DEP`; `other_place` — из `placeCodes`; отсутствие: `vacation` → `U`, `unpaid` → `UU`, `sick` → `K` (при `external` → `A`), `other` → `A`; `frei` → `FR`.
- `unassigned` → `unfilled` («—») только если: `is_flex`, дата в `workdays`, дата ≤ `today`, `trackingFrom` задан и дата ≥ `trackingFrom`. Иначе `blank` (код пустой). `outside` → `blank`.
- `placeCodes`: убрать ведущее слово `Depot` / `Депо` / `Standort` (без регистра); первые 3 буквы-цифры остатка в верхнем регистре; результат `DEP` или занятый код → первые 2 знака + цифра `2`, `3`, …; порядок — по алфавиту названий, результат детерминирован.
- `note` у клетки — у дня есть непустая заметка; при `external` у дней отсутствия `note: false` и в `details` текст заметки пустой.
- `details` — строка на каждый день курьера, кроме `blank`.
- Строки — по имени.

- [ ] **Step 1: Тесты:**
  - `placeCodes(["Depot Köln","Köln Süd","Kölner Hof"])` → `KÖL`, `KÖ2`, `KÖ3`; `placeCodes(["Depot"])` не даёт `DEP` (Review Focus 3)
  - `коды: drives "6405"; два тура "6405*"; помощь "6405+"; rides_with "6405+"; DEP; U; UU; FR`
  - `больничный: external false → K, external true → A`
  - `unfilled считается только у FLEX, в рабочий день, не в будущем, не раньше trackingFrom` — четыре отдельных утверждения, по одному на условие
  - `trackingFrom null — ни одной unfilled`
  - `суббота при пятидневке: с записью own_depot — DEP, без записи — blank` (Review Focus 2)
  - `external: заметка дня отсутствия не попадает в details и не ставит точку`
  - `legend содержит только места, встретившиеся в месяце`
- [ ] **Step 2:** запуск — падают. **Step 3:** реализовать. **Step 4:** зелёный + `tsc`.
- [ ] **Step 5:** Commit `feat(tourenplanung): месячная таблица курьеров`.

---

### Task 4: Загрузка

**Files:**
- Create: `src/lib/tourenplanung/courier-load.ts` (`import "server-only"`), `src/lib/tourenplanung/courier-load.test.ts`

**Interfaces:**
- Consumes: `loadPeriod`, `buildBoard`, `courierDays`, `workdaySet`, `holidaysBetween`, `readAll`, `createAdminClient`.
- Produces:

```ts
export interface CourierPeriod {
  days: CourierDay[];
  board: Board;
  earlier: TourPlanEntry[];
  workdays: Set<string>;
  /** День первой записи дня курьера в локации (живой или снятой); null — записей не было. */
  trackingFrom: string | null;
}
export async function loadCourierPeriod(
  supabase: Db, org: { id: string; timezone: string }, dates: string[], today: string,
  opts: { week: VacationWeek; state: FederalState | null; hideSick?: boolean },
): Promise<CourierPeriod>;
/** Есть ли в локации хоть один FLEX или хоть одна запись дня курьера. */
export async function hasCouriers(supabase: Db, orgId: string): Promise<boolean>;
/** Локации компании, кроме своей. Сервисным ключом — звать только после гарда. */
export async function firmLocations(session: OrgSessionContext): Promise<{ id: string; name: string }[]>;
/** Свои названия мест из живых записей за 12 месяцев до today, по алфавиту, без повторов. */
export async function placeSuggestions(supabase: Db, orgId: string, today: string): Promise<string[]>;
```

Решения:
- `loadCourierPeriod`: `loadPeriod(..., { tz })` и записи `courier_day_entries` (`removed_at is null`, по диапазону дат, `readAll` с `.order("plan_date").order("id")`) — одной волной `Promise.all`; `trackingFrom` — `select plan_date … order by plan_date limit 1` без фильтра `removed_at`. `hideSick` убирает из `absences` причину `sick` до расчёта (второй замок для платформенного аккаунта, как в `export/route.ts:41`).
- `firmLocations`: имя локации — тем же правилом, что `depotsFor`/`depotLabel` в `src/lib/auth/active-org.ts` (головная без имени — подпись «основная» берёт вызывающий). Компания — `session.company?.id ?? session.organization.id`.
- Запросы независимы — волной, не ступенями.

- [ ] **Step 1: Тест** — сторож `src/lib/qa/unbounded-select.test.ts` должен остаться зелёным; в `courier-load.test.ts` — статическая проверка исходника по образцу `board.test.ts:419-424`: файл содержит `import "server-only"`, выборка `courier_day_entries` идёт через `readAll`, `firmLocations` использует `createAdminClient`.
- [ ] **Step 2:** реализовать. **Step 3:** `npm run test:run -- src/lib/tourenplanung src/lib/qa` — зелёные; `tsc`.
- [ ] **Step 4:** Commit `feat(tourenplanung): загрузка дней курьеров`.

---

### Task 5: Server actions, отпуск из формы, обезличивание

**Files:**
- Create: `src/lib/tourenplanung/require-server.ts`, `src/lib/actions/courier-plan.ts`, `src/lib/actions/courier-plan.test.ts`, `src/lib/scheduling/leave-create-server.ts`
- Modify: `src/lib/actions/tourenplanung.ts` (гард импортируется из `require-server.ts`; больше ничего), `src/lib/actions/scheduling.ts` (`addLeave` зовёт общий хелпер), `src/lib/actions/employee-data.ts` (ветка обезличивания ~`:440-460`, выгрузка ~`:190-205`)

**Interfaces:**
- Consumes: `set_courier_days` (Task 1), `firmLocations` (Task 4), `consecutiveRuns` (Task 2), `isGone`, `notStarted`.
- Produces:

```ts
// require-server.ts
export async function requirePlanEdit(): Promise<OrgSessionContext>;   // scheduling: edit, иначе refuseEdit

// leave-create-server.ts
export async function createLeaveRow(supabase: Db, session: OrgSessionContext, input: {
  employee_id: string; leave_type: LeaveType; starts_on: string; ends_on: string;
  status: LeaveStatus; note: string; source?: "courier_plan";
}): Promise<string>;   // id; проверка пересечения (leaveOverlap), вставка, recordAuditEvent с payload.source

// courier-plan.ts ("use server")
export interface CourierRestore { date: string; kind: CourierDayKind; tourId: string | null; placeOrgId: string | null; label: string; note: string }
export async function setCourierDays(input: {
  employeeId: string; dates: string[];
  kind: CourierDayKind; tourId?: string | null;
  placeOrgId?: string | null; placeLabel?: string; note?: string;
}): Promise<void>;
export async function removeCourierDays(input: { employeeId: string; dates: string[] }): Promise<void>;
export async function setCourierLeave(input: {
  employeeId: string; dates: string[]; leaveType: "vacation" | "unpaid"; note?: string;
}): Promise<{ leaveIds: string[]; restore: CourierRestore[] }>;
export async function undoCourierLeave(input: { employeeId: string; leaveIds: string[]; restore: CourierRestore[] }): Promise<void>;
```

Решения:
- Все четыре действия: `requirePlanEdit()`, `assertOwned(employees)`, даты — ISO, 1–7, без повторов; `revalidatePath("/tourenplanung")`. `recomputeFindingsQuietly` **не** вызывается (§ 4).
- `setCourierDays`: дни, где человек `isGone`/`notStarted`, отбрасываются; не осталось ни одного — `errNotWorkingThen`. Подпись считает сервер, из запроса не берётся: `tour_help` — `assertOwned(tours)`, тур активен, `label = tour_number`; `own_depot` — `placeOrgId = orgId`, `label` = имя своей локации; `other_place` с `placeOrgId` — id обязан быть в `firmLocations(session)`, `label` = его имя; без `placeOrgId` — `placeLabel.trim()` длиной 1–60, иначе `errPlaceEmpty`. `note` обрезать пробелы, > 500 — `errNoteTooLong`; `kind: "note"` с пустой заметкой — это `removeCourierDays`.
- `removeCourierDays`: `set_courier_days` с `p_kind => null`.
- `setCourierLeave`: любая дата < `todayIn(tz)` → `errLeavePastHere`. Порядок: сначала `createLeaveRow` по каждому отрезку `consecutiveRuns` со `status: "approved"`, `source: "courier_plan"` (отказ `leaveOverlap` прерывает до любых изменений — Review Focus 5); затем прочитать живые записи этих дней в `restore`, снять их; непустая `note` — записать `kind: "note"` на эти дни. `revalidatePath("/scheduling")` тоже.
- `undoCourierLeave`: удалить отпуска по id (`.delete().eq("organization_id").eq("employee_id").in("id").select("id")`; ноль строк — `errNoRightsHere`), затем вернуть `restore` через `set_courier_days`.
- `employee-data.ts`: в ветке `anonymized` — `admin.from("courier_day_entries").delete().eq("employee_id").eq("organization_id").select("id")`, ошибку не глотать (образец — блок `employee_hr_health` рядом); в выгрузку по ст. 15 добавить `courierDays` (все строки человека, включая снятые).

- [ ] **Step 1: Тесты** в `courier-plan.test.ts` (мок Supabase и сессии — по образцу соседних `src/lib/actions/*.test.ts`; если у действий `tourenplanung.ts` тестов с моком нет, взять образец из `worktime.ts`-тестов):
  - `без права scheduling: edit — отказ, ни одного запроса записи`
  - `tour_help: label берётся из тура, а не из запроса`
  - `other_place: placeOrgId не из фирмы — отказ`
  - `other_place: пустое название — errPlaceEmpty; 61 знак — отказ`
  - `заметка 501 знак — errNoteTooLong`
  - `повторный вызов с теми же аргументами не бросает` (Review Focus 4)
  - `setCourierLeave: вчерашняя дата — errLeavePastHere`
  - `setCourierLeave: leaveOverlap — set_courier_days не вызывался` (Review Focus 5)
  - `setCourierLeave: пн, вт, чт — два вызова createLeaveRow`
  - `undoCourierLeave: возвращает restore теми же kind/label/note`
  - `ни одно действие не вызывает recomputeFindingsQuietly` (статическая проверка исходника)
- [ ] **Step 2:** падают. **Step 3:** реализовать. **Step 4:** `npm run test:run` — зелёный весь (сторожа `action-error`, `delete-result`, `utc-dates`, `unbounded-select`); `tsc`.
- [ ] **Step 5:** `npm run qa:map` — новые действия с гардом `requirePlanEdit` появились в `qa/map.json`.
- [ ] **Step 6:** Commit `feat(tourenplanung): действия плана курьеров, отпуск из формы`.

---

### Task 6: Страница — календарный день, ссылки, пустые состояния

**Files:**
- Modify: `src/lib/tourenplanung/week.ts` (+ тест в `week-label.test.ts` или новый `week.test.ts`), `src/app/(app)/tourenplanung/page.tsx`, `src/components/tourenplanung/board-view.tsx` (удалить `DayView`, вид `"day"` доска больше не рисует; `ToursView` получает подсветку колонки; `PlanSheet` — подсказку «вчера ездил»), `src/components/tourenplanung/pair-card.tsx:67`, `src/lib/tourenplanung/board.test.ts:419-424`, `src/components/tourenplanung/board-view.test.tsx:278-285`
- Create: `src/lib/tourenplanung/flex-hint.ts`, `src/lib/tourenplanung/flex-hint.test.ts`

**Interfaces:**
- Consumes: `hasCouriers`, `loadCourierPeriod` (Task 4).
- Produces:

```ts
// week.ts
/** `date=` вкладки «День»: любая корректная ISO-дата, иначе сегодня. */
export function resolveCalendarDay(param: string | undefined, today: string): string;
/** Семь календарных дней недели, пн–вс. */
export function calendarWeek(monday: string): string[];
// flex-hint.ts
/** Кто последним ездил flex-тур до этого дня: в показанной неделе или в трёх днях до неё. */
export function lastFlexDriver(board: Board, earlier: TourPlanEntry[], tourId: string, dayIdx: number): string | null;
```

Решения (§ 3.4, § 3.5, § 3.6):
- Адрес: `view=day&date=YYYY-MM-DD`; неделя страницы для «Дня» = `mondayOf(date)`, параметр `week` в этом виде игнорируется. Стрелки дня: `addDays(date, ±1)`.
- Данные «Дня»: `loadCourierPeriod` по `calendarWeek(mondayOf(date))`; доска остальных видов — как сейчас. Обе загрузки и `hasCouriers` — одной волной.
- Ссылки: счётчики дней → `view=tours&date=<день>` (колонка подсвечена `ring-1 ring-accent`); счётчик стажёров и `pair-card.tsx:67` → `view=people`; «Сегодня» → `view=day&date=<today>`, а при `!hasCouriers` → `view=tours` текущей недели.
- Заглушка «туров нет» (`board.tours.length === 0`) — только для `tours`, `people` и недельного листа; «День» и месячный лист рисуются всегда.
- `lastFlexDriver` — тело перенести из `board-view.tsx:308-316` как есть; в `PlanSheet` у цели-тура с клеткой `flex` — строка `tpYesterday` под заголовком. В `PlanSheet` пробросить `earlier`.
- Тест `board.test.ts` «счётчик ссылкой в „День“» переписать на `view: "people"`; тест `board-view.test.tsx` — ссылка `&view=people`.

- [ ] **Step 1: Тесты:** `resolveCalendarDay("2026-10-17", today)` (суббота) → та же дата; мусор → `today`; `calendarWeek("2026-10-12")` → 7 дат, последняя `2026-10-18`; `lastFlexDriver` — три случая из прежнего поведения (в неделе; до недели из `earlier`; никого → `null`); правка двух существующих тестов.
- [ ] **Step 2:** падают. **Step 3:** реализовать; на месте вида «День» временно вывести число курьеров дня (компонент — Task 7).
- [ ] **Step 4:** `npm run test:run` — зелёный; `tsc`; `npm run lint`.
- [ ] **Step 5:** Commit `feat(tourenplanung): «День» по календарю, ссылки и пустые состояния`.

---

### Task 7: Экран «День» и форма назначения

**Files:**
- Create: `src/components/tourenplanung/courier-day.tsx`, `src/components/tourenplanung/courier-sheet.tsx`, `src/components/tourenplanung/courier-day.test.tsx`
- Modify: `src/app/(app)/tourenplanung/page.tsx`

**Interfaces:**
- Consumes: `CourierDay`, `dayList`, `tourDriversByDate` (Task 2 — страница считает им `tours[].driversByDate`); действия Task 5; `firmLocations`, `placeSuggestions` (Task 4); `loadVacationLedgers` и чистый расчёт остатка из `src/lib/scheduling/vacation-ledger.ts`.
- Produces:

```tsx
export interface CourierDayProps {
  days: CourierDay[];                 // вся календарная неделя
  date: string; weekDates: string[]; workdays: string[]; today: string;
  holes: number;                      // дыры по турам в этот день
  tours: { id: string; tour_number: string; zone: string | null; driversByDate: Record<string, string[]> }[];
  locations: { id: string; name: string }[];
  suggestions: string[];
  /** Остаток отпуска за текущий год; null — лимит не задан; ключа нет — не считали. */
  vacationLeft: Record<string, number | null>;
  locale: string; canEdit: boolean; subscriptionReadOnly: boolean; moduleLabel: string;
  canOpenEmployees: boolean; providerBlocked: boolean; hasCouriers: boolean;
}
export function CourierDayView(props: CourierDayProps): JSX.Element;
```

Решения (§ 3.3, § 3.6, § 4):
- Разметка и нижний лист — по образцу `DayView`/`PlanSheet` (портал в `body`, блокировка прокрутки фона, `run()` с `tError(errorCode(e))`, чипы дней). Лист — отдельный файл, `board-view.tsx` не раздувать.
- Блоки сверху вниз: «Не закрыто туров · N ›» (при `holes > 0`); шапка дня со стрелками и пометкой нерабочего дня; «Не распределены»; «Распределены»; «Больше не FLEX» (при непустом `exFlex`); `<details>` «Отсутствуют · N».
- Под строкой: первая строка заметки; `shadowed` → «⚠ ещё стоит: … — убрать»; `tour_help.no_driver` → «⚠ на туре N нет водителя — поставь в „Турах“».
- Форма: чипы — `weekDates`; закрыт день, где курьер `outside`, `absent`, `drives` или `rides_with` (для двух последних при выбранном одном дне доступна только заметка и ссылка `view=tours`). Пункт «Помогает на туре» скрыт при пустом `tours` (вместо него строка-объяснение); тур, у которого в любой из выбранных дней `driversByDate` пуст, отключён с причиной. Список локаций скрыт при пустом `locations`. Поле названия — `<input list>` c `suggestions`. Urlaub и unbezahlt отключены, если среди выбранных дней есть прошедший (`< today`), с подсказкой и ссылкой `/scheduling`.
- Остаток: `vacationLeft` считает страница только при `view === "day" && canEdit`, для курьеров этого дня; показывается, если год выбранного дня = году `today`.
- После отпуска — плашка с «Отменить» (`undoCourierLeave` с тем, что вернул `setCourierLeave`); образец плашки — `PairNoticeBar`.
- Только чтение: `!canEdit` — форма без кнопок, с причиной (`subscriptionReadOnly` или право `moduleLabel`), как в `PlanSheet`.

Ключи i18n (DE / RU):

| Ключ | DE | RU |
|---|---|---|
| `cdHolesLink` | Offene Touren · {n} | Не закрыто туров · {n} |
| `cdUnassigned` | Nicht eingeteilt | Не распределены |
| `cdAssigned` | Eingeteilt | Распределены |
| `cdAbsent` | Abwesend | Отсутствуют |
| `cdExFlex` | Nicht mehr FLEX | Больше не FLEX |
| `cdAllAssigned` | Alle Kuriere sind eingeteilt. | Все курьеры распределены. |
| `cdAssignBtn` | Einteilen | Назначить |
| `cdNoCouriers` | Noch keine FLEX-Kuriere. Das FLEX-Häkchen setzt du in der Mitarbeiterkarte. | Курьеров FLEX пока нет. Галочка FLEX ставится в карточке сотрудника. |
| `cdNoCouriersAsk` | Bitte wende dich an die Person, die das Personal pflegt. | Попроси того, кто ведёт кадры. |
| `cdNonWorkday` | arbeitsfreier Tag | нерабочий день |
| `cdDrives` | Tour {n}, fährt | тур {n}, ведёт |
| `cdHelps` | Tour {n}, hilft | тур {n}, помогает |
| `cdRidesWith` | fährt mit {name}, Tour {n} | едет с {name}, тур {n} |
| `cdFromTours` | aus „Touren“ | из «Туров» |
| `cdOwnDepot` | Eigenes Depot | Своё депо |
| `cdOtherPlace` | Anderes Depot / Ort | Другое депо / город |
| `cdFreeDay` | Freier Tag | Свободный день |
| `cdFrei` | Frei | Frei |
| `cdKindHelp` | Hilft auf Tour | Помогает на туре |
| `cdPlaceName` | Eigener Name, z. B. Depot Köln | Своё название, например Depot Köln |
| `cdNote` | Notiz | Заметка |
| `cdNoteHint` | Die Notiz steht im Excel-Blatt „Tage“. Schreib nichts über die Gesundheit. | Заметка попадёт в Excel-лист «Tage». Не пиши о здоровье. |
| `cdStillSet` | Noch eingetragen: {what} | Ещё стоит: {what} |
| `cdWasSet` | War eingeteilt: {what} | Был назначен: {what} |
| `cdTourNoDriver` | Auf Tour {n} fährt niemand – trag den Fahrer in „Touren“ ein. | На туре {n} нет водителя — поставь в «Турах». |
| `cdTourNoDriverPick` | Auf der Tour fährt niemand. Fährt der Kurier sie selbst, trag ihn in „Touren“ ein. | На туре нет водителя. Если курьер ведёт его сам — поставь его в «Турах». |
| `cdNoToursHint` | Touren legst du unter „Tagesgeschäft → Touren“ an. | Туры заводят в «Операции → Туры». |
| `cdLeavePast` | Einen vergangenen Urlaubstag trägst du unter „Urlaub“ ein. | Прошедший день отпуска ставится в «Отпусках». |
| `cdVacationLeft` | Resturlaub: {n} Tage | Остаток: {n} дн. |
| `cdVacationZero` | Resturlaub 0 – der Tag geht ins Minus. | Остаток 0 — день уйдёт в минус. |
| `cdVacationNoLimit` | Urlaubsanspruch ist nicht hinterlegt. | Лимит отпуска не задан. |
| `cdVacationNextYear` | Resturlaub fürs nächste Jahr siehst du unter „Urlaub“. | Остаток на следующий год — в «Отпусках». |
| `cdLeaveDone` | ✓ {name}: {type} {days} | ✓ {name}: {type} {days} |
| `cdOpenInTours` | In „Touren“ öffnen | Открыть в «Турах» |
| `errPlaceEmpty` | Trag den Namen des Ortes ein. | Впиши название места. |
| `errNoteTooLong` | Die Notiz ist zu lang (max. 500 Zeichen). | Заметка слишком длинная (до 500 знаков). |
| `errLeavePastHere` | Einen vergangenen Urlaubstag trägst du unter „Urlaub“ ein. | Прошедший день отпуска ставится в «Отпусках». |

Существующие ключи переиспользовать, где смысл тот же (`tpRemove`, `tpAbsVacation`, `tpAbsUnpaid`, `cancel`, `sickProviderBlocked`).

- [ ] **Step 1: Тесты** `courier-day.test.tsx` (рендер по образцу `board-view.test.tsx`):
  - `нет курьеров — текст cdNoCouriers; со ссылкой при canOpenEmployees, с cdNoCouriersAsk без неё`
  - `два unassigned, один assigned — счётчики блоков 2 и 1`
  - `все распределены — cdAllAssigned`
  - `holes 0 — строки «Не закрыто туров» нет; holes 2 — ссылка на view=tours`
  - `отсутствующие свёрнуты: имени нет в видимом тексте до раскрытия`
  - `shadowed — видна строка cdStillSet с кнопкой убрать`
  - `canEdit false — в форме нет кнопки «Сохранить», есть причина`
  - `tours пуст — пункта cdKindHelp нет, есть cdNoToursHint`
  - `тур без водителя в выбранный день отключён`
  - `прошедший день — Urlaub и unbezahlt отключены, Frei доступен`
  - `locations пуст — списка локаций нет, поле названия есть`
- [ ] **Step 2:** падают. **Step 3:** ключи через `npm run i18n:add`, компоненты, подключение в `page.tsx`.
- [ ] **Step 4:** `npm run test:run` — зелёный (включая `messages.test`, `keys-exist.test`, `glossary.test`); `tsc`; `npm run lint`.
- [ ] **Step 5: Проверка глазами** под сотрудником с `scheduling: edit` (не админ), телефонная ширина: назначить каждый вид; несколько дней; правка поверх; «Убрать»; отпуск и «Отменить» (назначение вернулось с заметкой); суббота; под сотрудником с `scheduling` только на чтение — форма без кнопок. Стримящиеся части читать после догрузки. Скриншоты — в `.context/`.
- [ ] **Step 6:** Commit `feat(tourenplanung): план дня курьеров и форма назначения`.

---

### Task 8: Месячный лист на экране

**Files:**
- Create: `src/components/tourenplanung/courier-month-sheet.tsx`, `src/components/tourenplanung/courier-month-sheet.test.tsx`
- Modify: `src/app/(app)/tourenplanung/page.tsx`

**Interfaces:**
- Consumes: `buildCourierMonth`, `CourierMonth` (Task 3); `loadCourierPeriod` (Task 4); `resolveMonth`, `shiftMonth`, `monthBounds` из `src/lib/fleet-usage/calendar.ts`; `resolveFederalState`.
- Produces: `CourierMonthSheet({ month, sheet: CourierMonth, locale, today, hasState, providerBlocked, hasCouriers, canOpenEmployees })`.

Решения (§ 6.1–6.3):
- Адрес `view=sheet&sheet=month&month=YYYY-MM`; `sheet` по умолчанию — неделя. Переключатель «Неделя · туры / Месяц · курьеры» — двумя ссылками в стиле переключателя видов. В режиме месяца стрелки недели заменяются стрелками месяца, счётчики дней и подсказка `tpNoOwnerHint` скрыты.
- Даты — все календарные дни месяца; `workdays` — `workdaySet` по `vacation_week` компании и земле `resolveFederalState(session.organization, session.company)`; `external: false`; `hideSick` для платформенного аккаунта.
- Таблица: закреплённая колонка имён (`sticky left-0`), горизонтальная прокрутка; клетка — ссылка `view=day&date=<дата>`; `unfilled` подсвечена `bg-warning/20`; `blank` и нерабочие колонки — `bg-muted/40`; точка заметки — маленький кружок в углу; сегодня — `ring-1 ring-accent`.
- Над таблицей: «Учёт ведётся с {date} · Не заполнено: {n}» при `trackingFrom !== null`; при `null` — «Учёт ещё не начат — назначь первый день курьеру», без счётчика; `!hasState` → строка про землю со ссылкой `/settings`; `providerBlocked` → `sickProviderBlocked`.
- Под таблицей: легенда (постоянные коды + `sheet.legend`), `<details>` «Заметки · N» из `sheet.details` с непустой заметкой.
- Кнопки PDF и Excel — `DownloadLink` на маршрут Task 9.

Ключи (DE / RU): `cmSwitchWeek` «Woche · Touren» / «Неделя · туры»; `cmSwitchMonth` «Monat · Kuriere» / «Месяц · курьеры»; `cmTrackingFrom` «Erfasst seit {date}» / «Учёт ведётся с {date}»; `cmTrackingNone` «Noch nichts erfasst – teil einem Kurier den ersten Tag zu.» / «Учёт ещё не начат — назначь первый день курьеру.»; `cmUnfilled` «Nicht ausgefüllt: {n}» / «Не заполнено: {n}»; `cmNoState` «Bundesland fehlt – Feiertage zählen als Arbeitstage.» / «Земля не задана — праздники считаются рабочими днями.»; `cmNotes` «Notizen · {n}» / «Заметки · {n}»; `cmLegendDrives`, `cmLegendHelp`, `cmLegendMulti`, `cmLegendOwn`, `cmLegendUnfilled`, `cmLegendNote` — подписи строк легенды по таблице § 6.3.

- [ ] **Step 1: Тесты:** `пусто без курьеров — cdNoCouriers`; `клетка unfilled имеет ссылку на view=day&date`; `trackingFrom null — cmTrackingNone, счётчика нет`; `providerBlocked — баннер`; `!hasState — cmNoState`; `легенда содержит код и полное название места`.
- [ ] **Step 2:** падают. **Step 3:** реализовать. **Step 4:** `npm run test:run`, `tsc`, `lint`.
- [ ] **Step 5: Проверка глазами:** телефон (прокрутка вбок, имена на месте) и ПК; месяц с 31 днём; прошлый месяц до начала учёта — серый, не в прочерках; `npm run qa:timing` — TTFB страницы в ориентире 130–180 мс.
- [ ] **Step 6:** Commit `feat(tourenplanung): месячный лист курьеров`.

---

### Task 9: Выгрузка PDF и Excel, вход из «Отчётов»

**Files:**
- Create: `src/app/api/tourenplanung/courier-month/route.ts`, `src/lib/tourenplanung/courier-month-pdf.tsx`, `src/lib/tourenplanung/courier-month-file.ts`, `src/lib/tourenplanung/courier-month-file.test.ts`
- Modify: `src/lib/reports/registry.ts` (+ `registry.test.ts`)

**Interfaces:**
- Consumes: `buildCourierMonth` с `external: true`; `beginReportExport`; `exportFileName`, `fileCompanyLabel`, `contentDisposition`; `pdfResponse`.
- Produces:

```ts
// courier-month-file.ts — чистое, под тестом
export function whereDe(s: CourierState): string;          // «Tour 6405 (fährt)», «Tour 6405 (hilft)», «Eigenes Depot», название места, «Urlaub», «unbezahlt», «Frei», «abwesend»
export function defaultReportMonth(today: string): string; // прошлый месяц
export function monthMatrix(sheet: CourierMonth): { header: string[]; rows: string[][] };
export const LEGEND_DE: { code: string; label: string }[];
// courier-month-pdf.tsx
export async function buildCourierMonthPdf(input: {
  title: string; company: string; location: string; stand: string;
  sheet: CourierMonth; note?: string;
}): Promise<Buffer>;
```

Решения (§ 6.4, § 6.5):
- `GET /api/tourenplanung/courier-month?month=YYYY-MM&format=pdf|xlsx`; без `month` — `defaultReportMonth(today)`; формат по умолчанию `xlsx`. Гард — `beginReportExport(session, { module: "scheduling", report: "courier_month_export", details: { format, month } })`; читать клиентом `start.db`. `hideSick: session.isPlatformAdmin` и пометка `sickProviderBlocked` в самом файле.
- PDF — A4 альбом, свой рендер с **фиксированными** ширинами (образец `colWidths` в `src/lib/reports/render/pdf.tsx`): колонка имён 38 мм, остальное делится поровну на число дней; шрифт клеток 6,5 pt; нерабочие колонки серые; `unfilled` — светло-жёлтая заливка; шапка «Kuriere FLEX · <Monat JJJJ> · <Firma> · <Standort> · Stand: TT.MM.JJJJ HH:MM» (время — в поясе фирмы); под таблицей легенда `LEGEND_DE` + места. Без заметок.
- Excel — лист «Monat» (шапка, таблица, легенда; ширина колонок дней 5) и лист «Tage» (`Datum`, `Kurier`, `Einsatz`, `Notiz` из `sheet.details`).
- Имя файла — `exportFileName({ what: "Kuriere FLEX", company: fileCompanyLabel(session), label: month, ext })`.
- Реестр: `{ id: "courier_month_export", group: "exports", titleKey: "rptCourierMonth", descKey: "rptCourierMonthDesc", href: "/api/tourenplanung/courier-month", module: "scheduling", format: "xlsx" }`. Ключи: `rptCourierMonth` «Kuriere FLEX – Monat» / «Курьеры FLEX — месяц»; `rptCourierMonthDesc` «Wo jeder Kurier an welchem Tag war; Vormonat» / «Где был каждый курьер в каждый день; прошлый месяц».

- [ ] **Step 1: Тесты:** `defaultReportMonth("2026-01-05")` → `"2025-12"`; `whereDe` — по строке на каждый вид состояния, больничный → `abwesend`; `monthMatrix` — первая ячейка шапки пустая, дальше числа дней, строк столько же, сколько курьеров; `registry.test.ts` — новая строка видна с правом `scheduling`.
- [ ] **Step 2:** падают. **Step 3:** реализовать. **Step 4:** `npm run test:run`, `tsc`, `lint`, `npm run qa:map` (новый маршрут), `npm run qa:routes`.
- [ ] **Step 5: Проверка глазами готовых файлов:** PDF за месяц в 31 день с четырёхзначными турами («6405+» читается в одну строку, колонки ровные, легенда на той же странице при ≤ 15 курьерах); Excel — оба листа; больничный — `A`; заметка больничного дня отсутствует; под сотрудником без `scheduling` и без «Отчётов» — 403.
- [ ] **Step 6:** Commit `feat(tourenplanung): выгрузка месячного листа курьеров`.

---

### Task 10: Недельный лист — пул «Flex»

**Files:**
- Modify: `src/lib/tourenplanung/sheet.ts` (+ тесты листа в `board.test.ts` или рядом), `src/lib/tourenplanung/sheet-pdf.ts`, `src/lib/tourenplanung/sheet-pdf.test.ts`, `src/components/tourenplanung/wall-sheet.tsx:81`, `src/app/api/tourenplanung/export/route.ts:99`, `src/app/(app)/tourenplanung/page.tsx`

**Interfaces:**
- Consumes: `CourierDay` (Task 2), `loadCourierPeriod` (Task 4).
- Produces: `buildSheet(board: Board, courier?: CourierDay[]): Sheet`; `SheetPools.flex: { name: string; free_days: number[]; open_days: number[] }[]`.

Решения (§ 6.6):
- Без `courier` поведение прежнее (`open_days: []`) — существующие тесты не меняются.
- С `courier`: `free_days` — дни состояния `frei`; `open_days` — дни `unassigned`; остальные дни в пул не попадают. Подпись: `frei Mo–Di`, `offen Mi`, оба через «; », ни того ни другого — `voll`.
- Одинаково на экране, в Excel и в PDF. Слово `krank` не трогать.

- [ ] **Step 1: Тесты:** `без courier — как раньше`; `курьер пн–ср в депо, чт Frei, пт без записи — free_days [3], open_days [4]`; `pdfPoolRows печатает «frei Do; offen Fr»`.
- [ ] **Step 2:** падают. **Step 3:** реализовать, подключить в странице и маршруте выгрузки. **Step 4:** `npm run test:run`, `tsc`.
- [ ] **Step 5:** Commit `fix(tourenplanung): недельный лист учитывает назначения курьеров`.

---

### Task 11: Сиды, ассистент, лендинг, сторожа, передача миграции

**Files:**
- Modify: `src/lib/demo/seed.ts` (рядом с блоком `tour plan`, ~`:1793`), `scripts/seed-pilot.ts` (рядом с ~`:1180-1226`), `src/lib/assistant/app-guide.ts` (~`:1051-1052`, `:1065`, `:1087-1089` + новый абзац), `scripts/screenshots.ts:204`, `src/lib/landing/copy.ts` (`shotDay`, 6 локалей), `qa/map.json` (только через `npm run qa:map`)

Решения:
- Сиды: 3–4 FLEX; записи всех видов (`tour_help`, `own_depot`, `other_place` с локацией фирмы и со своим названием, `frei`, `note`) за текущий и прошлый месяц датами относительно «сегодня»; один курьер с 2–3 незаполненными прошедшими днями; один однодневный Urlaub. `IMP01` остаётся голым: без FLEX, без записей. Разнородные строки вставлять раздельно (PostgREST подставляет NULL в пакетной вставке).
- `app-guide.ts`: «День» — план дня курьеров FLEX (что показывает, форма, четыре вида, заметка, отпуск только на сегодня и вперёд, Frei не списывает остаток и не попадает в «Рабочее время»); «Лист → Месяц» (коды, «не заполнено», начало учёта, PDF/Excel, больничный в файле — abwesend); стажёра ставят из «Туров» и «Людей», не из «Дня»; счётчик стажёров ведёт в «Люди»; серая строка ведёт в «Люди»; ассистент назначать курьеров не умеет. Сторож `app-guide.test.ts` — зелёный.
- Лендинг: кадр `tourenplanung-day.png` снимает новый «День»; подпись `shotDay` — предложение для владельца: DE «Wo jeder Kurier heute ist», RU «Где сегодня каждый курьер» (**утверждает владелец**, решение П5 спека — до его ответа подпись не менять, только кадр подготовить).
- Миграция владельцу: полный текст файла 245 и запрос-проверка (`to_regclass('public.courier_day_entries')`, число политик таблицы = 3, наличие `set_courier_days`, наличие строки `courier_day_entries` в теле `move_employee_to_location` через `pg_get_functiondef`). После его ответа — `pbpaste | npm run qa:cloud`.

- [ ] **Step 1:** сиды; прогнать демо-сид и пилотный сид на локальной базе **только после предупреждения владельца** (пересев меняет данные других сессий).
- [ ] **Step 2:** `app-guide.ts`; `npm run test:run`.
- [ ] **Step 3:** `npm run qa:map && npm run qa:grants && npm run qa:rls && npm run qa:routes` — зелёные.
- [ ] **Step 4:** агенты `slice-check` (семь слоёв) и `integration-seams` (стыки задач 2–10); находки исправить.
- [ ] **Step 5:** `npm run build` — проходит.
- [ ] **Step 6:** Commit `feat(tourenplanung): сиды, справочник ассистента, кадр лендинга`.
- [ ] **Step 7:** Отдать владельцу текст миграции и запрос-проверку; итог одной строкой по ветке. `/qa`, заметка «Что нового», версия и `/ship` — по его команде.
