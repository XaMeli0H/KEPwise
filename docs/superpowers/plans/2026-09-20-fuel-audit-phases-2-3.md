# Аудит топлива, фазы 2 и 3 — план реализации

> **Для агентов:** выполнять через `superpowers:subagent-driven-development`, задача за задачей.
> Шаги помечены чекбоксами (`- [ ]`).

**Цель:** расход машины считается по точкам одометра, а отклонения находятся правилами и
живут в таблице находок с памятью «уже смотрели».

**Архитектура:** обход одометра пишет точки в существующую append-only
`vehicle_odometer_entries`; чистые функции считают интервалы и расход; чистый движок правил
выдаёт находки; серверный пересчёт кладёт их в `fuel_audit_findings` по `dedupe_key`, не
трогая статусы; экраны только читают.

**Технологии:** Next.js 16 App Router, Supabase (Postgres + RLS), Vitest, i18n в 6 локалей.

**Спек:** `docs/superpowers/specs/2026-09-15-fuel-audit-design.md` — решения владельца § 3
(в том числе 23–41, принятые 20.09 после прогулки), данные § 4.2–4.3, расчёты § 5, экраны § 7.

## Общие ограничения

Действуют для КАЖДОЙ задачи, повторять в каждом брифе не нужно:

- Мультиарендность: `organization_id` в каждой таблице и в каждом запросе; индекс с
  `organization_id` первым.
- Два слоя защиты: RLS + гард в action (`canEditModule(session, "fuel")`). Политики — через
  set-returning хелперы (`member_org_ids()`, `admin_org_ids()`, `module_org_ids('fuel')`,
  `edit_org_ids('fuel')`), как в миграции 151, а не `current_user_has_module` построчно.
- Выборки растущих таблиц — только через `readAll` из `src/lib/supabase/paged.ts` с
  `.order()` и `.range()`. Сторож: `src/lib/qa/unbounded-select.test.ts`.
- Записи проверять по результату: `.select("id")` и проверка длины — ноль строк без ошибки
  это отказ RLS, а не успех.
- Ошибки наружу — `new ActionError("код")`, не `throw new Error`.
- Даты на сервере — `todayIn(session.organization.timezone)`, в клиенте — `localToday()`.
- i18n: каждый новый текст — `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`,
  запускать последовательно. Немецкий на «ты», заглавные `Ihre/Ihnen/Ihrer/Ihren` запрещены
  сторожем. Термин показания одометра — **Kilometerstand**.
- Код правила (A1, P, N…) — только в данных. На экране человек видит название и числа
  (решения 24 и 35).
- Миграции: файл кладём в `supabase/migrations/`, в облако применяет владелец. Номера 157 и
  158 свободны (152–153 заняты на `main`, 154–156 на ветке инструктажей).
- Справочник ассистента `src/lib/assistant/app-guide.ts` правится В ТОМ ЖЕ коммите, что и
  поведение экранов.

---

## Задача 1: Миграция 157 — одометр, ёмкости и нормы, права

**Файлы:**
- Создать: `supabase/migrations/20260920100000_157_odometer_round_and_fuel_rights.sql`
- Изменить: `src/types/database.ts` (интерфейсы `VehicleOdometerEntry`, `Vehicle`)

**Что делает миграция.** Пять независимых кусков в одной транзакции
(`begin; set local lock_timeout = '5s'; … commit;`):

1. `vehicle_odometer_entries`: расширить check `source` до
   `('manual','telematics','handover','monthly_round')`; добавить `voided_at timestamptz`,
   `voided_by uuid references auth.users (id) on delete set null`,
   `void_reason text not null default ''`.
2. Политика update на этой таблице (её сейчас нет вовсе) — только для аннулирования и только
   своим: `using`/`with check` по `member_org_ids()` + (`admin_org_ids()` или
   `edit_org_ids('fuel')` или `edit_org_ids('fleet')`). Плюс страж-триггер
   `vehicle_odometer_entries_guard_update` по образцу `fuel_transactions_guard_update` (151):
   сверка кортежа неизменяемых полей (`id, organization_id, vehicle_id, odometer, recorded_at,
   recorded_by, comment, source`), запрет снять аннулирование, и **запрет аннулировать точки
   `handover` и `telematics`** (решение 31) — `raise exception 'odometer_source_not_voidable'
   using errcode = '42501'`. Обход для `service_role` — как в 151.
