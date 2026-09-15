-- 149. Закрытие находок прогона /qa 14.09 (вечер) по релизу v0.38.0.
--
-- Отчёт: qa/run-2026-09-14b/FINDINGS.md. Миграция идёт в облако ОДНОЙ пачкой
-- со 142–148: 145 в своём виде расходится с моделью 127, и выпускать её без
-- этого файла нельзя.
--
-- ── 1. Права разделов настроек доходят до функций базы ─────────────────────
-- 145 переписала политики под новые права, но функции компании (127/128) — это
-- security definer, политик они не спрашивают и пускали только админа. Итог
-- прогона: человек с правом «Команда и права» получал 500, «Локации» и «Чек-лист
-- приёма» — отказ сразу после выдачи права. Теперь каждая функция спрашивает
-- ровно своё право: `company_right_or_raise(компания, модуль, уровень)`.
--
-- Открыв запись членства держателю `team`, нельзя оставить «не больше, чем у
-- меня» только в server action: функцию зовут и напрямую, через PostgREST с
-- собственным JWT. Поэтому лимит выдачи повторён здесь, в самой функции, тем же
-- правилом, что `src/lib/team/grant-limits.ts`:
--   · растёт уровень — он не выше уровня выдающего; отобрать можно всегда;
--   · ИИ с обратной семантикой: снять «none» значит выдать;
--   · свои права не меняет (запереть себя в разделе — тупик до прихода админа);
--   · админа и владельца не трогает — ни права, ни отключение, ни удаление;
--   · локации — только из своих; чужие локации человека остаются как были.
--   · право «Команда и права» выдаёт только админ или владелец: иначе держатель
--     выдаёт его человеку с правами шире своих, и тот поднимает права ему —
--     эскалация через второго человека (сторож миграций, 14.09);
--   · отключить и удалить аккаунт можно только человеку целиком внутри своих
--     локаций: это действие на весь аккаунт, а не на одну площадку.
-- Админ и владелец не ограничены ничем, как и раньше.
--
-- ── 2. Политика на organization_members из 145 — удалена ───────────────────
-- 127 намеренно убрала её и отозвала запись у authenticated: «один путь
-- записи». 145 пересоздала её «заряженной» — сегодня мёртвой (прав на таблицу
-- нет), завтра дырой, как только кто-то выдаст update на таблицу.
--
-- ── 3. Телематика переведена целиком ───────────────────────────────────────
-- 145 переписала только update-политику привязок; вставка и удаление остались
-- на админе. Сохранение падало бы, а снятие привязки — тихо не срабатывало.
--
-- ── 4. Строка организации: право по колонкам ───────────────────────────────
-- Политика по строкам не разделяет «Настройки компании», «Локации» и согласия:
-- все они правят одну строку. Колоночные гранты 128 открывали подпись AVV и
-- доступ провайдера любому, кому 145 открыла строку. Триггер делит по
-- колонкам: согласия — только член-админ самой компании (сессия поддержки
-- договор за клиента не подписывает), настройки — право `org`, площадки —
-- право `depots`.
--
-- ── 5. Регламент (143): целостность и архив вместо удаления ────────────────
-- Пункт и точка отсчёта живут на головной компании; ошибка кода с id локации
-- давала «Ошибка» вместо причины — теперь понятный код. Машина, пункт и ремонт
-- обязаны принадлежать той же компании. Пункты не удаляются: удаление каскадом
-- стирало точки отсчёта всего парка.
--
-- ── 6. Ремонт помнит, что перезаписал ──────────────────────────────────────
-- Механик выбрал «масло» вместо «ремня» — точка масла переставлена, напоминание
-- молчит 22 000 км, прежнего значения нет нигде (у точки нет истории).
-- Миграция 143 и спек обещали обратный путь, но хранить прежнее было негде.
-- `repairs.service_point_before` — снимок точки ДО того, как ремонт её сдвинул.
-- Возврат ремонта в работу, смена пункта или удаление восстанавливают снимок,
-- если точку с тех пор никто не трогал.
--
-- ── 7. Ответственный — участник той же организации ─────────────────────────
-- Ревью безопасности 15.09: в `org_responsibilities.member_id` ложился id
-- участника чужой компании (стоял только внешний ключ). Утечки не было, но
-- задачи и напоминания уходили человеку, который их не увидит. Теперь право
-- на раздел есть не только у админа — проверяем и в базе.
begin;
set local lock_timeout = '5s';

