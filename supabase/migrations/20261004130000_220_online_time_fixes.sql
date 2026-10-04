-- 220. Онлайн: правки по /qa 04.10 к 219 (вкладка «Онлайн» ещё не выпущена,
--      код, который зовёт team_online, на проде не работает — сигнатуру меняем
--      без оглядки на старых вызывающих).
--
-- 1. Гонка при перезагрузке: отметка ухода старой страницы и отметка открытия
--    новой уходят почти одновременно, время ставит база при вставке (219), и
--    изредка уход ложится ПОСЛЕ открытия. Тогда промежуток до следующего тика
--    (до 10 минут) пропадал, а человек считался «не в сети». Правило: отметка
--    ухода, пришедшая меньше чем через секунду после обычной, — не уход.
--    Настоящий заход короче секунды не бывает; цена — такой заход не закроет
--    отрезок, и следующая отметка в пределах 11 минут его продолжит.
-- 2. Пояс: день компании — по её поясу (organizations.timezone), а не по Берлину.
--    Кабинет платформы остаётся по Берлину (решение 14.09). Неизвестный пояс —
--    Берлин, а не ошибка.
-- 3. team_online отдаёт, БЫЛ ЛИ человек сегодня и сколько дней за неделю: одна
--    отметка — это 0 секунд, но человек заходил («< 1 min», а не «—»). И время
--    последнего входа (auth): приглашённый, который ещё не входил, — не «не был
--    30 дней».

begin;
set local lock_timeout = '5s';

-- ── Ядро с поясом и правилом «уход меньше чем через секунду — не уход» ───────
create or replace function public.online_days_core(p_from date, p_to date, p_user uuid, p_company uuid, p_tz text)
returns table (user_id uuid, day date, seconds integer, first_seen timestamptz, last_seen timestamptz)
language sql stable security definer set search_path = public as $$
  with tz as (
    select case when exists (select 1 from pg_timezone_names n where n.name = p_tz) then p_tz else 'Europe/Berlin' end as name
  ),
  raw as (
    select ps.user_id, ps.seen_at, ps.leaving,
           (ps.seen_at at time zone (select name from tz))::date as day
      from public.presence_samples ps
     where ps.seen_at >= (p_from::timestamp at time zone (select name from tz))
       and ps.seen_at < ((p_to + 1)::timestamp at time zone (select name from tz))
       and (p_user is null or ps.user_id = p_user)
       and (p_company is null or ps.company_id = p_company)
  ),
  s as (
    select r.user_id, r.day, r.seen_at,
           r.leaving and not coalesce(
             not lag(r.leaving) over w0 and r.seen_at - lag(r.seen_at) over w0 < interval '1 second', false) as leaving
      from raw r
    window w0 as (partition by r.user_id, r.day order by r.seen_at)
  ),
  g as (
    select s.user_id, s.day, s.seen_at,
           lag(s.seen_at) over w as prev_at,
           lag(s.leaving) over w as prev_leaving
      from s
    window w as (partition by s.user_id, s.day order by s.seen_at)
  )
  select g.user_id, g.day,
         coalesce(sum(extract(epoch from g.seen_at - g.prev_at))
                    filter (where g.prev_at is not null
                              and not g.prev_leaving
                              and g.seen_at - g.prev_at <= interval '11 minutes'), 0)::int,
         min(g.seen_at), max(g.seen_at)
    from g
   group by g.user_id, g.day;
$$;
comment on function public.online_days_core(date, date, uuid, uuid, text) is
  'Онлайн по дням в поясе p_tz: сумма промежутков между отметками не длиннее 11 минут, кроме промежутка после отметки ухода; уход меньше чем через секунду после обычной отметки — не уход (220). Без гейта — только для обёрток.';
revoke all on function public.online_days_core(date, date, uuid, uuid, text) from public, anon, authenticated;

-- Платформа — по Берлину, как весь кабинет.
create or replace function public.activity_online_days(p_from date, p_to date, p_user uuid default null)
returns table (user_id uuid, day date, seconds integer, first_seen timestamptz, last_seen timestamptz)
language sql stable security definer set search_path = public as $$
  select c.* from public.online_days_core(p_from, p_to, p_user, null, 'Europe/Berlin') c
   where public.is_platform_admin()
   order by c.user_id, c.day;
