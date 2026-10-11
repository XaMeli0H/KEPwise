-- 252 — Мастерская: закупки. Поставщик и вид прихода, отмена ошибочного прихода.
--
-- Заказ владельца 11.10: «меню закупок, чтобы смотреть все наши закупки, зайти внутрь товара
-- и видеть, куда ушло», «источники, где покупали, и динамику цен». Спек —
-- docs/superpowers/specs/2026-10-11-workshop-purchases-design.md (прогулка пройдена, три её
-- находки решены владельцем и лежат в этой схеме).
--
-- Решения:
--  1. ЗАКУПКА — приход без ремонта (`kind = 'in'`, `repair_part_id is null`), который не
--     отмечен как остаток/корректировка и не отменён. Отдельной таблицы закупок нет: журнал
--     склада остаётся единственным источником, остаток по-прежнему считается суммой движений.
--  2. `supplier` — свободный текст (справочник поставщиков позже). Только у прихода без ремонта.
--  3. `is_adjustment` — приход, который НЕ закупка: начальный остаток при заведении склада,
--     «нашли при инвентаризации», деталь со списанной машины. В закупки, суммы и динамику цен
--     не входит. Без колонки отличить такой приход от закупки задним числом нечем.
--  4. ОТМЕНА ОШИБКИ — сторно, а не правка: журнал только дописывается. Списание со ссылкой
--     `reverses_id` на ошибочный приход (та же позиция, то же количество, причина обязательна —
--     её и так требует CHECK 246). Остаток считается как раньше (приход − расход = 0), а
--     отменённый приход выпадает из закупок и из правила «последняя цена».
--  5. ПОСЛЕДНЯЯ ЦЕНА — одно правило в трёх местах (экран: `lastReceiptPrice`; списание в
--     ремонт: `repair_part_put_stock`; ассистент: `ai.stock`): последний НЕОТМЕНЁННЫЙ приход
--     без ремонта с ценой. В `ai.stock` (249) условия «не возврат из ремонта» не было — вью
--     могла назвать цену возврата; здесь оно добавлено.
--
-- Политики и права не меняются: вставку свободного движения (и прихода, и сторно-списания)
-- уже держит политика 247 — `edit_company_ids('maintenance')`, `recorded_by = verified_uid()`,
-- `repair_part_id is null`; UPDATE и DELETE у журнала нет.
--
-- Журнал после 246 пуст — колонки ложатся без переклассификации старых строк.

begin;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'workshop_movements' and column_name = 'repair_part_id'
  ) or not exists (
    select 1 from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname = 'repair_part_put_stock'
  ) or to_regclass('ai.stock') is null then
    -- ai.stock создаёт 249: без неё `create or replace view` завёл бы вью без прав ai_reader,
    -- а применённая следом 249 вернула бы прежнее тело.
    raise exception 'migration_252_needs_249';
  end if;
end;
$$;

-- ── 1. Колонки ───────────────────────────────────────────────────────────────
alter table public.workshop_movements
  add column if not exists supplier text not null default '',
  add column if not exists is_adjustment boolean not null default false,
  add column if not exists reverses_id uuid
    references public.workshop_movements (id) on delete restrict;

comment on column public.workshop_movements.supplier is
  'Поставщик закупки (252), свободный текст. Только у прихода без ремонта.';
comment on column public.workshop_movements.is_adjustment is
  'Приход — не закупка (252): начальный остаток, корректировка после инвентаризации. В закупки и динамику цен не входит.';
comment on column public.workshop_movements.reverses_id is
  'Сторно (252): это списание отменяет ошибочный приход reverses_id — та же позиция и количество. Отменённый приход не закупка и не даёт «последнюю цену».';

alter table public.workshop_movements
  drop constraint if exists workshop_movements_supplier_check,
  drop constraint if exists workshop_movements_adjustment_check,
  drop constraint if exists workshop_movements_reversal_check;

alter table public.workshop_movements
  add constraint workshop_movements_supplier_check
    check (char_length(supplier) <= 120
           and (supplier = '' or (kind = 'in' and repair_part_id is null))),
  add constraint workshop_movements_adjustment_check
    check (not is_adjustment or (kind = 'in' and repair_part_id is null)),
  add constraint workshop_movements_reversal_check
    check (reverses_id is null or (kind = 'out' and repair_part_id is null and reverses_id <> id));

-- Один приход отменяется один раз.
create unique index if not exists workshop_movements_reverses_key
  on public.workshop_movements (reverses_id)
  where reverses_id is not null;

