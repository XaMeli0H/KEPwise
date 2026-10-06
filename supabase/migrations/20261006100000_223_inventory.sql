-- 223. «Инвентарь» (Inventar) и пересчёт (Inventur): таблицы, стражи, RLS, файлы.
--
-- Зачем: фирма должна знать, что у неё есть и где оно стоит (мониторы, мебель,
-- бумага, рабочая одежда), и раз в год пересчитывать это с протоколом для
-- Steuerberater (§ 240, 257 HGB; R 5.4 EStR). Спек:
-- docs/superpowers/specs/2026-10-06-inventory-design.md, разделы 2, 5, 6.
--
-- Решения (владелец 06.10, вариант A спека):
--   • одна таблица вещей `inventory_items` с видом piece|stock; место — строка
--     `inventory_places` той же локации; машина местом не бывает;
--   • номер уникален на ФИРМУ (company_id = головная) вместе со списанными и не
--     выдаётся повторно; пустой номер → `INV-00001…` из счётчика
--     `organizations.inventory_seq` (строка головной), `number_source` ставит
--     триггер при вставке и больше не меняет;
--   • место, статус, количество и списание клиент не правит: UPDATE выдан списком
--     описательных колонок, остальное меняют только функции базы (224) под
--     флагом транзакции `kepwise.inventory_rpc = 'on'` — страж правки без флага
--     отказывает. Права DELETE на вещь нет (удаление добавленной по ошибке — 224);
--   • журнал вещи `inventory_events` только дописывается; правку описания пишет
--     триггер (`created`, `edited` с `changes`), остальное — функции 224.
--     `occurred_on` — деловая дата; триггер ставит «сегодня в поясе фирмы»;
--   • пересчёт = заголовок + снимок строк + отметки, которые только дописываются,
--     + подписи + хэш-журнал печатей. Всё пишут функции 224, у клиента SELECT;
--     закрытый и аннулированный заморожены (страж как 153), удалять нельзя;
--   • ссылки на пользователей в таблицах пересчёта — `on delete set null`, и
--     стражи пропускают от каскада (pg_trigger_depth() > 1) только замену uuid
--     на null при неизменной остальной строке (образец 200 § 7): удаление
--     аккаунта уволенного считающего не падает на замороженной строке;
--   • строка снимка ссылается на вещь `on delete set null`: вещь, добавленную
--     при обходе по ошибке («добавлено по ошибке», «та же вещь»), функция 224
--     удаляет, а строка протокола остаётся со снимком номера и названия;
--   • Inventursperre в этой миграции — только единица вещи (страж правки:
--     `item_in_open_count`); вид неизменен всегда. Остальное держат функции 224;
--   • файлы: фото и чек — documents/<org>/inventory/<item>/ (общее чтение папку
--     исключает, отдаём временной ссылкой после гарда; запись — правка
--     «Инвентаря»), подписи — signatures/<org>/inventur/<count>/ только пока
--     пересчёт открыт.
--
-- Для 224: функция, создающая вещь из пересчёта, ставит
-- `kepwise.inventory_count_id` — триггер журнала подставит его в событие
-- `created`. Под флагом `kepwise.inventory_rpc` триггер не пишет `edited`:
-- функции журналируют свои изменения сами.
--
-- Модуль доступа: 'inventory'. RLS как 217: member_org_ids() ∩
-- module_org_ids('inventory') / edit_org_ids('inventory').
--
-- Проверка после применения (облако):
--   select
--    (select count(*) from pg_class where relname in ('inventory_places','inventory_items',
--       'inventory_events','inventory_counts','inventory_count_lines','inventory_count_entries',
--       'inventory_count_signatures','inventory_count_report_hashes') and relkind = 'r') as tables,   -- 8
--    (select count(*) from pg_trigger where tgname = 'zzz_org_change_guard'
--       and tgrelid::regclass::text like 'inventory_%') as org_guards,                            -- 8
--    exists (select 1 from information_schema.columns where table_name = 'organizations'
--       and column_name = 'inventory_seq') as seq_col,                                            -- true
--    'inventory' = any (enum_range(null::public.responsibility_category)::text[]) as resp,        -- true
--    has_table_privilege('authenticated', 'public.inventory_items', 'DELETE') as item_del,        -- false
--    has_column_privilege('authenticated', 'public.inventory_items', 'status', 'UPDATE') as st_upd, -- false
--    has_table_privilege('authenticated', 'public.inventory_events', 'INSERT') as ev_ins,         -- false
--    has_table_privilege('authenticated', 'public.inventory_counts', 'UPDATE') as cnt_upd,        -- false
--    has_function_privilege('authenticated', 'public.inventory_next_number(uuid)', 'EXECUTE') as nn, -- false
--    (select count(*) from pg_policies where schemaname = 'storage'
--       and policyname in ('documents inventory uploads need inventory edit',
--                          'signatures inventur uploads need open count')) as storage_pol;       -- 2

alter type public.responsibility_category add value if not exists 'inventory';

begin;
set local lock_timeout = '5s';

-- ═══ 0. Счётчик номеров на строке головной организации ══════════════════════
-- Клиенту не доступен: UPDATE колонок organizations выдан поштучно (128 и
-- далее), этой колонки в списке нет.
alter table public.organizations
  add column if not exists inventory_seq integer not null default 0;

comment on column public.organizations.inventory_seq is
  '223: счётчик номеров INV-… «Инвентаря» (ведётся на строке головной организации). Пишет только inventory_next_number.';

