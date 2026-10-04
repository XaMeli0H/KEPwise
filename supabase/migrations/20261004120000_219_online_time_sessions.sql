-- 219. Онлайн — настоящее время от входа до ухода, а не десятиминутные окна;
--      онлайн своей команды для админа компании (04.10).
--
-- 1. До сих пор время в приложении было «число разных десятиминутных окон × 10»
--    (138): человек открыл приложение на две секунды — пинг при открытии и пинг
--    при уходе легли в одно окно, и в кабинете стояло «10 min». Владелец 04.10:
--    «зашёл на 2 секунды, а онлайн 10 минут — не очень».
-- 2. Теперь время — сумма промежутков между соседними отметками присутствия
--    одного человека за день, если промежуток не длиннее 11 минут (пинг идёт раз
--    в десять минут, пока человек что-то делает; минута — запас на дрожание
--    таймера). Промежуток длиннее — человек простаивал или закрывал приложение,
--    он не считается.
-- 3. presence_samples.leaving — отметка ухода (вкладка скрыта, страница
--    закрыта). Промежуток ПОСЛЕ неё не считается никогда: иначе человек, ушедший
--    в другое приложение на пять минут, получал бы эти пять минут онлайна.
--    Старые строки — false: для них работает только правило 11 минут.
-- 4. День — по Берлину; промежуток через полночь не считается (день стоит сам
--    по себе, и сумма дней равна итогу за период).
-- 5. Ядро online_days_core без гейта закрыто от клиентов (revoke): его зовут
--    только обёртки, у каждой свой гейт.
--    • activity_online_days / activity_online_time — платформа (is_platform_admin);
--      activity_accounts (138) остаётся для последнего входа, её active_minutes
--      больше не показывается.
--    • team_online(p_company) — владелец или админ (admin = edit) головной
--      организации компании, с подтверждённым вторым фактором (verified_uid,
--      197). Видит только своих: участников компании и её депо, без
--      платформенных аккаунтов; только время и «в сети», без ленты разделов.
--      Чужая компания, депо вместо компании или не админ — ноль строк, не ошибка.
-- 6. Отметку пишет сам человек под своим JWT (131), а значит может писать и
--    мимо /api/track. Пока цифры видела только платформа, это было неважно;
--    теперь по ним смотрит начальник. Триггер ставит seen_at = now() и
--    company_id = головная организация для любой вставки с клиента: отметку
--    «задним числом» или в чужую компанию не вставить. Уход (leaving) подделать
--    можно, но он только уменьшает своё же время.
-- 7. Две вкладки или телефон и ПК одновременно: уход в одной закрывает отрезок,
--    и время до следующего пинга другой (≤ 10 минут) не считается. Время
--    занижается, не завышается — приемлемо.

begin;
set local lock_timeout = '5s';

alter table public.presence_samples
  add column if not exists leaving boolean not null default false;
comment on column public.presence_samples.leaving is
  'Отметка ухода (вкладка скрыта или закрыта): промежуток после неё в онлайн не входит (219).';

-- Онлайн команды фильтрует по компании и времени.
create index if not exists presence_samples_company_seen_idx
  on public.presence_samples (company_id, seen_at desc);

-- Время и компанию отметки с клиента ставит база, а не тело запроса.
create or replace function public.presence_samples_server_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Роль — из токена запроса: внутри security definer current_user — владелец
  -- функции, а не тот, кто вставляет. Служебный ключ и SQL Editor — как есть.
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    new.seen_at := now();
    select coalesce(o.parent_id, o.id) into new.company_id
      from public.organizations o where o.id = new.organization_id;
  end if;
  return new;
end;
$$;
revoke all on function public.presence_samples_server_fields() from public, anon, authenticated;
drop trigger if exists presence_samples_server_fields on public.presence_samples;
create trigger presence_samples_server_fields before insert on public.presence_samples
  for each row execute function public.presence_samples_server_fields();

