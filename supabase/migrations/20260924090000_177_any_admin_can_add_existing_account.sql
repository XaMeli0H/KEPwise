-- 177. Существующий аккаунт добавляет любой админ фирмы; человек может уйти сам.
--
-- Зачем. 175 разрешила один аккаунт в двух фирмах, но только тому, кто админ
-- КАЖДОЙ фирмы, где аккаунт уже состоит. На площадке это не работает: кнопку
-- жмёт местный админ, а он админ только у себя, и получает отказ. Проверено на
-- проде 24.09 — добавить смог только владелец обеих фирм.
--
-- От чего защищал старый запрет. Строка членства даёт админу компании
-- admin-API над аккаунтом: сброс второго фактора и смену почты входа. Зная
-- чужой адрес, фирма вписала бы человека себе и забрала его вход в ЧУЖОЙ
-- фирме. Приложение это уже отбивает (`userConfinedToCompany` в team.ts,
-- fail-closed), но там оно держится на памяти того, кто пишет следующее
-- действие: `resendMemberInvite` проверку уже не зовёт.
--
-- Поэтому защита переезжает с «нельзя добавить» на «нельзя распоряжаться».
--
--   ПРИСОЕДИНЁННОЕ ЧЛЕНСТВО. Строка, заведённая для аккаунта, которого фирма
--   не создавала, помечается `attached`. Над такими аккаунтами фирма не
--   получает admin-API никогда — даже если человек потом ушёл отовсюду и
--   других членств у него не осталось.
--
-- Почему пометка обязана появиться ЗДЕСЬ, а не потом: задним числом отличить
-- присоединённую строку от заведённой приглашением нечем, и бэкфилл пришлось
-- бы придумывать. Сейчас он честный: присоединять умела только 175 (с 23.09) и
-- только владелец обеих фирм — то есть все существующие строки заведены своей
-- же фирмой, и `attached = false` для них верно.
--
-- Почему не «сносить аккаунт, когда человек ушёл отовсюду» (так предполагалось
-- в спеке): на `auth.users` висят ссылки `on delete restrict` — пробеги,
-- заправки, ремонты, жалобы, топливные карты. Водитель, хоть раз вписавший
-- пробег, не удаляется вовсе, и удаление отказало бы именно там, где защита
-- нужнее всего. Безопасность на нём строить нельзя.
--
-- Что ещё здесь. Функция ухода из фирмы: добавлять теперь может любой админ,
-- значит человеку нужен обратный путь, и правила этого пути должны жить в
-- базе, а не в TypeScript.
begin;
set local lock_timeout = '5s';

-- ── 1. Признак присоединённого членства ──────────────────────────────────────
alter table public.organization_members
  add column if not exists attached boolean not null default false;

comment on column public.organization_members.attached is
  'Аккаунт был присоединён (существовал до этой фирмы), а не заведён её приглашением. '
  'Над присоединённым аккаунтом фирма не получает admin-API: ни сброса 2FA, ни смены почты входа.';

-- Частичный индекс: спрашивают только «есть ли присоединённые строки», и таких
-- строк меньшинство. Полный индекс по boolean бесполезен.
create index if not exists organization_members_attached_idx
  on public.organization_members (organization_id, user_id)
  where attached;

-- ── 2. Можно ли фирме распоряжаться этим аккаунтом ───────────────────────────
--
-- Второй слой к проверке в team.ts. Приложение может забыть позвать свою —
-- так уже случилось с повтором приглашения; база не забудет, потому что
-- спрашивают её одним и тем же вопросом из всех мест.
--
-- Три причины отказа, и все три означают «аккаунт не наш»:
--   • он платформенный;
--   • он состоит где-то ещё;
--   • мы его не заводили, а присоединили.
create or replace function public.account_confined_to_company(p_company uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.platform_admins where user_id = p_user)
     and not exists (
       select 1 from public.organization_members m
        where m.user_id = p_user
          and m.organization_id not in (select public.company_org_ids(p_company))
     )
     and not exists (
       select 1 from public.organization_members m
        where m.user_id = p_user
          and m.organization_id in (select public.company_org_ids(p_company))
          and m.attached
     );
$$;

revoke all on function public.account_confined_to_company(uuid, uuid) from public, anon;
grant execute on function public.account_confined_to_company(uuid, uuid) to authenticated;

-- ── 3. Присоединение существующего аккаунта разрешено любому админу ──────────
--
-- Старую сигнатуру сносим явно. `create or replace` с НОВЫМ параметром ничего
-- не заменяет — он заводит вторую функцию рядом, и вызов из приложения
-- (четыре аргумента) точно совпал бы со старой: правило осталось бы прежним,
-- а миграция выглядела бы применённой. Поймано проверочным запросом 24.09.
--
-- После drop вызов четырьмя аргументами попадает в новую функцию и берёт
-- `p_attached` из умолчания, поэтому порядок «миграция раньше кода» сохраняется.
drop function if exists public.company_set_member_access(uuid, uuid, jsonb, uuid[]);