3. Права роли «топливо» (решение 25): `drop policy if exists` + пересоздать select у
   `vehicle_odometer_entries`, `vehicle_status_events`, `vehicle_assignments` так, чтобы
   рядом с существующими модулями стоял `module_org_ids('fuel')`; insert у
   `vehicle_odometer_entries` — плюс `edit_org_ids('fuel')`.
   **Точные тексты действующих политик взять из базы** (`select polname, polcmd,
   pg_get_expr(polqual, polrelid), pg_get_expr(polwithcheck, polrelid) from pg_policy where
   polrelid = '<table>'::regclass`), чтобы не потерять `scheduling` у `vehicle_assignments`.
4. `vehicles`: `adblue_tank_liters integer check (adblue_tank_liters is null or
   (adblue_tank_liters > 0 and adblue_tank_liters <= 200))`,
   `battery_kwh numeric(6,2) check (battery_kwh is null or battery_kwh > 0)`,
   `avg_kwh_consumption numeric(5,2) check (avg_kwh_consumption is null or
   avg_kwh_consumption > 0)`, `avg_adblue_consumption numeric(5,2) check
   (avg_adblue_consumption is null or avg_adblue_consumption > 0)` (решение 28).
5. Индекс под расчёт интервалов:
   `create index if not exists vehicle_odometer_entries_org_vehicle_time_idx on
   public.vehicle_odometer_entries (organization_id, vehicle_id, recorded_at)`.

Шапка-комментарий обязательна: номер, зачем, какие решения (25, 28, 30, 31) и почему —
миграции читают как журнал решений.

- [ ] **Шаг 1:** прочитать действующие политики трёх таблиц запросом к `pg_policy`, выписать
      их тексты.
- [ ] **Шаг 2:** написать файл миграции.
- [ ] **Шаг 3:** прогнать агента `migration-guard` на файл, починить находки.
- [ ] **Шаг 4:** `npm run db:reset` → `docker restart supabase_kong_kepwise` → `npm run seed`.
- [ ] **Шаг 5:** обновить `src/types/database.ts`, `npx tsc --noEmit`.
- [ ] **Шаг 6:** проверить права руками: под `petru` (`fuel: view`) запросом убедиться, что
      `vehicle_odometer_entries`, `vehicle_status_events`, `vehicle_assignments` видны.
- [ ] **Шаг 7:** коммит.

---

## Задача 2: Миграция 158 — находки и настройки аудита

**Файлы:**
- Создать: `supabase/migrations/20260920110000_158_fuel_audit_findings.sql`
- Изменить: `src/types/database.ts`

**`fuel_audit_findings`** — по § 4.3 спека: `rule text not null`, `severity text not null
check (severity in ('hard','soft','info'))`, `subject_kind text not null check (subject_kind
in ('transaction','vehicle_period','card_period'))`, `transaction_id uuid references
public.fuel_transactions (id) on delete set null`, `vehicle_id`, `card_id`, `period_from date`,
`period_to date`, `details jsonb not null default '{}'::jsonb`, `dedupe_key text not null`,
`status text not null default 'open' check (status in ('open','checked','explained'))`,
`note text not null default ''`, `status_by uuid references auth.users`, `status_at timestamptz`,
`first_seen_at timestamptz not null default now()`, `last_seen_at timestamptz not null default now()`,
`resolved_gone boolean not null default false`, `unique (organization_id, dedupe_key)`.
Индексы: `(organization_id, status, severity)`, `(organization_id, period_from desc)`,
`(organization_id, vehicle_id)`.

**`fuel_audit_settings`** — одна строка на организацию (`unique (organization_id)`), строка
создаётся при первом сохранении (решение 20): `a1_hours integer not null default 6`,
`a2_tank_percent integer not null default 100`, `a3_min_liters numeric(6,2) not null default 15`,
`a6_from time not null default '05:00'`, `a6_to time not null default '19:00'`,
`work_days integer[] not null default '{1,2,3,4,5,6}'`, `plausible_min numeric(6,2) not null default 5`,
`plausible_max numeric(6,2) not null default 35`, `norm_tolerance_percent integer not null default 15`,
`p_min_days integer not null default 7`, `p_min_km integer not null default 200`,
`km_tolerance_percent integer not null default 15`, `group_min_size integer not null default 4`,
`rule_weights jsonb not null default '{"hard":3,"soft":1,"info":0}'::jsonb`, `updated_at` через
триггер `set_updated_at()`.

RLS обеим: select — `module_org_ids('fuel')`, запись — `edit_org_ids('fuel')`.
`revoke delete on public.fuel_audit_findings from authenticated, anon` — находки не удаляют,
их закрывает `resolved_gone` (пересчёт).

