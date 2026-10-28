# Мастерская: партии на складе (FIFO), правка и удаление закупки — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Склад запчастей помнит партии: каждая закупка — своя цена; списание берёт «сначала старые»; стоимость склада и цена запчасти в ремонте считаются по партиям; история на проде пересчитывается; на экране «Закупки» вместо «Это ошибка» — меню «⋯» с «Редактировать» и «Удалить».

**Architecture:** Партия = приход без ремонта в `workshop_movements` (новой таблицы партий нет). Разбор «из какой партии сколько ушло» хранится в append-only таблице `workshop_lot_takes`, которую пишет только база: триггер `after insert` на журнале (функция `workshop_lot_allocate`) разбирает расход по FIFO, гасит «непокрытое» новым приходом, отвязывает списания при сторно и переносит их при правке закупки (`workshop_purchase_edit`). Цена строки ремонта со склада (`unit_price`, новая `line_total`, `price_known`) выводится из разборов функцией `workshop_part_reprice`; ручная цена защищена флагом `price_manual`. Миграция 279 сама проигрывает весь журнал по `created_at` и пересчитывает ремонты. Чистая логика показа (остатки партий, стоимость, состав списания, «осталось X из Y») — в `src/lib/workshop/lots.ts`.

**Tech Stack:** Next.js App Router (см. `node_modules/next/dist/docs/`), React 19, Supabase (Postgres + RLS, функции `security definer`), vitest, Tailwind.

**Spec:** `docs/superpowers/specs/2026-10-28-workshop-fifo-lots-design.md` — план ссылается на его параграфы (§); исполнитель читает оба.

## Global Constraints

- Ветка `feat/workshop-fifo-lots`; одна сессия — одна ветка. Перед началом `git fetch origin && npm run prepare`.
- **Коммиты — только по решению владельца** (AGENTS.md): шаги «Commit» исполняются, если владелец разрешил коммитить по задачам; иначе копим в рабочем дереве и коммитим списком файлов (не `git add -A`) в конце. Сообщение коммита заканчивать строкой `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`.
- Миграция одна: `supabase/migrations/20261028120000_279_workshop_lots_fifo.sql`; номер 279 проверен по всем `origin/*` 28.10 (максимум 278 в `main`). Применённые миграции не правим (хук). После неё `npm run db:reset` → `docker restart supabase_kong_kepwise` → `npm run seed` — **одной сессией и с предупреждением владельцу** (стек общий). В облако миграцию применяет владелец: отдать полным текстом в чат + `npm run qa:cloud`; до сверки `CLOUD.md` зависимый код не пушится.
- Таблица мастерской — только `company_id` (как 246), без `organization_id`; RLS через `module_company_ids('maintenance')` / `edit_company_ids('maintenance')`; `qa:rls` и `qa:grants` после миграции.
- Каждая вью `ai.*` — `with (security_barrier = true)`, права только `ai_reader` (сторож `ai-views-barrier.test.ts`).
- Выборки `workshop_movements` и `workshop_lot_takes` — только через `readAll` с `.order()` и `.range()` (сторож `unbounded-select.test.ts`; `workshop_lot_takes` добавить в список `GROWING`).
- Ошибки server actions — `new ActionError("код")`, на клиенте `errorCode(e)`; отказы функций базы — `raise exception '<код>' using errcode = 'P0001'`.
- Даты — `todayIn(tz)` / `repair_today(org)`, не UTC.
- i18n: новые ключи только через `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`; правка существующих — во всех 6 блоках. Немецкий — якорь: партия на складе запчастей — **Zugang** («Bestand nach Zugängen», «Zugang vom 27.10.2026»), не «Charge» (это производственная партия) и не «Los»; записать в `docs/i18n-glossary.md`.
- Суммы — до центов по строке (`cents`), одно правило на экран, досье, выгрузку и ассистента: строка запчасти = `line_total`.
- `src/lib/assistant/app-guide.ts` правится в том же коммите, что экраны; «Что нового» — скилл `whats-new` до `/ship`.
- UI-изменения проверяются глазами (скриншоты через Playwright, прод-сборка не нужна); временные артефакты убрать.

## Review Focus

Случаи, которые спек подразумевает, но ни один тест ниже сам не поймал бы; у каждого — тест в задаче-владельце:

1. Два списания одной позиции в одной секунде из двух сессий не разбирают одну штуку дважды (замок `pg_advisory_xact_lock` по позиции) — SQL-проверка в задаче 2 (две транзакции `psql` подряд с `begin … select pg_sleep`).
2. Возврат из ремонта после правки закупки (у строки есть `take(старая)`, `return(старая)`, `take(новая)`) возвращает ровно `quantity` и только в новую партию — нетто по партии, тест в задаче 1 (`netTakesByLot`) и SQL-проверка в задаче 2.
3. Закупка внесена задним числом (дата раньше партий с остатком): следующее списание берёт её первой, а уже сделанные разборы не меняются — тест `allocateFifo` на порядок в задаче 1 и SQL-проверка в задаче 2.
4. Удаление закупки, из которой списали в **завершённый** ремонт: строка ремонта → «цена неизвестна», в журнале этапов `done / edited`, сумма ремонта уменьшилась; верная закупка потом возвращает цену — SQL-проверка в задаче 2.
5. Строка ремонта 1 × 2,50 + 2 × 3,00 = 8,50: на экране «3 × 2,83 € = 8,50 €» + состав, в досье и выгрузке те же 8,50, а не 8,49 — тесты `linePrice` в задаче 1 и `repair-sums.test` в задаче 6.

---

### Task 1: Чистая логика партий — `src/lib/workshop/lots.ts`

