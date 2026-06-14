create extension if not exists "pgcrypto";

create type public.member_role as enum (
  'admin',
  'operations',
  'fleet',
  'maintenance',
  'claims',
  'hr',
  'foreman'
);

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  vehicle_limit integer not null default 35 check (vehicle_limit > 0),
  created_at timestamptz not null default now()
);

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default '',
  locale text not null default 'de' check (locale in ('de', 'ru', 'ro', 'en', 'tr', 'pl')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.organization_members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.member_role not null default 'foreman',
  module_access jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, user_id)
);

create index organization_members_user_id_idx on public.organization_members (user_id);
create index organization_members_org_id_idx on public.organization_members (organization_id);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, locale)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    coalesce(new.raw_user_meta_data ->> 'locale', 'de')
  );
  return new;
end;
$$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

create or replace function public.current_user_is_active_member(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.organization_members m
    where m.organization_id = p_org_id
      and m.user_id = auth.uid()
      and m.is_active
  );
$$;

create or replace function public.current_user_is_org_admin(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.organization_members m
    where m.organization_id = p_org_id
      and m.user_id = auth.uid()
      and m.is_active
      and m.role = 'admin'
  );
$$;

create or replace function public.current_user_has_module(p_org_id uuid, p_module text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.organization_members m
    where m.organization_id = p_org_id
      and m.user_id = auth.uid()
      and m.is_active
      and (
        m.role = 'admin'
        or coalesce((m.module_access ->> p_module)::boolean, false)
      )
  );
$$;

grant execute on function public.current_user_is_active_member(uuid) to authenticated;
grant execute on function public.current_user_is_org_admin(uuid) to authenticated;
grant execute on function public.current_user_has_module(uuid, text) to authenticated;

alter table public.organizations enable row level security;
alter table public.profiles enable row level security;
alter table public.organization_members enable row level security;

create policy "members can read their organizations"
  on public.organizations for select
  to authenticated
  using (
    exists (
      select 1 from public.organization_members m
      where m.organization_id = organizations.id
        and m.user_id = auth.uid()
        and m.is_active
    )
  );

create policy "admins can update their organizations"
  on public.organizations for update
  to authenticated
  using (public.current_user_is_org_admin(id))
  with check (public.current_user_is_org_admin(id));

create policy "users can read own profile"
  on public.profiles for select
  to authenticated
  using (id = auth.uid());

create policy "users can update own profile"
  on public.profiles for update
  to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

create policy "members can read org members"
  on public.organization_members for select
  to authenticated
  using (public.current_user_is_active_member(organization_id));

create policy "admins can manage org members"
  on public.organization_members for all
  to authenticated
  using (public.current_user_is_org_admin(organization_id))
  with check (public.current_user_is_org_admin(organization_id));