-- ── Ядро: онлайн по дням, без гейта ──────────────────────────────────────────
create or replace function public.online_days_core(p_from date, p_to date, p_user uuid, p_company uuid)
returns table (user_id uuid, day date, seconds integer, first_seen timestamptz, last_seen timestamptz)
language sql stable security definer set search_path = public as $$
  with s as (
    select ps.user_id, ps.seen_at, ps.leaving,
           (ps.seen_at at time zone 'Europe/Berlin')::date as day
      from public.presence_samples ps
     where ps.seen_at >= (p_from::timestamp at time zone 'Europe/Berlin')
       and ps.seen_at < ((p_to + 1)::timestamp at time zone 'Europe/Berlin')
       and (p_user is null or ps.user_id = p_user)
       and (p_company is null or ps.company_id = p_company)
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
comment on function public.online_days_core(date, date, uuid, uuid) is
  'Онлайн по дням (Берлин): сумма промежутков между отметками присутствия не длиннее 11 минут, кроме промежутка после отметки ухода. Без гейта — только для обёрток (219).';
revoke all on function public.online_days_core(date, date, uuid, uuid) from public, anon, authenticated;

-- ── Платформа ─────────────────────────────────────────────────────────────────
-- Онлайн по дням: секунды, первая и последняя отметка дня. p_user null — все.
create or replace function public.activity_online_days(p_from date, p_to date, p_user uuid default null)
returns table (user_id uuid, day date, seconds integer, first_seen timestamptz, last_seen timestamptz)
language sql stable security definer set search_path = public as $$
  select c.* from public.online_days_core(p_from, p_to, p_user, null) c
   where public.is_platform_admin()
   order by c.user_id, c.day;
$$;

-- Итог за период по человеку: секунды, дни с отметками, первая и последняя отметка.
create or replace function public.activity_online_time(p_from date, p_to date, p_user uuid default null)
returns table (user_id uuid, seconds integer, days_active integer, first_seen timestamptz, last_seen timestamptz)
language sql stable security definer set search_path = public as $$
  select c.user_id, sum(c.seconds)::int, count(*)::int, min(c.first_seen), max(c.last_seen)
    from public.online_days_core(p_from, p_to, p_user, null) c
   where public.is_platform_admin()
   group by c.user_id;
$$;

-- ── Админ компании: онлайн своей команды ─────────────────────────────────────
-- p_today — сегодня по поясу компании (считает сервер приложения, как везде).
-- Неделя и месяц — 7 и 30 дней, заканчивая сегодняшним. «В сети» — последняя
-- отметка моложе 15 минут и не уход (тот же порог, что у кабинета, 131).
create or replace function public.team_online(p_company uuid, p_today date)
returns table (user_id uuid, full_name text, email text, online_now boolean, last_seen timestamptz,
               today_seconds integer, week_seconds integer, month_seconds integer, month_days integer)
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
    select c.* from public.online_days_core(p_today - 29, p_today, null, p_company) c
     where (select ok from allowed)
  ),
  last_sample as (
    select distinct on (ps.user_id) ps.user_id, ps.seen_at, ps.leaving
      from public.presence_samples ps
     where ps.company_id = p_company
       and ps.seen_at > now() - interval '30 days'
       and (select ok from allowed)
     order by ps.user_id, ps.seen_at desc
  )
  select mb.user_id, coalesce(pr.full_name, ''), u.email::text,
         coalesce(ls.seen_at > now() - interval '15 minutes' and not ls.leaving, false),
         ls.seen_at,
         coalesce((select sum(d.seconds) from d where d.user_id = mb.user_id and d.day = p_today), 0)::int,
         coalesce((select sum(d.seconds) from d where d.user_id = mb.user_id and d.day > p_today - 7), 0)::int,
         coalesce((select sum(d.seconds) from d where d.user_id = mb.user_id), 0)::int,
         (select count(*) from d where d.user_id = mb.user_id)::int
    from members mb
    join auth.users u on u.id = mb.user_id
    left join public.profiles pr on pr.id = mb.user_id
    left join last_sample ls on ls.user_id = mb.user_id
   where (select ok from allowed)
   order by ls.seen_at desc nulls last, coalesce(pr.full_name, u.email::text);
$$;
comment on function public.team_online(uuid, date) is
  'Онлайн команды для владельца или админа головной организации: сегодня, 7 и 30 дней, «в сети». Не админ — ноль строк (219).';

revoke all on function public.activity_online_days(date, date, uuid) from public, anon;
revoke all on function public.activity_online_time(date, date, uuid) from public, anon;
revoke all on function public.team_online(uuid, date) from public, anon;
grant execute on function public.activity_online_days(date, date, uuid) to authenticated;
grant execute on function public.activity_online_time(date, date, uuid) to authenticated;
grant execute on function public.team_online(uuid, date) to authenticated;

commit;