**Files:**
- Create: `src/lib/workshop/lots.ts`, `src/lib/workshop/lots.test.ts`
- Modify: `src/lib/workshop/logic.ts:107-115` (убрать `stockValue`), `src/lib/workshop/logic.test.ts` (убрать его тесты)
- Create: `src/lib/qa/stock-value-lots.test.ts` (сторож)

**Interfaces:**
- Produces (`lots.ts`, без I/O):
  - `export type LotTake = { id: string; lot_id: string; movement_id: string; quantity: number; direction: "take" | "return" }`
  - `export type LotSource = { id: string; quantity: number; unit_price: number | null; occurred_on: string; created_at: string; supplier: string; is_adjustment: boolean }` — приход без ремонта (`isFreeReceipt`), отменённые (есть сторно) вызывающий НЕ отсеивает: у них остаток 0 и так.
  - `export type LotBalance = LotSource & { taken: number; remaining: number }` — `taken = Σ take − Σ return` по партии, `remaining = quantity − taken`, до сотых.
  - `export function lotBalances(lots: LotSource[], takes: LotTake[]): LotBalance[]` — порядок FIFO: `occurred_on, created_at, id` по возрастанию.
  - `export function liveLots(balances: LotBalance[]): LotBalance[]` — `remaining > 0`, тот же порядок (та, что уйдёт первой, — первая).
  - `export function stockValueFromLots(balances: LotBalance[]): number` — Σ `remaining × unit_price` по партиям с ценой и `remaining > 0`, до центов.
  - `export function unpricedRemaining(balances: LotBalance[]): number` — Σ `remaining` партий без цены (`> 0` → позиция «без цены»).
  - `export function uncoveredQty(balances: LotBalance[], balance: number): number` — `max(0, Σ remaining − balance)` до сотых; инвариант §2.10: `> 0` только при `balance < 0`.
  - `export function allocateFifo(lots: { id: string; remaining: number; unit_price: number | null }[], quantity: number): { takes: { lotId: string; quantity: number; unitPrice: number | null }[]; uncovered: number }` — вход уже в FIFO-порядке; партии с `remaining ≤ 0` пропускаются.
  - `export function netTakesByLot(takes: LotTake[], movementIds: string[]): Map<string, number>` — нетто (`take − return`) по `lot_id` для набора движений одной строки ремонта; нули выкинуты.
  - `export type TakeSegment = { lotId: string | null; quantity: number; unitPrice: number | null; occurredOn: string | null; supplier: string | null }` — `lotId: null` = «без партии».
  - `export function takeSegments(movement: { id: string; quantity: number }, takes: LotTake[], lots: Map<string, LotSource>): TakeSegment[]` — состав расхода: по партиям в FIFO-порядке партий, плюс хвост «без партии» = `quantity − Σ take` (только `direction = "take"` этого движения), если > 0.
  - `export function linePrice(segments: TakeSegment[], quantity: number): { unitPrice: number; lineTotal: number; priceKnown: boolean }` — `priceKnown` ⇔ нет сегмента без партии и без цены и `Σ quantity === quantity`; `lineTotal = cents(Σ qty × price)`, `unitPrice = cents(lineTotal / quantity)`; не известна → `{0, 0, false}`.
  - `export function lotUsage(b: Pick<LotBalance, "quantity" | "remaining">): "untouched" | "partial" | "exhausted"`.
  - `export function lotTakenSummary(lotId: string, takes: LotTake[], partByMovement: Map<string, { repairId: string; vehicleLabel: string | null; occurredOn: string }>): { quantity: number; repairs: { repairId: string; vehicleLabel: string | null; occurredOn: string }[] }` — что уже списано из партии (нетто, по `movement_id` → ремонт; свободные списания — в `quantity`, в `repairs` нет).

- [ ] **Step 1: Тесты `lots.test.ts`** (значения из спека):

```ts
describe("lotBalances / liveLots", () => {
  it("две партии 10 по 2,50 и 6 по 3,00, списано 12: первая пуста, во второй осталось 4; порядок старые сверху", …);
  it("закупка задним числом (occurred_on раньше) встаёт первой, хотя created_at позже", …);
  it("возврат (direction return) увеличивает remaining той же партии", …);
});
describe("stockValueFromLots / unpricedRemaining", () => {
  it("10 × 2,50 + 6 × 3,00 остаток 16 → 43,00 (не 48)", …);
  it("партия без цены в стоимость не входит, unpricedRemaining = её остаток", …);
  it("отрицательного remaining нет в сумме", …);
});
describe("allocateFifo", () => {
  it("5 из [3 по 2,50; 10 по 3,00] → [3 @2,50; 2 @3,00], uncovered 0", …);
  it("пустые партии пропускаются; 7 из [0; 4 @1] → [4 @1], uncovered 3", …);
  it("дробные литры: 0,7 из [0,5; 1] → [0,5; 0,2]", …);
});
describe("netTakesByLot", () => {
  it("take(A 3) + return(A 3) + take(B 3) → только B: 3", …);
});
describe("takeSegments / linePrice", () => {
  it("1 × 2,50 + 2 × 3,00 → lineTotal 8,50, unitPrice 2,83, priceKnown true", …);
  it("сегмент без партии → priceKnown false, 0/0", …);
  it("партия без цены → priceKnown false", …);
});
describe("uncoveredQty", () => {
  it("Σ remaining 0, balance −5 → 5; Σ remaining 4, balance 4 → 0", …);
});
describe("lotTakenSummary", () => {
  it("3 в ремонт A, 2 в ремонт B, 1 свободно → quantity 6, repairs [A, B]", …);
});
```

