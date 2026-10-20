-- 274. Чат фирмы: жалоба на сообщение, личное «скрыть человека», удаление платформой.
--
-- Спек: docs/superpowers/specs/2026-10-20-chat-report-mute-design.md § 4.
--
-- Зачем. App Review 1.2 (пользовательский контент): в приложении с перепиской
-- нужны жалоба на сообщение, способ не видеть автора и реакция оператора на
-- жалобу. До 274 в чате 202 этого не было — только удаление автором или админом
-- фирмы в окне 3 часов.
--
-- Решения и почему.
--  * Обе таблицы — на ГОЛОВНОЙ организации компании, как всё в чате 202
--    (`chat_require_head_org`, страж смены organization_id 194).
--  * Жалоба (`company_chat_reports`) — append-only: это свидетельство для
--    разбора. Снимок автора, имени и текста (до 4000 знаков) берётся в момент
--    жалобы — сообщение потом может быть исправлено или удалено. Страж
--    `chat_reports_guard` повторяет исключения журнала 202
--    (`chat_events_append_only`): каскады внешних ключей (глубина триггеров > 1),
--    обнуление автора и снимка при стирании по ст. 17 (метка `kepwise.chat_erase`),
--    уборка старше 24 месяцев (метка `kepwise.chat_events_purge`). Менять можно
--    только `hidden` (пожаловавшийся «показать снова») и `handled_*` (платформа,
--    служебным ключом после requirePlatform). Клиенту выдано право update лишь на
--    колонку `hidden`; вставка — только своей жалобы и только «не разобранной».
--  * Повтор жалобы — та же строка (`unique (message_id, reporter_id)`). Через
--    PostgREST `upsert` невозможен: с правами по колонкам клиенту доступен
--    update только `hidden`, а upsert пишет все переданные колонки. Действие
--    делает `insert`, а при `23505` — `update({ hidden: true })` своей строки.
--  * Автор удалил свой аккаунт сам (author_id = null без стирания по ст. 17) —
--    жалоба ведёт себя как при стёртом авторе: снимок уходит при «разобрано»,
--    выдержки в «скрытых мной» нет. Это ожидаемо: человека больше нет.
--  * Платформа читает и пишет жалобы только служебным ключом. Ветки
--    «администратор платформы» в политике чтения нет: под обычной сессией он
--    не видит чужих жалоб (кто, комментарий, имя автора) без сеанса поддержки.
--  * Читать свои жалобы и «скрытые мной» — только пока человек участник
--    компании: уволенный с живым токеном не видит имён и выдержек.
--  * `npm run qa:grants` права по колонкам не видит (читает role_table_grants):
--    единственная проверка `grant select/insert/update (…)` — запрос ПОСЛЕ ниже
--    с `has_column_privilege`, его обязательно выполнить в облаке.
--  * Мьют (`company_chat_mutes`) — настройка, не история: удаление строки
--    допустимо. `muted_user_id` без внешнего ключа (бывший участник — не ошибка),
--    `muted_name` — снимок имени при мьюте.
--  * Непрочитанное (`chat_unread_counts_for`, тело с 262; обёртки не трогаем)
--    не считает сообщения скрытых авторов и сообщения, скрытые своей жалобой —
--    иначе красная точка горит на том, чего человек не видит.
--  * Удаление платформой (`chat_platform_delete_message`) — по id жалобы, только
--    служебным ключом, без окна 3 часа намеренно: оператор реагирует на жалобу
--    тогда, когда её разбирает. Надгробие `delete_kind = 'platform'`, событие
--    `delete_platform` в журнал 202 без исполнителя (платформа не участник фирмы).
--  * Стирание по ст. 17 (`chat_erase_user`) в жалобах на его сообщения обнуляет
--    автора и имя всегда, а снимок текста — только в РАЗОБРАННЫХ жалобах. Иначе
--    админ фирмы стиранием (нарушителя или себя) уничтожал бы улику до того, как
--    платформа её увидела (находка безопасности 20.10). Неразобранная жалоба
--    теряет снимок при разборе: `chat_report_set_handled` обнуляет его, если
--    автор к тому времени стёрт. В жалобах, которые подал стираемый, — пустое
--    `reporter_name`; `reporter_id` остаётся (аккаунт жив, по нему работает
--    скрытие у него самого).
--  * «Разобрано» платформа ставит и снимает только функцией
--    `chat_report_set_handled` (служебный ключ), не прямым update.
--  * Клиенту `select` — по колонкам, без `author_id` и `handled_by`:
--    пожаловавшемуся не нужен ни id автора, ни кто из платформы разбирал.
--    Платформа читает служебным ключом. Значит, `select *` под сессией —
--    отказ: действия перечисляют колонки явно.
--  * `body_snapshot` клиенту не выдан вовсе (находка 20.10): неразобранная
--    жалоба хранит снимок и после стирания автора по ст. 17, и пожаловавшийся
--    читал бы текст стёртого человека. Список «скрытых мной» отдаёт
--    `chat_my_hidden_reports`: первая строка снимка до 80 знаков, а у стёртого
--    автора — ни выдержки, ни имени.
--  * Уборка жалоб старше 24 месяцев (`chat_purge_reports`) — тот же срок, что у
--    журнала действий 202.
--
-- Проверка ДО (SQL Editor):
--   select to_regclass('public.company_chat_reports') is null as not_yet_applied,           -- true
--          exists (select 1 from pg_constraint where conname = 'company_chat_messages_delete_kind_check') as kind_check,   -- true
--          exists (select 1 from pg_constraint where conname = 'company_chat_message_events_action_check') as action_check; -- true
--
-- Проверка ПОСЛЕ:
--   select
--    (select count(*) from information_schema.tables where table_schema = 'public'
--      and table_name in ('company_chat_reports', 'company_chat_mutes')) as tables,                     -- 2
--    (select count(*) from pg_trigger where tgname = 'company_chat_reports_guard') as reports_guard,    -- 1
--    has_table_privilege('authenticated', 'public.company_chat_reports', 'delete') as auth_rep_delete,  -- false
--    has_column_privilege('authenticated', 'public.company_chat_reports', 'hidden', 'update') as auth_hidden, -- true
--    has_column_privilege('authenticated', 'public.company_chat_reports', 'handled_at', 'update') as auth_handled, -- false
--    has_column_privilege('authenticated', 'public.company_chat_reports', 'body_snapshot', 'insert') as auth_snap_ins, -- false
--    has_column_privilege('authenticated', 'public.company_chat_reports', 'author_id', 'select') as auth_author_sel,  -- false
--    has_column_privilege('authenticated', 'public.company_chat_reports', 'body_snapshot', 'select') as auth_snap_sel, -- false
--    has_function_privilege('authenticated', 'public.chat_my_hidden_reports(uuid)', 'execute') as auth_my_hidden,     -- true
--    has_function_privilege('authenticated', 'public.chat_report_set_handled(uuid,uuid,boolean)', 'execute') as auth_handled_fn, -- false
--    has_function_privilege('service_role', 'public.chat_report_set_handled(uuid,uuid,boolean)', 'execute') as svc_handled_fn,    -- true
--    (select count(*) from pg_trigger where tgname = 'company_chat_reports_fill_snapshot') as fill_trigger, -- 1
--    has_table_privilege('authenticated', 'public.company_chat_mutes', 'delete') as auth_mute_delete,  -- true
--    has_function_privilege('authenticated', 'public.chat_platform_delete_message(uuid)', 'execute') as auth_platform_del, -- false
--    has_function_privilege('service_role', 'public.chat_platform_delete_message(uuid)', 'execute') as svc_platform_del,   -- true
--    has_function_privilege('authenticated', 'public.chat_purge_reports(timestamptz)', 'execute') as auth_purge,           -- false
--    has_function_privilege('authenticated', 'public.chat_erase_user(uuid,uuid)', 'execute') as auth_erase,                -- true
--    pg_get_constraintdef((select oid from pg_constraint where conname = 'company_chat_messages_delete_kind_check'))
--      like '%platform%' as kind_platform,                                                               -- true
--    pg_get_constraintdef((select oid from pg_constraint where conname = 'company_chat_message_events_action_check'))
--      like '%delete_platform%' as action_platform,                                                      -- true
--    (select count(*) from pg_policies where schemaname = 'public'
--      and tablename in ('company_chat_reports', 'company_chat_mutes')) as policies;                      -- 6
--
-- Модуль доступа: нет — чат для всех участников (как 202).

