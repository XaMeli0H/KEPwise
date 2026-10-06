# «Инвентарь» и Inventur — план реализации (этап 1)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Раздел `/inventory` вместо заглушки «Inventarisierung» в «Инструментах»:
- реестр штучных вещей и вещей по количеству, закреплённых за местами локации, с журналом;
- три способа заполнения: вручную, из Excel, обходом;
- перенос между локациями;
- пересчёт (Inventur) со слепым счётом, проверкой, подписями, печатью и протоколом PDF;
- выгрузка для Steuerberater, лист QR-наклеек, два напоминания.

**Architecture:** вариант A спека.
- Одна таблица `inventory_items` (`kind piece|stock`).
- Журнал `inventory_events` — источник правды. `quantity` — кэш, меняют только функции базы.
- Пересчёт = снимок строк + отметки, которые только дописываются.
- Защита и неизменность — в базе: стражи, гранты, функции `security definer`.
- Слои приложения:
  - TS-логика без ввода-вывода — в `src/lib/inventory/*.ts` (с тестами);
  - серверные действия — в `src/lib/actions/inventory*.ts`;
  - страницы — в `src/app/(app)/inventory/**`;
  - PDF и выгрузки — API-маршрутами по образцу `/api/reports/briefing`.

**Tech Stack:** Next.js App Router (версия проекта — при сомнении читать
`node_modules/next/dist/docs/`), Supabase Postgres + RLS + Storage, Vitest, Tailwind,
`@react-pdf/renderer` через `src/lib/reports/render/pdf.tsx`, `exceljs`. Новая зависимость —
только `uqr` (MIT, 0.1.3) для матрицы QR.

**Spec:** `docs/superpowers/specs/2026-10-06-inventory-design.md` — читать целиком перед любой
задачей. Раздел 2 (решения владельца 1–15) не пересматривается.

Справка (из разведки 06.10, может устареть — сверять с кодом):
- карта интеграции: `/private/tmp/claude-501/-Users-ruslan-Projects-kepwise/fcc68c18-b3ed-41fb-97f7-60ed3611aceb/scratchpad/inventory-codebase.md`;
- архитектура: `…/scratchpad/inventory-architecture.md`.

## Global Constraints

**Где и как работаем:**
- Работа только в worktree `/Users/ruslan/Projects/kepwise-inventory`, ветка `feat/inventory`.
  **Никаких `git push`**, ничего в облако. `supabase/CLOUD.md` не трогаем.
- Миграции — `supabase/migrations/20261006HHMMSS_22N_*.sql`:
  - 223 — таблицы и стражи;
  - 224 — функции;
  - 225 — импорт.
- После каждой миграции: `npm run db:reset` → `docker restart supabase_kong_kepwise` →
  `npm run seed`.
- В облаке применено по 222 (`supabase/CLOUD.md`), поэтому 223–225 в этой ветке править можно.
  Если хук отказывает, остановиться и сообщить, а не обходить его.
- Коммиты:
  - автор `XaMeli0H <dizertot@gmail.com>`;
  - в конце строка `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`;
  - `git add` только своих файлов, никогда `-A`.

**База:**
- RLS по образцу 217:
  - `organization_id in (select public.member_org_ids()) and organization_id in (select public.module_org_ids('inventory'))`;
  - для записи — `edit_org_ids('inventory')`.
- Права в функциях — через эти же хелперы и `public.verified_uid()`, никогда `auth.uid()` для
  прав (сторож `db-second-factor.test.ts`).
- Каждая таблица:
  - триггер `zzz_org_change_guard` (194);
  - `set_updated_at`, если есть `updated_at`.
- Функции `security definer set search_path = public`:
  - `revoke all … from public, anon`;
  - `grant execute … to authenticated`;
  - отказ — `raise exception '<code>' using errcode = 'P0001'` в стиле 198.

**Код действий:**
- `"use server"` первой строкой.
- Ошибки — `new ActionError("<code>")` из `src/lib/actions/action-error.ts`, на клиенте —
  `errorCode(e)`.
- Растущие выборки — только `readAll` (`src/lib/supabase/paged.ts`) с `.order().range()`.
- Удаление — `.delete().select("id")`.
- «Сегодня» — `todayIn(tz)` / `localToday()`.
- В списках `<Link prefetch={false}>`.

**Тексты:**
- Новые i18n-ключи — только `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`,
  тон «ты».
- Термины — по разделу 3 спека и `docs/i18n-glossary.md`:
  - **Ausmusterung**, не «Abschreibung»;
  - без «Asset», «Audit», «Stocktake»;
  - «Lager» не для офисных мест;
  - без «HGB-/DGUV-konform».

**Права, деньги, сторожа:**
- Право раздела — `inventory`:
  - чтение — `hasModuleAccess(session,"inventory")`;
  - запись — `canEditModule(session,"inventory")` (включает платёжный барьер).
- В каждом маршруте и странице — буквальная строка `hasModuleAccess(session,"inventory")` (её
  ищет `qa:map`).
- Цена — `unit_cost_net`, **за единицу**; подсказка GWG только у `piece`.
- Номер уникален по `(company_id, lower(inventory_number))` вместе со списанными. Пустой номер →
  `INV-00001…`, `number_source='generated'`.
- Перед коммитом каждой задачи — `npx vitest run <свои тесты>` и `npm run lint`. Полный
  `npm run test:run` и `npm run build` — в задачах 15–16.

## Review Focus

1. **Повтор из подвала.** Тот же `entry.id` или `item.id` пришёл дважды → одна отметка и одна
   вещь, без ошибки. Тест — Task 2 (смоук: двойной вызов `inventory_record_entry` и
   `inventory_add_item_during_count` с тем же id) и Task 9 (очередь отправки не дублирует).
2. **Пересчёт открыт, а кто-то списывает, отмечает «Пропала» или меняет единицу у вещи из
   снимка** → отказ `item_in_open_count` с названием пересчёта. Закрытие при расхождении статуса
   или единицы со снимком → `snapshot_changed`. Тест — Task 2 (смоук) и Task 6 (карточка
   показывает причину).
3. **Удаление аккаунта считающего после закрытия** не падает, имена в протоколе остаются, печать
   не «verändert». Тест — Task 2 (смоук: `delete from auth.users` под ролью сервиса → протокол
   цел) и Task 8 (`sealPayload` без uuid).