- [ ] **Step 2: Запустить — убедиться, что падают** (`npx vitest run src/lib/workshop/lots.test.ts`, FAIL: module not found).
- [ ] **Step 3: Реализовать `lots.ts`** по интерфейсам выше; округление — `cents` из `@/lib/maintenance/calc` для денег и `Math.round(x*100)/100` для количеств.
- [ ] **Step 4: Убрать `stockValue` из `logic.ts`** и его тесты из `logic.test.ts`; `npx vitest run src/lib/workshop` — PASS (сайты вызова `stockValue` в страницах временно ломают `tsc` — чинятся в задаче 3).
- [ ] **Step 5: Сторож `src/lib/qa/stock-value-lots.test.ts`**: читает `src/app/(app)/workshop/stock/page.tsx`, `src/lib/workshop/query.ts`, `src/lib/workshop/overview.ts`, `src/components/workshop/workshop-overview.tsx` и падает, если где-то есть `balance * ` рядом с `lastUnitPrice` или строка `stockValue(`; в тексте падения — почему (стоимость склада считается по партиям, 279).
- [ ] **Step 6: Commit** `feat(workshop): чистая логика партий склада (FIFO, остатки, состав списания)`.

---

### Task 2: Миграция 279 — разборы, функции, витрины, проигрыш истории

**Files:**
- Create: `supabase/migrations/20261028120000_279_workshop_lots_fifo.sql`
- Modify: `src/types/database.ts:736-755` (`RepairPart`: `+ line_total: number; + price_manual: boolean`), `:843-865` (`WorkshopMovement`: `+ replaces_id: string | null`), добавить `export interface WorkshopLotTake`
- Modify: `src/lib/qa/unbounded-select.test.ts` (`GROWING` + `"workshop_lot_takes"`)
- Modify: `src/lib/qa/ai-views-barrier.test.ts` — без правок, только прогон

**Interfaces (Produces — база):**
- Таблица `public.workshop_lot_takes (id uuid pk, company_id uuid not null → organizations on delete cascade, item_id uuid not null → workshop_items on delete cascade, lot_id uuid not null → workshop_movements on delete cascade, movement_id uuid not null → workshop_movements on delete cascade, quantity numeric(10,2) not null check (> 0), direction text not null check (direction in ('take','return')), created_at timestamptz not null default now())`. Индексы: `(company_id, item_id)`, `(lot_id)`, `(movement_id)`. RLS: select — `company_id in (select module_company_ids('maintenance'))`; insert/update/delete политик нет; `revoke insert, update, delete on workshop_lot_takes from authenticated, anon`; `grant select … to authenticated`.
- Колонки: `workshop_movements.replaces_id uuid references workshop_movements (id)` + частичный уникальный индекс по `replaces_id`; check: `replaces_id is null or (kind = 'in' and repair_part_id is null)`. `repair_parts.line_total numeric(10,2) not null default 0 check (>= 0)`, `repair_parts.price_manual boolean not null default false`.
- Триггер `repair_parts_line_total` (`before insert or update of quantity, unit_price on repair_parts`): если `NEW.source = 'one_off'` или `NEW.price_manual` или (`TG_OP = 'INSERT'` и `NEW.line_total = 0` и `NEW.price_known`) → `line_total = round(quantity × unit_price, 2)` (демо-сид и разовые покупки вставляют строки напрямую).
- `public.workshop_lot_allocate(p_movement uuid) returns void` — security definer, `set search_path = public`; `pg_advisory_xact_lock(hashtext(item_id::text))`; по виду строки:
  - `out` без `reverses_id`: FIFO по партиям позиции (приход без ремонта, порядок `occurred_on, created_at, id`, `remaining > 0`, где `remaining = quantity − Σ take + Σ return` по `lot_id`); пишет `take`-строки; непокрытое — ничего;
  - `out` с `reverses_id` (удаление закупки, §2.9): для каждой партии-цели — `return`-строки на все нетто-`take` из неё (по `movement_id`), затем `take` сторно на всю `quantity` партии-цели (партия пуста); затронутые строки ремонта (`repair_parts` по `workshop_movements.repair_part_id` отвязанных движений) → `workshop_part_reprice(part, true)`; **под флагом `current_setting('kepwise.purchase_replace', true) = 'on'` отвязки нет** — только `take` сторно на остаток партии (правка перенесла разборы сама);
  - `in` с `repair_part_id` (возврат): по нетто `netTakesByLot` расхода той же `repair_part_id` — `return`-строки; хвост сверх нетто (непокрытая часть) — ничего;
  - `in` без `repair_part_id` (новая партия, §2.10): сначала гасит непокрытое — по расходам позиции (`out`, не сторно) в порядке `created_at, id` с `quantity − Σ take + Σ return(этого движения) > 0`, с учётом уже вернувшихся возвратов (непокрытое движения = `quantity − Σ take − (возврат по той же repair_part_id − его return-строки)`), пишет `take` на новую партию, и для каждой затронутой строки ремонта — `workshop_part_reprice(part, true)`.
  - Триггер `workshop_movements_lot_allocate after insert … for each row execute function workshop_lot_allocate_trigger()` → вызывает `workshop_lot_allocate(NEW.id)`, если `current_setting('kepwise.lot_backfill', true)` ≠ `'on'`.
