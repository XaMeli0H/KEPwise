-- 236. Связанные фирмы: связка двух головных организаций (company_links) и
-- append-only журнал её шагов (company_link_events).
--
-- Зачем: у одного владельца две фирмы — два юрлица, у каждой своя подписка, свой
-- договор с GLS/DPD, Hoyer, свой Marktzugang. Машины и инвентарь нужно
-- передавать между ними (237/238), а людям с доступом к обеим — переключаться.
-- Локации (127) этого не решают: локация — часть того же юрлица, а переезд
-- (132/187) переписывает organization_id вместе с историей; между юрлицами так
-- нельзя (учёт фирмы А — её учёт, HGB 10 лет). Передача между фирмами
-- разрешена только внутри активной связки — её и заводит эта миграция.
-- Спек: docs/superpowers/specs/2026-10-07-linked-companies-design.md, § «Связка»,
-- § «Права и RLS».
--
-- Решения (владелец 07.10, № 1 спека; прогулка 07.10):
--   • связку ЗАПУСКАЕТ ПЛАТФОРМА, ПОДТВЕРЖДАЮТ ОБА СОБСТВЕННИКА. Предложить —
--     только `is_platform_admin()`; подтвердить или отклонить — член головной
--     организации своей стороны с `is_owner` (активное членство); пока нет обоих
--     подтверждений, связка `proposed` и `linked_company_ids` её не отдаёт —
--     ничего не открывается. Админ фирмы (admin = edit) запрос видит, но не
--     отвечает: связка открывает передачу данных юрлица, это решение владельца;
--   • ПАРА, А НЕ ГРУППА. Третья фирма того же владельца — отдельная пара:
--     у группы нужен был бы общий «центр», правила вступления и выхода и
--     подтверждение каждым участником каждого нового — сложность без
--     спроса. Пара хранится упорядоченно (`company_a < company_b`), поэтому
--     «А–Б» и «Б–А» — одна строка, а частичный unique держит одну живую
--     (`proposed`/`active`) связку на пару. После `declined`/`dissolved` пару
--     можно предложить снова — новой строкой; старая остаётся как история;
--   • связываются ФИРМЫ ЦЕЛИКОМ — только головные (`parent_id is null`), это
--     держит триггер `company_links_heads_only` (второй замок к проверке в
--     функции). Локации фирмы входят в связку вместе с ней: `linked_company_ids`
--     принимает и id локации и отвечает головными id связанных фирм;
--   • если один человек — собственник обеих фирм, он подтверждает дважды:
--     каждый вызов ставит отметку первой ещё не подтверждённой своей стороны;
--   • разорвать — собственник любой стороны или платформа, из `proposed` или
--     `active`. Разрыв закрывает новые передачи сразу (`linked_company_ids`
--     смотрит только `active`); сделанные передачи, журнал и членства людей не
--     трогаются;
--   • ПИШУТ ТОЛЬКО ФУНКЦИИ (security definer). У authenticated на обе таблицы —
--     только SELECT; журнал шагов append-only: ни политик, ни прав на
--     update/delete. `organization_id` в журнале — сторона, от имени которой
--     сделан шаг; NULL — шаг платформы (предложение, разрыв из кабинета);
--   • «кто я» — через `public.verified_uid()` (197), не `auth.uid()`: сессия aal1
--     при включённом втором факторе не подтверждает и не рвёт связку. Отсюда
--     следствие для приложения: `propose_company_link` зовётся КЛИЕНТОМ СЕССИИ
--     платформенного админа, а не `createAdminClient()` — у сервисной роли нет
--     uid, `is_platform_admin()` для неё ложь, и функция ответит `forbidden`;
--   • `linked_company_ids` отдаёт связанные фирмы только члену фирмы (головной
--     или её локации) и платформе: чужой по id фирмы не узнаёт, с кем она
--     связана. Её зовут функции передачи (237/238) от имени того же человека.
--
-- Сознательные отступления от шаблона миграции:
--   • НЕТ `organization_id not null`. Связка принадлежит ДВУМ арендаторам сразу —
--     `company_a` и `company_b`; одна колонка организации соврала бы про вторую
--     сторону. RLS связки смотрит на обе. В журнале `organization_id` — сторона,
--     от имени которой сделан шаг, и она NULL для шагов платформы (предложение,
--     разрыв из кабинета): платформа не действует от имени фирмы. RLS журнала
--     идёт через `link_id` — строку видит тот, кто видит саму связку;
--   • удаление фирмы КАСКАДОМ стирает её связки (`company_a/company_b → on
--     delete cascade`) и вместе с ними журнал согласий (`link_id → on delete
--     cascade`) — для ОБЕИХ сторон. Норма проекта — архив вместо удаления, а
--     `deleteOrganization` в кабинете платформы — полное стирание фирмы; согласие
--     на связку с несуществующей фирмой ничего не стоит. След для второй стороны
--     хранит журнал передач (237): там свой снимок названий и
--     `on delete set null`, сделанные передачи не теряются;
--   • авторы шагов (`proposed_by`, `a_/b_confirmed_by`, `closed_by`,
--     `company_link_events.actor_id`) — `on delete set null`, а не `restrict`, как
--     `vehicle_status_events.actor_id` (003). Там автор — часть учёта машины
--     фирмы (HGB 10 лет), и аккаунт с историей удалять нельзя. Здесь шаг связки —
--     решение собственника, не бухгалтерская запись: удаление аккаунта по DSGVO
--     (ст. 17) не должно упираться в связку; факт шага, время и сторона
--     остаются, пропадает только ссылка на стёртого человека.
--
-- Коды отказов (raise exception '<code>'): forbidden, invalid_argument,
-- not_a_company, same_company, link_exists, not_found, link_closed,
-- already_confirmed, accept_required.
--
-- Номера 236–238 — за «Связанными фирмами» (договорённость
-- docs/superpowers/coordination/2026-10-07-linked-companies-vs-locations.md).
-- Отметка времени 120500, а не 120000: 20261007120000 уже занята миграцией 232
-- «Рабочего времени» в main — одинаковая версия уронила бы `db:reset`.
--
-- Проверка после применения (облако):
--   select
--    to_regclass('public.company_links') is not null
--      and to_regclass('public.company_link_events') is not null as tables,                      -- true
--    (select count(*) from pg_policies where schemaname = 'public'
--      and tablename in ('company_links', 'company_link_events')) as policies,                   -- 2
--    (select count(*) from pg_class where relname in ('company_links', 'company_link_events')
--      and relkind = 'r' and relrowsecurity) as rls_on,                                          -- 2
--    has_table_privilege('authenticated', 'public.company_links', 'SELECT') as links_sel,        -- true
--    has_table_privilege('authenticated', 'public.company_links', 'INSERT')
--      or has_table_privilege('authenticated', 'public.company_links', 'UPDATE')
--      or has_table_privilege('authenticated', 'public.company_links', 'DELETE') as links_write, -- false
--    has_table_privilege('authenticated', 'public.company_link_events', 'SELECT') as ev_sel,     -- true
--    has_table_privilege('authenticated', 'public.company_link_events', 'INSERT')
--      or has_table_privilege('authenticated', 'public.company_link_events', 'UPDATE')
--      or has_table_privilege('authenticated', 'public.company_link_events', 'DELETE') as ev_write, -- false
--    has_table_privilege('anon', 'public.company_links', 'SELECT') as anon_sel,                 -- false
--    (select count(*) from (values
--       ('public.propose_company_link(uuid,uuid)'), ('public.respond_company_link(uuid,boolean)'),
--       ('public.dissolve_company_link(uuid)'), ('public.linked_company_ids(uuid)')) f(sig)
--      where has_function_privilege('authenticated', f.sig, 'EXECUTE')
--        and not has_function_privilege('anon', f.sig, 'EXECUTE')) as fn_auth_only,              -- 4
--    (select count(*) from pg_trigger where tgname = 'company_links_heads_only') as heads_guard; -- 1

