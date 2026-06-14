create type public.vehicle_status as enum (
  'active',
  'at_base',
  'in_maintenance',
  'out_of_service',
  'reserved'
);

create type public.vehicle_type as enum (
  'van',
  'truck_small',
  'truck_large',
  'other'
);

create table public.vehicles (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  fleet_number text not null,
  plate_number text not null,
  vehicle_type public.vehicle_type not null default 'van',
  make text not null default '',
  model text not null default '',
  year integer check (year is null or year between 1990 and 2100),
  vin text,
  current_odometer integer not null default 0 check (current_odometer >= 0),
  last_service_odometer integer not null default 0 check (last_service_odometer >= 0),
  service_interval_km integer not null default 15000 check (service_interval_km > 0),
  status public.vehicle_status not null default 'at_base',
  avg_fuel_consumption numeric(5, 2) check (avg_fuel_consumption is null or avg_fuel_consumption > 0),
  assigned_employee_id uuid references public.employees (id) on delete set null,
  gls_tour_number text,
  postal_code text,
  geo_zone text,
  warranty_expires_at date,
  warranty_dealer_name text,
  has_scanner boolean not null default false,
  has_fire_extinguisher boolean not null default false,
  has_cargo_net boolean not null default false,
  has_blaue_mappe boolean not null default false,
  equipment_custom jsonb not null default '{}'::jsonb,
  is_archived boolean not null default false,
  archived_at timestamptz,
  replacement_suggested_vehicle_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, fleet_number)
);

alter table public.vehicles
  add constraint vehicles_replacement_fk
  foreign key (replacement_suggested_vehicle_id)
  references public.vehicles (id) on delete set null;

create table public.vehicle_odometer_entries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  odometer integer not null check (odometer >= 0),
  recorded_at timestamptz not null default now(),
  recorded_by uuid not null references auth.users (id) on delete restrict,
  comment text not null default ''
);

create table public.vehicle_assignments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete restrict,
  assigned_at timestamptz not null default now(),
  released_at timestamptz,
  assigned_by uuid not null references auth.users (id) on delete restrict,
  comment text not null default ''
);

create table public.vehicle_status_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  previous_status public.vehicle_status,
  new_status public.vehicle_status not null,
  event_type text not null default 'status_change',
  actor_id uuid not null references auth.users (id) on delete restrict,
  comment text not null default '',
  created_at timestamptz not null default now()
);

create table public.postal_zones (
  postal_code text primary key,
  geo_zone text not null,
  country_code text not null default 'DE',
  resolved_at timestamptz not null default now()
);

create index vehicles_org_id_idx on public.vehicles (organization_id);
create index vehicles_assigned_employee_idx on public.vehicles (assigned_employee_id);
create index vehicle_odometer_vehicle_id_idx on public.vehicle_odometer_entries (vehicle_id);
create index vehicle_assignments_vehicle_id_idx on public.vehicle_assignments (vehicle_id);
create index vehicle_status_events_vehicle_id_idx on public.vehicle_status_events (vehicle_id);

create trigger vehicles_set_updated_at
before update on public.vehicles
for each row execute function public.set_updated_at();

alter table public.vehicles enable row level security;
alter table public.vehicle_odometer_entries enable row level security;
alter table public.vehicle_assignments enable row level security;
alter table public.vehicle_status_events enable row level security;
alter table public.postal_zones enable row level security;

create policy "fleet module can read vehicles"
  on public.vehicles for select
  to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet')
    )
  );

create policy "fleet module can manage vehicles"
  on public.vehicles for all
  to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet')
    )
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet')
    )
  );

create policy "fleet module can read odometer entries"
  on public.vehicle_odometer_entries for select
  to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet')
    )
  );

create policy "fleet module can insert odometer entries"
  on public.vehicle_odometer_entries for insert
  to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet')
    )
  );

create policy "fleet module can read assignments"
  on public.vehicle_assignments for select
  to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet')
      or public.current_user_has_module(organization_id, 'scheduling')
    )
  );

create policy "fleet module can manage assignments"
  on public.vehicle_assignments for all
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

create policy "fleet module can read status events"
  on public.vehicle_status_events for select
  to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet')
    )
  );

create policy "fleet module can insert status events"
  on public.vehicle_status_events for insert
  to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet')
    )
  );

create policy "authenticated can read postal zones cache"
  on public.postal_zones for select
  to authenticated
  using (true);

create policy "authenticated can upsert postal zones cache"
  on public.postal_zones for insert
  to authenticated
  with check (true);

create policy "authenticated can update postal zones cache"
  on public.postal_zones for update
  to authenticated
  using (true)
  with check (true);
