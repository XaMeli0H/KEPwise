-- 174. Переезд между локациями: три дыры, которые групповой перевод делает ежедневными.
--
-- Зачем: перед массовым переводом (галочками в списке) прогулка по спеку нашла три
-- места, где одиночный переезд редко, но обязательно ломается. Двадцать объектов за
-- нажатие превращают «когда-нибудь» в «на первой же пачке».
--
-- 1. СЧЁТЧИК НОМЕРОВ ПАРКА в целевой локации не двигался при переезде. Перевезли в
--    новое депо машины с номерами 8–27 — `vehicle_seq` там остался 0. Депо заводит
--    свои машины: 1…7 проходят, а на восьмой `assign_fleet_number` выдаёт «8», она
--    занята переехавшей, `unique (organization_id, fleet_number)` отказывает, и
--    инкремент счётчика откатывается вместе со вставкой. Депо НАВСЕГДА не может
--    добавить машину: следующая попытка даёт ту же восьмёрку. Тот же корень ломал и
--    вторую пачку переезда — при занятом номере функция брала `vehicle_seq + 1`, не
--    проверяя, свободен ли он.
--    Решение: общий помощник `next_free_fleet_number` крутит счётчик, пока номер не
--    окажется свободным, и им пользуются оба пути — и вставка новой машины, и переезд.
--
-- 2. ТАБЕЛЬНЫЙ НОМЕР стирался без следа. Занят в целевой локации — обнуляем (это
--    решено в 132), но в ответе функции лежал только флаг `code_cleared`. У машины в
--    том же ответе есть `fleet_number_before`, у человека прежнего значения не было
--    нигде: ни на экране, ни в журнале, ни в досье. При переводе двадцати это двадцать
--    потерянных номеров, а совпадение как раз типично — в обеих локациях нумерация
--    начинается с единицы.
--    Решение: возвращаем `employee_code_before`. Приложение кладёт весь ответ в
--    `audit_log`, поэтому прежний номер сразу оказывается в журнале обеих локаций.
--
-- 3. ЗАНЯТЫЙ НОМЕР ТУРА ронял переезд человека целиком. Туры едут за водителем, а на
--    них `unique (organization_id, tour_number)`; совпал «101» — весь переезд
--    откатывался с 23505, и человек читал «Такая запись уже есть», не понимая, что
--    именно уже есть. Номера туров у двух депо одного перевозчика совпадают легко.
--    Решение: проверяем ДО переноса и отказываем понятной причиной с номером тура —
--    `tour_number_taken:101`. Отказ остаётся отказом (переименовывать чужой тур за
--    человека мы не вправе), но теперь он называет, что чинить: переименовать тур в
--    «Операциях» и повторить.
--
-- Что НЕ меняется: правила переезда (какие таблицы едут), права (`company_admin_or_raise`),
-- решение 132 про смену номера парка и очистку табельного, флаги транзакции
-- `kepwise.renumber` и `kepwise.move`. Таблиц, политик и грантов не трогаем —
-- только тела функций.

begin;
set local lock_timeout = '5s';

-- Свободный номер парка для локации. Счётчик крутим, пока номер занят: иначе
-- депо, принявшее машины с большими номерами, однажды упирается в собственный
-- счётчик и не может добавить ни одной своей машины (см. п. 1 шапки).
-- Граница цикла — страховка от вечного вращения на испорченных данных: сто тысяч
-- машин в одной локации не бывает, а зависшая транзакция бывает.
create or replace function public.next_free_fleet_number(p_org uuid)
returns text
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  v_seq integer;
  v_guard integer := 0;
begin
  loop
    update public.organizations set vehicle_seq = vehicle_seq + 1
     where id = p_org returning vehicle_seq into v_seq;
    if v_seq is null then raise exception 'not_found' using errcode = 'P0002'; end if;
    exit when not exists (
      select 1 from public.vehicles
       where organization_id = p_org and fleet_number = v_seq::text
    );
    v_guard := v_guard + 1;
    if v_guard > 100000 then raise exception 'fleet_seq_exhausted' using errcode = '54000'; end if;
  end loop;
  return v_seq::text;
end;
$fn$;

revoke all on function public.next_free_fleet_number(uuid) from public, anon, authenticated;

-- Вставка новой машины: тот же помощник, иначе номер выдаётся вслепую и упирается
-- в переехавшие (см. п. 1 шапки).
create or replace function public.assign_fleet_number()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $fn$
begin
  new.fleet_number := public.next_free_fleet_number(new.organization_id);
  return new;
end;
$fn$;

