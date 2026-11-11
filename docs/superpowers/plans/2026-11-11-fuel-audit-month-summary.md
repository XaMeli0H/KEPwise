# Итог месяца в аудите топлива — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** На экране закрытого месяца аудита топлива стоит блок «Итог месяца», замороженный при закрытии; после закрытия владельцам фирмы уходит письмо с именами водителей и PDF.

**Architecture:** Снимок (`MonthSummarySnapshot`, версия 1, только числа и id) считает чистая функция и кладёт в `details.summary` события `closed` журнала месяца, примечание аудитора — в его `reason`; миграции нет. Месяцы, закрытые до выпуска, получают снимок действием «Собрать итог»: оно дописывает второе событие `closed` с `details.collected = true`, ничего не открывая и не пересчитывая. Экран, письмо и PDF строятся из одной модели `SummaryScreenModel`, имена людей подставляются при показе и в журнал не пишутся.

**Tech Stack:** Next.js (App Router, server actions; перед любым API Next — читать `node_modules/next/dist/docs/`), Supabase (PostgREST, журнал `fuel_audit_month_events`), `@react-pdf/renderer` (шрифты — `src/lib/reports/render/fonts.ts`), Resend через `sendEmail`, vitest, словарь i18n в 6 локалях.

**Spec:** `docs/superpowers/specs/2026-11-11-fuel-audit-month-summary-design.md` (решения владельца — `docs/OPEN.md`, № 27; открытый вопрос № 26 — запрещать ли смену решения в закрытом месяце — этим планом не решается).

## Global Constraints

- Мультиарендность: каждый запрос привязан к организации; данные топлива лежат в голове (`fuelOrgId(session)`), чтения по локациям — через `companyScope(session)` (гард первым).
- Два слоя защиты: RLS (политика вставки журнала 250: `fuel_edit_company_ids`, `actor_id = verified_uid()`, `reason_code in ('manual','verdict_returned')`) и гард в действии (`requireFuelEdit()`). Новые действия пишут журнал только через `writeMonthEvents`.
- Журнал только дописывается: ни `update`, ни `delete`. Снимок прежнего закрытия остаётся в журнале.
- В снимке — числа и идентификаторы (сотрудник, карта, машина, замечание), НЕ имена и НЕ тексты комментариев. Имена читаются при показе и при отправке письма.
- Каждое число точное либо с «≈» и подписью источника; оценка перерасхода не складывается с точным «Ушло на нарушения».
- «Ушло на нарушения» — только замечания по заправке (`transaction`) и по карте за день (`card_period`) с решением «Нарушение»; заправка считается один раз; аннулированные не входят; замечания по машине за период (`vehicle_period`) евро не несут, но входят в число нарушений.
- Сбой письма и сбой расчёта итога закрытию месяца не мешают; отказ молчаливым не бывает — результат действия называет, собран ли итог и ушло ли письмо.
- Ошибки server action — `ActionError` / коды в `{ ok: false, error }`, не `throw new Error` (в проде текст стирается); коды — в список `src/lib/i18n/action-errors.ts`.
- Чтение растущих таблиц — `readAll` с `.order()` и `.range()`; «сегодня» — `todayIn(tz)`, не UTC; независимые `await` — волнами; тяжёлый блок страницы — под `<Suspense>`.
- i18n: новые ключи только `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`, затем `npm run test:run` (паритет, `keys-exist`, глоссарий `docs/i18n-glossary.md`, «Abfahrtkontrolle»-правило: не переводить словарём). Тон строк — «ты».
- UI-изменения проверяются реально: под обычным сотрудником (`eval@kepwise.local`) и под пользователем с правом «просмотр» (`petru@kepwise.local`), на ПК и 390 px; скриншоты и временные файлы убрать за собой.
- Справочник ассистента `src/lib/assistant/app-guide.ts` правится в том же релизе (Task 12).
- Версия и заметка «Что нового» выбираются в момент выпуска (скилл `whats-new`), не этим планом. Коммиты — только по просьбе владельца; сообщение заканчивать строкой `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`. Шаги «Commit» ниже — для исполнителя, которому владелец разрешил коммитить.
- Выпуск один (решение 25): экран, снимок, примечание, письмо, PDF выходят вместе; задачи — части одной ветки.

## Review Focus

1. **Чужой или испорченный `details.summary`.** Человек с правом на топливо вставляет события в журнал и напрямую; `details.summary` может быть строкой, массивом, версией 2, без `money`. Ожидание: такой месяц читается как «закрыт без итога», страница не падает, предыдущий месяц в «Месяцах рядом» — «закрыт без итога». Тест: Task 2 (`parseSummary`, `snapshotState`).
2. **Пустой месяц и месяц без цен.** Нет заправок, нет цены продукта, нет ни одного нарушения. Ожидание: «Нарушений нет» словами, прочерк вместо нуля у оценки перерасхода, ни `NaN`, ни «−100 %», разницы без пары снимков нет. Тесты: Task 3 (`buildMonthSummary` на пустом входе), Task 7 (модель экрана), Task 9 (письмо словами).
3. **Спецсимволы и длина.** Имя водителя с `<`, `&`, `"`; примечание на 500 знаков с переводами строк. Ожидание: в HTML письма экранируется, в PDF и на экране не ломает вёрстку, обрезка по `REASON_MAX`. Тесты: Task 6 (обрезка), Task 9 (экранирование).
4. **Письмо не ушло.** Нет владельцев; у владельца пустая почта; нет ключа Resend (`sendEmail` вернул `false`); почтовый сервис завис. Ожидание: месяц закрыт, ответ действия `mail: "skipped" | "failed"`, строка в логе, ожидание не дольше `MAIL_WAIT_MS`. Тесты: Task 10.
5. **Двойное нажатие и вторая вкладка.** «Закрыть» или «Собрать итог» дважды; коллега собрал итог, пока экран был открыт. Ожидание: одно событие, второй вызов отвечает `ok` без записи и перечитывает страницу; снимок не перезаписывается. Тесты: Task 6 (`collectRefusal`), ручной прогон Task 8.

---

### Task 1: Журнал принимает второе `closed`, и оно не двигает часы закрытия

Спек требует проверить стражей вставки 250. Проверено чтением: `check`-ограничения и триггеры (`fuel_audit_month_events_stamp`, `fuel_data_head_only`, `details_object`, `verdict_returned`) вставку `closed` при уже закрытом месяце не запрещают (шапка 250, пункт «в»: «переходы состояния месяца SQL не проверяет»); других миграций, трогающих таблицу, нет. Но код читает «время последнего `closed`» в двух местах, и событие «итог собран» сдвинуло бы его: `lateSoftCutoff` (`src/lib/fuel-audit/month.ts:192`, через `activeMarks().lastClose`) перестал бы считать «появившимся после закрытия» мягкие находки, пришедшие между закрытием и сбором, и такой месяц показался бы «открыт снова» с «осталось N»; `frozenMonths` (`src/lib/fuel-audit/month-reopen.ts:181`) сравнивает время `closed` с `thresholds_changed_at` и после сбора снял бы заморозку, позволив рядовому пересчёту переписать находки закрытого месяца. Поэтому событие с `details.collected = true` пропускается в обоих местах. Функция базы `fuel_month_reopen` смотрит только на вид события и от него не страдает.

**Files:**
- Modify: `src/lib/fuel-audit/month.ts:86-106` (`activeMarks`), `src/lib/fuel-audit/month-reopen.ts:149-195` (`JournalEvent`, `lastCloseOrReopen`), `src/lib/fuel-audit/month-reopen-server.ts:36` (select журнала)
- Test: `src/lib/fuel-audit/month.test.ts`, `src/lib/fuel-audit/month-reopen.test.ts`

**Interfaces:**
- Produces: `export function isCollectedClose(e: { kind: string; details?: unknown }): boolean` в `month.ts` (true, если `kind === "closed"` и `details.collected === true`); `JournalEvent` в `month-reopen.ts` получает необязательное поле `collected?: boolean | null`.

- [ ] **Step 1: Проверить вставку на локальной базе**

Поднять стек (скилл `local-stack`), под служебной ролью вставить `closed` в уже закрытый месяц фирмы сида с `details = '{"summary":{"v":1},"collected":true}'`, `reason = 'Примечание'`. Триггеры и `check` работают для любой роли, политика покрывается ручным прогоном Task 8.
Expected: `INSERT 0 1`. Если отказ — **остановиться** и вернуть владельцу: без миграции событие «итог собран» невозможно (варианты — миграция, расширяющая `kind`, или отказ от «Собрать итог»); дальше не идти.

- [ ] **Step 2: Написать падающие тесты**

