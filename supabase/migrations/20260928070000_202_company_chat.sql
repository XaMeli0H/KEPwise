-- 202. Чат фирмы (этап 1 из двух): сообщения, вложения, журнал действий (без текста),
-- «прочитано», бакет `chat`, приватный канал Realtime.
--
-- Спек: docs/superpowers/specs/2026-09-28-company-chat-design.md (+ ответы
-- владельца 28.09 в конце спека — они главнее текста выше).
--
-- Зачем. Один чат на компанию: все локации вместе, все люди с действующим
-- аккаунтом. Новое приходит живьём, красная точка на синей кнопке. Push на
-- телефон — этап 2 (миграция B, `push_subscriptions`), здесь его нет.
--
-- Решения и почему.
--  * `organization_id` = ГОЛОВНАЯ организация компании (триггер проверяет
--    `parent_id is null`): чат — свойство компании, а не локации. Локация автора
--    хранится отдельно (`posted_from_org_id`) — только для подписи «Иван · Nord».
--  * Участник — только по ПРЯМОМУ членству (`chat_company_ids()`), не
--    `member_org_ids()`: та отдаёт платформе все организации. Хост KEPwise
--    (решение владельца 28.09 вместо Р9) читает и пишет только с АКТИВНОЙ
--    сессией поддержки (`chat_support_company_ids()`), не будучи участником.
--    `verified_uid()` держит 2FA и здесь: без кода — ноль строк и в ленте, и в канале.
--  * Запись — ТОЛЬКО функциями (как членство в 127): у `authenticated` на
--    таблицы есть лишь `select`. Функции проверяют участие, пустоту, длину,
--    лимит частоты (база, а не память функции Vercel — между инстансами она не
--    общая), идемпотентность по `client_id` (повтор на плохой сети не дублирует).
--  * Окна по решению владельца 28.09: правка своего — 1 час, удаление — 3 часа,
--    и админ удаляет чужое тоже только 3 часа. Старое убирает только стирание
--    по ст. 17 (`chat_erase_user`) — оно работает всегда.
--  * Удаление = надгробие: строка остаётся (порядок ленты и счёт прочтений не
--    прыгают), текст и вложения уходят; файлы из бакета убирает действие сразу.
--  * Журнал действий append-only (кто и когда изменил или удалил), читают
--    только админы. Переживает удаление сообщения (message_id → null, а не
--    каскад); страж запрещает правку и удаление строк, кроме: обнуления автора
--    при стирании по ст. 17, обнуления message_id каскадом и ночной уборки.
--    Срок журнала — 24 месяца (`chat_purge_events`, ночной крон): вдвое дольше
--    срока сообщений, чтобы спор «кто удалил» разбирался и после их удаления. Решение владельца 28.09: прежних версий НЕ храним вовсе —
--    удалил, значит текст и файлы пропали у всех сразу (остаётся пометка
--    «сообщение удалено»), исправил — существует только новый текст (пометка
--    «изменено»). Журнал хранит лишь кто, когда и что сделал — без содержимого.
--  * «Прочитано» как в Телеграме (В4): ✓ — отправлено, ✓✓ — прочитал хотя бы
--    кто-то. Автор видит только «кто-то прочитал» (`chat_read_horizon`), списка
--    имён нет нигде (BetrVG § 87 Abs. 1 Nr. 6).
--  * Файлы — любые до 15 МБ (В3). Фото телефон сжимает в JPEG; всё прочее
--    браузер кладёт как `application/octet-stream`, а выдаём только загрузкой
--    (`Content-Disposition: attachment`) — ни один файл не открывается в браузере.
--  * Срок хранения — 12 месяцев (В2), колонка у компании; уборка — ночным
--    кроном (функции только для service_role). Новый человек видит всю
--    историю в пределах срока (В7).
--  * Живые сообщения — Broadcast из базы в приватный канал `chat:<company>`.
--    В событии только id: текст клиент дочитывает запросом под RLS, канал ничего
--    не раскрывает. Подписаться на чужой канал нельзя (политика realtime.messages).
--    Сбой отправки в канал не мешает записи сообщения (raise warning в логе).
--  * «Прочитано» не рассылается каждому на каждое чтение: событие `read` уходит,
--    только когда сдвигается общий «горизонт» компании (не чаще раза на сообщение).
--  * «В сети» (Presence): ключ присутствия Supabase не виден политике
--    realtime.messages, поэтому база держит только «отметиться может лишь
--    участник компании». Клиент показывает в «В сети» только участников из
--    `chat_directory`; подменить ключ может лишь участник той же компании
--    (показать коллегу «в сети») — риск принят и записан здесь.
--
-- Проверка ДО (SQL Editor):
--   select to_regclass('public.company_chat_messages') is null as not_yet_applied,  -- true
--          exists(select 1 from pg_proc where proname='guard_org_change') as has_194, -- true
--          exists(select 1 from pg_proc where proname='verified_uid') as has_197,     -- true
--          to_regclass('realtime.messages') is not null as realtime_ready,           -- true
--          (select relrowsecurity from pg_class where oid = 'realtime.messages'::regclass) as realtime_rls; -- true
--
-- Проверка ПОСЛЕ:
--   select
--    (select count(*) from information_schema.tables where table_schema='public' and table_name in
--      ('company_chat_messages','company_chat_attachments','company_chat_message_events',
--       'company_chat_reads','company_chat_reactions')) as tables,                              -- 5
--    (select count(*) from pg_proc where pronamespace='public'::regnamespace and proname like 'chat\_%') as chat_fns, -- 22 (24 после 203)
--    (select count(*) from information_schema.role_table_grants where table_name like 'company_chat_%'
--      and grantee in ('anon','authenticated') and privilege_type <> 'SELECT') as write_grants,  -- 0
--    (select count(*) from information_schema.routine_privileges where routine_name like 'chat\_%'
--      and grantee in ('anon','PUBLIC')) as anon_fn_grants,                                     -- 0
--    (select public from storage.buckets where id='chat') as bucket_public,                      -- false
--    (select file_size_limit from storage.buckets where id='chat') as bucket_limit,              -- 15728640
--    (select allowed_mime_types from storage.buckets where id='chat') as bucket_types,           -- {image/jpeg,application/octet-stream}
--    (select count(*) from pg_policies where schemaname='storage' and policyname like 'chat participants%') as storage_pol, -- 2
--    (select count(*) from pg_policies where schemaname='realtime' and tablename='messages'
--      and policyname like 'chat participants%') as realtime_pol,                                -- 2
--    (select relrowsecurity from pg_class where oid='realtime.messages'::regclass) as realtime_rls, -- true
--    (select count(*) from pg_publication_tables where pubname='supabase_realtime'
--      and tablename like 'company_chat_%') as chat_in_publication,                              -- 0 (только Broadcast)
--    (select confdeltype from pg_constraint where conname='company_chat_message_events_message_fk') as events_fk, -- n
--    (select count(*) from pg_trigger where tgname='company_chat_message_events_append_only') as events_guard, -- 1
--    (select count(*) from information_schema.columns where table_name='organizations'
--      and column_name='chat_retention_months') as retention_col;                                -- 1
-- После — в Dashboard выключить публичный доступ Realtime (Settings → Realtime).
--
-- Модуль доступа: нет — чат для всех участников (решение 2).