4. **Полночь по Берлину** в `occurred_on` и в дате отчёта: 00:30 по Берлину — это сегодня по
   Берлину. Тест — Task 4 (`defaultOccurredOn` через `todayIn`) и Task 2 (`occurred_on` в
   будущем → `occurred_on_future`).
5. **Человек с правом только «просмотр» или без права** открывает `/inventory`, `/i/[id]` и
   маршруты PDF. Просмотр — без кнопок записи, без права — `homePath` или объяснение, PDF — 403.
   Тест — Task 15 (`qa:routes` и ручной проход под `inv-view@kepwise.local`), Task 12
   (resolver без права).

---

### Task 1: Миграция 223 — таблицы, стражи, RLS, файлы

**Files:**
- Create: `supabase/migrations/20261006100000_223_inventory.sql`
- Create: `src/lib/inventory/immutability.guard.test.ts`

**Interfaces:**
- Produces: таблицы `inventory_places`, `inventory_items`, `inventory_events`,
  `inventory_counts`, `inventory_count_lines`, `inventory_count_entries`,
  `inventory_count_signatures`, `inventory_count_report_hashes`; колонка
  `organizations.inventory_seq`; значение `'inventory'` в `responsibility_category`; функция
  `inventory_next_number(p_company uuid) returns text`.
  - Колонки и CHECK — ровно по разделу 5.1 спека.
  - В `inventory_items` есть: `number_source`, `legacy_label`, `unit_cost_net`,
    `label_applied_at`.
  - Списки значений `kind`, `category`, `unit`, `condition`, `status`, `disposal_reason`,
    `difference_reason`, `result`, `source`, `role`, статусов подписи — из спека.

- [ ] **Step 1: Написать сторож `immutability.guard.test.ts`** по образцу
  `src/lib/briefings/immutability.guard.test.ts`. Он читает текст миграций 223/224 и проверяет:
  - у всех восьми таблиц есть `zzz_org_change_guard` и RLS;
  - у `inventory_events`, `inventory_count_entries`, `inventory_count_lines`,
    `inventory_count_signatures`, `inventory_count_report_hashes`, `inventory_counts` нет grant
    `insert|update|delete` для `authenticated`, есть только `select`;
  - у `inventory_items` нет grant `delete`, а `update` выдан списком колонок, где нет
    `place_id|status|quantity|disposed_on|disposal_reason|kind|unit|organization_id|company_id|number_source`;
  - страж `inventory_counts` разрешает только переходы `counting↔review`, `review→closed`,
    `counting|review→annulled`;
  - каждая ссылка на `auth.users` в таблицах пересчёта — `on delete set null`, а у её стража
    есть ветка `pg_trigger_depth() > 1`.
- [ ] **Step 2: Запустить** — `npx vitest run src/lib/inventory/immutability.guard.test.ts`.
  Ожидается FAIL: файла миграции нет.
- [ ] **Step 3: Написать миграцию 223.**
  - Шапка: `alter type public.responsibility_category add value if not exists 'inventory';` до
    `begin;` (стиль 207).
  - `set local lock_timeout='5s'`.
  - Образцы: RLS и стражи — 217, страж закрытого — 153, хэши — 200:426-485, поштучные гранты
    UPDATE — как у `organizations` (128).
  - Триггеры `inventory_items`:
    - перед вставкой — `company_id`, `status='active'`, номер с `number_source`, место той же
      локации, у `piece` количество 1;
    - страж перед обновлением — вид и `company_id` неизменны, место той же локации, списанная
      заморожена без `kepwise.inventory_rpc='on'`;
    - журнал после вставки и обновления — `created`, а `edited` с `changes jsonb`.
  - Append-only стражи пропускают только:
    - `kepwise.org_delete='on'`;
    - каскад удалённого родителя;
    - замену `created_by`/`*_by` на null от каскада (`pg_trigger_depth() > 1`, остальное в строке
      неизменно — образец 200 §7);
    - смену `organization_id` из функции переноса (флаг `kepwise.inventory_rpc`).
  - Storage:
    - ограничительная политика INSERT для `documents/<org>/inventory/…` → `edit_org_ids('inventory')`;
    - в политику «org members read their files» (последняя версия — 209:835) папка `inventory`
      добавляется в исключения;
    - ограничительная INSERT для `signatures/<org>/inventur/<count>/…` → `edit_org_ids` и
      пересчёт в `counting|review`.
  - Индексы — по разделу 5.1 спека и архитектуре B.1.
- [ ] **Step 4: Применить локально** — `npm run db:reset && docker restart supabase_kong_kepwise && npm run seed`.
  Ожидается: без ошибок. Затем
  `PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -c "\d public.inventory_items"` —
  колонки как в спеке.
- [ ] **Step 5: Тесты** — `npx vitest run src/lib/inventory/immutability.guard.test.ts src/lib/qa/org-change-guard.test.ts src/lib/qa/updated-at-trigger.test.ts src/lib/qa/db-second-factor.test.ts`.
  Ожидается PASS.
- [ ] **Step 6: Commit** — `feat(inventory): миграция 223 — таблицы, стражи, RLS`.

### Task 2: Миграция 224 — функции базы и смоук

**Files:**
- Create: `supabase/migrations/20261006110000_224_inventory_functions.sql`
- Create: `scripts/inventory-smoke.sql` — `begin; … rollback;`, проверки через
  `do $$ … raise exception … $$`, в конце `select 'INVENTORY SMOKE OK';`
- Modify: `src/lib/inventory/immutability.guard.test.ts` — строки для функций

**Interfaces:**
- Consumes: таблицы Task 1.
- Produces (все `security definer`, параметры именно так):

**Вещи:**
- `inventory_move_item(p_item uuid, p_place uuid, p_place_detail text, p_note text, p_occurred_on date) returns void`
- `inventory_move_item_to_location(p_item uuid, p_target uuid, p_place uuid, p_note text) returns void`
- `inventory_book_quantity(p_item uuid, p_kind text, p_qty numeric, p_occurred_on date, p_note text) returns numeric`
  - `p_kind in ('in','out','correct')`; для `correct` `p_qty` = новый остаток, нужна причина в
    `p_note`;
  - возвращает остаток после.
- `inventory_set_missing(p_item uuid, p_missing boolean, p_note text, p_occurred_on date) returns void`
- `inventory_dispose_item(p_item uuid, p_reason text, p_on date, p_note text, p_proceeds numeric) returns void`
- `inventory_restore_item(p_item uuid, p_reason text, p_place uuid) returns void`
  - `p_place` обязателен, если старое место в архиве.