-- ═══ 1. Места ════════════════════════════════════════════════════════════════
create table if not exists public.inventory_places (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  note text check (note is null or char_length(note) <= 500),
  archived_at timestamptz,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.inventory_places is
  '223: места внутри локации (комната, зона) для «Инвентаря». В архив — только пустое; удаление — пока никто не ссылается (FK).';

create unique index if not exists inventory_places_name_key
  on public.inventory_places (organization_id, lower(btrim(name)))
  where archived_at is null;
create index if not exists inventory_places_org_idx
  on public.inventory_places (organization_id, archived_at);

-- ═══ 2. Пересчёт (заголовок) — раньше вещей: на него ссылается last_count_id ═
create table if not exists public.inventory_counts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  count_no integer not null check (count_no > 0),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  method text not null check (method in ('stichtag', 'verlegt', 'permanent')),
  reference_date date not null,
  -- null — вся локация.
  place_ids uuid[],
  blind_stock boolean not null default true,
  -- Указание считающим (Zähleranweisung) — снимок текста на старте.
  instruction text not null default '' check (char_length(instruction) <= 4000),
  status text not null default 'counting'
    check (status in ('counting', 'review', 'closed', 'annulled')),
  -- День снимка в поясе фирмы: им датируются события закрытия.
  snapshot_on date not null,
  started_at timestamptz not null default now(),
  started_by uuid references auth.users (id) on delete set null,
  started_by_name text not null default '',
  review_started_at timestamptz,
  leader_name text check (leader_name is null or char_length(leader_name) <= 120),
  closed_at timestamptz,
  closed_by uuid references auth.users (id) on delete set null,
  annulled_at timestamptz,
  annulled_by uuid references auth.users (id) on delete set null,
  annul_reason text check (annul_reason is null or char_length(annul_reason) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint inventory_counts_closed_shape check (status <> 'closed' or closed_at is not null),
  constraint inventory_counts_annulled_shape check (
    status <> 'annulled' or (annulled_at is not null and char_length(btrim(coalesce(annul_reason, ''))) > 0))
);

comment on table public.inventory_counts is
  '223: пересчёт (Inventur) локации. Пишут только функции 224; переходы counting↔review, review→closed, открытый→annulled; закрытый и аннулированный заморожены, удалять нельзя.';

create unique index if not exists inventory_counts_no_key
  on public.inventory_counts (organization_id, count_no);
-- Открытый пересчёт в локации один.
create unique index if not exists inventory_counts_one_open_key
  on public.inventory_counts (organization_id)
  where status in ('counting', 'review');
create index if not exists inventory_counts_org_idx
  on public.inventory_counts (organization_id, started_at desc);

-- ═══ 3. Вещи ═════════════════════════════════════════════════════════════════
create table if not exists public.inventory_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Головная организация; ставит триггер при вставке и больше не меняет.
  company_id uuid not null references public.organizations (id) on delete cascade,
  kind text not null check (kind in ('piece', 'stock')),
  inventory_number text not null check (char_length(btrim(inventory_number)) between 1 and 40),
  number_source text not null check (number_source in ('own', 'generated')),
  legacy_label text check (legacy_label is null or char_length(legacy_label) <= 80),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  category text not null default 'other'
    check (category in ('it', 'office', 'furniture', 'kitchen', 'tools', 'safety', 'workwear', 'consumables', 'other')),
  manufacturer text check (manufacturer is null or char_length(manufacturer) <= 80),
  model text check (model is null or char_length(model) <= 80),
  serial_number text check (serial_number is null or char_length(serial_number) <= 80),
  place_id uuid not null references public.inventory_places (id) on delete restrict,
  place_detail text check (place_detail is null or char_length(place_detail) <= 80),
  condition text not null default 'good' check (condition in ('good', 'worn', 'defect')),
  status text not null default 'active' check (status in ('active', 'missing', 'disposed')),
  unit text not null default 'pcs'
    check (unit in ('pcs', 'pack', 'box', 'ream', 'pair', 'set', 'roll', 'liter', 'kg')),
  -- <> 'NaN': в Postgres NaN больше любого числа, и «>= 0» его пропускает.
  quantity numeric(12, 2) not null default 1 check (quantity >= 0 and quantity <> 'NaN'),
  min_quantity numeric(12, 2) check (min_quantity is null or (min_quantity >= 0 and min_quantity <> 'NaN')),
  purchased_on date,
  -- Цена нетто ЗА ЕДИНИЦУ: у штучной — цена вещи, у вещи по количеству — последняя известная.
  unit_cost_net numeric(12, 2) check (unit_cost_net is null or (unit_cost_net >= 0 and unit_cost_net <> 'NaN')),
  supplier text check (supplier is null or char_length(supplier) <= 120),
  invoice_number text check (invoice_number is null or char_length(invoice_number) <= 80),
  warranty_until date,
  note text check (note is null or char_length(note) <= 1000),
  photo_path text check (photo_path is null or char_length(photo_path) <= 500),
  receipt_path text check (receipt_path is null or char_length(receipt_path) <= 500),
  -- Пишет только система (закрытие пересчёта, 224).
  last_counted_at timestamptz,
  last_count_id uuid references public.inventory_counts (id) on delete set null,
  -- «Наклейки наклеены» — кнопкой человека, не созданием PDF.
  label_applied_at timestamptz,
  disposed_on date,
  disposal_reason text
    check (disposal_reason is null or disposal_reason in ('sold', 'scrapped', 'defect', 'lost', 'stolen', 'donated', 'other')),
  disposal_note text check (disposal_note is null or char_length(disposal_note) <= 500),
  disposal_proceeds_net numeric(12, 2)
    check (disposal_proceeds_net is null or (disposal_proceeds_net >= 0 and disposal_proceeds_net <> 'NaN')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint inventory_items_piece_shape check (
    kind <> 'piece' or (quantity = 1 and min_quantity is null and unit = 'pcs')),
  constraint inventory_items_stock_shape check (kind <> 'stock' or serial_number is null),
  constraint inventory_items_disposed_shape check (
    (status = 'disposed') = (disposed_on is not null and disposal_reason is not null))
);

comment on table public.inventory_items is
  '223: вещи «Инвентаря» (piece — штучная, stock — по количеству). Клиент правит только описательные колонки; место, статус, количество и списание — функции 224 под kepwise.inventory_rpc.';
comment on column public.inventory_items.number_source is
  'own — номер с вещи, generated — выдан программой (INV-…). Ставит триггер при вставке, не меняется: по префиксу его не определить.';
comment on column public.inventory_items.legacy_label is
  'Текст старой наклейки, если он отличается от номера в программе (например, префикс локации при импорте).';

-- Номер уникален на фирму вместе со списанными (не выдаётся повторно).
create unique index if not exists inventory_items_company_number_key
  on public.inventory_items (company_id, lower(inventory_number));
create index if not exists inventory_items_org_status_idx
  on public.inventory_items (organization_id, status);
create index if not exists inventory_items_place_idx
  on public.inventory_items (place_id);
create index if not exists inventory_items_last_count_idx
  on public.inventory_items (last_count_id) where last_count_id is not null;

-- ═══ 4. Журнал вещи ══════════════════════════════════════════════════════════
create table if not exists public.inventory_events (
  id uuid primary key default gen_random_uuid(),
  -- Локация вещи: журнал переезжает вместе с ней (функция переноса 224).
  organization_id uuid not null references public.organizations (id) on delete cascade,
  item_id uuid not null references public.inventory_items (id) on delete cascade,
  kind text not null check (kind in (
    'created', 'edited', 'moved', 'relocated', 'booked_in', 'booked_out', 'corrected',
    'counted', 'marked_missing', 'found', 'disposed', 'restored')),
  qty_delta numeric(12, 2),
  qty_after numeric(12, 2),
  -- Место «откуда/куда» со снимком названия. set null: после переезда вещи место
  -- исходной локации, удалённой вместе с ней, не держит удаление локации.
  from_place_id uuid references public.inventory_places (id) on delete set null,
  from_place_name text,
  to_place_id uuid references public.inventory_places (id) on delete set null,
  to_place_name text,
  -- Переезд между локациями — снимок названий локаций (как fuel_card_moves, 198).
  from_org_id uuid references public.organizations (id) on delete set null,
  from_org_name text,
  to_org_id uuid references public.organizations (id) on delete set null,
  to_org_name text,
  count_id uuid references public.inventory_counts (id) on delete set null,
  reason text check (reason is null or char_length(reason) <= 500),
  note text check (note is null or char_length(note) <= 1000),
  changes jsonb,
  -- Деловая дата события (не день ввода; время ввода — created_at).
  occurred_on date not null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

comment on table public.inventory_events is
  '223: журнал вещи «Инвентаря», только дописывается. created/edited пишет триггер, остальное — функции 224. occurred_on — деловая дата.';

create index if not exists inventory_events_org_item_idx
  on public.inventory_events (organization_id, item_id, created_at desc);
create index if not exists inventory_events_item_idx
  on public.inventory_events (item_id, created_at desc);
create index if not exists inventory_events_org_day_idx
  on public.inventory_events (organization_id, occurred_on);
create index if not exists inventory_events_count_idx
  on public.inventory_events (count_id) where count_id is not null;

-- ═══ 5. Строки снимка пересчёта ═════════════════════════════════════════════
create table if not exists public.inventory_count_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  count_id uuid not null references public.inventory_counts (id) on delete cascade,
  line_no integer not null check (line_no > 0),
  -- set null: вещь, добавленную по ошибке, функция 224 удаляет — строка остаётся снимком.
  item_id uuid references public.inventory_items (id) on delete set null,
  source text not null check (source in ('snapshot', 'added')),
  -- Снимок (не меняется).
  item_kind text not null check (item_kind in ('piece', 'stock')),
  inventory_number text not null,
  item_name text not null,
  serial_number text,
  unit text not null
    check (unit in ('pcs', 'pack', 'box', 'ream', 'pair', 'set', 'roll', 'liter', 'kg')),
  place_id uuid references public.inventory_places (id) on delete restrict,
  place_name text,
  place_detail text,
  expected_qty numeric(12, 2) check (expected_qty is null or (expected_qty >= 0 and expected_qty <> 'NaN')),
  expected_status text check (expected_status is null or expected_status in ('active', 'missing')),
  -- Решение руководителя (пока пересчёт открыт).
  difference_reason text check (difference_reason is null or difference_reason in (
    'consumption', 'booking_error', 'misplaced', 'lost', 'stolen', 'defect', 'found_unbooked', 'other')),
  resolution_note text check (resolution_note is null or char_length(resolution_note) <= 500),
  apply_move boolean not null default false,
  -- Исправление ошибок обхода (только строки added): отметки только дописываются.
  withdrawn_at timestamptz,
  withdrawn_by uuid references auth.users (id) on delete set null,
  withdrawn_reason text check (withdrawn_reason is null or char_length(withdrawn_reason) <= 500),
  same_as_line_id uuid references public.inventory_count_lines (id),
  -- Итог (пишет только закрытие).
  counted_qty numeric(12, 2),
  difference numeric(12, 2),
  result text check (result is null or result in (
    'ok', 'missing', 'still_missing', 'surplus', 'moved', 'found', 'recorded')),
  created_at timestamptz not null default now(),
  constraint inventory_count_lines_withdrawn_shape check (
    (withdrawn_at is null) = (withdrawn_reason is null)),
  constraint inventory_count_lines_one_fix check (withdrawn_at is null or same_as_line_id is null)
);

comment on table public.inventory_count_lines is
  '223: строки снимка пересчёта. Снимок неизменен; решение руководителя — пока пересчёт открыт; итог пишет закрытие (224). Клиенту только SELECT.';

create unique index if not exists inventory_count_lines_no_key
  on public.inventory_count_lines (count_id, line_no);
create index if not exists inventory_count_lines_org_count_idx
  on public.inventory_count_lines (organization_id, count_id);
create index if not exists inventory_count_lines_item_idx
  on public.inventory_count_lines (item_id) where item_id is not null;
create index if not exists inventory_count_lines_place_idx
  on public.inventory_count_lines (count_id, place_id);

-- ═══ 6. Отметки считающих ═══════════════════════════════════════════════════
create table if not exists public.inventory_count_entries (
  -- id приходит от клиента: повторная отправка не создаёт дубля.
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  count_id uuid not null references public.inventory_counts (id) on delete cascade,
  line_id uuid not null references public.inventory_count_lines (id) on delete cascade,
  counted_qty numeric(12, 2) not null check (counted_qty >= 0 and counted_qty <> 'NaN'),
  found_place_id uuid references public.inventory_places (id) on delete restrict,
  found_place_name text,
  condition text check (condition is null or condition in ('good', 'worn', 'defect')),
  note text check (note is null or char_length(note) <= 500),
  is_recount boolean not null default false,
  correction_reason text check (correction_reason is null or char_length(correction_reason) <= 500),
  counted_by uuid references auth.users (id) on delete set null,
  counter_name text not null,
  -- Время устройства — только для справки; действует серверное created_at.
  device_recorded_at timestamptz,
  created_at timestamptz not null default now()
);

comment on table public.inventory_count_entries is
  '223: отметки считающих, только дописываются. Действующая отметка строки — последняя по (created_at, id). Пишет функция 224.';

create index if not exists inventory_count_entries_line_idx
  on public.inventory_count_entries (line_id, created_at desc, id desc);
create index if not exists inventory_count_entries_org_count_idx
  on public.inventory_count_entries (organization_id, count_id);
create index if not exists inventory_count_entries_counter_idx
  on public.inventory_count_entries (count_id, counted_by);

-- ═══ 7. Подписи ══════════════════════════════════════════════════════════════
create table if not exists public.inventory_count_signatures (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  count_id uuid not null references public.inventory_counts (id) on delete cascade,
  role text not null check (role in ('counter', 'leader')),
  -- За чьи отметки подпись — и на чьём устройстве поставлена.
  signer_user_id uuid references auth.users (id) on delete set null,
  captured_by uuid references auth.users (id) on delete set null,
  signer_name text not null check (char_length(btrim(signer_name)) between 1 and 120),
  signature_path text check (signature_path is null or char_length(signature_path) <= 500),
  signed_at timestamptz,
  status text not null check (status in ('signed', 'voided', 'unable')),
  -- «Unterschrift nicht möglich» — причину ставит руководитель.
  unable_reason text check (unable_reason is null or char_length(unable_reason) <= 500),
  voided_at timestamptz,
  voided_by uuid references auth.users (id) on delete set null,
  void_reason text check (void_reason is null or char_length(void_reason) <= 500),
  created_at timestamptz not null default now(),
  constraint inventory_count_signatures_signed_shape check (
    status <> 'signed' or (signature_path is not null and signed_at is not null)),
  constraint inventory_count_signatures_unable_shape check (
    status <> 'unable' or char_length(btrim(coalesce(unable_reason, ''))) > 0),
  constraint inventory_count_signatures_voided_shape check (
    (status = 'voided') = (voided_at is not null and void_reason is not null))
);

comment on table public.inventory_count_signatures is
  '223: подписи пересчёта (counter/leader; signed, unable, voided). Живая запись одна на роль и человека. Пишут функции 224.';

create unique index if not exists inventory_count_signatures_alive_key
  on public.inventory_count_signatures (count_id, role, signer_user_id)
  where status <> 'voided';
create index if not exists inventory_count_signatures_org_count_idx
  on public.inventory_count_signatures (organization_id, count_id);

-- ═══ 8. Хэш-журнал печатей и выгрузок (копия 200:426-485) ═══════════════════
create table if not exists public.inventory_count_report_hashes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  count_id uuid not null references public.inventory_counts (id) on delete cascade,
  kind text not null check (kind in ('sealed', 'export')),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  -- id выгрузки, напечатанный на PDF (у `sealed` — null).
  export_id uuid unique,
  created_by uuid,
  created_at timestamptz not null default now()
);