$$;

create or replace function public.activity_online_time(p_from date, p_to date, p_user uuid default null)
returns table (user_id uuid, seconds integer, days_active integer, first_seen timestamptz, last_seen timestamptz)
language sql stable security definer set search_path = public as $$
  select c.user_id, sum(c.seconds)::int, count(*)::int, min(c.first_seen), max(c.last_seen)
    from public.online_days_core(p_from, p_to, p_user, null, 'Europe/Berlin') c
   where public.is_platform_admin()
   group by c.user_id;
$$;

-- Старое ядро без пояса больше никто не зовёт.
drop function if exists public.online_days_core(date, date, uuid, uuid);

-- ── Онлайн команды: новая сигнатура и новые колонки ──────────────────────────
drop function if exists public.team_online(uuid, date);

create or replace function public.team_online(p_company uuid, p_today date, p_tz text)
returns table (user_id uuid, full_name text, email text, online_now boolean, last_seen timestamptz,
               last_sign_in_at timestamptz,
               today_seen boolean, today_seconds integer,
               week_days integer, week_seconds integer,
               month_days integer, month_seconds integer)
language sql stable security definer set search_path = public as $$
  with allowed as (
    select public.current_user_is_org_admin_direct(p_company)
           and exists (select 1 from public.organizations o where o.id = p_company and o.parent_id is null) as ok
  ),
  members as (
    select distinct m.user_id
      from public.organization_members m
      join public.organizations o on o.id = m.organization_id
     where m.is_active
       and (o.id = p_company or o.parent_id = p_company)
       and not exists (select 1 from public.platform_admins pa where pa.user_id = m.user_id)
  ),
  d as (
    select c.* from public.online_days_core(p_today - 29, p_today, null, p_company, p_tz) c
     where (select ok from allowed)
  ),
  -- Последние две отметки: уход сразу за открытием (гонка, п. 1) — не уход.
  recent as (
    select ps.user_id, ps.seen_at, ps.leaving,
           lag(ps.seen_at) over w as prev_at, lag(ps.leaving) over w as prev_leaving,
           row_number() over (partition by ps.user_id order by ps.seen_at desc) as rn
      from public.presence_samples ps
     where ps.company_id = p_company
       and ps.seen_at > now() - interval '30 days'
       and (select ok from allowed)
    window w as (partition by ps.user_id order by ps.seen_at)
  ),
  last_sample as (
    select r.user_id, r.seen_at,
           r.leaving and not coalesce(not r.prev_leaving and r.seen_at - r.prev_at < interval '1 second', false) as leaving
      from recent r
     where r.rn = 1
  )
  select mb.user_id, coalesce(pr.full_name, ''), u.email::text,
         coalesce(ls.seen_at > now() - interval '15 minutes' and not ls.leaving, false),
         ls.seen_at,
         u.last_sign_in_at,
         exists (select 1 from d where d.user_id = mb.user_id and d.day = p_today),
         coalesce((select sum(d.seconds) from d where d.user_id = mb.user_id and d.day = p_today), 0)::int,
         (select count(*) from d where d.user_id = mb.user_id and d.day > p_today - 7)::int,
         coalesce((select sum(d.seconds) from d where d.user_id = mb.user_id and d.day > p_today - 7), 0)::int,
         (select count(*) from d where d.user_id = mb.user_id)::int,
         coalesce((select sum(d.seconds) from d where d.user_id = mb.user_id), 0)::int
    from members mb
    join auth.users u on u.id = mb.user_id
    left join public.profiles pr on pr.id = mb.user_id
    left join last_sample ls on ls.user_id = mb.user_id
   where (select ok from allowed)
   order by ls.seen_at desc nulls last, coalesce(pr.full_name, u.email::text);
$$;
comment on function public.team_online(uuid, date, text) is
  'Онлайн команды для владельца или админа головной организации в поясе компании: был ли сегодня, дни и время за сегодня, 7 и 30 дней, «в сети», последний вход. Не админ — ноль строк (219, 220).';

revoke all on function public.team_online(uuid, date, text) from public, anon;
grant execute on function public.team_online(uuid, date, text) to authenticated;

commit;
