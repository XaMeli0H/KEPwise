-- 264 — Причина у записанной (уже сделанной) работы (решение владельца 17.10).
--
-- Кнопку «Записать выполненную работу» убрали, а прошлую работу (счёт сервиса за прошлый
-- месяц, своя дата и пробег ниже текущего, статус машины не трогается) теперь вносят
-- галочкой «Работа уже сделана» в форме «Добавить ремонт». Там же обязательна причина
-- (263): Ремонт, Обслуживание, Износ, Авария. repair_record_done (248) причину не принимал,
-- и запись молча получала умолчание колонки 'breakdown'.
--
-- repair_record_done пересоздаётся дословно из 248; добавлены только ключ payload 'cause'
-- (необязательный, проверяется по тем же четырём значениям) и запись его в repairs.cause.
-- repair_done_fields_apply ключ 'cause' не получает. Права и security definer — прежние;
-- RLS и мультиарендность не меняются. Позже 248 функцию никто не переопределял.

begin;

create or replace function public.repair_record_done(p_vehicle uuid, p_payload jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.verified_uid();
  p jsonb := coalesce(p_payload, '{}'::jsonb);
  v public.vehicles;
  v_company uuid;
  v_description text;
  v_odometer integer;
  v_on date;
  v_reset boolean;
  v_unit text;
  v_part jsonb;
  v_cause text;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  select * into v from public.vehicles where id = p_vehicle for update;
  select coalesce(o.parent_id, o.id) into v_company from public.organizations o where o.id = v.organization_id;
  if v.id is null or not (v_company in (select public.edit_company_ids('maintenance'))) then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  if v.is_archived then
    raise exception 'repair_vehicle_archived' using errcode = 'P0001';
  end if;
  perform public.repair_json_keys(p, array['occurred_on', 'odometer', 'description', 'labor_cost', 'is_external',
    'service_name', 'invoice_number', 'under_warranty', 'work_warranty_until', 'reset_counter',
    'reset_item_ids', 'parts', 'comment', 'cause']);
  if p ? 'parts' and jsonb_typeof(p -> 'parts') not in ('array', 'null') then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  v_description := coalesce(public.repair_json_text(p, 'description', 2000), '');
  v_odometer := public.repair_json_odometer(p, 'odometer');
  v_on := coalesce(public.repair_json_date(p, 'occurred_on'), public.repair_today(v.organization_id));
  v_reset := coalesce(public.repair_json_bool(p, 'reset_counter'), false);
  -- 264: причина записанной работы — те же четыре, что у ремонта (263); не передана — «Ремонт».
  v_cause := coalesce(public.repair_json_text(p, 'cause', 20), 'breakdown');
  if v_cause not in ('breakdown', 'maintenance', 'wear', 'accident') then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  if v_description = '' or v_odometer is null or v_on > public.repair_today(v.organization_id) then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;

  insert into public.repairs
    (organization_id, vehicle_id, occurred_on, description, odometer, recorded_by,
     status, kind, cause, finished_at, finished_odometer)
  values (v.organization_id, v.id, v_on, v_description, v_odometer, v_uid,
          'done', 'recorded', v_cause, now(), v_odometer)
  returning id into v_id;
  perform public.repair_done_fields_apply(v_id, p - 'occurred_on' - 'cause');
  -- Точка — только при пробеге строго выше текущего (правило в repair_odometer_write).
  perform public.repair_odometer_write(v_id, v_odometer, false);

  if jsonb_typeof(p -> 'parts') = 'array' then
    for v_part in select * from jsonb_array_elements(p -> 'parts') loop
      perform public.repair_json_keys(
        v_part, array['source', 'item_id', 'name', 'quantity', 'unit', 'unit_price', 'supplier']);
      if v_part ->> 'source' = 'stock' then
        perform public.repair_part_put_stock(
          v_id, public.repair_in_uuid(v_part ->> 'item_id'), public.repair_json_number(v_part, 'quantity'));
      elsif v_part ->> 'source' = 'one_off' then
        v_unit := coalesce(public.repair_json_text(v_part, 'unit', 20), '');
        if v_unit = '' then
          v_unit := 'pcs';
        end if;
        if not (v_unit = any (enum_range(null::public.workshop_item_unit)::text[])) then
          raise exception 'repair_invalid_payload' using errcode = 'P0001';
        end if;
        -- Цена не названа — «цена неизвестна» (как в repair_add_one_off_part), а не «0 €».
        perform public.repair_part_put_one_off(
          v_id, public.repair_json_text(v_part, 'name', 200), public.repair_json_number(v_part, 'quantity'),
          v_unit::public.workshop_item_unit, public.repair_json_number(v_part, 'unit_price'),
          public.repair_json_text(v_part, 'supplier', 200));
      else
        raise exception 'repair_invalid_payload' using errcode = 'P0001';
      end if;
    end loop;
  end if;

  perform public.repair_resets_apply(v_id, public.repair_payload_ids(p, 'reset_item_ids'));
  if v_reset then
    perform public.repair_counter_apply(v_id);
  end if;
  insert into public.repair_stage_events (company_id, vehicle_id, repair_id, from_stage, to_stage, actor_id)
  values (v_company, v.id, v_id, null, 'done', v_uid);
  return v_id;
end;
$$;

revoke all on function public.repair_record_done(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.repair_record_done(uuid, jsonb) to authenticated;

commit;