comment on table public.inventory_count_report_hashes is
  '223: хэш-журнал протоколов пересчёта: sealed — отпечаток при закрытии, export — SHA-256 каждого выданного PDF. Только растёт; пишет сервер служебным ключом.';

create index if not exists inventory_count_report_hashes_count_idx
  on public.inventory_count_report_hashes (organization_id, count_id, created_at);
-- Печать у пересчёта одна: две одновременные кнопки «Закрыть» / «Поставить
-- печать» не запишут вторую (вторая получает 23505 и читается как «уже стоит»).
create unique index if not exists inventory_count_report_hashes_one_seal_key
  on public.inventory_count_report_hashes (count_id) where kind = 'sealed';

-- ═══ 9. Номер ════════════════════════════════════════════════════════════════
-- Первый свободный INV-NNNNN фирмы. Счётчик крутим, пока номер занят (свой номер
-- вещи мог совпасть с INV-…), с границей цикла, как next_free_fleet_number (174).
-- Только для триггера и функций 224: клиент вызовом сжигал бы номера чужой фирмы.
create or replace function public.inventory_next_number(p_company uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_seq integer;
  v_number text;
  v_guard integer := 0;
begin
  loop
    update public.organizations set inventory_seq = inventory_seq + 1
     where id = p_company and parent_id is null
    returning inventory_seq into v_seq;
    if v_seq is null then
      raise exception 'not_found' using errcode = 'P0001';
    end if;
    v_number := 'INV-' || lpad(v_seq::text, 5, '0');
    exit when not exists (
      select 1 from public.inventory_items
       where company_id = p_company and lower(inventory_number) = lower(v_number)
    );
    v_guard := v_guard + 1;
    if v_guard > 100000 then
      raise exception 'inventory_seq_exhausted' using errcode = 'P0001';
    end if;
  end loop;
  return v_number;
end;
$$;

revoke all on function public.inventory_next_number(uuid) from public, anon, authenticated;

-- Свободен ли номер в фирме. Отказ называет, где занят: в этой локации или в
-- другой (импорт и форма показывают разный текст, спек 6.1).
create or replace function public.inventory_check_number(p_company uuid, p_org uuid, p_number text, p_self uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid;
begin
  select i.organization_id into v_org
    from public.inventory_items i
   where i.company_id = p_company
     and lower(i.inventory_number) = lower(p_number)
     and i.id is distinct from p_self
   limit 1;
  if found then
    if v_org = p_org then
      raise exception 'number_taken_here' using errcode = 'P0001';
    end if;
    raise exception 'number_taken_other_location' using errcode = 'P0001';
  end if;
end;
$$;

revoke all on function public.inventory_check_number(uuid, uuid, text, uuid) from public, anon, authenticated;

-- ═══ 10. Стражи мест ═════════════════════════════════════════════════════════
create or replace function public.inventory_places_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.name := btrim(new.name);
  if tg_op = 'INSERT' then
    -- Автор — тот, кто вошёл (внутри definer current_user = владелец, поэтому по
    -- JWT); служебный ключ без субъекта оставляет переданное.
    new.created_by := coalesce(auth.uid(), new.created_by);
    return new;
  end if;
  if new.created_at is distinct from old.created_at
     or (new.created_by is distinct from old.created_by and new.created_by is not null) then
    raise exception 'place_immutable' using errcode = 'P0001';
  end if;
  -- В архив — только пустое место (списанные вещи не держат).
  if old.archived_at is null and new.archived_at is not null
     and exists (select 1 from public.inventory_items i
                  where i.place_id = new.id and i.status <> 'disposed') then
    raise exception 'place_not_empty' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function public.inventory_places_guard() from public, anon, authenticated;

drop trigger if exists inventory_places_guard on public.inventory_places;
create trigger inventory_places_guard
  before insert or update on public.inventory_places
  for each row execute function public.inventory_places_guard();

drop trigger if exists inventory_places_set_updated_at on public.inventory_places;
create trigger inventory_places_set_updated_at
  before update on public.inventory_places
  for each row execute function public.set_updated_at();

-- ═══ 11. Вещь: вставка ═══════════════════════════════════════════════════════
-- company_id, статус active, номер с number_source, место той же локации,
-- у штучной количество 1. Видит места и номера всей фирмы мимо RLS (definer):
-- иначе проверка номера в другой локации тихо пропускалась бы.
create or replace function public.inventory_items_prepare()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company uuid;
  v_number text;
  v_place_org uuid;
  v_place_archived timestamptz;
begin
  select coalesce(o.parent_id, o.id) into v_company
    from public.organizations o where o.id = new.organization_id;
  if v_company is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  new.company_id := v_company;

  -- Статус и списание рождаются только функциями 224, не вставкой.
  new.status := 'active';
  new.disposed_on := null;
  new.disposal_reason := null;
  new.disposal_note := null;
  new.disposal_proceeds_net := null;
  if coalesce(current_setting('kepwise.inventory_rpc', true), '') <> 'on' then
    new.last_counted_at := null;
    new.last_count_id := null;
  end if;
  -- Автор — вошедший по JWT (внутри definer current_user = владелец функции);
  -- служебный ключ без субъекта оставляет переданное.
  new.created_by := coalesce(auth.uid(), new.created_by);

  select p.organization_id, p.archived_at into v_place_org, v_place_archived
    from public.inventory_places p where p.id = new.place_id;
  if v_place_org is null or v_place_org <> new.organization_id then
    raise exception 'place_other_location' using errcode = 'P0001';
  end if;
  if v_place_archived is not null then
    raise exception 'place_archived' using errcode = 'P0001';
  end if;

  if new.kind = 'piece' then
    new.quantity := 1;
  end if;

  new.legacy_label := nullif(btrim(coalesce(new.legacy_label, '')), '');
  v_number := nullif(btrim(coalesce(new.inventory_number, '')), '');
  if v_number is null then
    new.inventory_number := public.inventory_next_number(v_company);
    new.number_source := 'generated';
  else
    perform public.inventory_check_number(v_company, new.organization_id, v_number, new.id);
    new.inventory_number := v_number;
    new.number_source := 'own';
  end if;
  return new;
end;
$$;

revoke all on function public.inventory_items_prepare() from public, anon, authenticated;

drop trigger if exists inventory_items_prepare on public.inventory_items;
create trigger inventory_items_prepare
  before insert on public.inventory_items
  for each row execute function public.inventory_items_prepare();

-- ═══ 12. Вещь: страж правки ══════════════════════════════════════════════════
-- Порядок BEFORE UPDATE (алфавит): inventory_items_guard → inventory_items_set_updated_at
-- → zzz_org_change_guard. Страж видит NEW до set_updated_at.
create or replace function public.inventory_items_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rpc boolean := coalesce(current_setting('kepwise.inventory_rpc', true), '') = 'on';
  v_place_org uuid;
  v_place_archived timestamptz;
  v_company uuid;
begin
  -- Удаление фирмы целиком (164): каскады обнуляют ссылки — не держим.
  if coalesce(current_setting('kepwise.org_delete', true), '') = 'on' then
    return new;
  end if;

  -- Каскад (200 § 7): удаление аккаунта автора или пересчёта другой локации
  -- обнуляет ссылку. Пропускаем ровно «uuid → null» при неизменной остальной строке.
  if pg_trigger_depth() > 1
     and ((old.created_by is not null and new.created_by is null)
       or (old.last_count_id is not null and new.last_count_id is null))
     and (new.created_by is not distinct from old.created_by or new.created_by is null)
     and (new.last_count_id is not distinct from old.last_count_id or new.last_count_id is null)
     and (to_jsonb(new) - 'created_by' - 'last_count_id') = (to_jsonb(old) - 'created_by' - 'last_count_id') then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.created_at is distinct from old.created_at
     or new.created_by is distinct from old.created_by then
    raise exception 'item_immutable' using errcode = 'P0001';
  end if;
  if new.kind is distinct from old.kind then
    raise exception 'item_kind_immutable' using errcode = 'P0001';
  end if;
  if new.company_id is distinct from old.company_id then
    raise exception 'item_company_immutable' using errcode = 'P0001';
  end if;
  if new.number_source is distinct from old.number_source then
    raise exception 'item_number_source_immutable' using errcode = 'P0001';
  end if;

  -- Списанная заморожена целиком; меняют её только функции 224 (восстановление).
  if old.status = 'disposed' and not v_rpc
     and to_jsonb(new) <> to_jsonb(old) then
    raise exception 'item_disposed' using errcode = 'P0001';
  end if;

  -- Состояние вещи — только функциями (журнал и Inventursperre — там).
  if not v_rpc
     and (new.organization_id, new.place_id, new.status, new.quantity, new.disposed_on,
          new.disposal_reason, new.disposal_note, new.disposal_proceeds_net,
          new.last_counted_at, new.last_count_id)
         is distinct from
         (old.organization_id, old.place_id, old.status, old.quantity, old.disposed_on,
          old.disposal_reason, old.disposal_note, old.disposal_proceeds_net,
          old.last_counted_at, old.last_count_id) then
    raise exception 'item_state_via_function' using errcode = 'P0001';
  end if;

  -- Переезд — только внутри фирмы.
  if new.organization_id is distinct from old.organization_id then
    select coalesce(o.parent_id, o.id) into v_company
      from public.organizations o where o.id = new.organization_id;
    if v_company is distinct from old.company_id then
      raise exception 'other_company' using errcode = 'P0001';
    end if;
  end if;

  -- Место — той же локации, что и вещь, и не в архиве.
  if new.place_id is distinct from old.place_id
     or new.organization_id is distinct from old.organization_id then
    select p.organization_id, p.archived_at into v_place_org, v_place_archived
      from public.inventory_places p where p.id = new.place_id;
    if v_place_org is null or v_place_org <> new.organization_id then
      raise exception 'place_other_location' using errcode = 'P0001';
    end if;
    if v_place_archived is not null then
      raise exception 'place_archived' using errcode = 'P0001';
    end if;
  end if;

  -- Номер: свой, свободный в фирме.
  if new.inventory_number is distinct from old.inventory_number then
    new.inventory_number := btrim(new.inventory_number);
    if coalesce(new.inventory_number, '') = '' then
      raise exception 'number_required' using errcode = 'P0001';
    end if;
    perform public.inventory_check_number(old.company_id, new.organization_id, new.inventory_number, new.id);
  end if;
  if new.legacy_label is distinct from old.legacy_label then
    new.legacy_label := nullif(btrim(coalesce(new.legacy_label, '')), '');
  end if;

  -- Inventursperre: единица и уточнение места вещи из снимка открытого пересчёта
  -- её локации не меняются — иначе «должно быть» на закрытии разошлось бы со
  -- снимком, а перемещение (место + уточнение) заперто и так. Блокировка та же,
  -- что у inventory_item_lock_title (224): снятая строка обхода вещь не держит.
  if (new.unit is distinct from old.unit or new.place_detail is distinct from old.place_detail)
     and exists (
       select 1
         from public.inventory_count_lines l
         join public.inventory_counts c on c.id = l.count_id
        where l.item_id = old.id
          and c.organization_id = old.organization_id
          and c.status in ('counting', 'review')
          and l.withdrawn_at is null) then
    raise exception 'item_in_open_count' using errcode = 'P0001',
      detail = (select c.title
                  from public.inventory_count_lines l
                  join public.inventory_counts c on c.id = l.count_id
                 where l.item_id = old.id and c.status in ('counting', 'review') and l.withdrawn_at is null
                 limit 1);
  end if;

  return new;
end;
$$;

revoke all on function public.inventory_items_guard() from public, anon, authenticated;

drop trigger if exists inventory_items_guard on public.inventory_items;
create trigger inventory_items_guard
  before update on public.inventory_items
  for each row execute function public.inventory_items_guard();

-- ═══ 12а. Вещь: удаление только без истории ═════════════════════════════════
-- Удаление вещи каскадом стирает её журнал и обнуляет item_id в строках
-- протоколов. Поэтому база сама держит правило inventory_delete_item (спек 5.2,
-- § 7 «неизменность держит база»): удалить можно только вещь, у которой в
-- журнале одни created/edited и нет строк пересчёта, кроме строк аннулированных
-- пересчётов и строк, снятых как «добавлено по ошибке» / «та же вещь». Иначе
-- служебный ключ или забывчивая функция молча стёрли бы журнал на 10 лет.
-- Удаление фирмы (флаг 164) и каскад от удалённой локации пропускаем.
create or replace function public.inventory_items_delete_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(current_setting('kepwise.org_delete', true), '') = 'on'
     or not exists (select 1 from public.organizations o where o.id = old.organization_id) then
    return old;
  end if;
  if exists (select 1 from public.inventory_events e
              where e.item_id = old.id and e.kind not in ('created', 'edited'))
     or exists (select 1
                  from public.inventory_count_lines l
                  join public.inventory_counts c on c.id = l.count_id
                 where l.item_id = old.id
                   and c.status <> 'annulled'
                   and l.withdrawn_at is null
                   and l.same_as_line_id is null) then
    raise exception 'item_has_history' using errcode = 'P0001';
  end if;
  return old;
end;
$$;

revoke all on function public.inventory_items_delete_guard() from public, anon, authenticated;

drop trigger if exists inventory_items_delete_guard on public.inventory_items;
create trigger inventory_items_delete_guard
  before delete on public.inventory_items
  for each row execute function public.inventory_items_delete_guard();

drop trigger if exists inventory_items_set_updated_at on public.inventory_items;
create trigger inventory_items_set_updated_at
  before update on public.inventory_items
  for each row execute function public.set_updated_at();

-- ═══ 13. Вещь: журнал вставки и правки описания ═════════════════════════════
create or replace function public.inventory_items_journal()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date;
  v_changes jsonb;
begin
  if coalesce(current_setting('kepwise.org_delete', true), '') = 'on' then
    return null;
  end if;

  select (now() at time zone coalesce(o.timezone, 'Europe/Berlin'))::date into v_today
    from public.organizations o where o.id = new.organization_id;

  if tg_op = 'INSERT' then
    insert into public.inventory_events
      (organization_id, item_id, kind, qty_delta, qty_after, to_place_id, to_place_name,
       count_id, occurred_on, created_by)
    values
      (new.organization_id, new.id, 'created', new.quantity, new.quantity, new.place_id,
       (select p.name from public.inventory_places p where p.id = new.place_id),
       nullif(current_setting('kepwise.inventory_count_id', true), '')::uuid,
       v_today, new.created_by);
    return null;
  end if;

  -- Функции 224 журналируют свои изменения сами.
  if coalesce(current_setting('kepwise.inventory_rpc', true), '') = 'on' then
    return null;
  end if;

  select jsonb_object_agg(n.key, jsonb_build_object('from', o.value, 'to', n.value))
    into v_changes
    from jsonb_each(to_jsonb(new)) n
    join jsonb_each(to_jsonb(old)) o using (key)
   where n.key = any (array[
           'inventory_number', 'legacy_label', 'name', 'category', 'manufacturer', 'model',
           'serial_number', 'place_detail', 'condition', 'unit', 'min_quantity', 'purchased_on',
           'unit_cost_net', 'supplier', 'invoice_number', 'warranty_until', 'note',
           'photo_path', 'receipt_path', 'label_applied_at'])
     and n.value is distinct from o.value;

  if v_changes is not null then
    insert into public.inventory_events
      (organization_id, item_id, kind, changes, occurred_on, created_by)
    values
      (new.organization_id, new.id, 'edited', v_changes, v_today, auth.uid());
  end if;
  return null;
end;
$$;

revoke all on function public.inventory_items_journal() from public, anon, authenticated;

drop trigger if exists inventory_items_journal on public.inventory_items;
create trigger inventory_items_journal
  after insert or update on public.inventory_items
  for each row execute function public.inventory_items_journal();

-- ═══ 14. Журнал: только дописывается ════════════════════════════════════════
create or replace function public.inventory_events_append_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    if coalesce(current_setting('kepwise.org_delete', true), '') = 'on' then
      return old;
    end if;
    -- Каскад от удалённой вещи (удаление добавленной по ошибке, 224) или фирмы.
    if not exists (select 1 from public.inventory_items i where i.id = old.item_id)
       or not exists (select 1 from public.organizations o where o.id = old.organization_id) then
      return old;
    end if;
    raise exception 'inventory_event_immutable' using errcode = 'P0001';
  end if;

  -- Каскад (200 § 7): удаление аккаунта, места, локации или пересчёта обнуляет
  -- ссылку. Только «uuid → null», остальная строка прежняя.
  if pg_trigger_depth() > 1
     and (new.created_by is null or new.created_by is not distinct from old.created_by)
     and (new.from_place_id is null or new.from_place_id is not distinct from old.from_place_id)
     and (new.to_place_id is null or new.to_place_id is not distinct from old.to_place_id)
     and (new.from_org_id is null or new.from_org_id is not distinct from old.from_org_id)
     and (new.to_org_id is null or new.to_org_id is not distinct from old.to_org_id)
     and (new.count_id is null or new.count_id is not distinct from old.count_id)
     and (to_jsonb(new) - 'created_by' - 'from_place_id' - 'to_place_id' - 'from_org_id' - 'to_org_id' - 'count_id')
         = (to_jsonb(old) - 'created_by' - 'from_place_id' - 'to_place_id' - 'from_org_id' - 'to_org_id' - 'count_id') then
    return new;
  end if;

  -- Переезд вещи в другую локацию (функция переноса 224): журнал едет с ней.
  if coalesce(current_setting('kepwise.inventory_rpc', true), '') = 'on'
     and (to_jsonb(new) - 'organization_id') = (to_jsonb(old) - 'organization_id') then
    return new;
  end if;

  raise exception 'inventory_event_immutable' using errcode = 'P0001';
end;
$$;

revoke all on function public.inventory_events_append_only() from public, anon, authenticated;

drop trigger if exists inventory_events_append_only on public.inventory_events;
create trigger inventory_events_append_only
  before update or delete on public.inventory_events
  for each row execute function public.inventory_events_append_only();

-- ═══ 15. Пересчёт: страж (образец 153) ══════════════════════════════════════
create or replace function public.inventory_counts_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    -- Удаление фирмы целиком — единственный путь (флаг ставит только definer 164).
    if coalesce(current_setting('kepwise.org_delete', true), '') = 'on'
       or not exists (select 1 from public.organizations o where o.id = old.organization_id) then
      return old;
    end if;
    raise exception 'count_not_deletable' using errcode = 'P0001';
  end if;

  if tg_op = 'INSERT' then
    if new.status <> 'counting'
       or new.closed_at is not null or new.closed_by is not null
       or new.annulled_at is not null or new.annulled_by is not null
       or new.review_started_at is not null then
      raise exception 'count_status_invalid' using errcode = 'P0001';
    end if;
    return new;
  end if;

  -- Каскад (200 § 7): удаление аккаунта обнуляет авторов. Только «uuid → null»,
  -- остальная строка прежняя (updated_at тоже: страж идёт раньше set_updated_at).
  if pg_trigger_depth() > 1
     and (new.started_by is null or new.started_by is not distinct from old.started_by)
     and (new.closed_by is null or new.closed_by is not distinct from old.closed_by)
     and (new.annulled_by is null or new.annulled_by is not distinct from old.annulled_by)
     and (to_jsonb(new) - 'started_by' - 'closed_by' - 'annulled_by')
         = (to_jsonb(old) - 'started_by' - 'closed_by' - 'annulled_by') then
    return new;
  end if;

  -- Закрытый окончателен; аннулированный тоже.
  if old.status in ('closed', 'annulled') then
    raise exception 'count_closed_immutable' using errcode = 'P0001';
  end if;

  -- Рамка пересчёта задана стартом и не меняется.
  if (new.id, new.organization_id, new.count_no, new.place_ids, new.blind_stock, new.instruction,
      new.snapshot_on, new.started_at, new.started_by, new.started_by_name, new.created_at)
     is distinct from
     (old.id, old.organization_id, old.count_no, old.place_ids, old.blind_stock, old.instruction,
      old.snapshot_on, old.started_at, old.started_by, old.started_by_name, old.created_at) then
    raise exception 'count_immutable' using errcode = 'P0001';
  end if;

  if new.status is distinct from old.status then
    if not ((old.status, new.status) in (('counting', 'review'), ('review', 'counting'), ('review', 'closed'), ('counting', 'annulled'), ('review', 'annulled'))) then
      raise exception 'count_transition_invalid' using errcode = 'P0001';
    end if;
    if new.status = 'review' then
      new.review_started_at := now();
    elsif new.status = 'closed' then
      new.closed_at := now();
      new.annulled_at := null;
      new.annulled_by := null;
    elsif new.status = 'annulled' then
      if char_length(btrim(coalesce(new.annul_reason, ''))) = 0 then
        raise exception 'annul_reason_required' using errcode = 'P0001';
      end if;
      new.annulled_at := now();
      new.closed_at := null;
      new.closed_by := null;
    end if;
    return new;
  end if;

  -- Без смены статуса поля закрытия и аннулирования не трогают.
  if (new.closed_at, new.closed_by, new.annulled_at, new.annulled_by, new.annul_reason)
     is distinct from
     (old.closed_at, old.closed_by, old.annulled_at, old.annulled_by, old.annul_reason) then
    raise exception 'count_immutable' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function public.inventory_counts_guard() from public, anon, authenticated;

drop trigger if exists inventory_counts_guard on public.inventory_counts;
create trigger inventory_counts_guard
  before insert or update or delete on public.inventory_counts
  for each row execute function public.inventory_counts_guard();

drop trigger if exists inventory_counts_set_updated_at on public.inventory_counts;
create trigger inventory_counts_set_updated_at
  before update on public.inventory_counts
  for each row execute function public.set_updated_at();

-- ═══ 16. Строки снимка: страж ═══════════════════════════════════════════════
-- SECURITY DEFINER: страж обязан видеть заголовок пересчёта независимо от RLS
-- вызывающего (как 153).
create or replace function public.inventory_count_lines_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count_org uuid;
  v_status text;
begin
  if tg_op = 'DELETE' then
    if coalesce(current_setting('kepwise.org_delete', true), '') = 'on'
       or not exists (select 1 from public.inventory_counts c where c.id = old.count_id) then
      return old;
    end if;
    raise exception 'count_line_immutable' using errcode = 'P0001';
  end if;

  if tg_op = 'UPDATE'
     and pg_trigger_depth() > 1
     and (new.item_id is null or new.item_id is not distinct from old.item_id)
     and (new.withdrawn_by is null or new.withdrawn_by is not distinct from old.withdrawn_by)
     and (to_jsonb(new) - 'item_id' - 'withdrawn_by') = (to_jsonb(old) - 'item_id' - 'withdrawn_by') then
    -- Каскад: удалена вещь (добавлена по ошибке) или аккаунт снявшего строку.
    return new;
  end if;

  select c.organization_id, c.status into v_count_org, v_status
    from public.inventory_counts c where c.id = new.count_id;
  if v_status is null or v_status not in ('counting', 'review') then
    raise exception 'count_closed_immutable' using errcode = 'P0001';
  end if;

  if tg_op = 'INSERT' then
    if new.organization_id is distinct from v_count_org then
      raise exception 'count_org_mismatch' using errcode = 'P0001';
    end if;
    if new.withdrawn_at is not null or new.withdrawn_by is not null or new.same_as_line_id is not null
       or new.counted_qty is not null or new.difference is not null or new.result is not null then
      raise exception 'count_line_immutable' using errcode = 'P0001';
    end if;
    return new;
  end if;

  -- Снимок неизменен.
  if (new.id, new.organization_id, new.count_id, new.line_no, new.item_id, new.source, new.item_kind,
      new.inventory_number, new.item_name, new.serial_number, new.unit, new.place_id, new.place_name,
      new.place_detail, new.expected_qty, new.expected_status, new.created_at)
     is distinct from
     (old.id, old.organization_id, old.count_id, old.line_no, old.item_id, old.source, old.item_kind,
      old.inventory_number, old.item_name, old.serial_number, old.unit, old.place_id, old.place_name,
      old.place_detail, old.expected_qty, old.expected_status, old.created_at) then
    raise exception 'count_line_immutable' using errcode = 'P0001';
  end if;

  -- «Добавлено по ошибке» и «Это та же вещь» — только у строк обхода и только
  -- дописываются: поставленную отметку не снять и не переписать.
  if (old.withdrawn_at is not null
      and (new.withdrawn_at, new.withdrawn_by, new.withdrawn_reason)
          is distinct from (old.withdrawn_at, old.withdrawn_by, old.withdrawn_reason))
     or (old.same_as_line_id is not null and new.same_as_line_id is distinct from old.same_as_line_id) then
    raise exception 'count_line_immutable' using errcode = 'P0001';
  end if;
  if (old.withdrawn_at is null and new.withdrawn_at is not null)
     or (old.same_as_line_id is null and new.same_as_line_id is not null) then
    if old.source <> 'added' then
      raise exception 'line_not_added' using errcode = 'P0001';
    end if;
    if old.withdrawn_at is null and new.withdrawn_at is not null then
      new.withdrawn_at := now();
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.inventory_count_lines_guard() from public, anon, authenticated;

drop trigger if exists inventory_count_lines_guard on public.inventory_count_lines;
create trigger inventory_count_lines_guard
  before insert or update or delete on public.inventory_count_lines
  for each row execute function public.inventory_count_lines_guard();

-- ═══ 17. Отметки: только дописываются ═══════════════════════════════════════
create or replace function public.inventory_count_entries_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count_org uuid;
  v_status text;
begin
  if tg_op = 'DELETE' then
    if coalesce(current_setting('kepwise.org_delete', true), '') = 'on'
       or not exists (select 1 from public.inventory_counts c where c.id = old.count_id)
       or not exists (select 1 from public.inventory_count_lines l where l.id = old.line_id) then
      return old;
    end if;
    raise exception 'count_entry_immutable' using errcode = 'P0001';
  end if;

  if tg_op = 'UPDATE' then
    -- Каскад (200 § 7): удаление аккаунта считающего. Имя осталось снимком.
    if pg_trigger_depth() > 1
       and old.counted_by is not null and new.counted_by is null
       and (to_jsonb(new) - 'counted_by') = (to_jsonb(old) - 'counted_by') then
      return new;
    end if;
    raise exception 'count_entry_immutable' using errcode = 'P0001';
  end if;

  select c.organization_id, c.status into v_count_org, v_status
    from public.inventory_counts c where c.id = new.count_id;
  if v_status is null or v_status not in ('counting', 'review') then
    raise exception 'count_closed_immutable' using errcode = 'P0001';
  end if;
  if new.organization_id is distinct from v_count_org
     or not exists (select 1 from public.inventory_count_lines l
                     where l.id = new.line_id and l.count_id = new.count_id) then
    raise exception 'count_org_mismatch' using errcode = 'P0001';
  end if;
  -- «Последняя отметка» — по часам базы, не устройства.
  new.created_at := now();
  return new;
end;
$$;

revoke all on function public.inventory_count_entries_guard() from public, anon, authenticated;

drop trigger if exists inventory_count_entries_guard on public.inventory_count_entries;
create trigger inventory_count_entries_guard
  before insert or update or delete on public.inventory_count_entries
  for each row execute function public.inventory_count_entries_guard();

-- ═══ 18. Подписи: страж ══════════════════════════════════════════════════════
create or replace function public.inventory_count_signatures_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count_org uuid;
  v_status text;
begin
  if tg_op = 'DELETE' then
    if coalesce(current_setting('kepwise.org_delete', true), '') = 'on'
       or not exists (select 1 from public.inventory_counts c where c.id = old.count_id) then
      return old;
    end if;
    raise exception 'count_signature_immutable' using errcode = 'P0001';
  end if;

  -- Каскад (200 § 7): удаление аккаунта подписавшего, хозяина устройства или
  -- отменившего. Только «uuid → null», остальная строка прежняя.
  if tg_op = 'UPDATE'
     and pg_trigger_depth() > 1
     and (new.signer_user_id is null or new.signer_user_id is not distinct from old.signer_user_id)
     and (new.captured_by is null or new.captured_by is not distinct from old.captured_by)
     and (new.voided_by is null or new.voided_by is not distinct from old.voided_by)
     and (to_jsonb(new) - 'signer_user_id' - 'captured_by' - 'voided_by')
         = (to_jsonb(old) - 'signer_user_id' - 'captured_by' - 'voided_by') then
    return new;
  end if;

  select c.organization_id, c.status into v_count_org, v_status
    from public.inventory_counts c where c.id = new.count_id;
  if v_status is null or v_status not in ('counting', 'review') then
    raise exception 'count_closed_immutable' using errcode = 'P0001';
  end if;

  if tg_op = 'INSERT' then
    if new.organization_id is distinct from v_count_org then
      raise exception 'count_org_mismatch' using errcode = 'P0001';
    end if;
    if coalesce(new.status, '') not in ('signed', 'unable')
       or new.voided_at is not null or new.voided_by is not null or new.void_reason is not null then
      raise exception 'count_signature_immutable' using errcode = 'P0001';
    end if;
    if new.status = 'signed' then
      new.signed_at := now();
    end if;
    new.created_at := now();
    return new;
  end if;

  -- Единственная правка — отмена живой подписи с причиной; остальное прежнее.
  if old.status in ('signed', 'unable') and new.status = 'voided'
     and (to_jsonb(new) - 'status' - 'voided_at' - 'voided_by' - 'void_reason')
         = (to_jsonb(old) - 'status' - 'voided_at' - 'voided_by' - 'void_reason') then
    if char_length(btrim(coalesce(new.void_reason, ''))) = 0 then
      raise exception 'void_reason_required' using errcode = 'P0001';
    end if;
    new.voided_at := now();
    return new;
  end if;
  raise exception 'count_signature_immutable' using errcode = 'P0001';
end;
$$;

revoke all on function public.inventory_count_signatures_guard() from public, anon, authenticated;

drop trigger if exists inventory_count_signatures_guard on public.inventory_count_signatures;
create trigger inventory_count_signatures_guard
  before insert or update or delete on public.inventory_count_signatures
  for each row execute function public.inventory_count_signatures_guard();

-- ═══ 19. Хэш-журнал: только растёт (копия 200) ══════════════════════════════
create or replace function public.inventory_count_report_hashes_append_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE'
     and (coalesce(current_setting('kepwise.org_delete', true), '') = 'on'
          or not exists (select 1 from public.inventory_counts c where c.id = old.count_id)) then
    return old;
  end if;
  if tg_op = 'UPDATE'
     and (new.id, new.count_id, new.kind, new.sha256, new.export_id, new.created_by, new.created_at)
         is not distinct from
         (old.id, old.count_id, old.kind, old.sha256, old.export_id, old.created_by, old.created_at) then
    return new;
  end if;
  raise exception 'count_closed_immutable' using errcode = 'P0001';
end;
$$;

revoke all on function public.inventory_count_report_hashes_append_only() from public, anon, authenticated;

drop trigger if exists inventory_count_report_hashes_append_only on public.inventory_count_report_hashes;
create trigger inventory_count_report_hashes_append_only
  before update or delete on public.inventory_count_report_hashes
  for each row execute function public.inventory_count_report_hashes_append_only();

-- ═══ 20. RLS и права ════════════════════════════════════════════════════════
alter table public.inventory_places enable row level security;
alter table public.inventory_items enable row level security;
alter table public.inventory_events enable row level security;
alter table public.inventory_counts enable row level security;
alter table public.inventory_count_lines enable row level security;
alter table public.inventory_count_entries enable row level security;
alter table public.inventory_count_signatures enable row level security;
alter table public.inventory_count_report_hashes enable row level security;

-- Места: чтение — право «Инвентаря», запись и удаление — правка.
drop policy if exists "inventory can read places" on public.inventory_places;
create policy "inventory can read places"
  on public.inventory_places for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('inventory')));

