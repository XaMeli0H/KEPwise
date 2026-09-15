-- 150. История закреплений водителей: переезды и разовая чистка (досье машины, 15.09).
--
-- Зачем: прогулка по спеку досье нашла, что таблицу vehicle_assignments пишут не все
-- пути. Импорт ставит водителя без закрепления; move_vehicle_to_location снимает
-- водителя и лишь переносит открытую строку в новую локацию; move_employee_to_location
-- снимает водителя с машин и строку не трогает вовсе. Досье «кто ездил» печатало бы
-- водителя, который «ездит по сей день».
-- Решение: функции переезда закрывают открытое закрепление в момент переезда; разовая
-- чистка закрывает висящие строки и заводит «начало не записано» у машин с водителем
-- без открытой строки. start_known = false — такая строка честно подписывается в досье.
--
-- Функции переписаны целиком: move_vehicle_to_location — из 132,
-- move_employee_to_location — из 135 (последние определения); изменены только
-- места, помеченные «150». Права на функции (132) create or replace сохраняет.
--
-- Бакет report-exports: досье машины с фото весит больше лимита ответа функции,
-- поэтому файл кладётся в Storage, а человек получает подписанную ссылку. Отдельно
-- от reports (046) намеренно: там снимки хэш-журнала — неизменяемые улики, читаемые
-- участниками организации; досье же временное, пишет, подписывает и удаляет через
-- 24 ч только route handler сервисным ключом после гарда. Политик на storage.objects
-- для authenticated/anon у бакета нет.
begin;
set local lock_timeout = '5s';

alter table public.vehicle_assignments
  add column if not exists start_known boolean not null default true;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('report-exports', 'report-exports', false, 104857600,
        array['application/pdf', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do nothing;

comment on column public.vehicle_assignments.start_known is
  'false — строка заведена миграцией 150 для водителя, закреплённого без записи истории (импорт, сид); assigned_at тогда момент миграции, а не реальное начало.';

-- ── move_vehicle_to_location (132) ───────────────────────────────────────────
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
  -- 150: снятый водитель больше не ездит на машине — открытое закрепление закрываем
  -- моментом переезда, иначе история («кто ездил») показывала бы его по сей день.
  if v_unassigned then
    update public.vehicle_assignments
       set released_at = now()
     where vehicle_id = p_vehicle and released_at is null;
  end if;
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

-- ── move_employee_to_location (135) ──────────────────────────────────────────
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
  v_plan_removed integer := 0;
  v_complaints integer := 0;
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
    'vehicles_unassigned', v_vehicles,
    'cards_released', v_cards,
    'plan_entries_removed', v_plan_removed,
    'complaints_moved', v_complaints
  );
end;
$$;

-- ── Разовая чистка ────────────────────────────────────────────────────────────
-- 1. Открытые строки, чей водитель уже не за машиной: закрыть. Момент — последний
--    moved_location машины из журнала, иначе момент миграции.
update public.vehicle_assignments a
   set released_at = coalesce((
         select max(l.created_at) from public.audit_log l
          where l.entity_type = 'vehicle' and l.entity_id = a.vehicle_id and l.action = 'moved_location'),
         now())
  from public.vehicles v
 where v.id = a.vehicle_id
   and a.released_at is null
   and (v.assigned_employee_id is distinct from a.employee_id);

-- 2. Машина с водителем без открытой строки: завести «начало не записано».
--    assigned_by not null (auth.users) — берём владельца компании машины (первый по
--    дате среди её локаций), а без владельца — самого раннего активного админа
--    (module_access.admin = 'edit'). Нет ни того, ни другого — машину пропускаем
--    и сообщаем числом в notice.
create temp table m150_candidates on commit drop as
select v.organization_id, v.id as vehicle_id, v.assigned_employee_id as employee_id, o.user_id
  from public.vehicles v
  join public.organizations org on org.id = v.organization_id
  left join lateral (
    select m.user_id from public.organization_members m
     where m.organization_id in (select public.company_org_ids(coalesce(org.parent_id, org.id)))
       and (m.is_owner or (m.is_active and m.module_access ->> 'admin' = 'edit'))
     order by m.is_owner desc, m.created_at
     limit 1
  ) o on true
 where v.assigned_employee_id is not null
   and not exists (select 1 from public.vehicle_assignments a
                    where a.vehicle_id = v.id and a.released_at is null);

do $$
declare v_skipped integer;
begin
  select count(*) into v_skipped from m150_candidates where user_id is null;
  if v_skipped > 0 then
    raise notice 'Миграция 150: пропущено машин без владельца и активного админа компании: %', v_skipped;
  end if;
end $$;

insert into public.vehicle_assignments (organization_id, vehicle_id, employee_id, assigned_at, assigned_by, comment, start_known)
select organization_id, vehicle_id, employee_id, now(), user_id, 'Миграция 150: начало не записано', false
  from m150_candidates
 where user_id is not null;

commit;
