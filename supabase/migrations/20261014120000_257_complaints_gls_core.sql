-- supabase/migrations/20261014120000_257_complaints_gls_core.sql
-- 257. Reklamationen GLS, ядро: поля Task Report, тип в два уровня, статус с итогом,
-- дополнительные посылки и лента комментариев. Модуль доступа: 'claims'.
--
-- Спек: docs/superpowers/specs/2026-10-14-gls-reklamationen-core-design.md, «Модель данных».
--
-- Зачем: модуль жалоб знал четыре типа и две пары статусов (017) — этого не хватает,
-- чтобы вести бумаги GLS (Task Report, Paketdaten): номер задачи, срок ответа, закрытие
-- с итогом, несколько посылок в одной жалобе, ход разбирательства.
--
-- Решения:
-- • Расширяем `complaints`, параллельную таблицу не заводим (решение владельца 14.10).
--   Все новые колонки nullable или с умолчанием: код до релиза (окно «миграция в облаке
--   → деплой») вставляет жалобы без них и продолжает работать (М3).
-- • `kind` и `status` — NOT NULL БЕЗ умолчания: NULL в BEFORE-триггере однозначно значит
--   «писал старый код», и триггер выводит значение из старых колонок (Н1).
-- • Старые `type` / `gls_status` / `internal_status` синхронизирует триггер в БД, а не
--   приложение: писателей и читателей у них много (ассистент, ночной сброс демо,
--   suggestions, weekly-report, ai.complaints) — dual-write в коде порвётся первым.
--   Пары синхронизируются независимо (`type ↔ kind`; старые статусы ↔ `status`).
--   Снос старых колонок и триггера — отдельной миграцией после перевода читателей.
-- • Порядок (Н2): колонки → бэкфилл → create trigger. Иначе бэкфилл через триггер
--   переписал бы исторические accepted / rejected в submitted.
-- • Бэкфилл — функция public.complaints_gls_backfill(ids): так его же гоняет смоук
--   (scripts/complaints-smoke.sql) на строках «как до 257». Клиенту не выдана.
--   Срок старым записям не считаем (М4): незакрытые получают due_legacy = true.
--   updated_at при бэкфилле не трогаем (set_updated_at на время выключен): иначе все
--   26 жалоб облака «изменились» в день миграции.
-- • gls_task_key — ключ дублей задачи GLS при любых пробелах и регистре (М9).
--   Отступление от буквы спека: пустой номер ('' или пробелы) даёт NULL, а не ''
--   — иначе две жалобы с пустым полем столкнулись бы на unique.
-- • Посылки и лента ссылаются на жалобу составным FK (complaint_id, organization_id)
--   с ON UPDATE CASCADE: строка не может лежать в другой организации, чем её жалоба,
--   а переезд жалобы с водителем (move_employee_to_location, definer) тянет их сам.
--   RI-каскад идёт от владельца таблицы, страж 194 его пропускает.
-- • Пути файлов проверяет сама БД (Н3): insert идёт мимо action прямо через PostgREST.
--   На UPDATE source_photo_paths проверяются только ДОБАВЛЕННЫЕ пути: у жалобы,
--   переехавшей с водителем, старые фото лежат под прежним депо, и убрать одно из
--   них должно быть можно; внести чужой путь — нельзя.
-- • Лента append-only с отменой: update/delete у authenticated отозваны целиком.
--   Отмена — только server action служебным ключом (Н4: RPC обошёл бы canEditModule).
-- • RLS новых таблиц — копия текущих политик complaints (хелперы member_org_ids /
--   module_org_ids / edit_org_ids на verified_uid(), 116/197).
--
-- Откат (до записи новых данных):
--   drop table public.complaint_comments, public.complaint_parcels;
--   drop trigger complaints_sync_legacy on public.complaints;
--   drop trigger complaints_paths_own_org on public.complaints;
--   drop function public.complaints_sync_legacy(), public.complaints_paths_own_org(),
--     public.complaint_comments_before_insert(), public.complaint_comments_only_cancel(),
--     public.complaints_gls_backfill(uuid[]),
--     public.complaint_img_type(text), public.complaint_img_internal(text),
--     public.complaint_kind_from_type(public.complaint_type),
--     public.complaint_status_from_legacy(public.complaint_gls_status, public.complaint_internal_status),
--     public.complaint_paths_ok(uuid, text[]);
--   alter table public.complaints drop column … (новые колонки, см. ниже).

begin;
set local lock_timeout = '5s';

-- ═══ 1. Колонки ═════════════════════════════════════════════════════════════

