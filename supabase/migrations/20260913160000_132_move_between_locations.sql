-- 132. Перемещение машины и сотрудника между локациями компании (13.09).
--
-- Локация (бывшее «депо», 127) — организация с parent_id. У каждой таблицы
-- свой organization_id, поэтому «переместить машину» = переписать
-- organization_id у машины и у всего, что к ней привязано: документы, задачи,
-- пробег, заправки, ремонты, осмотры, повреждения, передачи, телематика,
-- страховки на машину, уведомления, движения склада — и у их дочерних таблиц
-- со своим organization_id (отметки/подписи/завершения/хеши осмотров, позиции
-- и хеши ремонтов повреждений, подписи/фото/хеши передач, взносы и файлы
-- полисов, запчасти ремонтов): у них нет vehicle_id, идём через родителя.
-- Без этого подписи и фото оставались в старой локации и RLS их прятал.
-- Сотрудник — так же: документы, периоды, отпуска, больничные, туры,
-- уведомления по Ausweis.
--
-- Гейт — владелец или админ компании (company_admin_or_raise), обе локации в
-- одной компании. Definer: обычный клиент не имеет права писать organization_id
-- в чужой локации по RLS, а функция проверяет всё сама.
--
-- Что рвётся при переезде и почему:
-- - номер парка занят в целевой локации → выдаём следующий из её счётчика
--   (vehicle_seq), как при создании; старый номер остаётся в истории;
-- - водитель машины из другой локации → снимаем закрепление (машина не может
--   быть закреплена за человеком, которого в локации не видно); то же для
--   машин уехавшего сотрудника;
-- - табельный номер сотрудника занят в целевой локации → обнуляем, кадровик
--   вписывает новый;
-- - топливная карта на руках у уехавшего сотрудника остаётся в старой
--   локации без держателя: передачи под подпись — история той локации.
-- Ответ — jsonb с тем, что изменилось, для показа человеку и записи в аудит
-- (fleet_number_before — прежний номер парка: по нему ищут машину в истории).
begin;
set local lock_timeout = '5s';

-- Номер парка неизменяем (063), кроме переезда: флаг kepwise.renumber ставит
-- только move_vehicle_to_location в своей транзакции.
create or replace function public.keep_fleet_number()
returns trigger
language plpgsql
as $$
begin
  if current_setting('kepwise.renumber', true) = 'on' then
    return new;
  end if;
  new.fleet_number := old.fleet_number;
  return new;
end;
$$;

