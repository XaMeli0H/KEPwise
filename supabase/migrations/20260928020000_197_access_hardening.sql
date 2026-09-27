-- АВАРИЙНЫЙ ОТКАТ гейта второго фактора в базе (если после применения в облаке вход
-- сломается у всех): одна команда в SQL Editor возвращает всем хелперам поведение до 197,
-- гейт в приложении остаётся:
--   create or replace function public.verified_uid() returns uuid language sql stable
--   security definer set search_path = '' as $$ select auth.uid() $$;
--
-- 197. Доступ: уволенный теряет вход, журнал audit_log — только админам.
--
-- Решения владельца 28.09 (qa/decisions.md, «Решения владельца 28.09», п. 1 и 2).
--
-- 1) УВОЛЕННЫЙ ТЕРЯЕТ ВХОД В ФИРМУ В ДЕНЬ, КОГДА УХОДИТ В АРХИВ. До сих пор
--    увольнение освобождало машину, тур и карту, но аккаунт человека оставался
--    активным: уволенный водитель мог войти и читать фирму дальше. Теперь
--    `close_access_on_dismissal` отключает его членство — так же, как кнопка
--    «Отключить» в «Команде и правах» (`company_set_member_active`, 127/149):
--    `is_active = false` во всех строках КОМПАНИИ (головная и её локации), без
--    удаления. История, подписи и журналы остаются: член фирмы не удаляется.
--    Зовёт её только сервер (service_role) после своего гарда: `archiveEmployee`
--    для увольнения «сегодня» и ночной `sweepDueDismissals` для назначенного.
--
--    Чего функция НЕ трогает (и что возвращает вместо 'closed'):
--      'no_account'     — у сотрудника нет аккаунта;
--      'no_access'      — активного членства в компании уже нет;
--      'still_employed' — у аккаунта есть другая действующая кадровая запись в
--                         этой компании (работает в другой локации): закрыть вход
--                         значило бы отобрать доступ у работающего;
--      'platform_admin' — аккаунт провайдера: его вход не решается кадрами фирмы;
--      'owner'          — владелец фирмы: отключить его нельзя (owner_protected);
--      'last_admin'     — последний активный админ компании: фирма осталась бы
--                         без человека, который может вернуть доступ.
--    Другие фирмы человека не трогаются никогда: только строки этой компании.
--    `p_apply = false` — только ответ, без изменений: так действие увольнения
--    заранее отказывает с понятной причиной ('owner' / 'last_admin'), а не
--    увольняет человека наполовину.
--
--    Обратного автоматизма нет: восстановление сотрудника доступ НЕ возвращает
--    (решение владельца — молча вернуть вход нельзя). Вернуть его — админ в
--    «Команде и правах»; карточка сотрудника подсказывает это.
--
--    Уже уволенных с открытым доступом миграция НЕ чинит (решение владельца:
--    данные прода руками не трогаем). Их список владельцу — запросом ниже, а в
--    приложении админ видит их в напоминаниях и в «Команде и правах»
--    (`dismissed_with_open_access`).
--
-- 2) `audit_log` ЧИТАЮТ ТОЛЬКО АДМИНЫ ФИРМЫ. В журнале лежат смены прав и почты
--    входа, отключения аккаунтов, следы больничных — раньше его читал любой
--    активный член фирмы (116). Политика чтения сужена до
--    `current_user_is_org_admin`. Экраны, которым журнал нужен не-админу
--    (история штрафа и ДТП, переезды машины и сотрудника, плашка «топливо
--    обнулено», отмена назначенного увольнения), читают теперь через
--    `audit_entity_events`: узкая функция, которая сама проверяет право МОДУЛЯ
--    этого объекта и отдаёт только события одного объекта (или одно действие).
--    Всё прочее — только админу. Запись в журнал не меняется.
--    Отмена назначенного увольнения (кадры ИЛИ автопарк на запись) читает своё
--    событие служебным ключом после гарда действия: событие несёт основание, и
--    функция отдаёт его только праву `hr`.
--
-- Запрос-проверка ДО применения — кто сейчас уволен, но может войти (список владельцу;
-- после применения он НЕ пустеет — чинит его админ в «Команде и правах»):
--   select o.name as firm, e.full_name, e.archived_at::date as archived, e.employed_until,
--          m.is_owner, m.module_access ->> 'admin' as admin_level
--     from public.employees e
--     join public.organizations o on o.id = e.organization_id
--     join public.organization_members m
--       on m.user_id = e.user_id and m.is_active
--      and m.organization_id in (select x.id from public.organizations x
--                                 where x.id = coalesce(o.parent_id, o.id) or x.parent_id = coalesce(o.parent_id, o.id))
--    where e.archived_at is not null and e.termination_type is not null and e.user_id is not null
--    order by 1, 2;
--
-- Запрос-проверка ПОСЛЕ применения (политика одна и админская; три функции; права):
--   select (select string_agg(policyname || ': ' || qual, ' | ') from pg_policies
--            where schemaname = 'public' and tablename = 'audit_log' and cmd = 'SELECT') as audit_select,
--          has_function_privilege('authenticated', 'public.audit_entity_events(uuid,text,uuid,text,integer)', 'execute') as events_auth,
--          has_function_privilege('authenticated', 'public.dismissed_with_open_access(uuid)', 'execute') as open_auth,
--          has_function_privilege('authenticated', 'public.close_access_on_dismissal(uuid,boolean,uuid)', 'execute') as close_auth_must_be_false,
--          has_function_privilege('service_role', 'public.close_access_on_dismissal(uuid,boolean,uuid)', 'execute') as close_service;
--
-- Провайдер без активной сессии поддержки журнал чужой фирмы больше не читает — намеренно
-- (кабинет /platform журнал не читает, только пишет в него).
--
-- 3) ВТОРОЙ ФАКТОР ДЕРЖИТ И БАЗА (SEC2, блок B1 qa/rc-046-findings.md). Корневые
--    хелперы прав спрашивают `public.verified_uid()` вместо `auth.uid()`: у кого
--    подтверждённый фактор есть, JWT на aal1 (пароль без кода) не видит ни строки
--    в PostgREST и Storage. У кого фактора нет — не меняется ничего.
--    Провайдер в `current_user_has_module` — только с активной сессией поддержки
--    (S8; действует и на функции журнала карты из 198, их трогать не нужно).
--    История штрафа и ДТП ищется по всей компании (S9), переезды машины видит и
--    «Мастерская» (R1/S4). Подробности — в разделах 3 и 2 ниже.
-- 4) `employees.user_id` меняет только админ фирмы / «Команда и права: изменять»
--    или сервер (SEC1, триггер `employees_user_link_guard`).
-- 5) Снимки актов в бакете `reports` читают права «Автопарк», «Осмотры» или
--    «ДТП», а не любой член локации (SEC3; маршрут снимка сверяет машину сам).
--
-- Запрос-проверка ДО применения 3–5 (владелец базы читает auth.mfa_factors — без
-- этого verified_uid упадёт; и кого коснётся гейт: у кого фактор подтверждён):
--   select has_table_privilege('postgres', 'auth.mfa_factors', 'select') as can_read_factors,
--          (select count(distinct user_id) from auth.mfa_factors where status = 'verified') as users_with_factor,
--          (select count(*) from public.employees e where e.user_id is not null) as linked_employees;
--
-- Запрос-проверка ПОСЛЕ применения 3–5 (все true; helpers_on_auth_uid = 0):
--   select to_regprocedure('public.verified_uid()') is not null as verified_uid,
--          (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--            where (n.nspname, p.proname) in (('public','is_platform_admin'),('public','member_org_ids'),
--                  ('public','module_org_ids'),('public','edit_org_ids'),('public','admin_org_ids'),
--                  ('public','current_user_has_module'),('public','current_user_is_org_admin'),
--                  ('public','company_right_or_raise'),('ai','member_of'))
--              and p.prosrc like '%auth.uid()%') as helpers_on_auth_uid,
--          (select prosrc like '%has_active_support_session%' from pg_proc
--            where oid = 'public.current_user_has_module(uuid,text)'::regprocedure) as has_module_needs_support,
--          exists (select 1 from pg_trigger where tgname = 'employees_user_link_guard'
--                   and tgrelid = 'public.employees'::regclass) as user_link_trigger,
--          (select qual like '%module_org_ids%' from pg_policies where schemaname = 'storage'
--            and policyname = 'org members read reports') as reports_by_module,
--          (select qual like '%verified_uid%' from pg_policies where tablename = 'profiles'
--            and policyname = 'members can read co-member profiles') as co_member_gated;