begin;
set local lock_timeout = '5s';

-- ── 1. Жалобы ───────────────────────────────────────────────────────────────

create table public.company_chat_reports (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- null — сообщение удалено сроком хранения; жалоба остаётся до своих 24 месяцев.
  message_id uuid,
  reporter_id uuid references auth.users (id) on delete set null,
  reporter_name text not null,
  -- Снимок на момент жалобы, без внешнего ключа: автор мог уйти из фирмы.
  author_id uuid,
  author_name text,
  reason text not null check (reason in ('abuse', 'threat', 'spam', 'personal_data', 'other')),
  comment text check (comment is null or char_length(comment) <= 1000),
  body_snapshot text check (body_snapshot is null or char_length(body_snapshot) <= 4000),
  attachment_count smallint not null default 0 check (attachment_count between 0 and 5),
  hidden boolean not null default true,
  handled_at timestamptz,
  handled_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (message_id, reporter_id),
  constraint company_chat_reports_message_fk foreign key (message_id, organization_id)
    references public.company_chat_messages (id, organization_id) on delete set null (message_id)
);
comment on table public.company_chat_reports is
  'Жалобы на сообщения чата (274). organization_id — головная. Append-only: меняются только hidden и handled_*.';

create index company_chat_reports_org_idx
  on public.company_chat_reports (organization_id, created_at desc);
