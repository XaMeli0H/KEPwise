-- 062: запрос платформенного оператора на доступ к данным организации.
-- Вместо отказа при support_access_enabled=false оператор отправляет запрос;
-- владелец/админ организации одобряет (=> support_access_enabled + support_consent_at)
-- или отклоняет. История append-only-ish: единственный переход pending -> approved/rejected.

begin;

create table if not exists public.platform_access_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  requested_by uuid not null references auth.users (id) on delete cascade,
  reason text not null check (btrim(reason) <> ''),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  -- pending без момента решения; решённый — с ним. decided_by намеренно не в
  -- check: FK on delete set null не должен ломать строку при удалении юзера.
  check ((status = 'pending') = (decided_at is null)),
  check (status <> 'pending' or decided_by is null)
);

-- Один активный запрос на организацию (идемпотентность + защита от спама).
create unique index if not exists platform_access_requests_one_pending
  on public.platform_access_requests (organization_id)
  where status = 'pending';

-- История по организации (журналы в настройках / кабинете).
create index if not exists platform_access_requests_org_created_idx
  on public.platform_access_requests (organization_id, created_at desc);

-- Append-only-гард (по образцу 060): единственный разрешённый update —
-- переход pending -> approved/rejected с заполнением decided_at при
-- неизменности всех остальных колонок.
create or replace function public.platform_access_requests_append_only()
returns trigger
language plpgsql
as $$
begin
  if old.status = 'pending'
    and new.status in ('approved', 'rejected')
    and new.decided_at is not null
    and new.id = old.id
    and new.organization_id = old.organization_id
    and new.requested_by = old.requested_by
    and new.reason = old.reason
    and new.created_at = old.created_at
  then
    return new;
  end if;
  raise exception 'platform_access_requests: only pending -> approved/rejected transition is allowed';
end;
$$;

create trigger platform_access_requests_append_only
before update on public.platform_access_requests
for each row execute function public.platform_access_requests_append_only();

-- Админ организации БЕЗ платформенного байпаса: решение по запросу принимает
-- только реальный владелец/админ клиента — оператор с активной support-сессией
-- не должен одобрять собственный запрос (образец: current_user_is_active_member_direct, 060).
create or replace function public.current_user_is_org_admin_direct(p_org_id uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select exists (
    select 1 from public.organization_members m
    where m.organization_id = p_org_id and m.user_id = auth.uid() and m.is_active
      and (m.is_owner or (m.module_access ->> $$admin$$) = $$edit$$)
  );
$fn$;
grant execute on function public.current_user_is_org_admin_direct(uuid) to authenticated;

alter table public.platform_access_requests enable row level security;

-- Оператор читает все запросы: чип «запрос отправлен» в кабинете показывается
-- независимо от того, какой из операторов его создал (pending уникален per-org).
create policy "platform admin reads access requests"
  on public.platform_access_requests for select to authenticated
  using (public.is_platform_admin());

-- Оператор создаёт только от своего имени и только pending.
create policy "platform admin creates access requests"
  on public.platform_access_requests for insert to authenticated
  with check (
    public.is_platform_admin()
    and requested_by = auth.uid()
    and status = 'pending'
    and decided_by is null
    and decided_at is null
  );

-- Админ клиента видит запросы своей организации (баннер + история).
create policy "org admins read their access requests"
  on public.platform_access_requests for select to authenticated
  using (public.current_user_is_org_admin_direct(organization_id));

-- Админ клиента решает по pending от своего имени. Переход и неизменность
-- остальных колонок дополнительно держит триггер (двухслойная защита).
create policy "org admins decide their access requests"
  on public.platform_access_requests for update to authenticated
  using (public.current_user_is_org_admin_direct(organization_id) and status = 'pending')
  with check (
    public.current_user_is_org_admin_direct(organization_id)
    and status in ('approved', 'rejected')
    and decided_by = auth.uid()
  );

commit;