begin;
set local lock_timeout = '5s';

-- ── 1. Кто участник ─────────────────────────────────────────────────────────

create or replace function public.chat_company_ids()
returns setof uuid language sql stable security definer set search_path = public as $$
  select distinct coalesce(o.parent_id, o.id)
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
   where m.user_id = public.verified_uid() and m.is_active;
$$;
revoke all on function public.chat_company_ids() from public, anon;
grant execute on function public.chat_company_ids() to authenticated, service_role;

-- Админ компании: владелец или admin=edit в любой строке членства компании
-- (права одинаковы во всех строках компании, 127).
create or replace function public.chat_admin_company_ids()
returns setof uuid language sql stable security definer set search_path = public as $$
  select distinct coalesce(o.parent_id, o.id)
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
   where m.user_id = public.verified_uid() and m.is_active
     and (m.is_owner or (m.module_access ->> 'admin') = 'edit');
$$;
revoke all on function public.chat_admin_company_ids() from public, anon;
grant execute on function public.chat_admin_company_ids() to authenticated, service_role;

-- Поддержка KEPwise (решение владельца 28.09, поверх спека «провайдер не
-- читает»): хост читает и пишет в чат фирмы ТОЛЬКО с активной сессией
-- поддержки в этой компании — тот же путь, что `current_user_has_module` после
-- 197. Не членство: в «участниках» и «в сети» его нет, его «прочитано» не
-- ставит ✓✓, значка «Владелец/Админ» у него нет (кроме своей фирмы, где он член).
-- Каждый заход в чат пишется в platform_access_log (`chat_read`, действие приложения).
create or replace function public.chat_support_company_ids()
returns setof uuid language sql stable security definer set search_path = public as $$
  select distinct coalesce(o.parent_id, o.id)
    from public.platform_support_sessions s
    join public.organizations o on o.id = s.organization_id
   where public.is_platform_admin()
     and s.admin_user_id = public.verified_uid()
     and s.ended_at is null and s.expires_at > now();
$$;
revoke all on function public.chat_support_company_ids() from public, anon;
grant execute on function public.chat_support_company_ids() to authenticated, service_role;

-- Кто читает чат компании: участники и поддержка в активной сессии.
create or replace function public.chat_reader_company_ids()
returns setof uuid language sql stable security definer set search_path = public as $$
  select public.chat_company_ids()
  union
  select public.chat_support_company_ids();
$$;
revoke all on function public.chat_reader_company_ids() from public, anon;
grant execute on function public.chat_reader_company_ids() to authenticated, service_role;

-- ── 2. Таблицы ──────────────────────────────────────────────────────────────

alter table public.organizations
  add column if not exists chat_retention_months smallint not null default 12
    check (chat_retention_months between 1 and 120);
comment on column public.organizations.chat_retention_months is
  'Срок хранения чата компании в месяцах (202, решение владельца 28.09: 12). Читается только у головной.';

create table public.company_chat_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  posted_from_org_id uuid references public.organizations (id) on delete set null,
  author_id uuid references auth.users (id) on delete set null,
  client_id uuid not null,
  -- Потолок в кодовых точках вдвое выше видимого: эмодзи с клавиатуры (семья,
  -- флаг, тон кожи) — несколько кодовых точек на один знак. Видимые 4000 знаков
  -- (графемы) считает действие (`graphemeCount`).
  body text check (body is null or char_length(body) between 1 and 8000),
  attachment_count smallint not null default 0 check (attachment_count between 0 and 5),
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz,
  deleted_by uuid references auth.users (id) on delete set null,
  delete_kind text check (delete_kind in ('author', 'admin', 'erasure')),
  updated_at timestamptz not null default now(),
  unique (author_id, client_id),
  -- Для составных ключей детей: строка вложения/реакции/журнала не может
  -- сослаться на сообщение другой компании.
  unique (id, organization_id)
);
comment on table public.company_chat_messages is
  'Чат компании (202). organization_id — головная. Удаление — надгробие (deleted_at). Запись только функциями chat_*.';

create index company_chat_messages_feed_idx
  on public.company_chat_messages (organization_id, created_at desc, id desc);
create index company_chat_messages_author_idx
  on public.company_chat_messages (author_id, created_at desc);
-- «Бывшие участники» в chat_directory у админа: distinct автор по компании без
-- прохода по всей ленте.
create index company_chat_messages_org_author_live_idx
  on public.company_chat_messages (organization_id, author_id)
  where deleted_at is null and author_id is not null;

create table public.company_chat_attachments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  message_id uuid not null,
  kind text not null check (kind in ('image', 'file')),
  storage_path text not null unique,
  file_name text not null default '' check (char_length(file_name) <= 200),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 15728640),
  width integer,
  height integer,
  created_at timestamptz not null default now(),
  constraint company_chat_attachments_message_fk foreign key (message_id, organization_id)
    references public.company_chat_messages (id, organization_id) on delete cascade
);
create index company_chat_attachments_org_idx
  on public.company_chat_attachments (organization_id, message_id);