- `public.workshop_part_reprice(p_part uuid, p_log boolean) returns void` — security definer: строка со склада, не `removed_at`, не `price_manual`; сегменты = нетто по партиям из `workshop_lot_takes` движений этой `repair_part_id` (расход и возврат); правило `linePrice` (§2.4/§2.10): полностью покрыта партиями с ценой → `unit_price = round(Σ/qty, 2)`, `line_total = round(Σ, 2)`, `price_known = true`; иначе `0, 0, false`. `p_log` и ремонт `done` и значения изменились → `repair_log_stage(r, 'done', 'edited')`.
- `repair_part_put_stock` (пересоздать, тело из 252): вставка `repair_parts` с `unit_price 0, price_known false, line_total 0`, вставка движения (триггер разбирает), затем `workshop_part_reprice(v_part, false)`; в движение `unit_price` — итоговая `unit_price` строки (как раньше, для истории; null если не известна).
- `repair_set_part_price` (пересоздать, тело из 253): + `price_manual = true`, `line_total = round(quantity × price, 2)`.
- `public.workshop_purchase_edit(p_old uuid, p_payload jsonb) returns uuid` — security definer; право `company_id in (select edit_company_ids('maintenance'))`, иначе `repair_no_access`; цель — приход без ремонта, не отменённый и не заменённый, иначе `workshop_purchase_gone`; payload: `occurred_on, quantity, unit_price (null = нет), supplier, note, is_adjustment`; валидация как у `repair_in_amount`/`repair_json_*` (количество > 0, дата ≤ `repair_today`, поставщик ≤ 120). Если изменились только `supplier`/`note` → `update` на месте, вернуть `p_old`. Иначе: `set_config('kepwise.purchase_replace','on', true)`; вставить новую строку (`replaces_id = p_old`, `recorded_by = verified_uid()`), под флагом триггер новой партии НЕ гасит непокрытое; перенести разборы: для каждого нетто-`take` старой партии в порядке `created_at` — `return` на старую и `take` на новую, пока хватает новой `quantity`; остальное остаётся отвязанным (`return` без `take`) — §2.16; вставить сторно старой (`kind out, quantity = старая, reverses_id = p_old, reason = 'replaced'`, `occurred_on = repair_today`); для всех затронутых строк ремонта → `workshop_part_reprice(part, true)`; затем, если у новой партии остался свободный остаток, — гашение непокрытого позиции (вызов общей внутренней функции `workshop_lot_cover_uncovered(company, item, lot)`); вернуть id новой строки. Страж `replaces_id` (в `before insert`): цель — приход без ремонта той же фирмы и позиции; флаг транзакции `on` или у цели уже есть сторно.
- `grant execute on function workshop_purchase_edit(uuid, jsonb) to authenticated`; остальные функции — `revoke all … from public, anon, authenticated` (образец 248/252).
- Витрины: `ai.stock` — `stock_value` по партиям (Σ `remaining × unit_price`), `+ unpriced_stock`; новая `ai.stock_lots with (security_barrier = true)`: `name, part_number, unit, lot_date (occurred_on), supplier, is_adjustment, quantity, remaining, unit_price, remaining_value`; `ai.repairs` — `parts_cost = round(sum(rp.line_total), 2)`; все три — `grant select … to ai_reader`, `revoke … from public, anon, authenticated`.
- Бэкфилл (в той же транзакции, после триггера): `set_config('kepwise.lot_backfill','on', true)`; `line_total = round(quantity × unit_price, 2)` всем строкам; `price_manual = true` у строк `source = 'stock' and price_known and` расход (`workshop_movements.repair_part_id = rp.id and kind = 'out'`) с `unit_price is null`; цикл по `workshop_movements order by created_at, id` → `workshop_lot_allocate(id)` **с отключённым `reprice`** (внутренняя переменная `kepwise.lot_reprice = 'off'`); затем один проход `workshop_part_reprice(part, false)` только для строк со склада, у которых сегменты полностью покрыты партиями с ценой (§2.11: непокрытые и ручные не трогаются — функция в режиме бэкфилла при `price_known false` итогах НЕ пишет); `raise notice` с числом разборов, числом пересчитанных строк и Σ «было/стало».
- Шапка миграции — журнал решений (§2.1–2.18 кратко, ссылки на спек), «Модуль доступа: 'maintenance'».

- [ ] **Step 1: Написать миграцию** по интерфейсам; шаблон — `.claude/skills/new-migration/template.sql`, образцы функций — 248 (`repair_part_put_stock`), 252 (страж сторно), 255 (витрины).
- [ ] **Step 2: Агент `migration-guard`** на файл; исправить находки.
- [ ] **Step 3: Локально** (предупредив владельца): `npm run db:reset && docker restart supabase_kong_kepwise && npm run seed`. Ожидание: миграция проходит, в выводе `NOTICE` с числами.
- [ ] **Step 4: SQL-проверки через `psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres"`** (каждая — ожидаемый результат):
  - инвариант §2.10 по каждой позиции: `Σ remaining − uncovered = остаток по журналу` → 0 строк-расхождений;
  - у строк ремонта со склада `line_total = round(Σ net_take × lot.unit_price, 2)` там, где `price_known and not price_manual` → 0 расхождений;
  - сценарий Review Focus 1: два `psql`-сеанса, `begin; insert out 3; select pg_sleep(2); commit;` параллельно при остатке 4 в одной партии → суммарно `take` 4, непокрыто 2, без дублей;
  - сценарий 2 (возврат после правки): `workshop_purchase_edit` с новой ценой → нетто по партиям у строки = только новая; `repair_remove_part` → `return` ровно `quantity` на новую;
  - сценарий 3 (закупка задним числом): после вставки прихода с более ранней `occurred_on` следующее списание берёт его; старые `take` не изменились (`count(*)` по старым id);
  - сценарий 4 (удаление при завершённом ремонте): `reverseReceipt`-вставка → `price_known false`, `line_total 0`, в `repair_stage_events` строка `done/edited`; новый приход → `price_known true` и цена партии.
