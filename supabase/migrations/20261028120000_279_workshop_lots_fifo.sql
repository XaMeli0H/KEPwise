-- supabase/migrations/20261028120000_279_workshop_lots_fifo.sql
-- 279. Мастерская: партии на складе («сначала старые»), стоимость склада по закупкам,
--      правка и удаление закупки, пересчёт истории.
--
-- Заказ владельца 28.10: «динамика цен должна учитываться, а не всё по одной цене»;
-- «программа сама берёт старую партию, когда старая заканчивается — за ней новая»; «те
-- позиции, что есть, тоже выровняем». Спек — docs/superpowers/specs/2026-10-28-workshop-fifo-lots-design.md
-- (прогулка и проверка строителя пройдены 28.10, их находки лежат в этой схеме).
--
-- Зачем: до 279 стоимость склада = остаток × ПОСЛЕДНЯЯ цена закупки, и списание в ремонт
-- шло по ней же (252). Купили 10 л по 2,50 и 6 л по 3,00 — остаток 16 л «стоил» 48 €, хотя
-- заплатили 43; у владельца склад (3 170 €) вышел дороже всех закупок за год (2 735 €).
--
-- Решения:
--  1. ПАРТИЯ — сама строка прихода без ремонта (kind = 'in', repair_part_id is null): закупка,
--     начальный остаток, корректировка. Отдельной таблицы партий нет (как у закупок 252).
--  2. РАЗБОР хранится: workshop_lot_takes — «из партии lot_id движением movement_id ушло
--     quantity» (direction = 'take') или «вернулось» ('return'). Append-only, пишет только база
--     (триггер и функции security definer); клиенту — только чтение своей фирмы. Хранить, а не
--     считать на лету: цена ремонта не должна меняться задним числом от закупки с более ранней
--     датой или от отмены прихода.
--  3. FIFO: расход берёт из партий с остатком по occurred_on, created_at, id — старая до конца,
--     потом следующая. Партии по дате расхода НЕ фильтруются: работа, записанная задним числом,
--     берёт из того, что лежит на складе сейчас (иначе начальный остаток, заведённый «сегодня»,
--     оставил бы весь внесённый задним числом сентябрь непокрытым).
--  4. ЦЕНА СТРОКИ РЕМОНТА (repair_parts) = по партиям: line_total — точная сумма, unit_price —
--     округлённая (показ), price_known — только когда всё количество покрыто партиями с ценой.
--     Одна функция workshop_part_reprice. Ручная цена (repair_set_part_price) помечается
--     price_manual и больше не трогается ни покрытием, ни правкой, ни удалением партии.
--  5. НЕПОКРЫТОЕ (остаток был в минусе): часть списания без партии; price_known = false.
--     СЛЕДУЮЩИЙ ПРИХОД СНАЧАЛА ГАСИТ НЕПОКРЫТОЕ (старые списания первыми, по created_at), и
--     только остаток становится остатком партии; покрытая строка получает цену (у завершённого
--     ремонта — done/edited в журнале этапов). Инвариант по позиции:
--     Σ остатков партий − непокрытое = остаток по журналу; непокрытое > 0 ⇔ остаток < 0.
--  6. ВОЗВРАТ ИЗ РЕМОНТА возвращает в те же партии нетто по партии (take − return) — после
--     правки закупки у строки есть take(старая), return(старая), take(новая).
--  7. УДАЛЕНИЕ ЗАКУПКИ (сторно 252, снаружи «Удалить») ОТВЯЗЫВАЕТ списания: return-строки на
--     партию, строки ремонта теряют цену (price_known = false) до верной закупки. Запрет был
--     бы тупиком: у завершённого ремонта «убрать запчасть» закрыто (253), у ремонта на
--     архивной машине шага назад нет. Подтверждение предупреждает заранее (экран).
--  8. ПРАВКА ЗАКУПКИ — workshop_purchase_edit: поставщик и заметка правятся на месте (не
--     количество и не цена, аудиту не нужны, новая строка сдвигала бы партию в FIFO среди
--     однодневных); дата, количество, цена, вид — сторно старой + новая строка с replaces_id,
--     разборы переносятся (return на старую, take на новую), ремонты пересчитываются, в том
--     числе завершённые (опечатка в цене чинится везде). Под флагом транзакции
--     kepwise.purchase_replace = 'on' сторно не отвязывает (перенос уже сделан) и новая партия
--     не гасит непокрытое (это делается после переноса явно). Причина сторно — код 'replaced'.
--  9. ИСТОРИЯ ПРОИГРЫВАЕТСЯ по created_at, id (порядок, в котором строки появлялись, — так же
--     разобрал бы живой триггер), тем же кодом workshop_lot_allocate под флагом
--     kepwise.lot_backfill = 'on' (триггер молчит, пересчёт отложен). Пересчёт строк ремонта —
--     по ИТОГУ: полностью покрытые партиями с ценой получают цену партий; непокрытые и ручные
--     сохраняют нынешние значения (нынешнюю цену, которую владелец видел, миграция не обнуляет).
--     price_manual задним числом: строка со склада с price_known, чей расход в журнале без цены
--     (цены из прихода не было — дописали руками).
-- 10. Витрины: ai.stock — stock_value по партиям, + unpriced_stock; ai.stock_lots — партии;
--     ai.repairs — parts_cost по line_total.
--
-- 11. Известное ограничение: приход гасит только расходы, записанные СТРОГО раньше него
--     (created_at <). Приход и расход, вставленные одной транзакцией расходом раньше
--     (пакетный импорт), оставят расход непокрытым до следующего прихода; живые одиночные
--     вставки из UI этого не делают.
-- 12. Строка расхода в журнале не правится (ни при покрытии, ни при ручной цене): журнал
--     только дописывается, состав и цена списания хранятся в разборах и repair_parts.
--     Повторный запуск миграции — отказ (workshop_lot_takes уже есть).
--
-- Политики и табличные права workshop_movements и repair_parts не меняются. Отзывов прав у
-- существующих таблиц нет. Модуль доступа: 'maintenance'. RLS-паттерн как 246 (company_id).

begin;

do $$
begin
  if not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'repair_part_put_stock')
     or not exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'workshop_movements' and column_name = 'reverses_id')
     or to_regclass('ai.stock') is null then
    raise exception 'migration_279_needs_252';
  end if;
  -- Повторный запуск проиграл бы журнал второй раз (разборы удвоились бы без ошибки).
  if to_regclass('public.workshop_lot_takes') is not null then
    raise exception 'migration_279_already_applied';
  end if;
