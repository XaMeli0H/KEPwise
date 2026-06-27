-- 032: трёхуровневый доступ (нет / просмотр / редактирование) + Собственник.
-- module_access: булевы → строки уровня ('view' | 'edit'); отсутствие ключа = нет доступа.
-- Спец-ключ 'admin' = область администрирования (аккаунты/права/настройки).
-- Роли убраны (drop column role). Владелец компании — is_owner (всегда полный доступ).
-- Хелперы расщеплены: has_module = просмотр, can_edit_module = редактирование.

begin;

-- 1) Флаг владельца + бэкфилл из бывших админов.
alter table public.organization_members
  add column if not exists is_owner boolean not null default false;

update public.organization_members set is_owner = true where role = 'admin';

-- 2) module_access: булево true → 'edit'; false/отсутствие → ключ убираем (= нет доступа).
update public.organization_members m
set module_access = coalesce((
  select jsonb_object_agg(e.key, to_jsonb($$edit$$::text))
  from jsonb_each(m.module_access) e
  where e.value = to_jsonb(true)
), $${}$$::jsonb);

-- 3) Переопределяем хелперы (тела больше не ссылаются на role — после этого можно дропнуть колонку).
create or replace function public.current_user_is_org_admin(p_org_id uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select exists (
    select 1 from public.organization_members m
    where m.organization_id = p_org_id and m.user_id = auth.uid() and m.is_active
      and (m.is_owner or (m.module_access ->> $$admin$$) = $$edit$$)
  );
$fn$;

create or replace function public.current_user_has_module(p_org_id uuid, p_module text)
returns boolean language sql stable security definer set search_path = public as $fn$
  select exists (
    select 1 from public.organization_members m
    where m.organization_id = p_org_id and m.user_id = auth.uid() and m.is_active
      and (
        m.is_owner
        or (m.module_access ->> $$admin$$) = $$edit$$
        or (m.module_access ->> p_module) in ($$view$$, $$edit$$)
      )
  );
$fn$;

create or replace function public.current_user_can_edit_module(p_org_id uuid, p_module text)
returns boolean language sql stable security definer set search_path = public as $fn$
  select exists (
    select 1 from public.organization_members m
    where m.organization_id = p_org_id and m.user_id = auth.uid() and m.is_active
      and (
        m.is_owner
        or (m.module_access ->> $$admin$$) = $$edit$$
        or (m.module_access ->> p_module) = $$edit$$
      )
  );
$fn$;

grant execute on function public.current_user_can_edit_module(uuid, text) to authenticated;

-- 4) Роли больше не нужны.
alter table public.organization_members drop column role;

-- 5) Переписываем политики 16 таблиц: SELECT = has_module (просмотр), запись = can_edit_module.
--    has_module / can_edit_module уже включают бэкдор владельца и области 'admin'.

-- employees: чтение fleet|hr|scheduling, запись fleet|hr
drop policy if exists "members with fleet module can read employees" on public.employees;
drop policy if exists "members with fleet or hr module can manage employees" on public.employees;
create policy "employees select" on public.employees for select to authenticated
  using (public.current_user_is_active_member(organization_id) and (
    public.current_user_has_module(organization_id, $$fleet$$)
    or public.current_user_has_module(organization_id, $$hr$$)
    or public.current_user_has_module(organization_id, $$scheduling$$)));
create policy "employees write" on public.employees for all to authenticated
  using (public.current_user_is_active_member(organization_id) and (
    public.current_user_can_edit_module(organization_id, $$fleet$$)
    or public.current_user_can_edit_module(organization_id, $$hr$$)))
  with check (public.current_user_is_active_member(organization_id) and (
    public.current_user_can_edit_module(organization_id, $$fleet$$)
    or public.current_user_can_edit_module(organization_id, $$hr$$)));

-- vehicles: fleet
drop policy if exists "fleet module can read vehicles" on public.vehicles;
drop policy if exists "fleet module can manage vehicles" on public.vehicles;
create policy "vehicles select" on public.vehicles for select to authenticated
  using (public.current_user_is_active_member(organization_id)
    and public.current_user_has_module(organization_id, $$fleet$$));