- [ ] **Step 5: Типы** в `src/types/database.ts`; `npx tsc --noEmit` — ошибки только в местах, которые чинят задачи 3–6 (перечислить в отчёте).
- [ ] **Step 6: Сторожа**: `npm run qa:grants`, `npm run qa:rls` (новая таблица видна только своей фирме; клиенту нет insert/update/delete), `npx vitest run src/lib/qa/ai-views-barrier.test.ts src/lib/qa/unbounded-select.test.ts` — PASS.
- [ ] **Step 7: Commit** `feat(db): 279 — партии склада, разборы FIFO, правка и удаление закупки, пересчёт истории`.

---

### Task 3: Чтение партий и экран «Склад»

**Files:**
- Modify: `src/lib/workshop/query.ts:28-148` (`getStockOverview`), `:150-283` (`getStockItem`), `:285-385` (`getPurchases`)
- Modify: `src/lib/workshop/repair-ui.ts:14-26` (`StockPartOption`)
- Modify: `src/app/(app)/workshop/stock/page.tsx:60-120`
- Modify: `src/app/(app)/workshop/repairs/[id]/page.tsx:112-121`, `src/components/workshop/repair-forms-slot.tsx:73-82`, `src/app/(app)/fleet/[id]/page.tsx:320-329` (маппинг `StockPartOption`)
- Test: `src/lib/workshop/query.test.ts` (если есть чистые куски), `src/lib/workshop/lots.test.ts` (доп. случаи)

**Interfaces:**
- Consumes: `lotBalances`, `liveLots`, `stockValueFromLots`, `unpricedRemaining`, `uncoveredQty`, `takeSegments`, `lotUsage` из задачи 1; таблица `workshop_lot_takes`.
- Produces:
  - `StockItemRow` получает `lots: LotBalance[]` (живые, FIFO-порядок), `lotsValue: number`, `unpricedQty: number`, `nextLot: { unitPrice: number | null; remaining: number } | null`, `nextLotAfter: number | null` (цена следующей партии с остатком, если есть). `lastUnitPrice` остаётся (справка в «Стоит закупить»).
  - `getStockOverview` читает ещё `workshop_lot_takes` фирмы (`readAll`, `select("id, lot_id, movement_id, quantity, direction, item_id")`, `.order("id").range`), в той же волне `Promise.all`.
  - `getStockItem` возвращает дополнительно `lots: LotBalance[]` (все, включая пустые — карточка показывает «осталось X из Y»), `takes: LotTake[]` (позиции), `uncovered: number`; у `MovementRow` — `segments: TakeSegment[]` для расходов/возвратов, `replaced: { by: string; occurredOn: string } | null` (у старой закупки — ссылка на заменившую) и `replacesId: string | null`.
  - `getPurchases`: `PurchaseRow` получает `remaining: number`, `usage: "untouched" | "partial" | "exhausted"`, `replacedById: string | null`; строки с `replacedById` и сторно-правки (`reason = 'replaced'`) из `rows` выпадают (§3.3: заменённая в списке не показывается).
  - `StockPartOption` получает `nextLot` и `nextLotAfter` (как у `StockItemRow`); `lastUnitPrice` остаётся.
- [ ] **Step 1: Тесты** — чистые помощники, если `query.ts` их выделит (например, `purchaseRows(moves, takes)`), иначе проверка на сиде: `npx tsx -e` не нужен — хватит Step 3.
- [ ] **Step 2: Реализовать** чтение и маппинг; все новые селекты — `readAll`.
- [ ] **Step 3: Экран `/workshop/stock`**: плитка «Стоимость склада» = Σ `lotsValue`; подпись `wsStockValueUnpriced` → ссылка `?unpriced=1`; при `?unpriced=1` список — только позиции с `unpricedQty > 0`, заголовок `wsUnpricedTitle`, кнопка «Показать все» (`/workshop/stock`). В строке позиции вместо `~lastUnitPrice` — цена `nextLot` (`~`), без цены — `wsPriceNotSet`.
- [ ] **Step 4: `npx tsc --noEmit`** — чисто для задач 1–3; `npm run dev` → скриншот `/workshop/stock` под обычным сотрудником с правом мастерской: сумма совпадает с SQL `Σ remaining × unit_price` по фирме.
- [ ] **Step 5: Commit** `feat(workshop): склад читает партии, стоимость по партиям, фильтр «без цены»`.

---

### Task 4: Карточка позиции — партии, состав списания, меню закупки

**Files:**
- Modify: `src/app/(app)/workshop/stock/[id]/page.tsx` (блоки «На складе по партиям», «Закупки», «Куда ушло»)
- Create: `src/components/workshop/purchase-menu.tsx` (меню «⋯», ссылки `?edit=<id>` / `?delete=<id>`)
- Create: `src/components/workshop/delete-purchase-form.tsx` (из `reverse-receipt-button.tsx`, без `shortfall`; `taken` вместо него)
- Delete: `src/components/workshop/reverse-receipt-button.tsx`
- Modify: `src/components/workshop/purchase-form.tsx` (режим правки, см. задачу 5 — здесь только подключение)
- Modify: `src/components/workshop/movement-form.tsx`, `src/components/workshop/receipt-extras.tsx` (подсказка про цену у «Остаток / корректировка», §2.18)

**Interfaces:**
- Consumes: из задачи 3 `getStockItem` (`lots`, `takes`, `uncovered`, `segments`, `replaced`); из задачи 5 `editPurchase`, `reverseReceipt({ movementId, reason })`, `PurchaseForm` c `edit`.
- Produces:
  - `PurchaseMenu({ editHref, deleteHref }: { editHref: string; deleteHref: string })` — клиентский, как `CardActionsMenu` (иконки `pencil`, `trash`; подписи `edit`, `delete`).
  - `DeletePurchaseForm({ movementId, quantityLabel, taken, closeHref }: { movementId: string; quantityLabel: string; taken: { quantity: string; repairs: { href: string; label: string }[] } | null; closeHref: string })` — открыт сразу (страница отрисовала его по `?delete=`), причина обязательна, предупреждение `wsPurchaseDeleteTaken` при `taken`.