- `inventory_delete_item(p_item uuid) returns void`
- `inventory_resolve_item(p_item uuid) returns jsonb`
  - `{organization_id, location_label, can_open boolean}` или null;
  - для участника фирмы без права — `{"no_right":true}`, без данных вещи.

**Пересчёт:**
- `inventory_start_count(p_org uuid, p_title text, p_method text, p_reference_date date, p_place_ids uuid[], p_blind boolean, p_instruction text) returns uuid`
- `inventory_record_entry(p_count uuid, p_entry_id uuid, p_line uuid, p_qty numeric, p_found_place uuid, p_condition text, p_note text, p_is_recount boolean, p_device_at timestamptz) returns jsonb`
  - возвращает `{line_id, duplicate}`.
- `inventory_add_item_during_count(p_count uuid, p_item_id uuid, p_kind text, p_name text, p_number text, p_qty numeric, p_unit text, p_place uuid) returns jsonb`
  - возвращает `{item_id, line_id, duplicate}` или `{other_location: {item_id, location_label, can_move}}`.
- `inventory_withdraw_added_line(p_line uuid, p_reason text) returns void`
- `inventory_link_same_item(p_added_line uuid, p_snapshot_line uuid) returns void`
- `inventory_mark_rest_missing(p_count uuid, p_place uuid, p_reason text) returns integer`
- `inventory_set_count_status(p_count uuid, p_status text) returns void`
- `inventory_set_line_resolution(p_line uuid, p_reason text, p_note text, p_apply_move boolean) returns void`
- `inventory_add_signature(p_count uuid, p_role text, p_signer_user uuid, p_signer_name text, p_path text) returns uuid`
- `inventory_mark_signature_unable(p_count uuid, p_signer_user uuid, p_signer_name text, p_reason text) returns uuid`
- `inventory_void_signature(p_sig uuid, p_reason text) returns void`
- `inventory_close_count(p_count uuid) returns jsonb`
- `inventory_annul_count(p_count uuid, p_reason text) returns void`

**Коды отказа (точные строки):** `not_found`, `no_right`, `count_open`, `item_in_open_count`,
`snapshot_changed`, `lines_open`, `reason_missing`, `counter_signature_missing`,
`counter_signature_stale`, `leader_signature_missing`, `count_not_open`, `count_closed_final`,
`occurred_on_future`, `occurred_on_before_count`, `quantity_negative`, `piece_quantity`,
`number_taken_here`, `number_taken_other_location`, `place_other_location`, `place_archived`,
`item_has_history`, `item_disposed`, `support_session_forbidden`, `not_company_member`,
`target_other_company`, `dispose_before_count`.

- [ ] **Step 1: Написать `scripts/inventory-smoke.sql`.** Роль пользователя имитируется так же,
  как в RLS-проверках проекта: `set local role authenticated` + `request.jwt.claims` — сверить с
  `scripts/qa-rls.mjs`. Сценарии (каждый — `do`-блок, ожидаемая ошибка ловится по SQLERRM):
  1. Повторный `inventory_record_entry` с тем же `p_entry_id` → `duplicate=true`, отметка одна.
  2. Повторный `inventory_add_item_during_count` с тем же `p_item_id` → одна вещь.
  3. Номер другой локации при добавлении → `other_location` с `can_move`.
  4. При открытом пересчёте `inventory_dispose_item`, `inventory_set_missing`, `inventory_book_quantity`,
     `update inventory_items set unit=…` → `item_in_open_count`.
  5. Полный цикл закрытия:
     - старт → две отметки от двух пользователей → `review`;
     - закрытие без подписей → `counter_signature_missing`;
     - подписи → после новой отметки подпись устарела → `counter_signature_stale`;
     - пересчёт заново → закрыто;
     - итоги `ok`, `missing`, `recorded`, `moved`;
     - события в журнале с `occurred_on` = день снимка.
  6. Вещь со статусом `missing` в снимке не найдена снова → `still_missing`, причина не
     требуется.
  7. `inventory_withdraw_added_line` → вещь удалена. `inventory_link_same_item` → закрытие считает
     строку снимка найденной, дубль удалён.
  8. `update inventory_counts set title='x'` на закрытом → отказ. `delete from inventory_count_entries` → отказ.
  9. `delete from auth.users where id = <считающий>` (роль `postgres`) → проходит, а
     `counter_name` и `signer_name` на месте.
  10. `inventory_move_item_to_location` в Depot Süd → `organization_id` вещи и её событий
      сменился, событие `relocated` со снимком названий.
  11. `occurred_on` завтра → `occurred_on_future`. Списание датой раньше пересчёта, нашедшего
      вещь → `dispose_before_count`.
  12. Вызов из сеанса поддержки (`platform_support`, см. 197) → `support_session_forbidden` для
      отметок и подписей.
- [ ] **Step 2: Запустить смоук.**
  `PGPASSWORD=postgres psql -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 54322 -U postgres -f scripts/inventory-smoke.sql`.
  Ожидается FAIL: функций нет.
- [ ] **Step 3: Написать миграцию 224.** Правила функций — разделы 5.2, 6.2, 6.3 спека:
  - Inventursperre на все функции состояния;
  - `occurred_on`: не в будущем, не раньше последнего закрытого пересчёта вещи;
  - закрытие датирует события днём `started_at` снимка в поясе фирмы;
  - подписи и отметки — только действующий участник фирмы, не сеанс поддержки;
  - `inventory_mark_rest_missing` пишет отметки 0 от руководителя с общей причиной.
- [ ] **Step 4: Применить и прогнать смоук** —
  `npm run db:reset && docker restart supabase_kong_kepwise && npm run seed`, затем команду
  Step 2. Ожидается последняя строка `INVENTORY SMOKE OK`.
- [ ] **Step 5: Сторожа** — `npx vitest run src/lib/inventory src/lib/qa/db-second-factor.test.ts src/lib/qa/org-change-guard.test.ts`.
  Ожидается PASS.
- [ ] **Step 6: Commit** — `feat(inventory): миграция 224 — функции реестра и пересчёта`.

### Task 3: Право `inventory`, типы, термины

**Files:**
- Modify: `src/types/database.ts`:
  - `ModuleKey` (:274-299) + `MODULE_KEYS` (:345-371);
  - `ResponsibilityCategory` + `RESPONSIBILITY_CATEGORIES`.
