-- 127. Депо: несколько «комнат» внутри одной компании.
--
-- Решение 12.09 (docs/superpowers/specs/2026-09-12-depots-design.md): депо — это
-- организация с родителем. Компания = организация без родителя; она же — первое
-- депо, данные остаются на месте. Все политики 116 и все запросы приложения не
-- меняются: для базы депо — обычная организация.
--
-- Права одни на компанию и хранятся в каждой строке членства одинаковыми.
-- Чтобы рассинхрон был невозможен, у членства остаётся ОДИН путь записи —
-- функции ниже; прямая запись в organization_members для authenticated
-- снимается (политика «admins can manage org members» → только чтение).
-- Доступ к депо = строка членства; нет строки — депо для человека не
-- существует. is_active = аккаунт отключён во всей компании.

begin;
set local lock_timeout = '5s';

-- ── Родитель ─────────────────────────────────────────────────────────────────

alter table public.organizations
  add column if not exists parent_id uuid references public.organizations (id) on delete restrict;
create index if not exists organizations_parent_idx on public.organizations (parent_id);
comment on column public.organizations.parent_id is
  'Головная организация (компания) для депо; null — сама компания. Глубина одна.';

-- Глубина одна и никакого «переезда» депо между компаниями руками: parent_id
-- ставится только функцией create_depot (insert) или платформой.
create or replace function public.organizations_depth_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.parent_id is distinct from old.parent_id
     and not public.is_platform_admin() and current_user <> 'postgres' then
    raise exception 'parent_id is set by create_depot only' using errcode = '42501';
  end if;
  if new.parent_id is not null then
    if new.parent_id = new.id then
      raise exception 'organization cannot be its own parent' using errcode = '23514';
    end if;
    if exists (select 1 from public.organizations p where p.id = new.parent_id and p.parent_id is not null) then
      raise exception 'depot cannot have depots' using errcode = '23514';
    end if;
    if exists (select 1 from public.organizations c where c.parent_id = new.id) then
      raise exception 'company with depots cannot become a depot' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists organizations_depth_guard on public.organizations;
create trigger organizations_depth_guard
  before insert or update of parent_id on public.organizations
  for each row execute function public.organizations_depth_guard();

-- ── Проверка «вызывающий — владелец или админ головной» ──────────────────────