create or replace function public.move_vehicle_to_location(p_vehicle uuid, p_target uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_source uuid;
  v_company uuid;
  v_target_company uuid;
  v_fleet text;
  v_new_fleet text;
  v_driver uuid;
  v_driver_org uuid;
  v_unassigned boolean := false;
  v_seq integer;
begin
  select organization_id, fleet_number, assigned_employee_id into v_source, v_fleet, v_driver
    from public.vehicles where id = p_vehicle for update;
  if v_source is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v_source = p_target then raise exception 'same_location' using errcode = '22023'; end if;
  select coalesce(parent_id, id) into v_company from public.organizations where id = v_source;
  select coalesce(parent_id, id) into v_target_company from public.organizations where id = p_target;
  if v_target_company is null or v_target_company <> v_company then
    raise exception 'other_company' using errcode = '42501';
  end if;
  perform public.company_admin_or_raise(v_company);

  -- Номер парка: занят в целевой — следующий из её счётчика.
  v_new_fleet := v_fleet;
  if exists (select 1 from public.vehicles where organization_id = p_target and fleet_number = v_fleet) then
    update public.organizations set vehicle_seq = vehicle_seq + 1 where id = p_target returning vehicle_seq into v_seq;
    v_new_fleet := v_seq::text;
  end if;

  -- Водитель из другой локации — закрепление снимаем.
  if v_driver is not null then
    select organization_id into v_driver_org from public.employees where id = v_driver;
    if v_driver_org is distinct from p_target then v_unassigned := true; end if;
  end if;

  -- keep_fleet_number (063) не даёт менять номер через UPDATE; переезд — единственное
  -- законное исключение, и триггер пропускает его по локальному флагу транзакции.
  perform set_config('kepwise.renumber', 'on', true);
  update public.vehicles
     set organization_id = p_target,
         fleet_number = v_new_fleet,
         assigned_employee_id = case when v_unassigned then null else assigned_employee_id end
   where id = p_vehicle;
  perform set_config('kepwise.renumber', 'off', true);

  update public.vehicle_documents set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_tasks set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_odometer_entries set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_status_events set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_inspections set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_damage_inspections set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_damage_repairs set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_handovers set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_assignments set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_telematics_map set organization_id = p_target where vehicle_id = p_vehicle;
  update public.fuel_entries set organization_id = p_target where vehicle_id = p_vehicle;
  update public.repairs set organization_id = p_target where vehicle_id = p_vehicle;
  update public.insurance_policies set organization_id = p_target where vehicle_id = p_vehicle;
  update public.notifications set organization_id = p_target where vehicle_id = p_vehicle;
  update public.workshop_movements set organization_id = p_target where vehicle_id = p_vehicle;

  -- Дочерние таблицы без vehicle_id — через родителя.
  update public.vehicle_damage_marks m set organization_id = p_target
    from public.vehicle_damage_inspections i
   where i.id = m.inspection_id and i.vehicle_id = p_vehicle;
  update public.vehicle_damage_signatures s set organization_id = p_target
    from public.vehicle_damage_inspections i
   where i.id = s.inspection_id and i.vehicle_id = p_vehicle;
  update public.vehicle_damage_inspection_completions c set organization_id = p_target
    from public.vehicle_damage_inspections i
   where i.id = c.inspection_id and i.vehicle_id = p_vehicle;
  update public.vehicle_damage_report_hashes h set organization_id = p_target
   where h.inspection_id in (select id from public.vehicle_damage_inspections where vehicle_id = p_vehicle)
      or h.repair_id in (select id from public.vehicle_damage_repairs where vehicle_id = p_vehicle);
  update public.vehicle_damage_repair_items it set organization_id = p_target
    from public.vehicle_damage_repairs r
   where r.id = it.repair_id and r.vehicle_id = p_vehicle;
  update public.vehicle_handover_signatures s set organization_id = p_target
    from public.vehicle_handovers h
   where h.id = s.handover_id and h.vehicle_id = p_vehicle;
  update public.vehicle_handover_photos p set organization_id = p_target
    from public.vehicle_handovers h
   where h.id = p.handover_id and h.vehicle_id = p_vehicle;
  update public.vehicle_handover_report_hashes rh set organization_id = p_target
    from public.vehicle_handovers h
   where h.id = rh.handover_id and h.vehicle_id = p_vehicle;
  update public.insurance_premiums pr set organization_id = p_target
    from public.insurance_policies pol
   where pol.id = pr.policy_id and pol.vehicle_id = p_vehicle;
  update public.insurance_files f set organization_id = p_target
    from public.insurance_policies pol
   where pol.id = f.policy_id and pol.vehicle_id = p_vehicle;
  update public.repair_parts rp set organization_id = p_target
    from public.repairs r
   where r.id = rp.repair_id and r.vehicle_id = p_vehicle;

  return jsonb_build_object(
    'from', v_source, 'to', p_target,
    'fleet_number', v_new_fleet, 'fleet_number_before', v_fleet,
    'fleet_number_changed', v_new_fleet <> v_fleet,
    'driver_unassigned', v_unassigned
  );
end;
$$;

create or replace function public.move_employee_to_location(p_employee uuid, p_target uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_source uuid;
  v_company uuid;
  v_target_company uuid;
  v_code text;
  v_code_cleared boolean := false;
  v_vehicles integer := 0;
  v_cards integer := 0;
begin
  select organization_id, employee_code into v_source, v_code
    from public.employees where id = p_employee for update;
  if v_source is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v_source = p_target then raise exception 'same_location' using errcode = '22023'; end if;
  select coalesce(parent_id, id) into v_company from public.organizations where id = v_source;
  select coalesce(parent_id, id) into v_target_company from public.organizations where id = p_target;
  if v_target_company is null or v_target_company <> v_company then
    raise exception 'other_company' using errcode = '42501';
  end if;
  perform public.company_admin_or_raise(v_company);

  if v_code is not null and exists (
    select 1 from public.employees where organization_id = p_target and employee_code = v_code
  ) then
    v_code_cleared := true;
  end if;

  -- Машины старой локации, закреплённые за ним, — открепляем.
  with u as (
    update public.vehicles set assigned_employee_id = null
     where assigned_employee_id = p_employee and organization_id <> p_target
    returning 1
  ) select count(*) into v_vehicles from u;
  -- Карты на руках в старой локации — без держателя (история передач остаётся там).
  with c as (
    update public.fuel_cards set current_holder_id = null
     where current_holder_id = p_employee and organization_id <> p_target
    returning 1
  ) select count(*) into v_cards from c;

  update public.employees
     set organization_id = p_target,
         employee_code = case when v_code_cleared then null else employee_code end
   where id = p_employee;
  update public.employee_documents set organization_id = p_target where employee_id = p_employee;
  update public.employment_periods set organization_id = p_target where employee_id = p_employee;
  update public.leaves set organization_id = p_target where employee_id = p_employee;
  update public.sick_leaves set organization_id = p_target where employee_id = p_employee;
  update public.employee_ausweis_notices set organization_id = p_target where employee_id = p_employee;
  update public.tours set organization_id = p_target where assigned_employee_id = p_employee;

  return jsonb_build_object(
    'from', v_source, 'to', p_target,
    'code_cleared', v_code_cleared,
    'vehicles_unassigned', v_vehicles,
    'cards_released', v_cards
  );
end;
$$;

revoke all on function public.move_vehicle_to_location(uuid, uuid) from public, anon;
revoke all on function public.move_employee_to_location(uuid, uuid) from public, anon;
grant execute on function public.move_vehicle_to_location(uuid, uuid) to authenticated;
grant execute on function public.move_employee_to_location(uuid, uuid) to authenticated;

commit;
