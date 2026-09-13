-- 130. Статистика активности (спек docs/superpowers/specs/2026-09-13-admin-domain-analytics-design.md).
--
-- 1. presence — кто сейчас онлайн: одна строка на аккаунт (user_id — первичный
--    ключ), пинг из оболочки делает upsert. История не хранится: «онлайн» —
--    last_seen_at моложе двух минут.
-- 2. usage_events — просмотры, клики, действия. Имя события без персональных
--    данных по построению (это гарантирует сборщик, не база); meta — только
--    техническое (длительность, статус ответа).
-- 3. company_id — головная организация (127): цифры по компании не плавают при
--    удалении депо (organization_id каскадом) или аккаунта (user_id → null,
--    не каскад: лента уволенного остаётся без имени, счётчики компании не
--    меняются задним числом).
-- 4. Пишет сам человек под RLS в свою организацию; читает и удаляет только
--    платформа (is_platform_admin). У presence, кроме update, есть политика
--    чтения СВОЕЙ строки (user_id = auth.uid()) — не по замыслу, а по
--    устройству Postgres: «insert … on conflict (user_id) do update» читает
--    колонку арбитра, поэтому требует SELECT, и при RLS все select-политики
--    навешиваются как with check на новую строку. Без такой политики пинг
--    падал даже на ветке insert (проверено 13.09), а обычный update … where
--    молча давал 0 строк. Чужих строк человек не видит. У usage_events политик
--    чтения для клиента нет: insert без returning в SELECT не нуждается —
--    поэтому вставлять события без .select().
-- 5. Агрегаты считает база: 60 человек × месяц ≈ 180 000 строк, readAll на
--    экран — минуты. Функции security definer с гейтом is_platform_admin()
--    внутри: не платформа получает ноль строк, не ошибку.

begin;
set local lock_timeout = '5s';

-- ── 1. presence ───────────────────────────────────────────────────────────────

create table public.presence (
  user_id uuid primary key references auth.users (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  company_id uuid not null references public.organizations (id) on delete cascade,
  last_seen_at timestamptz not null default now(),
  path text not null default '/',
  device text not null default 'desktop' check (device in ('phone', 'desktop')),
  updated_at timestamptz not null default now()
);
comment on table public.presence is
  'Текущее присутствие аккаунта (одна строка на user_id). Онлайн — last_seen_at моложе двух минут. Читает только платформа.';
create index presence_org_idx on public.presence (organization_id);
create index presence_company_seen_idx on public.presence (company_id, last_seen_at desc);
create trigger presence_set_updated_at before update on public.presence
  for each row execute function public.set_updated_at();

-- ── 2. usage_events ───────────────────────────────────────────────────────────

create table public.usage_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  company_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  kind text not null check (kind in ('view', 'click', 'action')),
  name text not null check (length(name) <= 80),
  path text not null default '/' check (length(path) <= 160),
  device text not null default 'desktop' check (device in ('phone', 'desktop')),
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
comment on table public.usage_events is
  'Журнал активности: просмотры, клики, действия. Без персональных данных в name/meta. Хранение 90 дней. Читает только платформа.';
create index usage_events_org_created_idx on public.usage_events (organization_id, created_at desc);
create index usage_events_company_created_idx on public.usage_events (company_id, created_at desc);
create index usage_events_user_created_idx on public.usage_events (user_id, created_at desc);
create index usage_events_company_name_idx on public.usage_events (company_id, kind, name, created_at desc);

-- ── 3. RLS: пишет сам человек в свою организацию, читает только платформа ─────

alter table public.presence enable row level security;
alter table public.usage_events enable row level security;

create policy "presence insert own" on public.presence for insert to authenticated
  with check (user_id = auth.uid() and organization_id in (select public.member_org_ids_direct()));
create policy "presence update own" on public.presence for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and organization_id in (select public.member_org_ids_direct()));
create policy "presence select own" on public.presence for select to authenticated
  using (user_id = auth.uid());
create policy "presence platform reads" on public.presence for select to authenticated
  using (public.is_platform_admin());
create policy "presence platform deletes" on public.presence for delete to authenticated
  using (public.is_platform_admin());

create policy "usage_events insert own" on public.usage_events for insert to authenticated
  with check (user_id = auth.uid() and organization_id in (select public.member_org_ids_direct()));
create policy "usage_events platform reads" on public.usage_events for select to authenticated
  using (public.is_platform_admin());
create policy "usage_events platform deletes" on public.usage_events for delete to authenticated
  using (public.is_platform_admin());

grant select, insert, update, delete on public.presence to authenticated;
grant select, insert, delete on public.usage_events to authenticated;

-- ── 4. Агрегаты для экранов /platform/stats ───────────────────────────────────

-- Сейчас онлайн: пинг моложе двух минут.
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
     and p.last_seen_at > now() - interval '2 minutes'
   order by p.last_seen_at desc;
$$;

-- По компаниям: активные за p_days дней (по Берлину), последний вход, три частых раздела.
create or replace function public.activity_companies(p_days integer)
returns table (company_id uuid, company_name text, active_users integer, events bigint,
               last_seen_at timestamptz, top_paths text[])
language sql stable security definer set search_path = public as $$
  with since as (
    select (date_trunc('day', now() at time zone 'Europe/Berlin') - make_interval(days => greatest(p_days, 1) - 1))
           at time zone 'Europe/Berlin' as ts
  ),
  ev as (
    select e.company_id, e.user_id, e.kind, e.path, e.created_at
      from public.usage_events e, since
     where e.created_at >= since.ts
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
     and e.created_at >= now() - make_interval(days => greatest(p_days, 1))
     and (p_company is null or e.company_id = p_company)
   group by e.kind, e.name
   order by hits desc
   limit greatest(p_limit, 1);
$$;

revoke all on function public.activity_online() from public, anon;
revoke all on function public.activity_companies(integer) from public, anon;
revoke all on function public.activity_top_names(uuid, integer, integer) from public, anon;
grant execute on function public.activity_online() to authenticated;
grant execute on function public.activity_companies(integer) to authenticated;
grant execute on function public.activity_top_names(uuid, integer, integer) to authenticated;

commit;