drop policy if exists "inventory can insert places" on public.inventory_places;
create policy "inventory can insert places"
  on public.inventory_places for insert to authenticated
  with check (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('inventory')));

drop policy if exists "inventory can update places" on public.inventory_places;
create policy "inventory can update places"
  on public.inventory_places for update to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('inventory')))
  with check (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('inventory')));

drop policy if exists "inventory can delete places" on public.inventory_places;
create policy "inventory can delete places"
  on public.inventory_places for delete to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('inventory')));

revoke all on public.inventory_places from anon, authenticated;
grant select, insert, delete on public.inventory_places to authenticated;
grant update (name, note, archived_at) on public.inventory_places to authenticated;

-- Вещи: вставка и правка описания — правка «Инвентаря»; удаления нет.
drop policy if exists "inventory can read items" on public.inventory_items;
create policy "inventory can read items"
  on public.inventory_items for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('inventory')));

drop policy if exists "inventory can insert items" on public.inventory_items;
create policy "inventory can insert items"
  on public.inventory_items for insert to authenticated
  with check (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('inventory')));

drop policy if exists "inventory can update items" on public.inventory_items;
create policy "inventory can update items"
  on public.inventory_items for update to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('inventory')))
  with check (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('inventory')));

revoke all on public.inventory_items from anon, authenticated;
grant select, insert on public.inventory_items to authenticated;
grant update (inventory_number, legacy_label, name, category, manufacturer, model, serial_number,
              place_detail, condition, unit, min_quantity, purchased_on, unit_cost_net, supplier,
              invoice_number, warranty_until, note, photo_path, receipt_path, label_applied_at)
  on public.inventory_items to authenticated;