- Create: `src/types/inventory.ts` — типы строк `InventoryItem`, `InventoryPlace`,
  `InventoryEvent`, `InventoryCount`, `InventoryCountLine`, `InventoryCountEntry`,
  `InventoryCountSignature`; объединения `ItemKind`, `ItemStatus`, `ItemCategory`, `ItemUnit`,
  `DisposalReason`, `DifferenceReason`, `LineResult`, `CountStatus`, `CountMethod`.
- Modify: `src/lib/team/module-access.ts` — `MODULES` (после `"maintenance"`), `MODULE_HELP.inventory`.
- Modify: `src/lib/auth/home.ts` — `["inventory","/inventory"]` в `HOMES`.
- Modify: `src/lib/activity/aggregate.ts` — `PATH_LABEL_KEYS["/inventory"]`.
- Modify: `src/lib/i18n/glossary.ts`, `docs/i18n-glossary.md` — термины раздела 3 спека.
- Modify: `src/lib/i18n/messages.ts` — через `i18n:add`; `toolsInventur`/`toolsInventurSub` —
  правкой текста во всех 6 локалях.

**Interfaces:**
- Produces:
  - `ModuleKey` содержит `"inventory"`;
  - i18n-ключи `inventory`, `helpInventoryOpens`, `helpInventoryRisk`;
  - DE `toolsInventur` = «Inventar», `toolsInventurSub` = «Gegenstände · Verbrauchsmaterial · Inventur»;
  - типы из `src/types/inventory.ts` (значения объединений = CHECK из миграции 223).

- [ ] **Step 1: Тест** `src/lib/team/module-access.test.ts` (дополнить или создать):
  `expect(MODULES).toContain("inventory")`, `expect(MODULE_HELP.inventory).toEqual({opens:"helpInventoryOpens", risk:"helpInventoryRisk"})`
  (форму объекта сверить с соседями). Плюс тест `homePath` для сессии только с
  `inventory: "view"` → `"/inventory"`.
- [ ] **Step 2: Запустить** — FAIL.
- [ ] **Step 3: Реализовать** изменения по списку Files. Термины глоссария — с объяснением
  «Ausmusterung, nicht Abschreibung».
- [ ] **Step 4: Тесты** — `npx vitest run src/lib/team src/lib/auth src/lib/i18n`. Ожидается PASS
  (паритет, `keys-exist`, глоссарий).
- [ ] **Step 5: Commit** — `feat(inventory): право inventory, типы, термины`.

### Task 4: Чистая логика реестра

**Files:**
- Create: `src/lib/inventory/logic.ts`, `src/lib/inventory/logic.test.ts`

**Interfaces:**
- Consumes: типы Task 3.
- Produces:
  - `validateItemInput(input: ItemInput): { ok: true; value: ItemInput } | { ok: false; code: string; field: string }`
    - `ItemInput` — описательные поля формы и импорта;
    - коды `name_required`, `number_too_long`, `piece_quantity`, `stock_serial`,
      `quantity_negative`, `stock_quantity_required`.
  - `normalizeNumber(raw: string): string` — обрезка пробелов, внутренние пробелы → один, регистр
    сохраняется.
  - `prefixNumber(prefix: string, number: string): string` — `("S-","17")` → `"S-17"`, повторно
    не добавляет.
  - `belowMinimum(item: Pick<InventoryItem,"kind"|"quantity"|"min_quantity"|"status">): boolean`
  - `valueClassHint(item: Pick<InventoryItem,"kind"|"unit_cost_net">): "le250"|"gwg"|"over800"|null`
    — `null` для `stock` и без цены.
  - `defaultOccurredOn(tz: string, now?: Date): string` — через `todayIn`.
  - `canDeleteItem(events: Pick<InventoryEvent,"kind">[], liveCountLines: number): boolean`
  - `UNITS`, `CATEGORIES`, `DISPOSAL_REASONS` — массивы значений в порядке показа.

- [ ] **Step 1: Тесты**:
  - `validateItemInput({kind:"piece", quantity:2, …})` → `piece_quantity`;
  - `{kind:"stock", serial_number:"X"}` → `stock_serial`;
  - `{kind:"stock", quantity:null}` → `stock_quantity_required`;
  - `valueClassHint({kind:"piece",unit_cost_net:800})` = `"gwg"`, `800.01` → `"over800"`,
    `250` → `"le250"`, `{kind:"stock",unit_cost_net:5}` → `null`;
  - `belowMinimum` у списанной → `false`;
  - `prefixNumber("S-","S-17")` = `"S-17"`;
  - `defaultOccurredOn("Europe/Berlin", new Date("2026-10-05T22:30:00Z"))` = `"2026-10-06"`;
  - `canDeleteItem([{kind:"created"},{kind:"edited"}],0)` = `true`, с `moved` → `false`, с
    `liveCountLines=1` → `false`.
- [ ] **Step 2: FAIL. Step 3: реализовать. Step 4: PASS** —
  `npx vitest run src/lib/inventory/logic.test.ts`.
- [ ] **Step 5: Commit** — `feat(inventory): логика реестра`.

### Task 5: Действия и чтения реестра, файлы

**Files:**
- Create: `src/lib/actions/inventory.ts`
- Create: `src/lib/inventory/query.ts`
- Create: `src/lib/inventory/files-server.ts` — по образцу `src/lib/personnel/sick-notes-server.ts`
- Create: `src/lib/inventory/paths.ts`, `src/lib/inventory/paths.test.ts`
- Modify: `src/lib/actions/uploads.ts` — `DirectUploadTarget` `inventory_file` + `TARGETS`:
  - `canEdit`: `hasModuleEditRight(s,"inventory")`;
  - владелец `inventory_items`, папка `${org}/inventory/${id}/`;
  - ссылки `photo_path`, `receipt_path`.
- Modify: `src/lib/reports/audit-server.ts:17` — `entityType` += `"inventory_count" | "inventory_register" | "inventory_labels"`

**Interfaces:**
- Consumes: функции 224, логика Task 4.
- Produces — действия (`"use server"`), все через
  `requireInventoryEdit(): Promise<OrgSessionContext>`:
  - `createItem(input: ItemInput & { place_id: string }): Promise<{ id: string; inventory_number: string }>`
  - `updateItem(id: string, input: Partial<ItemInput>): Promise<void>`
  - `moveItem(id, placeId, placeDetail, note, occurredOn)`
  - `moveItemToLocation(id, targetOrgId, placeId, note)`
  - `bookQuantity(id, kind: "in"|"out"|"correct", qty: number, occurredOn: string, note: string): Promise<number>`
  - `setMissing(id, missing: boolean, note, occurredOn)`
  - `disposeItem(id, reason, on, note, proceeds)`
  - `restoreItem(id, reason, placeId)`
  - `deleteItem(id)` — после функции удаляет файлы сервисным ключом.
  - `createPlace(name): Promise<{id:string}>`, `renamePlace(id,name)`, `archivePlace(id)`
  - `markLabelsApplied(ids: string[], applied: boolean)`