В `month.test.ts` (событие — фабрика, как в соседних тестах файла):
```ts
it("итог, собранный позже закрытия, не двигает момент закрытия", () => {
  const events = [ev("closed", "2026-11-02T10:00:00Z"), ev("closed", "2026-11-09T10:00:00Z", { collected: true })];
  const marks = activeMarks(events);
  expect(marks.lastClose?.created_at).toBe("2026-11-02T10:00:00Z");
  expect(marks.lastCloseOrReopen?.kind).toBe("closed");
  expect(marks.everClosed).toBe(true);
});
it("мягкая находка между закрытием и сбором остаётся «после закрытия»", () => {
  expect(lateSoftCutoff(activeMarks(events))).toBe("2026-11-02T10:00:00Z");
});
```
В `month-reopen.test.ts`: `frozenMonths([closed 02.11, closed 09.11 collected:true], "2026-11-05T00:00:00Z")` содержит `"2026-11"`; тот же вход без `collected` — пуст.

- [ ] **Step 3: Run — FAIL**

Run: `npx vitest run src/lib/fuel-audit/month.test.ts src/lib/fuel-audit/month-reopen.test.ts`
Expected: FAIL (`lastClose` указывает на 09.11; `frozenMonths` пуст).

- [ ] **Step 4: Реализовать**

`isCollectedClose` в `month.ts`; в `activeMarks` ветка `closed` пропускает такие события целиком (они бывают только при уже закрытом месяце, статус от этого не меняется). В `month-reopen.ts` `lastCloseOrReopen` пропускает событие с `collected === true`. В `month-reopen-server.ts` select журнала: `"month, kind, created_at, collected:details->collected"`.

- [ ] **Step 5: Run — PASS**

Run: `npx vitest run src/lib/fuel-audit` — Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/lib/fuel-audit/month.ts src/lib/fuel-audit/month-reopen.ts src/lib/fuel-audit/month-reopen-server.ts src/lib/fuel-audit/month.test.ts src/lib/fuel-audit/month-reopen.test.ts
git commit -m "fix(fuel-audit): событие «итог собран» не двигает момент закрытия месяца"
```

---

### Task 2: Тип снимка, разбор и чтение из журнала

**Files:**
- Create: `src/lib/fuel-audit/month-summary.ts`
- Test: `src/lib/fuel-audit/month-summary.test.ts`

**Interfaces:**
- Consumes: `activeMarks`, `isCollectedClose`, `MonthKey`, `MonthStatusKind`, `normalizeStatus` (`month.ts`); `FuelAuditMonthEvent`, `FuelProduct`, `VehicleType` (`@/types/database`).
- Produces (все — в `month-summary.ts`):
```ts
export const SUMMARY_VERSION = 1;
export type SummaryVerdict = "ok" | "wrong_vehicle" | "violation";
export type SummaryPerson = {
  key: string;                                   // BlockOwner.key: "emp:<id>" | "card:<id>" | "cardnum:<n>" | "veh:<id>" | "other"
  kind: "person" | "card" | "vehicle" | "other";
  refId: string | null;                          // employeeId | cardId | vehicleId; null у cardnum и other
  cardNumber: string | null;                     // только карта вне реестра (cardnum:)
  cardIds: string[]; vehicleIds: string[];
  violations: number; fills: number;
  liters: number;                                // только дизель и бензин, 2 знака
  netEur: number;                                // только заправки и карта-день, 2 знака
  streak: number;                                // ≥ 1: этот месяц и подряд идущие перед ним
  findingIds: string[];
};
export type MonthSummarySnapshot = {
  v: typeof SUMMARY_VERSION; month: MonthKey;
  money: {
    spentNet: number; liveFills: number; unpricedFills: number;
    priceSource: "invoice" | "contract" | "mixed" | "none";
    violationNet: number; violationFills: number; violationLiters: number;
    overNorm: { liters: number; vehicles: number; estimateEur: number | null; unpricedFindings: number };
  };
  counts: { violations: number; peopleWithViolations: number };
  prevMonthHadSnapshot: boolean;
  people: SummaryPerson[];                       // ВСЕ блоки с нарушениями, порядок: streak ↓, netEur ↓, key
  outcome: { ok: number; wrongVehicle: number; violation: number; byRule: { key: string; n: number }[] }; // ≤ 4 + {key:"other"}
  fleet: { product: FuelProduct; median: number | null; estimated: boolean;
           groups: { key: string; make: string; model: string; vehicleType: VehicleType; size: number; median: number | null }[] }; // ≤ 3
  data: {
    objectionDeadline: string | null; noConsumption: number; kmReadings: number; kmPlanGapVehicles: number; manualBound: number;
    halves: { half: 1 | 2; state: "matches" | "accepted" | "no_invoice_accepted" | "not_reconciled" }[];
  };
  decisions: { id: string; v: SummaryVerdict }[];  // решения замечаний месяца на момент закрытия
};
export function previousMonths(month: MonthKey, n: number): MonthKey[];   // от ближнего к дальнему: ("2026-01", 2) → ["2025-12","2025-11"]
export function parseSummary(raw: unknown): MonthSummarySnapshot | null;  // null: не объект, v ≠ 1, нет money/counts/people/decisions нужных типов
export type SnapshotState =
  | { state: "never_closed" } | { state: "reopened" }
  | { state: "closed_no_summary" }
  | { state: "snapshot"; summary: MonthSummarySnapshot; event: Pick<FuelAuditMonthEvent, "id" | "actor_id" | "created_at" | "reason" | "details"> };
export function snapshotState(events: readonly Pick<FuelAuditMonthEvent, "id" | "kind" | "actor_id" | "created_at" | "reason" | "details">[]): SnapshotState;
export function decisionsChanged(summary: MonthSummarySnapshot, current: readonly { id: string; status: FuelAuditFindingStatus; resolved_gone: boolean }[]): number;
export type ColumnWord = "running" | "reopened" | "closed_no_summary" | "before_start" | "empty";
export type MonthColumn = { kind: "snapshot"; summary: MonthSummarySnapshot } | { kind: "word"; word: ColumnWord };
export function monthColumn(status: MonthStatusKind, state: SnapshotState): MonthColumn;
export function deltaOf(current: number | null, previous: number | null): number | null; // current − previous в сотых; null, если любое null
```

- [ ] **Step 1: Написать падающие тесты** (фикстура `valid()` — минимальный корректный снимок)

```ts
it("previousMonths переходит через границу года", () => {
  expect(previousMonths("2026-01", 3)).toEqual(["2025-12", "2025-11", "2025-10"]);
});
it("parseSummary отвергает чужое", () => {
  for (const bad of [null, "x", [], {}, { v: 2 }, { ...valid(), v: 2 }, { ...valid(), money: null }, { ...valid(), people: "no" }])
    expect(parseSummary(bad)).toBeNull();
  expect(parseSummary(valid())).toEqual(valid());
});
it("snapshotState: последний closed решает; без summary — closed_no_summary", () => {
  expect(snapshotState([]).state).toBe("never_closed");
  expect(snapshotState([closed("t1", { summary: valid() }), reopened("t2")]).state).toBe("reopened");
  expect(snapshotState([closed("t1", { summary: valid() }), reopened("t2"), closed("t3", {})]).state).toBe("closed_no_summary");
  expect(snapshotState([closed("t1", {}), closed("t2", { summary: valid(), collected: true })]).state).toBe("snapshot");
  expect(snapshotState([closed("t1", { summary: "мусор" })]).state).toBe("closed_no_summary");
});
it("decisionsChanged считает расхождения с нынешними решениями", () => {
  const s = { ...valid(), decisions: [{ id: "a", v: "violation" }, { id: "b", v: "ok" }] };
  expect(decisionsChanged(s, [{ id: "a", status: "ok", resolved_gone: false }, { id: "b", status: "checked", resolved_gone: false }])).toBe(1); // старое checked = ok
  expect(decisionsChanged(s, [{ id: "a", status: "open", resolved_gone: false }])).toBe(1);   // вернули в «открыто»
  expect(decisionsChanged(s, [{ id: "z", status: "violation", resolved_gone: false }])).toBe(1); // решение по находке, которой в снимке не было (там — «открыто»)
  expect(decisionsChanged(s, [{ id: "a", status: "violation", resolved_gone: true }])).toBe(0);  // ушедшие не считаем
});
it("monthColumn: слова для месяцев без снимка", () => {
  expect(monthColumn("running", { state: "never_closed" })).toEqual({ kind: "word", word: "running" });
  expect(monthColumn("in_work", { state: "never_closed" })).toEqual({ kind: "word", word: "running" });
  expect(monthColumn("reopened", { state: "reopened" })).toEqual({ kind: "word", word: "reopened" });
  expect(monthColumn("closed", { state: "closed_no_summary" })).toEqual({ kind: "word", word: "closed_no_summary" });
  expect(monthColumn("before_start", { state: "never_closed" })).toEqual({ kind: "word", word: "before_start" });
  expect(monthColumn("empty", { state: "never_closed" })).toEqual({ kind: "word", word: "empty" });
});
it("deltaOf: без пары нет разницы", () => {
  expect(deltaOf(100.1, 50.05)).toBe(50.05);
  expect(deltaOf(10, null)).toBeNull();
  expect(deltaOf(0, 120)).toBe(-120);          // абсолютная разница, процентов нет
});
```
`monthColumn`: статусы `running`, `waiting_invoice`, `in_work`, `ready` → слово `running`; `closed` со снимком → `snapshot`.

- [ ] **Step 2: Run — FAIL**

Run: `npx vitest run src/lib/fuel-audit/month-summary.test.ts` — Expected: FAIL (module not found).

- [ ] **Step 3: Реализовать `month-summary.ts`**

Типы и функции строго по сигнатурам выше. `snapshotState` берёт последнее из `closed`/`reopened` по `created_at` (при равенстве — порядок прихода) БЕЗ пропуска «собранных» (здесь они как раз несут снимок); `closed` без валидного `details.summary` (проходит `parseSummary`) — `closed_no_summary`; старый снимок до повторного `closed` без итога не используется. `deltaOf` округляет до сотых.

- [ ] **Step 4: Run — PASS**

Run: `npx vitest run src/lib/fuel-audit/month-summary.test.ts` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/fuel-audit/month-summary.ts src/lib/fuel-audit/month-summary.test.ts
git commit -m "feat(fuel-audit): тип снимка итога месяца, разбор и чтение из журнала"
```

