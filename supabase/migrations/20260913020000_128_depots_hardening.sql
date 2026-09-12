-- 128. Депо: закрытие находок полного прогона /qa от 12.09 (после 127).
--
-- 1. parent_id никто, кроме create_depot и платформы, не пишет. В 127 страж в
--    триггере был мёртвым: триггерная функция security definer выполняется от
--    postgres, и «current_user <> 'postgres'» не срабатывал никогда, а политика
--    обновления организаций открыта на все колонки — любой админ компании мог
--    прицепить свою организацию к чужой (обход подписки и AVV) или отцепить депо.
--    Теперь: право UPDATE у authenticated только на колонки, которые пишет
--    приложение; триггер без definer и с проверкой по JWT.
-- 2. Участник только депо видит строку головной (подписка, AVV, доступ
--    провайдера читаются с неё) — иначе сессия без компании и без подписки
--    давала полный доступ при read_only.
-- 3. Функции компании пускают платформенную поддержку (как остальные гарды).
-- 4. company_set_member_access: чужой user_id (другая компания или платформа)
--    добавить нельзя — членство в моей организации давало admin-API GoTrue над
--    чужим аккаунтом (смена почты, сброс 2FA, удаление); право «Администрирование»
--    выдаёт и снимает только владелец (или платформа), как в team.ts.
-- 5. Расход ИИ — на компании: increment_ai_usage пишет в головную.
-- 6. company_org_ids — только для функций, не для клиентов.

begin;
set local lock_timeout = '5s';

-- ── 1. parent_id ──────────────────────────────────────────────────────────────

revoke update on public.organizations from authenticated, anon;
grant update (name, timezone, inspection_interval_months, damage_report_email,
              support_access_enabled, support_consent_at,
              avv_accepted_at, avv_accepted_by, avv_accepted_ip)
  on public.organizations to authenticated;

create or replace function public.organizations_depth_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- Смена родителя — только без JWT (миграции, сервисный ключ) или платформой.
  if tg_op = 'UPDATE' and new.parent_id is distinct from old.parent_id
     and coalesce(current_setting('request.jwt.claims', true), '') <> ''
     and not public.is_platform_admin() then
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

-- ── 2. Головная видна участнику депо ─────────────────────────────────────────

-- Головные организации моих депо. Отдельная definer-функция: подзапрос к
-- organizations внутри политики organizations зациклил бы RLS.
create or replace function public.member_head_org_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select distinct o.parent_id
    from public.organizations o
    join public.organization_members m on m.organization_id = o.id
   where m.user_id = auth.uid() and m.is_active and o.parent_id is not null;
$$;
revoke all on function public.member_head_org_ids() from public, anon;
grant execute on function public.member_head_org_ids() to authenticated;

drop policy if exists "members can read their organizations" on public.organizations;
create policy "members can read their organizations" on public.organizations
  for select to authenticated
  using (
    (select public.is_platform_admin())
    or id in (select public.member_org_ids_direct())
    or id in (select public.member_head_org_ids())
  );

drop policy if exists "members read subscription" on public.subscriptions;
create policy "members read subscription" on public.subscriptions
  for select to authenticated
  using (
    organization_id in (select public.member_org_ids())
    or organization_id in (select public.member_head_org_ids())
  );

-- ── 3. Функции компании пускают поддержку ────────────────────────────────────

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
  -- admin_org_ids() включает сессии поддержки платформы; сессия может быть
  -- открыта и на депо — тогда тоже пускаем на уровень компании.
  if p_company in (select public.admin_org_ids()) then
    return;
  end if;
  if public.is_platform_admin() and exists (
    select 1 from public.platform_support_sessions s
     where s.admin_user_id = auth.uid() and s.ended_at is null and s.expires_at > now()
       and s.organization_id in (select public.company_org_ids(p_company))
  ) then
    return;
  end if;
  raise exception 'forbidden' using errcode = '42501';
end;
$$;

-- ── 4. Чужой user_id и право «Администрирование» ─────────────────────────────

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
  v_has_rows boolean;
  v_caller_owner boolean;
  v_cur_admin text;
  v_access jsonb := p_access;
