-- supabase/migrations/20260626120000_028_vehicle_inspections.sql
-- Обход авто (периодический осмотр, раз в 2 месяца). Append-only история:
-- каждый осмотр = новая строка. Записываем чеклист оснащения, состояние 0–10
-- и пробег. Доступ: модуль 'inspection' или 'fleet' (+admin).

create table public.vehicle_inspections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  inspected_on date not null default current_date,
  odometer integer check (odometer is null or odometer >= 0),
  condition smallint check (condition is null or (condition >= 0 and condition <= 10)),
  equipment jsonb not null default '{}'::jsonb,
  notes text not null default '',
  inspected_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create index vehicle_inspections_org_idx on public.vehicle_inspections (organization_id);
create index vehicle_inspections_vehicle_idx
  on public.vehicle_inspections (vehicle_id, inspected_on desc);

alter table public.vehicle_inspections enable row level security;

create policy "inspection can read inspections"
  on public.vehicle_inspections for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'inspection')
      or public.current_user_has_module(organization_id, 'fleet'))
  );
create policy "inspection can insert inspections"
  on public.vehicle_inspections for insert to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'inspection')
      or public.current_user_has_module(organization_id, 'fleet'))
    and inspected_by = auth.uid()
  );
create policy "inspection can delete inspections"
  on public.vehicle_inspections for delete to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'inspection')
      or public.current_user_has_module(organization_id, 'fleet'))
  );