---

### Task 3: Расчёт итога — деньги, нарушения, люди

**Files:**
- Create: `src/lib/fuel-audit/month-summary-build.ts`
- Test: `src/lib/fuel-audit/month-summary-build.test.ts`

**Interfaces:**
- Consumes: типы Task 2; `summarize` (`totals.ts`), `lineNet` (`line-net.ts`), `normalizeStatus` (`month.ts`), `BlockOwner` (`person-blocks.ts`), `FindingRow` (`findings-query.ts`).
- Produces:
```ts
export type SummaryTx = {
  id: string; employee_id: string | null; card_id: string | null; card_number_raw: string; occurred_local: string;
  employee: { full_name: string } | null; vehicle_id: string | null;
  liters: number; product: FuelProduct; net_amount: number | null; voided_at: string | null;
  doc_statement_id: string | null; doc_net_amount: number | null; vehicle_override_id: string | null;
  // + поля TotalsInput для summarize: pump_amount_gross, price_id, resolution, station_id, doc_gross_amount
};
export type SummaryInput = {
  month: MonthKey;
  findings: readonly FindingRow[];                         // находки ЭТОГО месяца, как их считает загрузчик
  txs: readonly SummaryTx[];                               // заправки месяца (в т.ч. аннулированные)
  owners: ReadonlyMap<string, BlockOwner>;                 // findingOwners(...)
  previous: ReadonlyMap<MonthKey, MonthSummarySnapshot | null>; // пять предыдущих месяцев; null — снимка нет
  analytics: AnalyticsForSummary;                          // Task 4
  view: ViewForSummary;                                    // Task 4
};
export function buildMonthSummary(input: SummaryInput): MonthSummarySnapshot;
```
(`AnalyticsForSummary` и `ViewForSummary` добавляет Task 4; здесь `buildMonthSummary` заполняет `fleet`, `data`, `outcome` заглушками нулей, Task 4 их заменяет.)

Правила расчёта (решения плана, не спека): «нарушение» — находка с `normalizeStatus(status) === "violation"` и `!resolved_gone`; деньги и литры нарушений считаются по заправкам, найденным как в `rowsOfFinding` ТОЛЬКО для `transaction` и `card_period`; `vehicle_period` в евро и литры не идёт; литры — только дизель и бензин; `priceSource`: ни одной живой строки — `none`, у всех живых `doc_statement_id` — `invoice`, ни у одной — `contract`, иначе `mixed`; средняя цена продукта — сумма `lineNet` по живым заправкам с ценой ÷ их литры; перерасход — находки правила `N` с решением «Нарушение», `details.overLiters` × средняя цена `details.product`; нет цены продукта — находка идёт в `unpricedFindings`, а при `estimateEur` без единой оценённой находки — `null`; `overNorm.vehicles` — разные `vehicle_id`.

- [ ] **Step 1: Написать падающие тесты** (фикстуры: две заправки A = 100.10 €, 40 л дизеля и B = 50.05 €, 20 л дизеля, аннулированная V = 999 €, заправка без цены U, AdBlue-заправка D = 10 € 5 л)

```ts
it("потрачено — живые заправки, аннулированные и без цены отдельно", () => {
  const s = buildMonthSummary(input({ txs: [A, B, V, U] }));
  expect(s.money.spentNet).toBe(150.15);
  expect(s.money.liveFills).toBe(3);
  expect(s.money.unpricedFills).toBe(1);
  expect(s.money.priceSource).toBe("contract");
});
it("заправка под двумя нарушениями считается один раз, машина за период евро не несёт", () => {
  const f = [viol("f1", "transaction", { tx: "A" }), viol("f2", "card_period", { card: "c1" }) /* охватывает A и B */, viol("f3", "vehicle_period", { vehicle: "v1" })];
  const s = buildMonthSummary(input({ txs: [A, B], findings: f }));
  expect(s.money.violationNet).toBe(150.15);
  expect(s.money.violationFills).toBe(2);
  expect(s.counts.violations).toBe(3);                // vehicle_period в число входит
});
it("литры нарушений — только дизель и бензин", () => {
  const s = buildMonthSummary(input({ txs: [A, D], findings: [viol("f1", "transaction", { tx: "A" }), viol("f2", "transaction", { tx: "D" })] }));
  expect(s.money.violationFills).toBe(2);
  expect(s.money.violationLiters).toBe(40);
});
it("перерасход: литры сверх нормы × средняя цена продукта; нет цены — прочерк", () => {
  const E = tx({ id: "E", product: "diesel", liters: 100, net_amount: 150 });         // цена 1.50 €/л
  const n = viol("n1", "vehicle_period", { vehicle: "v1" }, { rule: "N", details: { overLiters: 12.5, product: "diesel" } });
  expect(buildMonthSummary(input({ txs: [E], findings: [n] })).money.overNorm)
    .toEqual({ liters: 12.5, vehicles: 1, estimateEur: 18.75, unpricedFindings: 0 });
  expect(buildMonthSummary(input({ txs: [], findings: [n] })).money.overNorm)
    .toEqual({ liters: 12.5, vehicles: 1, estimateEur: null, unpricedFindings: 1 });
});
it("повтор: цепочка подряд идущих месяцев со снимком и нарушением блока", () => {
  const prev = new Map([["2026-10", snap({ people: [p("emp:a"), p("emp:b")] })], ["2026-09", snap({ people: [p("emp:a")] })], ["2026-08", snap({ people: [] })]]);
  const s = buildMonthSummary(input({ findings: [viol("f1", "transaction", { tx: "A" })], owners: owner("f1", "emp:a"), previous: prev }));
  expect(s.people[0]).toMatchObject({ key: "emp:a", streak: 3 });
  expect(s.prevMonthHadSnapshot).toBe(true);
});
it("прошлого снимка нет — цепочки нет, и это записано", () => {
  const s = buildMonthSummary(input({ findings: [viol("f1", "transaction", { tx: "A" })], owners: owner("f1", "emp:a"), previous: new Map([["2026-10", null]]) }));
  expect(s.people[0].streak).toBe(1);
  expect(s.prevMonthHadSnapshot).toBe(false);
});
it("порядок людей: повторы, затем сумма; peopleWithViolations — только блоки-люди", () => { /* a: streak 2, 10 €; b: streak 1, 90 €; карта c: streak 1, 5 € → a, b, c; peopleWithViolations = 2 */ });
it("пустой месяц: нули, null у оценки, без NaN", () => {
  const s = buildMonthSummary(input({ txs: [], findings: [] }));
  expect(s.money).toMatchObject({ spentNet: 0, liveFills: 0, priceSource: "none", violationNet: 0 });
  expect(s.money.overNorm.estimateEur).toBeNull();
  expect(s.people).toEqual([]);
  expect(JSON.stringify(s)).not.toMatch(/NaN|null,"estimated":NaN/);
});
```

- [ ] **Step 2: Run — FAIL**

Run: `npx vitest run src/lib/fuel-audit/month-summary-build.test.ts` — Expected: FAIL (module not found).

- [ ] **Step 3: Реализовать `buildMonthSummary` — деньги, `counts`, `people`, `decisions`, `prevMonthHadSnapshot`**

Суммы — в целых сотых (как `totals.ts`). `decisions` — все не-`open` находки месяца без `resolved_gone`, вердикт через `normalizeStatus`. Цепочка: идти по `previousMonths(month, 5)` от ближнего; нет снимка или блока с таким `key` — стоп. Деньги блока — по тем же правилам, что общие.

- [ ] **Step 4: Run — PASS**