create index company_chat_attachments_message_idx
  on public.company_chat_attachments (message_id);

-- Реакции (просьба владельца 28.09): одна эмодзи от человека — одна строка;
-- повторное нажатие снимает. Эмодзи храним как есть (без нормализации).
create table public.company_chat_reactions (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  message_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  emoji text not null check (octet_length(emoji) between 1 and 64 and emoji !~ '[[:space:][:cntrl:]]'),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id, emoji),
  constraint company_chat_reactions_message_fk foreign key (message_id, organization_id)
    references public.company_chat_messages (id, organization_id) on delete cascade
);
create index company_chat_reactions_org_idx
  on public.company_chat_reactions (organization_id, message_id);
create index company_chat_reactions_user_idx
  on public.company_chat_reactions (user_id, created_at desc);

-- Журнал действий с сообщениями (append-only): кто, когда, что сделал. БЕЗ
-- содержимого — прежний текст и файлы не хранятся нигде (решение владельца 28.09).
create table public.company_chat_message_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- null — сообщение уже удалено сроком хранения; запись о действии остаётся.
  message_id uuid,
  actor_id uuid references auth.users (id) on delete set null,
  action text not null check (action in ('edit', 'delete_author', 'delete_admin', 'erasure')),
  created_at timestamptz not null default now(),
  constraint company_chat_message_events_message_fk foreign key (message_id, organization_id)
    references public.company_chat_messages (id, organization_id) on delete set null (message_id)
);
create index company_chat_message_events_actor_idx
  on public.company_chat_message_events (actor_id, created_at desc);

-- Журнал — только дописывается. Исключения: (а) каскад внешнего ключа
-- (message_id → null при удалении сообщения сроком хранения; удаление всей
-- организации), распознаётся глубиной триггеров > 1, как в 183/198; (б) обнуление
-- исполнителя при стирании по ст. 17 и уборка журнала старше 24 месяцев — только
-- из своих функций, по локальной метке транзакции; (в) каскад внешнего ключа
-- actor_id → auth.users при удалении аккаунта: только actor_id → null.
create or replace function public.chat_events_append_only()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if pg_trigger_depth() > 1 or current_setting('kepwise.chat_events_purge', true) = 'on' then
      return old;
    end if;
    raise exception 'chat_event_immutable' using errcode = '42501';
  end if;
  if new.id = old.id and new.organization_id = old.organization_id
     and new.action = old.action and new.created_at = old.created_at then
    -- (а) каскад: только message_id → null, остальное как было.
    if pg_trigger_depth() > 1 and old.message_id is not null and new.message_id is null
       and new.actor_id is not distinct from old.actor_id then
      return new;
    end if;
    -- (в) удаление аккаунта: внешний ключ actor_id → auth.users (on delete set
    -- null) обнуляет исполнителя каскадом — только actor_id, остальное как было.
    -- Без этого «Удалить аккаунт» в «Команде и правах» падал на полпути у любого,
    -- кто хоть раз правил или удалял сообщение (проверка стыков 28.09).
    if pg_trigger_depth() > 1 and old.actor_id is not null and new.actor_id is null
       and new.message_id is not distinct from old.message_id then
      return new;
    end if;
    -- (б) стирание: только actor_id → null.
    if current_setting('kepwise.chat_erase', true) = 'on'
       and old.actor_id is not null and new.actor_id is null
       and new.message_id is not distinct from old.message_id then
      return new;
    end if;
  end if;
  raise exception 'chat_event_immutable' using errcode = '42501';
end;
$$;
revoke all on function public.chat_events_append_only() from public, anon, authenticated;
create index company_chat_message_events_org_idx
  on public.company_chat_message_events (organization_id, message_id, created_at);
create trigger company_chat_message_events_append_only
before update or delete on public.company_chat_message_events
for each row execute function public.chat_events_append_only();

-- Прочитано (позиция последнего прочитанного сообщения) и настройки человека.
create table public.company_chat_reads (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  last_read_message_at timestamptz,
  last_read_message_id uuid,
  muted boolean not null default false,
  last_push_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);
create index company_chat_reads_org_idx
  on public.company_chat_reads (organization_id, last_read_message_at desc);

create trigger company_chat_messages_set_updated_at
before update on public.company_chat_messages
for each row execute function public.set_updated_at();

create trigger company_chat_reads_set_updated_at
before update on public.company_chat_reads
for each row execute function public.set_updated_at();

-- Организация строк чата — только головная (компания), а не локация.
create or replace function public.chat_require_head_org()
returns trigger language plpgsql set search_path = public as $$
begin
  if exists (select 1 from public.organizations o where o.id = new.organization_id and o.parent_id is not null) then
    raise exception 'chat_org_must_be_company' using errcode = '23514';
  end if;
  return new;
end;
$$;
-- Триггерная функция: вызывать её напрямую некому (проверка «anon_fn_grants = 0»).
revoke all on function public.chat_require_head_org() from public, anon, authenticated;

create trigger company_chat_messages_head_org
before insert or update of organization_id on public.company_chat_messages
for each row execute function public.chat_require_head_org();
create trigger company_chat_attachments_head_org
before insert or update of organization_id on public.company_chat_attachments
for each row execute function public.chat_require_head_org();
create trigger company_chat_reactions_head_org
before insert or update of organization_id on public.company_chat_reactions
for each row execute function public.chat_require_head_org();
create trigger company_chat_message_events_head_org
before insert or update of organization_id on public.company_chat_message_events
for each row execute function public.chat_require_head_org();
create trigger company_chat_reads_head_org
before insert or update of organization_id on public.company_chat_reads
for each row execute function public.chat_require_head_org();

-- Страж смены organization_id (194) — на каждой таблице с organization_id.
create trigger zzz_org_change_guard before update on public.company_chat_messages
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();
create trigger zzz_org_change_guard before update on public.company_chat_attachments
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();
create trigger zzz_org_change_guard before update on public.company_chat_message_events
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();
create trigger zzz_org_change_guard before update on public.company_chat_reads
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

create trigger zzz_org_change_guard before update on public.company_chat_reactions
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