- [ ] **Шаг 1:** написать миграцию (шапка с решениями 26, 27, 33, 36).
- [ ] **Шаг 2:** `migration-guard`, починить находки.
- [ ] **Шаг 3:** `npm run db:reset` + kong + seed; `npm run qa:grants` (в файле есть `revoke`).
- [ ] **Шаг 4:** типы, `npx tsc --noEmit`.
- [ ] **Шаг 5:** коммит.

---

## Задача 3: Расход по интервалам одометра (чистая логика)

**Файлы:**
- Создать: `src/lib/fuel-audit/consumption.ts`, `src/lib/fuel-audit/consumption.test.ts`

**Интерфейсы.**

```ts
export type OdoPoint = { recordedAt: string; odometer: number; source: string };
export type FuelRow = { occurredAt: string; liters: number; product: FuelProduct };

export type IntervalProduct = {
  product: FuelProduct;
  liters: number;                      // сумма заправок продукта в (from, to]
  consumption: number | null;          // л/100 км, null при km <= 0
};

export type Interval = {
  from: string; to: string;           // ISO моменты точек
  km: number;                          // b.odo − a.odo, может быть <= 0
  days: number;                        // точные сутки (дробные), НЕ календарные
  byProduct: IntervalProduct[];        // пусто, если в окне не заправлялись
};

/**
 * Точки по одной машине, отсортированные по времени; аннулированные исключает вызывающий.
 * Интервал создаётся для КАЖДОЙ пары соседних точек, в том числе когда заправок в окне
 * не было вовсе: правило P ловит «показание не растёт», а мусор в одометре от заправок
 * не зависит — на пустом промежутке опечатка видна как раз лучше всего.
 */
export function buildIntervals(points: OdoPoint[], rows: FuelRow[]): Interval[];

/** Расход за произвольный период: пропорция по дням, если период не совпал с точками. */
export function consumptionForPeriod(
  intervals: Interval[], product: FuelProduct, from: string, to: string,
): { km: number; liters: number; consumption: number | null; estimated: boolean } | null;
```

Правила: заправка попадает в интервал по `a.recordedAt < occurredAt <= b.recordedAt`
(§ 5.3); первая точка расхода не даёт; `km <= 0` даёт интервал с `consumption: null`
(правило P разберётся); `estimated: true`, когда границы периода не совпали с точками.
Переиспользовать `kmDriven` и `litersPer100` из `src/lib/fuel/calc.ts`, не дублировать.

**Тесты (каждый — отдельный `it`):**

- две точки и три заправки между ними → один интервал, литры сложены, расход посчитан;
- заправка ровно в момент второй точки → входит в ЭТОТ интервал, не в следующий;
- заправка ровно в момент первой точки → НЕ входит (граница полуоткрытая);
- показание не растёт (`km = 0` и `km < 0`) → `consumption: null`, интервал остаётся;
- **в окне не было ни одной заправки** → интервал ВСЁ РАВНО есть, `byProduct: []` (иначе
  правило P слепо там, где опечатку в показании видно лучше всего);
- дизель и AdBlue в одном интервале → одна запись интервала с двумя продуктами внутри,
  литры не смешаны;
- сутки НЕ календарные: точки 31.05 23:59 и 01.06 00:01 по Берлину дают доли суток, а не
  «одни сутки», и порог `p_min_days` от часового пояса не зависит;
- одна точка → интервалов нет;
- период внутри интервала → `estimated: true` и пропорция по дням;
- период точно по точкам → `estimated: false`.

- [ ] **Шаг 1:** написать тесты (падают).
- [ ] **Шаг 2:** `npx vitest run src/lib/fuel-audit/consumption.test.ts` — красное.
- [ ] **Шаг 3:** реализация.
- [ ] **Шаг 4:** зелёное; `npm run lint`.
- [ ] **Шаг 5:** коммит.

---

## Задача 4: Статус машины на момент (вынести из отчётов)

**Файлы:**
- Создать: `src/lib/fleet/status-at.ts`, `src/lib/fleet/status-at.test.ts`
- Изменить: `src/lib/reports/vehicle/build-summary.ts` (использовать общую функцию)

Приватная `statusAt(data, ctx, asOf)` в отчётах работает с точностью ДО ДНЯ, а правилу A7
нужна минута (заправка в 06:05 против события в 09:00). Выносим чистую функцию:

```ts
export type StatusEvent = { createdAt: string; previousStatus: string | null; newStatus: string };

/** Статус на момент `at`: последнее событие с createdAt <= at; если таких нет —
 *  previousStatus ближайшего следующего; если и его нет — fallback. */
export function vehicleStatusAt(events: StatusEvent[], at: string, fallback: string): string;
```

