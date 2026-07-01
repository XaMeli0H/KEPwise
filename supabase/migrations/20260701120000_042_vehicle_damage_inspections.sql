-- Осмотр фургона на повреждения (кликабельная схема, 5 видов). Отдельно от модуля обходов
-- (vehicle_inspections из 028) — здесь именно повреждения по зонам кузова.
-- Мультиарендность: organization_id + RLS через хелперы; доступ по модулю inspection/fleet.

create table if not exists public.vehicle_damage_inspections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null,
  status text not null default 'draft' check (status in ('draft', 'submitted')),
  created_at timestamptz not null default now(),
  submitted_at timestamptz
);
create index if not exists vehicle_damage_inspections_org_idx on public.vehicle_damage_inspections (organization_id);
create index if not exists vehicle_damage_inspections_vehicle_idx on public.vehicle_damage_inspections (vehicle_id);

create table if not exists public.vehicle_damage_marks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  inspection_id uuid not null references public.vehicle_damage_inspections (id) on delete cascade,
  view text not null check (view in ('front', 'rear', 'left', 'right', 'top')),
  zone_id text not null,
  label text not null,
  severity text check (severity in ('light', 'medium', 'severe')),
  comment text,
  photo_url text,
  created_at timestamptz not null default now()
);
create index if not exists vehicle_damage_marks_org_idx on public.vehicle_damage_marks (organization_id);
create index if not exists vehicle_damage_marks_inspection_idx on public.vehicle_damage_marks (inspection_id);

alter table public.vehicle_damage_inspections enable row level security;
alter table public.vehicle_damage_marks enable row level security;

create policy "damage inspections select" on public.vehicle_damage_inspections for select to authenticated
  using (public.current_user_is_active_member(organization_id)
    and (public.current_user_has_module(organization_id, 'inspection')
      or public.current_user_has_module(organization_id, 'fleet')));
create policy "damage inspections write" on public.vehicle_damage_inspections for all to authenticated
  using (public.current_user_is_active_member(organization_id)
    and (public.current_user_can_edit_module(organization_id, 'inspection')
      or public.current_user_can_edit_module(organization_id, 'fleet')))
  with check (public.current_user_is_active_member(organization_id)
    and (public.current_user_can_edit_module(organization_id, 'inspection')
      or public.current_user_can_edit_module(organization_id, 'fleet')));

create policy "damage marks select" on public.vehicle_damage_marks for select to authenticated
  using (public.current_user_is_active_member(organization_id)
    and (public.current_user_has_module(organization_id, 'inspection')
      or public.current_user_has_module(organization_id, 'fleet')));
create policy "damage marks write" on public.vehicle_damage_marks for all to authenticated
  using (public.current_user_is_active_member(organization_id)
    and (public.current_user_can_edit_module(organization_id, 'inspection')
      or public.current_user_can_edit_module(organization_id, 'fleet')))
  with check (public.current_user_is_active_member(organization_id)
    and (public.current_user_can_edit_module(organization_id, 'inspection')
      or public.current_user_can_edit_module(organization_id, 'fleet')));