create policy "vehicles write" on public.vehicles for all to authenticated
  using (public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, $$fleet$$))
  with check (public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, $$fleet$$));

-- vehicle_odometer_entries: fleet, append-only (insert)
drop policy if exists "fleet module can read odometer entries" on public.vehicle_odometer_entries;
drop policy if exists "fleet module can insert odometer entries" on public.vehicle_odometer_entries;
create policy "odometer select" on public.vehicle_odometer_entries for select to authenticated
  using (public.current_user_is_active_member(organization_id)
    and public.current_user_has_module(organization_id, $$fleet$$));
create policy "odometer insert" on public.vehicle_odometer_entries for insert to authenticated
  with check (public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, $$fleet$$));

-- vehicle_assignments: fleet|scheduling
drop policy if exists "fleet module can read assignments" on public.vehicle_assignments;
drop policy if exists "fleet module can manage assignments" on public.vehicle_assignments;
create policy "assignments select" on public.vehicle_assignments for select to authenticated
  using (public.current_user_is_active_member(organization_id) and (
    public.current_user_has_module(organization_id, $$fleet$$)
    or public.current_user_has_module(organization_id, $$scheduling$$)));
create policy "assignments write" on public.vehicle_assignments for all to authenticated
  using (public.current_user_is_active_member(organization_id) and (
    public.current_user_can_edit_module(organization_id, $$fleet$$)
    or public.current_user_can_edit_module(organization_id, $$scheduling$$)))
  with check (public.current_user_is_active_member(organization_id) and (
    public.current_user_can_edit_module(organization_id, $$fleet$$)
    or public.current_user_can_edit_module(organization_id, $$scheduling$$)));

-- vehicle_status_events: fleet, append-only (insert)
drop policy if exists "fleet module can read status events" on public.vehicle_status_events;
drop policy if exists "fleet module can insert status events" on public.vehicle_status_events;
create policy "status events select" on public.vehicle_status_events for select to authenticated
  using (public.current_user_is_active_member(organization_id)
    and public.current_user_has_module(organization_id, $$fleet$$));
create policy "status events insert" on public.vehicle_status_events for insert to authenticated
  with check (public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, $$fleet$$));

-- employee_documents: чтение fleet|hr|scheduling, запись fleet|hr
drop policy if exists "personnel can read employee documents" on public.employee_documents;
drop policy if exists "personnel can manage employee documents" on public.employee_documents;
create policy "employee documents select" on public.employee_documents for select to authenticated
  using (public.current_user_is_active_member(organization_id) and (
    public.current_user_has_module(organization_id, $$fleet$$)
    or public.current_user_has_module(organization_id, $$hr$$)
    or public.current_user_has_module(organization_id, $$scheduling$$)));
create policy "employee documents write" on public.employee_documents for all to authenticated
  using (public.current_user_is_active_member(organization_id) and (
    public.current_user_can_edit_module(organization_id, $$fleet$$)
    or public.current_user_can_edit_module(organization_id, $$hr$$)))
  with check (public.current_user_is_active_member(organization_id) and (
    public.current_user_can_edit_module(organization_id, $$fleet$$)
    or public.current_user_can_edit_module(organization_id, $$hr$$)));

-- sick_leaves: чтение hr|scheduling|fleet, запись hr|scheduling
drop policy if exists "personnel can read sick leaves" on public.sick_leaves;
drop policy if exists "personnel can manage sick leaves" on public.sick_leaves;
create policy "sick leaves select" on public.sick_leaves for select to authenticated
  using (public.current_user_is_active_member(organization_id) and (
    public.current_user_has_module(organization_id, $$hr$$)
    or public.current_user_has_module(organization_id, $$scheduling$$)
    or public.current_user_has_module(organization_id, $$fleet$$)));
create policy "sick leaves write" on public.sick_leaves for all to authenticated
  using (public.current_user_is_active_member(organization_id) and (
    public.current_user_can_edit_module(organization_id, $$hr$$)
    or public.current_user_can_edit_module(organization_id, $$scheduling$$)))
  with check (public.current_user_is_active_member(organization_id) and (
    public.current_user_can_edit_module(organization_id, $$hr$$)
    or public.current_user_can_edit_module(organization_id, $$scheduling$$)));

