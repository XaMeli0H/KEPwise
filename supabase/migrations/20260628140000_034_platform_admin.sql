-- 034: платформенный (системный) админ — уровень НАД организациями.
-- Выдаётся ТОЛЬКО вручную в БД (нет UI). Один байпас is_platform_admin() подмешан в RLS-хелверы —
-- все таблицы пускают платформенного админа в любую организацию. Каждый заход логируется.

begin;

-- Allowlist платформенных админов.
create table if not exists public.platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.platform_admins enable row level security;
-- Пользователь может прочитать только свою строку (нужно getSessionContext).
create policy "self read platform_admins" on public.platform_admins for select to authenticated
  using (user_id = auth.uid());

-- Хелпер байпаса (security definer — читает allowlist, обходя RLS).
create or replace function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = public as $fn$
  select exists (select 1 from public.platform_admins p where p.user_id = auth.uid());
$fn$;
grant execute on function public.is_platform_admin() to authenticated;

-- Аудит доступа платформенного админа.
create table if not exists public.platform_access_log (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid not null references auth.users (id) on delete cascade,
  organization_id uuid references public.organizations (id) on delete set null,
  action text not null,
  created_at timestamptz not null default now()
);
create index if not exists platform_access_log_created_idx on public.platform_access_log (created_at desc);
alter table public.platform_access_log enable row level security;
create policy "platform admin reads access log" on public.platform_access_log for select to authenticated
  using (public.is_platform_admin());
create policy "platform admin writes access log" on public.platform_access_log for insert to authenticated
  with check (public.is_platform_admin() and admin_user_id = auth.uid());

-- Байпас в 4 хелвера: platform admin проходит любую проверку.
create or replace function public.current_user_is_active_member(p_org_id uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select public.is_platform_admin() or exists (
    select 1 from public.organization_members m
    where m.organization_id = p_org_id and m.user_id = auth.uid() and m.is_active
  );
$fn$;

create or replace function public.current_user_is_org_admin(p_org_id uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select public.is_platform_admin() or exists (
    select 1 from public.organization_members m
    where m.organization_id = p_org_id and m.user_id = auth.uid() and m.is_active
      and (m.is_owner or (m.module_access ->> $$admin$$) = $$edit$$)
  );
$fn$;

create or replace function public.current_user_has_module(p_org_id uuid, p_module text)
returns boolean language sql stable security definer set search_path = public as $fn$
  select public.is_platform_admin() or exists (
    select 1 from public.organization_members m
    where m.organization_id = p_org_id and m.user_id = auth.uid() and m.is_active
      and (
        m.is_owner
        or (m.module_access ->> $$admin$$) = $$edit$$
        or (m.module_access ->> p_module) in ($$view$$, $$edit$$)
      )
  );
$fn$;

create or replace function public.current_user_can_edit_module(p_org_id uuid, p_module text)
returns boolean language sql stable security definer set search_path = public as $fn$
  select public.is_platform_admin() or exists (
    select 1 from public.organization_members m
    where m.organization_id = p_org_id and m.user_id = auth.uid() and m.is_active
      and (
        m.is_owner
        or (m.module_access ->> $$admin$$) = $$edit$$
        or (m.module_access ->> p_module) = $$edit$$
      )
  );
$fn$;

-- Прямые политики (не через хелверы) — добавить байпас.
drop policy if exists "members can read their organizations" on public.organizations;
create policy "members can read their organizations" on public.organizations for select to authenticated
  using (
    public.is_platform_admin()
    or exists (
      select 1 from public.organization_members m
      where m.organization_id = organizations.id and m.user_id = auth.uid() and m.is_active
    )
  );

-- Платформенный админ читает профили любой орг (имена сотрудников при заходе как компания).
create policy "platform admin reads all profiles" on public.profiles for select to authenticated
  using (public.is_platform_admin());

-- Платформенный админ создаёт организации (update лимита идёт через is_org_admin — уже с байпасом).
create policy "platform admin creates orgs" on public.organizations for insert to authenticated
  with check (public.is_platform_admin());

commit;