- [ ] **Step 1: Блок «На складе по партиям»** (`wsLotsTitle`) над «Закупками»: строки `liveLots` — дата · поставщик/`wsReceiptAdjustment` · `wsLotLeft {left} {total}` · цена · сумма остатка; итог `wsLotsValue`; при `uncovered > 0` — строка `wsLotsUncovered {qty}` в красном блоке «не сходится» (существующий `wsStockMismatch`). Пусто и `balance === 0` — блока нет.
- [ ] **Step 2: «Закупки» карточки**: у каждой живой закупки — подпись `wsLotLeft`/`wsLotAllUsed` по `lotUsage`; меню «⋯» вместо `ReverseReceiptButton`; заменённая старая строка — зачёркнута с `wsReplacedInfo {date}` (сторно с `reason = 'replaced'` в «удалённые» не идёт); удалённая — зачёркнута с `wsReversedInfo` как сейчас. По `?edit=<id>` над списком — `PurchaseForm` в режиме правки, по `?delete=<id>` — `DeletePurchaseForm` под строкой.
- [ ] **Step 3: «Куда ушло»**: у расхода/возврата под строкой — состав `segments`: «3 × 2,50 € · Zugang 27.09 · MANN + 2 × 3,00 € · …», хвост без партии — `wsTakeNoLot {qty}`.
- [ ] **Step 4: Подсказка §2.18** в `ReceiptExtras` при `isAdjustment` или пустой цене: `wsReceiptNoPriceHint`.
- [ ] **Step 5: Скриншоты** карточки `OIL-5W30` (две партии, списание через границу, удалённая с опечаткой) и `DM-01` (без цены) — проверить числа против SQL.
- [ ] **Step 6: Commit** `feat(workshop): карточка позиции — партии, состав списания, меню закупки`.

---

### Task 5: «Закупки» — меню «⋯», правка, удаление; actions

**Files:**
- Modify: `src/lib/actions/workshop.ts:272-388` (`addMovement` без изменений; `reverseReceipt` — без `shortfall`, + `editPurchase`)
- Modify: `src/app/(app)/workshop/purchases/page.tsx`
- Modify: `src/components/workshop/purchase-form.tsx`
- Test: `src/lib/actions/workshop.test.ts` (если там тестируются чистые валидаторы — добавить для payload правки), `src/components/workshop/stock-forms.test.tsx` (форма правки показывает текущие значения и предупреждение)

**Interfaces:**
- Produces:
  - `export async function editPurchase(input: { movementId: string; occurredOn: string; quantity: number; unitPrice: number | null; supplier?: string; isAdjustment: boolean; note?: string }): Promise<{ ok: true; id: string } | { ok: false; error: string }>` — валидация как в `addMovement`, вызов `supabase.rpc("workshop_purchase_edit", { p_old, p_payload })`, отказ базы → `dbError`; `revalidatePath("/workshop", "layout")`.
  - `PurchaseForm` получает `edit?: { movementId: string; itemName: string; unit: WorkshopItemUnit; quantity: number; unitPrice: number | null; occurredOn: string; supplier: string; isAdjustment: boolean; note: string; takenQty: number; takenRepairs: string[] }` — в режиме правки: заголовок `wsPurchaseEditTitle`, позиция текстом + `wsPurchaseEditItemHint`, поля заполнены, при `quantity < takenQty` — предупреждение `wsPurchaseEditShrink` (не отказ), кнопка `save`, после сохранения `leave.back(closeHref, { refresh: true })`.
- [ ] **Step 1: Тест формы** (`stock-forms.test.tsx`): в режиме `edit` поля заполнены; при количестве ниже `takenQty` виден текст предупреждения; сабмит вызывает `editPurchase` с payload.
- [ ] **Step 2: `editPurchase`** + `reverseReceipt` без `shortfall`; страница «Закупки»: `?edit=<id>` → форма правки (данные из `data.rows`), `?delete=<id>` → `DeletePurchaseForm` под строкой (`taken` — из `lotTakenSummary` по `takes` фирмы; `getPurchases` отдаёт `takes` и карту `movement → repair/vehicle` через `workshop_repair_vehicles`, как `getStockItem`); у строки меню «⋯» (`PurchaseMenu`), подпись `wsLotLeft`/`wsLotAllUsed`.
- [ ] **Step 3: Правка и удаление вживую** на сиде: править цену опечатки → строка ремонта пересчитана (карточка ремонта), история позиции показывает «исправлена»; удалить закупку со списанием → предупреждение с номером машины, после удаления в ремонте «цена неизвестна».
- [ ] **Step 4: Скриншоты** `/workshop/purchases` (меню открыто), форма правки, подтверждение удаления с предупреждением.
- [ ] **Step 5: Commit** `feat(workshop): закупки — меню «⋯», правка и удаление вместо «Это ошибка»`.

---

### Task 6: Ремонт, печать, выгрузка, ассистент — суммы по `line_total`