-- tours: fleet|scheduling
drop policy if exists "scheduling can read tours" on public.tours;
drop policy if exists "scheduling can manage tours" on public.tours;
create policy "tours select" on public.tours for select to authenticated
  using (public.current_user_is_active_member(organization_id) and (
    public.current_user_has_module(organization_id, $$fleet$$)
    or public.current_user_has_module(organization_id, $$scheduling$$)));
create policy "tours write" on public.tours for all to authenticated
  using (public.current_user_is_active_member(organization_id) and (
    public.current_user_can_edit_module(organization_id, $$fleet$$)
    or public.current_user_can_edit_module(organization_id, $$scheduling$$)))
  with check (public.current_user_is_active_member(organization_id) and (
    public.current_user_can_edit_module(organization_id, $$fleet$$)
    or public.current_user_can_edit_module(organization_id, $$scheduling$$)));

-- leaves: чтение scheduling|hr|fleet, запись scheduling|hr
drop policy if exists "scheduling can read leaves" on public.leaves;
drop policy if exists "scheduling can manage leaves" on public.leaves;
create policy "leaves select" on public.leaves for select to authenticated
  using (public.current_user_is_active_member(organization_id) and (
    public.current_user_has_module(organization_id, $$scheduling$$)
    or public.current_user_has_module(organization_id, $$hr$$)
    or public.current_user_has_module(organization_id, $$fleet$$)));
create policy "leaves write" on public.leaves for all to authenticated
  using (public.current_user_is_active_member(organization_id) and (
    public.current_user_can_edit_module(organization_id, $$scheduling$$)
    or public.current_user_can_edit_module(organization_id, $$hr$$)))
  with check (public.current_user_is_active_member(organization_id) and (
    public.current_user_can_edit_module(organization_id, $$scheduling$$)
    or public.current_user_can_edit_module(organization_id, $$hr$$)));

-- fuel_entries: fuel
drop policy if exists "fuel module can read fuel entries" on public.fuel_entries;
drop policy if exists "fuel module can insert fuel entries" on public.fuel_entries;
drop policy if exists "fuel module can update fuel entries" on public.fuel_entries;
drop policy if exists "fuel module can delete fuel entries" on public.fuel_entries;
create policy "fuel select" on public.fuel_entries for select to authenticated
  using (public.current_user_is_active_member(organization_id)
    and public.current_user_has_module(organization_id, $$fuel$$));
create policy "fuel insert" on public.fuel_entries for insert to authenticated
  with check (public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, $$fuel$$)
    and recorded_by = auth.uid());
create policy "fuel update" on public.fuel_entries for update to authenticated
  using (public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, $$fuel$$))
  with check (public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, $$fuel$$));
create policy "fuel delete" on public.fuel_entries for delete to authenticated
  using (public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, $$fuel$$));

-- repairs: maintenance
drop policy if exists "maintenance can read repairs" on public.repairs;
drop policy if exists "maintenance can insert repairs" on public.repairs;
drop policy if exists "maintenance can update repairs" on public.repairs;
drop policy if exists "maintenance can delete repairs" on public.repairs;
create policy "repairs select" on public.repairs for select to authenticated
  using (public.current_user_is_active_member(organization_id)
    and public.current_user_has_module(organization_id, $$maintenance$$));
create policy "repairs insert" on public.repairs for insert to authenticated
  with check (public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, $$maintenance$$)
    and recorded_by = auth.uid());
create policy "repairs update" on public.repairs for update to authenticated
  using (public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, $$maintenance$$))
  with check (public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, $$maintenance$$));
create policy "repairs delete" on public.repairs for delete to authenticated
  using (public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, $$maintenance$$));

-- repair_parts: maintenance (insert + delete)
drop policy if exists "maintenance can read parts" on public.repair_parts;
drop policy if exists "maintenance can insert parts" on public.repair_parts;
drop policy if exists "maintenance can delete parts" on public.repair_parts;
create policy "repair parts select" on public.repair_parts for select to authenticated
  using (public.current_user_is_active_member(organization_id)
    and public.current_user_has_module(organization_id, $$maintenance$$));
