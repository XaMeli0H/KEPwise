-- supabase/migrations/20260623120000_023_responsibilities.sql
-- Ответственные по категориям. Один член организации — владелец категории работ
-- (на него маршрутизируются задачи по авто и напоминания об осмотре). Программа
-- сейчас офисная, поэтому "ответственный" = активный член организации.
-- RLS: читать может активный член, назначать — только админ.

create type public.responsibility_category as enum (
  'fleet',
  'inspection',
  'maintenance',
  'claims',
  'hr',
  'scheduling',
  'fuel'
);

create table public.org_responsibilities (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  category public.responsibility_category not null,
  member_id uuid not null references public.organization_members (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, category)
);

create index org_responsibilities_org_idx on public.org_responsibilities (organization_id);

create trigger org_responsibilities_set_updated_at
before update on public.org_responsibilities
for each row execute function public.set_updated_at();

alter table public.org_responsibilities enable row level security;

create policy "members can read responsibilities"
  on public.org_responsibilities for select to authenticated
  using (public.current_user_is_active_member(organization_id));

create policy "admins can manage responsibilities"
  on public.org_responsibilities for all to authenticated
  using (public.current_user_is_org_admin(organization_id))
  with check (public.current_user_is_org_admin(organization_id));

-- Члены одной организации должны видеть имена друг друга (дропдаун ответственных,
-- назначение задач, страница команды). Раньше profiles читались только свои.
create policy "members can read co-member profiles"
  on public.profiles for select to authenticated
  using (
    exists (
      select 1
      from public.organization_members me
      join public.organization_members them
        on them.organization_id = me.organization_id
      where me.user_id = auth.uid()
        and me.is_active
        and them.user_id = public.profiles.id
        and them.is_active
    )
  );