create index company_chat_reports_hidden_idx
  on public.company_chat_reports (reporter_id, organization_id) where hidden;
create index company_chat_reports_created_idx
  on public.company_chat_reports (created_at desc);
-- Каскады внешних ключей (удаление аккаунта) — по индексу, как actor_id в 202.
create index company_chat_reports_reporter_idx
  on public.company_chat_reports (reporter_id);
create index company_chat_reports_handled_by_idx
  on public.company_chat_reports (handled_by) where handled_by is not null;

-- Жалоба — только дописывается. Исключения (те же, что у журнала 202):
--  (а) hidden / handled_at / handled_by — остальное как было;
--  (б) каскад внешних ключей (глубина триггеров > 1): message_id, reporter_id,
--      handled_by → null при удалении сообщения или аккаунта; удаление строки
--      при удалении организации;
--  (в) стирание по ст. 17 (метка `kepwise.chat_erase`): author_id, author_name,
--      body_snapshot → null, reporter_name → '' — и больше ничего;
--  (г) уборка старше 24 месяцев (метка `kepwise.chat_events_purge`).
create or replace function public.chat_reports_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if pg_trigger_depth() > 1 or current_setting('kepwise.chat_events_purge', true) = 'on' then
      return old;
    end if;
    raise exception 'chat_report_immutable' using errcode = '42501';
  end if;
  if new.id = old.id and new.organization_id = old.organization_id
     and new.reason = old.reason
     and new.comment is not distinct from old.comment
     and new.attachment_count = old.attachment_count and new.created_at = old.created_at then
    -- (а) только hidden и handled_*.
    if new.message_id is not distinct from old.message_id
       and new.reporter_id is not distinct from old.reporter_id
       and new.reporter_name = old.reporter_name
       and new.author_id is not distinct from old.author_id
       and new.author_name is not distinct from old.author_name
       and new.body_snapshot is not distinct from old.body_snapshot then
      return new;
    end if;
    -- (б) каскад: message_id / reporter_id / handled_by только обнуляются.
    if pg_trigger_depth() > 1
       and (new.message_id is not distinct from old.message_id or new.message_id is null)
       and (new.reporter_id is not distinct from old.reporter_id or new.reporter_id is null)
       and (new.handled_by is not distinct from old.handled_by or new.handled_by is null)
       and new.handled_at is not distinct from old.handled_at
       and new.hidden = old.hidden
       and new.reporter_name = old.reporter_name
       and new.author_id is not distinct from old.author_id
       and new.author_name is not distinct from old.author_name
       and new.body_snapshot is not distinct from old.body_snapshot then
      return new;
    end if;
    -- (в) стирание по ст. 17: автор, имя и снимок обнуляются, имя
    -- пожаловавшегося — пустая строка; остальное как было.
    if current_setting('kepwise.chat_erase', true) = 'on'
       and new.message_id is not distinct from old.message_id
       and new.reporter_id is not distinct from old.reporter_id
       and new.handled_by is not distinct from old.handled_by
       and new.handled_at is not distinct from old.handled_at
       and new.hidden = old.hidden
       and (new.author_id is not distinct from old.author_id or new.author_id is null)
       and (new.author_name is not distinct from old.author_name or new.author_name is null)
       and (new.body_snapshot is not distinct from old.body_snapshot or new.body_snapshot is null)
       and (new.reporter_name = old.reporter_name or new.reporter_name = '') then
      return new;
    end if;
  end if;
  raise exception 'chat_report_immutable' using errcode = '42501';