begin;

-- Замена политики берёт AccessExclusiveLock на audit_log: не ждём вечно за
-- длинной выгрузкой — лучше упасть и повторить.
set local lock_timeout = '5s';

-- Страховка до любых изменений (финальное ревью 28.09): verified_uid() читает
-- auth.mfa_factors от имени владельца функции. Нет права — упал бы КАЖДЫЙ запрос с RLS
-- (прод не открылся бы ни у кого); RLS на факторах без BYPASSRLS у владельца — гейт
-- второго фактора молча перестал бы работать. Любое из двух — миграция откатывается
-- целиком, ничего не поменяв.
do $$ begin
  if not has_table_privilege(current_user, 'auth.mfa_factors', 'select') then
    raise exception '197: владелец (%) не читает auth.mfa_factors — verified_uid уронил бы все запросы', current_user;
  end if;
  if (select c.relrowsecurity from pg_class c where c.oid = 'auth.mfa_factors'::regclass)
     and not (select r.rolbypassrls from pg_roles r where r.rolname = current_user) then
    raise exception '197: RLS на auth.mfa_factors скроет факторы от владельца (%) — гейт не работал бы', current_user;
  end if;
end $$;

-- ── 2. audit_log: чтение только админам ─────────────────────────────────────
drop policy if exists "members can read audit log" on public.audit_log;
drop policy if exists "admins read audit log" on public.audit_log;
create policy "admins read audit log" on public.audit_log
  for select to authenticated
  -- Набор организаций считается один раз на запрос (образец 116), а не на
  -- строку; провайдер с активной сессией поддержки входит в набор, как и был.
  using (organization_id in (select public.admin_org_ids()));