alter table public.complaints
  add column parcel_base text generated always as (
    case when regexp_replace(parcel_number, '\s', '', 'g') ~ '^\d{12}$'
         then left(regexp_replace(parcel_number, '\s', '', 'g'), 11)
         else regexp_replace(parcel_number, '\s', '', 'g') end
  ) stored,
  add column gls_tour_no text not null default '',
  add column gls_vehicle_no text not null default '',
  add column delivered_at timestamptz,
  add column delivered_info text not null default '',
  add column delivery_address text not null default '',
  add column kind text,
  add column carrier text not null default 'GLS',
  add column carrier_category text not null default '',
  add column carrier_reason text not null default '',
  add column gls_task_no text,
  add column gls_task_key text generated always as (
    nullif(upper(regexp_replace(gls_task_no, '\s', '', 'g')), '')
  ) stored,
  add column gls_task_status text not null default '',
  add column gls_driver_name text not null default '',
  add column gls_flags jsonb not null default '{}',
  add column info_raw text not null default '',
  add column handwritten_note text not null default '',
  add column task_events jsonb not null default '[]',
  add column parcel_events jsonb not null default '[]',
  add column due_at timestamptz,
  add column due_from_document boolean not null default false,
  add column status text,
  add column due_legacy boolean not null default false,
  add column resolution text,
  add column closed_at timestamptz,
  add column driver_source text,
  add column driver_by_received_date boolean not null default false;

alter table public.complaints
  add constraint complaints_kind_check check (kind in (
    'information', 'not_received', 'wrong_delivery', 'ase_place', 'parcelshop',
    'not_delivered', 'redirect_ignored', 'pickup', 'damage', 'other')),
  add constraint complaints_status_check check (status in (
    'open', 'waiting_gls', 'resolved', 'lost', 'no_consequence', 'archived')),
  add constraint complaints_resolution_check check (resolution in ('signature', 'lost', 'answered')),
  add constraint complaints_driver_source_check check (driver_source in (
    'gls_name', 'plan', 'flex_help', 'regular_logged', 'regular_current', 'manual')),
  add constraint complaints_gls_flags_object check (jsonb_typeof(gls_flags) = 'object'),
  add constraint complaints_task_events_array check (jsonb_typeof(task_events) = 'array'),
  add constraint complaints_parcel_events_array check (jsonb_typeof(parcel_events) = 'array');

-- Ключ составного FK посылок и ленты.
alter table public.complaints
  add constraint complaints_id_org_key unique (id, organization_id);

create unique index complaints_org_task_key_uniq
  on public.complaints (organization_id, gls_task_key) where gls_task_key is not null;
create index complaints_org_parcel_base_idx
  on public.complaints (organization_id, parcel_base) where parcel_base <> '';
create index complaints_org_status_idx
  on public.complaints (organization_id, status, due_at);

-- ═══ 2. Образы и правила вывода (общие для бэкфилла и триггера) ═════════════

-- kind → старый type.
create function public.complaint_img_type(p_kind text)
returns public.complaint_type
language sql immutable
set search_path = public
as $$
  select case
    when p_kind = 'damage' then 'damage'
    when p_kind in ('not_received', 'wrong_delivery', 'ase_place', 'parcelshop') then 'loss'
    when p_kind in ('not_delivered', 'redirect_ignored') then 'delay'
    else 'other'
  end::public.complaint_type;
$$;

-- status → старый internal_status.
create function public.complaint_img_internal(p_status text)
returns public.complaint_internal_status
language sql immutable
set search_path = public
as $$
  select case
    when p_status = 'open' then 'open'
    when p_status = 'waiting_gls' then 'in_progress'
    else 'resolved'
  end::public.complaint_internal_status;
$$;

-- старый type → kind (правило бэкфилла).
create function public.complaint_kind_from_type(p_type public.complaint_type)
returns text
language sql immutable
set search_path = public
as $$
  select case p_type
    when 'damage' then 'damage'
    when 'loss' then 'not_received'
    when 'delay' then 'not_delivered'
    else 'other'
  end;
$$;

-- старые статусы → status (правило бэкфилла): internal resolved → resolved; иначе ответ
-- GLS уже был (submitted / accepted / rejected) → waiting_gls; иначе open.
create function public.complaint_status_from_legacy(
  p_gls public.complaint_gls_status, p_internal public.complaint_internal_status)
returns text
language sql immutable
set search_path = public
as $$
  select case
    when p_internal = 'resolved' then 'resolved'
    when p_gls in ('submitted', 'accepted', 'rejected') then 'waiting_gls'
    else 'open'
  end;
