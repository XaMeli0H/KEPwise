-- 131. Нагрузка (спек 2026-09-13-load-stats-design): своя статистика скорости
--      и здоровья вместо API Vercel/Supabase, которых на наших тарифах нет.
--
-- 1. perf_samples — время ответа глазами клиента (TTFB, LCP, длительность
--    перехода) по страницам; пишет сам пользователь под RLS, читает платформа.
--    company_id — головная организация (127), как у usage_events.
-- 2. health_samples — круг «функция → база» под живой нагрузкой (каждый
--    двадцатый /api/track) и результат ночного крона. Пишет только сервисный
--    клиент; authenticated — только чтение платформой.
-- 3. Агрегаты — функции базы (definer, гейт is_platform_admin): перцентили
--    считать в JS по 30 дням выборки нельзя. platform_db_stats читает
--    pg_stat_database, pg_stat_statements и storage.objects — под владельцем
--    функции (postgres), которому эти каталоги доступны.
begin;
set local lock_timeout = '5s';

create table public.perf_samples (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  company_id uuid not null references public.organizations (id) on delete cascade,
  path text not null check (length(path) <= 160),
  device text not null default 'desktop' check (device in ('phone', 'desktop')),
  ttfb_ms integer check (ttfb_ms is null or (ttfb_ms >= 0 and ttfb_ms <= 120000)),
  lcp_ms integer check (lcp_ms is null or (lcp_ms >= 0 and lcp_ms <= 120000)),
  nav_ms integer not null check (nav_ms >= 0 and nav_ms <= 120000),
  created_at timestamptz not null default now()
);
comment on table public.perf_samples is 'Скорость глазами клиента: TTFB/LCP/переход по страницам (131). 30 дней.';
create index perf_samples_created_idx on public.perf_samples (created_at desc);
create index perf_samples_path_created_idx on public.perf_samples (path, created_at desc);
create index perf_samples_org_idx on public.perf_samples (organization_id);

create table public.health_samples (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('db_roundtrip', 'cron')),
  ok boolean not null default true,
  duration_ms integer not null check (duration_ms >= 0),
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
comment on table public.health_samples is 'Круг функция→база под нагрузкой и прогоны крона (131). 30 дней.';
create index health_samples_kind_created_idx on public.health_samples (kind, created_at desc);

-- След присутствия: одна строка на пинг (раз в 10 минут). Из него — пик онлайна
-- по дням и время в приложении по аккаунтам. 30 дней, как замеры.
create table public.presence_samples (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  company_id uuid not null references public.organizations (id) on delete cascade,
  device text not null default 'desktop' check (device in ('phone', 'desktop')),
  seen_at timestamptz not null default now()
);
comment on table public.presence_samples is 'Пинги присутствия (131): пик онлайна и время в приложении. 30 дней.';
create index presence_samples_seen_idx on public.presence_samples (seen_at desc);
create index presence_samples_user_seen_idx on public.presence_samples (user_id, seen_at desc);
create index presence_samples_org_idx on public.presence_samples (organization_id);

alter table public.perf_samples enable row level security;
alter table public.health_samples enable row level security;
alter table public.presence_samples enable row level security;

create policy "presence_samples insert own" on public.presence_samples for insert to authenticated
  with check (user_id = auth.uid() and organization_id in (select public.member_org_ids_direct()));
create policy "presence_samples platform reads" on public.presence_samples for select to authenticated
  using (public.is_platform_admin());
create policy "presence_samples platform deletes" on public.presence_samples for delete to authenticated
  using (public.is_platform_admin());
grant select, insert, delete on public.presence_samples to authenticated;

create policy "perf_samples insert own" on public.perf_samples for insert to authenticated
  with check (organization_id in (select public.member_org_ids_direct()));
create policy "perf_samples platform reads" on public.perf_samples for select to authenticated
  using (public.is_platform_admin());
create policy "perf_samples platform deletes" on public.perf_samples for delete to authenticated
  using (public.is_platform_admin());