-- Журнал и пересчёт: только чтение; пишут функции 224 и сервер.
drop policy if exists "inventory can read events" on public.inventory_events;
create policy "inventory can read events"
  on public.inventory_events for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('inventory')));
revoke all on public.inventory_events from anon, authenticated;
grant select on public.inventory_events to authenticated;

drop policy if exists "inventory can read counts" on public.inventory_counts;
create policy "inventory can read counts"
  on public.inventory_counts for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('inventory')));
revoke all on public.inventory_counts from anon, authenticated;
grant select on public.inventory_counts to authenticated;

drop policy if exists "inventory can read count lines" on public.inventory_count_lines;
create policy "inventory can read count lines"
  on public.inventory_count_lines for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('inventory')));
revoke all on public.inventory_count_lines from anon, authenticated;
grant select on public.inventory_count_lines to authenticated;

drop policy if exists "inventory can read count entries" on public.inventory_count_entries;
create policy "inventory can read count entries"
  on public.inventory_count_entries for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('inventory')));
revoke all on public.inventory_count_entries from anon, authenticated;
grant select on public.inventory_count_entries to authenticated;

drop policy if exists "inventory can read count signatures" on public.inventory_count_signatures;
create policy "inventory can read count signatures"
  on public.inventory_count_signatures for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('inventory')));