CREATE OR REPLACE FUNCTION public.company_set_member_access(p_company uuid, p_user uuid, p_access jsonb, p_depots uuid[], p_attached boolean DEFAULT false)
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
  v_attached boolean;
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
  -- Существующий аккаунт присоединяется к фирме без оглядки на другие его
  -- фирмы (177). Власти над ним это не даёт: строка помечается `attached`, и
  -- `account_confined_to_company` навсегда отвечает «не наш».
  --
  -- Платформенный — исключение, и единственное: его роль членства не требует,
  -- а строка дала бы фирме admin-API над аккаунтом, который видит данные всех
  -- компаний сразу.
  if not v_has_rows then
    if exists (select 1 from public.platform_admins where user_id = p_user) then
      raise exception 'user_belongs_elsewhere' using errcode = '42501';
    end if;
  end if;
  -- Пометка ставится один раз, при появлении человека в фирме, и дальше живёт
  -- с ним: правка доступов её не снимает. Иначе достаточно было бы поменять
  -- галочку модуля, чтобы аккаунт «стал своим».
  select bool_or(attached) into v_attached
    from public.organization_members
   where organization_id = any(v_all) and user_id = p_user;
  if v_attached is null then
    -- Новый для фирмы человек. Приложение говорит прямо (`p_attached`), но
    -- база не полагается на это одна: если аккаунт уже состоит в другой
    -- компании, он заведомо не заведён нами — и пометка ставится независимо
    -- от того, обновлено приложение или нет. Прямой признак нужен только для
    -- аккаунта, у которого членств не осталось нигде: его от заведённого
    -- приглашением не отличить.
    v_attached := coalesce(p_attached, false) or exists (
      select 1 from public.organization_members m
       where m.user_id = p_user and not (m.organization_id = any(v_all))
    );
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

  -- Лимит выдачи для держателя права без админа.
  if not v_full then
    select module_access into v_cur from public.organization_members
     where user_id = p_user and organization_id = any(v_all)
     order by created_at, organization_id limit 1;
    v_cur := coalesce(v_cur, '{}'::jsonb);
    select module_access into v_caller from public.organization_members
     where user_id = auth.uid() and is_active and organization_id = any(v_all)
     order by created_at, organization_id limit 1;
    v_caller := coalesce(v_caller, '{}'::jsonb);
    -- «Команда и права» выдаёт только админ или владелец.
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

  insert into public.organization_members (organization_id, user_id, module_access, is_active, is_owner, ai_model, attached)
  select d, p_user, v_access, v_active, false, v_ai, v_attached from unnest(v_depots) as d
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

-- ── 4. Уйти из фирмы самому ──────────────────────────────────────────────────
--
-- Отдельная функция, а не запись сервисным ключом из приложения: иначе правила
-- «только за себя», «владелец этой фирмы не уходит», «ответственности снять
-- вместе с членством» жили бы мимо базы, и следующая правка обошла бы их не
-- заметив.
--
-- Действует всегда за auth.uid() — чужой id параметром не передаётся вовсе,
-- поэтому пересланная ссылка из письма не снимет членство за другого.
--
-- Отключённое членство тоже снимается: тот, кто ошибся адресом, не должен
-- уметь закрыть человеку единственный выход, просто отключив его.
create or replace function public.company_leave(p_company uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := auth.uid();
  v_company uuid;
  v_all uuid[];
begin
  if v_me is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  -- Уходят из ФИРМЫ, а не из локации: соседние функции компании этого требуют
  -- через company_right_or_raise, а сюда он не подходит (у уходящего права
  -- «Команда и права» нет). Поэтому нормализуем сами — иначе, передав id депо,
  -- человек снял бы одно членство, увидел «готово», а фирма осталась бы в
  -- переключателе.
  select coalesce(parent_id, id) into v_company from public.organizations where id = p_company;
  if v_company is null then
    -- Несуществующая фирма и чужая отвечают одинаково: подсказывать, какие id
    -- существуют, эта дверь не должна.
    raise exception 'not_a_member' using errcode = 'P0001';
  end if;
  v_all := array(select public.company_org_ids(v_company));
  if not exists (
    select 1 from public.organization_members
     where organization_id = any(v_all) and user_id = v_me
  ) then
    raise exception 'not_a_member' using errcode = 'P0001';
  end if;
  -- Владелец ЭТОЙ фирмы не уходит: она осталась бы без хозяина. В остальных
  -- своих фирмах он обычный участник и уходит как все.
  if exists (
    select 1 from public.organization_members
     where organization_id = any(v_all) and user_id = v_me and is_owner
  ) then
    raise exception 'owner_cannot_leave' using errcode = 'P0001';
  end if;

  delete from public.org_responsibilities r
   where r.member_id in (
     select id from public.organization_members
      where user_id = v_me and organization_id = any(v_all)
   );
  delete from public.organization_members
   where user_id = v_me and organization_id = any(v_all);
  -- Кадровая запись остаётся фирме (человек у неё работал), но аккаунт от неё
  -- отвязывается: иначе карточка сотрудника указывала бы на вход, которого у
  -- этой фирмы больше нет.
  update public.employees set user_id = null
   where user_id = v_me and organization_id = any(v_all);
end;
$$;

revoke all on function public.company_leave(uuid) from public, anon;
grant execute on function public.company_leave(uuid) to authenticated;

commit;