Run: `npx vitest run src/lib/fuel-audit/month-summary-build.test.ts` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/fuel-audit/month-summary-build.ts src/lib/fuel-audit/month-summary-build.test.ts
git commit -m "feat(fuel-audit): расчёт итога месяца — деньги, нарушения, люди и повторы"
```

---

### Task 4: Расчёт итога — исход аудита, расход парка, данные и хвосты

**Files:**
- Modify: `src/lib/fuel-audit/month-summary-build.ts`
- Test: `src/lib/fuel-audit/month-summary-build.test.ts`

**Interfaces:**
- Consumes: `buildGroups`, `GroupMember` (`groups.ts`), `splitForMonth` (`findings-query.ts`, группа `decided`), `ruleNameKey`, `MonthInput`/`HalfState`/`blockingHalves` (`month.ts`), `MonthView` (`month-server.ts`), `AnalyticsVehicle`.
- Produces:
```ts
export type AnalyticsForSummary = {
  product: FuelProduct; medianConsumption: number | null;
  vehicles: readonly Pick<AnalyticsVehicle, "consumption" | "estimated" | "odoDoubt" | "groupKey" | "make" | "model" | "vehicleType" | "product">[];
};
export type ViewForSummary = Pick<MonthView, "input" | "summary" | "deadline">;
```
`buildMonthSummary` теперь заполняет `outcome`, `fleet`, `data` по `input.analytics` и `input.view`.

Правила (решения плана): `outcome` — по группе `decided` из `splitForMonth(findings, null)` (тот же набор, что в строке шага «Находки»); `byRule` — четыре самых частых `ruleNameKey` по убыванию `n` (при равенстве — по ключу), остальные — одной записью `{ key: "other", n }`; пустые не пишутся. `fleet.groups` — три самые большие по `size` группы из машин с расходом > 0 и без `odoDoubt` (как `counted` в `analytics-groups.tsx`), `median` — `buildGroups(...).median`, `make/model/vehicleType` — первой машины группы; `fleet.estimated` — любая учтённая машина `estimated`. `data.kmReadings` — число находок `rule === "K"` и `details.reason === "readings"`, `kmPlanGapVehicles` — разные `vehicle_id` у `K` с `details.reason === "plan_gaps"`, `manualBound` — живые заправки с `vehicle_override_id != null`, `noConsumption` и `objectionDeadline` — из `view.summary` / `view.deadline`; `halves[i].state`: `reconcile === false` → `not_reconciled`; счёт есть и сходится → `matches`; иначе действующее принятие со снимком `no_invoice` → `no_invoice_accepted`, с `net_diff` → `accepted` (берётся из `activeMarks(view.input.events).acceptedHalves`).

- [ ] **Step 1: Написать падающие тесты**

```ts
it("исход: три решения и пять видов — четыре частых и «остальные»", () => {
  const f = [...many("A1", 3), ...many("A2", 2), ...many("A3", 2), ...many("A4", 1), ...many("A5", 1), ...many("A6", 1)]; // все с решением
  const s = buildMonthSummary(input({ findings: f }));
  expect(s.outcome.byRule.map((r) => r.key)).toEqual(["auditRuleTwoInRow", "auditRuleOverTank", "auditRuleSmallFill", "auditRuleOffDay", "other"]);
  expect(s.outcome.byRule.at(-1)).toEqual({ key: "other", n: 2 });
});
it("расход парка: три самые большие группы, оценка помечена", () => {
  const s = buildMonthSummary(input({ analytics: analytics4groups() }));
  expect(s.fleet.groups).toHaveLength(3);
  expect(s.fleet.groups[0].size).toBeGreaterThanOrEqual(s.fleet.groups[1].size);
  expect(s.fleet.estimated).toBe(true);                 // одна из учтённых машин estimated
});
it("машина с сомнительным одометром в медианы групп не идёт", () => { /* odoDoubt → не в size */ });
it("данные и хвосты: сверка, ручная привязка, километры", () => {
  const s = buildMonthSummary(input({ view: viewWith({ halves: [matches(), acceptedNoInvoice()], deadline: "2026-12-05" }), findings: [kReadings(), kPlanGaps("v1"), kPlanGaps("v1"), kPlanGaps("v2")], txs: [A, { ...B, vehicle_override_id: "o1" }] }));
  expect(s.data).toEqual({ objectionDeadline: "2026-12-05", noConsumption: 0, kmReadings: 1, kmPlanGapVehicles: 2, manualBound: 1,
    halves: [{ half: 1, state: "matches" }, { half: 2, state: "no_invoice_accepted" }] });
});
it("фирма счета не сверяет — not_reconciled", () => { /* reconcile:false */ });
```

- [ ] **Step 2: Run — FAIL**

Run: `npx vitest run src/lib/fuel-audit/month-summary-build.test.ts` — Expected: FAIL (поля `outcome/fleet/data` — заглушки).

- [ ] **Step 3: Реализовать недостающие поля `buildMonthSummary`** по правилам выше.

- [ ] **Step 4: Run — PASS**

Run: `npx vitest run src/lib/fuel-audit/month-summary-build.test.ts` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/fuel-audit/month-summary-build.ts src/lib/fuel-audit/month-summary-build.test.ts
git commit -m "feat(fuel-audit): итог месяца — исход аудита, расход парка, данные и хвосты"
```

---

### Task 5: Серверная сборка входа — один вход для закрытия, сбора и страницы

**Files:**
- Create: `src/lib/fuel-audit/month-summary-server.ts`
- Test: `src/lib/fuel-audit/month-summary-server.guard.test.ts` (сторож по образцу `month-server.guard.test.ts`)

**Interfaces:**
- Consumes: `getTransactions` (`query.ts`), `getFindings`, `ruleNameKey` (`findings-query.ts`), `getAnalytics`, `comparisonPeriod` (`analytics-query.ts`), `vehiclePeriodDrivers` (`vehicle-drivers-server.ts`), `companyScope` (`finding-details-server.ts`), `findingOwners` (`person-blocks.ts`), `resolvePeriod` (`period.ts`), `readAll` (`@/lib/supabase/paged`), `buildMonthSummary`, `snapshotState`, `previousMonths`.
- Produces:
```ts
/** Журнал закрытия/открытия месяцев — для чтения снимков. Под RLS сессии. */
export async function readSnapshotEvents(session: OrgSessionContext, months: readonly MonthKey[]): Promise<Map<MonthKey, SnapshotState>>;
/** Итог месяца по нынешнему состоянию. Бросает при сбое любого чтения: неполный итог выглядел бы точным. */
export async function assembleMonthSummary(session: OrgSessionContext, view: MonthView): Promise<MonthSummarySnapshot>;
```

Решения плана: гард — сессия приходит из `requireFuelEdit()` (закрытие/сбор) и `requireFuelRead` внутри `getAnalytics`/`companyScope` (страница); `period = resolvePeriod("month", `${month}-01`)`, заправки и находки — головы (`fuelOrgId(session)`); находки месяца — те, чьи id есть в `view.input.findings` (как на странице); машины для водителей — `findings.vehicle_id`; `readSnapshotEvents` читает ТОЛЬКО события `closed`/`reopened` пяти месяцев (`readAll`, `.in("month", …)`, `.order("created_at").order("id").range(a, b)`), не весь журнал; `assembleMonthSummary` читает первой волной заправки, находки, `getAnalytics(session, tz, period, comparisonPeriod(period, "prev"))` и `readSnapshotEvents(session, previousMonths(month, 5))`, второй — `vehiclePeriodDrivers`.

- [ ] **Step 1: Написать падающий сторож**

Тест читает исходник `month-summary-server.ts` и проверяет: нет `createAdminClient(` (всё через сессию и `companyScope`), нет `select("*")`, каждое чтение растущей таблицы — через `readAll`, файл начинается с `import "server-only"`. Образец проверок — `month-server.guard.test.ts` и `src/lib/qa/unbounded-select.test.ts`.

- [ ] **Step 2: Run — FAIL**

Run: `npx vitest run src/lib/fuel-audit/month-summary-server.guard.test.ts` — Expected: FAIL (файла нет).

- [ ] **Step 3: Реализовать обе функции** по сигнатурам и решениям выше.

- [ ] **Step 4: Run — PASS, затем сторожа проекта**

Run: `npx vitest run src/lib/fuel-audit/month-summary-server.guard.test.ts src/lib/qa` — Expected: PASS.

- [ ] **Step 5: Ручная сверка на локальной базе**

Одноразовым скриптом (в scratchpad, потом удалить) вызвать `assembleMonthSummary` для закрытого месяца сида и сверить: `money.spentNet` равен «Потрачено» экрана «Аналитика» за тот же месяц; `counts.violations` равен числу замечаний «Нарушение» на шаге «Находки».
Expected: числа совпадают.

- [ ] **Step 6: Commit**

```bash
git add src/lib/fuel-audit/month-summary-server.ts src/lib/fuel-audit/month-summary-server.guard.test.ts
git commit -m "feat(fuel-audit): серверная сборка итога месяца"
```

---

### Task 6: Закрытие со снимком и примечанием, «Собрать итог», строка журнала

**Files:**
- Modify: `src/lib/fuel-audit/month-actions.ts` (чистые решения), `src/lib/actions/fuel-month.ts:98-147` (`closeMonth`) и новый `collectMonthSummary`, `src/lib/i18n/action-errors.ts:153` (коды), `src/components/fuel-audit/month/month-journal.tsx:78-85` (событие `closed`)
- Modify: словарь действий статистики (сторож `src/lib/activity/event-labels.test.ts` назовёт файл, если имя `collectFuelMonthSummary` без подписи)
- Test: `src/lib/fuel-audit/month-actions.test.ts`, тест журнала рядом с `month-journal` (если нет — `src/lib/fuel-audit/month-text.test.ts`)