-- Узкое чтение событий ОДНОГО объекта для экранов не-админов. Право — модуля
-- объекта, как у самого экрана: штраф и ДТП — `incidents`, машина — `fleet`,
-- переезд сотрудника — `hr` или `fleet` (карточку открывают оба), назначенное
-- увольнение — только `hr` (в событии основание и прежняя дата договора),
-- обнуление топлива — `fuel`. Любая другая комбинация — только админу фирмы. Функция не отдаёт
-- `actor_id`: экранам он не нужен, а кто что делал — это как раз журнал админа.
create or replace function public.audit_entity_events(
  p_org uuid,
  p_entity_type text,
  p_entity_id uuid,
  p_action text default null,
  p_limit integer default 50
)
returns table (id uuid, action text, created_at timestamptz, payload jsonb)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_ok boolean;
  v_scope uuid[];
begin
  if p_org is null or p_entity_type is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  -- Право проверяется в ТЕКУЩЕЙ локации (p_org). Провайдер проходит
  -- `current_user_has_module` только с активной сессией поддержки (ниже, S8).
  v_ok := case
    -- Штраф и ДТП: объект обязан лежать в p_org сейчас — иначе правом своей
    -- локации читалась бы история чужой.
    when p_entity_type = 'fine' and p_entity_id is not null
      then public.current_user_has_module(p_org, 'incidents')
       and exists (select 1 from public.fines f where f.id = p_entity_id and f.organization_id = p_org)
    when p_entity_type = 'accident' and p_entity_id is not null
      then public.current_user_has_module(p_org, 'incidents')
       and exists (select 1 from public.accidents x where x.id = p_entity_id and x.organization_id = p_org)
    -- Карточку машины открывают автопарк ИЛИ мастерская (R1/S4, 28.09).
    when p_entity_type = 'vehicle' and p_entity_id is not null and p_action = 'moved_location'
      then public.current_user_has_module(p_org, 'fleet') or public.current_user_has_module(p_org, 'maintenance')
    when p_entity_type = 'employee' and p_entity_id is not null and p_action = 'moved_location'
      then public.current_user_has_module(p_org, 'hr') or public.current_user_has_module(p_org, 'fleet')
    when p_entity_type = 'employee' and p_entity_id is not null and p_action = 'dismissal_scheduled'
      then public.current_user_has_module(p_org, 'hr')
    when p_entity_type = 'fuel' and p_action = 'fuel_reset'
      then public.current_user_has_module(p_org, 'fuel')
    else public.current_user_is_org_admin(p_org)
  end;
  if not coalesce(v_ok, false) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  -- Где искать события (S9, 28.09). Штраф и ДТП переезжают вместе с машиной
  -- (`move_vehicle_to_location`), а их события остаются в журнале СТАРОЙ
  -- локации — история после переезда была пустой. Поэтому для них — по всей
  -- компании, по id объекта (объект уже проверен: он в p_org). Переезды
  -- машины и сотрудника пишутся в журнал обеих локаций — им хватает p_org, а
  -- поиск по компании задвоил бы их. Всё прочее — только p_org.
  if p_entity_type in ('fine', 'accident') then
    v_scope := array(
      select public.company_org_ids(coalesce(o.parent_id, o.id))
        from public.organizations o where o.id = p_org
    );
  else
    v_scope := array[p_org];
  end if;

  return query
    select a.id, a.action, a.created_at, a.payload
      from public.audit_log a
     where a.organization_id = any (v_scope)
       and a.entity_type = p_entity_type
       and (p_entity_id is null or a.entity_id = p_entity_id)
       and (p_action is null or a.action = p_action)
     order by a.created_at desc, a.id desc
     limit greatest(1, least(coalesce(p_limit, 50), 200));