-- Живые сообщения: событие в приватный канал компании. Только id и вид события —
-- текст клиент дочитывает под RLS. Сбой канала не мешает записи.
create or replace function public.chat_broadcast_message()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    perform realtime.send(
      jsonb_build_object('id', new.id, 'op', lower(tg_op)),
      'msg',
      'chat:' || new.organization_id::text,
      true
    );
  exception when others then
    raise warning 'chat broadcast failed: %', sqlerrm;
  end;
  return null;
end;
$$;
revoke all on function public.chat_broadcast_message() from public, anon, authenticated;

create trigger company_chat_messages_broadcast
after insert or update of body, edited_at, deleted_at, attachment_count on public.company_chat_messages
for each row execute function public.chat_broadcast_message();

-- Реакция поставлена или снята — то же событие `msg/update` по сообщению:
-- клиенты дочитывают сообщение вместе с реакциями под RLS.
create or replace function public.chat_broadcast_reaction()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r record := coalesce(new, old);
begin
  begin
    perform realtime.send(
      jsonb_build_object('id', r.message_id, 'op', 'update'),
      'msg',
      'chat:' || r.organization_id::text,
      true
    );
  exception when others then
    raise warning 'chat broadcast failed: %', sqlerrm;
  end;
  return null;
end;
$$;
revoke all on function public.chat_broadcast_reaction() from public, anon, authenticated;

create trigger company_chat_reactions_broadcast
after insert or delete on public.company_chat_reactions
for each row execute function public.chat_broadcast_reaction();

-- ── 3. RLS и права: только чтение, запись — функциями ──────────────────────

alter table public.company_chat_messages enable row level security;
alter table public.company_chat_attachments enable row level security;
alter table public.company_chat_message_events enable row level security;
alter table public.company_chat_reads enable row level security;
alter table public.company_chat_reactions enable row level security;

revoke all on public.company_chat_messages from anon, authenticated;
revoke all on public.company_chat_attachments from anon, authenticated;
revoke all on public.company_chat_message_events from anon, authenticated;
revoke all on public.company_chat_reads from anon, authenticated;
revoke all on public.company_chat_reactions from anon, authenticated;
grant select on public.company_chat_messages to authenticated;
grant select on public.company_chat_attachments to authenticated;
grant select on public.company_chat_message_events to authenticated;
grant select on public.company_chat_reads to authenticated;
grant select on public.company_chat_reactions to authenticated;

create policy "chat participants read messages" on public.company_chat_messages
  for select to authenticated
  using (organization_id in (select public.chat_reader_company_ids()));

create policy "chat participants read attachments" on public.company_chat_attachments
  for select to authenticated
  using (
    organization_id in (select public.chat_reader_company_ids())
    and exists (
      select 1 from public.company_chat_messages m
       where m.id = company_chat_attachments.message_id and m.deleted_at is null
    )
  );

create policy "chat readers read reactions" on public.company_chat_reactions
  for select to authenticated
  using (
    organization_id in (select public.chat_reader_company_ids())
    and exists (
      select 1 from public.company_chat_messages m
       where m.id = company_chat_reactions.message_id and m.deleted_at is null
    )
  );

create policy "chat admins read message events" on public.company_chat_message_events
  for select to authenticated
  using (organization_id in (select public.chat_admin_company_ids()));

create policy "chat own read marks" on public.company_chat_reads
  for select to authenticated
  using (user_id = (select public.verified_uid()) and organization_id in (select public.chat_reader_company_ids()));

-- ── 4. Функции записи и чтения ──────────────────────────────────────────────

-- Отправка. Коды отказа: forbidden, chat_invalid, chat_empty, chat_too_long,
-- chat_too_many_files, chat_rate_limited, chat_file_missing.
create or replace function public.chat_post_message(
  p_company uuid,
  p_client_id uuid,
  p_body text,
  p_attachments jsonb default '[]'::jsonb,
  p_from_org uuid default null
)
returns public.company_chat_messages
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public.verified_uid();
  v_body text := nullif(btrim(coalesce(p_body, '')), '');
  v_atts jsonb := coalesce(p_attachments, '[]'::jsonb);
  v_n int;
  v_row public.company_chat_messages;
  v_from uuid;
  v_prefix text;
  a jsonb;
  v_path text;
  v_kind text;
  v_size bigint;