grant select, insert, delete on public.perf_samples to authenticated;

create policy "health_samples platform reads" on public.health_samples for select to authenticated
  using (public.is_platform_admin());
create policy "health_samples platform deletes" on public.health_samples for delete to authenticated
  using (public.is_platform_admin());
grant select, delete on public.health_samples to authenticated;

-- Скорость по страницам: p50/p95 за p_days дней, телефон и компьютер раздельно.
create or replace function public.perf_pages(p_days integer)
returns table (path text, device text, samples bigint,
               p50_ttfb integer, p95_ttfb integer, p50_lcp integer, p95_lcp integer, p50_nav integer, p95_nav integer)
language sql stable security definer set search_path = public as $$
  select s.path, s.device, count(*),
         (percentile_cont(0.5) within group (order by s.ttfb_ms))::int,
         (percentile_cont(0.95) within group (order by s.ttfb_ms))::int,
         (percentile_cont(0.5) within group (order by s.lcp_ms))::int,
         (percentile_cont(0.95) within group (order by s.lcp_ms))::int,
         (percentile_cont(0.5) within group (order by s.nav_ms))::int,
         (percentile_cont(0.95) within group (order by s.nav_ms))::int
    from public.perf_samples s
   where public.is_platform_admin()
     and s.created_at >= now() - make_interval(days => greatest(p_days, 1))
   group by s.path, s.device
   order by 9 desc nulls last;
$$;

-- Скорость по часам за последние p_hours часов (по Берлину): когда проседает.
create or replace function public.perf_hours(p_hours integer)
returns table (hour_start timestamptz, samples bigint, p50_nav integer, p95_nav integer, p95_ttfb integer)
language sql stable security definer set search_path = public as $$
  select date_trunc('hour', s.created_at) as hour_start, count(*),
         (percentile_cont(0.5) within group (order by s.nav_ms))::int,
         (percentile_cont(0.95) within group (order by s.nav_ms))::int,
         (percentile_cont(0.95) within group (order by s.ttfb_ms))::int
    from public.perf_samples s
   where public.is_platform_admin()
     and s.created_at >= now() - make_interval(hours => greatest(p_hours, 1))
   group by 1
   order by 1;
$$;

-- «Сейчас онлайн»: пинг раз в десять минут (цена вызовов Vercel), окно — 15 минут.
create or replace function public.activity_online()
returns table (user_id uuid, full_name text, organization_id uuid, organization_name text,
               company_id uuid, company_name text, path text, device text, last_seen_at timestamptz)
language sql stable security definer set search_path = public as $$
  select p.user_id, coalesce(pr.full_name, '') as full_name, p.organization_id, o.name, p.company_id, c.name,
         p.path, p.device, p.last_seen_at
    from public.presence p
    join public.organizations o on o.id = p.organization_id
    join public.organizations c on c.id = p.company_id
    left join public.profiles pr on pr.id = p.user_id
   where public.is_platform_admin()
     and p.last_seen_at > now() - interval '15 minutes'
   order by p.last_seen_at desc;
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
       and s.seen_at >= now() - make_interval(days => greatest(p_days, 1))
     group by 1, 2
  )
  select distinct on (day) day, n, slot
    from slots
   order by day desc, n desc, slot asc;
$$;

-- Аккаунты: последний вход (auth), последняя активность, время в приложении.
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
    select s.user_id, max(s.seen_at) as last_seen_at, count(*)::int * 10 as active_minutes,
           count(distinct (s.seen_at at time zone 'Europe/Berlin')::date)::int as days_active
      from public.presence_samples s
     where s.seen_at >= now() - make_interval(days => greatest(p_days, 1))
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

