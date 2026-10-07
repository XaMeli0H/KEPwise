# Связанные фирмы — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** две фирмы одного владельца связываются (платформа предлагает, оба
собственника подтверждают); люди с доступом к обеим переключаются как между
локациями; машины и вещи инвентаря передаются между фирмами «как мяч» — история
остаётся у прежней фирмы, возврат оживляет прежнюю карточку.

**Architecture:**
- **Связка** — таблица `company_links` + append-only `company_link_events`,
  пишут только функции базы (миграция 236).
- **Передача** — новая запись у получателя, архив у отправителя, append-only
  журнал `company_transfers` с `object_key` через всю цепочку; функции базы на
  каждый вид (237 — машина, 238 — вещь). `organization_id` нигде не
  переписывается.
- **Файлы** копируются сервисным клиентом под префикс получателя ДО транзакции
  базы; упала транзакция — копии удаляются; оборвалось — ночная уборка.
- **Разделы не объединяются:** ни одна прикладная таблица не ссылается на
  запись другой фирмы; мосты — переключение, передача, блок «Прошлая история».

**Tech Stack:** Next.js 16 (App Router, server actions), Supabase Postgres +
RLS + Storage, vitest, SQL-смоук через psql.

**Договорённость с сессией «Локации»:** `docs/superpowers/coordination/2026-10-07-linked-companies-vs-locations.md` — обязательна к чтению: номера миграций, чьи файлы, общие файлы.

**Spec:** `docs/superpowers/specs/2026-10-07-linked-companies-design.md` —
исполнитель читает его целиком; «спек § X» ниже ведёт туда.

## Global Constraints

- **Миграции 236, 237, 238.** Перед созданием — `ls supabase/migrations | tail -1`:
  если номер занят (параллельная ветка), взять следующий и поправить ссылки в
  плане. Шаблон и порядок — скилл `new-migration`. После каждой —
  `npm run db:reset && docker restart supabase_kong_kepwise && npm run seed`.
  В облако применяет владелец — **не пушить**, не коммитить без просьбы
  (правило проекта: коммит только по команде; шаги «Commit» ниже — локальные
  WIP-коммиты в ветке, без пуша).
- **Функции базы** — `security definer`, `set search_path = public`, права через
  `public.verified_uid()` (не `auth.uid()`, 197), `revoke all … from public, anon`
  + `grant execute … to authenticated` (ловушка default ACL, 187).
- **Ошибки server action** — `new ActionError("<код>")`, на клиенте `errorCode(e)`.
  Коды отказов функций — `raise exception '<code>'` с `errcode`, разбор в одном
  месте (образец `moveErrorCode`, depots.ts:53).
- **Гард записи** — `canEditModule(session-of-org, module)` в обеих организациях;
  в базе — `current_user_can_edit_module(org, module)` для source И target.
- **i18n** — только `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`,
  тон «ты», термины по `docs/i18n-glossary.md`.
- **Дата «сегодня»** — `todayIn(tz)`; выборки растущих таблиц — `readAll`.
- **`.update()`/`.delete()`, от которых зависит логика, — с `.select("id")`.**
- **Подтверждения — окном приложения**, не `window.confirm()`.
- **Справочник ассистента** `src/lib/assistant/app-guide.ts` правится в том же
  срезе, что экраны (сторож `app-guide.test.ts` по `qa/map.json`).
- **Закрытый список документов машины, которые уезжают:** `tuv_hu`, `warranty`.
  Остальные (`registration`, `accounting_control`, `insurance`, `leasing`,
  `maintenance_package`, `other`) остаются у А.

## Review Focus

1. **Человек с правом только в одной фирме** — пункт «Передать» не виден;
   прямой вызов action/RPC даёт `forbidden`, ничего не создано и не архивировано.
   → смоук 237, сценарий «C».
2. **Связка `proposed`/`dissolved`** — передача отказывает `link_inactive`,
   превью показывает причину, а не пустой список фирм. → смоук 237.
3. **Возврат через цепочку А→Б→В→А** — оживает исходная карточка А, а не
   создаётся дубль. → смоук 237, сценарий «цепочка».