end;
$$;

-- ── 1. Колонки ───────────────────────────────────────────────────────────────
alter table public.workshop_movements
  add column if not exists replaces_id uuid references public.workshop_movements (id) on delete restrict;

comment on column public.workshop_movements.replaces_id is
  'Правка закупки (279): эта строка заменяет приход replaces_id (у него есть сторно с reason = replaced). Разборы перенесены.';

alter table public.workshop_movements drop constraint if exists workshop_movements_replaces_check;
alter table public.workshop_movements
  add constraint workshop_movements_replaces_check
    check (replaces_id is null or (kind = 'in' and repair_part_id is null and replaces_id <> id));

-- Один приход заменяется один раз.
create unique index if not exists workshop_movements_replaces_key
  on public.workshop_movements (replaces_id)
  where replaces_id is not null;

alter table public.repair_parts
  add column if not exists line_total numeric(10,2) not null default 0
    constraint repair_parts_line_total_check check (line_total >= 0),
  add column if not exists price_manual boolean not null default false;

comment on column public.repair_parts.line_total is
  'Сумма строки (279): точная по партиям у запчасти со склада, quantity × unit_price у разовой покупки и ручной цены. Экраны, досье, выгрузка и ассистент складывают её.';
comment on column public.repair_parts.price_manual is
  'Цена дописана человеком (repair_set_part_price, 279): покрытие, правка и удаление партии её не трогают.';

-- ── 2. Разборы ───────────────────────────────────────────────────────────────
create table if not exists public.workshop_lot_takes (
  id uuid primary key default gen_random_uuid(),
  -- Фирма-владелец: головная организация, как у всей мастерской (246).
  company_id uuid not null references public.organizations (id) on delete cascade,
  item_id uuid not null references public.workshop_items (id) on delete cascade,
  -- Партия — приход без ремонта.
  lot_id uuid not null references public.workshop_movements (id) on delete cascade,
  -- Движение, которое из партии взяло (расход, сторно) или в неё вернуло (возврат из ремонта).
  movement_id uuid not null references public.workshop_movements (id) on delete cascade,
  quantity numeric(10,2) not null check (quantity > 0),
  direction text not null check (direction in ('take', 'return')),
  created_at timestamptz not null default now()
);

comment on table public.workshop_lot_takes is
  'Разбор склада по партиям (279): из какой партии сколько ушло каждым движением. Append-only; пишет только база.';

create index if not exists workshop_lot_takes_company_item_idx on public.workshop_lot_takes (company_id, item_id);
create index if not exists workshop_lot_takes_lot_idx on public.workshop_lot_takes (lot_id);
create index if not exists workshop_lot_takes_movement_idx on public.workshop_lot_takes (movement_id);

alter table public.workshop_lot_takes enable row level security;

drop policy if exists "maintenance can read lot takes" on public.workshop_lot_takes;
create policy "maintenance can read lot takes"
  on public.workshop_lot_takes for select to authenticated
  using (company_id in (select public.module_company_ids('maintenance')));
-- insert/update/delete-политик нет намеренно: разбор пишет только база.

revoke all on public.workshop_lot_takes from public, anon, authenticated;
grant select on public.workshop_lot_takes to authenticated;

-- ── 3. Остаток партии и сумма строки ────────────────────────────────────────
-- quantity партии − Σ take + Σ return.
create or replace function public.workshop_lot_remaining(p_lot uuid)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select m.quantity - coalesce((
           select sum(case when t.direction = 'take' then t.quantity else -t.quantity end)
             from public.workshop_lot_takes t where t.lot_id = m.id), 0)
    from public.workshop_movements m
   where m.id = p_lot;
$$;

revoke all on function public.workshop_lot_remaining(uuid) from public, anon, authenticated;
-- Витрины ai.stock / ai.stock_lots зовут её правами читателя вью — ассистенту нужен execute.
grant execute on function public.workshop_lot_remaining(uuid) to ai_reader;

-- Сумма строки запчасти, когда её не задаёт разбор: разовая покупка, ручная цена, прямая
-- вставка (демо-сид). Строку со склада без ручной цены считает workshop_part_reprice.
create or replace function public.repair_parts_line_total()
returns trigger
language plpgsql
as $$
begin
  if new.source = 'one_off' or new.price_manual
     or (tg_op = 'INSERT' and new.line_total = 0 and new.price_known) then
    new.line_total := round(new.quantity * new.unit_price, 2);
  end if;
  return new;
end;
$$;

drop trigger if exists repair_parts_line_total on public.repair_parts;
create trigger repair_parts_line_total
before insert or update of quantity, unit_price, price_manual on public.repair_parts
for each row execute function public.repair_parts_line_total();

-- ── 4. Цена строки ремонта по партиям ───────────────────────────────────────
-- Нетто по партиям расхода этой запчасти → известна только при полном покрытии партиями с
-- ценой. p_log — писать done/edited завершённому ремонту при изменении. p_keep_unknown —
-- режим проигрыша истории: «неизвестно» нынешние значения не трогает.
create or replace function public.workshop_part_reprice(p_part uuid, p_log boolean, p_keep_unknown boolean default false)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.repair_parts;
  r public.repairs;
  v_covered numeric := 0;
  v_sum numeric := 0;
  v_all_priced boolean := true;
  v_known boolean;
  v_unit numeric;
  v_total numeric;
begin
  select * into p from public.repair_parts where id = p_part for update;
  if p.id is null or p.source <> 'stock' or p.removed_at is not null or p.price_manual then
    return;
  end if;
  select coalesce(sum(n.net), 0),
         coalesce(sum(n.net * n.unit_price), 0),
         coalesce(bool_and(n.unit_price is not null), true)
    into v_covered, v_sum, v_all_priced
    from (
      select t.lot_id, l.unit_price,
             sum(case when t.direction = 'take' then t.quantity else -t.quantity end) as net
        from public.workshop_lot_takes t
        join public.workshop_movements o on o.id = t.movement_id
        join public.workshop_movements l on l.id = t.lot_id
       where o.repair_part_id = p.id and o.kind = 'out'
       group by t.lot_id, l.unit_price
      having sum(case when t.direction = 'take' then t.quantity else -t.quantity end) > 0
    ) n;
  v_known := v_covered = p.quantity and v_all_priced;
  if v_known then
    v_total := round(v_sum, 2);
    v_unit := round(v_total / p.quantity, 2);
  else
    if p_keep_unknown then
      return;
    end if;
    v_total := 0;
    v_unit := 0;
  end if;
  if (p.unit_price, p.line_total, p.price_known) is distinct from (v_unit, v_total, v_known) then
    update public.repair_parts
       set unit_price = v_unit, line_total = v_total, price_known = v_known
     where id = p.id;
    -- Строку расхода в журнале не трогаем: журнал только дописывается, состав по партиям
    -- хранят разборы. Журнал этапов пишется только от имени человека (actor_id not null):
    -- служебная вставка прихода не должна падать на покрытии.
    if p_log and public.verified_uid() is not null then
      select * into r from public.repairs where id = p.repair_id;
      if r.id is not null and r.status = 'done' then
        perform public.repair_log_stage(r, 'done', 'edited');
      end if;
    end if;
  end if;
