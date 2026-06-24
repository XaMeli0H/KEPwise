-- supabase/migrations/20260624120100_026_vehicle_tasks.sql
-- Задачи на конкретное авто (поменять шины, подготовить к продаже и т.д.).
-- Маршрутизируются ответственному за автопарк (org_responsibilities.fleet).
-- Доступ: модуль 'fleet' (+admin). Это рабочие задачи (mutable), не аудит-история.

create type public.vehicle_task_status as enum ('open', 'done');
create type public.vehicle_task_type as enum (
  'tires',
  'prepare_sale',
  'cleaning',
  'inspection_prep',
  'document',
  'other'
);

create table public.vehicle_tasks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  title text not null,
  description text not null default '',
  task_type public.vehicle_task_type not null default 'other',
  status public.vehicle_task_status not null default 'open',
  assigned_to uuid references public.organization_members (id) on delete set null,
  due_date date,
  created_by uuid references auth.users (id) on delete set null,
  done_at timestamptz,
  done_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index vehicle_tasks_org_open_idx
  on public.vehicle_tasks (organization_id)
  where status = 'open';
create index vehicle_tasks_vehicle_idx on public.vehicle_tasks (vehicle_id);

create trigger vehicle_tasks_set_updated_at
before update on public.vehicle_tasks
for each row execute function public.set_updated_at();

alter table public.vehicle_tasks enable row level security;

create policy "fleet can read vehicle tasks"
  on public.vehicle_tasks for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet'))
  );
create policy "fleet can insert vehicle tasks"
  on public.vehicle_tasks for insert to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet'))
  );
create policy "fleet can update vehicle tasks"
  on public.vehicle_tasks for update to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet'))
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet'))
  );
create policy "fleet can delete vehicle tasks"
  on public.vehicle_tasks for delete to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet'))
  );