4. **Транзакция базы упала после копирования файлов** — у получателя не остаётся
   файлов-сирот (удаляются сразу; уборка — страховка). → тест
   `copy-files-server.test.ts`.
5. **Живая машина с тем же госномером/VIN у получателя** — отказ
   `plate_taken`/`vin_taken` с номером в тексте, а не общий «уже есть».
   → смоук 237.

---

### Task 1: Миграция 236 — связка фирм

**Files:**
- Create: `supabase/migrations/20261007120500_236_company_links.sql`
- Create: `scripts/linked-companies-smoke.sql` (раздел «связка»; задачи 2–3 его дополняют)
- Test: `src/lib/qa/linked-companies-db.test.ts` (сторож по тексту миграций, образец `fuel-company-wide-db.test.ts`)

**Interfaces:**
- Produces (SQL):
  - `company_links(id, company_a, company_b, status, proposed_by, proposed_at, a_confirmed_by, a_confirmed_at, b_confirmed_by, b_confirmed_at, closed_by, closed_at)` — `status in ('proposed','active','declined','dissolved')`, `check (company_a < company_b)`, частичный unique `(company_a, company_b) where status in ('proposed','active')`; обе ссылки `on delete cascade`, триггер: обе — головные (`parent_id is null`).
  - `company_link_events(id, link_id, kind, actor_id, organization_id, created_at)` — `kind in ('proposed','confirmed','declined','dissolved')`, append-only (нет update/delete политик и grant'ов).
  - `propose_company_link(p_a uuid, p_b uuid) returns uuid` — только `is_platform_admin()`; нормализует порядок; `link_exists` при живой паре.
  - `respond_company_link(p_link uuid, p_accept boolean) returns text` — вызывающий `is_owner` активного членства в головной одной из сторон; ставит подтверждение своей стороны; обе стороны → `active`; отказ → `declined`. Коды: `not_found`, `forbidden`, `link_closed`, `already_confirmed`.
  - `dissolve_company_link(p_link uuid) returns void` — собственник любой стороны или платформа; только из `active`/`proposed`.
  - `linked_company_ids(p_company uuid) returns setof uuid` (stable, definer) — головные, связанные с `p_company` активной связкой. Её зовут функции задач 2–3.
- RLS: чтение `company_links`/`company_link_events` — `verified_uid()` член головной одной из сторон с `is_owner` или `module_access->>'admin' = 'edit'`, либо платформа.

- [ ] **Step 1: Сторож по тексту миграций** — `linked-companies-db.test.ts`: последняя редакция каждой из четырёх функций содержит `security definer` и `verified_uid()` и не содержит `auth.uid()`; у `company_link_events` нет `create policy … for (update|delete)`; есть `revoke all on function public.respond_company_link` … `from public, anon`.
- [ ] **Step 2: Прогнать — падает** (`npx vitest run src/lib/qa/linked-companies-db.test.ts` → FAIL: функции не найдены).
- [ ] **Step 3: Смоук «связка»** в `scripts/linked-companies-smoke.sql` по образцу `scripts/inventory-smoke.sql` (begin…rollback, `smoke.put/id`, роль `authenticated` + `request.jwt.claims`). Сцена: фирмы `Alpha GmbH` и `Beta GmbH` (головные), депо `Alpha Süd`, чужая `Fremd GmbH`; `OA` — владелец Alpha, `OB` — владелец Beta, `M` — админ Alpha (не владелец), `P` — платформа. Проверки: `M` не может подтвердить (`forbidden`); `OA` подтвердил → статус `proposed`; `OB` подтвердил → `active`; повторное предложение пары → `link_exists`; связать депо → отказ; `Fremd` не видит строку связки; `dissolve` от `OB` → `dissolved`, событий ровно 4. Последняя строка — `LINKED SMOKE OK`.
- [ ] **Step 4: Миграция 236** по скиллу `new-migration` (шапка: зачем, решения владельца 07.10 №1, почему пара, а не группа).
- [ ] **Step 5: Проверить** — `npm run db:reset`; `PGPASSWORD=postgres psql -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 54322 -U postgres -f scripts/linked-companies-smoke.sql` → `LINKED SMOKE OK`; сторож → PASS; агент `migration-guard` на файл — без замечаний.
- [ ] **Step 6: Commit** (локально) — `feat(linked): миграция 236 — связка фирм`.

### Task 2: Миграция 237 — журнал передач и передача машины

**Files:**
- Create: `supabase/migrations/20261007121000_237_company_transfers_vehicle.sql`
- Modify: `scripts/linked-companies-smoke.sql` (раздел «машина»)
- Modify: `src/lib/qa/linked-companies-db.test.ts`

**Interfaces:**
- Consumes: `linked_company_ids(uuid)` (Task 1).
- Produces (SQL):
  - `company_transfers(id, link_id, kind, object_key, source_org, source_id, target_org, target_id, source_name, target_name, transferred_by, transferred_at, manifest jsonb, returns_transfer_id)` — `kind in ('vehicle','inventory_item')`; `source_org`/`target_org` → organizations `on delete set null`; `link_id` → `company_links on delete set null`; индексы `(target_org, target_id)`, `(source_org, source_id)`, `(object_key)`. Append-only. Чтение: член `source_org` или `target_org` с `current_user_has_module(org, case kind when 'vehicle' then 'fleet' else 'inventory' end)`.
  - Новые значения проверок: `vehicle_odometer_entries.source` + `'transfer'` (перечень из 157 + новое); `vehicle_status_events.event_type` — добавить `'transferred_out'`, `'transferred_in'`, `'returned_in'` (если на колонке есть check — расширить, иначе только использовать).
  - `vehicle_transfer_preview(p_vehicle uuid, p_target uuid) returns jsonb` — `{ goes: {...}, stays: {fuel_entries, repairs, inspections, damage_reports, handovers, accidents, fines, insurance_policies, documents_staying, tasks}, changes: {fleet_number_after, tour_cleared, day_marks_removed, service_points_unmatched}, blockers: text[], is_return: boolean, documents_to_copy: [{id, storage_path, doc_type}] }`. Блокеры (коды): `link_inactive`, `forbidden`, `handed_out`, `open_repairs`, `unsigned_damage`, `open_tasks`, `tracker_lock_schedule`, `tracker_live_link`, `plate_taken`, `vin_taken`. Для `plate_taken`/`vin_taken` — проверка живых (`is_archived = false`) машин всех организаций фирмы-получателя.
  - `transfer_vehicle_to_company(p_vehicle uuid, p_target uuid, p_copied_docs jsonb) returns jsonb` — повторяет проверки превью (блокеры → `raise exception '<code>'`). Источник — активная запись; target — организация фирмы, связанной с фирмой источника (`linked_company_ids`). **Не возврат:** insert в `vehicles` (все колонки машины, кроме id/organization_id/fleet_number/assigned_employee_id/tour_id/is_archived/archived_at/created_at/updated_at — номер парка выдаёт триггер получателя); стартовая точка пробега `source='transfer'` у Б и закрывающая у А; `vehicle_documents` по `p_copied_docs` (пути уже под префиксом Б); точки сервисного плана по совпадению пункта регламента Б; срок огнетушителя — стартовая отметка; снимок открытых отметок повреждений. **Возврат** (в фирме-получателе есть архивная машина с тем же `object_key`): разархивировать её в её прежней локации, обновить пробег/сроки/повреждения/документы (документы с тем же `doc_type`+`expires_on` не дублировать), `returns_transfer_id` = последняя передача из этой фирмы. В обоих случаях: источник — архив (`is_archived`, `archived_at`, статус `out_of_service`, событие `transferred_out`), у А снимаются тур и будущие отметки E/W/S (217), строка журнала с `object_key` (новый `gen_random_uuid()` при первой передаче объекта, иначе — из предыдущей строки), `manifest` = превью на момент передачи. Ответ: `{ target_id, is_return, fleet_number, manifest }`.
- Коды ошибок: блокеры выше + `not_found`.

- [ ] **Step 1: Сторож** — дополнить тест: обе функции definer + `verified_uid()`; ни одна функция 237 не содержит `update public.\w+ set organization_id`; `company_transfers` без update/delete политик.
- [ ] **Step 2: Смоук «машина» — падает.** Сцена из Task 1 (связка `active`) + `FA` — `fleet: edit` в Alpha и Beta; `C` — `fleet: edit` только в Alpha. Проверки:
  - `C` → `transfer_vehicle_to_company` → `forbidden`, машина в Alpha не архивирована;
  - машина, выданная водителю → `handed_out`;
  - у Beta живая машина с тем же госномером → `plate_taken`;
  - связка `dissolved` → `link_inactive`;
  - удачная передача: в Beta новая машина с тем же VIN, `fleet_number` из счётчика Beta, пробег = последний у Alpha, документы — только `tuv_hu`/`warranty`; в Alpha машина `is_archived`, заправок у Alpha столько же, сколько до;
  - **цепочка** Alpha→Beta→Alpha: оживает исходная машина Alpha (тот же id, тот же `fleet_number`), машина Beta в архиве, `count(*) from vehicles where vin = …` в Alpha = 1;
  - пользователь Beta без членства в Alpha видит строку журнала (как `target_org`), но не видит заправки Alpha.
- [ ] **Step 3: Миграция 237.**
- [ ] **Step 4: Проверить** — `db:reset`, смоук → `LINKED SMOKE OK`, сторож PASS, `migration-guard`, `npm run qa:grants`, `npm run qa:rls`.
- [ ] **Step 5: Commit** (локально) — `feat(linked): миграция 237 — журнал передач и передача машины`.

### Task 3: Миграция 238 — передача вещи инвентаря

**Files:**
- Create: `supabase/migrations/20261007122000_238_company_transfers_inventory.sql`
- Modify: `scripts/linked-companies-smoke.sql` (раздел «вещь»), `src/lib/qa/linked-companies-db.test.ts`

**Interfaces:**
- Consumes: `company_transfers`, `linked_company_ids` (Tasks 1–2).
- Produces (SQL):
  - Проверки 223: `inventory_items.disposal_reason` + `'transferred'`; `inventory_events.kind` + `'transferred_out'`, `'transferred_in'`. Функции 224, перечисляющие причины (форма выбытия, восстановление), не должны предлагать `transferred` человеку — проверить `inventory_dispose_item`: причина `transferred` из неё → `forbidden`.
  - `inventory_transfer_preview(p_item uuid, p_target uuid, p_place uuid, p_qty numeric) returns jsonb` — `{ goes, stays: {events}, changes: {inventory_number_after, new_qr}, blockers, is_return, files_to_copy: [photo_path, receipt_path] }`. Блокеры: `link_inactive`, `forbidden`, `count_open` (открытая Inventur в месте источника или получателя), `inventory_number_taken`, `qty_invalid` (stock: `p_qty` ≤ 0 или > остатка), `place_other_org`.
  - `transfer_inventory_item_to_company(p_item uuid, p_target uuid, p_place uuid, p_qty numeric, p_target_item uuid, p_copied jsonb) returns jsonb` — piece: новая вещь (или оживление по `object_key`: `status='active'`, очистка disposal-полей, прежние номер и `qr_code`), у источника `status='disposed'`, `disposal_reason='transferred'`, событие `transferred_out`; stock: у источника событие `transferred_out` с `qty_delta = -p_qty`, у получателя приход `transferred_in` в `p_target_item` (позиция Б) или новая позиция. Строка `company_transfers` (`kind='inventory_item'`). Писать под флагом `kepwise.inventory_rpc`, как функции 224.
  - `inventory_resolve_code` / `inventory_resolve_item` (235/224): если вещь `disposed` с `transferred` — идти по `company_transfers` (`source_id` = вещь) к живой записи; есть членство и право — ответ `switch` на неё, иначе новый вид ответа `transferred` с названием фирмы.

- [ ] **Step 1: Смоук «вещь» — падает.** Проверки: piece Alpha→Beta — у Beta новый `qr_code`, у Alpha вещь `disposed/transferred`; возврат → та же вещь Alpha `active` со старым `qr_code`; stock 10 шт, передать 4 → у Alpha 6, у Beta 4; передать 11 → `qty_invalid`; открытая Inventur в месте Beta → `count_open`; `inventory_dispose_item(..., 'transferred')` от человека → отказ; `inventory_resolve_code(<старый код>)` для человека с членством в обеих → указывает на вещь Beta.
- [ ] **Step 2: Миграция 238.**
- [ ] **Step 3: Проверить** — `db:reset`, смоук `LINKED SMOKE OK`, `scripts/inventory-smoke.sql` → `INVENTORY SMOKE OK` (не сломали 224), сторож, `migration-guard`, `qa:grants`, `qa:rls`.
- [ ] **Step 4: Commit** (локально).

### Task 4: Типы и чистая логика

**Files:**
- Modify: `src/types/database.ts` (типы трёх таблиц, новые значения перечислений: `VehicleOdometerSource` += `"transfer"`, `InventoryDisposalReason` += `"transferred"`, события)
- Create: `src/lib/linked/types.ts`, `src/lib/linked/logic.ts`, `src/lib/linked/logic.test.ts`

**Interfaces:**
- Produces:
  - `type CompanyLinkStatus = "proposed" | "active" | "declined" | "dissolved"`
  - `type TransferKind = "vehicle" | "inventory_item"`
  - `type TransferBlocker = "link_inactive" | "forbidden" | "handed_out" | "open_repairs" | "unsigned_damage" | "open_tasks" | "tracker_lock_schedule" | "tracker_live_link" | "plate_taken" | "vin_taken" | "count_open" | "inventory_number_taken" | "qty_invalid" | "place_other_org"`
  - `type VehicleTransferPreview` / `InventoryTransferPreview` — форма ответа превью из Tasks 2–3 (camelCase не вводить: поля как в jsonb).
  - `blockerKey(b: TransferBlocker): string` — i18n-ключ `lnkBlock_<b>`.
  - `transferErrorCode(message: string): string` — разбор `raise exception` в код для `ActionError` (образец `moveErrorCode`); неизвестное → `explainDbError`.
  - `historySegments(rows: TransferJournalRow[], currentRecordId: string, today: string, tz?: string): HistorySegment[]` (хвост решается по `target_id` последней передачи = id показанной записи; Ruling S) — отрезки «до 07.10 — фирма А», цепочка по времени, последний отрезок — текущая фирма не выводится.
  - `linkSideFor(link, companyId): "a" | "b" | null`, `awaitingMyConfirmation(link, companyId): boolean`.

- [ ] **Step 1: Тесты** `logic.test.ts`: `transferErrorCode('… plate_taken:KW-BL 21')` → `"lnkBlock_plate_taken:KW-BL 21"`; `historySegments` для А→Б→А даёт два отрезка «А до 07.10», «Б 07.10–20.10»; `awaitingMyConfirmation` true только для стороны без `*_confirmed_at` при `status='proposed'`.
- [ ] **Step 2: FAIL → Step 3: реализация → Step 4: PASS** (`npx vitest run src/lib/linked`), `npx tsc --noEmit`.
- [ ] **Step 5: Commit** (локально).

### Task 5: Server actions — связка

**Files:**
- Create: `src/lib/actions/company-links.ts` (`"use server"`)
- Modify: `src/lib/actions/platform.ts` — только если общий помощник `logPlatformAction` не экспортирован; иначе не трогать
- Test: `src/lib/actions/company-links.test.ts` (моки по образцу соседних `*.test.ts` actions)

**Interfaces:**
- Consumes: SQL Task 1.
- Produces:
  - `proposeCompanyLink(companyA: string, companyB: string): Promise<{ id: string }>` — `requirePlatform()`, rpc `propose_company_link`, запись `platform_access_log`.
  - `respondCompanyLink(linkId: string, accept: boolean): Promise<void>` — сессия, `respond_company_link`, `revalidatePath("/", "layout")`.
  - `dissolveCompanyLink(linkId: string): Promise<void>`.
  - `listCompanyLinks(): Promise<CompanyLinkView[]>` — для экрана настроек и кабинета; `CompanyLinkView = { id, status, otherCompany: { id, name }, myConfirmedAt, otherConfirmedAt, proposedAt }`.

- [ ] **Step 1: Тесты** — не-платформа → `proposeCompanyLink` бросает `ActionError("Forbidden")`; ошибка базы `forbidden` от `respond_company_link` → `ActionError` с кодом `Forbidden`; успех `respondCompanyLink` зовёт `revalidatePath`.
- [ ] **Step 2–4:** FAIL → реализация → PASS.
- [ ] **Step 5: Commit** (локально).

### Task 6: Server actions — передача и файлы

**Files:**
- Create: `src/lib/actions/company-transfers.ts` (`"use server"`)
- Create: `src/lib/linked/copy-files-server.ts`, `src/lib/linked/copy-files-server.test.ts`
- Create: `src/lib/linked/orphans-sweep-server.ts`; Modify: `src/app/api/platform/subscriptions-sweep/route.ts` (вызов рядом с `sweepOrphanSickNotes`)
- Create: `src/lib/linked/bulk.ts` — `BULK_TRANSFER_MAX = 50` (не в `src/lib/locations/bulk.ts`: файл «Локаций», см. договорённость)

**Interfaces:**
- Consumes: SQL Tasks 2–3, `transferErrorCode` (Task 4).
- Produces:
  - `vehicleTransferPreview(vehicleId: string, targetOrgId: string): Promise<VehicleTransferPreview>`
  - `transferVehicleToCompany(vehicleId: string, targetOrgId: string, acknowledged: true): Promise<{ targetId: string; isReturn: boolean; fleetNumber: string }>`
  - `transferManyVehiclesToCompany(ids: string[], targetOrgId: string, acknowledged: true): Promise<BulkMoveOutcome[]>` — последовательно, ≤ `BULK_TRANSFER_MAX`, отчёт поимённо (образец `moveManyToLocation`).
  - `inventoryTransferPreview(itemId: string, targetOrgId: string, placeId: string, qty: number | null): Promise<InventoryTransferPreview>`
  - `transferInventoryItemToCompany(itemId: string, targetOrgId: string, placeId: string, qty: number | null, targetItemId: string | null, acknowledged: true): Promise<{ targetId: string; isReturn: boolean }>`
  - `transferTargets(kind: TransferKind): Promise<{ orgId: string; companyName: string; locationName: string }[]>` — локации связанных фирм, где у человека есть членство с правом правки модуля.
  - `copyFilesForTransfer(paths: { bucket: string; from: string }[], targetOrgId: string, transferKey: string): Promise<{ copied: { from: string; to: string }[] }>` и `removeCopies(to: string[]): Promise<void>` — сервисный клиент; путь получателя `<targetOrgId>/<остаток пути с заменой первого сегмента>`; при сбое любой копии удаляет уже сделанные и бросает.
  - `sweepTransferOrphans(): Promise<number>` — файлы под префиксами организаций, на которые нет строк `vehicle_documents`/`inventory_items`, созданные > 24 ч назад и помеченные сегментом `transfer-<key>` в пути.
- Порядок в `transferVehicleToCompany`: `acknowledged !== true` → `ActionError("lnkAckRequired")`; источник только из активной организации (как R24 в `moveTo`); превью → блокеры → `ActionError(blockerKey)`; копии; rpc; ошибка rpc → `removeCopies` + `ActionError(transferErrorCode)`; `recordAuditEvent` в обеих организациях (`action: "transferred_company"`); `revalidatePath("/", "layout")`. Cookie активной организации не трогать.

- [ ] **Step 1: Тесты** `copy-files-server.test.ts`: вторая копия падает → первая удалена, ошибка проброшена; путь получателя начинается с `targetOrgId`. Тест action (моки): без `acknowledged` → `lnkAckRequired`; rpc вернул ошибку → `removeCopies` вызван с путями копий.
- [ ] **Step 2–4:** FAIL → реализация → PASS; `npx tsc --noEmit`.
- [ ] **Step 5: Commit** (локально).

### Task 7: Экраны связки — кабинет, настройки, напоминание

**Files:**
- Create: `src/components/platform/company-links-section.tsx`; Modify: `src/app/(app)/platform/page.tsx` (секция рядом с организациями)
- Create: `src/app/(app)/settings/linked/page.tsx`, `src/components/settings/linked-companies.tsx`; Modify: `src/app/(app)/settings/page.tsx` (пункт «Связанные фирмы», виден `is_owner`/админу головной)
- Create: `src/lib/reminders/company-link-block.ts` + `.test.ts`; Modify: `src/lib/reminders/query.ts` (подключить блок)

**Interfaces:**
- Consumes: Task 5.
- Produces: `companyLinkReminders(input: { links: CompanyLinkView[]; isOwner: boolean; canWrite: boolean }): Reminder[]` — одна жёлтая строка «Платформа предлагает связать фирму с “{name}”» на каждую связку, ожидающую подтверждения этой стороны; ключ строки `company-link-<id>`; ведёт на `/settings/linked`.
- Кабинет: выбрать две головные организации → «Предложить связку»; список пар со статусом и датами подтверждений; «Разорвать».
- Настройки: статус, кто/когда подтвердил с каждой стороны, «Подтвердить / Отклонить / Разорвать» (окно подтверждения приложения с текстом последствий из спека § «Связка»).

- [ ] **Step 1: Тест блока** — владелец стороны без подтверждения получает строку; не-владелец — нет; `active` связка — строк нет.
- [ ] **Step 2–4:** FAIL → реализация → PASS.
- [ ] **Step 5: i18n-ключи** (`lnk*`) через `i18n:add`; `npx vitest run src/lib/i18n` PASS.
- [ ] **Step 6: Визуальная проверка** (скилл `local-stack`): кабинет предлагает пару из сида, `OA` и `OB` подтверждают; скриншоты в `.context/`.
- [ ] **Step 7: Commit** (локально).

### Task 8: Экран передачи — машина и вещь

**Files:**
- Create: `src/components/linked/transfer-sheet.tsx` (панель снизу через портал, образец `src/components/locations/move-to-location.tsx`, адрес `?transfer=1`)
- Modify: `src/components/fleet/vehicle-actions-menu.tsx` (пункт «Передать в фирму …» после «Переместить», виден при непустом `transferTargets("vehicle")`)
- Modify: `src/app/(app)/fleet/[id]/page.tsx` (открыть панель по `?transfer=1`)
- Пакетная передача из списка — **последней**, через слот действий в `src/components/locations/bulk-select.tsx`, который добавляют «Локации» (договорённость п. 3); сам файл не правим. Нет слота к моменту задачи — пакет откладывается, одиночная передача выходит без него.
- Modify: `src/components/inventory/item-actions.tsx`, `src/app/(app)/inventory/[id]/page.tsx` (пункт и панель; для stock — поле количества и выбор позиции Б или «новая позиция»)

**Interfaces:**
- Consumes: Task 6.
- Панель: выбор фирмы и локации → превью → разделы «Уедет», «Останется у фирмы “А”» (счётчики), «Что изменится», «Почему нельзя» (блокеры с текстом, что сделать) → галочка «Я понимаю, что передаю эти данные в фирму “{name}”» → «Передать» (неактивна без галочки и при блокерах). После вещи-piece — кнопка «Напечатать наклейку» (существующий путь печати). После успеха панель закрывается в список своей локации (как у переезда).

- [ ] **Step 1: Тест компонента** (jsdom, образец `place-switcher.test.tsx`): кнопка `disabled` без галочки; при `blockers.length > 0` — `disabled` и виден текст блокера; галочка содержит название фирмы.
- [ ] **Step 2–4:** FAIL → реализация → PASS.
- [ ] **Step 5: i18n-ключи.**
- [ ] **Step 6: Визуальная проверка** — передать машину из сида, затем вернуть (оживает прежняя карточка с прежним номером); вещь piece и stock; машину с водителем — видна причина отказа. Телефон (390 px) и ПК. Скриншоты в `.context/`.
- [ ] **Step 7: Commit** (локально).

### Task 9: «Прошлая история», переключение по ссылке, QR

**Files:**
- Create: `src/components/linked/past-history.tsx`, `src/lib/linked/history-server.ts`
- Create: `src/components/linked/other-company-record.tsx` (экран «Эта запись в фирме “Б” — переключиться?»)
- Modify: `src/app/(app)/fleet/[id]/page.tsx`, `src/app/(app)/inventory/[id]/page.tsx` — блок истории; перед `notFound()` проверка «запись в другой организации, где я активный член» → `other-company-record`
- Modify: `src/app/(app)/i/[id]/page.tsx`, `src/lib/inventory/resolve.ts` (+ вид `transferred`)

**Interfaces:**
- Consumes: `historySegments` (Task 4), `switchCompany(orgId, stayOn)` из `src/lib/actions/depots.ts:450`.
- Produces: `loadPastHistory(kind: TransferKind, recordId: string): Promise<HistorySegment[]>` (читает `company_transfers` по `object_key` текущей записи; названия — из снимков `source_name`/`target_name`); `findRecordOrg(kind, id): Promise<{ orgId: string; companyName: string } | null>` — только среди организаций активных членств человека.
- Кнопка «Открыть в фирме “А”» — `switchCompany(orgId, "/fleet/<id>")` после подтверждения окном приложения; `stayPathAfterSwitch` отбрасывает путь с id, поэтому для этого перехода — отдельный redirect на карточку после смены (не через `stayOn`). Нет членства в А — только текст отрезка.

- [ ] **Step 1: Тесты** — `resolveDecision` для ответа `transferred` → вид `transferred` с названием фирмы; `other-company-record` рендерит название фирмы и кнопку.
- [ ] **Step 2–4:** FAIL → реализация → PASS.
- [ ] **Step 5: i18n-ключи.**
- [ ] **Step 6: Визуальная проверка** — карточка переданной машины в Б показывает «до … — фирма А», кнопка переключает и открывает архивную карточку; ссылка `/fleet/<id А>` из Б — экран вопроса; старая наклейка вещи ведёт к живой вещи.
- [ ] **Step 7: Commit** (локально).

### Task 10: Штрафы/ДТП по дате и подсказка в «Команде»

**Files:**
- Modify: `src/lib/incidents/lookup-server.ts` (`suggestDriverAt`) + его тест
- Modify: `src/app/(app)/settings/team/…` (форма добавления: «Добавить из фирмы “Б”» — выбор из команды связанной фирмы, отправка через существующий `inviteAccount`)

**Interfaces:**
- `suggestDriverAt` — новый исход `{ kind: "other_company", companyName: string, since: string }`, когда на дату нарушения машина по журналу передач была в другой фирме (у Б — до передачи; у А — после). Существующие исходы не меняются.
- `linkedTeamCandidates(): Promise<{ userId: string; name: string; companyName: string }[]>` в `src/lib/actions/company-links.ts` — члены активных связанных фирм, которых нет в команде текущей; только для того, у кого право «Команда» (`requireAdmin`).

- [ ] **Step 1: Тест** `suggestDriverAt`: дата до передачи у Б → `other_company` с названием А; дата после — прежняя логика.
- [ ] **Step 2–4:** FAIL → реализация → PASS.
- [ ] **Step 5: i18n-ключи; визуальная проверка** формы в «Команде».
- [ ] **Step 6: Commit** (локально).

### Task 11: Справочник ассистента, сид, сквозная проверка

**Files:**
- Modify: `src/lib/assistant/app-guide.ts` (спек § «Ассистент и справочник»: что передаётся и что нет — сотрудники, топливные карты, туры, трекеры — и что делать вместо)
- Modify: `scripts/seed-pilot.ts` (спек § «Сид»: вторая головная фирма с активной связкой, пара `proposed`, человек в обеих, одна переданная машина и вещь, машина с водителем)

- [ ] **Step 1:** `app-guide.ts` + `npm run qa:map` (новые экраны в карте) → `npx vitest run src/lib/assistant` PASS.
- [ ] **Step 2:** сид → `npm run db:reset && docker restart supabase_kong_kepwise && npm run seed` без ошибок; голый сотрудник `IMP01` на месте.
- [ ] **Step 3: Полный прогон:** `npm run lint`, `npm run test:run`, `npm run build`, `npm run qa:grants`, `npm run qa:rls`, `npm run qa:routes`, оба SQL-смоука.
- [ ] **Step 4:** агент `integration-seams` по ветке; находки — исправить.
- [ ] **Step 5: Основной прогон под обычным сотрудником** (не админ, не платформа) с правом `fleet: edit` в обеих фирмах — три момента (`docs/QA.md`): пустые списки связанных фирм, ошибочная передача и возврат, передача после разрыва связки.
- [ ] **Step 6: Commit** (локально). Заметка «Что нового», версия, выдача миграций 236–238 владельцу в облако — при выпуске через `/ship` и скилл `whats-new`, не в этом плане.