$$;

-- Каждый путь — под <организация>/complaints/, без сегментов «..».
create function public.complaint_paths_ok(p_org uuid, p_paths text[])
returns boolean
language sql immutable
set search_path = public
as $$
  select not exists (
    select 1 from unnest(coalesce(p_paths, '{}')) as p(path)
    where p.path is null
       or left(p.path, length(p_org::text) + 12) <> p_org::text || '/complaints/'
       or p.path ~ '(^|/)\.\.(/|$)'
  );
$$;

revoke all on function public.complaint_img_type(text) from public, anon;
revoke all on function public.complaint_img_internal(text) from public, anon;
revoke all on function public.complaint_kind_from_type(public.complaint_type) from public, anon;
revoke all on function public.complaint_status_from_legacy(public.complaint_gls_status, public.complaint_internal_status) from public, anon;
revoke all on function public.complaint_paths_ok(uuid, text[]) from public, anon;
grant execute on function public.complaint_img_type(text) to authenticated, service_role;
grant execute on function public.complaint_img_internal(text) to authenticated, service_role;
grant execute on function public.complaint_kind_from_type(public.complaint_type) to authenticated, service_role;
grant execute on function public.complaint_status_from_legacy(public.complaint_gls_status, public.complaint_internal_status) to authenticated, service_role;
grant execute on function public.complaint_paths_ok(uuid, text[]) to authenticated, service_role;

-- ═══ 3. Бэкфилл ═════════════════════════════════════════════════════════════

-- Трогает только строки без kind / status (до 257). p_ids = null — все такие строки.
create function public.complaints_gls_backfill(p_ids uuid[] default null)
returns integer
language plpgsql
set search_path = public
as $$
declare v_count integer;
begin
  update public.complaints c
     set kind = coalesce(c.kind, public.complaint_kind_from_type(c.type)),
         status = coalesce(c.status, public.complaint_status_from_legacy(c.gls_status, c.internal_status)),
         closed_at = case
           when c.status is null and c.internal_status = 'resolved' then coalesce(c.closed_at, c.updated_at)
           else c.closed_at end,
         -- waiting_gls = «ответ дан в GLS»: итог answered (как ставит триггер ниже).
         resolution = case
           when c.status is null
                and public.complaint_status_from_legacy(c.gls_status, c.internal_status) = 'waiting_gls'
           then 'answered' else c.resolution end,
         due_legacy = case
           when c.status is null
                and public.complaint_status_from_legacy(c.gls_status, c.internal_status) in ('open', 'waiting_gls')
                and coalesce(c.kind, public.complaint_kind_from_type(c.type)) <> 'information'
           then true else c.due_legacy end,
         gls_tour_no = case
           when c.gls_tour_no = '' and c.tour_id is not null
           then coalesce((select t.tour_number from public.tours t where t.id = c.tour_id), '')
           else c.gls_tour_no end
   where (c.kind is null or c.status is null)
     and (p_ids is null or c.id = any (p_ids));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

comment on function public.complaints_gls_backfill(uuid[]) is
  'Бэкфилл 257: kind/status/closed_at/due_legacy/gls_tour_no для жалоб без kind/status. Вызывается миграцией и смоуком; клиенту не выдан.';

revoke all on function public.complaints_gls_backfill(uuid[]) from public, anon, authenticated;

alter table public.complaints disable trigger complaints_set_updated_at;
select public.complaints_gls_backfill(null);
alter table public.complaints enable trigger complaints_set_updated_at;

alter table public.complaints
  alter column kind set not null,
  alter column status set not null;

-- ═══ 4. Триггер синхронизации старых колонок ════════════════════════════════