create policy "repair parts insert" on public.repair_parts for insert to authenticated
  with check (public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, $$maintenance$$));
create policy "repair parts delete" on public.repair_parts for delete to authenticated
  using (public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, $$maintenance$$));

-- complaints: claims
drop policy if exists "claims can read complaints" on public.complaints;
drop policy if exists "claims can insert complaints" on public.complaints;
drop policy if exists "claims can update complaints" on public.complaints;
drop policy if exists "claims can delete complaints" on public.complaints;
create policy "complaints select" on public.complaints for select to authenticated
  using (public.current_user_is_active_member(organization_id)
    and public.current_user_has_module(organization_id, $$claims$$));
create policy "complaints insert" on public.complaints for insert to authenticated
  with check (public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, $$claims$$)
    and recorded_by = auth.uid());
create policy "complaints update" on public.complaints for update to authenticated
  using (public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, $$claims$$))
  with check (public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, $$claims$$));
create policy "complaints delete" on public.complaints for delete to authenticated
  using (public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, $$claims$$));

-- vehicle_tasks: fleet
drop policy if exists "fleet can read vehicle tasks" on public.vehicle_tasks;
drop policy if exists "fleet can insert vehicle tasks" on public.vehicle_tasks;
drop policy if exists "fleet can update vehicle tasks" on public.vehicle_tasks;
drop policy if exists "fleet can delete vehicle tasks" on public.vehicle_tasks;
create policy "vehicle tasks select" on public.vehicle_tasks for select to authenticated
  using (public.current_user_is_active_member(organization_id)
    and public.current_user_has_module(organization_id, $$fleet$$));
create policy "vehicle tasks write" on public.vehicle_tasks for all to authenticated
  using (public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, $$fleet$$))
  with check (public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, $$fleet$$));

-- vehicle_documents: fleet|maintenance
drop policy if exists "fleet can read vehicle documents" on public.vehicle_documents;
drop policy if exists "fleet can insert vehicle documents" on public.vehicle_documents;
drop policy if exists "fleet can update vehicle documents" on public.vehicle_documents;
drop policy if exists "fleet can delete vehicle documents" on public.vehicle_documents;
create policy "vehicle documents select" on public.vehicle_documents for select to authenticated
  using (public.current_user_is_active_member(organization_id) and (
    public.current_user_has_module(organization_id, $$fleet$$)
    or public.current_user_has_module(organization_id, $$maintenance$$)));
create policy "vehicle documents write" on public.vehicle_documents for all to authenticated
  using (public.current_user_is_active_member(organization_id) and (
    public.current_user_can_edit_module(organization_id, $$fleet$$)
    or public.current_user_can_edit_module(organization_id, $$maintenance$$)))
  with check (public.current_user_is_active_member(organization_id) and (
    public.current_user_can_edit_module(organization_id, $$fleet$$)
    or public.current_user_can_edit_module(organization_id, $$maintenance$$)));

-- vehicle_inspections: inspection|fleet (insert + delete)
drop policy if exists "inspection can read inspections" on public.vehicle_inspections;
drop policy if exists "inspection can insert inspections" on public.vehicle_inspections;
drop policy if exists "inspection can delete inspections" on public.vehicle_inspections;
create policy "inspections select" on public.vehicle_inspections for select to authenticated
  using (public.current_user_is_active_member(organization_id) and (
    public.current_user_has_module(organization_id, $$inspection$$)
    or public.current_user_has_module(organization_id, $$fleet$$)));
create policy "inspections insert" on public.vehicle_inspections for insert to authenticated
  with check (public.current_user_is_active_member(organization_id)
    and (public.current_user_can_edit_module(organization_id, $$inspection$$)
      or public.current_user_can_edit_module(organization_id, $$fleet$$))
    and inspected_by = auth.uid());
create policy "inspections delete" on public.vehicle_inspections for delete to authenticated
  using (public.current_user_is_active_member(organization_id) and (
    public.current_user_can_edit_module(organization_id, $$inspection$$)
    or public.current_user_can_edit_module(organization_id, $$fleet$$)));

commit;
