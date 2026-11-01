-- supabase/migrations/20261101040000_282_workshop_invoice_ai.sql
-- 282 — Мастерская: закупка из счёта с разбором ИИ.
--
-- Зачем: закупку вносят построчно руками — на счёт из восьми строк уходит десять минут и
-- ошибки в цифрах, а сам счёт нигде не лежит, и через год не ответить, откуда цена. Запрос
-- владельца (01.11): «загрузить счёт, ИИ разбирает, предлагает новую позицию или добавить к
-- существующей, заполняет поля, в том же окне закупка; человек проверяет и жмёт „Добавить“».
--
-- Решения (владелец, 01.11, после product-walkthrough — 5 находок уровня «миграция на проде»):
--  1. МАСТЕРСКАЯ НА company_id ГОЛОВНОЙ (246), таблица движений — workshop_movements. Всё
--     ниже — дословно по образцу 256 (оборудование), не по organization_id.
--  2. СТРОКА ФАЙЛА РОЖДАЕТСЯ ПРИ ПРОВЕДЕНИИ, не при загрузке. Пока человек не нажал
--     «Добавить всё», в базе ничего нет: разбор ИИ живёт в памяти окна, файл — в хранилище.
--     Закрыл окно — сервер убирает объект служебным ключом (как discardEquipmentUpload).
--     Поэтому таблица чисто append-only: ни UPDATE, ни правки метаданных задним числом.
--  3. ПРОВЕДЕНИЕ — ОДНА ТРАНЗАКЦИЯ workshop_book_invoice: либо весь счёт, либо ничего
--     (анти-цель «половина счёта проведена»); первая неверная строка — в тексте ошибки.
--  4. invoice_file_id ПЕРЕНОСИТСЯ правкой и восстановлением закупки (279/280 пересозданы):
--     у исправленной закупки счёт не теряется (анти-цель «счёт потерян после правки»).
--  5. ПУТЬ ПРИВЯЗАН К ФИРМЕ, ПАПКА ЗАКРЫТА от общего чтения (как 256): цену закупки по
--     прямому пути не увидит любой сотрудник; файл отдаётся временной ссылкой с сервера.
--  6. СОПОСТАВЛЕНИЕ строк с позициями — на сервере приложения, не в ИИ и не в базе: точный
--     артикул → к существующей, имя → предложение. База принимает уже решённое (item_id или
--     признак «новая»).
--
-- Отзыв прав: у новой таблицы отозваны UPDATE, DELETE, TRUNCATE (журнал). Таблица новая,
-- экранов, которые раньше её правили бы, нет — прохода по экранам отзыв не требует.
-- Модуль доступа: 'maintenance'.

begin;