begin
  if v_uid is null or p_company is null
     or not exists (select 1 from public.chat_reader_company_ids() c where c = p_company) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_client_id is null then
    raise exception 'chat_invalid';
  end if;

  -- Одна отправка человека в компании за раз: лимит частоты и повтор client_id
  -- считаются без гонки двух параллельных запросов (двойное нажатие на плохой сети).
  perform pg_advisory_xact_lock(hashtext('chat:' || p_company::text || ':' || v_uid::text));

  -- Повтор той же отправки (плохая сеть) — возвращаем уже записанное.
  select * into v_row from public.company_chat_messages
   where author_id = v_uid and client_id = p_client_id;
  if found then
    if v_row.organization_id <> p_company then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    return v_row;
  end if;

  if jsonb_typeof(v_atts) <> 'array' then
    raise exception 'chat_invalid';
  end if;
  v_n := jsonb_array_length(v_atts);
  if v_body is null and v_n = 0 then
    raise exception 'chat_empty';
  end if;
  if v_n > 5 then
    raise exception 'chat_too_many_files';
  end if;
  if v_body is not null and char_length(v_body) > 8000 then
    raise exception 'chat_too_long';
  end if;

  -- Лимиты частоты (§ 11): 20 в минуту, 300 в сутки, 30 вложений за 10 минут.
  if (select count(*) from public.company_chat_messages
       where author_id = v_uid and organization_id = p_company
         and created_at > now() - interval '1 minute') >= 20
     or (select count(*) from public.company_chat_messages
       where author_id = v_uid and organization_id = p_company
         and created_at > now() - interval '1 day') >= 300 then
    raise exception 'chat_rate_limited';
  end if;
  if v_n > 0 and (
       select count(*) from public.company_chat_attachments ca
         join public.company_chat_messages m on m.id = ca.message_id
        where m.author_id = v_uid and m.organization_id = p_company
          and ca.created_at > now() - interval '10 minutes'
     ) + v_n > 30 then
    raise exception 'chat_rate_limited';
  end if;

  -- Локация автора — только своя и только этой компании; иначе без подписи.
  select o.id into v_from
    from public.organizations o
   where o.id = p_from_org
     and coalesce(o.parent_id, o.id) = p_company
     and o.id in (select public.member_org_ids_direct());

  begin
    insert into public.company_chat_messages (organization_id, posted_from_org_id, author_id, client_id, body, attachment_count)
    values (p_company, v_from, v_uid, p_client_id, v_body, v_n)
    returning * into v_row;
  exception when unique_violation then
    -- Тот же client_id успела записать параллельная транзакция (другая компания
    -- под другим замком) — возвращаем записанное, а не 23505.
    select * into v_row from public.company_chat_messages where author_id = v_uid and client_id = p_client_id;
    if v_row.organization_id is distinct from p_company then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    return v_row;
  end;

  v_prefix := p_company::text || '/' || v_uid::text || '/';
  for a in select * from jsonb_array_elements(v_atts) loop
    v_path := a ->> 'path';
    v_kind := a ->> 'kind';
    if v_path is null or left(v_path, length(v_prefix)) <> v_prefix
       or position('/' in substr(v_path, length(v_prefix) + 1)) > 0
       or length(v_path) <= length(v_prefix)
       or v_kind is null or v_kind not in ('image', 'file')
       or coalesce(nullif(a ->> 'width', ''), '0') !~ '^[0-9]{1,5}$'
       or coalesce(nullif(a ->> 'height', ''), '0') !~ '^[0-9]{1,5}$' then
      raise exception 'chat_invalid';
    end if;
    -- Размер — из хранилища, а не со слов клиента.
    select coalesce((o.metadata ->> 'size')::bigint, 0) into v_size
      from storage.objects o
     where o.bucket_id = 'chat' and o.name = v_path;
    if not found then
      raise exception 'chat_file_missing';
    end if;
    if v_size <= 0 or v_size > 15728640 then
      raise exception 'chat_invalid';
    end if;
    insert into public.company_chat_attachments (organization_id, message_id, kind, storage_path, file_name, size_bytes, width, height)
    values (
      p_company, v_row.id, v_kind, v_path,
      left(regexp_replace(coalesce(a ->> 'name', ''), '[[:cntrl:]/\\]', '_', 'g'), 200),
      v_size,
      case when v_kind = 'image' then nullif(a ->> 'width', '')::int end,
      case when v_kind = 'image' then nullif(a ->> 'height', '')::int end
    );
  end loop;

  return v_row;
end;
$$;
revoke all on function public.chat_post_message(uuid, uuid, text, jsonb, uuid) from public, anon;
grant execute on function public.chat_post_message(uuid, uuid, text, jsonb, uuid) to authenticated;

-- Правка своего: только автор, не удалённое, в течение часа (решение 28.09).
create or replace function public.chat_edit_message(p_id uuid, p_body text)
returns public.company_chat_messages
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public.verified_uid();
  v_body text := nullif(btrim(coalesce(p_body, '')), '');
  v_row public.company_chat_messages;
begin
  select * into v_row from public.company_chat_messages where id = p_id for update;
  if not found or v_uid is null
     or not exists (select 1 from public.chat_reader_company_ids() c where c = v_row.organization_id) then
    raise exception 'not_found';
  end if;
  if v_row.author_id is distinct from v_uid then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_row.deleted_at is not null then
    raise exception 'chat_message_deleted';
  end if;
  if v_row.created_at < now() - interval '1 hour' then
    raise exception 'chat_edit_window_passed';
  end if;
  if v_body is null and v_row.attachment_count = 0 then
    raise exception 'chat_empty';
  end if;
  if v_body is not null and char_length(v_body) > 8000 then
    raise exception 'chat_too_long';
  end if;
  if v_body is not distinct from v_row.body then
    return v_row;
  end if;
  -- Не больше 30 правок за 10 минут (каждая — событие в канал для всех).
  if (select count(*) from public.company_chat_message_events
       where actor_id = v_uid and action = 'edit'
         and created_at > now() - interval '10 minutes') >= 30 then
    raise exception 'chat_rate_limited';
  end if;

  insert into public.company_chat_message_events (organization_id, message_id, actor_id, action)
  values (v_row.organization_id, v_row.id, v_uid, 'edit');

  update public.company_chat_messages
     set body = v_body, edited_at = now()
   where id = p_id
  returning * into v_row;
  return v_row;
end;
$$;
revoke all on function public.chat_edit_message(uuid, text) from public, anon;
grant execute on function public.chat_edit_message(uuid, text) to authenticated;

-- Удаление: автор или админ компании, в течение 3 часов (и админ тоже, 28.09).
-- Возвращает пути файлов — их убирает из бакета действие, сразу.
create or replace function public.chat_delete_message(p_id uuid)
returns text[]
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public.verified_uid();
  v_row public.company_chat_messages;
  v_is_author boolean;
  v_is_admin boolean;
  v_paths text[];
begin
  select * into v_row from public.company_chat_messages where id = p_id for update;
  if not found or v_uid is null
     or not exists (select 1 from public.chat_reader_company_ids() c where c = v_row.organization_id) then
    raise exception 'not_found';
  end if;
  v_is_author := v_row.author_id = v_uid;
  v_is_admin := exists (select 1 from public.chat_admin_company_ids() c where c = v_row.organization_id);
  if not v_is_author and not v_is_admin then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_row.deleted_at is not null then
    return '{}'::text[];
  end if;
  if v_row.created_at < now() - interval '3 hours' then
    raise exception 'chat_delete_window_passed';
  end if;

  select coalesce(array_agg(ca.storage_path), '{}') into v_paths
    from public.company_chat_attachments ca
   where ca.message_id = v_row.id;

  insert into public.company_chat_message_events (organization_id, message_id, actor_id, action)
  values (v_row.organization_id, v_row.id, v_uid,
          case when v_is_author then 'delete_author' else 'delete_admin' end);

  delete from public.company_chat_attachments where message_id = v_row.id;
  delete from public.company_chat_reactions where message_id = v_row.id;
  update public.company_chat_messages
     set body = null, attachment_count = 0, deleted_at = now(), deleted_by = v_uid,
         delete_kind = case when v_is_author then 'author' else 'admin' end
   where id = v_row.id;
  return v_paths;