**Тесты:** момент до всех событий → `previousStatus` первого; момент между событиями →
`newStatus` предыдущего; момент ровно в секунду события → `newStatus` этого события; пустой
список → fallback; события вперемешку по времени → сортируются внутри.

Отчёт после правки обязан давать тот же результат: прогнать его тесты.

- [ ] Шаги: тесты → красное → реализация → зелёное → переключить отчёт → прогон
      `npx vitest run src/lib/reports` → коммит.

---

## Задача 5: Движок правил (чистая логика)

**Файлы:**
- Создать: `src/lib/fuel-audit/rules.ts`, `src/lib/fuel-audit/rules.test.ts`
- Создать: `src/lib/fuel-audit/audit-settings.ts` (умолчания + тип), `audit-settings.test.ts`

```ts
export type AuditSettings = { a1Hours: number; a2TankPercent: number; a3MinLiters: number;
  a6From: string; a6To: string; workDays: number[]; plausibleMin: number; plausibleMax: number;
  normTolerancePercent: number; pMinDays: number; pMinKm: number; kmTolerancePercent: number;
  groupMinSize: number; ruleWeights: { hard: number; soft: number; info: number } };
export const DEFAULT_AUDIT_SETTINGS: AuditSettings;

export type Finding = {
  rule: "A1"|"A2"|"A3"|"A4"|"A5"|"A6"|"A7"|"A8"|"A9"|"A10"|"P"|"N";
  severity: "hard"|"soft"|"info";
  subjectKind: "transaction"|"vehicle_period"|"card_period";
  transactionId?: string; vehicleId?: string; cardId?: string;
  periodFrom?: string; periodTo?: string;
  details: Record<string, string | number>;
  dedupeKey: string;
};

export function runRules(ctx: RuleContext, s: AuditSettings): Finding[];
```

`RuleContext` собирает вызывающий (задача 6): заправки периода с привязкой, машины с баками
и нормами по продуктам, события статусов, акты передачи (`submitted_at`), праздники
(`Map<string, HolidayKey>` из `holidaysBetween`), интервалы расхода по машинам.

**Ключи дедупликации** (решение 27): периодные правила — половина счёта,
`N:veh:<id>:2026-09-H2`, `P:veh:<id>:2026-09-H2`; построчные — натуральный ключ заправки,
`A1:tx:<tx_key>`; карточные — `A9:card:<номер>:<период>`, `A8:card:<id>:<дата>`;
`A2:veh:<id>:no_tank` для «бак не задан».

**Тесты — по одному блоку `describe` на правило**, в каждом минимум: срабатывает; НЕ
срабатывает на границе; молчит, когда данных нет (бак/норма/земля не заданы). Обязательно:

- A1: две заправки одной карты в 6 ч → находка на вторую; РАЗНЫЕ продукты в тот же
  промежуток → находки нет (решение 1).
- A2: бак не задан → одна info `A2:veh:<id>:no_tank`, а не находка на каждую заправку.
- A5: земля не задана → правило молчит (и вызывающий показывает это в блоке «почему»).
- A7: заправка в минуту начала ремонта → находка; за минуту до → нет.
- P: интервал короче `pMinDays` или `pMinKm` → молчит (решение 33); расход 1200 л/100 км на
  длинном интервале → hard.
- N: норма по продукту берётся своя (`avg_kwh_consumption` для электро); норма не задана →
  находки нет; ровно на границе допуска → находки нет, на цент выше → есть.

- [ ] Шаги: тесты → красное → реализация правило за правилом → зелёное → коммит.

---

## Задача 6: Пересчёт находок (сервер)

**Файлы:**
- Создать: `src/lib/fuel-audit/findings-server.ts`
- Изменить: `src/lib/actions/fuel-statements.ts`, `fuel-prices.ts`, `fuel-transactions.ts`,
  `cards.ts` (точки, где уже зовётся `recomputeTransactions`)

```ts
export async function recomputeFindings(
  orgId: string, tz: string, opts?: { halves?: string[]; client?: RecomputeClient },
): Promise<{ written: number; gone: number; failed: number }>;
```

Собирает контекст, зовёт `runRules`, делает upsert по `(organization_id, dedupe_key)`:
`status`, `note`, `status_by`, `status_at`, `first_seen_at` НЕ ТРОГАЮТСЯ, обновляются
`details`, `severity`, `last_seen_at`, `resolved_gone = false`. Находки той же половины,
которых движок больше не выдал, получают `resolved_gone = true` (не удаляются).
Сервисный клиент — по тому же доводу, что в `recompute-server.ts` (у кадровика прав `fuel`
может не быть), и с той же узостью: одна организация, только свои поля.