create function public.complaints_sync_legacy()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    -- Пара типа.
    if new.kind is null then
      new.kind := public.complaint_kind_from_type(coalesce(new.type, 'other'));
    else
      new.type := public.complaint_img_type(new.kind);
    end if;
    -- Пара статуса.
    if new.status is null then
      new.status := public.complaint_status_from_legacy(new.gls_status, new.internal_status);
    else
      new.internal_status := public.complaint_img_internal(new.status);
      if new.status = 'waiting_gls' then
        new.gls_status := 'submitted';
      end if;
    end if;
  else
    -- Пара типа: kind ведёт; изменённый только type выводит kind, если он не образ kind
    -- (уточнённый wrong_delivery не превращается в not_received).
    if new.kind is distinct from old.kind then
      new.type := public.complaint_img_type(new.kind);
    elsif new.type is distinct from old.type
          and new.type is distinct from public.complaint_img_type(new.kind) then
      new.kind := public.complaint_kind_from_type(new.type);
    end if;
    -- Пара статуса: status ведёт; изменённый internal_status выводит status, если он не
    -- образ status. Изменённый только gls_status статус не трогает (lost ≠ resolved
    -- от accepted).
    if new.status is distinct from old.status then
      new.internal_status := public.complaint_img_internal(new.status);
      if new.status = 'waiting_gls' then
        new.gls_status := 'submitted';
      end if;
    elsif new.internal_status is distinct from old.internal_status
          and new.internal_status is distinct from public.complaint_img_internal(new.status) then
      new.status := public.complaint_status_from_legacy(new.gls_status, new.internal_status);
    end if;
  end if;

  -- Дата закрытия и итог следуют за статусом: закрытая получает closed_at (в том числе
  -- закрытая ассистентом через старые колонки). «Ответ дан в GLS» — это waiting_gls с
  -- итогом answered и без closed_at (каждая waiting_gls, в том числе выведенная из старых
  -- колонок); open теряет и closed_at, и итог.
  if new.status in ('resolved', 'lost', 'no_consequence', 'archived') then
    if new.closed_at is null then
      new.closed_at := now();
    end if;
  elsif new.status = 'waiting_gls' then
    new.closed_at := null;
    new.resolution := 'answered';
  elsif new.status = 'open' then
    new.closed_at := null;
    new.resolution := null;
  end if;

  return new;
end;
$$;

revoke all on function public.complaints_sync_legacy() from public, anon, authenticated;

create trigger complaints_sync_legacy
before insert or update on public.complaints
for each row execute function public.complaints_sync_legacy();

-- ═══ 5. Пути фото жалобы — только своей организации ═════════════════════════

create function public.complaints_paths_own_org()
returns trigger
language plpgsql
set search_path = public
as $$
declare v_added text[];
begin
  if tg_op = 'INSERT' then
    v_added := new.source_photo_paths;
  else
    select coalesce(array_agg(p), '{}') into v_added
      from unnest(new.source_photo_paths) as p
     where not (p = any (coalesce(old.source_photo_paths, '{}')));
  end if;
  if not public.complaint_paths_ok(new.organization_id, v_added) then
    raise exception 'complaint_path_foreign'
      using errcode = '42501',
            detail = 'source_photo_paths: путь обязан начинаться с <organization_id>/complaints/';
  end if;
  return new;
end;
$$;

revoke all on function public.complaints_paths_own_org() from public, anon, authenticated;

create trigger complaints_paths_own_org
before insert or update of source_photo_paths on public.complaints
for each row execute function public.complaints_paths_own_org();

-- ═══ 6. complaint_parcels — дополнительные посылки ══════════════════════════
-- Основная посылка остаётся в complaints.parcel_number. Ошибочно добавленную убирают
-- обычным delete: это часть формы, не история.

create table public.complaint_parcels (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  complaint_id uuid not null,
  parcel_number text not null check (btrim(parcel_number) <> ''),
  parcel_base text generated always as (
    case when regexp_replace(parcel_number, '\s', '', 'g') ~ '^\d{12}$'
         then left(regexp_replace(parcel_number, '\s', '', 'g'), 11)
         else regexp_replace(parcel_number, '\s', '', 'g') end
  ) stored,
  created_at timestamptz not null default now(),
  constraint complaint_parcels_complaint_fk foreign key (complaint_id, organization_id)
    references public.complaints (id, organization_id) on delete cascade on update cascade,
  constraint complaint_parcels_complaint_base_key unique (complaint_id, parcel_base)
);

create index complaint_parcels_org_base_idx on public.complaint_parcels (organization_id, parcel_base);

alter table public.complaint_parcels enable row level security;

create policy "complaint_parcels select" on public.complaint_parcels
  for select to authenticated
  using (organization_id in (select public.member_org_ids())
         and organization_id in (select public.module_org_ids('claims')));
create policy "complaint_parcels insert" on public.complaint_parcels
  for insert to authenticated
  with check (organization_id in (select public.member_org_ids())
              and organization_id in (select public.edit_org_ids('claims')));
create policy "complaint_parcels update" on public.complaint_parcels
  for update to authenticated
  using (organization_id in (select public.member_org_ids())
         and organization_id in (select public.edit_org_ids('claims')))
  with check (organization_id in (select public.member_org_ids())
              and organization_id in (select public.edit_org_ids('claims')));
create policy "complaint_parcels delete" on public.complaint_parcels
  for delete to authenticated
  using (organization_id in (select public.member_org_ids())
         and organization_id in (select public.edit_org_ids('claims')));