end;
$$;
revoke all on function public.chat_delete_message(uuid) from public, anon;
grant execute on function public.chat_delete_message(uuid) to authenticated;

-- Отметка «прочитано» — только вперёд. Событие `read` в канал — только когда
-- сдвинулся общий «горизонт» участников (✓✓ у автора): иначе каждое чтение
-- каждого рассылалось бы всем — O(n²) событий на сообщение. Без имени и позиции.
create or replace function public.chat_mark_read(p_company uuid, p_message_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public.verified_uid();
  v_at timestamptz;
  v_id uuid;
  v_moved boolean := false;
  v_prev timestamptz;
  v_member boolean;
begin
  if v_uid is null or not exists (select 1 from public.chat_reader_company_ids() c where c = p_company) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select m.created_at, m.id into v_at, v_id
    from public.company_chat_messages m
   where m.id = p_message_id and m.organization_id = p_company;
  if not found then
    return;
  end if;
  -- «Горизонт» до отметки — по действующим участникам, как в chat_read_horizon.
  v_member := exists (select 1 from public.chat_company_ids() c where c = p_company);
  select max(r.last_read_message_at) into v_prev
    from public.company_chat_reads r
   where r.organization_id = p_company
     and exists (select 1 from public.organization_members mm
                   join public.organizations oo on oo.id = mm.organization_id
                  where mm.user_id = r.user_id and mm.is_active
                    and coalesce(oo.parent_id, oo.id) = p_company);

  insert into public.company_chat_reads as r (organization_id, user_id, last_read_message_at, last_read_message_id)
  values (p_company, v_uid, v_at, v_id)
  on conflict (organization_id, user_id) do update
     set last_read_message_at = excluded.last_read_message_at,
         last_read_message_id = excluded.last_read_message_id
   where r.last_read_message_at is null
      or (r.last_read_message_at, coalesce(r.last_read_message_id, '00000000-0000-0000-0000-000000000000'::uuid))
         < (excluded.last_read_message_at, excluded.last_read_message_id)
  returning true into v_moved;

  if coalesce(v_moved, false) and v_member and (v_prev is null or v_at > v_prev) then
    begin
      perform realtime.send(jsonb_build_object('op', 'read'), 'read', 'chat:' || p_company::text, true);
    exception when others then
      raise warning 'chat read broadcast failed: %', sqlerrm;
    end;
  end if;
end;
$$;
revoke all on function public.chat_mark_read(uuid, uuid) from public, anon;
grant execute on function public.chat_mark_read(uuid, uuid) to authenticated;

-- Реакция: поставить или снять (повторное нажатие). Читающий чат (участник или
-- поддержка в сессии), только на неудалённое сообщение, не чаще 60 в минуту.
-- Возвращает true — поставлена, false — снята. Коды: chat_invalid,
-- chat_message_deleted, chat_rate_limited, forbidden, not_found.
create or replace function public.chat_toggle_reaction(p_message_id uuid, p_emoji text)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public.verified_uid();
  v_row public.company_chat_messages;
  v_emoji text := btrim(coalesce(p_emoji, ''));
begin
  select * into v_row from public.company_chat_messages where id = p_message_id;
  if not found or v_uid is null
     or not exists (select 1 from public.chat_reader_company_ids() c where c = v_row.organization_id) then
    raise exception 'not_found';
  end if;
  if v_row.deleted_at is not null then
    raise exception 'chat_message_deleted';
  end if;
  if v_emoji = '' or octet_length(v_emoji) > 64 or v_emoji ~ '[[:space:][:cntrl:]]' then
    raise exception 'chat_invalid';
  end if;
  if exists (select 1 from public.company_chat_reactions
              where message_id = p_message_id and user_id = v_uid and emoji = v_emoji) then
    delete from public.company_chat_reactions
     where message_id = p_message_id and user_id = v_uid and emoji = v_emoji;
    return false;
  end if;
  if (select count(*) from public.company_chat_reactions
       where user_id = v_uid and created_at > now() - interval '1 minute') >= 60 then
    raise exception 'chat_rate_limited';
  end if;
  insert into public.company_chat_reactions (organization_id, message_id, user_id, emoji)
  values (v_row.organization_id, p_message_id, v_uid, v_emoji);
  return true;
end;
$$;
revoke all on function public.chat_toggle_reaction(uuid, text) from public, anon;
grant execute on function public.chat_toggle_reaction(uuid, text) to authenticated;

-- Выключатель уведомлений по фирме (push — этап 2; колонка и функция уже здесь).
create or replace function public.chat_set_muted(p_company uuid, p_muted boolean)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public.verified_uid();
begin
  if v_uid is null or not exists (select 1 from public.chat_company_ids() c where c = p_company) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  insert into public.company_chat_reads (organization_id, user_id, muted)
  values (p_company, v_uid, coalesce(p_muted, false))
  on conflict (organization_id, user_id) do update set muted = excluded.muted;
end;
$$;
revoke all on function public.chat_set_muted(uuid, boolean) from public, anon;
grant execute on function public.chat_set_muted(uuid, boolean) to authenticated;

-- Непрочитанное по всем фирмам человека, с потолком 100 («99+»). Свои и
-- удалённые не в счёт. Без отметки — считаем с первого дня членства в
-- компании: новый человек видит историю, но не получает «99+» за весь год.
create or replace function public.chat_unread_counts()
returns table (company_id uuid, unread integer)
language sql stable security definer set search_path = public as $$
  with me as (select public.verified_uid() as uid),
  companies as (
    select coalesce(o.parent_id, o.id) as cid, min(m.created_at) as joined
      from public.organization_members m
      join public.organizations o on o.id = m.organization_id
     where m.user_id = (select uid from me) and m.is_active
     group by 1
  )
  select c.cid,
         (select count(*)::int from (
            select 1 from public.company_chat_messages msg
             where msg.organization_id = c.cid
               and msg.deleted_at is null
               and msg.author_id is distinct from (select uid from me)
               and (msg.created_at, msg.id) > (
                 coalesce(r.last_read_message_at, c.joined),
                 coalesce(r.last_read_message_id, '00000000-0000-0000-0000-000000000000'::uuid))
             limit 100) x)
    from companies c
    left join public.company_chat_reads r on r.organization_id = c.cid and r.user_id = (select uid from me);
$$;
revoke all on function public.chat_unread_counts() from public, anon;
grant execute on function public.chat_unread_counts() to authenticated;

-- «Горизонт» ✓✓: самая дальняя позиция, до которой дочитал кто-то КРОМЕ меня.
-- Своё сообщение не позже неё — «прочитано». Имён и числа читателей нет.
create or replace function public.chat_read_horizon(p_company uuid)
returns timestamptz
language sql stable security definer set search_path = public as $$
  -- Считаются только действующие участники компании: «прочитано» поддержки
  -- KEPwise ✓✓ не ставит, иначе сотрудники думали бы, что их прочли свои.
  select max(r.last_read_message_at)
    from public.company_chat_reads r
   where r.organization_id = p_company
     and r.user_id is distinct from public.verified_uid()
     and exists (select 1 from public.organization_members mm
                   join public.organizations oo on oo.id = mm.organization_id
                  where mm.user_id = r.user_id and mm.is_active
                    and coalesce(oo.parent_id, oo.id) = p_company)
     and exists (select 1 from public.chat_reader_company_ids() c where c = p_company);
$$;
revoke all on function public.chat_read_horizon(uuid) from public, anon;
grant execute on function public.chat_read_horizon(uuid) to authenticated;

-- Участники и локации компании одним ответом: шапка «N участников», список с
-- локациями, подписи авторов. Имена коллег из других локаций RLS profiles не
-- отдаёт (там только своя организация) — поэтому узкая функция.
create or replace function public.chat_directory(p_company uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if public.verified_uid() is null
     or not exists (select 1 from public.chat_reader_company_ids() c where c = p_company) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'members', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.user_id, 'name', x.full_name, 'orgs', x.orgs, 'role', x.role)
                       order by x.full_name)
        from (
          -- Роль — из членства СЕЙЧАС (не хранится в сообщении): снял права — пропал
          -- и значок. Права одинаковы во всех строках компании (127), поэтому
          -- владелец или admin=edit в любой её локации — админ компании.
          select m.user_id, coalesce(p.full_name, '') as full_name,
                 jsonb_agg(distinct m.organization_id) as orgs,
                 case when bool_or(m.is_owner) then 'owner'
                      when bool_or((m.module_access ->> 'admin') = 'edit') then 'admin'
                 end as role
            from public.organization_members m
            join public.organizations o on o.id = m.organization_id
            left join public.profiles p on p.id = m.user_id
           where m.is_active and coalesce(o.parent_id, o.id) = p_company
           group by m.user_id, p.full_name
        ) x
    ), '[]'::jsonb),
    -- Бывшие участники с неудалёнными сообщениями — только админу компании: стереть
    -- переписку по ст. 17 просят чаще всего как раз ушедшие, а в «members» их уже
    -- нет (проверка стыков 28.09). Аккаунт удалён — author_id пуст, связать
    -- сообщения с человеком нечем; стирать надо ДО удаления аккаунта.
    'former', case when exists (select 1 from public.chat_admin_company_ids() a where a = p_company) then coalesce((
      select jsonb_agg(jsonb_build_object('id', f.author_id, 'name', coalesce(p.full_name, ''))
                       order by p.full_name)
        from (select distinct c.author_id
                from public.company_chat_messages c
               where c.organization_id = p_company and c.author_id is not null and c.deleted_at is null
                 and not exists (select 1 from public.organization_members m
                                   join public.organizations o on o.id = m.organization_id
                                  where m.user_id = c.author_id and m.is_active
                                    and coalesce(o.parent_id, o.id) = p_company)
                 and not exists (select 1 from public.platform_admins pa where pa.user_id = c.author_id)
             ) f
        left join public.profiles p on p.id = f.author_id
    ), '[]'::jsonb) else '[]'::jsonb end,
    'locations', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', o.id,
               'name', case when o.parent_id is null then coalesce(o.location_name, '') else o.name end,
               'isHead', o.parent_id is null))
        from public.organizations o
       where o.id = p_company or o.parent_id = p_company
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.chat_directory(uuid) from public, anon;
grant execute on function public.chat_directory(uuid) to authenticated;

