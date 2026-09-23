-- 175. Один человек — один аккаунт в двух фирмах.
--
-- Зачем: у клиента часть людей работает и в первой фирме, и во второй. Заводишь
-- такому человеку доступ во второй — «Этот email уже зарегистрирован», и войти
-- во вторую фирму он может только под новым адресом. Просьба владельца 23.09:
-- один вход, выбор фирмы, понятное переключение.
--
-- Почему отказ вообще стоял (и остаётся для всех прочих): строка членства даёт
-- админу компании admin-API над этим аккаунтом — сброс пароля и второго
-- фактора. То есть, зная чужую почту, компания могла бы вписать человека себе и
-- забрать его вход в ЧУЖОЙ фирме. Это не теория: сброс 2FA сотруднику у нас
-- есть в «Команде и правах».
--
-- Исключение ровно одно и проверяется в базе, а не в приложении: добавить
-- существующий аккаунт можно, ЕСЛИ зовущий — админ КАЖДОЙ фирмы, где этот
-- аккаунт уже состоит. Тогда новой власти он не получает: и так мог и пароль
-- сбросить, и второй фактор снять — в той фирме. Один админ двух своих фирм
-- проходит; посторонний, знающий почту, — нет.
--
-- Платформенный аккаунт не добавляется по-прежнему никогда.
--
-- Схема не меняется: только тело функции. Права, политики и таблицы не трогаем.
begin;
set local lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.company_set_member_access(p_company uuid, p_user uuid, p_access jsonb, p_depots uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  -- Новый для компании человек приходит приглашением по email: чужой user_id
  -- сюда не добавить — строка членства даёт админу компании admin-API над
  -- аккаунтом (сброс пароля и 2FA), то есть чужой вход можно было бы забрать.
  --
  -- ОДНО ИСКЛЮЧЕНИЕ (175, решение владельца 23.09): человек работает в двух
  -- фирмах ОДНИМ аккаунтом, и вторая фирма должна уметь его добавить. Пускаем
  -- только тогда, когда зовущий — админ КАЖДОЙ фирмы, где этот аккаунт уже
  -- состоит: в этом случае он не получает над аккаунтом никакой власти, которой
  -- у него ещё нет, и угонять нечего. Платформенный аккаунт не добавляем
  -- никогда: у него своя роль, и членство ей не нужно.
  if not v_has_rows then
    if exists (select 1 from public.platform_admins where user_id = p_user) then
      raise exception 'user_belongs_elsewhere' using errcode = '42501';
    end if;
    if exists (
      select 1
        from public.organization_members m
        join public.organizations o on o.id = m.organization_id
       where m.user_id = p_user
         and coalesce(o.parent_id, o.id) not in (
           select coalesce(a.parent_id, a.id)
             from public.organizations a
            where a.id in (select public.admin_org_ids())
         )
    ) then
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
$function$;

commit;