end;
$$;
revoke all on function public.chat_reports_guard() from public, anon, authenticated;
create trigger company_chat_reports_guard
before update or delete on public.company_chat_reports
for each row execute function public.chat_reports_guard();

create trigger company_chat_reports_head_org
before insert or update of organization_id on public.company_chat_reports
for each row execute function public.chat_require_head_org();
create trigger zzz_org_change_guard before update on public.company_chat_reports
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

-- Снимок — из базы, а не от клиента: с токеном сессии можно вставить строку
-- в PostgREST напрямую и подделать «улику» (автора, текст), по которой
-- оператор удалит сообщение. Клиентские значения снимка, имён и служебных
-- полей игнорируются; сообщение — живое, этой компании, не своё.
-- Сначала участие в компании (кроме служебного ключа): иначе отказ «не найдено»
-- раньше политики выдавал бы, есть ли сообщение с таким id у чужой фирмы.
create or replace function public.chat_reports_fill_snapshot()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and not exists (select 1 from public.chat_company_ids() c where c = new.organization_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if new.message_id is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  select m.author_id, nullif(left(coalesce(m.body, ''), 4000), ''), m.attachment_count
    into new.author_id, new.body_snapshot, new.attachment_count
    from public.company_chat_messages m
   where m.id = new.message_id and m.organization_id = new.organization_id and m.deleted_at is null;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  -- На своё сообщение не жалуются; служебный ключ (сид, инструменты платформы)
  -- проверку участия и этого правила обходит, поиск сообщения и снимок — нет.
  if coalesce(auth.role(), '') <> 'service_role' and new.author_id is not distinct from new.reporter_id then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- Имена — из того же источника, что подписи ленты (chat_author_names, 202).
  new.author_name := case when new.author_id is null then null
                          else coalesce((select p.full_name from public.profiles p where p.id = new.author_id), '') end;
  new.reporter_name := coalesce((select p.full_name from public.profiles p where p.id = new.reporter_id), '');
  new.hidden := true;
  new.handled_at := null;
  new.handled_by := null;
  new.created_at := now();
  return new;
end;
$$;
revoke all on function public.chat_reports_fill_snapshot() from public, anon, authenticated;
create trigger company_chat_reports_fill_snapshot
before insert on public.company_chat_reports
for each row execute function public.chat_reports_fill_snapshot();

alter table public.company_chat_reports enable row level security;
revoke all on public.company_chat_reports from anon, authenticated;
grant select (id, organization_id, message_id, reporter_id, reason, comment,
               attachment_count, author_name, hidden, handled_at, created_at)
  on public.company_chat_reports to authenticated;
grant update (hidden) on public.company_chat_reports to authenticated;
-- Вставка — только этих пяти колонок: снимок клиент не может даже назвать.
grant insert (organization_id, message_id, reporter_id, reason, comment) on public.company_chat_reports to authenticated;

-- Читает свои жалобы пожаловавшийся, пока участник компании. Платформа — только
-- служебным ключом (см. шапку).
create policy "chat reporters read own reports" on public.company_chat_reports
  for select to authenticated
  using (reporter_id = (select public.verified_uid()) and organization_id in (select public.chat_company_ids()));

-- Пишет только свою жалобу в своей компании и только не разобранной.
create policy "chat participants file own reports" on public.company_chat_reports
  for insert to authenticated
  with check (
    reporter_id = (select public.verified_uid())
    and organization_id in (select public.chat_company_ids())
    and handled_at is null and handled_by is null
  );

-- «Показать снова» / повторная жалоба: только своя строка; страж пропускает hidden.
create policy "chat reporters toggle own reports" on public.company_chat_reports
  for update to authenticated
  using (reporter_id = (select public.verified_uid()) and organization_id in (select public.chat_company_ids()))
  with check (reporter_id = (select public.verified_uid()) and organization_id in (select public.chat_company_ids()));
-- delete-политики нет намеренно: append-only.

-- ── 2. Личный мьют ──────────────────────────────────────────────────────────

create table public.company_chat_mutes (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  muted_user_id uuid not null,
  muted_name text not null check (char_length(muted_name) <= 200),
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id, muted_user_id),
  check (user_id <> muted_user_id)
);
comment on table public.company_chat_mutes is
  'Личное «скрыть человека» в чате (274). organization_id — головная. Настройка, не история.';