-- ── 2. Страж сторно ──────────────────────────────────────────────────────────
-- Что именно отменяют: приход без ремонта той же фирмы и позиции, тем же количеством.
-- security definer: проверка не должна зависеть от того, видит ли вставляющий строку-цель
-- (видит — та же фирма), и обязана работать одинаково для служебной роли.
create or replace function public.workshop_movement_reversal_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  t record;
begin
  if tg_op = 'UPDATE' and new.reverses_id is distinct from old.reverses_id then
    raise exception 'workshop_reversal_invalid' using errcode = '23514',
      detail = 'workshop_movements.reverses_id не меняется: журнал только дописывается';
  end if;
  -- Отменённый приход и его сторно — пара: смена позиции, количества или вида у любой из
  -- сторон сломала бы «приход − сторно = 0». Клиенту UPDATE и так закрыт; это для служебной
  -- роли и будущих функций.
  if tg_op = 'UPDATE'
     and (old.reverses_id is not null
          or exists (select 1 from public.workshop_movements r where r.reverses_id = old.id))
     and (new.company_id, new.item_id, new.kind, new.quantity, new.repair_part_id)
         is distinct from (old.company_id, old.item_id, old.kind, old.quantity, old.repair_part_id) then
    raise exception 'workshop_reversal_invalid' using errcode = '23514',
      detail = 'строка участвует в сторно: позиция, количество и вид не меняются';
  end if;
  if new.reverses_id is null then
    return new;
  end if;
  select m.company_id, m.item_id, m.kind, m.quantity, m.repair_part_id
    into t
    from public.workshop_movements m
   where m.id = new.reverses_id
     for update;
  if not found
     or t.company_id is distinct from new.company_id
     or t.item_id is distinct from new.item_id
     or t.kind <> 'in'
     or t.repair_part_id is not null
     or t.quantity is distinct from new.quantity then
    raise exception 'workshop_reversal_invalid' using errcode = '23514',
      detail = 'сторно отменяет приход без ремонта той же фирмы и позиции тем же количеством';
  end if;
  if tg_op = 'INSERT' and exists (
    select 1 from public.workshop_movements r where r.reverses_id = new.reverses_id
  ) then
    raise exception 'workshop_already_reversed' using errcode = '23505';
  end if;
  return new;
end;
$$;

comment on function public.workshop_movement_reversal_integrity() is
  'Страж сторно склада (252): reverses_id указывает на приход без ремонта той же фирмы и позиции с тем же количеством; один приход отменяется один раз.';

revoke all on function public.workshop_movement_reversal_integrity() from public, anon, authenticated;

drop trigger if exists workshop_movement_reversal_integrity on public.workshop_movements;
create trigger workshop_movement_reversal_integrity
before insert or update of company_id, item_id, kind, quantity, repair_part_id, reverses_id on public.workshop_movements
for each row execute function public.workshop_movement_reversal_integrity();

-- ── 3. Последняя цена при списании в ремонт ──────────────────────────────────
-- Тело из 248 без изменений, кроме выборки цены: отменённый приход цену не даёт.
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
  v_price numeric;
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
  select m.unit_price into v_price
    from public.workshop_movements m
   where m.company_id = r.company_id and m.item_id = i.id
     and m.kind = 'in' and m.unit_price is not null and m.repair_part_id is null
     and not exists (select 1 from public.workshop_movements x where x.reverses_id = m.id)
   order by m.occurred_on desc, m.created_at desc, m.id
   limit 1;
  insert into public.repair_parts
    (organization_id, repair_id, source, item_id, name, part_number, quantity, unit,
     unit_price, price_known, created_by)
  values (r.organization_id, r.id, 'stock', i.id, i.name, i.part_number, v_qty, i.unit,
          coalesce(v_price, 0), v_price is not null, public.verified_uid())
  returning id into v_part;
  insert into public.workshop_movements
    (company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by, repair_part_id)
  values (r.company_id, i.id, 'out', v_qty, v_price,
          case when r.status = 'done' then r.occurred_on else public.repair_today(r.organization_id) end,
          public.verified_uid(), v_part);
  return v_part;
end;
$$;

revoke all on function public.repair_part_put_stock(uuid, uuid, numeric) from public, anon, authenticated;

-- ── 4. Вью ассистента: та же «последняя цена» ────────────────────────────────
-- Тело из 249; колонки и их порядок прежние (create or replace сохраняет права ai_reader).
-- last_price: приход без ремонта, неотменённый — как экран склада и списание в ремонт.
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
  -- Оценка остатка: только положительный остаток и только при известной цене.
  case when coalesce(mv.stock, 0) > 0 and lp.last_price is not null
       then round(mv.stock * lp.last_price, 2) else 0 end as stock_value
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
where i.archived_at is null;

-- Права — как в 249: читает только роль ассистента.
revoke all on ai.stock from public, anon, authenticated;
grant select on ai.stock to ai_reader;

commit;

-- Проверка после применения (одна строка, все значения true):
-- select
--   (select count(*) = 3 from information_schema.columns
--     where table_schema = 'public' and table_name = 'workshop_movements'
--       and column_name in ('supplier', 'is_adjustment', 'reverses_id'))            as columns_added,
--   (select count(*) = 3 from pg_constraint
--     where conname in ('workshop_movements_supplier_check', 'workshop_movements_adjustment_check',
--                       'workshop_movements_reversal_check'))                       as checks_added,
--   exists (select 1 from pg_indexes where indexname = 'workshop_movements_reverses_key') as one_reversal,
--   exists (select 1 from pg_trigger where tgname = 'workshop_movement_reversal_integrity'
--            and not tgisinternal)                                                  as reversal_guard,
--   not has_function_privilege('authenticated', 'public.workshop_movement_reversal_integrity()', 'EXECUTE')
--                                                                                   as guard_closed,
--   (select prosrc like '%reverses_id%' from pg_proc
--     where pronamespace = 'public'::regnamespace and proname = 'repair_part_put_stock') as price_skips_reversed,
--   pg_get_viewdef('ai.stock'::regclass) like '%reverses_id%'                         as ai_stock_skips_reversed,
--   not has_function_privilege('authenticated', 'public.repair_part_put_stock(uuid, uuid, numeric)', 'EXECUTE')
--                                                                                   as put_stock_closed,
--   has_table_privilege('ai_reader', 'ai.stock', 'select')
--     and not has_table_privilege('authenticated', 'ai.stock', 'select')            as ai_stock_rights,
--   (select reloptions @> array['security_barrier=true'] from pg_class
--     where relnamespace = 'ai'::regnamespace and relname = 'stock')                as ai_stock_barrier;
