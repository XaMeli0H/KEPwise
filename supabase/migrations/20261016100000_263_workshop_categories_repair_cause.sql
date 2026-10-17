-- 263 — Категории склада и причина ремонта (решения владельца 16.10).
--
-- 1. Категории склада. Новый набор в интерфейсе: Шины, Колодки и тормоза, Масла и жидкости,
--    Фильтры, Ходовая часть (chassis), Двигатель (engine), Электрика (electrical), Прочее.
--    «Расходники» (consumables) убраны: позиции с ней переезжают в «Прочее», умолчание
--    колонки — тоже «Прочее». Значение consumables в enum ОСТАЁТСЯ: удалять значения enum
--    нельзя (правило 071), а интерфейс его просто больше не предлагает.
--    Новые значения enum добавляются вне транзакции (add value в одной транзакции с их
--    использованием запрещён); ниже они в этом файле не используются.
--
-- 2. Причина ремонта (repairs.cause, 247). Было breakdown/accident, стало четыре:
--    breakdown — «Ремонт», maintenance — «Обслуживание», wear — «Износ», accident — «Авария».
--    Старые ремонты сохраняют свои значения. Проверка колонки заменяется, функции
--    repair_create (248) и repair_update (253) пересоздаются дословно — изменена только
--    проверка причины. Причина уходит и в vehicle_status_events.event_type
--    (repair_sync_vehicle_status) — это свободный текст без проверки (003), новые значения
--    подписаны в истории машины и досье.
--
-- Мультиарендность и RLS не меняются: новых таблиц и политик нет; функции security
-- definer с прежними проверками прав (verified_uid, edit_company_ids / edit_org_ids).

alter type public.workshop_item_category add value if not exists 'chassis';
alter type public.workshop_item_category add value if not exists 'engine';
alter type public.workshop_item_category add value if not exists 'electrical';

begin;

-- ── 1. Склад: «Расходники» → «Прочее» ──────────────────────────────────────
update public.workshop_items set category = 'other' where category = 'consumables';
alter table public.workshop_items alter column category set default 'other';

-- ── 2. Причина ремонта: четыре значения ────────────────────────────────────
alter table public.repairs drop constraint if exists repairs_cause_check;
alter table public.repairs
  add constraint repairs_cause_check check (cause in ('breakdown', 'maintenance', 'wear', 'accident'));

comment on column public.repairs.cause is
  'Причина (263): breakdown — ремонт, maintenance — обслуживание, wear — износ, accident — авария.';

-- repair_create — тело из 248 дословно, расширена только проверка причины.
-- Новый ремонт: maintenance: edit по фирме ИЛИ fleet: edit в организации машины.
create or replace function public.repair_create(
  p_vehicle uuid, p_odometer integer, p_description text, p_cause text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.verified_uid();
  v public.vehicles;
  v_company uuid;
  v_description text;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  select * into v from public.vehicles where id = p_vehicle for update;
  select coalesce(o.parent_id, o.id) into v_company from public.organizations o where o.id = v.organization_id;
  if v.id is null or not (
       v_company in (select public.edit_company_ids('maintenance'))
       or v.organization_id in (select public.edit_org_ids('fleet'))) then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  if v.is_archived then
    raise exception 'repair_vehicle_archived' using errcode = 'P0001';
  end if;
  v_description := public.repair_in_text(p_description, 2000);
  if v_description = '' or p_cause is null or p_cause not in ('breakdown', 'maintenance', 'wear', 'accident')
     or p_odometer is null or p_odometer < 0 then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  if p_odometer < v.current_odometer then
    raise exception 'repair_odometer_below_current' using errcode = 'P0001';
  end if;

  insert into public.repairs
    (organization_id, vehicle_id, occurred_on, description, odometer, recorded_by,
     status, kind, cause, vehicle_status_before)
  values (v.organization_id, v.id, public.repair_today(v.organization_id), v_description, p_odometer, v_uid,
          'new', 'repair', p_cause, public.repair_status_before(v.id, null))
  returning id into v_id;
  perform public.repair_odometer_write(v_id, p_odometer, false);
  insert into public.repair_stage_events (company_id, vehicle_id, repair_id, from_stage, to_stage, actor_id)
  values (v_company, v.id, v_id, null, 'new', v_uid);
  perform public.repair_sync_vehicle_status(v.id, p_cause, null);
  return v_id;
end;
$$;

-- repair_update — тело из 253 дословно, расширена только проверка причины.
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
      if v_cause not in ('breakdown', 'maintenance', 'wear', 'accident') then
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

-- Права — как в 248/253 (create or replace их сохраняет; повторяем, чтобы файл был самодостаточным).
revoke all on function public.repair_create(uuid, integer, text, text) from public, anon, authenticated;
grant execute on function public.repair_create(uuid, integer, text, text) to authenticated;
revoke all on function public.repair_update(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.repair_update(uuid, jsonb) to authenticated;

commit;
