-- 253 — Завершённый ремонт закрыт: только просмотр, правка — через «Шаг назад».
--
-- Решение владельца 11.10 (просмотр локальной сборки): «Завершён» — закрытая стадия, просто
-- информация; для изменения ремонт переоткрывают, и всё видно в истории ремонта. До этого
-- (спек 3.4, функции 248) завершённый ремонт правился на месте: стоимость, счёт, гарантия,
-- запчасти, галочки регламента.
--
-- Что меняется: функции 248 отказывают завершённому ремонту вида `repair` кодом
-- `repair_done_closed` — добавление запчасти со склада и разовой, «Убрать» и правка всего,
-- что описывает саму работу (дата, суть, пробег, пункты регламента, «Общее ТО»).
-- Тела функций — из 248 дословно, добавлена одна проверка в каждой.
--
-- Что остаётся правкой на месте (решение владельца 11.10 после прогона /qa, «вариант А»):
-- деньги и бумаги — стоимость работы, внешний сервис, № счёта, «по гарантии», гарантия на
-- работу (`repair_update` с этими ключами) и цена запчасти «цена неизвестна»
-- (`repair_set_part_price`, один раз). Счёт приходит позже работы; шаг назад ради номера счёта
-- аннулировал бы точку пробега и откатывал пункты регламента. Каждая такая правка пишет в
-- журнал этапов строку `done → done / edited`.
--
-- Что НЕ меняется:
--   • шаг назад «Завершён → В работе» (repair_set_stage) — это и есть путь правки; после него
--     ремонт снова завершают, и журнал этапов хранит оба перехода;
--   • записанная работа (`kind = 'recorded'`): шага назад у неё нет (в «В работе» она не была),
--     поэтому она по-прежнему правится на месте, а каждая правка пишет в журнал строку
--     `done → done / edited`;
--   • отмена, удаление, перенос машины, откаты — их пути завершённый ремонт не правят.
--
-- Цена решения: ремонт на архивной или переданной машине шага назад не имеет (248), значит
-- у его завершённой записи правятся только деньги и бумаги.

begin;

do $$
begin
  if not exists (select 1 from pg_proc p
                  where p.pronamespace = 'public'::regnamespace and p.proname = 'repair_set_part_price') then
    raise exception 'migration_253_needs_248';
  end if;
end;
$$;