**Interfaces:**
- Consumes: `assembleMonthSummary` (Task 5), `snapshotState` (Task 2), `closeDetails`, `cleanReason`, `closeRefusal`, `writeMonthEvents`, `monthGate`.
- Produces (в `month-actions.ts` и `fuel-month.ts`):
```ts
export function closeEventDetails(view: ActionMonthView, summary: MonthSummarySnapshot | null, collected: boolean): Record<string, unknown>;
// { ...closeDetails(view), ...(summary ? { summary } : {}), ...(collected ? { collected: true } : {}) }
export function collectRefusal(view: ActionMonthView): "fuelSummaryNotClosed" | "already" | null;
// status !== "closed" → "fuelSummaryNotClosed"; уже есть снимок (snapshotState.state === "snapshot") → "already"
export type CloseResult = { ok: boolean; error?: string; summary?: "saved" | "missing"; mail?: "sent" | "skipped" | "failed" };
export async function closeMonth(month: string, note?: string): Promise<CloseResult>;          // note → reason события, cleanReason
export async function collectMonthSummary(month: string, note?: string): Promise<CloseResult>; // событие closed + collected:true
```
Новые коды ответа (оба — в список `action-errors.ts` и в словарь 6 локалей): `fuelSummaryNotClosed` («Итог собирают только у закрытого месяца»), `fuelSummaryFailed` («Итог не собрался — попробуй ещё раз, месяц остался как был»).

- [ ] **Step 1: Написать падающие тесты**

```ts
it("closeEventDetails: снимок и признак сбора", () => {
  expect(closeEventDetails(view, null, false)).toEqual({ excluded: 0, no_consumption: 0, accepted_halves: 0 });
  expect(closeEventDetails(view, snap, true)).toMatchObject({ summary: snap, collected: true });
  expect(Object.keys(closeEventDetails(view, null, false))).not.toContain("summary");
});
it("collectRefusal", () => {
  expect(collectRefusal(openView)).toBe("fuelSummaryNotClosed");
  expect(collectRefusal(closedViewNoSummary)).toBeNull();
  expect(collectRefusal(closedViewWithSummary)).toBe("already");
  expect(collectRefusal(reopenedView)).toBe("fuelSummaryNotClosed");
});
it("примечание обрезается по REASON_MAX и режутся пробелы", () => {
  expect(cleanReason(` ${"я".repeat(600)} `)).toHaveLength(REASON_MAX);
});
```
Журнал: событие `closed` с `details.collected === true` — заголовок `fuelJournalSummaryCollected`; у обычного `closed` заголовок прежний; у обоих `reason` показывается как `extra` строкой под счётчиками (если он не пуст).

- [ ] **Step 2: Run — FAIL**

Run: `npx vitest run src/lib/fuel-audit/month-actions.test.ts` — Expected: FAIL (`closeEventDetails` не определена).

- [ ] **Step 3: Реализовать чистые функции в `month-actions.ts`** и ключ журнала: `npm run i18n:add -- fuelJournalSummaryCollected "Zusammenfassung erstellt" "Итог собран" "Rezumat generat" "Summary compiled" "Özet oluşturuldu" "Podsumowanie zebrane"`, а также `fuelSummaryNotClosed` и `fuelSummaryFailed` (формулировки по глоссарию, тон «ты»).

- [ ] **Step 4: Подключить к действиям**

`closeMonth(month, note?)`: после `closeRefusal(view) === null` — `let summary = null; try { summary = await assembleMonthSummary(session, view); } catch (e) { console.error("[fuel-month] close: summary", month, e); }`; запись `writeMonthEvents(session, [{ month, kind: "closed", reason: cleanReason(note), details: closeEventDetails(view, summary, false) }])`; ответ `{ ok: true, summary: summary ? "saved" : "missing" }`. Прочие ветки не меняются.
`collectMonthSummary(month, note?)`: `requireFuelEdit()` → `parseMonthKey` → `loadView` → `collectRefusal` (`already` → `unchanged()`, остальное → `{ ok: false, error }` и `trackAction`) → `assembleMonthSummary` (сбой → `{ ok:false, error:"fuelSummaryFailed" }`, события нет) → `writeMonthEvents` с `collected: true` → `trackAction(session, "collectFuelMonthSummary", …)` → `done()`. Пересчёта и `openStaleClosed` нет.

- [ ] **Step 5: Run — PASS, затем сторожа**

Run: `npx vitest run src/lib/fuel-audit src/lib/activity src/lib/i18n` — Expected: PASS (паритет, `keys-exist`, `event-labels`).

- [ ] **Step 6: Ручная проверка действия на локальной базе**

Закрыть открытый месяц сида с примечанием: в журнале одно `closed` с `details.summary` и `reason`; повторный вызов `collectMonthSummary` у месяца со снимком отвечает `ok` без нового события.
Expected: строк журнала ровно столько, сколько ожидалось (`select kind, reason, details ? 'summary', details->>'collected' from fuel_audit_month_events …`).

- [ ] **Step 7: Commit**

```bash
git add src/lib/fuel-audit/month-actions.ts src/lib/fuel-audit/month-actions.test.ts src/lib/actions/fuel-month.ts src/lib/i18n src/components/fuel-audit/month/month-journal.tsx src/lib/activity
git commit -m "feat(fuel-audit): закрытие месяца со снимком итога и примечанием, действие «Собрать итог»"
```

---

### Task 7: Модель и блок «Итог месяца» на экране

**Files:**
- Create: `src/lib/fuel-audit/month-summary-screen.ts` (чистая модель), `src/components/fuel-audit/month/month-summary.tsx` (вёрстка, серверный компонент), `src/components/fuel-audit/month/month-summary-section.tsx` (асинхронная обёртка с чтениями)
- Modify: `src/app/(app)/fuel/audit/[month]/page.tsx` (вставка перед первым шагом, `<Suspense>`), `src/lib/personnel/erasure.ts:43-48` (вынести литерал в константу)
- Test: `src/lib/fuel-audit/month-summary-screen.test.ts`

**Interfaces:**
- Consumes: типы и функции Task 2, `loadMonthViews` (для двух предыдущих месяцев), `readSnapshotEvents`, `companyScope`, `getSubjectLabels`/пачки `subjectLabels` (подписи машин и карт), `actorNames`, `eventActorName`.
- Produces:
```ts
// erasure.ts
export const ERASED_EMPLOYEE_NAME = "Gelöschte Person";   // erasedEmployeePatch использует её же
// month-summary-screen.ts
export type PeopleDirectory = {
  employees: ReadonlyMap<string, { name: string; archived: boolean }>;   // нет в карте — стёрта или удалена
  plates: ReadonlyMap<string, string>; cards: ReadonlyMap<string, string>;
};
export type PersonLine = {
  key: string; kind: SummaryPerson["kind"];
  title: string | null;            // имя человека; null — имени нет (стёрто/удалено) или это карта/машина
  former: boolean;                 // «уже не работает» (archived)
  erased: boolean;                 // имя стёрто по ст. 17 → показываем карты и госномера
  cards: string[]; plates: string[]; vehicleGone: boolean;  // «машина удалена»
  violations: number; liters: number; netEur: number; streak: number; findingIds: string[];
};
export type SummaryScreenModel = {
  summary: MonthSummarySnapshot;
  note: string; signedBy: string | null; signedAt: string; collected: boolean;
  changedDecisions: number;
  people: { shown: PersonLine[]; more: number };           // shown ≤ PEOPLE_SHOWN (5)
  prevMissingNote: boolean;                                // у прошлого месяца нет снимка
  columns: { month: MonthKey; column: MonthColumn }[];     // этот месяц, затем два предыдущих
  fleetPrev: ReadonlyMap<string, number | null>;           // median предыдущего снимка по ключу группы
};
export const PEOPLE_SHOWN = 5;
export function buildSummaryScreen(p: {
  month: MonthKey; state: Extract<SnapshotState, { state: "snapshot" }>; signedBy: string | null;
  directory: PeopleDirectory; currentFindings: Parameters<typeof decisionsChanged>[1];
  neighbours: readonly { month: MonthKey; status: MonthStatusKind; state: SnapshotState }[];   // два предыдущих, ближний первым
}): SummaryScreenModel;
```
Блоки по спеку, в порядке: примечание (первой строкой, если не пусто) и строка «Итог на момент закрытия: <кто>, <дата и время>» (у собранного — «Итог собран: …»); при `changedDecisions > 0` — строка над итогом; 1) Деньги — три плитки; 2) Месяцы рядом — таблица (строки: потрачено, ушло на нарушения, нарушений, людей с нарушениями, медиана расхода; название месяца — ссылка `/fuel/audit/<month>`; разница к прошлому месяцу только при снимках у обоих, абсолютная, без процентов); 3) «С кем говорить» (в блоке: имя/карты/госномера, число нарушений, литры и сумма, метка «N-й месяц подряд» при `streak ≥ 2`, комментарий аудитора — читается СЕЙЧАС из решений находок блока, ссылка к шагу «Находки» с якорем блока; «Нарушений нет» при пустом списке; «Ещё N» под `<details>`; строка «Прошлый месяц без итога: повторы не определить» при `prevMissingNote`); 4) «Чем кончился аудит»; 5) «Расход парка» (три группы, ссылка на `analyticsHref(period)`); 6) «Данные и хвосты». «≈» — у оценки перерасхода всегда и у расхода парка при `fleet.estimated`. Состояния секции: статус `closed` + снимок → блок; `closed` без снимка → строка «Месяц закрыт, итог не собрался»/«закрыт без итога» и (при праве «изменять») кнопка Task 8, при праве «просмотр» — «Итог соберёт тот, кто закрывает месяц»; `reopened` с `everClosed` → «Итог появится, когда месяц снова закроют»; остальные статусы — ничего.