-- ── 1. Журнал файлов счетов ──────────────────────────────────────────────────
create table public.workshop_invoice_files (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.organizations (id) on delete cascade,
  file_path text not null,
  file_name text not null default '' check (char_length(file_name) <= 200),
  mime_type text not null default '' check (char_length(mime_type) <= 100),
  size_bytes integer check (size_bytes is null or size_bytes >= 0),
  supplier text not null default '' check (char_length(supplier) <= 120),
  invoice_number text not null default '' check (char_length(invoice_number) <= 60),
  invoice_date date,
  net_total numeric(10, 2) check (net_total is null or net_total >= 0),
  vat_total numeric(10, 2) check (vat_total is null or vat_total >= 0),
  gross_total numeric(10, 2) check (gross_total is null or gross_total >= 0),
  currency text not null default 'EUR' check (char_length(currency) <= 8),
  ai_model text not null default '' check (char_length(ai_model) <= 80),
  -- Сырой разбор модели — для досье и разбора спорных случаев; не источник правды.
  ai_result jsonb,
  uploaded_by uuid not null references auth.users (id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint workshop_invoice_files_path_check check (
    char_length(file_path) <= 500
        -- Имя — ровно один непустой сегмент после папки счетов фирмы, не «.» и не «..».
        and file_path like company_id::text || '/workshop/invoices/_%'
        and position('/' in substr(file_path, char_length(company_id::text || '/workshop/invoices/') + 1)) = 0
        and substr(file_path, char_length(company_id::text || '/workshop/invoices/') + 1) not in ('.', '..')
  )
);

comment on table public.workshop_invoice_files is
  'Загруженные счета поставщиков мастерской (282): журнал, только дописывается. Строка рождается при проведении счёта, файл отдаётся временной ссылкой с сервера.';

create index workshop_invoice_files_company_idx
  on public.workshop_invoice_files (company_id, created_at desc);

create unique index workshop_invoice_files_path_key
  on public.workshop_invoice_files (file_path);

-- ── 2. Страж журнала ─────────────────────────────────────────────────────────
-- security definer: мастер из депо не член головной и её строку в organizations под своей
-- ролью не прочтёт (как workshop_equipment_file_integrity, 256).
create or replace function public.workshop_invoice_file_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'workshop_file_append_only' using errcode = '42501',
      detail = 'workshop_invoice_files только дописывается';
  end if;
  if not exists (select 1 from public.organizations where id = new.company_id and parent_id is null) then
    raise exception 'workshop_head_only' using errcode = '23514',
      detail = 'workshop_invoice_files.company_id: строки мастерской лежат на головной организации фирмы';
  end if;
  return new;
end;
$$;

comment on function public.workshop_invoice_file_integrity() is
  'Страж счетов мастерской (282): фирма — головная; UPDATE запрещён (журнал).';

revoke all on function public.workshop_invoice_file_integrity() from public, anon, authenticated;

create trigger workshop_invoice_file_integrity
before insert or update on public.workshop_invoice_files
for each row execute function public.workshop_invoice_file_integrity();

-- ── 3. RLS и права ───────────────────────────────────────────────────────────
alter table public.workshop_invoice_files enable row level security;

create policy "maintenance can read invoice files"
  on public.workshop_invoice_files for select to authenticated
  using (company_id in (select public.module_company_ids('maintenance')));

create policy "maintenance can insert invoice files"
  on public.workshop_invoice_files for insert to authenticated
  with check (
    company_id in (select public.edit_company_ids('maintenance'))
    and uploaded_by = public.verified_uid()
  );

-- Журнал: update/delete-политик нет намеренно, табличные права отозваны.
revoke update, delete, truncate on public.workshop_invoice_files from anon, authenticated;
revoke all on public.workshop_invoice_files from anon;

-- ── 4. Ссылка движения на счёт ───────────────────────────────────────────────
-- on delete restrict: удалить файл, на который ссылается приход, нельзя — досье не рвётся.
alter table public.workshop_movements
  add column invoice_file_id uuid references public.workshop_invoice_files (id) on delete restrict;

comment on column public.workshop_movements.invoice_file_id is
  '282: приход проведён из загруженного счёта — ссылка на файл; у ручных приходов пусто.';

-- ── 5. Хранилище: documents/<фирма>/workshop/invoices/<имя> ──────────────────
-- Definer: в подзапросе политики `name` спутался бы с колонками (как 256/241).
create or replace function public.workshop_invoice_uploadable(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  -- storage.foldername не включает имя файла (последний сегмент), поэтому для
  -- <фирма>/workshop/invoices/<имя> это ровно 3 папки [фирма, workshop, invoices].
  select coalesce(cardinality(storage.foldername(p_name)) = 3, false)
     and (storage.foldername(p_name))[2] = 'workshop'
     and (storage.foldername(p_name))[3] = 'invoices'
     and public.try_cast_uuid((storage.foldername(p_name))[1]) in (select public.edit_company_ids('maintenance'));
$$;

comment on function public.workshop_invoice_uploadable(text) is
  '282: путь documents/<фирма>/workshop/invoices/<имя> — фирма головная (edit_company_ids) и у человека право изменять мастерскую.';

revoke all on function public.workshop_invoice_uploadable(text) from public, anon, authenticated;
grant execute on function public.workshop_invoice_uploadable(text) to authenticated;

-- Проверка пути хранилища считает папками все сегменты, КРОМЕ последнего (имя файла), —
-- storage.foldername для <фирма>/workshop/invoices/<имя> даёт [фирма, workshop, invoices].

-- Разрешающая: мастер из депо не член головной, общая политика 008 его в папку не пускает.
drop policy if exists "workshop uploads invoice files" on storage.objects;
create policy "workshop uploads invoice files" on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and public.workshop_invoice_uploadable(name));

-- Ограничивающая 256 пускала в documents/<фирма>/workshop/* только пути оборудования —
-- пересоздаём, добавив счета. Иначе загрузка счёта молча отклонялась бы (находка № 2).
drop policy if exists "documents workshop uploads need maintenance edit" on storage.objects;
create policy "documents workshop uploads need maintenance edit" on storage.objects
  as restrictive
  for insert to authenticated
  with check (
    bucket_id <> 'documents'
    or (storage.foldername(name))[2] is distinct from 'workshop'
    or public.workshop_equipment_file_uploadable(name)
    or public.workshop_invoice_uploadable(name)
  );

-- Чтение (256 `org members read their files`) уже исключает папку workshop целиком — счета
-- под workshop/invoices туда попадают, читаются только серверной подписанной ссылкой. Удаление
-- админом (256) папку workshop тоже исключает — клиент файл не трёт, сирот убирает сервер.
-- Обе политики менять не нужно.

-- ── 6. Правка и восстановление закупки переносят ссылку на счёт (279/280) ─────
-- Тела 279/280 дословно + invoice_file_id у новой строки-прихода и у сторно: исправленная
-- или восстановленная закупка сохраняет связь со счётом (находка № 4).
create or replace function public.workshop_purchase_edit(p_old uuid, p_payload jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.workshop_movements;
  i public.workshop_items;
  v_uid uuid := public.verified_uid();
  v_date date;
  v_qty numeric;
  v_price numeric;
  v_supplier text;
  v_note text;
  v_adj boolean;
  v_new uuid;
  v_left numeric;
  v_q numeric;
  rec record;
  v_parts uuid[] := '{}';
  v_part uuid;
begin
  if v_uid is null then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  select * into o from public.workshop_movements where id = p_old for update;
  if o.id is null or o.kind <> 'in' or o.repair_part_id is not null
     or not (o.company_id in (select public.edit_company_ids('maintenance'))) then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.workshop_movements s where s.reverses_id = o.id)
     or exists (select 1 from public.workshop_movements n where n.replaces_id = o.id) then
    raise exception 'workshop_purchase_gone' using errcode = 'P0001';
  end if;
  select * into i from public.workshop_items where id = o.item_id;

  perform public.repair_json_keys(p_payload, array['occurred_on', 'quantity', 'unit_price', 'supplier', 'note', 'is_adjustment']);
  v_date := public.repair_json_date(p_payload, 'occurred_on');
  if v_date is null or v_date > public.repair_today(o.company_id) then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  v_qty := public.repair_in_amount(public.repair_json_number(p_payload, 'quantity'));
  if v_qty is null or v_qty <= 0 or (i.unit <> 'liter' and v_qty <> floor(v_qty)) then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  v_price := public.repair_in_amount(public.repair_json_number(p_payload, 'unit_price'));
  v_adj := coalesce(public.repair_json_bool(p_payload, 'is_adjustment'), false);
  v_supplier := case when v_adj then '' else coalesce(public.repair_json_text(p_payload, 'supplier', 120), '') end;
  v_note := coalesce(public.repair_json_text(p_payload, 'note', 500), '');

  -- Поставщик и заметка — на месте: ни количество, ни цена, ни очередь FIFO не меняются.
  if v_date = o.occurred_on and v_qty = o.quantity and v_price is not distinct from o.unit_price
     and v_adj = o.is_adjustment then
    update public.workshop_movements set supplier = v_supplier, note = v_note where id = o.id;
    return o.id;
  end if;

  perform pg_advisory_xact_lock(hashtext(o.item_id::text));
  perform set_config('kepwise.purchase_replace', 'on', true);

  insert into public.workshop_movements
    (company_id, item_id, kind, quantity, unit_price, occurred_on, note, reason, recorded_by,
     supplier, is_adjustment, replaces_id, invoice_file_id)
  values (o.company_id, o.item_id, 'in', v_qty, v_price, v_date, v_note, '', v_uid,
          v_supplier, v_adj, o.id, o.invoice_file_id)
  returning id into v_new;

  -- Перенос разборов: старые списания первыми, пока хватает нового количества; остальное —
  -- отвязано (return без take): их строки ремонта теряют цену до следующей закупки.
  v_left := v_qty;
  for rec in
    select t.movement_id, m.repair_part_id,
           sum(case when t.direction = 'take' then t.quantity else -t.quantity end) as net
      from public.workshop_lot_takes t
      join public.workshop_movements m on m.id = t.movement_id
     where t.lot_id = o.id and m.kind = 'out'
       and (m.repair_part_id is null or not exists (
             select 1 from public.workshop_movements b
              where b.repair_part_id = m.repair_part_id and b.kind = 'in'))
     group by t.movement_id, m.repair_part_id
    having sum(case when t.direction = 'take' then t.quantity else -t.quantity end) > 0
     order by min(t.created_at), t.movement_id
  loop
    insert into public.workshop_lot_takes (company_id, item_id, lot_id, movement_id, quantity, direction)
    values (o.company_id, o.item_id, o.id, rec.movement_id, rec.net, 'return');
    v_q := least(rec.net, greatest(v_left, 0));
    if v_q > 0 then
      insert into public.workshop_lot_takes (company_id, item_id, lot_id, movement_id, quantity, direction)
      values (o.company_id, o.item_id, v_new, rec.movement_id, v_q, 'take');
      v_left := v_left - v_q;
    end if;
    if rec.repair_part_id is not null then
      v_parts := array_append(v_parts, rec.repair_part_id);
    end if;
  end loop;

  -- Сторно старой: код причины, карточка печатает его на шести языках. Ссылку на счёт
  -- переносим и в сторно — для отчёта и досье (сторно тоже часть истории этого счёта).
  insert into public.workshop_movements
    (company_id, item_id, kind, quantity, unit_price, occurred_on, note, reason, recorded_by,
     supplier, is_adjustment, reverses_id, invoice_file_id)
  values (o.company_id, o.item_id, 'out', o.quantity, null, public.repair_today(o.company_id), '',
          'replaced', v_uid, '', false, o.id, o.invoice_file_id);

  perform set_config('kepwise.purchase_replace', 'off', true);

  foreach v_part in array v_parts loop
    perform public.workshop_part_reprice(v_part, true);
  end loop;
  -- Свободный остаток новой партии гасит непокрытое позиции.
  perform public.workshop_lot_cover(o.company_id, o.item_id, v_new);
  return v_new;
end;
$$;

revoke all on function public.workshop_purchase_edit(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.workshop_purchase_edit(uuid, jsonb) to authenticated;

create or replace function public.workshop_purchase_restore(p_old uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.workshop_movements;
  v_uid uuid := public.verified_uid();
  v_new uuid;
begin
  if v_uid is null then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  select * into o from public.workshop_movements where id = p_old for update;
  if o.id is null or o.kind <> 'in' or o.repair_part_id is not null
     or not (o.company_id in (select public.edit_company_ids('maintenance'))) then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  -- Восстанавливают только удалённую («Удалить», не правку) и ещё не восстановленную.
  if not exists (select 1 from public.workshop_movements s where s.reverses_id = o.id and s.reason <> 'replaced')
     or exists (select 1 from public.workshop_movements n where n.replaces_id = o.id) then
    raise exception 'workshop_purchase_gone' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.workshop_items i where i.id = o.item_id and i.archived_at is not null) then
    raise exception 'workshop_item_archived' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtext(o.item_id::text));
  insert into public.workshop_movements
    (company_id, item_id, kind, quantity, unit_price, occurred_on, note, reason, recorded_by,
     supplier, is_adjustment, replaces_id, invoice_file_id)
  values (o.company_id, o.item_id, 'in', o.quantity, o.unit_price, o.occurred_on, o.note, '', v_uid,
          o.supplier, o.is_adjustment, o.id, o.invoice_file_id)
  returning id into v_new;
  return v_new;
end;
$$;

revoke all on function public.workshop_purchase_restore(uuid) from public, anon, authenticated;
grant execute on function public.workshop_purchase_restore(uuid) to authenticated;

-- ── 7. Проведение счёта одной транзакцией ────────────────────────────────────
-- p_path   — путь уже загруженного файла в бакете documents.
-- p_header — {supplier, invoice_number, invoice_date, currency, net_total, vat_total,
--             gross_total, ai_model, ai_result}.
-- p_lines  — массив {mode:'new'|'existing', item_id?, name?, part_number?, unit?, category?,
--             quantity, unit_price?}. Сопоставление уже решено на сервере приложения.
-- Возвращает {file_id, booked, new_items}. Любая неверная строка → откат всей транзакции,
-- индекс в detail (анти-цель «половина счёта проведена»).
create or replace function public.workshop_book_invoice(p_path text, p_header jsonb, p_lines jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.verified_uid();
  v_company uuid;
  v_today date;
  v_date date;
  v_supplier text;
  v_file uuid;
  v_line jsonb;
  v_idx int := 0;
  v_mode text;
  v_item uuid;
  v_unit public.workshop_item_unit;
  v_cat public.workshop_item_category;
  v_qty numeric;
  v_price numeric;
  v_name text;
  v_pn text;
  v_booked int := 0;
  v_newitems int := 0;
begin
  if v_uid is null then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_header) is distinct from 'object' or jsonb_typeof(p_lines) is distinct from 'array' then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  -- Фирма — из пути файла (первый сегмент), и у человека должно быть право её мастерской.
  v_company := public.try_cast_uuid(split_part(p_path, '/', 1));
  if v_company is null or not (v_company in (select public.edit_company_ids('maintenance'))) then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  if not public.workshop_invoice_uploadable(p_path) then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  v_today := public.repair_today(v_company);
  v_date := public.repair_json_date(p_header, 'invoice_date');
  if v_date is not null and v_date > v_today then
    raise exception 'repair_invalid_payload' using errcode = 'P0001',
      detail = 'invoice_date in future';
  end if;
  v_supplier := coalesce(public.repair_json_text(p_header, 'supplier', 120), '');

  -- Строка файла рождается здесь (append-only): до проведения в базе её не было.
  insert into public.workshop_invoice_files
    (company_id, file_path, file_name, mime_type, size_bytes, supplier, invoice_number,
     invoice_date, net_total, vat_total, gross_total, currency, ai_model, ai_result, uploaded_by)
  values (
    v_company, p_path,
    coalesce(public.repair_json_text(p_header, 'file_name', 200), ''),
    coalesce(public.repair_json_text(p_header, 'mime_type', 100), ''),
    public.repair_json_number(p_header, 'size_bytes')::int,
    v_supplier,
    coalesce(public.repair_json_text(p_header, 'invoice_number', 60), ''),
    v_date,
    public.repair_json_number(p_header, 'net_total'),
    public.repair_json_number(p_header, 'vat_total'),
    public.repair_json_number(p_header, 'gross_total'),
    coalesce(nullif(public.repair_json_text(p_header, 'currency', 8), ''), 'EUR'),
    coalesce(public.repair_json_text(p_header, 'ai_model', 80), ''),
    p_header -> 'ai_result',
    v_uid
  )
  returning id into v_file;

  for v_line in select * from jsonb_array_elements(p_lines)
  loop
    v_idx := v_idx + 1;
    v_qty := public.repair_in_amount(public.repair_json_number(v_line, 'quantity'));
    v_price := public.repair_in_amount(public.repair_json_number(v_line, 'unit_price'));
    v_mode := coalesce(public.repair_json_text(v_line, 'mode', 16), '');
    if v_qty is null or v_qty <= 0 then
      raise exception 'repair_invalid_payload' using errcode = 'P0001', detail = 'line ' || v_idx || ': quantity';
    end if;

    if v_mode = 'existing' then
      v_item := public.try_cast_uuid(public.repair_json_text(v_line, 'item_id', 64));
      select unit into v_unit from public.workshop_items
       where id = v_item and company_id = v_company and archived_at is null;
      if v_unit is null then
        raise exception 'repair_invalid_payload' using errcode = 'P0001', detail = 'line ' || v_idx || ': item';
      end if;
    elsif v_mode = 'new' then
      v_name := coalesce(public.repair_json_text(v_line, 'name', 200), '');
      if char_length(trim(v_name)) = 0 then
        raise exception 'repair_invalid_payload' using errcode = 'P0001', detail = 'line ' || v_idx || ': name';
      end if;
      v_unit := coalesce(public.repair_json_text(v_line, 'unit', 16), 'pcs')::public.workshop_item_unit;
      v_cat := coalesce(public.repair_json_text(v_line, 'category', 24), 'other')::public.workshop_item_category;
      v_pn := coalesce(public.repair_json_text(v_line, 'part_number', 120), '');
      insert into public.workshop_items (company_id, name, category, part_number, unit)
      values (v_company, trim(v_name), v_cat, v_pn, v_unit)
      returning id into v_item;
      v_newitems := v_newitems + 1;
    else
      raise exception 'repair_invalid_payload' using errcode = 'P0001', detail = 'line ' || v_idx || ': mode';
    end if;

    -- Штуки и комплекты — только целые (как ручная закупка).
    if v_unit <> 'liter' and v_qty <> floor(v_qty) then
      raise exception 'repair_invalid_payload' using errcode = 'P0001', detail = 'line ' || v_idx || ': qty_whole';
    end if;

    -- Приход; FIFO-разбор поднимает триггер workshop_movements_lot_allocate (279).
    insert into public.workshop_movements
      (company_id, item_id, kind, quantity, unit_price, occurred_on, note, reason, recorded_by,
       supplier, is_adjustment, invoice_file_id)
    values (v_company, v_item, 'in', v_qty, v_price, coalesce(v_date, v_today), '', '', v_uid,
            v_supplier, false, v_file);
    v_booked := v_booked + 1;
  end loop;

  if v_booked = 0 then
    raise exception 'repair_invalid_payload' using errcode = 'P0001', detail = 'no lines';
  end if;

  return jsonb_build_object('file_id', v_file, 'booked', v_booked, 'new_items', v_newitems);
end;
$$;

comment on function public.workshop_book_invoice(text, jsonb, jsonb) is
  '282: провести счёт одной транзакцией — строка файла, новые позиции, приходы со ссылкой на счёт; FIFO разбирает триггер. Всё или ничего.';

revoke all on function public.workshop_book_invoice(text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.workshop_book_invoice(text, jsonb, jsonb) to authenticated;

commit;

-- Проверка (после применения в облаке) — в каждой колонке ожидаемое значение справа:
-- select
--   (select count(*) from pg_policies where tablename = 'workshop_invoice_files') as pol,          -- 2
--   (select count(*) from information_schema.columns
--      where table_name = 'workshop_movements' and column_name = 'invoice_file_id') as mov_col,     -- 1
--   (select count(*) from pg_proc where proname = 'workshop_book_invoice') as book_fn,              -- 1
--   (select count(*) from pg_proc where proname = 'workshop_invoice_uploadable') as upl_fn,         -- 1
--   (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
--      and policyname = 'workshop uploads invoice files') as stor_pol,                              -- 1
--   (select relrowsecurity from pg_class where relname = 'workshop_invoice_files') as rls;          -- t
