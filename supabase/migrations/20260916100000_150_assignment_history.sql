-- 150. История закреплений водителей: переезды, защита истории и разовая чистка (досье машины, 15.09).
--
-- Зачем: прогулка по спеку досье нашла, что таблицу vehicle_assignments пишут не все
-- пути. Импорт ставит водителя без закрепления; move_vehicle_to_location снимает
-- водителя и лишь переносит открытую строку в новую локацию; move_employee_to_location
-- снимает водителя с машин и строку не трогает вовсе. Досье «кто ездил» печатало бы
-- водителя, который «ездит по сей день».
-- Решение: функции переезда закрывают открытое закрепление в момент переезда; разовая
-- чистка закрывает висящие строки и заводит «начало не записано» у машин с водителем
-- без открытой строки. start_known = false — такая строка честно подписывается в досье.
-- Конец закрытой чисткой строки берётся из журнала: самый ранний переезд машины со
-- снятием водителя (payload driver_unassigned = true) после начала строки по всем
-- локациям компании. Не нашёлся — конец = момент миграции и end_known = false:
-- досье пишет «конец не записан», а не выдуманную дату (спек § 6.5).
--
-- Защита истории: таблица становится печатной историей водителей на 10 лет (HGB),
-- а политика «assignments write» (032/116, for all) давала редактору автопарка или
-- планирования править и удалять строки прямым запросом. Теперь: отдельные политики
-- select / insert / update, delete отозван; страж на update пропускает только
-- закрытие (released_at null → «сейчас» ±5 минут и не раньше assigned_at) и смену organization_id
-- под флагом переезда kepwise.move. Страж на insert для сессии пользователя сам
-- ставит start_known = end_known = true, assigned_at = now(), assigned_by = auth.uid(). Сервисный
-- ключ и миграции (без JWT) проходят, как в стражах 149. Писатели приложения
-- (syncVehicleAssignment, release-server, архив машины) только вставляют и закрывают.
--
-- Бакет report-exports: досье машины с фото весит больше лимита ответа функции,
-- поэтому файл кладётся в Storage, а человек получает подписанную ссылку. Отдельно
-- от reports (046) намеренно: там снимки хэш-журнала — неизменяемые улики, читаемые
-- участниками организации; досье же временное, пишет, подписывает и удаляет через
-- 24 ч только route handler сервисным ключом после гарда. Политик на storage.objects
-- для authenticated/anon у бакета нет.
--
-- Функции переписаны целиком: move_vehicle_to_location — из 132,
-- move_employee_to_location — из 135 (последние определения); изменены только
-- места, помеченные «150». Права на функции (132) create or replace сохраняет.
begin;
set local lock_timeout = '5s';

alter table public.vehicle_assignments
  add column if not exists start_known boolean not null default true;
alter table public.vehicle_assignments
  add column if not exists end_known boolean not null default true;

comment on column public.vehicle_assignments.start_known is
  'false — строка заведена миграцией 150 для водителя, закреплённого без записи истории (импорт, сид); assigned_at тогда момент миграции, а не реальное начало.';
comment on column public.vehicle_assignments.end_known is
  'false — строку закрыла чистка миграции 150, не найдя в журнале переезда со снятием водителя; released_at тогда момент миграции, а не реальный конец.';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('report-exports', 'report-exports', false, 52428800,
        array['application/pdf', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do update
  set public = false,
      file_size_limit = 52428800,
      allowed_mime_types = excluded.allowed_mime_types;

-- ── Права на историю закреплений ─────────────────────────────────────────────
drop policy if exists "assignments write" on public.vehicle_assignments;
drop policy if exists "assignments insert" on public.vehicle_assignments;
create policy "assignments insert" on public.vehicle_assignments
  for insert to authenticated
  with check (organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('fleet')) OR organization_id in (select public.edit_org_ids('scheduling'))));
drop policy if exists "assignments update" on public.vehicle_assignments;
create policy "assignments update" on public.vehicle_assignments
  for update to authenticated
  using (organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('fleet')) OR organization_id in (select public.edit_org_ids('scheduling'))))
  with check (organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('fleet')) OR organization_id in (select public.edit_org_ids('scheduling'))));
revoke delete on public.vehicle_assignments from authenticated, anon;

-- Update: только закрытие или переезд. Сервисный ключ и миграции — мимо (как 149).
create or replace function public.vehicle_assignments_guard_update()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role' then
    return new;
  end if;
  -- Сравнения только IS DISTINCT FROM: `<>` с NULL даёт NULL, и правка null → значение
  -- (comment, assigned_by) проходила бы мимо стража молча.
  if new.id is distinct from old.id or new.vehicle_id is distinct from old.vehicle_id
     or new.employee_id is distinct from old.employee_id
     or new.assigned_at is distinct from old.assigned_at or new.assigned_by is distinct from old.assigned_by
     or new.comment is distinct from old.comment or new.start_known is distinct from old.start_known
     or new.end_known is distinct from old.end_known then
    raise exception 'vehicle_assignments: only closing is allowed' using errcode = '42501';
  end if;
  if new.organization_id is distinct from old.organization_id then
    if current_setting('kepwise.move', true) is distinct from 'on'
       or new.released_at is distinct from old.released_at then
      raise exception 'vehicle_assignments: organization_id is changed by move only' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.released_at is not distinct from old.released_at then
    return new;  -- пустое обновление ничего не меняет
  end if;
  if old.released_at is not null then
    raise exception 'vehicle_assignments: already closed' using errcode = '42501';
  end if;
  if new.released_at is null or new.released_at < old.assigned_at then
    raise exception 'vehicle_assignments: released_at must not precede assigned_at' using errcode = '22023';
  end if;
  -- Закрытие из сессии пользователя — это «сейчас»: иначе редактор мог бы задним
  -- числом укоротить печатную историю водителя. 5 минут — запас на расхождение часов
  -- сервера приложения и базы (releasedAtFor берёт max(now, assigned_at)).
  if new.released_at < now() - interval '5 minutes' or new.released_at > now() + interval '5 minutes' then
    raise exception 'vehicle_assignments: released_at must be now' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function public.vehicle_assignments_guard_update() from public, anon, authenticated;

