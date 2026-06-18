-- supabase/migrations/20260618130000_015_fuel.sql
-- T4 Топливо: помесячный учёт расхода по авто. Один ответственный вносит за месяц
-- одометр (на конец месяца) и литры. Приложение считает км, л/100км, тренд и флаг аномалии.
-- Новый модуль доступа: 'fuel'. RLS-паттерн как у fleet (admin через is_org_admin OR has_module).

create table public.fuel_entries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  period_month date not null,                       -- нормализуется к 1-му числу месяца
  odometer integer not null check (odometer >= 0),  -- показание на конец месяца
  liters numeric(8, 2) not null check (liters >= 0),
  recorded_by uuid not null references auth.users (id) on delete restrict,
  recorded_at timestamptz not null default now(),
  comment text not null default '',
  updated_at timestamptz not null default now(),
  unique (vehicle_id, period_month)
);

create index fuel_entries_org_vehicle_period_idx
  on public.fuel_entries (organization_id, vehicle_id, period_month desc);

create trigger fuel_entries_set_updated_at
before update on public.fuel_entries
for each row execute function public.set_updated_at();

alter table public.fuel_entries enable row level security;

create policy "fuel module can read fuel entries"
  on public.fuel_entries for select
  to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fuel')
    )
  );

create policy "fuel module can insert fuel entries"
  on public.fuel_entries for insert
  to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fuel')
    )
    and recorded_by = auth.uid()
  );

create policy "fuel module can update fuel entries"
  on public.fuel_entries for update
  to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fuel')
    )
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fuel')
    )
  );

create policy "fuel module can delete fuel entries"
  on public.fuel_entries for delete
  to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fuel')
    )
  );
