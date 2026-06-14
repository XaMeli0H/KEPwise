create type public.health_status as enum ('green', 'yellow', 'red');

create type public.notification_kind as enum (
  'service_due',
  'vehicle_archived',
  'replacement_suggested',
  'general'
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  vehicle_id uuid references public.vehicles (id) on delete cascade,
  kind public.notification_kind not null default 'general',
  title text not null,
  body text not null default '',
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index notifications_org_id_idx on public.notifications (organization_id);
create index notifications_unread_idx on public.notifications (organization_id, is_read)
  where not is_read;

alter table public.notifications enable row level security;

create policy "members can read notifications"
  on public.notifications for select
  to authenticated
  using (public.current_user_is_active_member(organization_id));

create policy "members can update notifications"
  on public.notifications for update
  to authenticated
  using (public.current_user_is_active_member(organization_id))
  with check (public.current_user_is_active_member(organization_id));

create or replace function public.calc_km_until_service(
  p_current_odometer integer,
  p_last_service_odometer integer,
  p_service_interval_km integer
)
returns integer
language sql
immutable
as $$
  select (p_last_service_odometer + p_service_interval_km) - p_current_odometer;
$$;

create or replace function public.calc_health_status(
  p_current_odometer integer,
  p_last_service_odometer integer,
  p_service_interval_km integer
)
returns public.health_status
language sql
immutable
as $$
  select case
    when public.calc_km_until_service(p_current_odometer, p_last_service_odometer, p_service_interval_km) <= 500
      then 'red'::public.health_status
    when public.calc_km_until_service(p_current_odometer, p_last_service_odometer, p_service_interval_km) <= 2000
      then 'yellow'::public.health_status
    else 'green'::public.health_status
  end;
$$;

create or replace view public.vehicle_health
with (security_invoker = true)
as
select
  v.id,
  v.organization_id,
  v.fleet_number,
  v.plate_number,
  v.status,
  v.current_odometer,
  v.last_service_odometer,
  v.service_interval_km,
  public.calc_km_until_service(v.current_odometer, v.last_service_odometer, v.service_interval_km) as km_until_service,
  public.calc_health_status(v.current_odometer, v.last_service_odometer, v.service_interval_km) as health_status,
  (v.last_service_odometer + v.service_interval_km) as next_service_odometer
from public.vehicles v
where not v.is_archived;

grant select on public.vehicle_health to authenticated;

create or replace function public.sync_service_notifications()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_km integer;
  v_health public.health_status;
begin
  if new.is_archived then
    return new;
  end if;

  v_km := public.calc_km_until_service(new.current_odometer, new.last_service_odometer, new.service_interval_km);
  v_health := public.calc_health_status(new.current_odometer, new.last_service_odometer, new.service_interval_km);

  if v_health in ('yellow', 'red') then
    if not exists (
      select 1
      from public.notifications n
      where n.vehicle_id = new.id
        and n.kind = 'service_due'
        and n.created_at > now() - interval '7 days'
        and not n.is_read
    ) then
      insert into public.notifications (organization_id, vehicle_id, kind, title, body)
      values (
        new.organization_id,
        new.id,
        'service_due',
        format('Service due: %s', new.fleet_number),
        format('Vehicle %s needs service in %s km.', new.fleet_number, v_km)
      );
    end if;
  end if;

  return new;
end;
$$;

create trigger vehicles_sync_service_notifications
after insert or update of current_odometer, last_service_odometer, service_interval_km
on public.vehicles
for each row
when (not new.is_archived)
execute function public.sync_service_notifications();

create or replace function public.suggest_replacement_vehicle(p_vehicle_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid;
  v_type public.vehicle_type;
  v_zone text;
  v_candidate uuid;
begin
  select organization_id, vehicle_type, geo_zone
  into v_org, v_type, v_zone
  from public.vehicles
  where id = p_vehicle_id;

  select v.id
  into v_candidate
  from public.vehicles v
  where v.organization_id = v_org
    and not v.is_archived
    and v.id <> p_vehicle_id
    and v.assigned_employee_id is null
    and v.status in ('active', 'at_base', 'reserved')
    and v.vehicle_type = v_type
    and (v_zone is null or v.geo_zone = v_zone or v.geo_zone is null)
  order by v.fleet_number
  limit 1;

  return v_candidate;
end;
$$;

grant execute on function public.suggest_replacement_vehicle(uuid) to authenticated;