begin;

-- ═══ Таблицы ═════════════════════════════════════════════════════════════════

create table public.company_links (
  id uuid primary key default gen_random_uuid(),
  company_a uuid not null references public.organizations (id) on delete cascade,
  company_b uuid not null references public.organizations (id) on delete cascade,
  status text not null default 'proposed'
    check (status in ('proposed', 'active', 'declined', 'dissolved')),
  proposed_by uuid references auth.users (id) on delete set null,
  proposed_at timestamptz not null default now(),
  a_confirmed_by uuid references auth.users (id) on delete set null,
  a_confirmed_at timestamptz,
  b_confirmed_by uuid references auth.users (id) on delete set null,
  b_confirmed_at timestamptz,
  closed_by uuid references auth.users (id) on delete set null,
  closed_at timestamptz,
  constraint company_links_ordered check (company_a < company_b)
);

-- Одна живая связка на пару; закрытые остаются историей.
create unique index company_links_live_pair_idx
  on public.company_links (company_a, company_b)
  where status in ('proposed', 'active');
create index company_links_a_idx on public.company_links (company_a, status);
create index company_links_b_idx on public.company_links (company_b, status);

create table public.company_link_events (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.company_links (id) on delete cascade,
  kind text not null check (kind in ('proposed', 'confirmed', 'declined', 'dissolved')),
  actor_id uuid references auth.users (id) on delete set null,
  -- Сторона, от имени которой сделан шаг; NULL — шаг платформы.
  organization_id uuid references public.organizations (id) on delete cascade,
  created_at timestamptz not null default now()
);