-- Имена авторов, которых уже нет среди участников (уволен, ушёл из фирмы):
-- сообщения остаются с именем. Только для тех, кто писал в эту компанию.
create or replace function public.chat_author_names(p_company uuid, p_ids uuid[])
returns table (id uuid, full_name text, is_support boolean)
language sql stable security definer set search_path = public as $$
  -- is_support: хост KEPwise, который в этой компании НЕ член — его сообщения
  -- подписываются «Поддержка KEPwise». Вычисляется при чтении, в сообщении не хранится.
  select p.id, coalesce(p.full_name, ''),
         exists (select 1 from public.platform_admins pa where pa.user_id = p.id)
         and not exists (select 1 from public.organization_members mm
                           join public.organizations oo on oo.id = mm.organization_id
                          where mm.user_id = p.id and mm.is_active
                            and coalesce(oo.parent_id, oo.id) = p_company)
    from public.profiles p
   where p.id = any (coalesce(p_ids, '{}'::uuid[]))
     and exists (select 1 from public.chat_reader_company_ids() c where c = p_company)
     and exists (select 1 from public.company_chat_messages m
                  where m.organization_id = p_company and m.author_id = p.id);
$$;
revoke all on function public.chat_author_names(uuid, uuid[]) from public, anon;
grant execute on function public.chat_author_names(uuid, uuid[]) to authenticated;