create index company_chat_mutes_user_idx
  on public.company_chat_mutes (user_id, organization_id);

create trigger company_chat_mutes_head_org
before insert or update of organization_id on public.company_chat_mutes
for each row execute function public.chat_require_head_org();
create trigger zzz_org_change_guard before update on public.company_chat_mutes
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

alter table public.company_chat_mutes enable row level security;
revoke all on public.company_chat_mutes from anon, authenticated;
grant select, insert, delete on public.company_chat_mutes to authenticated;

create policy "chat own mutes read" on public.company_chat_mutes
  for select to authenticated
  using (user_id = (select public.verified_uid()) and organization_id in (select public.chat_company_ids()));

create policy "chat own mutes insert" on public.company_chat_mutes
  for insert to authenticated
  with check (user_id = (select public.verified_uid()) and organization_id in (select public.chat_company_ids()));

create policy "chat own mutes delete" on public.company_chat_mutes
  for delete to authenticated
  using (user_id = (select public.verified_uid()) and organization_id in (select public.chat_company_ids()));

-- ── 3. Надгробие и событие платформы ────────────────────────────────────────

alter table public.company_chat_messages drop constraint company_chat_messages_delete_kind_check;
alter table public.company_chat_messages add constraint company_chat_messages_delete_kind_check
  check (delete_kind in ('author', 'admin', 'erasure', 'platform'));

alter table public.company_chat_message_events drop constraint company_chat_message_events_action_check;
alter table public.company_chat_message_events add constraint company_chat_message_events_action_check
  check (action in ('edit', 'delete_author', 'delete_admin', 'erasure', 'delete_platform'));

-- ── 4. Непрочитанное без скрытого ───────────────────────────────────────────

-- Тело 262 + два условия: автор не скрыт этим человеком в этой компании, и
-- сообщение не спрятано его жалобой. Обёртки (chat_unread_counts,
-- chat_unread_badge_for, chat_unread_badge) зовут эту функцию и не меняются.
create or replace function public.chat_unread_counts_for(p_user uuid)
returns table (company_id uuid, unread integer)
language sql stable security definer set search_path = public as $$
  with companies as (
    select coalesce(o.parent_id, o.id) as cid, min(m.created_at) as joined
      from public.organization_members m
      join public.organizations o on o.id = m.organization_id
     where m.user_id = p_user and m.is_active
     group by 1
  )
  select c.cid,
         (select count(*)::int from (
            select 1 from public.company_chat_messages msg
             where msg.organization_id = c.cid
               and msg.deleted_at is null
               and msg.author_id is distinct from p_user
               and (msg.created_at, msg.id) > (
                 coalesce(r.last_read_message_at, c.joined),
                 coalesce(r.last_read_message_id, '00000000-0000-0000-0000-000000000000'::uuid))
               and not exists (select 1 from public.company_chat_mutes mu
                                where mu.organization_id = c.cid and mu.user_id = p_user
                                  and mu.muted_user_id = msg.author_id)
               and not exists (select 1 from public.company_chat_reports rp
                                where rp.message_id = msg.id and rp.reporter_id = p_user and rp.hidden)
             limit 100) x)
    from companies c
    left join public.company_chat_reads r on r.organization_id = c.cid and r.user_id = p_user;
$$;
revoke all on function public.chat_unread_counts_for(uuid) from public, anon, authenticated;
grant execute on function public.chat_unread_counts_for(uuid) to service_role;