**Files:**
- Modify: `src/lib/maintenance/calc.ts:12-15` (`partLineCost`), `src/lib/maintenance/query.ts:134-136,370-379`, `src/lib/reports/vehicle/collect-server.ts:184`, `src/lib/reports/vehicle/data.ts` (`RepairPartRow` + `line_total`), `src/lib/reports/vehicle/repair-sums.ts`, `src/lib/reports/vehicle/build-repairs.ts:60-66`, `src/lib/reports/repairs-export-server.ts:19,65,76`, `src/lib/assistant/execute.ts:849,888`, `src/lib/report/repair-act-html.ts:70-76`
- Modify: `src/components/workshop/repair-card.tsx:48-58`, `src/components/workshop/repair-parts.tsx:22-32,76-82,116-123`, `src/components/workshop/add-stock-part-sheet.tsx:204-206`
- Test: `src/lib/reports/vehicle/repair-sums.test.ts`, `src/lib/maintenance/calc.test.ts` (если есть; иначе создать), `src/lib/qa/repair-parts-line-total.test.ts` (сторож: каждый `from("repair_parts").select(` с `unit_price` содержит `line_total`)

**Interfaces:**
- `partLineCost(p: { quantity: number; unit_price: number; line_total?: number | null }): number` — `line_total != null ? cents(line_total) : cents(q × price)`.
- `PartView` получает `lineTotal: number`, `segments: TakeSegment[]` (из `getRepairDetail`: сегменты по `workshop_lot_takes` движений строки + партии позиции; пусто у разовых).
- `StockPartOption.nextLot/nextLotAfter` (задача 3) — шторка показывает `repairStockNextLot {price} {qty} {unit}` (+ `repairStockNextLotAfter {next}` при второй партии), `repairStockNextLotUnpriced` когда первая без цены, `repairStockNoPrice` когда партий нет.
- [ ] **Step 1: Тесты**: `repair-sums.test` — строка `{quantity 3, unit_price 2.83, line_total 8.5}` даёт 8,50 в `parts`; `calc.test` — `partLineCost` предпочитает `line_total`; сторож `repair-parts-line-total.test.ts`.
- [ ] **Step 2: Прогнать — падают.**
- [ ] **Step 3: Реализовать**: все селекты `repair_parts` с `unit_price` → `+ line_total`; `PART_COST_COLUMNS` → `+ line_total`; `getRepairDetail` → `lineTotal = partLineCost(p)`, сегменты; `repair-parts.tsx` — строка «qty × unitPrice» и под ней состав (если сегментов > 1 или есть «без партии»), суммы из `lineTotal`; досье `build-repairs.ts` — `… × money(unit_price) = money(partLineTotal(x))` + вторая строка состава при нескольких партиях; `repair-act-html.ts` — то же; `execute.ts` — `partLineCost(p)` с `line_total`; `ai.repairs` уже по `line_total` (задача 2).
- [ ] **Step 4: Шторка «Добавить со склада»** — подписи по `nextLot`.
- [ ] **Step 5: `npm run test:run`, `npx tsc --noEmit`** — PASS; скриншот карточки ремонта со строкой из двух партий и досье машины (PDF/HTML по `/reports/vehicle/...` — как в `docs/QA.md`).
- [ ] **Step 6: Commit** `feat(repairs): сумма строки по партиям, состав под строкой, печать и выгрузка`.

---

### Task 7: Сид, справочник ассистента, глоссарий, i18n, «Что нового»

**Files:**
- Modify: `scripts/seed-pilot.ts:2402-2425` (сценарии), `src/lib/workshop/demo-repair-rows.ts:140-190` (+ `line_total`), `scripts/seed-demo.ts` (проверить вставки `repair_parts`)
- Modify: `src/lib/assistant/app-guide.ts:1228-1236,1288-1335,6353`
- Modify: `docs/i18n-glossary.md` (строка «Партия на складе — Zugang»), `src/lib/i18n/glossary.ts` (если словарь запрещённых слов — добавить `Charge` для контекста склада, иначе не трогать)
- Modify: `src/lib/i18n/messages.ts` — через `i18n:add` и правка существующих ключей
- Modify: `CHANGELOG.md`, `src/lib/whats-new.ts` + ключи `whatsNew1…N` (скилл `whats-new`)