create index company_link_events_link_idx on public.company_link_events (link_id, created_at);
create index company_link_events_org_idx on public.company_link_events (organization_id, created_at);

-- Страж 194: строку журнала нельзя унести в другую организацию прямым UPDATE.
-- Права на UPDATE у клиента нет и так — страж держит и служебные пути.
drop trigger if exists zzz_org_change_guard on public.company_link_events;
create trigger zzz_org_change_guard before update on public.company_link_events
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

-- ═══ Только головные фирмы ═══════════════════════════════════════════════════

create or replace function public.company_links_heads_only()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.organizations where id = new.company_a and parent_id is null)
     or not exists (select 1 from public.organizations where id = new.company_b and parent_id is null) then
    raise exception 'not_a_company' using errcode = 'P0002';
  end if;
  return new;
end;
$$;
revoke all on function public.company_links_heads_only() from public, anon, authenticated;

drop trigger if exists company_links_heads_only on public.company_links;
create trigger company_links_heads_only
  before insert or update of company_a, company_b on public.company_links
  for each row execute function public.company_links_heads_only();

-- ═══ RLS: читают собственник и админы сторон, платформа; пишут только функции ═

alter table public.company_links enable row level security;
alter table public.company_link_events enable row level security;

-- admin_org_ids_direct — членства с is_owner или admin = edit (через
-- verified_uid, 197). Сравнение с company_a/company_b оставляет только
-- головные членства: связка живёт на фирме, а не на локации.
drop policy if exists "owners and admins read company links" on public.company_links;
create policy "owners and admins read company links"
  on public.company_links for select to authenticated
  using (
    company_a in (select public.admin_org_ids_direct())
    or company_b in (select public.admin_org_ids_direct())
    or public.is_platform_admin()
  );

drop policy if exists "owners and admins read company link events" on public.company_link_events;
create policy "owners and admins read company link events"
  on public.company_link_events for select to authenticated
  using (
    public.is_platform_admin()
    or exists (
      select 1 from public.company_links l
       where l.id = link_id
         and (l.company_a in (select public.admin_org_ids_direct())
              or l.company_b in (select public.admin_org_ids_direct()))
    )
  );

-- insert/update/delete-политик нет намеренно: пишут только функции ниже.
revoke all on public.company_links from anon, authenticated;
grant select on public.company_links to authenticated;
revoke all on public.company_link_events from anon, authenticated;
grant select on public.company_link_events to authenticated;

-- ═══ Предложить (платформа) ══════════════════════════════════════════════════