- Produces — чтения (`query.ts`, RLS-клиент, `readAll`, `cache()`):
  - `loadRegister(session, filter: RegisterFilter): Promise<RegisterView>` — места, вещи и флаги
    «в открытом пересчёте».
    - При слепом открытом пересчёте `quantity` вещей по количеству из его снимка заменяется на
      `null`, а `quantityHidden: true` (спек 6.3, п. 2).
  - `loadItem(session, id): Promise<ItemView | null>` — вещь, журнал, флаг Sperre с
    названием пересчёта.
  - `loadPlaces(session)`.
- Produces — файлы (`files-server.ts`):
  - `signedItemFileUrl(session, itemId, path): Promise<string | null>` — проверка права и пути
    `isCompanyInventoryPath` из `paths.ts`.

- [ ] **Step 1: Тест `paths.test.ts`**: `isCompanyInventoryPath(["org1","org2"],"org2/inventory/item9/a.jpg","item9")` = `true`;
  чужая организация, `..`, вложенная папка, другой item → `false`.
- [ ] **Step 2: FAIL → реализовать → PASS.**
- [ ] **Step 3: Реализовать действия и чтения.**
  - Коды функций базы переводятся в `ActionError` через `explainDbError`; добавить туда коды
    Task 2, иначе человек увидит «Ошибка».
  - После записи — `revalidatePath("/inventory","layout")`.
- [ ] **Step 4: Сторожа** — `npx vitest run src/lib/qa src/lib/inventory`. Ожидается PASS:
  `action-error`, `use-server-first`, `unbounded-select`, `delete-result`, `utc-dates`.
- [ ] **Step 5: Commit** — `feat(inventory): действия и чтения реестра`.

### Task 6: Экраны реестра и вход из «Инструментов»

**Files:**
- Create:
  - `src/app/(app)/inventory/page.tsx` (реестр);
  - `src/app/(app)/inventory/new/page.tsx`;
  - `src/app/(app)/inventory/[id]/page.tsx`;
  - `src/app/(app)/inventory/[id]/edit/page.tsx`;
  - `src/app/(app)/inventory/places/page.tsx`.
- Create: `src/components/inventory/`:
  - `item-form.tsx`, `register-list.tsx`, `item-actions.tsx`;
  - диалоги: `move-dialog.tsx`, `relocate-dialog.tsx`, `book-dialog.tsx`, `dispose-dialog.tsx`;
  - `place-picker.tsx` — выбор места с «+ новое место» прямо в списке;
  - `item-journal.tsx`.
- Modify: `src/app/(app)/tools/page.tsx:47-52` — `ComingSoonItem` → `{canInventory && <HubLink href="/inventory" icon="list" title={t(locale,"toolsInventur")} desc={t(locale,"toolsInventurSub")} />}`,
  где `canInventory = admin || hasModuleAccess(session, "inventory")`.

**Interfaces:**
- Consumes: Task 5.

- [ ] **Step 1: Реализовать страницы** по разделу 8 спека и макетам колоды (слайды 8–9).
  - Пустая фирма (нет вещей) — призыв с тремя способами: «Добавить вещь», «Загрузить из Excel»
    (`/import`), «Начать первый обход» (`/inventory/counts/new`).
  - Чипы: вид, категория, место, «мало», «пропала», «без наклейки», «списанные».
  - Поиск по названию, номеру, серийному номеру и `legacy_label`.
  - Карточка:
    - кнопки состояния выключены с текстом «Идёт пересчёт «<название>»», если вещь в его
      снимке;
    - «Удалить» видна только при `canDeleteItem`, иначе «Списать»;
    - у `stock` при `quantityHidden` вместо числа «скрыто на время пересчёта».
  - Без права записи — без кнопок записи. Без права чтения — `redirect(homePath(session))`.
  - Подсказка GWG только у штучных.
- [ ] **Step 2: Проверка вживую** — прод-сборка по скиллу `local-stack`
  (`npm run build`, `PORT=3100 npm run start`).
  - Под `inv-office@kepwise.local` (создаёт Task 14; до него — admin): вещь добавляется со своим
    номером и без номера (получает `INV-…`), перемещается, списывается, восстанавливается.
  - Скриншоты телефона (headless Playwright, iPhone 13) — реестр, карточка, пустое состояние.
    Скриншоты потом удалить.
- [ ] **Step 3: Сторожа** — `npx vitest run src/lib/qa src/lib/i18n && npm run lint`.
- [ ] **Step 4: Commit** — `feat(inventory): реестр, карточка, места`.

### Task 7: Чистая логика пересчёта

**Files:**
- Create: `src/lib/inventory/count-logic.ts`, `src/lib/inventory/count-logic.test.ts`

**Interfaces:**
- Produces:
  - `effectiveEntry(entries: EntryLite[]): EntryLite | null` — последняя по `created_at`, затем по
    `id`.
  - `lineResult(line: LineLite, entries: EntryLite[]): LineState`, где
    `LineState = "open"|"ok"|"missing"|"still_missing"|"surplus"|"moved"|"found"|"recorded"|"conflict"|"withdrawn"`.
    - `conflict` — у двух разных `counted_by` последние отметки расходятся.
  - `placeProgress(lines, entriesByLine): { placeId: string|null; counted: number; total: number; differences: number; conflicts: number }[]`
  - `counterSignaturesFresh(entries, signatures): { userId: string; state: "signed"|"stale"|"missing"|"unable" }[]`
  - `canClose(input): { ok: true } | { ok: false; code: "lines_open"|"reason_missing"|"counter_signature_missing"|"counter_signature_stale"|"leader_signature_missing" }`
    — те же коды и тот же порядок проверок, что в `inventory_close_count`.

- [ ] **Step 1: Тесты:**
  - две отметки одного человека → действует поздняя;
  - разные люди 16 и 14 → `conflict`;
  - `added` без отметок → `recorded`;
  - снимок `expected_status:"missing"` + отметка 0 → `still_missing`, причина не нужна;
  - штучная отметка 0 без причины → `canClose` = `reason_missing`;
  - подпись раньше последней отметки того же человека → `stale`;
  - `unable` закрывает требование подписи;
  - руководитель — единственный считающий: одной подписи `leader` достаточно.
