-- supabase/migrations/20260618140000_016_maintenance.sql
-- T5 Ремонт и запчасти (M4). Модуль доступа: 'maintenance'. RLS-паттерн как fleet.

create type public.repair_severity as enum ('minor', 'major');
create type public.repair_status as enum ('open', 'in_progress', 'done');

create table public.repairs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  occurred_on date not null,
  severity public.repair_severity not null default 'minor',
  description text not null,
  is_external boolean not null default false,
  service_name text not null default '',
  under_warranty boolean not null default false,
  status public.repair_status not null default 'open',
  labor_cost numeric(10, 2) not null default 0 check (labor_cost >= 0),
  invoice_number text not null default '',
  odometer integer check (odometer is null or odometer >= 0),
  comment text not null default '',
  recorded_by uuid not null references auth.users (id) on delete restrict,
  recorded_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.repair_parts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  repair_id uuid not null references public.repairs (id) on delete cascade,
  name text not null,
  part_number text not null default '',
  supplier text not null default '',
  cost numeric(10, 2) not null default 0 check (cost >= 0),
  install_odometer integer check (install_odometer is null or install_odometer >= 0),
  created_at timestamptz not null default now()
);

create index repairs_org_vehicle_date_idx
  on public.repairs (organization_id, vehicle_id, occurred_on desc);
create index repair_parts_repair_idx on public.repair_parts (repair_id);

create trigger repairs_set_updated_at
before update on public.repairs
for each row execute function public.set_updated_at();

alter table public.repairs enable row level security;
alter table public.repair_parts enable row level security;

-- repairs
create policy "maintenance can read repairs"
  on public.repairs for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'maintenance'))
  );
create policy "maintenance can insert repairs"
  on public.repairs for insert to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'maintenance'))
    and recorded_by = auth.uid()
  );
create policy "maintenance can update repairs"
  on public.repairs for update to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'maintenance'))
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'maintenance'))
  );
create policy "maintenance can delete repairs"
  on public.repairs for delete to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'maintenance'))
  );

-- repair_parts (same module gate)
create policy "maintenance can read parts"
  on public.repair_parts for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'maintenance'))
  );
create policy "maintenance can insert parts"
  on public.repair_parts for insert to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'maintenance'))
  );
create policy "maintenance can delete parts"
  on public.repair_parts for delete to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'maintenance'))
  );