-- ═══ 1. Права в функциях компании ═══════════════════════════════════════════

-- Полный доступ к компании: админ/владелец или открытая сессия поддержки.
create or replace function public.company_caller_full(p_company uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_company in (select public.admin_org_ids())
      or (public.is_platform_admin() and exists (
            select 1 from public.platform_support_sessions s
             where s.admin_user_id = auth.uid() and s.ended_at is null and s.expires_at > now()
               and s.organization_id in (select public.company_org_ids(p_company))));
$$;

-- Локации компании, где у вызывающего есть активное членство.
create or replace function public.company_caller_depots(p_company uuid)
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.organization_id from public.organization_members m
   where m.user_id = auth.uid() and m.is_active
     and m.organization_id in (select public.company_org_ids(p_company));
$$;

-- Пускает админа ИЛИ держателя права на модуль нужного уровня.
create or replace function public.company_right_or_raise(p_company uuid, p_module text, p_min text)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.organizations where id = p_company and parent_id is null) then
    raise exception 'not_a_company' using errcode = 'P0002';
  end if;
  if public.company_caller_full(p_company) then
    return;
  end if;
  if exists (
    select 1 from public.organization_members m
     where m.user_id = auth.uid() and m.is_active
       and m.organization_id in (select public.company_org_ids(p_company))
       and ((m.module_access ->> p_module) = 'edit'
            or (p_min = 'view' and (m.module_access ->> p_module) = 'view'))
  ) then
    return;
  end if;
  raise exception 'forbidden' using errcode = '42501';
end;
$$;

-- Помощники только для функций, не для клиентов (как company_org_ids в 128).
revoke all on function public.company_caller_full(uuid) from public, anon, authenticated;
revoke all on function public.company_caller_depots(uuid) from public, anon, authenticated;
revoke all on function public.company_right_or_raise(uuid, text, text) from public, anon, authenticated;

-- Ранг уровня: чего нет — 0.
create or replace function public.access_rank(p_level text)
returns integer language sql immutable set search_path = public as $$
  select case p_level when 'edit' then 2 when 'view' then 1 else 0 end;
$$;
revoke all on function public.access_rank(text) from public, anon, authenticated;