- [ ] **Step 2: FAIL → реализовать → PASS** — `npx vitest run src/lib/inventory/count-logic.test.ts`.
- [ ] **Step 3: Commit** — `feat(inventory): логика пересчёта`.

### Task 8: Действия пересчёта, подписи, печать

**Files:**
- Create: `src/lib/actions/inventory-counts.ts`, `src/lib/inventory/count-query.ts`
- Create: `src/lib/inventory/seal.ts`, `src/lib/inventory/seal.test.ts`,
  `src/lib/inventory/seal-server.ts` — по образцу `src/lib/briefings/seal*.ts`
- Create: `src/lib/signatures/upload-server.ts` — общая загрузка подписи, вынесена из
  `src/lib/actions/cards.ts:432-450`
- Modify: `src/lib/actions/cards.ts` — использует `upload-server.ts`, поведение то же

**Interfaces:**
- Produces — действия:
  - `startCount(input: { title; method; referenceDate: string|null; placeIds: string[]|null; blind: boolean; instruction: string }): Promise<{ id: string }>`
  - `recordEntry(input: { countId; entryId; lineId; qty; foundPlaceId: string|null; condition: string|null; note: string; isRecount: boolean; deviceAt: string }): Promise<{ lineId: string; duplicate: boolean }>`
  - `addItemDuringCount(input: { countId; itemId; kind; name; number: string; qty; unit; placeId }): Promise<{ itemId; lineId; duplicate } | { otherLocation: { itemId; locationLabel; canMove: boolean } }>`
  - `withdrawAddedLine(lineId, reason)`, `linkSameItem(addedLineId, snapshotLineId)`
  - `markRestMissing(countId, placeId: string|null, reason): Promise<number>`
  - `setCountStatus(countId, status: "counting"|"review")`
  - `setLineResolution(lineId, reason, note, applyMove)`
  - `signCount(countId, role: "counter"|"leader", signerUserId: string, signerName: string, dataUrl: string)`
  - `markSignatureUnable(countId, signerUserId, signerName, reason)`, `voidSignature(sigId, reason)`
  - `closeCount(countId): Promise<{ sealed: boolean }>` — функция, затем `recordInventorySeal`.
  - `sealCountAgain(countId)` — только если печати нет.
  - `annulCount(countId, reason)`
- Produces — чтения:
  - `loadCount(session, id, opts: { forCounter: boolean })`. При `forCounter && blind` в строках
    вещей по количеству нет `expected_qty`: поле не выбирается вовсе.
  - `loadCounts(session)`.
- Produces — печать:
  - `sealPayload(count, lines, entries, signatures): string` — каноническая строка без uuid
    пользователей и без полей статуса и аннулирования. Хэши картинок подписей — через
    `sealFilePaths`.

- [ ] **Step 1: Тест `seal.test.ts`.** Одинаковые данные с разными `counted_by`/`signer_user_id`
  дают один хэш. Изменённая отметка, имя или количество — другой хэш. Порядок строк на входе не
  влияет.
- [ ] **Step 2: FAIL → реализовать `seal.ts` → PASS.**
- [ ] **Step 3: Реализовать действия и `seal-server.ts`** — `recordInventorySeal`,
  `sealedInventoryHash`, `recordInventoryExportHash`. Запись хэшей — сервисным ключом после
  проверки права (образец `recordSeal`).
- [ ] **Step 4: Проверка** — `npx vitest run src/lib/inventory src/lib/qa src/lib/actions` плюс
  существующие тесты карт (`npx vitest run src/lib/cards src/lib/actions`). Ожидается PASS.
- [ ] **Step 5: Commit** — `feat(inventory): действия пересчёта, подписи, печать`.

### Task 9: Экраны пересчёта

**Files:**
- Create:
  - `src/app/(app)/inventory/counts/page.tsx`;
  - `src/app/(app)/inventory/counts/new/page.tsx`;
  - `src/app/(app)/inventory/counts/[id]/page.tsx`;
  - `src/app/(app)/inventory/counts/[id]/count/page.tsx`;
  - `src/app/(app)/inventory/counts/[id]/close/page.tsx`.
- Create: `src/components/inventory/`:
  - `count-screen.tsx` (client);
  - `send-queue.ts` (client) + `send-queue.test.ts`;
  - `count-review.tsx`, `count-signatures.tsx`, `count-progress.tsx`.

**Interfaces:**
- Consumes: Task 7, Task 8.
- Produces: `createSendQueue(send: (e: PendingEntry) => Promise<void>, storage?: Storage)` →
  `{ enqueue(e): void; pending(): PendingEntry[]; flush(): Promise<void> }`.
  - Неотправленное хранится в `sessionStorage` под ключом `inv-queue:<countId>` (в try/catch).
  - Повтор с тем же `entryId`.

- [ ] **Step 1: Тест `send-queue.test.ts`.**
  - Падающая отправка оставляет запись в `pending()`.
  - `flush` после восстановления отправляет ровно один раз.
  - Два `enqueue` одного `entryId` → одна запись.
- [ ] **Step 2: FAIL → реализовать → PASS.**
- [ ] **Step 3: Экраны** по разделу 6.3 спека и слайдам 10–11.
  - Экран счёта:
    - места вкладками;
    - **поиск по всему пересчёту**;
    - штучная: «На месте» / «Нет» / «В другом месте»;
    - по количеству — степпер и **кнопка «Записать»**;
    - плашка «N не отправлено» и `beforeunload`, пока очередь не пуста;
    - «Нет в списке — добавить» с созданием места на ходу. Ответ `otherLocation` показывает
      «Перенести сюда» при `canMove` или пометку «числится в локации X».
  - Прогресс — `router.refresh()` раз в 15 с.
  - Закрытие:
    - причины по строкам;
    - «Отметить остальное как не найденное» с одной причиной;
    - «Добавлено по ошибке» и «Это та же вещь» у строк `added`;
    - подписи через `SignaturePad` (`src/components/fleet/signature-pad.tsx`), можно на телефоне
      руководителя (выбор, за кого подпись);
    - «Unterschrift nicht möglich»;
    - кнопка закрытия показывает код `canClose`;
    - «Поставить печать», если `sealed:false`;
    - аннулирование с причиной.
  - Подписка только для чтения — плашка, без кнопок записи.
  - Старт пересчёта по умолчанию предлагает одно место и показывает подсказку «короткий
    пересчёт по месту блокирует меньше» (решение 13).
