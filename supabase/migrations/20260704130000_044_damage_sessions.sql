-- Сессии осмотра повреждений: виновник, подписи трёх сторон, оценка ремонта,
-- кузовной ремонт (закрытие меток без удаления), email бюро.
-- Доказательная сила: submitted-осмотры и все связанные строки неизменяемы (RLS ниже).

-- 1. Осмотр: виновник + оценка
alter table public.vehicle_damage_inspections
  add column if not exists culprit_employee_id uuid references public.employees (id) on delete set null,
  add column if not exists culprit_note text,
  add column if not exists repair_cost_estimate numeric(10,2) check (repair_cost_estimate >= 0),
  add column if not exists estimate_note text;

-- 2. Подписи (append-only)
create table if not exists public.vehicle_damage_signatures (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  inspection_id uuid not null references public.vehicle_damage_inspections (id) on delete cascade,
  role text not null check (role in ('driver', 'inspector', 'witness')),
  signer_employee_id uuid references public.employees (id) on delete set null,
  signer_user_id uuid references auth.users (id) on delete set null,
  signer_name text not null,
  signature_path text not null,
  signed_at timestamptz not null default now(),
  unique (inspection_id, role)
);
create index if not exists vehicle_damage_signatures_org_idx on public.vehicle_damage_signatures (organization_id);
create index if not exists vehicle_damage_signatures_inspection_idx on public.vehicle_damage_signatures (inspection_id);

-- 3. Кузовной ремонт (append-only)
create table if not exists public.vehicle_damage_repairs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null,
  note text,
  repaired_at date not null default current_date,
  created_at timestamptz not null default now()
);
create index if not exists vehicle_damage_repairs_org_idx on public.vehicle_damage_repairs (organization_id);
create index if not exists vehicle_damage_repairs_vehicle_idx on public.vehicle_damage_repairs (vehicle_id);

create table if not exists public.vehicle_damage_repair_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  repair_id uuid not null references public.vehicle_damage_repairs (id) on delete cascade,
  mark_id uuid not null references public.vehicle_damage_marks (id) on delete cascade,
  resolution text not null check (resolution in ('repaired', 'replaced')),
  created_at timestamptz not null default now(),
  unique (mark_id)
);
create index if not exists vehicle_damage_repair_items_org_idx on public.vehicle_damage_repair_items (organization_id);
create index if not exists vehicle_damage_repair_items_repair_idx on public.vehicle_damage_repair_items (repair_id);

-- 4. Email бюро
alter table public.organizations
  add column if not exists damage_report_email text;

-- 5. RLS
alter table public.vehicle_damage_signatures enable row level security;
alter table public.vehicle_damage_repairs enable row level security;
alter table public.vehicle_damage_repair_items enable row level security;

-- Осмотры: правка/удаление только черновиков (submitted неизменяем).
drop policy if exists "damage inspections write" on public.vehicle_damage_inspections;
create policy "damage inspections insert" on public.vehicle_damage_inspections for insert to authenticated
  with check (public.current_user_is_active_member(organization_id)
    and (public.current_user_can_edit_module(organization_id, 'inspection')
      or public.current_user_can_edit_module(organization_id, 'fleet')));
create policy "damage inspections update draft" on public.vehicle_damage_inspections for update to authenticated
  using (status = 'draft'
    and public.current_user_is_active_member(organization_id)
    and (public.current_user_can_edit_module(organization_id, 'inspection')
      or public.current_user_can_edit_module(organization_id, 'fleet')))
  with check (public.current_user_is_active_member(organization_id)
    and (public.current_user_can_edit_module(organization_id, 'inspection')
      or public.current_user_can_edit_module(organization_id, 'fleet')));
create policy "damage inspections delete draft" on public.vehicle_damage_inspections for delete to authenticated
  using (status = 'draft'
    and public.current_user_is_active_member(organization_id)
    and (public.current_user_can_edit_module(organization_id, 'inspection')
      or public.current_user_can_edit_module(organization_id, 'fleet')));

-- Метки: только insert (+select из 042); update/delete-политик нет.
drop policy if exists "damage marks write" on public.vehicle_damage_marks;
create policy "damage marks insert" on public.vehicle_damage_marks for insert to authenticated
  with check (public.current_user_is_active_member(organization_id)
    and (public.current_user_can_edit_module(organization_id, 'inspection')
      or public.current_user_can_edit_module(organization_id, 'fleet')));

-- Подписи/ремонты/позиции: select + insert, без update/delete (append-only).
create policy "damage signatures select" on public.vehicle_damage_signatures for select to authenticated
  using (public.current_user_is_active_member(organization_id)
    and (public.current_user_has_module(organization_id, 'inspection')
      or public.current_user_has_module(organization_id, 'fleet')));
create policy "damage signatures insert" on public.vehicle_damage_signatures for insert to authenticated
  with check (public.current_user_is_active_member(organization_id)
    and (public.current_user_can_edit_module(organization_id, 'inspection')
      or public.current_user_can_edit_module(organization_id, 'fleet')));

create policy "damage repairs select" on public.vehicle_damage_repairs for select to authenticated
  using (public.current_user_is_active_member(organization_id)
    and (public.current_user_has_module(organization_id, 'inspection')
      or public.current_user_has_module(organization_id, 'fleet')));
create policy "damage repairs insert" on public.vehicle_damage_repairs for insert to authenticated
  with check (public.current_user_is_active_member(organization_id)
    and (public.current_user_can_edit_module(organization_id, 'inspection')
      or public.current_user_can_edit_module(organization_id, 'fleet')));

create policy "damage repair items select" on public.vehicle_damage_repair_items for select to authenticated
  using (public.current_user_is_active_member(organization_id)
    and (public.current_user_has_module(organization_id, 'inspection')
      or public.current_user_has_module(organization_id, 'fleet')));
create policy "damage repair items insert" on public.vehicle_damage_repair_items for insert to authenticated
  with check (public.current_user_is_active_member(organization_id)
    and (public.current_user_can_edit_module(organization_id, 'inspection')
      or public.current_user_can_edit_module(organization_id, 'fleet')));

-- 6. Storage: приватный бакет подписей ("<org_id>/<inspection_id>/<role>.png").
-- Отдельные политики (общий список бакетов из 008 не трогаем). Без delete: улика.
insert into storage.buckets (id, name, public)
values ('signatures', 'signatures', false)
on conflict (id) do nothing;

create policy "org members read signatures"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'signatures'
    and public.current_user_is_active_member(
      public.try_cast_uuid((storage.foldername(name))[1])
    )
  );

create policy "org members upload signatures"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'signatures'
    and public.current_user_is_active_member(
      public.try_cast_uuid((storage.foldername(name))[1])
    )
  );