end;
$$;

revoke all on function public.workshop_part_reprice(uuid, boolean, boolean) from public, anon, authenticated;

-- ── 5. Разбор движения ───────────────────────────────────────────────────────
-- Новая партия гасит непокрытые списания позиции (старые первыми) остатком партии.
create or replace function public.workshop_lot_cover(p_company uuid, p_item uuid, p_lot uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_left numeric := public.workshop_lot_remaining(p_lot);
  v_lot_at timestamptz;
  rec record;
  v_q numeric;
  v_parts uuid[] := '{}';
  v_part uuid;
  v_backfill boolean := coalesce(current_setting('kepwise.lot_backfill', true), '') = 'on';
begin
  if v_left is null or v_left <= 0 then
    return;
  end if;
  select l.created_at into v_lot_at from public.workshop_movements l where l.id = p_lot;
  for rec in
    select o.id, o.repair_part_id,
           o.quantity - coalesce((
             select sum(case when t.direction = 'take' then t.quantity else -t.quantity end)
               from public.workshop_lot_takes t where t.movement_id = o.id), 0) as uncovered
      from public.workshop_movements o
     where o.company_id = p_company and o.item_id = p_item
       and o.kind = 'out' and o.reverses_id is null
       -- Только расходы, записанные РАНЬШЕ партии: более поздние (в проигрыше истории и в
       -- пакетной вставке «приход + расход» одним statement) ещё не разобраны и разберутся
       -- сами по FIFO — иначе один расход брался бы дважды (находка slice-check 28.10).
       and o.created_at < v_lot_at
       -- Запчасть, уже возвращённая из ремонта, долга не держит.
       and (o.repair_part_id is null or not exists (
             select 1 from public.workshop_movements b
              where b.repair_part_id = o.repair_part_id and b.kind = 'in'))
     order by o.created_at, o.id
  loop
    exit when v_left <= 0;
    if rec.uncovered <= 0 then
      continue;
    end if;
    v_q := least(rec.uncovered, v_left);
    insert into public.workshop_lot_takes (company_id, item_id, lot_id, movement_id, quantity, direction)
    values (p_company, p_item, p_lot, rec.id, v_q, 'take');
    v_left := v_left - v_q;
    if rec.repair_part_id is not null then
      v_parts := array_append(v_parts, rec.repair_part_id);
    end if;
  end loop;
  if not v_backfill then
    foreach v_part in array v_parts loop
      perform public.workshop_part_reprice(v_part, true);
    end loop;
  end if;
end;
$$;

revoke all on function public.workshop_lot_cover(uuid, uuid, uuid) from public, anon, authenticated;

create or replace function public.workshop_lot_allocate(p_movement uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  m public.workshop_movements;
  rec record;
  v_left numeric;
  v_q numeric;
  v_parts uuid[] := '{}';
  v_part uuid;
  v_replace boolean := coalesce(current_setting('kepwise.purchase_replace', true), '') = 'on';
  v_backfill boolean := coalesce(current_setting('kepwise.lot_backfill', true), '') = 'on';
begin
  select * into m from public.workshop_movements where id = p_movement;
  if m.id is null then
    return;
  end if;
  -- Два списания одной позиции не разберут одну штуку дважды.
  perform pg_advisory_xact_lock(hashtext(m.item_id::text));

  if m.kind = 'out' and m.reverses_id is not null then
    -- Удаление закупки: списания из неё отвязываются (кроме правки — перенос уже сделан).
    if not v_replace then
      for rec in
        select t.movement_id, o.repair_part_id,
               sum(case when t.direction = 'take' then t.quantity else -t.quantity end) as net
          from public.workshop_lot_takes t
          join public.workshop_movements o on o.id = t.movement_id
         where t.lot_id = m.reverses_id and o.kind = 'out'
           -- Запчасть, уже вернувшаяся из ремонта, партию не держит: её возврат записан на
           -- возвратный приход, нетто расхода здесь не показало бы этого.
           and (o.repair_part_id is null or not exists (
                 select 1 from public.workshop_movements b
                  where b.repair_part_id = o.repair_part_id and b.kind = 'in'))
         group by t.movement_id, o.repair_part_id
        having sum(case when t.direction = 'take' then t.quantity else -t.quantity end) > 0
      loop
        insert into public.workshop_lot_takes (company_id, item_id, lot_id, movement_id, quantity, direction)
        values (m.company_id, m.item_id, m.reverses_id, rec.movement_id, rec.net, 'return');
        if rec.repair_part_id is not null then
          v_parts := array_append(v_parts, rec.repair_part_id);
        end if;
      end loop;
    end if;
    v_left := public.workshop_lot_remaining(m.reverses_id);
    v_q := least(coalesce(v_left, 0), m.quantity);
    if v_q > 0 then
      insert into public.workshop_lot_takes (company_id, item_id, lot_id, movement_id, quantity, direction)
      values (m.company_id, m.item_id, m.reverses_id, m.id, v_q, 'take');
    end if;

  elsif m.kind = 'out' then
    -- Расход: сначала старые партии. Берём только то, что ещё не разобрано (повторный
    -- вызов или покрытие прихода раньше — второй раз не списываем).
    v_left := m.quantity - coalesce((
      select sum(case when t.direction = 'take' then t.quantity else -t.quantity end)
        from public.workshop_lot_takes t where t.movement_id = m.id), 0);
    for rec in
      select l.id, public.workshop_lot_remaining(l.id) as remaining
        from public.workshop_movements l
       where l.company_id = m.company_id and l.item_id = m.item_id
         and l.kind = 'in' and l.repair_part_id is null
       order by l.occurred_on, l.created_at, l.id
    loop
      exit when v_left <= 0;
      if rec.remaining is null or rec.remaining <= 0 then
        continue;
      end if;
      v_q := least(rec.remaining, v_left);
      insert into public.workshop_lot_takes (company_id, item_id, lot_id, movement_id, quantity, direction)
      values (m.company_id, m.item_id, rec.id, m.id, v_q, 'take');
      v_left := v_left - v_q;
    end loop;

  elsif m.kind = 'in' and m.repair_part_id is not null then
    -- Возврат из ремонта: в те же партии, нетто по партии.
    v_left := m.quantity;
    for rec in
      select t.lot_id,
             sum(case when t.direction = 'take' then t.quantity else -t.quantity end) as net
        from public.workshop_lot_takes t
        join public.workshop_movements o on o.id = t.movement_id
       where o.repair_part_id = m.repair_part_id and o.kind = 'out'
       group by t.lot_id
      having sum(case when t.direction = 'take' then t.quantity else -t.quantity end) > 0
       order by min(t.created_at)
    loop
      exit when v_left <= 0;
      v_q := least(rec.net, v_left);
      insert into public.workshop_lot_takes (company_id, item_id, lot_id, movement_id, quantity, direction)
      values (m.company_id, m.item_id, rec.lot_id, m.id, v_q, 'return');
      v_left := v_left - v_q;
    end loop;

  elsif m.kind = 'in' and not v_replace then
    -- Новая партия: сначала гасит непокрытое, остальное — её остаток.
    perform public.workshop_lot_cover(m.company_id, m.item_id, m.id);
  end if;

  if not v_backfill then
    foreach v_part in array v_parts loop
      perform public.workshop_part_reprice(v_part, true);
    end loop;
  end if;
end;
$$;

revoke all on function public.workshop_lot_allocate(uuid) from public, anon, authenticated;

create or replace function public.workshop_lot_allocate_trigger()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(current_setting('kepwise.lot_backfill', true), '') <> 'on' then
    perform public.workshop_lot_allocate(new.id);
  end if;
  return null;
end;
$$;

revoke all on function public.workshop_lot_allocate_trigger() from public, anon, authenticated;

drop trigger if exists workshop_movements_lot_allocate on public.workshop_movements;
create trigger workshop_movements_lot_allocate
after insert on public.workshop_movements
for each row execute function public.workshop_lot_allocate_trigger();

-- Страж замены: цель — приход без ремонта той же фирмы и позиции; замена идёт внутри
-- workshop_purchase_edit (флаг) или у цели уже есть сторно.
create or replace function public.workshop_movement_replace_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  t record;
begin
  if tg_op = 'UPDATE' then
    if new.replaces_id is distinct from old.replaces_id then
      raise exception 'workshop_replace_invalid' using errcode = '23514',
        detail = 'workshop_movements.replaces_id не меняется: журнал только дописывается';
    end if;
    return new;
  end if;
  if new.replaces_id is null then
    return new;
  end if;
  select m.company_id, m.item_id, m.kind, m.repair_part_id into t
    from public.workshop_movements m where m.id = new.replaces_id;
  if not found
     or t.company_id is distinct from new.company_id
     or t.item_id is distinct from new.item_id
     or t.kind <> 'in' or t.repair_part_id is not null then
    raise exception 'workshop_replace_invalid' using errcode = '23514',
      detail = 'замена относится к приходу без ремонта той же фирмы и позиции';
  end if;
  if coalesce(current_setting('kepwise.purchase_replace', true), '') <> 'on'
     and not exists (select 1 from public.workshop_movements s where s.reverses_id = new.replaces_id) then
    raise exception 'workshop_replace_invalid' using errcode = '23514',
      detail = 'замена без сторно заменяемого прихода';
  end if;
  return new;
end;
$$;

revoke all on function public.workshop_movement_replace_integrity() from public, anon, authenticated;

drop trigger if exists workshop_movement_replace_integrity on public.workshop_movements;
create trigger workshop_movement_replace_integrity
before insert or update of replaces_id on public.workshop_movements
for each row execute function public.workshop_movement_replace_integrity();

-- ── 6. Списание в ремонт и ручная цена ──────────────────────────────────────
-- Тело из 252: цену теперь даёт разбор, а не «последняя цена».
create or replace function public.repair_part_put_stock(p_repair uuid, p_item uuid, p_quantity numeric)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.repairs;
  i public.workshop_items;
  v_qty numeric := public.repair_in_amount(p_quantity);
  v_part uuid;
begin
  select * into r from public.repairs where id = p_repair;
  if v_qty is null or v_qty <= 0 then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  select * into i from public.workshop_items where id = p_item and company_id = r.company_id;
  if i.id is null then
    raise exception 'repair_cross_company' using errcode = 'P0001';
  end if;
  -- Порядок замков: позиция (advisory) → запчасть; так же идут правка закупки и разбор.
  perform pg_advisory_xact_lock(hashtext(i.id::text));
  insert into public.repair_parts
    (organization_id, repair_id, source, item_id, name, part_number, quantity, unit,
     unit_price, price_known, line_total, created_by)
  values (r.organization_id, r.id, 'stock', i.id, i.name, i.part_number, v_qty, i.unit,
          0, false, 0, public.verified_uid())
  returning id into v_part;
  insert into public.workshop_movements
    (company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by, repair_part_id)
  values (r.company_id, i.id, 'out', v_qty, null,
          case when r.status = 'done' then r.occurred_on else public.repair_today(r.organization_id) end,
          public.verified_uid(), v_part);
  perform public.workshop_part_reprice(v_part, false);
  return v_part;
end;
$$;

revoke all on function public.repair_part_put_stock(uuid, uuid, numeric) from public, anon, authenticated;

-- Тело из 253 + price_manual и line_total.
create or replace function public.repair_set_part_price(p_part uuid, p_unit_price numeric)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.repairs;
  v_repair uuid;
  p public.repair_parts;
  v_price numeric;
begin
  select rp.repair_id into v_repair from public.repair_parts rp where rp.id = p_part;
  r := public.repair_for_write(v_repair);
  select * into p from public.repair_parts rp where rp.id = p_part and rp.repair_id = r.id for update;
  if p.id is null then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  if p.removed_at is not null then
    raise exception 'repair_part_removed' using errcode = 'P0001';
  end if;
  if p.price_known then
    raise exception 'repair_price_already_known' using errcode = 'P0001';
  end if;
  if r.status = 'cancelled' then
    raise exception 'repair_wrong_stage' using errcode = 'P0001';
  end if;
  if p_unit_price is null then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  v_price := public.repair_in_amount(p_unit_price);
  update public.repair_parts
     set unit_price = v_price, price_known = true, price_manual = true,
         line_total = round(p.quantity * v_price, 2)
   where id = p.id;
  if r.status = 'done' then
    perform public.repair_log_stage(r, 'done', 'edited');
  end if;
end;
$$;

revoke all on function public.repair_set_part_price(uuid, numeric) from public, anon, authenticated;
grant execute on function public.repair_set_part_price(uuid, numeric) to authenticated;

-- Возврат из ремонта (тело из 248) — замок позиции до замка запчасти: правка закупки и
-- разбор берут их в этом порядке, иначе «убрать запчасть» и «изменить закупку» одной позиции
-- в один момент могли бы взаимно заблокироваться (40P01).
create or replace function public.repair_part_take_back(p_part uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.repair_parts;
  v_item uuid;
begin
  select rp.item_id into v_item from public.repair_parts rp where rp.id = p_part;
  if v_item is not null then
    perform pg_advisory_xact_lock(hashtext(v_item::text));
  end if;
  select * into p from public.repair_parts where id = p_part for update;
  if p.id is null or p.removed_at is not null then
    return;
  end if;
  if p.source = 'stock' then
    insert into public.workshop_movements
      (company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by, repair_part_id)
    values (p.company_id, p.item_id, 'in', p.quantity,
            case when p.price_known then p.unit_price end,
            public.repair_today(p.organization_id), public.verified_uid(), p.id);
  end if;
  update public.repair_parts set removed_at = now(), removed_by = public.verified_uid() where id = p.id;
end;
$$;

revoke all on function public.repair_part_take_back(uuid) from public, anon, authenticated;

-- Тело из 253 + замок позиции после замка ремонта (см. repair_part_take_back).
create or replace function public.repair_remove_part(p_part uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.repairs;
  v_repair uuid;
  v_item uuid;
  v_removed timestamptz;
begin
  select rp.repair_id, rp.item_id into v_repair, v_item from public.repair_parts rp where rp.id = p_part;
  -- Порядок замков как у repair_add_stock_part и repair_cancel: ремонт → позиция → запчасть.
  r := public.repair_for_write(v_repair);
  if v_item is not null then
    perform pg_advisory_xact_lock(hashtext(v_item::text));
  end if;
  select rp.removed_at into v_removed
    from public.repair_parts rp where rp.id = p_part and rp.repair_id = r.id for update;
  if not found then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  if v_removed is not null then
    raise exception 'repair_part_removed' using errcode = 'P0001';
  end if;
  if r.status = 'done' and r.kind = 'repair' then
    raise exception 'repair_done_closed' using errcode = 'P0001';
  end if;
  if r.status = 'cancelled' then
    raise exception 'repair_wrong_stage' using errcode = 'P0001';
  end if;
  perform public.repair_part_take_back(p_part);
end;
$$;

revoke all on function public.repair_remove_part(uuid) from public, anon, authenticated;
grant execute on function public.repair_remove_part(uuid) to authenticated;

-- ── 7. Правка закупки ────────────────────────────────────────────────────────
-- payload: occurred_on, quantity, unit_price (null — не указана), supplier, note, is_adjustment.
-- Возвращает id действующей строки: старой (правка на месте) или новой (замена).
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
     supplier, is_adjustment, replaces_id)
  values (o.company_id, o.item_id, 'in', v_qty, v_price, v_date, v_note, '', v_uid,
          v_supplier, v_adj, o.id)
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

  -- Сторно старой: код причины, карточка печатает его на шести языках.
  insert into public.workshop_movements
    (company_id, item_id, kind, quantity, unit_price, occurred_on, note, reason, recorded_by,
     supplier, is_adjustment, reverses_id)
  values (o.company_id, o.item_id, 'out', o.quantity, null, public.repair_today(o.company_id), '',
          'replaced', v_uid, '', false, o.id);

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

-- ── 8. Витрины ассистента ────────────────────────────────────────────────────
-- ai.stock: тело из 252, stock_value — по партиям; новая колонка unpriced_stock последней.
create or replace view ai.stock with (security_barrier = true) as
with org as materialized (
  select coalesce(o.parent_id, o.id) as company_id
    from public.organizations o
   where o.id = ai.require_org('maintenance')
)
select
  i.name,
  i.category::text as category,
  i.unit::text as unit,
  i.part_number,
  i.min_quantity,
  coalesce(mv.stock, 0) as stock,
  (i.min_quantity > 0 and coalesce(mv.stock, 0) < i.min_quantity) as below_minimum,
  coalesce(mv.stock, 0) < 0 as negative_stock,
  lp.last_price,
  -- Стоимость остатка по партиям: Σ остаток партии × её цена (279); партии без цены — 0.
  coalesce(lv.stock_value, 0) as stock_value,
  coalesce(lv.unpriced_stock, 0) as unpriced_stock
from org
join public.workshop_items i on i.company_id = org.company_id
left join lateral (
  select sum(case when m.kind = 'in' then m.quantity else -m.quantity end) as stock
    from public.workshop_movements m
   where m.item_id = i.id and m.company_id = i.company_id
) mv on true
left join lateral (
  select m.unit_price as last_price
    from public.workshop_movements m
   where m.item_id = i.id and m.company_id = i.company_id
     and m.kind = 'in' and m.unit_price is not null and m.repair_part_id is null
     and not exists (select 1 from public.workshop_movements x where x.reverses_id = m.id)
   order by m.occurred_on desc, m.created_at desc, m.id
   limit 1
) lp on true
left join lateral (
  select round(sum(case when l.rem > 0 and l.unit_price is not null then l.rem * l.unit_price else 0 end), 2) as stock_value,
         sum(case when l.rem > 0 and l.unit_price is null then l.rem else 0 end) as unpriced_stock
    from (
      select l.unit_price, public.workshop_lot_remaining(l.id) as rem
        from public.workshop_movements l
       where l.item_id = i.id and l.company_id = i.company_id
         and l.kind = 'in' and l.repair_part_id is null
    ) l
) lv on true
where i.archived_at is null;

create or replace view ai.stock_lots with (security_barrier = true) as
with org as materialized (
  select coalesce(o.parent_id, o.id) as company_id
    from public.organizations o
   where o.id = ai.require_org('maintenance')
)
select
  i.name,
  i.part_number,
  i.unit::text as unit,
  l.occurred_on as lot_date,
  l.supplier,
  l.is_adjustment,
  l.quantity,
  r.rem as remaining,
  l.unit_price,
  case when r.rem > 0 and l.unit_price is not null then round(r.rem * l.unit_price, 2) else 0 end as remaining_value
from org
join public.workshop_items i on i.company_id = org.company_id
join public.workshop_movements l on l.item_id = i.id and l.company_id = i.company_id
  and l.kind = 'in' and l.repair_part_id is null
cross join lateral (select public.workshop_lot_remaining(l.id) as rem) r
where i.archived_at is null and r.rem > 0;

comment on view ai.stock_lots is
  'Партии склада с остатком (279): что лежит, с какой закупки и почём; списание идёт сначала из старой.';

-- ai.repairs: тело из 249, parts_cost — по line_total.
create or replace view ai.repairs with (security_barrier = true) as
with org as materialized (
  select coalesce(o.parent_id, o.id) as company_id,
         coalesce(nullif(o.timezone, ''), 'Europe/Berlin') as tz
    from public.organizations o
   where o.id = ai.require_org('maintenance')
)
select
  v.plate_number,
  v.make,
  v.model,
  coalesce(nullif(lo.location_name, ''), lo.name) as location,
  v.is_archived as vehicle_archived,
  r.kind,
  r.cause,
  r.status::text as stage,
  r.description,
  r.occurred_on,
  (r.started_at at time zone org.tz)::date as started_on,
  (r.finished_at at time zone org.tz)::date as finished_on,
  (r.cancelled_at at time zone org.tz)::date as cancelled_on,
  r.cancel_reason,
  r.odometer,
  r.finished_odometer,
  r.is_external,
  r.service_name,
  r.under_warranty,
  r.work_warranty_until,
  r.labor_cost,
  coalesce(p.parts_cost, 0) as parts_cost,
  coalesce(p.parts_without_price, 0) as parts_without_price,
  r.labor_cost + coalesce(p.parts_cost, 0) as total_cost
from org
join public.repairs r on r.company_id = org.company_id
join public.vehicles v on v.id = r.vehicle_id and v.organization_id = r.organization_id
join public.organizations lo on lo.id = r.organization_id
left join lateral (
  select round(sum(rp.line_total), 2) as parts_cost,
         (count(*) filter (where not rp.price_known))::int as parts_without_price
    from public.repair_parts rp
   where rp.repair_id = r.id and rp.removed_at is null
) p on true;

revoke all on ai.stock, ai.stock_lots, ai.repairs from public, anon, authenticated;
grant select on ai.stock, ai.stock_lots, ai.repairs to ai_reader;

-- ── 9. История ───────────────────────────────────────────────────────────────
do $$
declare
  v_mov uuid;
  v_part uuid;
  v_takes bigint;
  v_before numeric;
  v_after numeric;
  v_changed int := 0;
  rec record;
begin
  perform set_config('kepwise.lot_backfill', 'on', true);

  update public.repair_parts
     set line_total = round(quantity * unit_price, 2)
   where line_total = 0 and price_known and unit_price > 0;

  update public.repair_parts rp
     set price_manual = true
   where rp.source = 'stock' and rp.price_known and not rp.price_manual
     and exists (select 1 from public.workshop_movements m
                  where m.repair_part_id = rp.id and m.kind = 'out' and m.unit_price is null);

  -- Приходы раньше расходов при равном created_at (пакетная вставка сида): расход при
  -- проигрыше находит партию, а партия его не «гасит» (строгое created_at < в cover).
  for v_mov in
    select m.id from public.workshop_movements m
     order by m.created_at, (m.kind = 'in') desc, m.id
  loop
    perform public.workshop_lot_allocate(v_mov);
  end loop;
  select count(*) into v_takes from public.workshop_lot_takes;
  -- Ни один расход не разобран больше своего количества.
  if exists (
    select 1 from public.workshop_movements o
     where o.kind = 'out'
       and (select coalesce(sum(case when t.direction = 'take' then t.quantity else -t.quantity end), 0)
              from public.workshop_lot_takes t where t.movement_id = o.id) > o.quantity + 0.001
  ) then
    raise exception 'migration_279_overallocated';
  end if;

  select coalesce(sum(line_total), 0) into v_before
    from public.repair_parts where source = 'stock' and removed_at is null;
  for rec in
    select rp.id, rp.unit_price, rp.line_total, rp.price_known
      from public.repair_parts rp
     where rp.source = 'stock' and rp.removed_at is null and not rp.price_manual
  loop
    perform public.workshop_part_reprice(rec.id, false, true);
    if exists (select 1 from public.repair_parts x where x.id = rec.id
                and (x.unit_price, x.line_total, x.price_known) is distinct from (rec.unit_price, rec.line_total, rec.price_known)) then
      v_changed := v_changed + 1;
      raise notice '279: repair_part % repriced: % → %', rec.id, rec.line_total,
        (select x.line_total from public.repair_parts x where x.id = rec.id);
    end if;
  end loop;
  select coalesce(sum(line_total), 0) into v_after
    from public.repair_parts where source = 'stock' and removed_at is null;

  raise notice '279: lot takes %, repair parts repriced %, stock parts total % → %', v_takes, v_changed, v_before, v_after;
  perform set_config('kepwise.lot_backfill', 'off', true);
end;
$$;


-- ── 10. ai.run_query: новые флаги в списке наблюдения ──────────────────────
-- Тело — из 275 дословно, изменено одно место: 'kepwise.lot_backfill' и
-- 'kepwise.purchase_replace' в v_watch (сторож src/lib/qa/ai-run-query-escape.test.ts:
-- каждый флаг kepwise.*, который ставит база, обязан быть в списке сверки до/после запроса).
create or replace function ai.run_query(p_sql text, p_org uuid, p_limit int default 200)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ai, public, pg_temp
as $$
declare
  v_sql text;
  v_probe text;
  v_out jsonb;
  v_before text;
  v_after text;
  v_state text;
  v_msg text;
  v_exec text;
  v_words text;
  v_fn_re text;
  -- 249: помощники слоя ai — в запросе человека их имён с вызовом быть не должно.
  v_helpers constant text[] := array[
    'require_org', 'member_of', 'member_has_module', 'can', 'can_see_employee', 'can_see_vehicle',
    'org_today', 'qualified_names_ok', 'run_query'
  ];
  -- 249: модули, на которые вью ai.* зовут ai.require_org, — только их отказ уходит дословно.
  v_modules constant text[] := array[
    'claims', 'compliance', 'fleet', 'fuel', 'hr', 'incidents', 'inspection', 'insurance',
    'maintenance', 'marktzugang', 'scheduling'
  ];
  -- 239: настройки, на которых держатся права и стражи. Новый флаг — сюда.
  v_watch constant text[] := array[
    'request.jwt.claims', 'request.jwt.claim', 'request.jwt.claim.sub', 'request.jwt.claim.role',
    'request.jwt.claim.aal', 'role',
    'kepwise.ai_org', 'kepwise.chat_erase', 'kepwise.chat_events_purge', 'kepwise.company_transfer',
    'kepwise.fuel_station_merge', 'kepwise.import_rollback', 'kepwise.inventory_count_id', 'kepwise.inventory_move_into_count',
    'kepwise.inventory_restore', 'kepwise.inventory_rpc', 'kepwise.invoice_rollback', 'kepwise.move',
    'kepwise.org_delete', 'kepwise.pay_erase', 'kepwise.renumber', 'kepwise.repair_rpc', 'kepwise.sick_leave_delete',
    'kepwise.lot_backfill', 'kepwise.purchase_replace', 'kepwise.vehicle_assign', 'kepwise.worktime_purge'
  ];
begin
  if not ai.member_of(p_org) then
    raise exception 'not_a_member' using errcode = '42501';
  end if;

  -- Хвостовая точка с запятой у модели допустима, но ломает обёртку подзапросом.
  v_sql := regexp_replace(coalesce(p_sql, ''), '\s*;\s*$', '');
  -- Текст для проверок: без кавычек, иначе `"net".wake()` проходит мимо всего.
  v_probe := replace(v_sql, '"', '');

  -- 249 (раунд 5). Правила ниже с `\m` считают по тексту БЕЗ кавычек, а лексер видит
  -- `where"require_org"(…)` двумя токенами: склеенное с ключевым словом имя в кавычках
  -- (`where"require_org"` → `whererequire_org`) теряло границу слова и проходило мимо
  -- запрета. Двойные кавычки в запросе к вью ai.* не нужны вовсе: все колонки каталога
  -- (src/lib/assistant/datasets.ts) — строчные snake_case, псевдонимы тоже. Поэтому любая
  -- двойная кавычка — отказ: это снимает склейку как класс и делает второй проход (v_words)
  -- вторым слоем, а не единственным. Доллар тоже запрещаем: `$tag$…$tag$` прячет строку от
  -- фильтра, а `$1` исполнению всё равно не с чем связать.
  if position('"' in v_sql) > 0 or position('$' in v_sql) > 0 then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;
  -- Второй слой: все правила с границей слова — и по v_probe, и по v_words (кавычки →
  -- пробел). После запрета кавычек выше они совпадают, но страхуют на случай, если запрет
  -- однажды ослабят.
  v_words := replace(v_sql, '"', ' ');

  if v_probe !~* '^\s*(select|with)\s' then
    raise exception 'not_select' using errcode = '42501';
  end if;
  if v_probe ~ ';' then
    raise exception 'multiple_statements' using errcode = '42501';
  end if;
  if length(v_sql) > 4000 then
    raise exception 'too_long' using errcode = '42501';
  end if;

  if v_probe ~* '(set_config|\mset\M|\minto\M|\mcopy\M|\mcall\M|\mdo\M|\mtable\M|\mmerge\M|\mtruncate\M|\mgrant\M|\mrevoke\M|\minsert\M|\mupdate\M|\mdelete\M|\mdrop\M|\malter\M|\mcreate\M|pg_|information_schema|dblink|net\.|http_|\\)'
     or v_words ~* '(set_config|\mset\M|\minto\M|\mcopy\M|\mcall\M|\mdo\M|\mtable\M|\mmerge\M|\mtruncate\M|\mgrant\M|\mrevoke\M|\minsert\M|\mupdate\M|\mdelete\M|\mdrop\M|\malter\M|\mcreate\M|pg_|information_schema|dblink|net\.|http_|\\)' then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;

  -- 239: шаблоны `\*\/` и `-{2}` записаны так нарочно: SQL Editor Supabase режет
  -- строку по двойному дефису и концу блочного комментария даже внутри кавычек, и
  -- функция приходила в облако битой.
  -- 239: юникод-экранирование имён и строк (`U&"…"`, `U&'…'`, `UESCAPE`) прячет
  -- от фильтра любое слово; функции, исполняющие SQL из строки, прячут его в
  -- конкатенации; большие объекты читают файлы сервера.
  if v_probe ~* '(\mu&|uescape|_to_xml|to_xmlschema|\mts_stat\M|\mts_rewrite\M|\mlo_|current_setting|/\*|\*\/|-{2})'
     or v_words ~* '(\mu&|uescape|_to_xml|to_xmlschema|\mts_stat\M|\mts_rewrite\M|\mlo_|current_setting|/\*|\*\/|-{2})' then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;

  -- 249: запрос человека не вызывает НАШИХ функций — ни слоя ai, ни public. Из схемы ai
  -- ему положено одно: вью в FROM. Иначе функция с отказом, в текст которого попадает её
  -- аргумент, становится каналом: `ai.require_org(<закодированное значение строки>)` даёт
  -- 'module_forbidden:<значение>', а этот отказ уходит наружу дословно. Вызывать их можно и
  -- без схемы (search_path этой функции — ai, public), и через CTE с именем схемы
  -- (`with public as (…) select public.f()` проходит ai.qualified_names_ok), поэтому
  -- правил три, все по тексту без учёта регистра и пробелов и по ОБОИМ текстам (v_probe —
  -- кавычки вырезаны; v_words — кавычки заменены пробелом), а любая двойная кавычка уже
  -- отклонена выше; комментарии и юникод-экранирование — тоже:
  --   1) вызов с префиксом ai: `ai . имя (`;
  --   2) имена помощников слоя — списком в v_helpers (его сверяет сторож
  --      src/lib/qa/ai-run-query-escape.test.ts: пересоздание функции их не потеряет);
  --   3) имя ЛЮБОЙ функции схем ai и public по каталогу — новая функция закрыта сразу,
  --      без правки списка. Встроенные функции (count, sum, lower, to_char …) живут в
  --      другой схеме каталога и под правило не попадают.
  if v_probe ~* '\mai\s*\.\s*[a-z_0-9]+\s*\(' or v_words ~* '\mai\s*\.\s*[a-z_0-9]+\s*\(' then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;
  if v_probe ~* ('\m(' || array_to_string(v_helpers, '|') || ')\s*\(')
     or v_words ~* ('\m(' || array_to_string(v_helpers, '|') || ')\s*\(') then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;
  -- Имя любой функции схем ai и public — одной альтернацией из каталога (дешевле, чем
  -- regexp на имя; ~426 имён в один проход вместо 426 проходов), по обоим текстам.
  v_fn_re := (
    select '\m(' || string_agg(p.proname, '|') || ')\s*\('
      from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('ai', 'public') and p.proname ~ '^[a-z_0-9]+$'
  );
  if v_fn_re is not null and (v_probe ~* v_fn_re or v_words ~* v_fn_re) then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;

  if not ai.qualified_names_ok(v_sql) then
    raise exception 'unknown_relation' using errcode = '42501';
  end if;

  perform set_config('kepwise.ai_org', p_org::text, true);
  -- Тяжёлый разрез не должен занимать общую базу дольше, чем человек готов ждать.
  perform set_config('statement_timeout', '4s', true);

  -- 239: снимок настроек, которыми держатся права (кто я, фирма запроса, флаги
  -- стражей), — до выполнения; сверка — после. `current_setting(…, true)` не
  -- создаёт незаданную переменную, ложных срабатываний нет.
  select current_user || '|' || session_user || '|' ||
         string_agg(w || '=' || coalesce(current_setting(w, true), '<unset>'), ';' order by w)
    into v_before
    from unnest(v_watch) as w;

  -- 249. Две фазы. Ошибка, поднятая ПОКА ЧИТАЮТСЯ СТРОКИ, может нести значение строки в
  -- своём тексте — и не только класс 22: `plate::regclass` даёт 42P01 «relation "<значение>"
  -- does not exist», так же regtype / regproc / regrole (42704), домены (23514), переполнение
  -- (54000). У вью без security_barrier условие из запроса доходит и до строк чужой фирмы,
  -- а функция выдана каждому вошедшему и зовётся напрямую через API.
  v_exec := format(
    'select coalesce(jsonb_agg(t), ''[]''::jsonb) from (select * from (%s) q limit %s) t',
    v_sql,
    greatest(1, least(coalesce(p_limit, 200), 1000))
  );

  -- Фаза 1 — только разбор. PREPARE проводит запрос через разбор, анализ и переписывание
  -- вью и НЕ планирует и не исполняет его: строк не читает, функций не вызывает. Ошибки
  -- отсюда — синтаксис, неизвестная колонка или вью, несовпадение типов, плохой ЛИТЕРАЛ
  -- (`'abc'::int`: входная функция типа вызывается на тексте самого запроса) — называют
  -- только текст запроса и имена из каталога. Они нужны модели дословно, чтобы поправить
  -- запрос, и уходят наружу как есть.
  -- Почему не EXPLAIN: планировщик исполняет код. Он вычисляет stable-функции ради оценки
  -- (ai.require_org сработал бы уже там) и, главное, применяет оператор условия к образцам
  -- значений из pg_statistic — то есть к настоящим значениям строк, в том числе чужой
  -- фирмы; оператор, упавший на таком значении, вынес бы его в ошибке «фазы без строк»
  -- (проверено на копии: `explain … where t === 'x'` с оператором, который падает на
  -- значении, называет значение из статистики; PREPARE того же запроса проходит молча).
  -- Запрос сюда доходит одним оператором select | with (проверки выше), так что PREPARE
  -- не исполняет ничего чужого; имя постоянное, оператор снимается сразу же. Подготовленный
  -- оператор живёт вне транзакции, поэтому остаток от оборванного вызова убираем заранее.
  if exists (select 1 from pg_catalog.pg_prepared_statements s where s.name = 'kepwise_ai_probe') then
    execute 'deallocate kepwise_ai_probe';
  end if;
  execute 'prepare kepwise_ai_probe as ' || v_exec;
  execute 'deallocate kepwise_ai_probe';

  -- Фаза 2 — исполнение. Любая ошибка отсюда (планирование и чтение строк) уходит наружу
  -- с тем же SQLSTATE и постоянным текстом без значения: 'ai_data_error' для класса 22
  -- (приведение типа, переполнение, дата, деление на ноль), 'ai_query_failed' для
  -- остального. DETAIL, HINT и CONTEXT исходной ошибки не переносятся. Дословно проходят
  -- только отказы нашего же гейта — ai.require_org внутри вью: SQLSTATE 42501 и ровно
  -- 'ai_org_not_set', 'not_a_member' или 'module_forbidden:<ключ>' с ключом из ЗАКРЫТОГО
  -- списка v_modules. Шаблон «любые буквы после двоеточия» был бы каналом: require_org
  -- вписывает в отказ свой аргумент. Запрос человека вызвать её не может (правила выше),
  -- но список держит границу и без них. Определения ключей модулей в базе нет (они живут
  -- в jsonb organization_members.module_access и в src/types/database.ts), поэтому список
  -- здесь — единственное место: это модули, на которые вью ai.* зовут require_org. Новая
  -- вью на новом модуле — добавить ключ сюда, иначе её отказ выйдет как 'ai_query_failed'
  -- (закрыто по умолчанию).
  -- SQLSTATE исходной ошибки сохраняется намеренно: по подклассу 22 ассистент подсказывает
  -- модели, что не так (плохая дата, деление на ноль, переполнение). Цена названа в шапке.
  -- `when others` не ловит отмену запроса: тайм-аут (57014, «canceling statement due to
  -- statement timeout») выходит как был. Блок — подтранзакция: настройки выше
  -- (kepwise.ai_org, statement_timeout) поставлены до неё и остаются; что запрос успел
  -- изменить, откатывается вместе с ней, и функция выходит ошибкой, как и раньше.
  begin
    execute v_exec into v_out;
  exception
    when others then
      get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
      if v_state = '42501'
         and (v_msg in ('ai_org_not_set', 'not_a_member')
              or (left(v_msg, 17) = 'module_forbidden:' and substr(v_msg, 18) = any (v_modules))) then
        raise exception '%', v_msg using errcode = '42501';
      end if;
      if left(v_state, 2) = '22' then
        raise exception 'ai_data_error' using errcode = v_state;
      end if;
      raise exception 'ai_query_failed' using errcode = v_state;
  end;

  select current_user || '|' || session_user || '|' ||
         string_agg(w || '=' || coalesce(current_setting(w, true), '<unset>'), ';' order by w)
    into v_after
    from unnest(v_watch) as w;

  if v_after is distinct from v_before then
    raise exception 'query_changed_settings' using errcode = '42501';
  end if;

  return v_out;
end;
$$;

revoke all on function ai.run_query(text, uuid, int) from public, anon, authenticated;
grant execute on function ai.run_query(text, uuid, int) to authenticated;

commit;