- [ ] **Step 4: Проверка вживую** (прод-сборка, телефон headless). Двое пользователей в двух
  контекстах браузера считают одно место. Офлайн (`context.setOffline(true)`) → отметка в очереди
  → онлайн → одна отметка в базе. Закрытие с подписями, затем вещь «Пропала» видна в реестре.
- [ ] **Step 5: Commit** — `feat(inventory): экраны пересчёта`.

### Task 10: Протокол пересчёта PDF

**Files:**
- Create: `src/app/api/inventory/counts/[id]/protocol/route.ts`
- Create: `src/lib/inventory/protocol-doc.ts` + `protocol-doc.test.ts` — сборка модели
  `src/lib/reports/document.ts` из данных пересчёта, без ввода-вывода.

**Interfaces:**
- Produces: `protocolDocument(data: ProtocolData, locale: Locale, seal: { stored: string|null; actual: string|null }): ReportDocument`
  — тип документа сверить с `document.ts`.

- [ ] **Step 1: Тест `protocol-doc.test.ts`.**
  - Блоки: шапка (локация, номер, вид, дата отчёта, руководитель, считающие, указание); строки
    по местам.
  - Зачёркнутые заменённые отметки с автором и причиной.
  - Блоки «Fehlbestand», «Weiterhin vermisst», «Bei Erstaufnahme erfasst».
  - Подписи, включая «Unterschrift nicht möglich: <причина>».
  - Строка печати; при `stored !== actual` — «verändert».
  - Открытый пересчёт — заголовок «Vorläufig» без печати; аннулированный — плашка с причиной.
- [ ] **Step 2: FAIL → реализовать → PASS.**
- [ ] **Step 3: Маршрут** — порядок как в `src/app/api/reports/briefing/route.ts`: сессия →
  `hasModuleAccess(session,"inventory")` → запись → `recordReportExport` → картинки подписей
  админ-клиентом → `renderPdf` → `report-exports` → подписанная ссылка →
  `recordInventoryExportHash`.
- [ ] **Step 4: Проверка** — PDF закрытого пересчёта из сида открывается, «Seite x/y», подписи
  видны. Без права — 403.
- [ ] **Step 5: Commit** — `feat(inventory): протокол пересчёта PDF`.

### Task 11: Выгрузка для Steuerberater и лист наклеек

**Files:**
- Create: `src/lib/inventory/export-rows.ts` + test, `src/lib/inventory/qr.ts` + test,
  `src/lib/inventory/labels.ts` + test
- Create: `src/app/api/inventory/export/route.ts` (`?format=xlsx|pdf&fy=2026`),
  `src/app/api/inventory/labels/route.ts`
- Create: `src/app/(app)/inventory/labels/page.tsx`
- Modify: `package.json` — `uqr`

**Interfaces:**
- Produces:
  - `exportSections(items, disposals, fiscalYear, locations: { id; label; included: boolean; countStatus: string|null }[]): ExportSections`
    — `{ header, active[], missing[], disposed[], totals }`. Вещь в одном разделе ровно один раз.
  - `defaultFiscalYear(today: string): number` — до 31.03 включительно прошлый год, потом текущий.
  - `qrPath(text: string): { size: number; d: string }` — матрица `uqr` в один SVG-путь.
  - `itemUrl(id: string): string` — через `src/lib/site.ts`.
  - `labelLayout(format: "70x37"|"48x25", count: number, start: number): { page: number; x: number; y: number }[]`
    — в pt.
    - 70×37: 3×8 на A4.
    - 48,5×25,4: 4×11.
    - Поля посчитать из A4 (210×297 мм), центрировать сетку. В подписи страницы — пометка
      «сверить на живом листе».

- [ ] **Step 1: Тесты.**
  - `defaultFiscalYear("2027-03-31")` = 2026, `("2027-04-01")` = 2027.
  - Списанная в FY попадает только в `disposed`, пропавшая — только в `missing`.
  - Шапка перечисляет исключённые локации.
  - `labelLayout("70x37",30,22)` → первая позиция `page 0` номер 22, переход на `page 1` после
    24-й.
  - `qrPath("https://kepwise.de/i/x").size` ≥ 21.
- [ ] **Step 2: FAIL → реализовать → PASS.**
- [ ] **Step 3: Маршруты и страница наклеек.**
  - По умолчанию выбраны `number_source='generated'` и `label_applied_at is null`.
  - Выбор формата и стартовой позиции, подпись «Drucken in 100 %».
  - После печати — кнопка «Наклейки наклеены» (`markLabelsApplied`).
  - Выгрузка XLSX — через `src/lib/reports/render/xlsx.ts`; PDF — `renderPdf`. Обе пишут
    `recordReportExport`.
- [ ] **Step 4: Проверка** — XLSX открывается, разделы на месте. PDF наклеек распечатан в
  файл, QR читается камерой телефона (сканом экрана) и открывает `/i/<id>`.
- [ ] **Step 5: Commit** — `feat(inventory): выгрузка для Steuerberater и наклейки`.

### Task 12: Страница QR `/i/[id]`

**Files:**
- Create: `src/app/(app)/i/[id]/page.tsx`. Если группа `(app)` требует вход раньше страницы,
  страница вне неё со своей проверкой сессии — проверить по `src/app/(app)/layout.tsx`.
- Create: `src/lib/inventory/resolve.ts` + test — чистое решение по ответу `inventory_resolve_item`.

**Interfaces:**
- Produces: `resolveDecision(r: ResolveResult | null, activeOrgId: string): { kind: "open"; href } | { kind: "switch"; orgId; label } | { kind: "no_right" } | { kind: "not_found" }`

- [ ] **Step 1: Тест:**
  - `null` → `not_found`;
  - `{no_right:true}` → `no_right`;
  - та же организация → `open` с `/inventory/<id>`;
  - другая локация с `can_open` → `switch`.
- [ ] **Step 2: FAIL → реализовать → PASS.**
- [ ] **Step 3: Страница.**
  - Без сессии → `/login?next=` через `safeNextPath`.
  - `switch` — кнопка через `switchDepot`.
  - `no_right` — текст «Это вещь из «Инвентаря», у тебя нет права» без данных вещи.
- [ ] **Step 4: Commit** — `feat(inventory): страница QR-наклейки`.

### Task 13: Импорт листа «Inventar»

