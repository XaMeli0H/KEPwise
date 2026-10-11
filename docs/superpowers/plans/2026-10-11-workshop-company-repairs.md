# Веркштат: общая мастерская и ремонты в три этапа — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Склад и оборудование мастерской становятся общими на фирму, ремонты ведутся только в Веркштате в три этапа, запчасти списываются со склада прямо в ремонт, а статус машины держит база.

**Architecture:** Четыре миграции (246 чистка + склад и оборудование на `company_id`; 247 схема ремонтов; 248 функции этапов и триггер удержания статуса; 249 зависимые объекты). Все переходы ремонта — `security definer`-функции базы; server actions только проверяют право, зовут функцию и переводят код ошибки. Чистая логика (этапы → статус машины, стоимость, совместимость, отбор пунктов) лежит в `src/lib/workshop/` и зеркалит SQL для экранов.

**Tech Stack:** Supabase Postgres (plpgsql, RLS), Next.js 16 App Router (server actions), vitest, psql-smoke.

**Spec:** `docs/superpowers/specs/2026-10-11-workshop-company-repairs-design.md` — прочитать целиком до любой задачи; ниже ссылки вида «спек §N / решение N».

## Global Constraints

- Номера миграций **246, 247, 248, 249**, отметки времени `20261012101000`, `…102000`, `…103000`, `…104000` (переименованы 11.10 перед выпуском: прежние метки были раньше уже выпущенных 245, 250, 251). Перед созданием: `ls supabase/migrations | tail -3` и `git fetch && git ls-tree --name-only origin/main supabase/migrations | tail -3`; если 246+ занят — остановиться и спросить владельца. 245 принадлежит сессии «Курьеры».
- **Только локально.** Никакого `git push`, никакого облака. Коммиты — в локальной ветке `feat/workshop-company-repairs`, по явному списку файлов (никогда `git add -A`), автор `XaMeli0H <dizertot@gmail.com>`, трейлер `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.
- **Локальная база общая на три сессии.** `npm run db:reset` и запуск dev на 3000 — только после предупреждения владельца и его «да». Миграции накатывать поверх: `docker exec -i supabase_db_kepwise psql -U postgres -d postgres -v ON_ERROR_STOP=1 < <файл>`. Если Docker выключен — остановиться и спросить.
- **Не трогать:** `src/app/(app)/fuel/**`, `src/app/(app)/cards/page.tsx`, `src/lib/fuel/**`, `src/lib/fuel-audit/**`, `src/lib/actions/fuel*.ts`, `src/components/fuel*/**`, `src/app/api/fuel/**`, `src/lib/demo/seed-fuel.ts`, `src/app/(app)/tourenplanung/**`, `src/components/tourenplanung/**`, `src/lib/tourenplanung/**`, `src/lib/actions/tourenplanung.ts`, `src/lib/actions/scheduling.ts`. Нужна правка там — остановиться и сказать владельцу.
- **Общие файлы только дописывать**, не переставлять чужое: `src/types/database.ts`, `src/lib/i18n/messages.ts`, `src/lib/assistant/app-guide.ts`, `qa/map.json`, `CHANGELOG`, `src/lib/demo/seed.ts`, `scripts/seed-pilot.ts`.
- Каждая новая `security definer`-функция: `set search_path = public`, «кто я» = `public.verified_uid()` (197), `revoke all … from public, anon, authenticated`, затем `grant execute … to authenticated` только клиентским.
- Одно правило прав: `maintenance: edit` в любой организации фирмы = вся мастерская фирмы (`edit_company_ids('maintenance')`, чтение — `module_company_ids('maintenance')`). Единственное исключение — `repair_create` и `repair_delete` (спек §4.5).
- Отказы server actions: `throw new ActionError("<code>")`, код в `KNOWN_ACTION_ERRORS` (`src/lib/i18n/action-errors.ts`); коды базы переводит `src/lib/actions/explain-error.ts`.
- Растущие таблицы (`repairs`, `repair_parts`, `workshop_movements`, `repair_stage_events`) — только через `readAll` (`src/lib/supabase/paged.ts`) с `.order().range()`.
- Даты: сервер — `todayIn(session.organization.timezone)`, клиент — `localToday()`.
- i18n: `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`, префиксы `repair*` и `ws*`, термины по `docs/i18n-glossary.md`.
- Счётчик последнего ТО (`vehicles.service_interval_km`, `last_service_odometer`, `vehicle_health`) **не удаляется** (решение 13).
- Статусы машины: `new` → `out_of_service`, `in_progress` → `in_maintenance`; после закрытия последнего ремонта — `vehicle_status_before`, а если он `out_of_service` / `in_maintenance` — `at_base`.

## Review Focus

1. **Акт возврата при открытом ремонте** — машина «Сломана», диспетчер проводит возврат: акт проходит, статус остаётся `out_of_service`, машина не попадает в свободные. Тест: Task 3 smoke `handover_keeps_repair_status`.
2. **Мастер из другой локации** (право `maintenance` только в Depot Süd) открывает ремонт машины из Nord: видит номер и модель, переводит этап, списывает запчасть; ни одной записи «ноль строк без ошибки». Тест: Task 3 smoke `depot_master_runs_foreign_repair`.
3. **Не та машина** — новый ремонт с пробегом 250 000 удалён: точка пробега аннулирована, `current_odometer` вернулся, статус вернулся. Тест: Task 3 smoke `delete_voids_odometer`.
4. **Откат пункта, который уже сдвинули** — ремонт А сбросил «Масло», ремонт Б сбросил его позже, у А делают шаг назад: точка не трогается, функция возвращает пункт в списке неоткатившихся. Тесты: Task 5 `reset-plan.test.ts` `skips a point moved by a later repair`; Task 3 smoke `revert_skips_moved_point`.
5. **Диспетчер с одним `fleet`** заводит ремонт, видит блок «Открытый ремонт», удаляет свой пустой; чужой или непустой удалить не может и видит причину. Тест: Task 3 smoke `fleet_author_deletes_own_empty`.

---

### Task 1: Миграция 246 — чистка, склад и оборудование на фирме

**Files:**
- Create: `supabase/migrations/20261012101000_246_workshop_company_wide.sql`
- Create: `scripts/workshop-smoke.sql` (образец устройства — `scripts/inventory-smoke.sql`)
- Modify: `src/types/database.ts` (типы `WorkshopItem`, `WorkshopMovement`, `WorkshopEquipment`, `WorkshopEquipmentCheck`, `CompatibleModel`)

**Interfaces:**
- Produces (SQL):
  - `workshop_items`, `workshop_movements`, `workshop_equipment`, `workshop_equipment_checks`: колонка `company_id uuid not null references organizations(id) on delete cascade` вместо `organization_id`; индексы с `company_id` первым.
  - `workshop_movements`: `vehicle_id` удалена; `repair_part_id uuid null` (FK добавляется в 247), `reason text not null default ''`; CHECK `kind = 'out' and repair_part_id is null → btrim(reason) <> ''`.
  - `compatible_models jsonb` — элементы `{make, model, make_key, model_key, year_from?, year_to?}`.
  - триггер `workshop_company_integrity` на всех четырёх таблицах: `company_id` неизменяем и `parent_id is null` у организации (образец `service_plan_integrity`, 149).
  - RLS: select — `company_id in (select public.module_company_ids('maintenance'))`; insert/update — `edit_company_ids('maintenance')`; у insert в `workshop_movements` и `workshop_equipment_checks` дополнительно `recorded_by = public.verified_uid()`. UPDATE/DELETE-политик у движений и проверок нет.

- [ ] **Step 1: Smoke-сцена.** В `scripts/workshop-smoke.sql` создать фирму «WS Smoke» с головной и двумя депо (Nord, Süd), чужую фирму «WS Fremd», пользователей: **M** — `maintenance: edit` только в Süd; **F** — `fleet: edit` только в Nord; **N** — без обоих прав; **X** — `maintenance: edit` в «WS Fremd». Секции (каждая `do $$ … raise exception 'SMOKE FAIL [label]: …' $$`):
  - `stock_is_company_wide` — M вставляет позицию с `company_id` = головная; видит её; X не видит.
  - `stock_head_only` — вставка с `company_id` = Süd падает с `workshop_head_only`.
  - `movement_author_enforced` — M вставляет движение с чужим `recorded_by` → отказ политики.
  - `free_out_needs_reason` — расход без `repair_part_id` и без причины → нарушение CHECK.
  - `no_rights_sees_nothing` — N: `count(*)` по всем четырём таблицам = 0.
- [ ] **Step 2: Запустить smoke, убедиться, что падает.** `docker exec -i supabase_db_kepwise psql -U postgres -d postgres -v ON_ERROR_STOP=1 < scripts/workshop-smoke.sql` → ошибка «column company_id does not exist».
- [ ] **Step 3: Написать миграцию 246** в порядке: шапка-комментарий с решениями 1 и 11 → `delete from` в порядке `repair_parts`, `repairs`, `workshop_movements`, `workshop_items`, `workshop_equipment_checks`, `workshop_equipment` (под флагом, которого требует `zzz_org_change_guard` 194, если он мешает) → `update vehicle_service_points set set_by_repair_id = null` → смена колонок → триггеры (снять старые `zzz_org_change_guard` с четырёх таблиц, поставить `workshop_company_integrity`) → политики (`drop policy if exists` перед `create`) → права.
- [ ] **Step 4: Агент `migration-guard`** на файл; находки исправить.
- [ ] **Step 5: Накатить 246 и прогнать smoke** — все секции проходят.
- [ ] **Step 6: Типы** в `src/types/database.ts`; `npx tsc --noEmit` покажет все места чтения `organization_id` у склада — список сохранить для Task 6 и 10 (не чинить здесь).
- [ ] **Step 7: Commit** — миграция, smoke, типы.

### Task 2: Миграция 247 — схема ремонтов

**Files:**
- Create: `supabase/migrations/20261012102000_247_repair_stages_schema.sql`
- Modify: `scripts/workshop-smoke.sql`, `src/types/database.ts` (`Repair`, `RepairPart`, `RepairStage`, `RepairStageEvent`, `RepairServiceReset`)

**Interfaces:**
- Produces (SQL):
  - enum `repair_stage` (`new`, `in_progress`, `done`, `cancelled`); `repairs.status` пересоздаётся на нём (таблица пуста после 246), default `new`. Старый `repair_status` удалить, если на него никто не ссылается.
  - `repairs` +: `company_id uuid not null`, `kind text not null default 'repair' check (kind in ('repair','recorded'))`, `cause text not null default 'breakdown' check (cause in ('breakdown','accident'))`, `started_at timestamptz`, `finished_at timestamptz`, `finished_odometer integer`, `cancelled_at timestamptz`, `cancel_reason text not null default ''`, `vehicle_status_before public.vehicle_status`, `odometer_entry_id uuid references vehicle_odometer_entries(id) on delete set null`, `counter_before integer`. −: `severity`, `is_service`, `service_item_id`, `service_point_before` (и триггер `repairs_service_item_guard`).
  - триггер `repairs_company_sync` (before insert/update of `organization_id`): `company_id = coalesce(parent_id, id)` организации машины.
  - `repair_parts` пересоздаётся: `id`, `organization_id`, `company_id`, `repair_id` (cascade), `source text check (source in ('stock','one_off'))`, `item_id uuid references workshop_items(id) on delete restrict` (обязателен при `stock`), `name`, `part_number`, `supplier`, `quantity numeric(10,2) check (> 0)`, `unit public.workshop_unit`, `unit_price numeric(10,2) check (>= 0)`, `price_known boolean not null default true`, `created_by`, `created_at`, `removed_at`, `removed_by`.
  - FK `workshop_movements.repair_part_id → repair_parts(id) on delete restrict`.
  - `repair_stage_events`: `id`, `company_id`, `vehicle_id` (cascade), `repair_id uuid references repairs(id) on delete set null`, `from_stage repair_stage null`, `to_stage text not null` (этап или `'deleted'`), `reason text not null default ''`, `actor_id`, `created_at`. Только select-политика.
  - `repair_service_resets`: `id`, `company_id`, `repair_id` (cascade), `item_id references service_plan_items(id)`, `vehicle_id`, `point_before jsonb not null`, `applied_at`, `reverted_at`; unique `(repair_id, item_id) where reverted_at is null`.
  - RLS на `repairs`, `repair_parts`, `repair_stage_events`, `repair_service_resets`: только select по `module_company_ids('maintenance')`; `revoke insert, update, delete … from authenticated`.
  - источник пробега `'repair'` разрешён там, где перечислены источники (`vehicle_odometer_entries.source`, проверки 157/221/237 — найти актуальный список и расширить).

- [ ] **Step 1: Smoke-секции**, падающие сейчас: `repairs_client_write_closed` (M: `insert into repairs` → отказ), `repair_company_follows_vehicle` (как postgres вставить ремонт на машину Nord → `company_id` = головная), `resets_unique_live` (два живых сброса одного пункта в одном ремонте → нарушение уникальности).
- [ ] **Step 2: Запустить — падает.**
- [ ] **Step 3: Написать миграцию 247.**
- [ ] **Step 4: `migration-guard`;** накатить; smoke проходит; `npm run qa:grants`.
- [ ] **Step 5: Типы; commit.**

### Task 3: Миграция 248 — функции этапов и удержание статуса

**Files:**
- Create: `supabase/migrations/20261012103000_248_repair_functions.sql`
- Modify: `scripts/workshop-smoke.sql`

**Interfaces:**
- Consumes: схема из Task 1–2; `verified_uid()`; `module_company_ids` / `edit_company_ids`; `edit_org_ids('fleet')`.
- Produces (SQL, все `security definer`, grant `authenticated`):
  - `repair_create(p_vehicle uuid, p_odometer integer, p_description text, p_cause text) returns uuid`
  - `repair_record_done(p_vehicle uuid, p_payload jsonb) returns uuid` — payload: `occurred_on`, `odometer`, `description`, `labor_cost`, `is_external`, `service_name`, `invoice_number`, `under_warranty`, `work_warranty_until`, `reset_counter boolean`, `reset_item_ids uuid[]`, `parts jsonb[]` (`{source, item_id?, name?, quantity, unit_price?, supplier?}`), `comment`.
  - `repair_update(p_repair uuid, p_payload jsonb) returns void` — для `new`: `description`, `odometer`, `cause`; для `done`: `occurred_on`, `labor_cost`, `is_external`, `service_name`, `invoice_number`, `under_warranty`, `work_warranty_until`, `reset_counter`, `reset_item_ids`, `comment`.
  - `repair_set_stage(p_repair uuid, p_stage repair_stage, p_payload jsonb) returns jsonb` — возвращает `{"not_reverted": [{"item_id","title","why"}]}`; payload завершения = поля `done` из `repair_update` + `finished_odometer`.
  - `repair_cancel(p_repair uuid, p_reason text) returns void`, `repair_restore(p_repair uuid) returns void`, `repair_delete(p_repair uuid) returns void`
  - `repair_add_stock_part(p_repair uuid, p_item uuid, p_quantity numeric) returns uuid`, `repair_add_one_off_part(p_repair uuid, p_name text, p_quantity numeric, p_unit public.workshop_unit, p_unit_price numeric, p_supplier text) returns uuid`, `repair_remove_part(p_part uuid) returns void`, `repair_set_part_price(p_part uuid, p_unit_price numeric) returns void`
  - `vehicle_open_repairs(p_vehicle uuid) returns table (id uuid, description text, status repair_stage, created_by_name text, recorded_at timestamptz, is_mine boolean, can_delete boolean)` — доступ `fleet` или `maintenance`.
  - `vehicle_repair_history(p_vehicle uuid) returns table (id uuid, occurred_on date, description text, status repair_stage, kind text)` — тот же доступ; для строк истории машины.
  - `workshop_repair_vehicles(p_company uuid) returns table (vehicle_id uuid, plate text, make text, model text, year integer, organization_id uuid, location_label text, current_odometer integer, status public.vehicle_status)`
  - триггер `vehicles_repair_status_hold` (before update of `status` on `vehicles`), флаг сеанса `kepwise.repair_rpc`.
- Коды ошибок (`raise exception '<code>' using errcode = 'P0001'`): `repair_no_access`, `repair_vehicle_archived`, `repair_odometer_below_current`, `repair_wrong_stage`, `repair_reason_required`, `repair_not_empty`, `repair_not_author`, `repair_cross_company`, `repair_part_removed`, `repair_price_already_known`, `repair_recorded_no_step_back`.

Правила, которые сигнатуры не определяют:
- Каждая функция: `v_uid := verified_uid()`; null → `repair_no_access`. Затем блокировка строки ремонта `for update`.
- Право: `company_id in (select edit_company_ids('maintenance'))`. `repair_create` — ещё и `vehicle.organization_id in (select edit_org_ids('fleet'))`. `repair_delete` — ещё и автор (`recorded_by = v_uid`) при `status = 'new'`.
- `repair_create`: машина архивная или переданная → `repair_vehicle_archived`; `p_odometer < current_odometer` → `repair_odometer_below_current`; вставить точку пробега (`source = 'repair'`), ремонт с `vehicle_status_before` = текущий статус (если у машины уже есть открытый ремонт — взять `vehicle_status_before` того ремонта), событие статуса `event_type = p_cause`, строку журнала этапов.
- Пересчёт статуса машины — одна внутренняя функция `repair_sync_vehicle_status(p_vehicle uuid, p_event_type text)`: открытые ремонты вида `repair` → `in_maintenance`, если есть `in_progress`, иначе `out_of_service`; нет открытых → `vehicle_status_before` последнего закрытого этим вызовом ремонта с заменой `out_of_service` / `in_maintenance` на `at_base`. Архивную и переданную машину не трогает. Пишет `vehicle_status_events` только при реальной смене. Работает под `set_config('kepwise.repair_rpc','on',true)` с восстановлением прежнего значения (образец — 241:413–430).
- Триггер удержания: если флаг не `on`, машина не архивная и не переданная и у неё есть открытый ремонт вида `repair` — `new.status := <статус по ремонтам>` (молча; экраны объясняют).
- `repair_add_stock_part`: этап `in_progress` или `done`, иначе `repair_wrong_stage`; `unit_price` = `unit_price` последнего прихода позиции, нет прихода с ценой → 0 и `price_known = false`; вставить строку и движение `out` с `repair_part_id`. Минус не запрещён.
- `repair_remove_part`: `removed_at` уже стоит → `repair_part_removed`; для `stock` — встречное движение `in` с тем же количеством и `repair_part_id`.
- Завершение (`→ done`): `finished_at`, `finished_odometer`; для каждого `reset_item_ids` — снимок точки в `repair_service_resets.point_before`, точка = (`finished_odometer`, `occurred_on`, `set_by_repair_id`); `reset_counter` → `counter_before = last_service_odometer`, `last_service_odometer = finished_odometer`.
- Откат (`done → in_progress`, удаление `recorded`): точка возвращается к снимку, только если `set_by_repair_id` всё ещё этот ремонт; иначе пункт попадает в `not_reverted`. Счётчик — только если `last_service_odometer = finished_odometer`.
- `repair_set_stage` для `kind = 'recorded'` → `repair_recorded_no_step_back`.
- `repair_cancel`: этап `new` или `in_progress`; пустая причина → `repair_reason_required`; вернуть складские запчасти, аннулировать точку пробега (`voided_at`, `void_reason = 'repair cancelled'`), пересчитать статус.
- `repair_restore`: `cancelled → new`, статус пересчитать (машина снова `out_of_service`), запчасти не восстанавливаются.
- `repair_delete`: `new` без живых запчастей или `recorded` (тогда вернуть запчасти и откатить пункты); аннулировать точку пробега; строка журнала `to_stage = 'deleted'` с `vehicle_id`; `delete from repairs`.
- `repair_record_done`: статус машины и события статуса не трогает; точку пробега пишет только при `odometer >= current_odometer`.

- [ ] **Step 1: Smoke-секции** (падают сейчас): `create_sets_broken`, `stage_forward_and_back` (new → in_progress → done → in_progress → new, статус на каждом шаге), `handover_keeps_repair_status` (обновить `vehicles.status = 'at_base'` как F при открытом ремонте → остаётся `out_of_service`), `two_open_repairs` (закрыли один — статус по оставшемуся), `stock_part_goes_negative` (остаток 3, списали 5 → баланс −2, строка есть), `remove_part_returns_stock`, `unknown_price_then_set` (второй вызов `repair_set_part_price` → `repair_price_already_known`), `done_resets_points_and_counter`, `revert_skips_moved_point`, `cancel_voids_odometer_and_returns_parts`, `restore_from_cancel`, `delete_voids_odometer`, `fleet_author_deletes_own_empty` (F удаляет свой; чужой → `repair_not_author`; свой с запчастью → `repair_not_empty`), `depot_master_runs_foreign_repair` (M ведёт ремонт машины Nord; `workshop_repair_vehicles` отдаёт её номер), `foreign_company_denied` (X → `repair_no_access`), `archived_vehicle` (создание → `repair_vehicle_archived`; смена этапа существующего не трогает статус), `recorded_done_backdated` (пробег ниже текущего принят, статус машины не изменился, событий статуса нет, точки пробега нет).
- [ ] **Step 2: Запустить — падает на первой секции.**
- [ ] **Step 3: Написать миграцию 248.**
- [ ] **Step 4: `migration-guard` и `security-guard`;** накатить; smoke проходит целиком; `npm run qa:grants`, `npm run qa:rls`.
- [ ] **Step 5: Commit.**

### Task 4: Миграция 249 — зависимые объекты

**Files:**
- Create: `supabase/migrations/20261012104000_249_repair_dependents.sql`
- Modify: `scripts/workshop-smoke.sql`

**Interfaces:**
- Produces: новые тела `move_vehicle_to_location` (от последней редакции, 187 или новее — проверить `grep -l "function public.move_vehicle_to_location"`), условия `open_repairs` в функции передачи 237 (`status in ('new','in_progress')`), вью `ai.repairs`, `ai.stock`, `ai.equipment`.

- [ ] **Step 1: Smoke-секции:** `move_vehicle_carries_repairs` (машина Nord → Süd: `repairs.organization_id` и `repair_parts.organization_id` сменились, `company_id` прежний, движения склада не тронуты), `transfer_blocked_by_open_repair`, `transfer_allowed_after_cancel` (отменённый ремонт не блокирует), `ai_equipment_uses_passed_check`.
- [ ] **Step 2: Запустить — падает.**
- [ ] **Step 3: Написать миграцию 249.** Каждое переопределение — от самого свежего тела функции/вью; в шапке перечислить, из какой миграции взято.
- [ ] **Step 4: `migration-guard`;** накатить; smoke; `npm run qa:grants`.
- [ ] **Step 5: Commit.**

### Task 5: Чистая логика

**Files:**
- Create: `src/lib/workshop/repair-stage.ts`, `src/lib/workshop/repair-stage.test.ts`
- Create: `src/lib/workshop/reset-plan.ts`, `src/lib/workshop/reset-plan.test.ts`
- Modify: `src/lib/workshop/logic.ts`, `src/lib/workshop/logic.test.ts` (`itemFitsVehicle`)
- Modify: `src/lib/maintenance/calc.ts`, `calc.test.ts` (`repairTotal`)

**Interfaces:**
- Produces:
  - `type RepairStage = "new" | "in_progress" | "done" | "cancelled"`
  - `nextStage(stage: RepairStage): RepairStage | null`, `prevStage(stage: RepairStage, kind: "repair" | "recorded"): RepairStage | null`
  - `repairActions(r: { status: RepairStage; kind: "repair" | "recorded"; liveParts: number; isMine: boolean }, rights: { maintenanceEdit: boolean }): { advance: boolean; stepBack: boolean; cancel: boolean; restore: boolean; delete: boolean; addParts: boolean; editDone: boolean }`
  - `vehicleStatusFor(open: { status: RepairStage }[], before: VehicleStatus): VehicleStatus` — зеркало `repair_sync_vehicle_status`.
  - `repairTotal(laborCost: number, parts: { quantity: number; unit_price: number; removed_at: string | null }[]): number`
  - `itemFitsVehicle(item: { compatible_models: CompatibleModel[] }, vehicle: VehicleLite): boolean` — пустой список = подходит всем; сравнение по `planKey` марки и модели и диапазону лет (машина без года проходит по ключам).
  - `resetChoices(items: ServicePlanItem[], points: VehicleServicePoint[], vehicle: VehicleLite, today: string): { item: ServicePlanItem; due: DueInfo }[]` — применимые пункты, просроченные и близкие сверху.
  - `revertDecision(reset: { repair_id: string; point_before: ServicePointSnapshot }, point: VehicleServicePoint | null): { revert: true } | { revert: false; why: "moved_by_other" | "point_missing" }`

- [ ] **Step 1: Тесты.** Обязательные случаи: `prevStage("done","recorded") === null`; `repairActions` — `delete` истинно для автора пустого `new` без права на мастерскую и ложно при `liveParts > 0`; `cancel` ложно для `done`; `vehicleStatusFor([{status:"new"},{status:"in_progress"}], "active") === "in_maintenance"`; `vehicleStatusFor([], "out_of_service") === "at_base"`; `vehicleStatusFor([], "active") === "active"`; `repairTotal` игнорирует строки с `removed_at`; `itemFitsVehicle` — «Sprinter» подходит к «Sprinter 316» только если `planKey` совпадает (взять фактическое поведение `planKey` из `service-plan.ts:30` и зафиксировать тестом), год вне диапазона → ложь, пустой список → истина; `resetChoices` — просроченный пункт раньше дальнего, архивный пункт не попадает; `revertDecision` — `skips a point moved by a later repair`.
- [ ] **Step 2: `npx vitest run src/lib/workshop src/lib/maintenance` — падает.**
- [ ] **Step 3: Реализация.**
- [ ] **Step 4: Тесты проходят. Commit.**

### Task 6: Server actions и выборки

**Files:**
- Create: `src/lib/workshop/require-server.ts` — `requireWorkshopAccess()`, `requireWorkshopEdit()`, `workshopCompanyId(session)`, `workshopDbError(error)` (образец — `src/lib/inventory/require-server.ts`; режим «Все локации» правку не закрывает)
- Create: `src/lib/actions/repairs.ts`
- Rewrite: `src/lib/maintenance/query.ts`, `src/lib/workshop/query.ts`
- Modify: `src/lib/actions/workshop.ts`, `src/lib/actions/service-plan.ts`, `src/lib/workshop/service-point-server.ts`, `src/lib/actions/explain-error.ts`, `src/lib/i18n/action-errors.ts`
- Delete: `src/lib/actions/maintenance.ts`, `src/lib/maintenance/service-counter-server.ts` (после переноса потребителей)
- Modify: `src/lib/actions/fleet.ts` (`reportBreakdown` → вызов `createRepair`)
- Test: `src/lib/actions/repairs.test.ts`

**Interfaces:**
- Consumes: функции базы из Task 3, логика из Task 5.
- Produces (`src/lib/actions/repairs.ts`, все `"use server"`):
  - `createRepair(input: { vehicleId: string; odometer: number; description: string; cause: "breakdown" | "accident" }): Promise<{ id: string }>`
  - `recordDoneWork(input: RecordDoneInput): Promise<{ id: string }>`
  - `updateRepair(input: { id: string } & RepairPatch): Promise<void>`
  - `setRepairStage(input: { id: string; stage: RepairStage; completion?: CompletionInput }): Promise<{ notReverted: { itemId: string; title: string; why: string }[] }>`
  - `cancelRepair(input: { id: string; reason: string })`, `restoreRepair(id: string)`, `deleteRepair(id: string)`
  - `addStockPart(input: { repairId: string; itemId: string; quantity: number })`, `addOneOffPart(input: {...})`, `removeRepairPart(id: string)`, `setPartPrice(input: { id: string; unitPrice: number })`
- Produces (выборки): `getCompanyRepairs(companyId, filters: { stage?: RepairStage; vehicleId?: string; orgId?: string; warranty?: boolean })`, `getRepair(companyId, id)` (с запчастями, журналом этапов, сбросами), `getRepairVehicles(companyId)` (через `workshop_repair_vehicles`), `getVehicleOpenRepairs(vehicleId)`, `getVehicleRepairHistory(vehicleId)`, `getVehicleRepairStats(companyId, vehicleId, year)`, `getStockOverview(companyId)`, `getStockItem(companyId, id)`, `getEquipmentList(companyId, tz)`.

Правила:
- Каждое действие: `getSessionContext()` → право → `assertCanWrite` через `canEditModule` → `rpc(...)` → `workshopDbError` → `revalidatePath`.
- После действий, меняющих статус машины (`createRepair`, `setRepairStage`, `cancelRepair`, `restoreRepair`, `deleteRepair`), вызвать `recomputeFindingsQuietly(orgId, tz, "repairs: status", …)` с теми же аргументами, что `setVehicleStatus` в `src/lib/actions/fleet.ts:468`. Только вызов; файлы `fuel-audit` не менять.
- `addMovement` в `workshop.ts`: приход — как сейчас; расход — только свободный, с обязательной `reason`, без машины.
- `syncRepairServicePoint` и ручные `setServicePoint` / `setServicePointSkipped` продолжают работать; из `service-point-server.ts` убрать ветки, читающие `repairs.service_item_id`.

- [ ] **Step 1: Тесты действий** (мок Supabase по образцу соседних `*.test.ts` в `src/lib/actions/`): отказ без права → `ActionError("forbidden")`; `read_only`-подписка → `SubscriptionReadOnlyError`; код базы `repair_odometer_below_current` доезжает как `ActionError` с тем же кодом; `createRepair` с одним `fleet: edit` проходит; `setRepairStage` с одним `fleet: edit` — отказ.
- [ ] **Step 2: Падает. Step 3: Реализация. Step 4: `npx vitest run src/lib/actions src/lib/qa` и `npx tsc --noEmit`** (ошибки в экранах допустимы до Task 7–10; зафиксировать список).
- [ ] **Step 5: Агент `security-guard`** на `src/lib/actions/repairs.ts` и `workshop.ts`. **Commit.**

### Task 7: Веркштат — меню, список ремонтов, вкладка регламента, редиректы

**Files:**
- Create: `src/app/(app)/workshop/repairs/page.tsx`, `loading.tsx`
- Create: `src/components/workshop/repairs-board.tsx`, `repairs-filters.tsx`, `vehicle-repair-stats.tsx`
- Modify: `src/app/(app)/workshop/page.tsx` (четыре плитки)
- Replace with redirects: `src/app/(app)/maintenance/page.tsx`, `maintenance/new/page.tsx`, `maintenance/[id]/page.tsx`, `maintenance/[id]/edit/page.tsx`, `workshop/service-plan/page.tsx`, `workshop/warranty/page.tsx`
- Modify: `src/components/layout/app-shell.tsx` (`match`), `src/lib/auth/home.ts`, `src/lib/layout/desktop.ts`, `src/lib/activity/aggregate.ts`, `src/lib/site.ts`, `scripts/qa-routes.mjs`, `qa/map.json`

**Interfaces:**
- Consumes: `getCompanyRepairs`, `getRepairVehicles`, `getVehicleRepairStats`, `repairActions`.
- Produces: маршрут `/workshop/repairs` (`?tab=plan`, `?stage=`, `?vehicle=`, `?org=`, `?warranty=1`, `?year=`); редиректы `/maintenance → /workshop/repairs`, `/maintenance/[id] → /workshop/repairs/[id]`, `/maintenance/new?vehicle=X → /workshop/repairs?new=1&vehicle=X`, `/workshop/service-plan → /workshop/repairs?tab=plan`, `/workshop/warranty → /workshop/repairs?warranty=1`.

- [ ] **Step 1:** Страница и компоненты по спеку §3.1–3.2. Вкладка «Регламент» рендерит существующий `ServicePlanBoard` без изменений. Независимые запросы — одной волной `Promise.all`.
- [ ] **Step 2:** Пустые состояния: нет ремонтов; фильтр ничего не нашёл (отдельный текст и «сбросить фильтр»); фирма с одной локацией — фильтра локации нет.
- [ ] **Step 3:** `npm run qa:map`, `npm run qa:routes`, `npx vitest run src/lib/assistant/app-guide.test.ts src/lib/i18n` (i18n-ключи добавлять сразу через `i18n:add`).
- [ ] **Step 4: Commit.**

### Task 8: Карточка ремонта

**Files:**
- Create: `src/app/(app)/workshop/repairs/[id]/page.tsx`
- Create: `src/components/workshop/repair-card.tsx`, `repair-stage-bar.tsx`, `repair-parts.tsx`, `add-stock-part-sheet.tsx`, `add-one-off-part-form.tsx`, `repair-complete-form.tsx`, `repair-cancel-dialog.tsx`, `repair-new-form.tsx`, `record-done-form.tsx`
- Delete: `src/components/maintenance/*` (после переноса), `src/components/fleet/breakdown-dialog.tsx`

**Interfaces:**
- Consumes: действия Task 6; `resetChoices`, `repairTotal`, `itemFitsVehicle`, `repairActions`.
- Produces: `<RepairNewForm vehicleId? vehicles onDone />` и `<RecordDoneForm … />` — переиспользуются карточкой машины (Task 9).

- [ ] **Step 1:** Этапы и кнопки по `repairActions`; каждое действие читает ошибку через `errorCode(e)` и показывает перевод.
- [ ] **Step 2:** Запчасти: шторка «со склада» (подходящие и универсальные сверху, поиск по остальным, остаток рядом с названием, предупреждение о минусе до подтверждения с числами «на складе X, списываете Y»); разовая покупка; «убрать»; внесение цены у строки «цена неизвестна».
- [ ] **Step 3:** Форма завершения по спеку §3.4: «Общее ТО» первой строкой, пункты из `resetChoices`, строка «регламент не заведён» со ссылкой, если пунктов нет. После шага назад показывать `notReverted` списком.
- [ ] **Step 4:** Правка завершённого на месте; отмена с обязательной причиной; «вернуть из отмены»; журнал этапов внизу карточки.
- [ ] **Step 5:** Тест компонента `repair-complete-form.test.tsx`: без регламента виден текст-подсказка и «Общее ТО»; отмеченные пункты уходят в `reset_item_ids`. `npx vitest run src/components/workshop`.
- [ ] **Step 6: Commit.**

### Task 9: Карточка машины

**Files:**
- Modify: `src/app/(app)/fleet/[id]/page.tsx` (убрать вкладку `?tab=repairs`, `rtab`, блок `?breakdown=1`; добавить `?repair=1`, `?recorded=1`, блок «Открытый ремонт»)
- Modify: `src/components/fleet/vehicle-actions-menu.tsx`, `vehicle-status-sheet.tsx`, `vehicle-form.tsx`
- Create: `src/components/fleet/open-repair-block.tsx`
- Modify: `src/lib/fleet/history.ts` (ремонты через `getVehicleRepairHistory`)
- Test: `src/lib/fleet/history.test.ts` (если есть — дополнить; иначе создать случай ниже)

**Interfaces:**
- Consumes: `getVehicleOpenRepairs`, `getVehicleRepairHistory`, `RepairNewForm`, `RecordDoneForm`, `deleteRepair`.

- [ ] **Step 1:** «⋯»: «Добавить ремонт» (`maintenance: edit` или `fleet: edit`), «Записать выполненную работу» (`maintenance: edit`). Старые ссылки `?tab=repairs` и `?breakdown=1` — редирект на карточку без параметра.
- [ ] **Step 2:** Блок «Открытый ремонт»: суть, этап, кто и когда; ссылка в Веркштат только с правом на мастерскую; «Удалить» при `can_delete`. Форма нового ремонта при уже открытом показывает предупреждение.
- [ ] **Step 3:** Панель статуса и селект статуса в форме машины при открытом ремонте — выключены с текстом «Машина в ремонте — статус сменится, когда ремонт завершат».
- [ ] **Step 4:** История: строка ремонта (дата, суть, этап); ссылка только с правом на мастерскую. Тест: строка без `href` для роли без `maintenance`.
- [ ] **Step 5:** `npx vitest run src/lib/fleet`, `npx tsc --noEmit`. **Commit.**

### Task 10: Склад и оборудование на фирме

**Files:**
- Modify: `src/app/(app)/workshop/stock/page.tsx`, `stock/[id]/page.tsx`, `workshop/equipment/page.tsx`
- Modify: `src/components/workshop/stock-item-form.tsx`, `movement-form.tsx`, `stock-quick-sheet.tsx`, `stock-sections.tsx`, `model-filter.tsx`, `equipment-section.tsx`
- Modify: `qa/map.json` (параметры `model`, `add` у `/workshop/stock`)

- [ ] **Step 1:** Все выборки — по `workshopCompanyId(session)`; гард — `requireWorkshopAccess`.
- [ ] **Step 2:** Форма позиции: совместимые модели с годами (необязательно), сохраняются с `make_key` / `model_key`.
- [ ] **Step 3:** Движения: приход как сейчас; расход — «Списать без ремонта» с обязательной причиной; машина из формы и из быстрой шторки убрана. В журнале позиции у расхода в ремонт — номер машины и ссылка на ремонт.
- [ ] **Step 4:** Отметка «остаток не сходится» у позиции с балансом < 0 (в списке и в карточке); в плитке «ниже минимума» такие позиции считаются.
- [ ] **Step 5:** `npx vitest run src/lib/workshop src/components/workshop`, `npm run qa:map`. **Commit.**

### Task 11: Потребители старой схемы

**Files:**
- Modify: `src/lib/reminders/query.ts` (условия «незакрытый» → `in ('new','in_progress')`; гашение регламента и «скоро сервис» по открытому ремонту машины; склад и UVV — по `company_id`, показываются под любой локацией фирмы; ссылки на новые маршруты)
- Modify: `src/lib/reports/vehicle/collect-server.ts`, `build-repairs.ts`, `build-summary.ts`, `build-timeline.ts`, `build-service-plan.ts`, `src/lib/reports/labels.ts`, `registry.ts`
- Modify: `src/app/api/maintenance/export/route.ts`
- Modify: `src/lib/actions/vehicle-inspection-actions.ts:533` (кузовной ремонт → `recordDoneWork`-путь через `repair_record_done`; результат проверять)
- Modify: `src/lib/assistant/tools.ts`, `execute.ts`, `datasets.ts`, `src/components/assistant/proposal-card.tsx` (`propose_add_repair` → `createRepair`; `propose_start_repair`, `propose_complete_repair` → `setRepairStage`; `report_breakdown` → `createRepair`)
- Modify: `src/lib/platform/weekly-report.ts`, `src/lib/linked/types.ts`, `src/components/linked/transfer-sheet.tsx`, `src/lib/dashboard/attention.ts` (если читает ремонты)
- Modify: `qa/rls-counts-before.json` (пересобрать `npm run qa:rls-counts`)

- [ ] **Step 1:** `grep -rn "from(\"repairs\")\|from(\"repair_parts\")\|from(\"workshop_\|is_service\|service_item_id\|\.severity\|neq(\"status\", \"done\")" src scripts` — каждое попадание либо исправлено, либо записано, почему не трогаем. `src/lib/demo/seed-fuel.ts` не менять: сообщить владельцу, что он читает ремонты.
- [ ] **Step 2:** Тесты, которые уже есть рядом с изменёнными файлами, обновить под новую схему; добавить: напоминание регламента гаснет при открытом ремонте машины; отменённый ремонт не считается незакрытым; кузовной ремонт создаёт запись `kind = 'recorded'` и не меняет статус.
- [ ] **Step 3:** `npm run test:run`, `npx tsc --noEmit`, `npm run lint` — чисто. **Commit.**

### Task 12: Сиды, справочник, i18n, заключительные проверки

**Files:**
- Modify: `scripts/seed-pilot.ts`, `src/lib/demo/seed.ts`, `scripts/seed-demo.ts`, `scripts/qa-demo.ts` (свой блок, чужое не переставлять)
- Modify: `src/lib/assistant/app-guide.ts` (разделы около строк 213–243, 583, 607–619, 708–729, 810–849)
- Modify: `docs/i18n-glossary.md` (этапы ремонта, «выполненная работа», «остаток не сходится»)
- Modify: `docs/ROADMAP.md` (абзац о перестройке Веркштата)

- [ ] **Step 1: Сид.** Ремонты на всех четырёх этапах; «выполненная работа» задним числом; позиция с отрицательным остатком; позиция без цены; машина с двумя открытыми ремонтами; машина без ремонтов и модель без регламента. Разнородные строки вставлять раздельно (грабли PostgREST с NULL). Сид идёт через функции базы под пользователем-мастером, не прямыми вставками.
- [ ] **Step 2: Справочник ассистента** переписать под новый порядок: где заводят ремонт, три этапа, «Сломана» при создании, «Записать выполненную работу», кто что может, почему статус не меняется вручную при открытом ремонте, «Общее ТО» и счётчик последнего ТО из импорта.
- [ ] **Step 3: Агент `i18n-parity`;** `npm run test:run` (паритет, `keys-exist`, глоссарий, `app-guide.test`).
- [ ] **Step 4: Сторожа:** `npm run qa:map`, `qa:grants`, `qa:rls`, `qa:routes`.
- [ ] **Step 5: Агенты `slice-check` и `integration-seams`;** находки исправить.
- [ ] **Step 6: Визуальный прогон** (спросить владельца перед запуском dev на 3000): мастер с `maintenance` только в одной локации; диспетчер с одним `fleet`; человек без обоих прав; телефон и ПК. Пройти спек §6 «три момента» целиком.
- [ ] **Step 7:** Заметку «Что нового» и версию не делаем — их берёт тот, кто выпускается; записать владельцу готовый текст заметки в чат. **Commit.**