end;
$$;

revoke all on function public.audit_entity_events(uuid, text, uuid, text, integer) from public, anon;
grant execute on function public.audit_entity_events(uuid, text, uuid, text, integer) to authenticated, service_role;

-- ── 1. Уволенный теряет вход ────────────────────────────────────────────────
create or replace function public.close_access_on_dismissal(
  p_employee uuid,
  p_apply boolean,
  p_actor uuid default null
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid;
  v_user uuid;
  v_company uuid;
  v_all uuid[];
  v_dismissed boolean;
begin
  select e.organization_id, e.user_id, (e.archived_at is not null or e.termination_type is not null)
    into v_org, v_user, v_dismissed
    from public.employees e where e.id = p_employee;
  if not found then
    return 'not_found';
  end if;
  if v_user is null then
    return 'no_account';
  end if;
  -- Второй рубеж: закрываем вход только уволенному (архив или основание ухода).
  -- Действующему сотруднику вход нужен — вызов по ошибке ничего не отключит.
  -- Проверка «что будет» (p_apply = false) идёт ДО записи увольнения, ей рубеж не нужен.
  if coalesce(p_apply, false) and not v_dismissed then
    return 'still_employed';
  end if;

  select coalesce(o.parent_id, o.id) into v_company from public.organizations o where o.id = v_org;
  -- Два увольнения двух последних админов в одну секунду: без замка обе
  -- проверки «есть другой админ» прошли бы, и фирма осталась бы без админа.
  perform pg_advisory_xact_lock(hashtext('close_access_on_dismissal:' || v_company::text));
  v_all := array(select public.company_org_ids(v_company));

  if exists (select 1 from public.platform_admins pa where pa.user_id = v_user) then
    return 'platform_admin';
  end if;
  if not exists (
    select 1 from public.organization_members m
     where m.user_id = v_user and m.organization_id = any (v_all) and m.is_active
  ) then
    return 'no_access';
  end if;
  if exists (
    select 1 from public.employees e2
     where e2.user_id = v_user and e2.organization_id = any (v_all)
       and e2.id <> p_employee and e2.archived_at is null
  ) then
    return 'still_employed';
  end if;
  if exists (
    select 1 from public.organization_members m
     where m.user_id = v_user and m.organization_id = any (v_all) and m.is_owner
  ) then
    return 'owner';
  end if;
  if exists (
       select 1 from public.organization_members m
        where m.user_id = v_user and m.organization_id = any (v_all) and m.is_active
          and (m.module_access ->> 'admin') = 'edit'
     )
     and not exists (
       select 1 from public.organization_members m
        where m.organization_id = any (v_all) and m.user_id <> v_user and m.is_active
          and (m.is_owner or (m.module_access ->> 'admin') = 'edit')
     ) then
    return 'last_admin';
  end if;

  if not coalesce(p_apply, false) then
    return 'will_close';
  end if;

  update public.organization_members
     set is_active = false
   where user_id = v_user and organization_id = any (v_all) and is_active;

  insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
  values (v_org, 'account', v_user, 'access_closed_on_dismissal', p_actor,
          jsonb_build_object('employee_id', p_employee));

  return 'closed';
end;
$$;

revoke all on function public.close_access_on_dismissal(uuid, boolean, uuid) from public, anon, authenticated;
grant execute on function public.close_access_on_dismissal(uuid, boolean, uuid) to service_role;

-- Уволенные, у которых вход ещё открыт (уволены до 197 или закрыть не удалось):
-- админ видит их в напоминаниях и в «Команде и правах». Только админу фирмы;
-- владелец и провайдер в список не входят — их вход кадрами не закрывается.
create or replace function public.dismissed_with_open_access(p_org uuid)
returns table (employee_id uuid, full_name text, user_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  with company as (
    select coalesce(o.parent_id, o.id) as id from public.organizations o where o.id = p_org
  ), orgs as (
    select x.id from public.organizations x, company c where x.id = c.id or x.parent_id = c.id
  )
  select e.id, e.full_name, e.user_id
    from public.employees e
   where public.current_user_is_org_admin(p_org)
     and e.organization_id = p_org
     and e.archived_at is not null
     and e.termination_type is not null
     and e.user_id is not null
     and exists (
       select 1 from public.organization_members m
        where m.user_id = e.user_id and m.organization_id in (select id from orgs) and m.is_active
     )
     and not exists (
       select 1 from public.organization_members m
        where m.user_id = e.user_id and m.organization_id in (select id from orgs) and m.is_owner
     )
     and not exists (
       select 1 from public.employees e2
        where e2.user_id = e.user_id and e2.organization_id in (select id from orgs)
          and e2.id <> e.id and e2.archived_at is null
     )
     and not exists (select 1 from public.platform_admins pa where pa.user_id = e.user_id)
   order by e.full_name, e.id
   limit 200;
$$;

revoke all on function public.dismissed_with_open_access(uuid) from public, anon;
grant execute on function public.dismissed_with_open_access(uuid) to authenticated, service_role;

-- ── 3. Второй фактор держит и база (SEC2) ───────────────────────────────────
-- Кто себе включил аутентификатор, того приложение без кода не пускает (гейт в
-- `getSessionContext`, 28.09). Но JWT после пароля (aal1) — живой ключ к
-- PostgREST и Storage: с ним можно было читать и писать мимо приложения.
-- Теперь «кто я» для всех корневых хелперов прав — `verified_uid()`: это
-- auth.uid(), если сессия на aal2 или у человека нет подтверждённого фактора;
-- иначе NULL, и хелперы не находят ни членства, ни платформенной роли —
-- ноль строк, как у чужого. У кого фактора нет, для того не меняется ничего
-- (2FA — рекомендация, решение владельца 20.09).
--
-- Цена: одна проверка по индексу auth.mfa_factors(user_id) на КАЖДЫЙ вызов
-- хелпера-множества (он считается раз на запрос — hashed SubPlan, 116), и
-- ноль — для сессии aal2 (ответ из JWT). В булевых хелперах, которые
-- политика зовёт на строку (storage, import_row_snapshots,
-- tour_plan_entries), — на строку, как и прежний поиск членства.
--
-- Что НАМЕРЕННО осталось на auth.uid() (видит только своё, чужих данных нет):
-- своя строка profiles (язык и тема переключаются и на экране кода),
-- своя строка platform_admins (куда вести после входа), свои presence.
create or replace function public.verified_uid()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    return null;
  end if;
  if coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2' then
    return auth.uid();
  end if;
  -- Запасной режим: если право читать факторы когда-нибудь пропадёт, база ведёт себя
  -- как до 197 (гейт второго фактора остаётся в приложении), а не роняет каждый запрос.
  -- В plpgsql оператор ниже планируется только если сюда дошли — поэтому проверка
  -- права действительно защищает; в language sql права проверялись бы заранее.
  if not has_table_privilege('auth.mfa_factors', 'select') then
    return auth.uid();
  end if;
  if exists (
    select 1 from auth.mfa_factors f
     where f.user_id = auth.uid() and f.status = 'verified'
  ) then
    return null;
  end if;
  return auth.uid();
end;
$$;
revoke all on function public.verified_uid() from public, anon;
grant execute on function public.verified_uid() to authenticated, service_role;

create or replace function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.platform_admins p where p.user_id = public.verified_uid());
$$;

create or replace function public.has_active_support_session(p_org_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.platform_support_sessions s
    where s.admin_user_id = public.verified_uid()
      and s.organization_id = p_org_id
      and s.ended_at is null
      and s.expires_at > now()
  );
$$;

create or replace function public.member_org_ids()
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.organization_id from public.organization_members m
  where m.user_id = public.verified_uid() and m.is_active
  union all
  select o.id from public.organizations o where public.is_platform_admin();
$$;

create or replace function public.member_org_ids_direct()
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.organization_id from public.organization_members m
  where m.user_id = public.verified_uid() and m.is_active;
$$;

create or replace function public.module_org_ids(p_module text)
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.organization_id from public.organization_members m
  where m.user_id = public.verified_uid() and m.is_active
    and (m.is_owner or (m.module_access ->> 'admin') = 'edit'
         or (m.module_access ->> p_module) in ('view', 'edit'))
  union all
  select o.id from public.organizations o where public.is_platform_admin();
$$;

create or replace function public.support_org_ids()
returns setof uuid language sql stable security definer set search_path = public as $$
  select s.organization_id from public.platform_support_sessions s
  where s.admin_user_id = public.verified_uid() and s.ended_at is null and s.expires_at > now();
$$;

create or replace function public.edit_org_ids(p_module text)
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.organization_id from public.organization_members m
  where m.user_id = public.verified_uid() and m.is_active
    and (m.is_owner or (m.module_access ->> 'admin') = 'edit'
         or (m.module_access ->> p_module) = 'edit')
  union all
  select s.organization_id from public.platform_support_sessions s
  where public.is_platform_admin()
    and s.admin_user_id = public.verified_uid() and s.ended_at is null and s.expires_at > now();
$$;

create or replace function public.admin_org_ids()
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.organization_id from public.organization_members m
  where m.user_id = public.verified_uid() and m.is_active
    and (m.is_owner or (m.module_access ->> 'admin') = 'edit')
  union all
  select s.organization_id from public.platform_support_sessions s
  where public.is_platform_admin()
    and s.admin_user_id = public.verified_uid() and s.ended_at is null and s.expires_at > now();
$$;

create or replace function public.admin_org_ids_direct()
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.organization_id from public.organization_members m
  where m.user_id = public.verified_uid() and m.is_active
    and (m.is_owner or (m.module_access ->> 'admin') = 'edit');
$$;

create or replace function public.member_head_org_ids()
returns setof uuid language sql stable security definer set search_path = public as $$
  select distinct o.parent_id
    from public.organizations o
    join public.organization_members m on m.organization_id = o.id
   where m.user_id = public.verified_uid() and m.is_active and o.parent_id is not null;
$$;

create or replace function public.current_user_is_active_member(p_org_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_platform_admin() or exists (
    select 1 from public.organization_members m
    where m.organization_id = p_org_id and m.user_id = public.verified_uid() and m.is_active
  );
$$;

create or replace function public.current_user_is_active_member_direct(p_org_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.organization_members m
    where m.organization_id = p_org_id and m.user_id = public.verified_uid() and m.is_active
  );
$$;

create or replace function public.current_user_is_org_admin(p_org_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select (public.is_platform_admin() and public.has_active_support_session(p_org_id))
    or exists (
      select 1 from public.organization_members m
      where m.organization_id = p_org_id and m.user_id = public.verified_uid() and m.is_active
        and (m.is_owner or (m.module_access ->> 'admin') = 'edit')
    );
$$;

create or replace function public.current_user_is_org_admin_direct(p_org_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.organization_members m
    where m.organization_id = p_org_id and m.user_id = public.verified_uid() and m.is_active
      and (m.is_owner or (m.module_access ->> 'admin') = 'edit')
  );
$$;

create or replace function public.current_user_can_edit_module(p_org_id uuid, p_module text)
returns boolean language sql stable security definer set search_path = public as $$
  select (public.is_platform_admin() and public.has_active_support_session(p_org_id))
    or exists (
      select 1 from public.organization_members m
      where m.organization_id = p_org_id and m.user_id = public.verified_uid() and m.is_active
        and (m.is_owner or (m.module_access ->> 'admin') = 'edit'
             or (m.module_access ->> p_module) = 'edit')
    );
$$;

-- S8: провайдер проходит проверку модуля только с АКТИВНОЙ сессией поддержки
-- в этой организации — как `current_user_is_org_admin` и `admin_org_ids`.
-- До 197 `is_platform_admin()` пускал без сессии. Зовут функцию только
-- определители узкого чтения: `audit_entity_events` (197), `kepgeo_fleet`,
-- `fuel_card_journal_authors` и `fuel_card_journal_employees` (198) — 198
-- функцию не переопределяет, поэтому правка действует и на её функции.
-- Приложение без сессии поддержки контекста фирмы провайдеру и так не даёт
-- (`hasOrgContext`), так что экраны это не меняет.
create or replace function public.current_user_has_module(p_org_id uuid, p_module text)
returns boolean language sql stable security definer set search_path = public as $$
  select (public.is_platform_admin() and public.has_active_support_session(p_org_id))
    or exists (
      select 1 from public.organization_members m
      where m.organization_id = p_org_id and m.user_id = public.verified_uid() and m.is_active
        and (m.is_owner or (m.module_access ->> 'admin') = 'edit'
             or (m.module_access ->> p_module) in ('view', 'edit'))
    );
$$;

-- Проверки уровня компании (127/149/177): те же подстановки.
create or replace function public.company_caller_depots(p_company uuid)
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.organization_id from public.organization_members m
   where m.user_id = public.verified_uid() and m.is_active
     and m.organization_id in (select public.company_org_ids(p_company));
$$;

create or replace function public.company_caller_full(p_company uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_company in (select public.admin_org_ids())
      or (public.is_platform_admin() and exists (
            select 1 from public.platform_support_sessions s
             where s.admin_user_id = public.verified_uid() and s.ended_at is null and s.expires_at > now()
               and s.organization_id in (select public.company_org_ids(p_company))));
$$;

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
     where m.user_id = public.verified_uid() and m.is_active
       and m.organization_id in (select public.company_org_ids(p_company))
       and ((m.module_access ->> p_module) = 'edit'
            or (p_min = 'view' and (m.module_access ->> p_module) = 'view'))
  ) then
    return;
  end if;
  raise exception 'forbidden' using errcode = '42501';
end;
$$;

create or replace function public.company_admin_or_raise(p_company uuid)
returns void language plpgsql security definer set search_path = public as $$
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
     where s.admin_user_id = public.verified_uid() and s.ended_at is null and s.expires_at > now()
       and s.organization_id in (select public.company_org_ids(p_company))
  ) then
    return;
  end if;
  raise exception 'forbidden' using errcode = '42501';
end;
$$;

-- Уйти из фирмы самому — действие аккаунта: на aal1 при включённом факторе нельзя.
create or replace function public.company_leave(p_company uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := public.verified_uid();
  v_company uuid;
  v_all uuid[];
begin
  if v_me is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  -- Уходят из ФИРМЫ, а не из локации (нормализуем депо к головной сами:
  -- company_right_or_raise сюда не подходит — у уходящего нет права «Команда»).
  select coalesce(parent_id, id) into v_company from public.organizations where id = p_company;
  if v_company is null then
    -- Несуществующая фирма и чужая отвечают одинаково.
    raise exception 'not_a_member' using errcode = 'P0001';
  end if;
  v_all := array(select public.company_org_ids(v_company));
  if not exists (
    select 1 from public.organization_members
     where organization_id = any(v_all) and user_id = v_me
  ) then
    raise exception 'not_a_member' using errcode = 'P0001';
  end if;
  -- Владелец ЭТОЙ фирмы не уходит: она осталась бы без хозяина.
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
  -- Кадровая запись остаётся фирме, аккаунт от неё отвязывается.
  update public.employees set user_id = null
   where user_id = v_me and organization_id = any(v_all);
end;
$$;

-- Ассистент (запрос к витринам): его проверки членства — те же.
create or replace function ai.member_of(p_org uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.organization_members m
    where m.organization_id = p_org and m.user_id = public.verified_uid() and m.is_active
  );
$$;

create or replace function ai.member_has_module(p_org uuid, p_module text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.organization_members m
    where m.organization_id = p_org
      and m.user_id = public.verified_uid()
      and m.is_active
      and (
        m.is_owner
        or (m.module_access ->> 'admin') = 'edit'
        or (m.module_access ->> p_module) in ('view', 'edit')
      )
  );
$$;

-- Имена коллег: единственная политика с членством мимо хелперов.
drop policy if exists "members can read co-member profiles" on public.profiles;
create policy "members can read co-member profiles" on public.profiles
  for select to authenticated
  using (exists (
    select 1
      from public.organization_members me
      join public.organization_members them on them.organization_id = me.organization_id
     where me.user_id = (select public.verified_uid()) and me.is_active
       and them.user_id = profiles.id and them.is_active
  ));

-- ── 4. Связь сотрудника с аккаунтом — только админу фирмы (SEC1) ─────────────
-- `employees.user_id` решает, чей вход закроет увольнение (197, п. 1) и чьё
-- досье человек читает о себе. Политика «employees write» пускает запись всем
-- с fleet/hr: edit — значит кадровик мог привязать к карточке аккаунт админа и
-- уволить её, закрыв админу вход, или отвязать себя, чтобы увольнение его не
-- коснулось. Теперь колонку меняют только:
--   * сервер и функции-определители (current_user — не authenticated/anon):
--     service_role, move_*, company_leave, 177, каскад ON DELETE SET NULL;
--   * админ фирмы или держатель «Команды и прав» на запись — те, кому
--     приложение и так даёт привязку (`linkEmployeeAccount`, requireAdmin);
--     стирание по ст. 17 (`eraseEmployeeData`) — только админу.
-- Импорт колонку не пишет; откат импорта её не возвращает (SKIP_COLUMNS).
create or replace function public.employees_user_link_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.user_id is not distinct from old.user_id then
    return new;
  end if;
  if tg_op = 'INSERT' and new.user_id is null then
    return new;
  end if;
  -- Функция — invoker: current_user здесь тот, кто пишет строку. Под
  -- определителем (postgres) и служебным ключом правило не действует.
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if public.current_user_is_org_admin(new.organization_id)
     or public.current_user_can_edit_module(new.organization_id, 'team') then
    return new;
  end if;
  raise exception 'employee_account_link_admin_only' using errcode = '42501';
end;
$$;

drop trigger if exists employees_user_link_guard on public.employees;
create trigger employees_user_link_guard
  before insert or update of user_id on public.employees
  for each row execute function public.employees_user_link_guard();

-- ── 5. Снимки актов (бакет reports) — по праву модуля, а не членства (SEC3) ──
-- До 197 снимок акта осмотра, ремонта и передачи читал любой член локации.
-- Теперь — те, кто видит акт на экране: автопарк, осмотры или ДТП (акт
-- повреждений из ДТП). Заливает снимок только тот, кто акт подписывает.
drop policy if exists "org members read reports" on storage.objects;
create policy "org members read reports" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'reports'
    and (
      public.try_cast_uuid((storage.foldername(name))[1]) in (select public.module_org_ids('fleet'))
      or public.try_cast_uuid((storage.foldername(name))[1]) in (select public.module_org_ids('inspection'))
      or public.try_cast_uuid((storage.foldername(name))[1]) in (select public.module_org_ids('incidents'))
    )
  );

drop policy if exists "org members upload reports" on storage.objects;
create policy "org members upload reports" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'reports'
    and (
      public.try_cast_uuid((storage.foldername(name))[1]) in (select public.edit_org_ids('fleet'))
      or public.try_cast_uuid((storage.foldername(name))[1]) in (select public.edit_org_ids('inspection'))
      or public.try_cast_uuid((storage.foldername(name))[1]) in (select public.edit_org_ids('incidents'))
    )
  );


-- Прогон ветки с auth.mfa_factors внутри этой же транзакции: если что-то не так с
-- правами — ошибка здесь откатит всю миграцию, а не уронит прод после commit.
do $$ begin
  perform set_config('request.jwt.claims',
    '{"sub":"00000000-0000-0000-0000-000000000000","role":"authenticated","aal":"aal1"}', true);
  perform public.verified_uid();
  perform set_config('request.jwt.claims', '', true);
end $$;

commit;