create or replace function public.company_admin_or_raise(p_company uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.organizations where id = p_company and parent_id is null) then
    raise exception 'not_a_company' using errcode = 'P0002';
  end if;
  if not (p_company in (select public.admin_org_ids_direct())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end;
$$;

-- Все организации компании: головная + депо.
create or replace function public.company_org_ids(p_company uuid)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select id from public.organizations where id = p_company or parent_id = p_company;
$$;

-- ── Создать депо ─────────────────────────────────────────────────────────────

create or replace function public.create_depot(p_company uuid, p_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := trim(coalesce(p_name, ''));
  v_id uuid;
begin
  perform public.company_admin_or_raise(p_company);
  if v_name = '' then
    raise exception 'name_required' using errcode = '22023';
  end if;
  -- Настройки — с головной. Лимит машин и подписка живут на компании; у депо
  -- лимит копируется только ради check (vehicle_limit > 0), в расчётах он не
  -- участвует — кабинет платформы считает машины по компании.
  insert into public.organizations
    (name, parent_id, timezone, carrier, inspection_interval_months,
     vehicle_limit, ai_monthly_limit, ai_token_limit, support_access_enabled, damage_report_email)
  select v_name, o.id, o.timezone, o.carrier, o.inspection_interval_months,
         o.vehicle_limit, o.ai_monthly_limit, o.ai_token_limit, o.support_access_enabled, o.damage_report_email
    from public.organizations o where o.id = p_company
  returning id into v_id;
  -- Владелец и админы компании — во всех депо, включая новые. Владелец
  -- остаётся владельцем и здесь: напоминания без ответственного ищут is_owner
  -- в активной организации (personal.ts).
  insert into public.organization_members (organization_id, user_id, module_access, is_active, is_owner, ai_model)
  select v_id, m.user_id, m.module_access, m.is_active, m.is_owner, m.ai_model
    from public.organization_members m
   where m.organization_id = p_company
     and (m.is_owner or (m.module_access ->> 'admin') = 'edit');
  return v_id;
end;
$$;

-- ── Права и депо одного человека ─────────────────────────────────────────────

create or replace function public.company_set_member_access(
  p_company uuid,
  p_user uuid,
  p_access jsonb,
  p_depots uuid[]
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_all uuid[];
  v_depots uuid[];
  v_is_owner boolean;
  v_active boolean;
  v_ai text;
begin
  perform public.company_admin_or_raise(p_company);
  if p_access is null or jsonb_typeof(p_access) <> 'object' then
    raise exception 'invalid_access' using errcode = '22023';
  end if;
  v_all := array(select public.company_org_ids(p_company));
  v_is_owner := exists (
    select 1 from public.organization_members
     where organization_id = any(v_all) and user_id = p_user and is_owner
  );
  -- Владелец и админ компании — во всех депо; остальным — что отметили.
  -- null вместо списка = «депо не трогать» (меняются только права).
  if v_is_owner or (p_access ->> 'admin') = 'edit' then
    v_depots := v_all;
  elsif p_depots is null then
    v_depots := array(
      select organization_id from public.organization_members
       where user_id = p_user and organization_id = any(v_all)
    );
  else
    v_depots := array(select unnest(p_depots) intersect select unnest(v_all));
  end if;
  if coalesce(array_length(v_depots, 1), 0) = 0 then
    raise exception 'at_least_one_depot' using errcode = 'P0001';
  end if;
  -- Статус аккаунта и модель ИИ — одни на компанию: берём с любой строки.
  select is_active, ai_model into v_active, v_ai
    from public.organization_members
   where user_id = p_user and organization_id = any(v_all)
   order by created_at limit 1;
  if not found then
    v_active := true; v_ai := null;
  end if;

  insert into public.organization_members (organization_id, user_id, module_access, is_active, is_owner, ai_model)
  select d, p_user, p_access, v_active, false, v_ai from unnest(v_depots) as d
  on conflict (organization_id, user_id) do update
    -- Владельцу права не переписываем: его полномочия — is_owner, а не набор.
    set module_access = case when organization_members.is_owner
                             then organization_members.module_access
                             else excluded.module_access end;

  -- Снятое депо: ответственность там больше не его, строка уходит.
  delete from public.org_responsibilities r
   where r.member_id in (
     select id from public.organization_members
      where user_id = p_user and organization_id = any(v_all) and not (organization_id = any(v_depots))
   );
  delete from public.organization_members
   where user_id = p_user and organization_id = any(v_all) and not (organization_id = any(v_depots));
end;
$$;

-- Отключить/включить аккаунт во всей компании.
create or replace function public.company_set_member_active(p_company uuid, p_user uuid, p_active boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_all uuid[];
begin
  perform public.company_admin_or_raise(p_company);
  v_all := array(select public.company_org_ids(p_company));
  if exists (select 1 from public.organization_members where organization_id = any(v_all) and user_id = p_user and is_owner) then
    raise exception 'owner_protected' using errcode = 'P0001';
  end if;
  update public.organization_members
     set is_active = p_active
   where user_id = p_user and organization_id = any(v_all);
end;
$$;

-- Убрать человека из компании целиком (auth-аккаунт остаётся; его судьбу
-- решает приложение сервисным клиентом, как и раньше).
create or replace function public.company_delete_member(p_company uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_all uuid[];
begin
  perform public.company_admin_or_raise(p_company);
  v_all := array(select public.company_org_ids(p_company));
  if exists (select 1 from public.organization_members where organization_id = any(v_all) and user_id = p_user and is_owner) then
    raise exception 'owner_protected' using errcode = 'P0001';
  end if;
  delete from public.org_responsibilities r
   where r.member_id in (
     select id from public.organization_members where user_id = p_user and organization_id = any(v_all)
   );
  delete from public.organization_members where user_id = p_user and organization_id = any(v_all);
end;
$$;

-- Команда компании одним запросом: человек → его депо. Только для админов
-- компании (экран «Команда и права»).
create or replace function public.company_members(p_company uuid)
returns table (
  user_id uuid,
  is_owner boolean,
  is_active boolean,
  module_access jsonb,
  ai_model text,
  depot_ids uuid[],
  member_ids uuid[],
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.company_admin_or_raise(p_company);
  return query
    select m.user_id,
           bool_or(m.is_owner),
           bool_and(m.is_active),
           -- Права одинаковы во всех строках (гарантирует company_set_member_access).
           (array_agg(m.module_access order by m.created_at))[1],
           (array_agg(m.ai_model order by m.created_at))[1],
           array_agg(m.organization_id order by m.created_at),
           array_agg(m.id order by m.created_at),
           min(m.created_at)
      from public.organization_members m
     where m.organization_id in (select public.company_org_ids(p_company))
     group by m.user_id;
end;
$$;

-- ── Один путь записи ─────────────────────────────────────────────────────────

drop policy if exists "admins can manage org members" on public.organization_members;
-- Чтение остаётся: «members can read org members» (116). Запись — только функции.
revoke insert, update, delete on public.organization_members from authenticated, anon;

-- ── Права на функции ─────────────────────────────────────────────────────────

revoke all on function public.organizations_depth_guard() from public, anon, authenticated;
revoke all on function public.company_admin_or_raise(uuid) from public, anon, authenticated;
revoke all on function public.company_org_ids(uuid) from public, anon;
grant execute on function public.company_org_ids(uuid) to authenticated;
revoke all on function public.create_depot(uuid, text) from public, anon;
grant execute on function public.create_depot(uuid, text) to authenticated;
revoke all on function public.company_set_member_access(uuid, uuid, jsonb, uuid[]) from public, anon;
grant execute on function public.company_set_member_access(uuid, uuid, jsonb, uuid[]) to authenticated;
revoke all on function public.company_set_member_active(uuid, uuid, boolean) from public, anon;
grant execute on function public.company_set_member_active(uuid, uuid, boolean) to authenticated;
revoke all on function public.company_delete_member(uuid, uuid) from public, anon;
grant execute on function public.company_delete_member(uuid, uuid) to authenticated;
revoke all on function public.company_members(uuid) from public, anon;
grant execute on function public.company_members(uuid) to authenticated;

commit;