drop trigger if exists vehicle_assignments_guard_update on public.vehicle_assignments;
create trigger vehicle_assignments_guard_update
  before update on public.vehicle_assignments
  for each row execute function public.vehicle_assignments_guard_update();

-- Insert из сессии: начало и автор — факт момента записи, а не переданное значение.
create or replace function public.vehicle_assignments_before_insert()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role' then
    return new;
  end if;
  new.start_known := true;
  new.end_known := true;
  new.assigned_at := now();
  new.released_at := null;
  if auth.uid() is not null then
    new.assigned_by := auth.uid();
  end if;
  return new;
end;
$$;
revoke all on function public.vehicle_assignments_before_insert() from public, anon, authenticated;

drop trigger if exists vehicle_assignments_before_insert on public.vehicle_assignments;
create trigger vehicle_assignments_before_insert
  before insert on public.vehicle_assignments
  for each row execute function public.vehicle_assignments_before_insert();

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
-- 1. Открытые строки, чей водитель уже не за машиной: закрыть. Момент — САМЫЙ РАННИЙ
--    переезд машины со снятием водителя (moved_location, payload driver_unassigned =
--    true) не раньше начала строки. Журнал ищется по всем локациям компании: переезд
--    пишется и в старую, и в новую локацию (depots.ts), а строка могла уехать с машиной.
--    Переезд с сохранённым водителем строку не закрывает — его пропускаем. Не нашёлся
--    — момент миграции и end_known = false; в любом случае не раньше assigned_at.
with ends as (
  select a.id,
         (select min(l.created_at) from public.audit_log l
           where l.organization_id in (select public.company_org_ids((
                   select coalesce(o.parent_id, o.id) from public.organizations o where o.id = a.organization_id)))
             and l.entity_type = 'vehicle' and l.entity_id = a.vehicle_id
             and l.action = 'moved_location'
             -- Сравнение jsonb, а не приведение: небулево значение в журнале не должно
             -- ронять миграцию — такая запись просто не в счёт.
             and l.payload -> 'driver_unassigned' = 'true'::jsonb
             and l.created_at >= a.assigned_at) as moved_at
    from public.vehicle_assignments a
    join public.vehicles v on v.id = a.vehicle_id
   where a.released_at is null
     and v.assigned_employee_id is distinct from a.employee_id
)
update public.vehicle_assignments a
   set released_at = greatest(a.assigned_at, coalesce(e.moved_at, now())),
       end_known = e.moved_at is not null
  from ends e
 where e.id = a.id;

-- 2. Машина с водителем без открытой строки: завести «начало не записано».
--    assigned_by not null (auth.users) — берём активного владельца компании машины
--    (первого по дате среди её локаций), а без него — самого раннего активного админа
--    (module_access.admin = 'edit'). Водитель из другой компании (битая привязка)
--    строку не получает. Пропуски обоих видов — числом в notice.
create temp table m150_candidates on commit drop as
select v.organization_id, v.id as vehicle_id, v.assigned_employee_id as employee_id, o.user_id,
       coalesce(eorg.parent_id, eorg.id) is not distinct from coalesce(org.parent_id, org.id) as same_company
  from public.vehicles v
  join public.organizations org on org.id = v.organization_id
  left join public.employees emp on emp.id = v.assigned_employee_id
  left join public.organizations eorg on eorg.id = emp.organization_id
  left join lateral (
    select m.user_id from public.organization_members m
     where m.organization_id in (select public.company_org_ids(coalesce(org.parent_id, org.id)))
       and ((m.is_owner and m.is_active) or (m.is_active and m.module_access ->> 'admin' = 'edit'))
     order by m.is_owner desc, m.created_at
     limit 1
  ) o on true
 where v.assigned_employee_id is not null
   and not exists (select 1 from public.vehicle_assignments a
                    where a.vehicle_id = v.id and a.released_at is null);

do $$
declare
  v_no_author integer;
  v_other_company integer;
begin
  select count(*) filter (where same_company and user_id is null),
         count(*) filter (where not same_company)
    into v_no_author, v_other_company
    from m150_candidates;
  if v_no_author > 0 then
    raise notice 'Миграция 150: пропущено машин без активного владельца и админа компании: %', v_no_author;
  end if;
  if v_other_company > 0 then
    raise notice 'Миграция 150: пропущено машин с водителем из другой компании: %', v_other_company;
  end if;
end $$;

insert into public.vehicle_assignments (organization_id, vehicle_id, employee_id, assigned_at, assigned_by, comment, start_known)
select organization_id, vehicle_id, employee_id, now(), user_id, 'Миграция 150: начало не записано', false
  from m150_candidates
 where user_id is not null and same_company;

commit;
