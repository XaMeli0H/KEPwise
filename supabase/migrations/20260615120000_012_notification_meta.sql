-- supabase/migrations/20260615120000_012_notification_meta.sql

-- Structured params for localized rendering at display time (title/body kept as
-- a neutral fallback for non-UI consumers / older rows).
alter table public.notifications
  add column meta jsonb not null default '{}'::jsonb;

-- Rewrite the service-notification trigger to also store {fleet_number, km}.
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
      insert into public.notifications (organization_id, vehicle_id, kind, title, body, meta)
      values (
        new.organization_id,
        new.id,
        'service_due',
        format('Service due: %s', new.fleet_number),
        format('Vehicle %s needs service in %s km.', new.fleet_number, v_km),
        jsonb_build_object('fleet_number', new.fleet_number, 'km', v_km)
      );
    end if;
  end if;

  return new;
end;
$$;
