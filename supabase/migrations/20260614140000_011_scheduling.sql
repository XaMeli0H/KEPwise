-- supabase/migrations/20260614140000_011_scheduling.sql

create type public.leave_type as enum ('vacation', 'unpaid', 'other');
create type public.leave_status as enum ('planned', 'approved');

-- GLS route reference.
create table public.tours (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  tour_number text not null,
  zone text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, tour_number)
);

create index tours_org_idx on public.tours (organization_id);

create trigger tours_set_updated_at
  before update on public.tours
  for each row execute function public.set_updated_at();

-- Vehicles reference a tour. The legacy text column gls_tour_number stays for now
-- (the Fleet UI still reads it); tour_id is the structured replacement, backfilled
-- by the seed. A later migration can drop gls_tour_number once the UI moves over.
alter table public.vehicles
  add column tour_id uuid references public.tours (id) on delete set null;

create index vehicles_tour_id_idx on public.vehicles (tour_id);

-- Non-health absences (vacation, unpaid, other). Health absence lives in sick_leaves (T1).
create table public.leaves (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  leave_type public.leave_type not null default 'vacation',
  starts_on date not null,
  ends_on date not null,
  status public.leave_status not null default 'planned',
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null
);

create index leaves_employee_idx on public.leaves (employee_id);
create index leaves_org_range_idx on public.leaves (organization_id, starts_on, ends_on);

create trigger leaves_set_updated_at
  before update on public.leaves
  for each row execute function public.set_updated_at();

alter table public.tours enable row level security;
alter table public.leaves enable row level security;

-- Tours: read for admin/fleet/scheduling; manage for admin/fleet/scheduling.
create policy "scheduling can read tours"
  on public.tours for select
  to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet')
      or public.current_user_has_module(organization_id, 'scheduling')
    )
  );

create policy "scheduling can manage tours"
  on public.tours for all
  to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet')
      or public.current_user_has_module(organization_id, 'scheduling')
    )
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet')
      or public.current_user_has_module(organization_id, 'scheduling')
    )
  );

-- Leaves: read for admin/scheduling/hr/fleet; manage for admin/scheduling/hr
-- (Petru, the operations coordinator with the scheduling module, plans them).
create policy "scheduling can read leaves"
  on public.leaves for select
  to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'scheduling')
      or public.current_user_has_module(organization_id, 'hr')
      or public.current_user_has_module(organization_id, 'fleet')
    )
  );

create policy "scheduling can manage leaves"
  on public.leaves for all
  to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'scheduling')
      or public.current_user_has_module(organization_id, 'hr')
    )
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'scheduling')
      or public.current_user_has_module(organization_id, 'hr')
    )
  );