-- Стирание по ст. 17 DSGVO: все сообщения человека в ЭТОЙ компании — надгробия
-- `erasure` (текст и файлы уходят), автор снимается, отметка «прочитано» —
-- удаляется. Окна 1 ч / 3 ч здесь не действуют. Другие фирмы не трогаются.
-- Кто: админ компании или сервер (service_role, после гарда стирания карточки).
-- Возвращает пути файлов — их убирает вызывающий.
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
  perform set_config('kepwise.chat_erase', 'on', true);
  update public.company_chat_message_events set actor_id = null
   where organization_id = p_company and actor_id = p_user;
  perform set_config('kepwise.chat_erase', 'off', true);

  delete from public.company_chat_reads where organization_id = p_company and user_id = p_user;
  return v_paths;
end;
$$;
revoke all on function public.chat_erase_user(uuid, uuid) from public, anon;
grant execute on function public.chat_erase_user(uuid, uuid) to authenticated, service_role;

-- ── 5. Ночная уборка (только service_role) ──────────────────────────────────

-- Сообщения старше срока — целиком (строки, вложения и реакции каскадом;
-- журнал действий остаётся с message_id = null до своих 24 месяцев).
-- Файлы снятых вложений становятся
-- сиротами и уходят той же ночью через `chat_orphan_paths` (одна дорога для
-- всех объектов без строки: истёкших, брошенных и неубранных при удалении).
create or replace function public.chat_purge_expired(p_now timestamptz)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_messages int;
begin
  delete from public.company_chat_messages m
   using public.organizations o
   where o.id = m.organization_id
     and m.created_at < p_now - make_interval(months => o.chat_retention_months);
  get diagnostics v_messages = row_count;

  return jsonb_build_object('messages', v_messages);
end;
$$;
revoke all on function public.chat_purge_expired(timestamptz) from public, anon, authenticated;
grant execute on function public.chat_purge_expired(timestamptz) to service_role;

-- Журнал действий старше 24 месяцев — уборка (см. шапку). Метка транзакции
-- открывает стражу журнала только это удаление.
create or replace function public.chat_purge_events(p_now timestamptz)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_n int;
begin
  perform set_config('kepwise.chat_events_purge', 'on', true);
  delete from public.company_chat_message_events where created_at < p_now - interval '24 months';
  get diagnostics v_n = row_count;
  perform set_config('kepwise.chat_events_purge', 'off', true);
  return v_n;
end;
$$;
revoke all on function public.chat_purge_events(timestamptz) from public, anon, authenticated;
grant execute on function public.chat_purge_events(timestamptz) to service_role;

-- Объекты бакета без вложения старше суток: закрыл чат, не отправив; или
-- удаление не смогло убрать файл сразу.
create or replace function public.chat_orphan_paths(p_now timestamptz)
returns setof text
language sql stable security definer set search_path = public as $$
  select o.name
    from storage.objects o
   where o.bucket_id = 'chat'
     and o.created_at < p_now - interval '24 hours'
     and not exists (select 1 from public.company_chat_attachments ca where ca.storage_path = o.name)
   order by o.created_at, o.name
   limit 1000;
$$;
revoke all on function public.chat_orphan_paths(timestamptz) from public, anon, authenticated;
grant execute on function public.chat_orphan_paths(timestamptz) to service_role;

-- ── 6. Бакет `chat` ─────────────────────────────────────────────────────────
-- Приватный, 15 МБ. Фото — JPEG (сжаты телефоном), всё прочее — octet-stream:
-- браузер такой файл только сохраняет, а не открывает.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat', 'chat', false, 15728640, array['image/jpeg', 'application/octet-stream'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Запись — только в свою папку своей компании: <company>/<uid>/<файл>.
create policy "chat participants upload own files" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'chat'
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.chat_reader_company_ids())
    and (storage.foldername(name))[2] = (select public.verified_uid())::text
    and array_length(storage.foldername(name), 1) = 2
  );

-- Чтение — ТОЛЬКО вложение неудалённого сообщения своей компании. Ветки «своя
-- папка» нет намеренно (migration-guard 28.09): объект удалённого сообщения,
-- который не успели убрать из бакета, иначе открывался бы автору по ссылке.
-- Неотправленное браузер показывает из памяти (миниатюра), читать его из
-- бакета клиенту не нужно; сервер сверяет объект служебным ключом.
create policy "chat participants read files" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'chat'
    and exists (
      select 1
        from public.company_chat_attachments ca
        join public.company_chat_messages m on m.id = ca.message_id
       where ca.storage_path = objects.name
         and m.deleted_at is null
         and m.organization_id in (select public.chat_reader_company_ids())
    )
  );
-- update/delete в бакете нет: убирает сервер служебным ключом после своей проверки.

-- ── 7. Приватный канал Realtime ─────────────────────────────────────────────
-- Подписка на `chat:<company>` — только участнику этой компании. Сообщения
-- (broadcast) в канал пишет только база (realtime.send); клиент может лишь
-- отметить своё присутствие («В сети», Presence).
-- Таблицы realtime.messages может не быть, пока сервис Realtime не поднял свою
-- схему (локальный db reset) — тогда шаг пропускается; в облаке она есть всегда.
do $$
begin
  if to_regclass('realtime.messages') is not null then
    execute 'drop policy if exists "chat participants receive company channel" on realtime.messages';
    execute $p$
      create policy "chat participants receive company channel" on realtime.messages
        for select to authenticated
        using (
          realtime.messages.extension in ('broadcast', 'presence')
          and realtime.topic() like 'chat:%'
          and public.try_cast_uuid(substr(realtime.topic(), 6)) in (select public.chat_reader_company_ids())
        )
    $p$;
    -- «В сети» (Presence): отметиться может только участник компании. Писать
    -- broadcast клиентам по-прежнему нельзя — только база (realtime.send).
    execute 'drop policy if exists "chat participants track presence" on realtime.messages';
    execute $p$
      create policy "chat participants track presence" on realtime.messages
        for insert to authenticated
        with check (
          realtime.messages.extension = 'presence'
          and realtime.topic() like 'chat:%'
          and public.try_cast_uuid(substr(realtime.topic(), 6)) in (select public.chat_company_ids())
        )
    $p$;
  else
    raise notice '202: realtime.messages отсутствует — политика канала не создана';
  end if;
end;
$$;

commit;