revoke all on public.inventory_count_signatures from anon, authenticated;
grant select on public.inventory_count_signatures to authenticated;

drop policy if exists "inventory can read count report hashes" on public.inventory_count_report_hashes;
create policy "inventory can read count report hashes"
  on public.inventory_count_report_hashes for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('inventory')));
revoke all on public.inventory_count_report_hashes from anon, authenticated;
grant select on public.inventory_count_report_hashes to authenticated;

-- ═══ 21. Страж 194 на всех восьми таблицах ══════════════════════════════════
drop trigger if exists zzz_org_change_guard on public.inventory_places;
create trigger zzz_org_change_guard before update on public.inventory_places
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.inventory_items;
create trigger zzz_org_change_guard before update on public.inventory_items
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.inventory_events;
create trigger zzz_org_change_guard before update on public.inventory_events
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.inventory_counts;
create trigger zzz_org_change_guard before update on public.inventory_counts
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.inventory_count_lines;
create trigger zzz_org_change_guard before update on public.inventory_count_lines
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.inventory_count_entries;
create trigger zzz_org_change_guard before update on public.inventory_count_entries
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.inventory_count_signatures;
create trigger zzz_org_change_guard before update on public.inventory_count_signatures
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.inventory_count_report_hashes;
create trigger zzz_org_change_guard before update on public.inventory_count_report_hashes
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