- [ ] Шаги: подключить к существующим точкам пересчёта → тест на сохранение статуса при
      повторном пересчёте (интеграционный, на локальной базе) → коммит.

---

## Задача 7: Действия (server actions)

**Файлы:**
- Создать: `src/lib/actions/fuel-odometer.ts`, `src/lib/actions/fuel-audit.ts`
- Изменить: `src/lib/actions/fuel.ts` (ничего не ломать — только чтение суммы по выпискам)

`saveOdometerRound(month, rows)` — пишет точки `source='monthly_round'` пачкой; момент точки
= более ранний из «23:59 последнего дня месяца» и «сейчас»; `vehicles.current_odometer`
обновляется ТОЛЬКО если введённое больше текущего (решение 30); зовёт `recomputeFindings`.
`voidOdometerEntry(id, reason)` — причина обязательна; страж БД не даст тронуть `handover`
и `telematics`, но и action проверяет заранее и отвечает понятным кодом.
`setFindingStatus(id, status, note)` — `explained` требует заметку; `open` возвращает находку
(решение 36); пишет в `audit_log`.
`saveAuditSettings(input)` — upsert строки организации; `recomputeAuditNow()` — полный
пересчёт по праву `fuel: edit`.

- [ ] Шаги: гарды по образцу `requireFuelEdit` → `ActionError` коды → тесты на отказ без
      права → коммит.

---

## Задача 8: Экран «Обход одометра»

**Файлы:**
- Создать: `src/app/(app)/fuel/odometer/page.tsx`, `loading.tsx`,
  `src/components/fuel-audit/odometer-round.tsx`

Месяц по умолчанию — предыдущий, если сегодня ≤ 5-го, иначе текущий (решение 18); счётчик
«не записаны: N»; список машин с прошлым показанием и датой; ввод; чип «ок/проверь/пусто»
считается на клиенте; «Сохранить обход» пишет все заполненные разом. Архивные машины видны
в месяцах, когда были живы (решение 39). Аннулирование — только у `monthly_round` и `manual`,
с причиной. Мобильный вид первичен.

- [ ] Шаги: экран → i18n 6 локалей → визуальная проверка на прод-сборке в 390 и 1280 px →
      коммит.

---

## Задача 9: Экран «Аудит» и «Настройки аудита»

**Файлы:**
- Создать: `src/app/(app)/fuel/audit/page.tsx` + `loading.tsx`,
  `src/app/(app)/fuel/settings/page.tsx`, компоненты в `src/components/fuel-audit/`

Аудит: период, KPI, вкладки по статусу, ОТДЕЛЬНАЯ вкладка «Настройка» для находок
«бак/норма/цена не заданы» (решение 34), блок «Почему расхода ещё нет» с числами и строкой
про федеральную землю (решение 37), список по важности, карточка находки с кнопками
«Проверено»/«Объяснено»/«Вернуть в открыто», рейтинг за период, кнопка «Пересчитать аудит».
**Коды правил на экране не печатаются** — название правила берётся из словаря (решение 35).
Настройки: поля порогов с подписями и умолчаниями, «сбросить к умолчаниям», строка о том,
что пороги у каждой локации свои (решение 38).

- [ ] Шаги: экраны → i18n → визуальная проверка → коммит.

---

## Задача 10: Хаб, старый экран, справочник, сид

**Файлы:**
- Изменить: `src/app/(app)/cards/page.tsx` (заглушки «Аудит» и «Нормативы» → живые ссылки),
  `src/app/(app)/fuel/page.tsx` (порог из настроек + сумма по выпискам рядом с ручной строкой),
  `src/lib/fuel/query.ts`, `src/lib/assistant/app-guide.ts`, `scripts/seed-pilot.ts`

Старый экран «Учёт по машинам» читает `norm_tolerance_percent` (решение 32) и показывает
рядом с ручными литрами сумму заправок месяца (решение 29) — молча ничего не переписывая.
Сид: обход одометра за два месяца по нескольким машинам, чтобы расход и находки были видны
сразу; у части машин норма и бак НЕ заполнены — пустые состояния должны быть видны.

- [ ] Шаги: правки → `npm run test:run` (сторож справочника) → коммит.

---

## Финал

- [ ] Агент `integration-seams` по стыкам задач.
- [ ] `npm run lint`, `npm run test:run`, `npm run build`.
- [ ] Живой обход прод-сборкой под обычным сотрудником (`eval@kepwise.local`) и под
      `fuel: view` (`petru@kepwise.local`).
- [ ] Обе миграции — владельцу полным текстом + запрос-проверка (`npm run qa:cloud`).
- [ ] Заметка «Что нового» (скилл `whats-new`) — перед выпуском, не раньше.