- [ ] **Step 1: Написать падающие тесты `buildSummaryScreen`**

```ts
it("человек уволен — метка, имя на месте", () => {
  const m = build({ people: [p("emp:a")], directory: dir({ "a": { name: "Ion Popescu", archived: true } }) });
  expect(m.people.shown[0]).toMatchObject({ title: "Ion Popescu", former: true, erased: false });
});
it("имя стёрто (нет в карте или «Gelöschte Person») — карты и госномера вместо имени", () => {
  for (const d of [dir({}), dir({ a: { name: ERASED_EMPLOYEE_NAME, archived: true } })]) {
    const line = build({ people: [{ ...p("emp:a"), cardIds: ["c1"], vehicleIds: ["v1"] }], directory: { ...d, cards: new Map([["c1", "7001"]]), plates: new Map([["v1", "KW BL 21"]]) } }).people.shown[0];
    expect(line).toMatchObject({ title: null, erased: true, cards: ["7001"], plates: ["KW BL 21"] });
  }
});
it("машины уже нет — vehicleGone", () => { /* vehicleIds: ["v9"], plates пуст → vehicleGone: true, plates: [] */ });
it("шесть блоков: пять видны, один под «Ещё»", () => {
  const m = build({ people: Array.from({ length: 6 }, (_, i) => p(`emp:${i}`)) });
  expect(m.people.shown).toHaveLength(5); expect(m.people.more).toBe(1);
});
it("нарушений нет — пустой список, ничего не падает", () => { expect(build({ people: [] }).people).toEqual({ shown: [], more: 0 }); });
it("прошлого снимка нет — строка о повторах", () => { expect(build({ prevHad: false }).prevMissingNote).toBe(true); });
it("решения сменили после закрытия", () => { expect(build({ current: [{ id: "a", status: "ok", resolved_gone: false }], decisions: [{ id: "a", v: "violation" }] }).changedDecisions).toBe(1); });
it("колонки месяцев рядом: слова и снимки", () => { /* ближний — closed_no_summary → word; дальний — snapshot */ });
```

- [ ] **Step 2: Run — FAIL**

Run: `npx vitest run src/lib/fuel-audit/month-summary-screen.test.ts` — Expected: FAIL.

- [ ] **Step 3: Реализовать `buildSummaryScreen`, `ERASED_EMPLOYEE_NAME`** (в `erasure.ts` заменить литерал на константу; тест `erasure` не должен измениться).

- [ ] **Step 4: Run — PASS**

Run: `npx vitest run src/lib/fuel-audit/month-summary-screen.test.ts src/lib/personnel` — Expected: PASS.

- [ ] **Step 5: Реализовать компоненты и подключить к странице**

`month-summary-section.tsx` — `async` серверный компонент: берёт `view` (уже загруженный страницей) и `session`, читает `loadMonthViews(orgId, tz, previousMonths(month, 2))`, `snapshotState(view.input.events)`, имена (`actorNames`), справочник людей (`companyScope(session).db.from("employees").select("id, full_name, archived_at").in("organization_id", scope.orgIds).in("id", ids)` пачками по 100) и подписи машин и карт; страница вставляет `<Suspense fallback={<SummarySkeleton />}>` перед первым шагом и рендерит секцию только при `status ∈ {closed, reopened}`. Ключи словаря `fuelSum*` добавляются через `npm run i18n:add` (список — по блокам выше: заголовки шести блоков, подписи плиток, «Нарушений нет», «Ещё {n}», «{n}-й месяц подряд», «Прошлый месяц без итога: повторы не определить», «Итог на момент закрытия: {who}, {date}», «Итог собран: {who}, {date}», «После закрытия изменено решений: {n}. Итог показывает решения на момент закрытия», слова колонок `идёт аудит / открыт снова / закрыт без итога / до начала аудита / нет заправок`, «машина удалена», «уже не работает», «Месяц закрыт, итог не собрался», «Итог появится, когда месяц снова закроют», «Итог соберёт тот, кто закрывает месяц», хвосты «Срок возражения», «Машин без проверенного расхода», «Проверь показания пробега», «Пробег: план неполный», «Привязано вручную», «Сверка счетов»). Вёрстка: плитки в три колонки на ПК и в одну на 390 px, без горизонтальной прокрутки; числа `tabular-nums`; тексты из словаря.

- [ ] **Step 6: Визуальная проверка**

Под `eval@kepwise.local` и `petru@kepwise.local`, ПК и 390 px: закрытый месяц со снимком, месяц без снимка, открытый снова, месяц с тремя нарушениями и с семью (проверить «Ещё N»), пустой месяц; сменить решение «Нарушение» → «В порядке» в закрытом месяце и убедиться, что строка «изменено решений» появилась, а числа итога не изменились. Скриншоты — только подтверждающие, потом удалить.
Expected: без ошибок консоли, без горизонтальной прокрутки, часть под `<Suspense>` стримится.

- [ ] **Step 7: Commit**

```bash
git add src/lib/fuel-audit/month-summary-screen.ts src/lib/fuel-audit/month-summary-screen.test.ts src/components/fuel-audit/month src/app/\(app\)/fuel/audit src/lib/personnel/erasure.ts src/lib/i18n
git commit -m "feat(fuel-audit): блок «Итог месяца» на экране закрытого месяца"
```

---

### Task 8: Окно закрытия с примечанием и «Собрать итог»

**Files:**
- Create: `src/components/fuel-audit/month/summary-note-action.tsx` (клиентский)
- Modify: `src/components/fuel-audit/month/month-footer.tsx:44-60` (кнопка закрытия), `src/components/fuel-audit/month/month-summary-section.tsx` (кнопка сбора)
- Test: `src/lib/fuel-audit/month-summary-note.test.ts` (чистая часть: подготовка текста)

**Interfaces:**
- Consumes: `closeMonth`, `collectMonthSummary`, `REASON_MAX`, `useGuardedSubmit`, `errorCode`.
- Produces:
```ts
export function SummaryNoteAction(props: {
  mode: "close" | "collect";
  month: string;
  disabled?: boolean;           // «Закрыть»: closable === false
  label: string; submitLabel: string;
}): JSX.Element;
export function noteForSubmit(raw: string): string;   // trim + обрезка REASON_MAX; "" допустим (поле необязательное)
```
Поведение: кнопка раскрывает форму на месте (как `ReasonAction`), поле `textarea` «Примечание к итогу» с подписью «Попадёт в итог и в письмо руководителю», `maxLength={REASON_MAX}`, счётчик знаков, кнопки «Отмена» и подтверждения; пустое примечание разрешено. Ответ `summary === "missing"` → под кнопкой строка «Месяц закрыт, итог не собрался» (и страница всё равно перечитывается); `mail === "failed"` отдельным текстом человеку не показывается (письмо — побочное; лог на сервере), `error` — через `tError`. Кнопка «Закрыть месяц» остаётся неактивной при `!closable`, как сейчас.

- [ ] **Step 1: Написать падающий тест**

```ts
it("noteForSubmit", () => {
  expect(noteForSubmit("  ")).toBe("");
  expect(noteForSubmit("a".repeat(700))).toHaveLength(REASON_MAX);
  expect(noteForSubmit(" у 33 машин D37 пробег оценочный ")).toBe("у 33 машин D37 пробег оценочный");
});
```

- [ ] **Step 2: Run — FAIL.** Run: `npx vitest run src/lib/fuel-audit/month-summary-note.test.ts` — Expected: FAIL.

- [ ] **Step 3: Реализовать `noteForSubmit`** (рядом с `cleanReason`, без дублирования логики: вызывает её) **и компонент**; подменить кнопку в `month-footer.tsx` на `SummaryNoteAction mode="close"`; в `month-summary-section.tsx` показать `mode="collect"` только при праве «изменять» и состоянии `closed_no_summary`. Ключи: `fuelSumNoteLabel`, `fuelSumNoteHint` («Попадёт в итог и в письмо руководителю»), `fuelSumCollect` («Собрать итог»), `fuelSumNoteCount`.