-- Список участников: право «Команда и права» на просмотр. Держатель права без
-- админа видит только людей своих локаций.
create or replace function public.company_members(p_company uuid)
returns table(user_id uuid, is_owner boolean, is_active boolean, module_access jsonb,
              ai_model text, depot_ids uuid[], member_ids uuid[], created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare
  v_full boolean;
  v_mine uuid[];
begin
  perform public.company_right_or_raise(p_company, 'team', 'view');
  v_full := public.company_caller_full(p_company);
  v_mine := array(select public.company_caller_depots(p_company));
  return query
    select m.user_id,
           bool_or(m.is_owner),
           bool_and(m.is_active),
           -- Права одинаковы во всех строках (гарантирует company_set_member_access).
           (array_agg(m.module_access order by m.created_at))[1],
           (array_agg(m.ai_model order by m.created_at))[1],
           -- Чужие локации человека не раскрываем тому, кто в них не состоит.
           array_agg(m.organization_id order by m.created_at)
             filter (where v_full or m.organization_id = any(v_mine)),
           array_agg(m.id order by m.created_at)
             filter (where v_full or m.organization_id = any(v_mine)),
           min(m.created_at)
      from public.organization_members m
     where m.organization_id in (select public.company_org_ids(p_company))
     group by m.user_id
    having v_full or bool_or(m.organization_id = any(v_mine));
end;
$$;

-- Общая проверка цели для не-админа: не себя, не владельца, не админа, и цель
-- состоит хотя бы в одной локации вызывающего (новый человек — пропускаем).
-- `p_account_wide` — действие на весь аккаунт (отключить, удалить): тогда
-- человек должен состоять ТОЛЬКО в локациях вызывающего.
drop function if exists public.company_target_or_raise(uuid, uuid);
create or replace function public.company_target_or_raise(p_company uuid, p_user uuid, p_account_wide boolean)
returns void language plpgsql stable security definer set search_path = public as $$
declare
  v_all uuid[] := array(select public.company_org_ids(p_company));
begin
  if public.company_caller_full(p_company) then
    return;
  end if;
  if p_user = auth.uid() then
    raise exception 'own_access' using errcode = '42501';
  end if;
  -- Владелец — своим кодом, как в приложении (checkTarget): причина та же и
  -- при прямом вызове функции.
  if exists (select 1 from public.organization_members
              where user_id = p_user and organization_id = any(v_all) and is_owner) then
    raise exception 'owner_protected' using errcode = '42501';
  end if;
  if exists (select 1 from public.organization_members
              where user_id = p_user and organization_id = any(v_all)
                and (module_access ->> 'admin') = 'edit') then
    raise exception 'admin_protected' using errcode = '42501';
  end if;
  if exists (select 1 from public.organization_members
              where user_id = p_user and organization_id = any(v_all))
     and not exists (select 1 from public.organization_members
              where user_id = p_user
                and organization_id in (select public.company_caller_depots(p_company))) then
    raise exception 'member_other_location' using errcode = '42501';
  end if;
  if p_account_wide and exists (
    select 1 from public.organization_members
     where user_id = p_user and organization_id = any(v_all)
       and organization_id not in (select public.company_caller_depots(p_company))
  ) then
    raise exception 'member_other_location' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.company_target_or_raise(uuid, uuid, boolean) from public, anon, authenticated;

create or replace function public.company_set_member_access(p_company uuid, p_user uuid, p_access jsonb, p_depots uuid[])
returns void language plpgsql security definer set search_path = public as $$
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
  v_full boolean;
  v_cur jsonb;
  v_caller jsonb;
  v_mine uuid[];
  v_keep uuid[];
  k text;
begin
  perform public.company_right_or_raise(p_company, 'team', 'edit');
  if p_access is null or jsonb_typeof(p_access) <> 'object' then
    raise exception 'invalid_access' using errcode = '22023';
  end if;
  perform public.company_target_or_raise(p_company, p_user, false);
  v_full := public.company_caller_full(p_company);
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
  -- платформа; остальным оставляем текущее значение.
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

  -- Лимит выдачи для держателя права без админа (см. шапку, п. 1).
  if not v_full then
    select module_access into v_cur from public.organization_members
     where user_id = p_user and organization_id = any(v_all)
     order by created_at, organization_id limit 1;
    v_cur := coalesce(v_cur, '{}'::jsonb);
    select module_access into v_caller from public.organization_members
     where user_id = auth.uid() and is_active and organization_id = any(v_all)
     order by created_at, organization_id limit 1;
    v_caller := coalesce(v_caller, '{}'::jsonb);
    -- «Команда и права» выдаёт только админ или владелец (см. шапку, п. 1).
    if public.access_rank(v_access ->> 'team') > public.access_rank(v_cur ->> 'team') then
      raise exception 'team_grant_admin_only' using errcode = '42501';
    end if;
    for k in select jsonb_object_keys(v_access) loop
      continue when k in ('admin', 'ai');
      continue when public.access_rank(v_access ->> k) <= public.access_rank(v_cur ->> k);
      if public.access_rank(v_access ->> k) > public.access_rank(v_caller ->> k) then
        raise exception 'grant_too_much' using errcode = '42501';
      end if;
    end loop;
    -- ИИ: ключа нет = доступ есть. Снять «none» у того, у кого его не было
    -- (или завести нового без «none»), значит выдать ИИ.
    if (v_caller ->> 'ai') = 'none'
       and coalesce(v_access ->> 'ai', '') <> 'none'
       and (not v_has_rows or (v_cur ->> 'ai') = 'none') then
      raise exception 'grant_too_much' using errcode = '42501';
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
    if not v_full then
      -- Выдать можно только в свои локации; чужие локации человека не трогаем.
      v_mine := array(select public.company_caller_depots(p_company));
      v_keep := array(
        select organization_id from public.organization_members
         where user_id = p_user and organization_id = any(v_all)
           and not (organization_id = any(v_mine))
      );
      v_depots := array(
        select unnest(v_depots) intersect select unnest(v_mine)
        union
        select unnest(v_keep)
      );
    end if;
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

create or replace function public.company_set_member_active(p_company uuid, p_user uuid, p_active boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_all uuid[];
begin
  perform public.company_right_or_raise(p_company, 'team', 'edit');
  perform public.company_target_or_raise(p_company, p_user, true);
  v_all := array(select public.company_org_ids(p_company));
  if exists (select 1 from public.organization_members where organization_id = any(v_all) and user_id = p_user and is_owner) then
    raise exception 'owner_protected' using errcode = 'P0001';
  end if;
  update public.organization_members
     set is_active = p_active
   where user_id = p_user and organization_id = any(v_all);
end;
$$;

create or replace function public.company_delete_member(p_company uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_all uuid[];
begin
  perform public.company_right_or_raise(p_company, 'team', 'edit');
  perform public.company_target_or_raise(p_company, p_user, true);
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

-- Новая локация: право «Локации». Держатель права без админа получает членство
-- в созданной локации — иначе она исчезала бы из его же списка сразу после
-- создания (переключатель показывает только локации с членством).
create or replace function public.create_depot(p_company uuid, p_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_name text := trim(coalesce(p_name, ''));
  v_id uuid;
begin
  perform public.company_right_or_raise(p_company, 'depots', 'edit');
  if v_name = '' then
    raise exception 'name_required' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.organizations
     where (id = p_company or parent_id = p_company) and lower(name) = lower(v_name)
  ) then
    raise exception 'depot_name_taken' using errcode = '23505';
  end if;
  insert into public.organizations
    (name, parent_id, timezone, carrier, inspection_interval_months,
     vehicle_limit, ai_monthly_limit, ai_token_limit, support_access_enabled, damage_report_email)
  select v_name, o.id, o.timezone, o.carrier, o.inspection_interval_months,
         o.vehicle_limit, o.ai_monthly_limit, o.ai_token_limit, o.support_access_enabled, o.damage_report_email
    from public.organizations o where o.id = p_company
  returning id into v_id;
  insert into public.organization_members (organization_id, user_id, module_access, is_active, is_owner, ai_model)
  select v_id, m.user_id, m.module_access, m.is_active, m.is_owner, m.ai_model
    from public.organization_members m
   where m.organization_id = p_company
     and (m.is_owner or (m.module_access ->> 'admin') = 'edit');
  insert into public.organization_members (organization_id, user_id, module_access, is_active, is_owner, ai_model)
  select v_id, m.user_id, m.module_access, m.is_active, false, m.ai_model
    from public.organization_members m
   where m.user_id = auth.uid() and m.is_active
     and m.organization_id in (select public.company_org_ids(p_company))
   order by m.created_at
   limit 1
  on conflict (organization_id, user_id) do nothing;
  return v_id;
end;
$$;

-- «Вернуть исходный набор» чек-листа: право «Чек-лист приёма».
create or replace function public.restore_default_onboarding_items(p_org uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_org not in (select public.admin_or_edit_org_ids('onboarding')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform public.seed_default_onboarding_items(p_org);
end;
$$;

-- ═══ 2. Политика на organization_members — назад к модели 127 ═══════════════
drop policy if exists "admins can manage org members" on public.organization_members;

-- ═══ 3. Телематика целиком ══════════════════════════════════════════════════
drop policy if exists "org admins insert telematics map" on public.vehicle_telematics_map;
create policy "org admins insert telematics map" on public.vehicle_telematics_map
  for insert to authenticated
  with check (organization_id in (select public.admin_or_edit_org_ids('telematics')));

drop policy if exists "org admins delete telematics map" on public.vehicle_telematics_map;
create policy "org admins delete telematics map" on public.vehicle_telematics_map
  for delete to authenticated
  using (organization_id in (select public.admin_or_edit_org_ids('telematics')));

-- ═══ 4. Строка организации: право по колонкам ═══════════════════════════════
create or replace function public.organizations_column_rights()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_is_head boolean := old.parent_id is null;
begin
  -- Миграции (без JWT) и сервисный ключ платформы. PostgREST выставляет
  -- claims и сервисному ключу — с ролью service_role; пустая строка в jsonb не
  -- приводится, отсюда nullif.
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role' then
    return new;
  end if;
  -- Согласия подписывает клиент своим аккаунтом: не сессия поддержки, не право.
  if (new.support_access_enabled is distinct from old.support_access_enabled
      or new.support_consent_at is distinct from old.support_consent_at
      or new.avv_accepted_at is distinct from old.avv_accepted_at
      or new.avv_accepted_by is distinct from old.avv_accepted_by
      or new.avv_accepted_ip is distinct from old.avv_accepted_ip)
     and new.id not in (select public.admin_org_ids_direct()) then
    raise exception 'forbidden_consent' using errcode = '42501';
  end if;
  if public.is_platform_admin() then
    return new;
  end if;
  -- Право одно на всю компанию: держатель, состоящий только в дочерней
  -- локации, правит и строку головной (неделя отпуска, имя фирмы) —
  -- поэтому для головной проверяем по компании (edit_company_ids).
  if ((v_is_head and new.name is distinct from old.name)
      or new.timezone is distinct from old.timezone
      or new.inspection_interval_months is distinct from old.inspection_interval_months
      or new.damage_report_email is distinct from old.damage_report_email
      or new.vacation_week is distinct from old.vacation_week)
     and new.id not in (select public.admin_or_edit_org_ids('org'))
     and not (v_is_head and new.id in (select public.edit_company_ids('org'))) then
    raise exception 'forbidden_org_settings' using errcode = '42501';
  end if;
  if ((not v_is_head and new.name is distinct from old.name)
      or new.location_name is distinct from old.location_name
      or new.federal_state is distinct from old.federal_state)
     and new.id not in (select public.admin_or_edit_org_ids('depots'))
     and not (v_is_head and new.id in (select public.edit_company_ids('depots'))) then
    raise exception 'forbidden_depot_settings' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.organizations_column_rights() from public, anon, authenticated;

drop trigger if exists organizations_column_rights on public.organizations;
create trigger organizations_column_rights
before update on public.organizations
for each row execute function public.organizations_column_rights();

-- Та же ошибка в страже 128: «без JWT — сервисный ключ» не срабатывал, потому
-- что PostgREST выставляет claims и сервисному ключу. Тело — как в 128, изменена
-- только проверка роли.
create or replace function public.organizations_depth_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- Смена родителя — только без JWT (миграции), сервисным ключом или платформой.
  if tg_op = 'UPDATE' and new.parent_id is distinct from old.parent_id
     and coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') <> 'service_role'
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

-- Политика строки из 145 пускала только членство в самой строке: держатель
-- права из дочерней локации получал ноль строк на головной. Тот же довод, что
-- в триггере выше; разделение по колонкам делает триггер.
drop policy if exists "admins can update their organizations" on public.organizations;
create policy "admins can update their organizations" on public.organizations
  for update to authenticated
  using (
    id in (select public.admin_or_edit_org_ids('org'))
    or id in (select public.edit_org_ids('depots'))
    or id in (select public.edit_company_ids('org'))
    or id in (select public.edit_company_ids('depots'))
  )
  with check (
    id in (select public.admin_or_edit_org_ids('org'))
    or id in (select public.edit_org_ids('depots'))
    or id in (select public.edit_company_ids('org'))
    or id in (select public.edit_company_ids('depots'))
  );

-- ═══ 5. Регламент: целостность и архив вместо удаления ══════════════════════
create or replace function public.service_plan_integrity()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Регламент и точка принадлежат компании навсегда: перенос в другую фирму
  -- оставил бы точки и ремонты со старой ссылкой.
  if tg_op = 'UPDATE' and new.company_id is distinct from old.company_id then
    raise exception 'company_immutable' using errcode = '42501';
  end if;
  if not exists (select 1 from public.organizations where id = new.company_id and parent_id is null) then
    raise exception 'not_a_company' using errcode = 'P0002';
  end if;
  if tg_table_name = 'vehicle_service_points' then
    if not exists (
      select 1 from public.vehicles v
       where v.id = new.vehicle_id
         and v.organization_id in (select public.company_org_ids(new.company_id))
    ) or not exists (
      select 1 from public.service_plan_items i
       where i.id = new.item_id and i.company_id = new.company_id
    ) then
      raise exception 'other_company' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.service_plan_integrity() from public, anon, authenticated;

drop trigger if exists service_plan_items_integrity on public.service_plan_items;
create trigger service_plan_items_integrity
before insert or update of company_id on public.service_plan_items
for each row execute function public.service_plan_integrity();

drop trigger if exists vehicle_service_points_integrity on public.vehicle_service_points;
create trigger vehicle_service_points_integrity
before insert or update of company_id, vehicle_id, item_id on public.vehicle_service_points
for each row execute function public.service_plan_integrity();

create or replace function public.repairs_service_item_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.service_item_id is null then
    return new;
  end if;
  if not exists (
    select 1 from public.service_plan_items i
      join public.organizations o on o.id = new.organization_id
     where i.id = new.service_item_id and i.company_id = coalesce(o.parent_id, o.id)
  ) then
    raise exception 'other_company' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.repairs_service_item_guard() from public, anon, authenticated;

drop trigger if exists repairs_service_item_guard on public.repairs;
create trigger repairs_service_item_guard
before insert or update of service_item_id, organization_id on public.repairs
for each row execute function public.repairs_service_item_guard();

-- Пункты не удаляются: только архив. Точки отсчёта удалять можно — ими
-- ремонт возвращает «не задано», если до него точки не было.
drop policy if exists "service plan writable by maintenance" on public.service_plan_items;
drop policy if exists "service plan insertable by maintenance" on public.service_plan_items;
create policy "service plan insertable by maintenance"
  on public.service_plan_items for insert to authenticated
  with check (company_id in (select public.edit_company_ids('maintenance')));
drop policy if exists "service plan updatable by maintenance" on public.service_plan_items;
create policy "service plan updatable by maintenance"
  on public.service_plan_items for update to authenticated
  using (company_id in (select public.edit_company_ids('maintenance')))
  with check (company_id in (select public.edit_company_ids('maintenance')));
revoke delete on public.service_plan_items from authenticated, anon;

-- ═══ 5б. Замер парка (142): новый смысл слагаемых ══════════════════════════
-- Прогон 14.09: «архив + ушедшие в архив за сутки» давало фантомную машину при
-- замене (старую сдали утром, новую завели вечером — N+1, хотя одновременно
-- столько не было ни минуты). Теперь `counted` — максимум ОДНОВРЕМЕННО живых
-- машин за сутки до замера, по интервалам created_at/archived_at. Схема и
-- проверка `counted = live_count + recent_archived_count` не меняются: пик
-- всегда не меньше живых на момент замера.
comment on column public.organization_vehicle_days.recent_archived_count is
  'Сколько машин сверх живых на момент замера стояло в парке одновременно с ними в пике суток до замера (ушли в архив в этом окне). Заведённые и заархивированные внутри окна не считаются. Смысл с 149; до 149 — все ушедшие в архив за сутки.';
comment on column public.organization_vehicle_days.counted is
  'Максимум одновременно живых машин компании за сутки до замера (149). Основание для подсказки в кабинете; счёт выставляет человек.';

-- ═══ 6. Ремонт помнит, что перезаписал ══════════════════════════════════════
alter table public.repairs
  add column if not exists service_point_before jsonb;

comment on column public.repairs.service_point_before is
  'Снимок точки отсчёта регламента ДО того, как этот ремонт её сдвинул (149): {existed, last_done_odometer, last_done_on, set_by_repair_id, skipped_at, skip_reason}. null — ремонт точку не двигал. Возврат ремонта в работу, смена пункта или удаление восстанавливают снимок, если точка всё ещё стоит от этого ремонта.';

-- ═══ 5в. «Подписка и счёт» читается по праву раздела ══════════════════════
-- Разбор стыков 15.09: право `billing` (145) открывало страницу, а замеры
-- парка (142) и списания читал только админ — держатель права видел «ещё не
-- измерено» и пустой список без всякой ошибки. Только чтение: писать сюда
-- по-прежнему может лишь ночной проход и платформа.
drop policy if exists "admins read vehicle days" on public.organization_vehicle_days;
create policy "admins read vehicle days" on public.organization_vehicle_days
  for select to authenticated
  using (
    organization_id in (select public.admin_org_ids())
    or organization_id in (select public.module_company_ids('billing'))
  );

drop policy if exists "admins read charges" on public.subscription_charges;
create policy "admins read charges" on public.subscription_charges
  for select to authenticated
  using (
    organization_id in (select public.admin_org_ids())
    or organization_id in (select public.module_company_ids('billing'))
  );

-- ═══ 5г. Витрина отпуска ассистента не называет остаток ═══════════════════
-- Разбор стыков 15.09: шапка витрины (105/119) обязывала отдавать «то же число,
-- что в карточке», но расчёт в приложении ушёл дальше — § 5 BUrlG с годом
-- ухода и Wartezeit, праздники земли (148), рабочая суббота (134). Витрина
-- считала по-старому, и ассистент уверенно называл другое число. Повторять эти
-- правила в SQL — второй источник правды, который снова разъедется. Поэтому
-- «положено» и «остаток» здесь больше не считаются (колонки остаются, чтобы не
-- ломать запросы ассистента): за остатком ассистент отправляет в карточку.
create or replace view ai.vacation_balance as
 select e.full_name as employee,
    extract(year from current_date)::integer as year,
    e.vacation_days_per_year as entitlement_full,
    null::integer as entitlement,
    e.vacation_days_adjustment as adjustment,
    coalesce(used.days, 0) as used,
    null::integer as remaining
   from public.employees e
     left join lateral ( select sum(public.workdays_between(greatest(l.starts_on, make_date(extract(year from current_date)::integer, 1, 1)), least(l.ends_on, make_date(extract(year from current_date)::integer, 12, 31))))::integer as days
           from public.leaves l
          where l.employee_id = e.id and l.leave_type = 'vacation'::public.leave_type and (l.status = any (array['planned'::public.leave_status, 'approved'::public.leave_status])) and l.ends_on >= make_date(extract(year from current_date)::integer, 1, 1) and l.starts_on <= make_date(extract(year from current_date)::integer, 12, 31)) used on true
  where e.organization_id = ai.require_org('scheduling'::text) and e.archived_at is null;

-- ═══ 7. Ответственный — участник той же организации ═════════════════════════
create or replace function public.org_responsibilities_member_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (
    select 1 from public.organization_members m
     where m.id = new.member_id and m.organization_id = new.organization_id
  ) then
    raise exception 'member_other_organization' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.org_responsibilities_member_guard() from public, anon, authenticated;

drop trigger if exists org_responsibilities_member_guard on public.org_responsibilities;
create trigger org_responsibilities_member_guard
before insert or update of member_id, organization_id on public.org_responsibilities
for each row execute function public.org_responsibilities_member_guard();

commit;