-- Здоровье: круг функция→база за p_hours часов и последний прогон крона.
create or replace function public.health_summary(p_hours integer)
returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.is_platform_admin() then jsonb_build_object(
    'db', (select jsonb_build_object(
             'samples', count(*),
             'p50_ms', (percentile_cont(0.5) within group (order by duration_ms))::int,
             'p95_ms', (percentile_cont(0.95) within group (order by duration_ms))::int,
             'failures', count(*) filter (where not ok))
             from public.health_samples
            where kind = 'db_roundtrip' and created_at >= now() - make_interval(hours => greatest(p_hours, 1))),
    'cron', (select to_jsonb(h) from (
               select ok, duration_ms, detail, created_at from public.health_samples
                where kind = 'cron' order by created_at desc limit 1) h)
  ) else '{}'::jsonb end;
$$;

-- База: размер, соединения, кэш, хранилище, большие таблицы, медленные запросы.
create or replace function public.platform_db_stats()
returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare
  v jsonb;
  v_slow jsonb := '[]'::jsonb;
begin
  if not public.is_platform_admin() then return '{}'::jsonb; end if;
  -- pg_stat_statements живёт в схеме extensions (Supabase); без него — просто пусто.
  begin
    select coalesce(jsonb_agg(jsonb_build_object(
             'query', left(regexp_replace(query, '\s+', ' ', 'g'), 120),
             'calls', calls, 'mean_ms', round(mean_exec_time::numeric, 1), 'total_ms', round(total_exec_time::numeric)) order by mean_exec_time desc), '[]'::jsonb)
      into v_slow
      from (select query, calls, mean_exec_time, total_exec_time from extensions.pg_stat_statements
             -- только запросы приложения: PostgREST к public; служебные (аналитика,
             -- кэш схемы, каталоги) — шум, не наша нагрузка
             -- pg_stat_statements общий на кластер: только наша база (dbid)
             where dbid = (select oid from pg_database where datname = current_database())
               and calls >= 5 and query ilike '%public%'
               and query not ilike '%pg_stat%' and query not ilike '%pg_database_size%'
               and query not ilike '%_analytics%' and query not ilike '%pg_catalog%'
             order by mean_exec_time desc limit 10) q;
  exception when others then
    v_slow := '[]'::jsonb;
  end;
  select jsonb_build_object(
    'db_bytes', pg_database_size(current_database()),
    'connections', (select count(*) from pg_stat_activity where datname = current_database()),
    'max_connections', (select setting::int from pg_settings where name = 'max_connections'),
    'cache_hit', (select case when (blks_hit + blks_read) = 0 then null
                         else round(blks_hit::numeric / (blks_hit + blks_read), 4) end
                    from pg_stat_database where datname = current_database()),
    'storage_bytes', (select coalesce(sum((metadata->>'size')::bigint), 0) from storage.objects),
    'storage_files', (select count(*) from storage.objects),
    'tables', (select coalesce(jsonb_agg(jsonb_build_object('name', relname, 'bytes', bytes) order by bytes desc), '[]'::jsonb)
                 from (select relname, pg_total_relation_size('public.' || quote_ident(relname)) as bytes
                         from pg_stat_user_tables where schemaname = 'public'
                        order by 2 desc limit 8) t),
    'slow', v_slow,
    'measured_at', now()
  ) into v;
  return v;
exception when others then
  -- Не роняем экран: покажем, что есть, и текст причины.
  return jsonb_build_object('error', sqlerrm, 'measured_at', now());
end;
$$;

revoke all on function public.activity_peaks(integer) from public, anon;
revoke all on function public.activity_accounts(integer) from public, anon;
grant execute on function public.activity_peaks(integer) to authenticated;
grant execute on function public.activity_accounts(integer) to authenticated;
revoke all on function public.perf_pages(integer) from public, anon;
revoke all on function public.perf_hours(integer) from public, anon;
revoke all on function public.health_summary(integer) from public, anon;
revoke all on function public.platform_db_stats() from public, anon;
grant execute on function public.perf_pages(integer) to authenticated;
grant execute on function public.perf_hours(integer) to authenticated;
grant execute on function public.health_summary(integer) to authenticated;
grant execute on function public.platform_db_stats() to authenticated;

commit;