- [ ] **Step 4: Run — PASS.** Run: `npx vitest run src/lib/fuel-audit src/lib/i18n` — Expected: PASS.

- [ ] **Step 5: Ручной прогон в браузере (обычный сотрудник, затем «просмотр»)**

Закрыть месяц с примечанием из 500 знаков и с переводами строк → на экране примечание первой строкой итога; закрыть второй месяц без примечания; у месяца без снимка нажать «Собрать итог» → блок появился, статус месяца не изменился, в журнале «Итог собран»; открыть вторую вкладку со старым экраном и нажать «Собрать итог» повторно → ответ без ошибки, второго события нет; под `petru` кнопок нет, стоит строка «Итог соберёт тот, кто закрывает месяц».
Expected: всё перечисленное выполняется.

- [ ] **Step 6: Commit**

```bash
git add src/components/fuel-audit/month src/lib/fuel-audit src/lib/i18n
git commit -m "feat(fuel-audit): примечание аудитора в окне закрытия и кнопка «Собрать итог»"
```

---

### Task 9: Письмо — сборщик темы и html

**Files:**
- Create: `src/lib/email/fuel-month-summary.ts`
- Test: `src/lib/email/fuel-month-summary.test.ts`

**Interfaces:**
- Consumes: `SummaryScreenModel`, `PersonLine`, `PEOPLE_SHOWN` (Task 7), `t`, `tFormat`, `Locale` (`@/lib/i18n/messages`), `formatNumber`/`formatDateTime` (`@/lib/i18n/datetime`), образец — `src/lib/email/chat-report.ts` (чистая функция, собственный `esc`).
- Produces:
```ts
export type FuelMonthMailInput = {
  locale: Locale; timezone: string; companyName: string; monthLabel: string;
  model: Pick<SummaryScreenModel, "summary" | "note" | "signedBy" | "signedAt" | "collected">;
  people: PersonLine[];                    // не больше PEOPLE_SHOWN, имена уже подставлены
  moreCount: number;                       // «ещё N — в KEPwise»
  url: string;                             // siteUrl + "/fuel/audit/<month>"
  replaces: null | { spentNet: number; violations: number; reason: string; signedAt: string };  // повторное закрытие
};
export function fuelMonthSummaryEmail(input: FuelMonthMailInput): { subject: string; html: string };
```
Правила письма (спек): тема — «Итог месяца <месяц> — <фирма>», при `replaces` — «Итог обновлён: …»; в теле: заголовок, примечание (если есть), деньги (потрачено, ушло на нарушения, перерасход с «≈»/прочерком), число нарушений и людей, расход парка, блок «С кем говорить» с именами (метка «N-й месяц подряд», «уже не работает», карты и госномера вместо стёртого имени), «ещё N — в KEPwise», кнопка «Открыть итог в KEPwise», строка «Итог действителен на момент закрытия»; нет нарушений — одна фраза словами, без блока людей и без нулей; при `replaces` — абзац «Заменяет итог от <дата>: причина открытия, Потрачено было → стало, нарушений было → стало»; все вставляемые строки — через `esc`; даты — в поясе фирмы.

- [ ] **Step 1: Написать падающие тесты**

```ts
it("имена и примечание экранируются", () => {
  const { html } = fuelMonthSummaryEmail(input({ note: "<b>x</b> & \"y\"", people: [line({ title: "O'Neil <script>alert(1)</script>" })] }));
  expect(html).not.toContain("<script>");
  expect(html).toContain("O&#39;Neil &lt;script&gt;");
  expect(html).toContain("&lt;b&gt;x&lt;/b&gt; &amp; &quot;y&quot;");
});
it("нарушений нет — словами, без нулей и без блока людей", () => {
  const { html } = fuelMonthSummaryEmail(input({ violations: 0, people: [] }));
  expect(html).toContain(t("de", "fuelSumMailNoViolations"));
  expect(html).not.toContain(t("de", "fuelSumMailTalkTo"));
});
it("пять имён и «ещё 3»", () => { /* people.length 5, moreCount 3 → html содержит tFormat(de, "fuelSumMailMore", {n:"3"}) */ });
it("повторное закрытие: тема и абзац о замене", () => {
  const r = fuelMonthSummaryEmail(input({ replaces: { spentNet: 1000, violations: 4, reason: "новый счёт", signedAt: "2026-11-09T10:00:00Z" } }));
  expect(r.subject).toContain(t("de", "fuelSumMailUpdatedPrefix"));
  expect(r.html).toContain("новый счёт");
});
it("оценка перерасхода помечена «≈»; без цены — прочерк", () => {
  expect(html(input({ estimateEur: 18.75 }))).toContain("≈");
  expect(html(input({ estimateEur: null }))).toMatch(/—/);
});
it("язык получателя: тот же снимок на ru и de даёт разные темы", () => { expect(subject("ru")).not.toBe(subject("de")); });
```

- [ ] **Step 2: Run — FAIL.** Run: `npx vitest run src/lib/email/fuel-month-summary.test.ts` — Expected: FAIL.

- [ ] **Step 3: Реализовать `fuelMonthSummaryEmail`** и ключи `fuelSumMail*` (`Subject`, `Updated`, `UpdatedPrefix`, `NoViolations`, `TalkTo`, `More`, `Open`, `Valid`, `Replaces`, `ReplacesWas`) через `npm run i18n:add`; вёрстка — inline-стили, как у `chat-report.ts`, на узкий экран телефона.

- [ ] **Step 4: Run — PASS.** Run: `npx vitest run src/lib/email src/lib/i18n` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/email/fuel-month-summary.ts src/lib/email/fuel-month-summary.test.ts src/lib/i18n
git commit -m "feat(fuel-audit): письмо с итогом месяца — тема и html"
```

---

### Task 10: Отправка письма владельцам после записи события

**Files:**
- Create: `src/lib/fuel-audit/month-summary-mail-server.ts`
- Modify: `src/lib/actions/fuel-month.ts` (`closeMonth`, `collectMonthSummary`: вызов после успешной записи)
- Test: `src/lib/fuel-audit/month-summary-mail.test.ts` (чистые части), расширение сторожа `month-summary-server.guard.test.ts`

**Interfaces:**
- Consumes: `fuelMonthSummaryEmail` (Task 9), `buildSummaryScreen` и справочник людей (Task 7), `sendEmail` (`src/lib/email/send.ts`), `emailsByUserIds` (`@/lib/auth/user-emails`), `createAdminClient`, `siteUrl` (`@/lib/site`), `resolveLocale`, `snapshotState`.
- Produces:
```ts
export const MAIL_WAIT_MS = 6000;
export function mailRecipientIds(members: readonly { user_id: string; is_owner: boolean; is_active: boolean }[]): string[];  // активные владельцы, без повторов
export function withTimeout<T>(p: Promise<T>, ms: number, onTimeout: T): Promise<T>;
export function replacedSummary(events: readonly Pick<FuelAuditMonthEvent, "kind" | "created_at" | "reason" | "reason_code" | "details">[]): FuelMonthMailInput["replaces"];
  // прежний снимок = последнее closed со снимком ДО текущего; причина = reason последнего reopened между ними; нет прежнего → null