CREATE OR REPLACE FUNCTION public.move_vehicle_to_location(p_vehicle uuid, p_target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_source uuid;
  v_company uuid;
  v_target_company uuid;
  v_fleet text;
  v_new_fleet text;
  v_driver uuid;
  v_driver_org uuid;
  v_unassigned boolean := false;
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

  -- Номер парка: занят в целевой — берём СВОБОДНЫЙ из её счётчика (174).
  -- Раньше здесь стоял `vehicle_seq + 1` без проверки: если это значение уже
  -- занимала машина, переехавшая прошлой пачкой, весь переезд падал на 23505.
  v_new_fleet := v_fleet;
  if exists (select 1 from public.vehicles where organization_id = p_target and fleet_number = v_fleet) then
    v_new_fleet := public.next_free_fleet_number(p_target);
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
  -- 150: снятый водитель больше не ездит на машине — открытое закрепление закрываем
  -- моментом переезда, иначе история («кто ездил») показывала бы его по сей день.
  -- Машина без водителя с открытой строкой (висящая запись) закрывается тем же.
  if v_unassigned or v_driver is null then
    update public.vehicle_assignments
       set released_at = now()
     where vehicle_id = p_vehicle and released_at is null;
  end if;
  -- 150: смену organization_id истории страж пропускает только под флагом переезда.
  perform set_config('kepwise.move', 'on', true);
  update public.vehicle_assignments set organization_id = p_target where vehicle_id = p_vehicle;
  perform set_config('kepwise.move', 'off', true);
  update public.vehicle_telematics_map set organization_id = p_target where vehicle_id = p_vehicle;
  update public.fuel_entries set organization_id = p_target where vehicle_id = p_vehicle;
  update public.repairs set organization_id = p_target where vehicle_id = p_vehicle;
  update public.insurance_policies set organization_id = p_target where vehicle_id = p_vehicle;
  update public.notifications set organization_id = p_target where vehicle_id = p_vehicle;
  update public.workshop_movements set organization_id = p_target where vehicle_id = p_vehicle;
  -- 162: штраф едет за машиной.
  update public.fines set organization_id = p_target where vehicle_id = p_vehicle;
  -- 164: ДТП едет за машиной. При переезде ЧЕЛОВЕКА ДТП остаётся с машиной, а
  -- driver_id продолжает указывать на него — как и у штрафа.
  update public.accidents set organization_id = p_target where vehicle_id = p_vehicle;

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
  -- 162: файлы штрафа — через родителя.
  update public.fine_files ff set organization_id = p_target
    from public.fines fn
   where fn.id = ff.fine_id and fn.vehicle_id = p_vehicle;
  -- 164: подписи и связи с актами — через родителя.
  update public.accident_signatures s set organization_id = p_target
    from public.accidents a
   where a.id = s.accident_id and a.vehicle_id = p_vehicle;
  update public.accident_damage_inspections l set organization_id = p_target
    from public.accidents a
   where a.id = l.accident_id and a.vehicle_id = p_vehicle;

  return jsonb_build_object(
    'from', v_source, 'to', p_target,
    'fleet_number', v_new_fleet, 'fleet_number_before', v_fleet,
    'fleet_number_changed', v_new_fleet <> v_fleet,
    'driver_unassigned', v_unassigned
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.move_employee_to_location(p_employee uuid, p_target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_source uuid;
  v_company uuid;
  v_target_company uuid;
  v_code text;
  v_code_cleared boolean := false;
  v_vehicles integer := 0;
  v_cards integer := 0;
  v_plan_removed integer := 0;
  v_complaints integer := 0;
  v_tour_taken text;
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

  -- 150: машины старой локации остаются без него — закрываем и открытые закрепления,
  -- чтобы история водителей машины не держала висящую строку.
  with u as (
    update public.vehicles set assigned_employee_id = null
     where assigned_employee_id = p_employee and organization_id <> p_target
    returning id
  ), closed as (
    update public.vehicle_assignments a
       set released_at = now()
      from u
     where a.vehicle_id = u.id and a.employee_id = p_employee and a.released_at is null
    returning 1
  )
  select count(*) into v_vehicles from u;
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
  with cm as (
    update public.complaints set organization_id = p_target
     where driver_id = p_employee and organization_id <> p_target
    returning 1
  ) select count(*) into v_complaints from cm;
  -- Занятый номер тура в целевой локации (174). Проверяем ДО переноса: иначе
  -- `unique (organization_id, tour_number)` уронит весь переезд человека на 23505,
  -- и он прочитает «Такая запись уже есть» без единого намёка, что именно занято.
  -- Архивные туры тоже считаются: ограничение на них распространяется.
  select t.tour_number into v_tour_taken
    from public.tours t
   where t.assigned_employee_id = p_employee
     and t.organization_id <> p_target
     and exists (
       select 1 from public.tours x
        where x.organization_id = p_target
          and x.tour_number = t.tour_number
          and x.assigned_employee_id is distinct from p_employee
     )
   order by t.tour_number
   limit 1;
  if v_tour_taken is not null then
    raise exception 'tour_number_taken:%', v_tour_taken using errcode = '23505';
  end if;

  -- Туры человека и план по ним (135); переезд записей — только под флагом.
  perform set_config('kepwise.move', 'on', true);
  update public.tour_plan_entries set organization_id = p_target
   where tour_id in (select id from public.tours where assigned_employee_id = p_employee);
  update public.tours set organization_id = p_target where assigned_employee_id = p_employee;
  update public.tour_plan_entries set organization_id = p_target
   where kind = 'intern' and employee_id = p_employee;
  -- Что осталось живым в старой локации с ним в роли замены/flex — на чужих
  -- турах: отменяем. removed_by триггер сам берёт из сессии, если она есть.
  with r as (
    update public.tour_plan_entries
       set removed_at = now(), removed_by = auth.uid()
     where employee_id = p_employee and removed_at is null and kind <> 'intern'
       and organization_id <> p_target
    returning 1
  ) select count(*) into v_plan_removed from r;
  perform set_config('kepwise.move', 'off', true);

  return jsonb_build_object(
    'from', v_source, 'to', p_target,
    'code_cleared', v_code_cleared,
    -- Прежний табельный номер (174): стирая его, обязаны сказать, что стёрли.
    -- Приложение кладёт весь ответ в audit_log обеих локаций.
    'employee_code_before', v_code,
    'vehicles_unassigned', v_vehicles,
    'cards_released', v_cards,
    'plan_entries_removed', v_plan_removed,
    'complaints_moved', v_complaints
  );
end;
$function$;

commit;
