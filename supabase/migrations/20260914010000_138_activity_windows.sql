-- 138. Статистика активности: минуты по десятиминутным окнам и единое окно «N дней» (14.09).
--
-- 1. activity_accounts (131) считала время в приложении как count(*) × 10:
--    пинг раз в десять минут — но две вкладки, обновление страницы или
--    переоткрытие дают несколько пингов в одно окно, и у человека выходило
--    60 минут за одну минуту. Считаем число разных десятиминутных окон
--    (та же сетка, что у пика онлайна в activity_peaks) × 10.
-- 2. «За N дней» считалось по-разному: activity_companies (130) — от начала
--    календарного дня по Берлину минус (N-1) дней, activity_top_names,
--    activity_peaks и activity_accounts — от now() минус N суток. Цифры на
--    соседних вкладках кабинета расходились. Один хелпер activity_since(p_days)
--    для всех четырёх; формула — та, что была у activity_companies.
-- Тела функций — целиком из 130/131, меняется только окно и подсчёт минут;
-- права как были.
begin;
set local lock_timeout = '5s';

-- Начало окна «за N дней»: календарный день по Берлину минус (N-1) дней.
create or replace function public.activity_since(p_days integer)
returns timestamptz
language sql stable as $$
  select (date_trunc('day', now() at time zone 'Europe/Berlin') - make_interval(days => greatest(p_days, 1) - 1))
         at time zone 'Europe/Berlin';
$$;
comment on function public.activity_since(integer) is
  'Начало окна «за N дней» для экранов статистики: календарный день по Берлину минус (N-1) дней.';

-- По компаниям: активные за p_days дней (по Берлину), последний вход, три частых раздела.
create or replace function public.activity_companies(p_days integer)
returns table (company_id uuid, company_name text, active_users integer, events bigint,
               last_seen_at timestamptz, top_paths text[])
language sql stable security definer set search_path = public as $$
  with ev as (
    select e.company_id, e.user_id, e.kind, e.path, e.created_at
      from public.usage_events e
     where e.created_at >= public.activity_since(p_days)
  )
  select c.id, c.name,
         (select count(distinct ev.user_id)::int from ev where ev.company_id = c.id and ev.user_id is not null),
         (select count(*) from ev where ev.company_id = c.id),
         (select max(ev.created_at) from ev where ev.company_id = c.id),
         (select coalesce(array_agg(path order by n desc), '{}')
            from (select ev.path, count(*) n from ev where ev.company_id = c.id and ev.kind = 'view'
                  group by ev.path order by n desc limit 3) t)
    from public.organizations c
   where public.is_platform_admin() and c.parent_id is null
   order by c.name;
$$;

-- Топ имён кнопок/действий за период; p_company null = все компании.
create or replace function public.activity_top_names(p_company uuid, p_days integer, p_limit integer)
returns table (kind text, name text, hits bigint, companies integer, users integer)
language sql stable security definer set search_path = public as $$
  select e.kind, e.name, count(*) as hits, count(distinct e.company_id)::int, count(distinct e.user_id)::int
    from public.usage_events e
   where public.is_platform_admin()
     and e.kind in ('click', 'action')
     and e.created_at >= public.activity_since(p_days)
     and (p_company is null or e.company_id = p_company)
   group by e.kind, e.name
   order by hits desc
   limit greatest(p_limit, 1);
$$;

-- Пик онлайна по дням (Берлин): больше всего разных людей в одном 10-минутном окне.
create or replace function public.activity_peaks(p_days integer)
returns table (day date, peak integer, at_slot timestamptz)
language sql stable security definer set search_path = public as $$
  with slots as (
    select date_trunc('day', s.seen_at at time zone 'Europe/Berlin')::date as day,
           to_timestamp(floor(extract(epoch from s.seen_at) / 600) * 600) as slot,
           count(distinct s.user_id)::int as n
      from public.presence_samples s
     where public.is_platform_admin()
       and s.seen_at >= public.activity_since(p_days)
     group by 1, 2
  )
  select distinct on (day) day, n, slot
    from slots
   order by day desc, n desc, slot asc;
$$;

-- Аккаунты: последний вход (auth), последняя активность, время в приложении
-- (разные десятиминутные окна × 10 — несколько пингов в одно окно = одно окно).
create or replace function public.activity_accounts(p_days integer)
returns table (user_id uuid, full_name text, email text, company_id uuid, company_name text,
               last_sign_in_at timestamptz, last_seen_at timestamptz, active_minutes integer, days_active integer)
language sql stable security definer set search_path = public as $$
  with members as (
    select distinct on (m.user_id) m.user_id, coalesce(c.id, o.id) as company_id, coalesce(c.name, o.name) as company_name
      from public.organization_members m
      join public.organizations o on o.id = m.organization_id
      left join public.organizations c on c.id = o.parent_id
     where m.is_active
     order by m.user_id, m.created_at
  ),
  pings as (
    select s.user_id, max(s.seen_at) as last_seen_at,
           count(distinct floor(extract(epoch from s.seen_at) / 600))::int * 10 as active_minutes,
           count(distinct (s.seen_at at time zone 'Europe/Berlin')::date)::int as days_active
      from public.presence_samples s
     where s.seen_at >= public.activity_since(p_days)
     group by s.user_id
  )
  select mb.user_id, coalesce(pr.full_name, ''), u.email::text, mb.company_id, mb.company_name,
         u.last_sign_in_at, p.last_seen_at, coalesce(p.active_minutes, 0), coalesce(p.days_active, 0)
    from members mb
    join auth.users u on u.id = mb.user_id
    left join public.profiles pr on pr.id = mb.user_id
    left join pings p on p.user_id = mb.user_id
   where public.is_platform_admin()
     and not exists (select 1 from public.platform_admins pa where pa.user_id = mb.user_id)
   order by p.last_seen_at desc nulls last, u.last_sign_in_at desc nulls last;
$$;

revoke all on function public.activity_since(integer) from public, anon;
revoke all on function public.activity_companies(integer) from public, anon;
revoke all on function public.activity_top_names(uuid, integer, integer) from public, anon;
revoke all on function public.activity_peaks(integer) from public, anon;
revoke all on function public.activity_accounts(integer) from public, anon;
grant execute on function public.activity_since(integer) to authenticated;
grant execute on function public.activity_companies(integer) to authenticated;
grant execute on function public.activity_top_names(uuid, integer, integer) to authenticated;
grant execute on function public.activity_peaks(integer) to authenticated;
grant execute on function public.activity_accounts(integer) to authenticated;

commit;
