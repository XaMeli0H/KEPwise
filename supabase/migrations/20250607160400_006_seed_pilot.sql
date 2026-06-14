-- Dev/pilot seed. Run after creating auth users via scripts/seed-pilot.ts

create or replace function public.seed_pilot_organization()
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org_id uuid;
begin
  select id into v_org_id from public.organizations where name = 'GLS Pilot' limit 1;

  if v_org_id is null then
    insert into public.organizations (name, vehicle_limit)
    values ('GLS Pilot', 60)
    returning id into v_org_id;
  end if;

  return v_org_id;
end;
$$;

grant execute on function public.seed_pilot_organization() to authenticated;