begin
  perform public.company_admin_or_raise(p_company);
  if p_access is null or jsonb_typeof(p_access) <> 'object' then
    raise exception 'invalid_access' using errcode = '22023';
  end if;
  v_all := array(select public.company_org_ids(p_company));
  v_has_rows := exists (
    select 1 from public.organization_members where organization_id = any(v_all) and user_id = p_user
  );
  -- Новый для компании человек приходит только приглашением по email: чужой
  -- user_id (другая компания, платформа) сюда не добавить — строка членства
  -- давала бы админу компании admin-API над чужим аккаунтом.
  if not v_has_rows then
    if exists (select 1 from public.platform_admins where user_id = p_user)
       or exists (select 1 from public.organization_members where user_id = p_user) then
      raise exception 'user_belongs_elsewhere' using errcode = '42501';
    end if;
  end if;
  v_is_owner := exists (
    select 1 from public.organization_members
     where organization_id = any(v_all) and user_id = p_user and is_owner
  );
  -- Право «Администрирование» выдаёт и снимает только владелец компании или
  -- платформа; остальным админам оставляем текущее значение.
  v_caller_owner := exists (
    select 1 from public.organization_members
     where organization_id = p_company and user_id = auth.uid() and is_owner and is_active
  );
  if not v_caller_owner and not public.is_platform_admin() then
    select module_access ->> 'admin' into v_cur_admin
      from public.organization_members
     where user_id = p_user and organization_id = any(v_all)
     order by created_at, organization_id limit 1;
    if v_cur_admin is null then
      v_access := v_access - 'admin';
    else
      v_access := jsonb_set(v_access, '{admin}', to_jsonb(v_cur_admin));
    end if;
  end if;
  if v_is_owner or (v_access ->> 'admin') = 'edit' then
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
  select is_active, ai_model into v_active, v_ai
    from public.organization_members
   where user_id = p_user and organization_id = any(v_all)
   order by created_at, organization_id limit 1;
  if not found then
    v_active := true; v_ai := null;
  end if;

  insert into public.organization_members (organization_id, user_id, module_access, is_active, is_owner, ai_model)
  select d, p_user, v_access, v_active, false, v_ai from unnest(v_depots) as d
  on conflict (organization_id, user_id) do update
    set module_access = case when organization_members.is_owner
                             then organization_members.module_access
                             else excluded.module_access end;

  delete from public.org_responsibilities r
   where r.member_id in (
     select id from public.organization_members
      where user_id = p_user and organization_id = any(v_all) and not (organization_id = any(v_depots))
   );
  delete from public.organization_members
   where user_id = p_user and organization_id = any(v_all) and not (organization_id = any(v_depots));
end;
$$;

-- ── 5. Расход ИИ — на компании ───────────────────────────────────────────────

create or replace function public.increment_ai_usage(
  org_id uuid,
  in_tokens integer default 0,
  out_tokens integer default 0,
  feature text default 'chat',
  model text default null,
  cache_read_tokens integer default 0,
  cache_creation_tokens integer default 0
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  new_count integer;
  v_head uuid;
begin
  if not public.current_user_is_active_member(org_id) then
    raise exception 'forbidden';
  end if;
  -- Квота одна на компанию (128): счётчик и события — на головной.
  select coalesce(parent_id, id) into v_head from public.organizations where id = org_id;

  insert into public.ai_usage (organization_id, period_month, conversation_count, input_tokens, output_tokens)
  values (
    v_head,
    (date_trunc('month', now() at time zone 'utc'))::date,
    1,
    greatest(in_tokens, 0),
    greatest(out_tokens, 0)
  )
  on conflict (organization_id, period_month)
  do update set
    conversation_count = ai_usage.conversation_count + 1,
    input_tokens = ai_usage.input_tokens + greatest(excluded.input_tokens, 0),
    output_tokens = ai_usage.output_tokens + greatest(excluded.output_tokens, 0)
  returning conversation_count into new_count;

  insert into public.ai_usage_events
    (organization_id, user_id, feature, input_tokens, output_tokens,
     model, cache_read_tokens, cache_creation_tokens)
  values
    (v_head, auth.uid(), feature, greatest(in_tokens, 0), greatest(out_tokens, 0),
     model, greatest(cache_read_tokens, 0), greatest(cache_creation_tokens, 0));

  return new_count;
end;
$$;

-- ── 6. company_org_ids — служебная ───────────────────────────────────────────

revoke all on function public.company_org_ids(uuid) from public, anon, authenticated;

commit;