**i18n-ключи (DE якорь / RU; RO, EN, TR, PL — исполнитель):**
- `wsLotsTitle` — «Bestand nach Zugängen» / «На складе по партиям»
- `wsLotLeft` — «Rest {left} von {total}» / «осталось {left} из {total}»
- `wsLotAllUsed` — «alles verbraucht» / «ушло всё»
- `wsLotsValue` — «Wert des Bestands» / «Стоимость остатка»
- `wsLotsUncovered` — «{qty} ohne Zugang gebucht» / «{qty} списано без партии»
- `wsTakeNoLot` — «{qty} ohne Zugang (Bestand stimmte nicht)» / «{qty} без партии (остаток не сходился)»
- `wsTakeFrom` — «{qty} × {price} € · Zugang {date}{supplier}» / «{qty} × {price} € · закупка {date}{supplier}»
- `wsReplacedInfo` — «Korrigiert am {date}» / «Исправлена {date}»
- `wsPurchaseEditTitle` — «Zugang bearbeiten» / «Правка закупки»
- `wsPurchaseEditItemHint` — «Falsche Position? Zugang löschen und neu einbuchen.» / «Не та позиция? Удали закупку и внеси заново.»
- `wsPurchaseEditShrink` — «{qty} der schon ausgebuchten Teile bleiben ohne Zugang – in {repairs} wird der Preis „unbekannt“, bis der richtige Zugang eingebucht ist.» / «{qty} из уже списанных останутся без закупки — в {repairs} цена станет «неизвестна», пока не внесёшь верную закупку.»
- `wsPurchaseDeleteExplain` — «Der Zugang bleibt durchgestrichen im Verlauf, der Bestand sinkt um {qty}; aus Einkäufen, Summen und Preisen fällt er heraus. Rückgängig geht das nicht – buche danach den richtigen Zugang neu.» / «Приход останется в истории зачёркнутым, остаток уменьшится на {qty}; из закупок, сумм и цен он выпадет. Вернуть нельзя — потом внеси верный приход заново.»
- `wsPurchaseDeleteTaken` — «Aus diesem Zugang sind schon {qty} ausgebucht: {repairs}. Nach dem Löschen steht dort „Preis unbekannt“, bis der richtige Zugang eingebucht ist.» / «Из этой закупки уже списано {qty}: {repairs}. После удаления там будет «цена неизвестна», пока не внесёшь верную закупку.»
- `wsUnpricedTitle` — «Zugänge ohne Preis» / «Партии без цены»
- `wsReceiptNoPriceHint` — «Ohne Preis gehen Teile mit „Preis unbekannt“ in Reparaturen, bis dieser Zugang verbraucht ist. Den Preis kannst du später über „Bearbeiten“ nachtragen.» / «Без цены запчасти уходят в ремонт с «цена неизвестна», пока эта партия не кончится. Цену можно дописать позже через «Редактировать».»
- `repairStockNextLot` — «Geht zu {price} € ({qty} {unit})» / «Уйдёт по {price} € ({qty} {unit})»
- `repairStockNextLotAfter` — «danach zu {next} €» / «дальше по {next} €»
- `repairStockNextLotUnpriced` — «Der nächste Zugang hat keinen Preis – das Teil kommt mit „Preis unbekannt“ in die Reparatur.» / «Ближайшая партия без цены — запчасть попадёт в ремонт с «цена неизвестна».»
- Правка существующих (6 локалей): `wsStockValueUnpriced` (подпись-ссылка), `wsMistakeHint` (меню «⋯» → «Удалить»/«Редактировать»), удалить `wsMistakeExplain`, `wsMistakeShortfall`, `wsMarkMistake` (если сторож неиспользуемых ключей есть — иначе оставить), `repairStockNoPrice` (текст про «ни одной партии»).

- [ ] **Step 1: Сид**: в `EXTRA_ITEMS` у `Kupplungssatz` уже две цены (275/289) и списание 3 при остатке 2 → непокрытое 1 (сценарий §2.10); добавить у `OIL-5W30` в `PRICE_HISTORY` третью закупку и в `seedWorkshopRepairs` списание 12 л через границу партий (10 @6,20 + 2 @7,35); у `DM-01` (без цены) списание в ремонт → `price_known false`; оставить опечатку 147 и её сторно. `demo-repair-rows.ts` — `line_total` в строках. Прогнать `npm run seed` (повторный запуск идемпотентен) и `npm run qa:demo`.
- [ ] **Step 2: Справочник** — абзацы «ЗАПЧАСТИ в ремонте» (цена — по партиям, «сначала старые», состав), «Склад» (стоимость по партиям, блок «На складе по партиям», «без цены» ведёт к партиям, меню «⋯» вместо «Это ошибка»: «Удалить» = зачёркнута, «Редактировать» = исправлена, ремонты пересчитываются, удаление отвязывает → «цена неизвестна»), «Закупки» (осталось X из Y, меню), раздел «Куда пойти» (6353). Убрать фразы «по последней цене» там, где теперь партии; `npx vitest run src/lib/assistant/app-guide.test.ts`.
- [ ] **Step 3: Глоссарий** — строка таблицы «Партия на складе запчастей | **Zugang** | «Charge» — производственная партия, «Los» — лот аукциона; на складе Werkstatt говорят «Zugang vom …»». `npx vitest run src/lib/i18n/glossary.test.ts`.
- [ ] **Step 4: i18n** — ключи через `i18n:add`, правки в 6 блоках; `npm run test:run` (паритет, keys-exist, glossary).
- [ ] **Step 5: «Что нового»** — скилл `whats-new`: версия по CHANGELOG (выбирается в момент выпуска), пункты: партии и «сначала старые» (1), стоимость склада по закупкам и пересчёт старых ремонтов (2), меню «⋯» с «Редактировать»/«Удалить» (3), состав под строкой в ремонте и досье (4).
- [ ] **Step 6: Commit** `feat(workshop): сид партий, справочник ассистента, глоссарий, «Что нового»`.

---

### Task 8: Проверка целиком и выпуск

- [ ] `npm run test:run`, `npx tsc --noEmit`, `npm run lint`, `npm run qa:map` (экраны те же — изменений не ждём), `npm run qa:grants`, `npm run qa:rls`, `npm run qa:routes`.
- [ ] Агент `integration-seams` (стыки: триггер ↔ `workshop_purchase_edit` ↔ `reprice`; `line_total` ↔ все сайты сумм; `nextLot` ↔ шторка; `?edit/?delete` ↔ обе страницы), затем `slice-check`.
- [ ] Ручной прогон по `docs/QA.md` под обычным сотрудником с «Мастерская: изменять»: три момента — пусто (позиция без приходов; `IMP01`-фирма без склада), ошибся (правка цены опечатки → ремонт пересчитан; удаление со списанием → «цена неизвестна» → верная закупка → цена вернулась), через время (закупка задним числом; списание в записанную работу прошлого месяца берёт из текущих партий).
- [ ] Миграцию 279 — владельцу полным текстом в чат + `npm run qa:cloud`; после его ответа `pbpaste | npm run qa:cloud`; запрос-проверка для прода: инвариант §2.10 по позициям (0 расхождений), число разборов, список пересчитанных строк «было/стало».
- [ ] Итог владельцу одной строкой: что сделано, что ждёт миграции, можно ли выпускать; затем `/ship` по его команде.