create or replace function public.propose_company_link(p_a uuid, p_b uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := public.verified_uid();
  v_a uuid;
  v_b uuid;
  v_id uuid;
begin
  if v_me is null or not public.is_platform_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_a is null or p_b is null then
    raise exception 'invalid_argument' using errcode = '22004';
  end if;
  if p_a = p_b then
    raise exception 'same_company' using errcode = '22023';
  end if;
  if not exists (select 1 from public.organizations where id = p_a and parent_id is null)
     or not exists (select 1 from public.organizations where id = p_b and parent_id is null) then
    raise exception 'not_a_company' using errcode = 'P0002';
  end if;

  v_a := least(p_a, p_b);
  v_b := greatest(p_a, p_b);

  if exists (
    select 1 from public.company_links
     where company_a = v_a and company_b = v_b and status in ('proposed', 'active')
  ) then
    raise exception 'link_exists' using errcode = '23505';
  end if;

  begin
    insert into public.company_links (company_a, company_b, proposed_by)
    values (v_a, v_b, v_me)
    returning id into v_id;
  exception when unique_violation then
    -- Гонка двух вкладок кабинета: частичный unique уже держит живую пару.
    raise exception 'link_exists' using errcode = '23505';
  end;

  insert into public.company_link_events (link_id, kind, actor_id, organization_id)
  values (v_id, 'proposed', v_me, null);

  return v_id;
end;
$$;
revoke all on function public.propose_company_link(uuid, uuid) from public, anon;
grant execute on function public.propose_company_link(uuid, uuid) to authenticated;

-- ═══ Подтвердить или отклонить (собственник своей стороны) ═══════════════════

create or replace function public.respond_company_link(p_link uuid, p_accept boolean)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := public.verified_uid();
  v_link public.company_links%rowtype;
  v_owner_a boolean;
  v_owner_b boolean;
  v_side uuid;
  v_status text;
begin
  -- for update: два собственника подтверждают одновременно — второй ждёт и
  -- видит отметку первого, связка честно становится active.
  select * into v_link from public.company_links where id = p_link for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  v_owner_a := v_me is not null and exists (
    select 1 from public.organization_members m
     where m.organization_id = v_link.company_a and m.user_id = v_me and m.is_active and m.is_owner);
  v_owner_b := v_me is not null and exists (
    select 1 from public.organization_members m
     where m.organization_id = v_link.company_b and m.user_id = v_me and m.is_active and m.is_owner);
  if not (v_owner_a or v_owner_b) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_link.status <> 'proposed' then
    raise exception 'link_closed' using errcode = 'P0001';
  end if;
  if p_accept is null then
    raise exception 'accept_required' using errcode = '22023';
  end if;

  if p_accept then
    -- Собственник обеих фирм подтверждает дважды: первой — ещё не
    -- подтверждённая своя сторона.
    if v_owner_a and v_link.a_confirmed_at is null then
      v_side := v_link.company_a;
      update public.company_links
         set a_confirmed_by = v_me, a_confirmed_at = now()
       where id = p_link;
    elsif v_owner_b and v_link.b_confirmed_at is null then
      v_side := v_link.company_b;
      update public.company_links
         set b_confirmed_by = v_me, b_confirmed_at = now()
       where id = p_link;
    else
      raise exception 'already_confirmed' using errcode = 'P0001';
    end if;

    update public.company_links
       set status = 'active'
     where id = p_link and a_confirmed_at is not null and b_confirmed_at is not null;

    insert into public.company_link_events (link_id, kind, actor_id, organization_id)
    values (p_link, 'confirmed', v_me, v_side);
  else
    v_side := case when v_owner_a then v_link.company_a else v_link.company_b end;
    update public.company_links
       set status = 'declined', closed_by = v_me, closed_at = now()
     where id = p_link;
    insert into public.company_link_events (link_id, kind, actor_id, organization_id)
    values (p_link, 'declined', v_me, v_side);
  end if;

  select status into v_status from public.company_links where id = p_link;
  return v_status;
end;
$$;
revoke all on function public.respond_company_link(uuid, boolean) from public, anon;
grant execute on function public.respond_company_link(uuid, boolean) to authenticated;

-- ═══ Разорвать (собственник любой стороны или платформа) ═════════════════════

create or replace function public.dissolve_company_link(p_link uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := public.verified_uid();
  v_link public.company_links%rowtype;
  v_owner_a boolean;
  v_owner_b boolean;
begin
  select * into v_link from public.company_links where id = p_link for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  v_owner_a := v_me is not null and exists (
    select 1 from public.organization_members m
     where m.organization_id = v_link.company_a and m.user_id = v_me and m.is_active and m.is_owner);
  v_owner_b := v_me is not null and exists (
    select 1 from public.organization_members m
     where m.organization_id = v_link.company_b and m.user_id = v_me and m.is_active and m.is_owner);
  if not (v_owner_a or v_owner_b or (v_me is not null and public.is_platform_admin())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_link.status not in ('proposed', 'active') then
    raise exception 'link_closed' using errcode = 'P0001';
  end if;

  update public.company_links
     set status = 'dissolved', closed_by = v_me, closed_at = now()
   where id = p_link;

  -- Собственник — от имени своей стороны; платформа — NULL.
  insert into public.company_link_events (link_id, kind, actor_id, organization_id)
  values (p_link, 'dissolved', v_me,
          case when v_owner_a then v_link.company_a
               when v_owner_b then v_link.company_b
          end);
end;
$$;
revoke all on function public.dissolve_company_link(uuid) from public, anon;
grant execute on function public.dissolve_company_link(uuid) to authenticated;

-- ═══ Связанные фирмы (для передач 237/238) ═══════════════════════════════════

-- Головные id фирм, связанных с фирмой p_company АКТИВНОЙ связкой. p_company —
-- головная или её локация. Отдаёт только члену этой фирмы (любой её
-- организации) и платформе; без сессии (сервисная роль) — пусто.
create or replace function public.linked_company_ids(p_company uuid)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  with head as (
    select coalesce(o.parent_id, o.id) as id
      from public.organizations o
     where o.id = p_company
  )
  select case when l.company_a = h.id then l.company_b else l.company_a end
    from head h
    join public.company_links l
      on l.status = 'active' and h.id in (l.company_a, l.company_b)
   where public.is_platform_admin()
      or exists (
        select 1
          from public.organization_members m
          join public.organizations o on o.id = m.organization_id
         where m.user_id = public.verified_uid()
           and m.is_active
           and (o.id = h.id or o.parent_id = h.id)
      );
$$;
revoke all on function public.linked_company_ids(uuid) from public, anon;
grant execute on function public.linked_company_ids(uuid) to authenticated;

commit;