-- ── 5. Стирание по ст. 17 — и в жалобах ─────────────────────────────────────

-- Тело 202 + обнуление автора и снимка в жалобах на его сообщения (под той же
-- меткой транзакции, что и журнал действий).
create or replace function public.chat_erase_user(p_company uuid, p_user uuid)
returns text[]
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid := public.verified_uid();
  v_paths text[];
begin
  if not (coalesce(auth.role(), '') = 'service_role'
          or exists (select 1 from public.chat_admin_company_ids() c where c = p_company)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_company is null or p_user is null then
    raise exception 'chat_invalid';
  end if;
  -- Только компания (головная): id локации здесь — ошибка вызывающего, и
  -- «успешное» стирание по нему не нашло бы ни одного сообщения.
  if not exists (select 1 from public.organizations o where o.id = p_company and o.parent_id is null) then
    raise exception 'not_a_company';
  end if;

  select coalesce(array_agg(ca.storage_path), '{}') into v_paths
    from public.company_chat_attachments ca
    join public.company_chat_messages m on m.id = ca.message_id
   where m.organization_id = p_company and m.author_id = p_user;

  insert into public.company_chat_message_events (organization_id, message_id, actor_id, action)
  select m.organization_id, m.id, v_actor, 'erasure'
    from public.company_chat_messages m
   where m.organization_id = p_company and m.author_id = p_user and m.deleted_at is null;

  delete from public.company_chat_attachments ca
   using public.company_chat_messages m
   where ca.message_id = m.id and m.organization_id = p_company and m.author_id = p_user;

  -- Реакции: его собственные в этой компании и все на его сообщениях.
  delete from public.company_chat_reactions cr
   where cr.organization_id = p_company
     and (cr.user_id = p_user
          or cr.message_id in (select m.id from public.company_chat_messages m
                                where m.organization_id = p_company and m.author_id = p_user));

  update public.company_chat_messages
     set body = null, attachment_count = 0,
         deleted_at = coalesce(deleted_at, now()),
         deleted_by = case when deleted_at is null then v_actor else deleted_by end,
         delete_kind = 'erasure',
         author_id = null
   where organization_id = p_company and author_id = p_user;

  -- Кто удалял чужие сообщения (админом) — тоже его данные.
  update public.company_chat_messages set deleted_by = null
   where organization_id = p_company and deleted_by = p_user;

  -- Кем он был в журнале как исполнитель — тоже его данные (страж журнала
  -- пропускает только это обнуление и только по метке этой транзакции).
  -- Жалобы (274): на его сообщения — автор и имя всегда, снимок текста только
  -- в разобранных (неразобранная — улика до разбора платформой, её снимок
  -- снимет chat_report_set_handled); в поданных им — имя пожаловавшегося.
  perform set_config('kepwise.chat_erase', 'on', true);
  update public.company_chat_message_events set actor_id = null
   where organization_id = p_company and actor_id = p_user;
  update public.company_chat_reports
     set author_id = null, author_name = null,
         body_snapshot = case when handled_at is not null then null else body_snapshot end
   where organization_id = p_company and author_id = p_user;
  update public.company_chat_reports set reporter_name = ''
   where organization_id = p_company and reporter_id = p_user;
  perform set_config('kepwise.chat_erase', 'off', true);

  delete from public.company_chat_reads where organization_id = p_company and user_id = p_user;
  return v_paths;
end;
$$;
revoke all on function public.chat_erase_user(uuid, uuid) from public, anon;
grant execute on function public.chat_erase_user(uuid, uuid) to authenticated, service_role;

-- ── 6. Уборка жалоб (только service_role) ───────────────────────────────────

-- Жалобы старше 24 месяцев — как журнал действий 202 (`chat_purge_events`).
create or replace function public.chat_purge_reports(p_now timestamptz)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_n int;
begin
  perform set_config('kepwise.chat_events_purge', 'on', true);
  delete from public.company_chat_reports where created_at < p_now - interval '24 months';
  get diagnostics v_n = row_count;
  perform set_config('kepwise.chat_events_purge', 'off', true);
  return v_n;
end;
$$;
revoke all on function public.chat_purge_reports(timestamptz) from public, anon, authenticated;
grant execute on function public.chat_purge_reports(timestamptz) to service_role;

-- ── 7. «Скрытые мной» для пожаловавшегося ──────────────────────────────────

-- Свои жалобы со скрытием в этой компании (для «Показать снова»). Снимок
-- целиком клиенту не выдаётся: только первая строка до 80 знаков, и ничего,
-- если автор стёрт по ст. 17 (author_id = null).
create or replace function public.chat_my_hidden_reports(p_company uuid)
returns table (message_id uuid, author_name text, created_at timestamptz, excerpt text)
language sql stable security definer set search_path = public as $$
  select r.message_id,
         case when r.author_id is null then null else r.author_name end,
         r.created_at,
         case when r.author_id is null then null
              else left(split_part(coalesce(r.body_snapshot, ''), E'\n', 1), 80) end
    from public.company_chat_reports r
   where r.organization_id = p_company
     and p_company in (select public.chat_company_ids())
     and r.reporter_id = public.verified_uid()
     and r.hidden and r.message_id is not null
   order by r.created_at desc;
$$;
revoke all on function public.chat_my_hidden_reports(uuid) from public, anon;
grant execute on function public.chat_my_hidden_reports(uuid) to authenticated, service_role;

-- ── 8. «Разобрано» (только service_role) ────────────────────────────────────

-- Платформа ставит и снимает отметку только здесь (кабинет, служебный ключ
-- после requirePlatform). Автор к разбору уже стёрт по ст. 17 — снимок текста
-- уходит вместе с отметкой: улика больше не нужна, а хранить его основания нет.
-- Два update: страж пропускает «только handled_*» и «только стирание» по
-- отдельности, смешанную правку — нет.
create or replace function public.chat_report_set_handled(p_id uuid, p_admin uuid, p_handled boolean)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_author uuid;
begin
  select author_id into v_author from public.company_chat_reports where id = p_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if p_handled then
    update public.company_chat_reports set handled_at = now(), handled_by = p_admin where id = p_id;
    if v_author is null then
      perform set_config('kepwise.chat_erase', 'on', true);
      update public.company_chat_reports set body_snapshot = null where id = p_id;
      perform set_config('kepwise.chat_erase', 'off', true);
    end if;
  else
    update public.company_chat_reports set handled_at = null, handled_by = null where id = p_id;
  end if;
end;
$$;
revoke all on function public.chat_report_set_handled(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.chat_report_set_handled(uuid, uuid, boolean) to service_role;

-- ── 9. Удаление платформой (только service_role) ────────────────────────────

-- По id жалобы. Сообщение уже удалено (или снято сроком) — пустой ответ, без
-- ошибки: повторный клик в кабинете безвреден. Окна нет намеренно (см. шапку).
-- Возвращает пути файлов — их убирает из бакета действие (removeChatObjects).
create or replace function public.chat_platform_delete_message(p_report uuid)
returns text[]
language plpgsql security definer set search_path = public as $$
declare
  v_report public.company_chat_reports;
  v_row public.company_chat_messages;
  v_paths text[];
begin
  select * into v_report from public.company_chat_reports where id = p_report;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_report.message_id is null then
    return '{}'::text[];
  end if;
  select * into v_row from public.company_chat_messages
   where id = v_report.message_id and organization_id = v_report.organization_id
     for update;
  if not found or v_row.deleted_at is not null then
    return '{}'::text[];
  end if;

  select coalesce(array_agg(ca.storage_path), '{}') into v_paths
    from public.company_chat_attachments ca
   where ca.message_id = v_row.id;

  insert into public.company_chat_message_events (organization_id, message_id, actor_id, action)
  values (v_row.organization_id, v_row.id, null, 'delete_platform');

  delete from public.company_chat_attachments where message_id = v_row.id;
  delete from public.company_chat_reactions where message_id = v_row.id;
  update public.company_chat_messages
     set body = null, attachment_count = 0, deleted_at = now(), deleted_by = null,
         delete_kind = 'platform'
   where id = v_row.id;
  return v_paths;
end;
$$;
revoke all on function public.chat_platform_delete_message(uuid) from public, anon, authenticated;
grant execute on function public.chat_platform_delete_message(uuid) to service_role;

commit;