create or replace function public.repair_update(p_repair uuid, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.repairs;
  p jsonb := coalesce(p_payload, '{}'::jsonb);
  v_new_keys constant text[] := array['description', 'odometer', 'cause'];
  v_done_keys constant text[] := array['description', 'occurred_on', 'labor_cost', 'is_external', 'service_name',
    'invoice_number', 'under_warranty', 'work_warranty_until', 'reset_counter', 'reset_item_ids', 'comment'];
  v_key text;
  v_description text;
  v_cause text;
  v_odometer integer;
  v_current integer;
  v_ids uuid[];
  v_drop uuid[];
  v_reset boolean;
  v_not jsonb := '[]'::jsonb;
begin
  r := public.repair_for_write(p_repair);
  if jsonb_typeof(p) <> 'object' then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  -- 253: завершённый ремонт закрыт — содержание работы правят через шаг назад. Деньги и
  -- бумаги (стоимость, сервис, счёт, гарантия) правятся на месте: счёт приходит позже, а
  -- шаг назад ради него аннулировал бы точку пробега и откатывал пункты регламента.
  -- Записанная работа шага назад не имеет и правится на месте целиком.
  if r.status = 'done' and r.kind = 'repair' then
    for v_key in select jsonb_object_keys(p) loop
      if not (v_key = any (array['labor_cost', 'is_external', 'service_name', 'invoice_number',
                                 'under_warranty', 'work_warranty_until'])) then
        raise exception 'repair_done_closed' using errcode = 'P0001';
      end if;
    end loop;
  end if;
  if not (r.status = 'done' or (r.status = 'new' and r.kind = 'repair')) then
    raise exception 'repair_wrong_stage' using errcode = 'P0001';
  end if;
  for v_key in select jsonb_object_keys(p) loop
    if not (v_key = any (v_new_keys) or v_key = any (v_done_keys)) then
      raise exception 'repair_invalid_payload' using errcode = 'P0001';
    end if;
    if (r.status = 'new' and not v_key = any (v_new_keys))
       or (r.status = 'done' and not v_key = any (v_done_keys)) then
      raise exception 'repair_wrong_stage' using errcode = 'P0001';
    end if;
  end loop;

  if p ? 'description' then
    v_description := coalesce(public.repair_json_text(p, 'description', 2000), '');
    if v_description = '' then
      raise exception 'repair_invalid_payload' using errcode = 'P0001';
    end if;
    update public.repairs set description = v_description where id = r.id;
  end if;

  if r.status = 'new' then
    if p ? 'cause' then
      v_cause := public.repair_json_text(p, 'cause', 20);
      if v_cause not in ('breakdown', 'accident') then
        raise exception 'repair_invalid_payload' using errcode = 'P0001';
      end if;
      update public.repairs set cause = v_cause where id = r.id;
    end if;
    if p ? 'odometer' then
      v_odometer := public.repair_json_odometer(p, 'odometer');
      if v_odometer is null then
        raise exception 'repair_invalid_payload' using errcode = 'P0001';
      end if;
      if v_odometer is distinct from r.odometer then
        -- Аннулирование возвращает пробег машины к значению «без этого ремонта» (журнал
        -- или «пол»), и «не ниже текущего» сверяется уже с ним.
        perform public.repair_odometer_void(r.id, 'repair corrected', false);
        select v.current_odometer into v_current from public.vehicles v where v.id = r.vehicle_id;
        if v_odometer < v_current then
          raise exception 'repair_odometer_below_current' using errcode = 'P0001';
        end if;
        update public.repairs
           set odometer = v_odometer, odometer_entry_id = null, odometer_before = null
         where id = r.id;
        perform public.repair_odometer_write(r.id, v_odometer, false);
      end if;
    end if;
  else
    v_reset := public.repair_json_bool(p, 'reset_counter');
    v_ids := public.repair_payload_ids(p, 'reset_item_ids');
    perform public.repair_done_fields_apply(r.id, p);
    if v_ids is not null then
      select coalesce(array_agg(s.item_id), '{}'::uuid[]) into v_drop
        from public.repair_service_resets s
       where s.repair_id = r.id and s.reverted_at is null and not (s.item_id = any (v_ids));
      if cardinality(v_drop) > 0 then
        v_not := v_not || public.repair_resets_revert(r.id, v_drop);
      end if;
    end if;
    -- Дата могла измениться: сначала подтянуть уже стоящие точки, потом ставить новые.
    perform public.repair_resets_refresh(r.id);
    perform public.repair_resets_apply(r.id, v_ids);
    if p ? 'reset_counter' then
      if coalesce(v_reset, false) then
        perform public.repair_counter_apply(r.id);
      else
        v_not := v_not || public.repair_counter_revert(r.id);
      end if;
    end if;
    -- Правка завершённого ремонта оставляет след в журнале этапов.
    if p <> '{}'::jsonb then
      perform public.repair_log_stage(r, 'done', 'edited');
    end if;
  end if;
  return jsonb_build_object('not_reverted', v_not);
end;
$$;


create or replace function public.repair_add_stock_part(p_repair uuid, p_item uuid, p_quantity numeric)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.repairs;
begin
  r := public.repair_for_write(p_repair);
  -- 253: завершённый ремонт закрыт — правят его через шаг назад. Записанная работа шага
  -- назад не имеет и правится на месте.
  if r.status = 'done' and r.kind = 'repair' then
    raise exception 'repair_done_closed' using errcode = 'P0001';
  end if;
  if r.status not in ('in_progress', 'done') then
    raise exception 'repair_wrong_stage' using errcode = 'P0001';
  end if;
  return public.repair_part_put_stock(r.id, p_item, p_quantity);
end;
$$;


create or replace function public.repair_add_one_off_part(
  p_repair uuid, p_name text, p_quantity numeric, p_unit public.workshop_item_unit,
  p_unit_price numeric, p_supplier text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.repairs;
begin
  r := public.repair_for_write(p_repair);
  -- 253: завершённый ремонт закрыт — правят его через шаг назад. Записанная работа шага
  -- назад не имеет и правится на месте.
  if r.status = 'done' and r.kind = 'repair' then
    raise exception 'repair_done_closed' using errcode = 'P0001';
  end if;
  if r.status not in ('in_progress', 'done') then
    raise exception 'repair_wrong_stage' using errcode = 'P0001';
  end if;
  return public.repair_part_put_one_off(r.id, p_name, p_quantity, p_unit, p_unit_price, p_supplier);
end;
$$;


create or replace function public.repair_remove_part(p_part uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.repairs;
  v_repair uuid;
  v_removed timestamptz;
begin
  select rp.repair_id into v_repair from public.repair_parts rp where rp.id = p_part;
  -- Замок — сначала на ремонт, потом на запчасть (порядок один во всех функциях).
  r := public.repair_for_write(v_repair);
  select rp.removed_at into v_removed
    from public.repair_parts rp where rp.id = p_part and rp.repair_id = r.id for update;
  if not found then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  if v_removed is not null then
    raise exception 'repair_part_removed' using errcode = 'P0001';
  end if;
  -- 253: завершённый ремонт закрыт — правят его через шаг назад. Записанная работа шага
  -- назад не имеет и правится на месте.
  if r.status = 'done' and r.kind = 'repair' then
    raise exception 'repair_done_closed' using errcode = 'P0001';
  end if;
  if r.status = 'cancelled' then
    raise exception 'repair_wrong_stage' using errcode = 'P0001';
  end if;
  perform public.repair_part_take_back(p_part);
end;
$$;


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
  update public.repair_parts
     set unit_price = public.repair_in_amount(p_unit_price), price_known = true
   where id = p.id;
  if r.status = 'done' then
    perform public.repair_log_stage(r, 'done', 'edited');
  end if;
end;
$$;


-- Права — как в 248 (create or replace их сохраняет; повторяем, чтобы файл был самодостаточным).
revoke all on function public.repair_update(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.repair_update(uuid, jsonb) to authenticated;
revoke all on function public.repair_add_stock_part(uuid, uuid, numeric) from public, anon, authenticated;
grant execute on function public.repair_add_stock_part(uuid, uuid, numeric) to authenticated;
revoke all on function public.repair_add_one_off_part(uuid, text, numeric, public.workshop_item_unit, numeric, text) from public, anon, authenticated;
grant execute on function public.repair_add_one_off_part(uuid, text, numeric, public.workshop_item_unit, numeric, text) to authenticated;
revoke all on function public.repair_remove_part(uuid) from public, anon, authenticated;
grant execute on function public.repair_remove_part(uuid) to authenticated;
revoke all on function public.repair_set_part_price(uuid, numeric) from public, anon, authenticated;
grant execute on function public.repair_set_part_price(uuid, numeric) to authenticated;

commit;

-- Проверка после применения (одна строка, все три значения true):
-- select
--   (select count(*) = 4 from pg_proc p
--     where p.pronamespace = 'public'::regnamespace
--       and p.proname in ('repair_update', 'repair_add_stock_part', 'repair_add_one_off_part',
--                         'repair_remove_part')
--       and p.prosrc like '%repair_done_closed%')                                  as done_is_closed,
--   (select prosrc like '%''invoice_number''%' and prosrc like '%repair_done_closed%' from pg_proc
--     where pronamespace = 'public'::regnamespace and proname = 'repair_update')    as money_stays_editable,
--   (select count(*) = 5 from pg_proc p
--     where p.pronamespace = 'public'::regnamespace
--       and p.proname in ('repair_update', 'repair_add_stock_part', 'repair_add_one_off_part',
--                         'repair_remove_part', 'repair_set_part_price')
--       and has_function_privilege('authenticated', p.oid, 'EXECUTE')
--       and not has_function_privilege('anon', p.oid, 'EXECUTE'))                  as rights_kept;