revoke all on public.complaint_parcels from anon, authenticated;
grant select, insert, update, delete on public.complaint_parcels to authenticated;

drop trigger if exists zzz_org_change_guard on public.complaint_parcels;
create trigger zzz_org_change_guard before update on public.complaint_parcels
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

-- ═══ 7. complaint_comments — лента, append-only с отменой ═══════════════════
-- Отмена (removed_at / removed_by, body и file_paths очищаются) — только server action
-- cancelComplaintComment служебным ключом. author_id / removed_by — on delete set null:
-- иначе удаление аккаунта падает (грабля 135).

create table public.complaint_comments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  complaint_id uuid not null,
  author_id uuid default auth.uid() references auth.users (id) on delete set null,
  body text not null default '',
  file_paths text[] not null default '{}',
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by uuid references auth.users (id) on delete set null,
  constraint complaint_comments_complaint_fk foreign key (complaint_id, organization_id)
    references public.complaints (id, organization_id) on delete cascade on update cascade,
  -- Живой комментарий не пустой; у отменённого текст и файлы очищены.
  constraint complaint_comments_not_empty check (
    removed_at is not null or btrim(body) <> '' or cardinality(file_paths) > 0)
);

create index complaint_comments_org_complaint_idx
  on public.complaint_comments (organization_id, complaint_id, created_at);

create function public.complaint_comments_before_insert()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if not public.complaint_paths_ok(new.organization_id, new.file_paths) then
    raise exception 'complaint_path_foreign'
      using errcode = '42501',
            detail = 'file_paths: путь обязан начинаться с <organization_id>/complaints/';
  end if;
  new.created_at := now();
  return new;
end;
$$;

revoke all on function public.complaint_comments_before_insert() from public, anon, authenticated;

create trigger complaint_comments_before_insert
before insert on public.complaint_comments
for each row execute function public.complaint_comments_before_insert();

-- Append-only держит не только отзыв прав: служебный ключ и владелец права имеют, поэтому
-- переход проверяет сама таблица. Разрешены ровно три правки, остальные колонки — прежние:
--   • отмена: removed_at null → не null, removed_by задан, body = '' и file_paths = '{}';
--   • переезд жалобы: меняется только organization_id (каскад составного FK от
--     definer-переноса; клиента отсекает страж 194);
--   • удаление аккаунта: author_id / removed_by → null (on delete set null, грабля 135).
create function public.complaint_comments_only_cancel()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- Отмена.
  if old.removed_at is null and new.removed_at is not null
     and new.removed_by is not null
     and new.body = '' and new.file_paths = '{}'
     and new.id = old.id and new.organization_id = old.organization_id
     and new.complaint_id = old.complaint_id
     and new.author_id is not distinct from old.author_id
     and new.created_at = old.created_at then
    return new;
  end if;
  -- Переезд вместе с жалобой и обнуление ссылок на удалённый аккаунт.
  if new.id = old.id and new.complaint_id = old.complaint_id
     and new.body = old.body and new.file_paths = old.file_paths
     and new.created_at = old.created_at
     and new.removed_at is not distinct from old.removed_at
     and (new.author_id is not distinct from old.author_id or new.author_id is null)
     and (new.removed_by is not distinct from old.removed_by or new.removed_by is null) then
    return new;
  end if;
  raise exception 'complaint_comment_append_only'
    using errcode = '42501',
          detail = 'complaint_comments: разрешена только отмена (removed_at, removed_by, пустые body и file_paths)';
end;
$$;

revoke all on function public.complaint_comments_only_cancel() from public, anon, authenticated;

create trigger complaint_comments_only_cancel
before update on public.complaint_comments
for each row execute function public.complaint_comments_only_cancel();

alter table public.complaint_comments enable row level security;

create policy "complaint_comments select" on public.complaint_comments
  for select to authenticated
  using (organization_id in (select public.member_org_ids())
         and organization_id in (select public.module_org_ids('claims')));
create policy "complaint_comments insert" on public.complaint_comments
  for insert to authenticated
  with check (organization_id in (select public.member_org_ids())
              and organization_id in (select public.edit_org_ids('claims'))
              and author_id = (select auth.uid())
              and removed_at is null and removed_by is null);
-- update / delete политик нет намеренно, и права отозваны ниже.

revoke all on public.complaint_comments from anon, authenticated;
grant select, insert on public.complaint_comments to authenticated;

drop trigger if exists zzz_org_change_guard on public.complaint_comments;
create trigger zzz_org_change_guard before update on public.complaint_comments
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

commit;