**Files:**
- Create: `supabase/migrations/20261006120000_225_inventory_import.sql`:
  - `import_runs.sheet` CHECK += `'inventory'`;
  - `can_use_import_sheet`: `'inventory'` → `edit_org_ids('inventory')`; `'mixed'` разрешён,
    если есть права на все листы файла. Подход — сверить с реализацией 106 и записать в шапке
    миграции.
- Modify:
  - `src/lib/import/template-schema.ts` (`TEMPLATE_SHEETS` += `inventory`, колонки — спек 6.1,
    п. 2);
  - `src/lib/import/template-access.ts` (`allowedImportSections`, `templateSheetsFor`);
  - `src/app/api/import/analyze/route.ts` (пускать `inventory: edit`);
  - `src/lib/actions/import.ts` (ветка вставки и обновления);
  - `src/lib/actions/import-archive.ts`, `src/lib/import/rollback.ts`;
  - `src/lib/import/export-rows.ts`.
- Create: `src/lib/import/inventory-rows.ts` + test — разбор строки, предпросмотр, префикс.

**Interfaces:**
- Produces: `parseInventoryRow(raw, ctx: { existingHere: Map<string,string>; existingElsewhere: Map<string,string>; places: Map<string,string>; prefix: string|null }): InventoryRowResult`
  - `{ action: "create"|"update"|"error"; code?; warnings: string[]; values }`.

- [ ] **Step 1: Тесты `inventory-rows.test.ts`:**
  - номер из этой локации → `update`, место и количество в файле → предупреждения
    `place_ignored`/`quantity_ignored`;
  - номер другой локации → `error` `number_taken_other_location`, с префиксом `"S-"` → `create`
    с `S-17` и `legacy_label="17"`;
  - повтор номера в файле → `error` у второй строки;
  - `stock` без количества → `error` `stock_quantity_required`;
  - пустая ячейка у `update` не попадает в `values`.
- [ ] **Step 2: FAIL → реализовать → PASS.**
- [ ] **Step 3: Подключить к импорту.**
  - Вставка однородными пачками.
  - Архив запуска обязателен: не создался → импорт останавливается с `import_archive_failed`.
  - Откат:
    - вещи удаляются через `inventory_delete_item`;
    - обновлённые возвращаются по снимку;
    - пустые места, созданные импортом, удаляются;
    - итог «N не удалено — у них есть история».
  - Выгрузка шаблона с данными фирмы содержит лист «Inventar».
- [ ] **Step 4: Проверка.** Один и тот же файл загружается дважды: первый раз — создание,
  второй — обновление без ошибок. Откат возвращает исходное. Пользователь только с
  `inventory: edit` видит лист и загружает файл.
  `npx vitest run src/lib/import src/lib/inventory`.
- [ ] **Step 5: Commit** — `feat(inventory): импорт листа Inventar`.

### Task 14: Напоминания, сиды, справочник ассистента

**Files:**
- Create: `src/lib/reminders/inventory-block.ts` + `inventory-block.test.ts`
- Modify:
  - `src/lib/reminders/query.ts` — `ReminderCategory`, `REMINDER_RESPONSIBILITY`,
    `EDIT_GATED_REMINDERS`, блок в волнах `getReminders`;
  - `src/app/(app)/reminders/page.tsx`, `src/lib/reminders/detail.ts`.
- Modify: `scripts/seed-pilot.ts`:
  - пользователи `inv-office@kepwise.local` (`inventory: edit`) и `inv-view@kepwise.local`
    (`inventory: view`), пароль как у остальных пилотных;
  - места и вещи обоих видов в головной локации и в Depot Süd, одна вещь со своим номером;
  - один закрытый пересчёт с подписями и печатью, один открытый;
  - `IMP01` не трогать.
- Modify: `src/lib/demo/seed.ts` — 8–10 вещей, ничего красного.
- Modify: `src/lib/assistant/app-guide.ts` — все новые маршруты и правила: номер,
  Inventursperre, «закрытый окончателен», удаление и списание, перенос, три способа заполнения,
  слепой счёт.

**Interfaces:**
- Produces: `inventoryReminders(input: { openCounts: {id;title;started_at}[]; belowMin: {locationLabel; items: string[]; locked: boolean}[]; today: string; canWrite: boolean }): Reminder[]`

- [ ] **Step 1: Тест блока:**
  - пересчёт, открытый 8 дней назад → жёлтое с ключом `inventory-open-<id>`, 7 дней → нет;
  - «меньше минимума» — одна строка на локацию; при `locked` текст про блокировку;
  - `canWrite=false` → текст «после оплаты» без действия.
- [ ] **Step 2: FAIL → реализовать → PASS.**
- [ ] **Step 3: Сиды и справочник.** `npm run db:reset && docker restart supabase_kong_kepwise && npm run seed`,
  затем `npm run qa:map`. `npx vitest run src/lib/assistant src/lib/reminders src/lib/demo`.
  Ожидается PASS: `app-guide.test.ts` видит маршруты из `qa/map.json`.
- [ ] **Step 4: Commit** — `feat(inventory): напоминания, сиды, справочник ассистента`.

### Task 15: Три момента под разными правами и сторожа

**Files:** правки по находкам; новых файлов не планируется.

- [ ] **Step 1: Сторожа на прод-сборке** — `npm run build`, сервер на :3100, затем
  `npm run qa:map && npm run qa:rls && npm run qa:grants && npm run qa:routes`. Ожидается 0
  проблем по маршрутам и таблицам `inventory_*`.
- [ ] **Step 2: Ручной проход по разделу 12 спека** (headless, телефон и ПК):
  - под `inv-office` — пусто → три способа, ошибся → удаление, аннулирование, восстановление;
  - под `inv-view` — без кнопок записи, PDF открывается;
  - под пользователем без права — нет входа в «Инструментах», `/inventory` →
    `homePath`, `/i/<id>` → объяснение;
  - под голой фирмой — пустые состояния.
  Находки чинить в этой же задаче.
- [ ] **Step 3: Полный прогон** — `npm run lint && npm run test:run`. Ожидается PASS.
- [ ] **Step 4: Commit** — `fix(inventory): находки прохода по правам`.

### Task 16: Проверка стыков

- [ ] **Step 1:** агент `integration-seams` по ветке `feat/inventory`, затем `slice-check`.
- [ ] **Step 2:** находки чинить, повторить `npm run test:run && npm run build`.
- [ ] **Step 3:** Commit — `fix(inventory): стыки`. Ветку не пушить. «Что нового» и CHANGELOG не
  писать: это делается при выпуске по команде владельца.