-- ═══ 22. Файлы ═══════════════════════════════════════════════════════════════
-- Фото и чек вещи — documents/<org>/inventory/<item>/. Общее чтение (209) папку
-- исключает: отдаём временной ссылкой после проверки права (sick-notes-server.ts).
drop policy if exists "org members read their files" on storage.objects;
create policy "org members read their files" on storage.objects for select to authenticated
  using (
    bucket_id = any (array['vehicle-photos', 'damage-photos', 'documents', 'invoices'])
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.member_org_ids())
    and not (bucket_id = 'documents'
             and (storage.foldername(name))[2] = any (array['employee-docs', 'incidents', 'sick-notes', 'pq', 'pq-restricted', 'inventory']))
  );

-- Запись в папку «Инвентаря» — только с правкой (ограничительная: AND с общими).
drop policy if exists "documents inventory uploads need inventory edit" on storage.objects;
create policy "documents inventory uploads need inventory edit" on storage.objects
  as restrictive
  for insert to authenticated
  with check (
    bucket_id <> 'documents'
    or (storage.foldername(name))[2] is distinct from 'inventory'
    or public.try_cast_uuid((storage.foldername(name))[1]) in (select public.edit_org_ids('inventory'))
  );

-- Подписи пересчёта — signatures/<org>/inventur/<count>/…: правка «Инвентаря»,
-- действующий участник фирмы (не сеанс поддержки — протокол клиента) и только
-- пока пересчёт открыт.
drop policy if exists "signatures inventur uploads need open count" on storage.objects;
create policy "signatures inventur uploads need open count" on storage.objects
  as restrictive
  for insert to authenticated
  with check (
    bucket_id <> 'signatures'
    or (storage.foldername(name))[2] is distinct from 'inventur'
    or (
      public.try_cast_uuid((storage.foldername(name))[1]) in (select public.edit_org_ids('inventory'))
      and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.member_org_ids_direct())
      and exists (
        select 1
          from public.inventory_counts c
         where c.id = public.try_cast_uuid((storage.foldername(name))[3])
           and c.organization_id = public.try_cast_uuid((storage.foldername(name))[1])
           and c.status in ('counting', 'review')
      )
    )
  );

commit;