export async function notifyOwners(session: OrgSessionContext, view: MonthView, summary: MonthSummarySnapshot, ctx: { note: string; signedAt: string }): Promise<"sent" | "skipped" | "failed">;
```
Правила: получатели — активные участники ГОЛОВНОЙ организации (`fuelOrgId(session)`) с `is_owner = true`; адрес — `emailsByUserIds(admin, ids)` (пустой адрес — пропуск); язык — `profiles.locale` получателя через `resolveLocale`; пояс — `organizations.timezone` головы; имена в письме читаются в момент отправки через `companyScope(session)` (тот же справочник, что на экране) и в журнал не пишутся; PDF — Task 11 (здесь вложение необязательно: `attachments` пуст); письмо уходит КАЖДОМУ владельцу отдельно, итог `sent`, если хотя бы одно ушло, `skipped` — если получателей нет или нет ни одного адреса (строка в логе), `failed` — все `sendEmail` вернули `false` либо исключение (строка в логе); отправку вызывает действие: `const mail = await withTimeout(notifyOwners(...).catch(logAndFail), MAIL_WAIT_MS, "failed")` и кладёт результат в ответ; перед выбором между этим подходом и `after()` (`next/server`, уже используется в `src/lib/actions/chat.ts`) прочитать `node_modules/next/dist/docs/01-app/03-api-reference/04-functions/after.md`: спек требует отправку ДО ответа, поэтому `after()` — только запасной вариант, если на проде функция обрывает ожидание.

- [ ] **Step 1: Написать падающие тесты**

```ts
it("получатели — активные владельцы, без повторов", () => {
  expect(mailRecipientIds([m("u1", true, true), m("u1", true, true), m("u2", true, false), m("u3", false, true)])).toEqual(["u1"]);
  expect(mailRecipientIds([])).toEqual([]);
});
it("withTimeout отдаёт запасное значение, если почта зависла", async () => {
  await expect(withTimeout(new Promise<string>(() => {}), 10, "failed")).resolves.toBe("failed");
  await expect(withTimeout(Promise.resolve("sent"), 1000, "failed")).resolves.toBe("sent");
});
it("replacedSummary: прежний снимок, причина открытия", () => {
  const r = replacedSummary([closed("t1", { summary: snapA }), reopened("t2", "новый счёт"), closed("t3", { summary: snapB })]);
  expect(r).toMatchObject({ spentNet: snapA.money.spentNet, violations: snapA.counts.violations, reason: "новый счёт" });
  expect(replacedSummary([closed("t1", { summary: snapA })])).toBeNull();
});
```
Сторож: в файле нет `select("*")`, каждый запрос `organization_members` фильтруется `.eq("organization_id", …)`, письмо отправляется только после записи события (порядок вызовов в `closeMonth`: `writeMonthEvents` раньше `notifyOwners` — проверка по тексту исходника).

- [ ] **Step 2: Run — FAIL.** Run: `npx vitest run src/lib/fuel-audit/month-summary-mail.test.ts` — Expected: FAIL.

- [ ] **Step 3: Реализовать** функции по сигнатурам и правилам выше; в `closeMonth` и `collectMonthSummary` вызвать после успешной записи события и только если снимок собран; письмо повторного закрытия — `replaces = replacedSummary(view.input.events)` (события ДО текущей записи).

- [ ] **Step 4: Run — PASS.** Run: `npx vitest run src/lib/fuel-audit src/lib/email` — Expected: PASS.

- [ ] **Step 5: Прогон на локальной базе**

С ключом Resend в `.env.local` (или без него — тогда ожидается `mail: "failed"` и строка в логе) закрыть месяц: у владельца фирмы сида письмо приходит с именами; у фирмы без владельцев — `mail: "skipped"`; с неверным ключом — месяц закрыт, `mail: "failed"`.
Expected: закрытие успешно во всех трёх случаях.

- [ ] **Step 6: Commit**

```bash
git add src/lib/fuel-audit src/lib/actions/fuel-month.ts
git commit -m "feat(fuel-audit): письмо владельцам фирмы после закрытия месяца"
```

---

### Task 11: PDF-вложение

**Files:**
- Create: `src/lib/fuel-audit/month-summary-pdf.tsx`
- Modify: `src/lib/fuel-audit/month-summary-mail-server.ts` (вложение)
- Test: `src/lib/fuel-audit/month-summary-pdf.test.tsx`

**Interfaces:**
- Consumes: `SummaryScreenModel`, `PersonLine`, `prepareReportFonts`, `REPORT_FONT_STACK` (`@/lib/reports/render/fonts`), образец вёрстки и `renderToBuffer` — `src/lib/tourenplanung/courier-month-pdf.tsx`, `EmailAttachment` (`send.ts`).
- Produces:
```ts
export type SummaryPdfInput = { locale: Locale; timezone: string; companyName: string; monthLabel: string;
  model: SummaryScreenModel; peopleAll: PersonLine[] };   // в PDF — ВСЕ блоки людей, не пять
export async function renderMonthSummaryPdf(input: SummaryPdfInput): Promise<Buffer>;
export function summaryPdfFileName(month: MonthKey): string;   // "kepwise-fuel-summary-2026-10.pdf"
```
A4 портрет, шрифт отчётов (кириллица и ro/tr/pl), те же шесть блоков в том же порядке, примечание сверху, подвал «Итог действителен на момент закрытия» и дата в поясе фирмы; список людей разворачивается целиком (в письме — пять, в PDF — все). Вложение — `{ filename, content: buffer.toString("base64") }`; PDF не собрался (исключение, пустой буфер) — письмо уходит без вложения, в логе строка `[fuel-month] summary pdf:`.

- [ ] **Step 1: Написать падающие тесты**

```ts
it("PDF собирается и начинается с %PDF", async () => {
  const buf = await renderMonthSummaryPdf(input());
  expect(buf.subarray(0, 4).toString()).toBe("%PDF");
  expect(buf.length).toBeGreaterThan(2000);
});
it("PDF собирается на кириллице, ro/tr/pl и спецсимволах в имени", async () => {
  for (const locale of ["de", "ru", "ro", "tr", "pl"] as const)
    await expect(renderMonthSummaryPdf(input({ locale, name: "Șerban Ğüler <&> Łukasz Иван" }))).resolves.toBeInstanceOf(Buffer);
});
it("пустой месяц без нарушений собирается", async () => { await expect(renderMonthSummaryPdf(input({ people: [] }))).resolves.toBeInstanceOf(Buffer); });
it("имя файла", () => { expect(summaryPdfFileName("2026-10")).toBe("kepwise-fuel-summary-2026-10.pdf"); });
```

- [ ] **Step 2: Run — FAIL.** Run: `npx vitest run src/lib/fuel-audit/month-summary-pdf.test.tsx` — Expected: FAIL.

- [ ] **Step 3: Реализовать PDF и подключить вложение** в `notifyOwners` (собирается один раз на все письма). Ключи `fuelSumPdf*` (только если нужны отдельные заголовки; общие `fuelSum*` переиспользовать).

- [ ] **Step 4: Run — PASS.** Run: `npx vitest run src/lib/fuel-audit` — Expected: PASS.

- [ ] **Step 5: Визуальная проверка PDF**

Собрать PDF фикстурой (скрипт в scratchpad), открыть, проверить глазами: русские и немецкие буквы, нет наезжающих колонок, 12 людей помещаются с переносом на вторую страницу, примечание на 500 знаков не обрезается. Удалить временные файлы.
Expected: читается, без пустых квадратов вместо букв.

- [ ] **Step 6: Commit**

```bash
git add src/lib/fuel-audit/month-summary-pdf.tsx src/lib/fuel-audit/month-summary-pdf.test.tsx src/lib/fuel-audit/month-summary-mail-server.ts src/lib/i18n
git commit -m "feat(fuel-audit): PDF итога месяца во вложении письма"
```

---

### Task 12: Справочник ассистента и итоговая проверка

**Files:**
- Modify: `src/lib/assistant/app-guide.ts` (раздел аудита топлива, искать `4) «Находки»`, стр. ~3397; а также строки о закрытии месяца ~3474–3537 — формулировки «закрыть/открыть снова» дополнить)
- Test: `src/lib/assistant/app-guide.test.ts` (существующий сторож), новые тесты не пишутся

**Interfaces:**
- Consumes: итоговое поведение Tasks 1–11.
- Produces: абзац справочника: что такое «Итог месяца» (замораживается при закрытии, «как было при закрытии»; не меняется, пока месяц не откроют и не закроют снова); порядок блоков; примечание аудитора необязательно, вводится при закрытии; «Собрать итог» у месяцев, закрытых раньше, ничего не открывает и не пересчитывает; письмо уходит владельцам фирмы с именами водителей и PDF, сбой письма закрытию не мешает; пометка «После закрытия изменено решений: N»; итог только у закрытого месяца; оценка перерасхода помечена «≈» и не складывается с точной суммой; блок «С кем говорить» видят все с правом «Топливо».

- [ ] **Step 1: Перечитать соседние разделы справочника** (шаги месяца, «Открыть снова», выгрузка Excel, «Аналитика») и найти утверждения, которые стали неверны: «закрыл — и всё» и подобные; внести правку абзацем выше в том же разделе.

- [ ] **Step 2: Полный прогон проверок**

Run:
```bash
npm run lint
npm run test:run
npm run build
npm run qa:routes
```
Expected: lint без ошибок; все тесты зелёные (паритет 6 локалей, `keys-exist`, глоссарий, `app-guide`, `event-labels`, `unbounded-select`, `utc-dates`, `delete-result`, `action-error`); сборка проходит; `qa:routes` без новых отказов у маршрута `/fuel/audit/[month]`.

- [ ] **Step 3: Прогон в браузере по `docs/QA.md`**

Под `eval@kepwise.local` и `petru@kepwise.local`, ПК и 390 px: закрыть месяц (с примечанием и без), собрать итог у месяца без снимка, открыть и закрыть снова, сменить решение в закрытом месяце, проверить «Месяцы рядом», «Ещё N», письмо (почта и PDF у владельца), журнал месяца («Итог собран»). Проверить, что у `petru` нет кнопок записи и стоит строка «Итог соберёт тот, кто закрывает месяц».
Expected: сценарии из Task 7 и Task 8 повторяются без расхождений; консоль чистая.

- [ ] **Step 4: Агенты проверки до слияния**

Запустить `integration-seams` (после плана из нескольких задач), `slice-check` и `qa-time`/`qa-rights-ux` на изменённых файлах; замечания исправить.
Expected: критичных находок нет.

- [ ] **Step 5: Commit**

```bash
git add src/lib/assistant/app-guide.ts
git commit -m "docs(assistant): справочник — итог месяца в аудите топлива"
```

Заметка «Что нового» и версия — скилл `whats-new` в момент выпуска, после слияния свежего `main`; миграций у выпуска нет, `supabase/CLOUD.md` не меняется.
