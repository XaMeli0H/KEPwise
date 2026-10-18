-- supabase/migrations/20261018120000_267_warenschaden.sql
-- 267. Warenschaden / UHB: требования GLS по потерянным и повреждённым посылкам — стадия
-- жалобы. Требования, их посылки, лента, «оплачено фирмой за месяц», правила фирмы,
-- витрина ассистента. Модуль доступа: 'claims'.
--
-- Спек: docs/superpowers/specs/2026-10-18-warenschaden-uhb-design.md — «Модель данных»,
-- «Что переопределяется», «Уточнения после прогулки» (п. 1, 8, 11).
--
-- Зачем: жалоба, закрытая «потеряна», для GLS не конец — через недели приходит
-- Unregelmäßigkeitsbericht (UHB) с Forderung, и её либо оспаривают (подпись клиента),
-- либо гасят: фирма или водитель. Сейчас бумага живёт в почте, срок поиска (3 р. д.)
-- никто не считает, а итог месяца не сверяется с удержанием из Vergütung.
--
-- Решения:
-- • Отдельная таблица warenschaden_claims, а не колонки жалобы: требование приходит и без
--   жалобы (красное «без жалобы»), у одной жалобы бывает Mahnung — вторая бумага, и
--   требование переживает удаление жалобы (complaint_id → on delete set null, бумага — факт).
-- • Статус «expected» — требование, которого ещё нет на бумаге: рождается из итога жалобы
--   «потеряна» (п. 1 — одно на жалобу, держит action; база держит не больше одного
--   expected на жалобу unique-индексом). Крон закрывает его «ohne Folgen» через
--   organizations.warenschaden_expect_days.
-- • gls_claim_key — ключ дубля бумаги при любых пробелах и регистре. Как у gls_task_key
--   (257): пустой номер даёт NULL, а не '' — иначе два требования с пустым полем
--   столкнулись бы на unique (отступление от буквы плана, причина та же, что в 257).
-- • Посылки и лента ссылаются на требование составным FK (claim_id, organization_id) с
--   ON UPDATE CASCADE (как 257): строка не может лежать в другой организации, чем её
--   требование, а переезд с водителем тянет их сам.
-- • Пути файлов проверяет сама БД: <org>/warenschaden/, без «..». На UPDATE — только
--   ДОБАВЛЕННЫЕ пути (как 257): у переехавшего требования старые бумаги лежат под прежним
--   депо, и убрать одну из них должно быть можно. warenschaden_paths_ok клиенту не выдана —
--   поэтому триггеры путей security definer (читают только NEW/OLD).
-- • Лента append-only с отменой, копия complaint_comments (257): update/delete у
--   authenticated отозваны; отмена — server action служебным ключом.
-- • warenschaden_months хранит только то, что знает бухгалтерия: сколько фирма оплатила
--   за месяц. Итоги по статусам считаются из требований (не храним вычислимое, 079).
-- • Правила фирмы — колонки organizations с column-grant на UPDATE (как vacation_week, 134):
--   UPDATE organizations у authenticated — только по колонкам, RLS пускает лишь админа.
-- • Бэкфилл (п. 11): каждая жалоба «потеряна» без требования получает expected с
--   created_at = status_changed_at = now(): часы «60 дней» идут с запуска модуля, первая
--   ночь крона ничего не закрывает. Вынесен в функцию warenschaden_backfill(ids), чтобы
--   его гонял смоук (scripts/warenschaden-smoke.sql); клиенту не выдана.
-- • Страж ссылок (как 258): водитель и жалоба требования — только своей компании;
--   created_at и status_changed_at при вставке клиентом ставит база (часы крона, п. 11).
--   Оба триггера — после бэкфилла: строки жалоб «до стража 258» могли ссылаться на чужого
--   водителя, и бэкфилл не должен на них падать (витрина и перевод всё равно ограничены
--   компанией).
-- • audit_entity_events (258) переопределён целиком; отличий два, помечены «267»: ветка
--   'warenschaden' (право claims, требование лежит в p_org) и поиск событий по компании.
-- • move_employee_to_location (258) переопределён целиком; отличий три, помечены «267»:
--   с водителем едут только его требования expected / open (п. 8: закрытые остаются там,
--   где считался месяц); требование, чей gls_claim_key уже есть в целевом депо (или
--   повторяется среди его же переносимых — едет самое раннее), остаётся; остаётся и
--   требование, чья жалоба осталась в старом депо (требование живёт там же, где жалоба,
--   п. 3); переносятся только требования своей компании. Ключи ответа
--   warenschaden_moved / warenschaden_kept (остались, по любой из причин).
-- • Storage по образцу 259: папка documents/<org>/warenschaden/ — из общего чтения
--   исключена, читают только участники с claims.
-- • ai.warenschaden — имя водителя по ai.can('claims'), водитель только из организаций
--   компании требования (как ai.complaints, 258); security_barrier — правило 255.
--
-- Откат (до записи новых данных):
--   drop view ai.warenschaden;
--   drop table public.warenschaden_comments, public.warenschaden_parcels,
--     public.warenschaden_months, public.warenschaden_claims;
--   drop function public.warenschaden_paths_ok(uuid, text[]),
--     public.warenschaden_claims_paths_own_org(), public.warenschaden_months_paths_own_org(),
--     public.warenschaden_comments_before_insert(), public.warenschaden_comments_only_cancel(),
--     public.warenschaden_backfill(uuid[]), public.warenschaden_claims_refs_same_company(),
--     public.warenschaden_claims_stamp_created();
--   drop policy "claims read warenschaden files" on storage.objects;
--   «org members read their files» — тело из 259; audit_entity_events и
--   move_employee_to_location — тела из 258;
--   alter table public.organizations drop column warenschaden_fault_required,
--     drop column warenschaden_expect_days.

begin;
set local lock_timeout = '5s';

-- ═══ 1. Правила фирмы ═══════════════════════════════════════════════════════
-- Читаются от головной организации (п. 7); у депо колонки есть, но не используются.

alter table public.organizations
  add column if not exists warenschaden_fault_required boolean not null default true,
  add column if not exists warenschaden_expect_days integer not null default 60
    constraint organizations_warenschaden_expect_days_check
    check (warenschaden_expect_days between 7 and 365);

grant update (warenschaden_fault_required, warenschaden_expect_days) on public.organizations to authenticated;

-- ═══ 2. Проверка путей ══════════════════════════════════════════════════════

-- Каждый путь — под <организация>/warenschaden/, без сегментов «..».
create function public.warenschaden_paths_ok(p_org uuid, p_paths text[])
returns boolean
language sql immutable
set search_path = public
as $$
  select not exists (
    select 1 from unnest(coalesce(p_paths, '{}')) as p(path)
    where p.path is null
       or left(p.path, length(p_org::text) + 14) <> p_org::text || '/warenschaden/'
       or p.path ~ '(^|/)\.\.(/|$)'
  );
$$;

revoke all on function public.warenschaden_paths_ok(uuid, text[]) from public, anon, authenticated;
grant execute on function public.warenschaden_paths_ok(uuid, text[]) to service_role;

-- ═══ 3. warenschaden_claims — требования ════════════════════════════════════

create table public.warenschaden_claims (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  complaint_id uuid references public.complaints (id) on delete set null,
  parcel_number text not null,
  parcel_base text generated always as (
    case when regexp_replace(parcel_number, '\s', '', 'g') ~ '^\d{12}$'
         then left(regexp_replace(parcel_number, '\s', '', 'g'), 11)
         else regexp_replace(parcel_number, '\s', '', 'g') end
  ) stored,
  status text not null
    constraint warenschaden_claims_status_check
    check (status in ('expected', 'open', 'found', 'lost', 'rejected', 'no_consequence')),
  status_changed_at timestamptz not null default now(),
  received_on date,
  search_due_at timestamptz,
  closed_at timestamptz,
  closing_note text not null default '',
  kind text constraint warenschaden_claims_kind_check check (kind in ('lost', 'damaged')),
  amount_eur numeric(10,2) constraint warenschaden_claims_amount_check check (amount_eur >= 0),
  amount_mismatch boolean not null default false,
  gls_claim_no text,
  gls_claim_key text generated always as (
    nullif(upper(regexp_replace(gls_claim_no, '\s', '', 'g')), '')
  ) stored,
  letter_date date,
  apl_date date,
  weight_kg numeric(6,2),
  delivery_address text not null default '',
  invoice_note text not null default '',
  addressee text not null default '',
  creditor_no text not null default '',
  depot_code text not null default '',
  gls_tour_no text not null default '',
  driver_id uuid references public.employees (id) on delete set null,
  driver_source text constraint warenschaden_claims_driver_source_check
    check (driver_source in ('complaint', 'plan', 'manual')),
  no_prior_complaint boolean not null default false,
  prior_signature boolean not null default false,
  source_file_paths text[] not null default '{}',
  source_file_kinds jsonb not null default '{}'
    constraint warenschaden_claims_file_kinds_object check (jsonb_typeof(source_file_kinds) = 'object'),
  proof_file_paths text[] not null default '{}',
  company_eur numeric(10,2) constraint warenschaden_claims_company_eur_check check (company_eur >= 0),
  driver_eur numeric(10,2) constraint warenschaden_claims_driver_eur_check check (driver_eur >= 0),
  fault_level text constraint warenschaden_claims_fault_level_check
    check (fault_level in ('light', 'medium', 'gross', 'intent')),
  split_comment text not null default '',
  split_file_paths text[] not null default '{}',
  split_decided_by uuid references auth.users (id) on delete set null,
  split_decided_at timestamptz,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Ключ составного FK посылок и ленты.
  constraint warenschaden_claims_id_org_key unique (id, organization_id)
);

create index warenschaden_claims_org_status_idx on public.warenschaden_claims (organization_id, status);
create index warenschaden_claims_org_parcel_base_idx on public.warenschaden_claims (organization_id, parcel_base);
create index warenschaden_claims_org_received_idx on public.warenschaden_claims (organization_id, received_on);
-- Дубль бумаги: один Schaden-Nr. на организацию.
create unique index warenschaden_claims_org_claim_key_uniq
  on public.warenschaden_claims (organization_id, gls_claim_key) where gls_claim_key is not null;
-- У жалобы не больше одного ожидаемого требования.
create unique index warenschaden_claims_complaint_expected_uniq
  on public.warenschaden_claims (complaint_id) where complaint_id is not null and status = 'expected';
-- Под FK: удаление жалобы / сотрудника (on delete set null) и перевод водителя
-- ищут по ссылке, а не по организации.
create index warenschaden_claims_complaint_idx
  on public.warenschaden_claims (complaint_id) where complaint_id is not null;
create index warenschaden_claims_driver_idx
  on public.warenschaden_claims (driver_id) where driver_id is not null;

create trigger warenschaden_claims_set_updated_at
before update on public.warenschaden_claims
for each row execute function public.set_updated_at();

alter table public.warenschaden_claims enable row level security;

create policy "warenschaden_claims select" on public.warenschaden_claims
  for select to authenticated
  using (organization_id in (select public.member_org_ids())
         and organization_id in (select public.module_org_ids('claims')));
create policy "warenschaden_claims insert" on public.warenschaden_claims
  for insert to authenticated
  with check (organization_id in (select public.member_org_ids())
              and organization_id in (select public.edit_org_ids('claims')));
create policy "warenschaden_claims update" on public.warenschaden_claims
  for update to authenticated
  using (organization_id in (select public.member_org_ids())
         and organization_id in (select public.edit_org_ids('claims')))
  with check (organization_id in (select public.member_org_ids())
              and organization_id in (select public.edit_org_ids('claims')));
-- Удаление — в любом статусе: ошибочно заведённое убирают из формы правки
-- (deleteWarenschaden), ожидаемое — с удалённой / вернувшейся в работу жалобой (п. 2).
-- Action пишет событие warenschaden_deleted со снимком строки и проверяет результат
-- (.select("id")). Сузить до «незакрытых» — решение владельца, не схемы.
create policy "warenschaden_claims delete" on public.warenschaden_claims
  for delete to authenticated
  using (organization_id in (select public.member_org_ids())
         and organization_id in (select public.edit_org_ids('claims')));

revoke all on public.warenschaden_claims from anon, authenticated;
grant select, insert, update, delete on public.warenschaden_claims to authenticated;

drop trigger if exists zzz_org_change_guard on public.warenschaden_claims;
create trigger zzz_org_change_guard before update on public.warenschaden_claims
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

-- ═══ 4. warenschaden_parcels — дополнительные посылки ═══════════════════════
-- Основная посылка — warenschaden_claims.parcel_number. Ошибочную убирают обычным delete.

create table public.warenschaden_parcels (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  claim_id uuid not null,
  parcel_number text not null check (btrim(parcel_number) <> ''),
  parcel_base text generated always as (
    case when regexp_replace(parcel_number, '\s', '', 'g') ~ '^\d{12}$'
         then left(regexp_replace(parcel_number, '\s', '', 'g'), 11)
         else regexp_replace(parcel_number, '\s', '', 'g') end
  ) stored,
  created_at timestamptz not null default now(),
  constraint warenschaden_parcels_claim_fk foreign key (claim_id, organization_id)
    references public.warenschaden_claims (id, organization_id) on delete cascade on update cascade,
  constraint warenschaden_parcels_claim_base_key unique (claim_id, parcel_base)
);

create index warenschaden_parcels_org_base_idx on public.warenschaden_parcels (organization_id, parcel_base);

alter table public.warenschaden_parcels enable row level security;

create policy "warenschaden_parcels select" on public.warenschaden_parcels
  for select to authenticated
  using (organization_id in (select public.member_org_ids())
         and organization_id in (select public.module_org_ids('claims')));
create policy "warenschaden_parcels insert" on public.warenschaden_parcels
  for insert to authenticated
  with check (organization_id in (select public.member_org_ids())
              and organization_id in (select public.edit_org_ids('claims')));
create policy "warenschaden_parcels update" on public.warenschaden_parcels
  for update to authenticated
  using (organization_id in (select public.member_org_ids())
         and organization_id in (select public.edit_org_ids('claims')))
  with check (organization_id in (select public.member_org_ids())
              and organization_id in (select public.edit_org_ids('claims')));
create policy "warenschaden_parcels delete" on public.warenschaden_parcels
  for delete to authenticated
  using (organization_id in (select public.member_org_ids())
         and organization_id in (select public.edit_org_ids('claims')));

revoke all on public.warenschaden_parcels from anon, authenticated;
grant select, insert, update, delete on public.warenschaden_parcels to authenticated;

drop trigger if exists zzz_org_change_guard on public.warenschaden_parcels;
create trigger zzz_org_change_guard before update on public.warenschaden_parcels
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

-- ═══ 5. warenschaden_comments — лента, append-only с отменой ════════════════
-- Копия complaint_comments (257). Отмена — только server action cancelWarenschadenComment
-- служебным ключом. author_id / removed_by — on delete set null (грабля 135).

create table public.warenschaden_comments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  claim_id uuid not null,
  author_id uuid default auth.uid() references auth.users (id) on delete set null,
  body text not null default '',
  file_paths text[] not null default '{}',
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by uuid references auth.users (id) on delete set null,
  constraint warenschaden_comments_claim_fk foreign key (claim_id, organization_id)
    references public.warenschaden_claims (id, organization_id) on delete cascade on update cascade,
  -- Живой комментарий не пустой; у отменённого текст и файлы очищены.
  constraint warenschaden_comments_not_empty check (
    removed_at is not null or btrim(body) <> '' or cardinality(file_paths) > 0)
);

create index warenschaden_comments_org_claim_idx
  on public.warenschaden_comments (organization_id, claim_id, created_at);

-- Definer: warenschaden_paths_ok клиенту не выдана; функция читает только NEW.
create function public.warenschaden_comments_before_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.warenschaden_paths_ok(new.organization_id, new.file_paths) then
    raise exception 'warenschaden_path_foreign'
      using errcode = '42501',
            detail = 'file_paths: путь обязан начинаться с <organization_id>/warenschaden/';
  end if;
  new.created_at := now();
  return new;
end;
$$;

revoke all on function public.warenschaden_comments_before_insert() from public, anon, authenticated;

create trigger warenschaden_comments_before_insert
before insert on public.warenschaden_comments
for each row execute function public.warenschaden_comments_before_insert();

-- Разрешены ровно три правки (как complaint_comments_only_cancel, 257):
--   • отмена: removed_at null → не null, removed_by задан, body = '' и file_paths = '{}';
--   • переезд требования: меняется только organization_id (каскад составного FK);
--   • удаление аккаунта: author_id / removed_by → null.
create function public.warenschaden_comments_only_cancel()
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
     and new.claim_id = old.claim_id
     and new.author_id is not distinct from old.author_id
     and new.created_at = old.created_at then
    return new;
  end if;
  -- Переезд вместе с требованием и обнуление ссылок на удалённый аккаунт.
  if new.id = old.id and new.claim_id = old.claim_id
     and new.body = old.body and new.file_paths = old.file_paths
     and new.created_at = old.created_at
     and new.removed_at is not distinct from old.removed_at
     and (new.author_id is not distinct from old.author_id or new.author_id is null)
     and (new.removed_by is not distinct from old.removed_by or new.removed_by is null) then
    return new;
  end if;
  raise exception 'warenschaden_comment_append_only'
    using errcode = '42501',
          detail = 'warenschaden_comments: разрешена только отмена (removed_at, removed_by, пустые body и file_paths)';
end;
$$;

revoke all on function public.warenschaden_comments_only_cancel() from public, anon, authenticated;

create trigger warenschaden_comments_only_cancel
before update on public.warenschaden_comments
for each row execute function public.warenschaden_comments_only_cancel();

alter table public.warenschaden_comments enable row level security;

create policy "warenschaden_comments select" on public.warenschaden_comments
  for select to authenticated
  using (organization_id in (select public.member_org_ids())
         and organization_id in (select public.module_org_ids('claims')));
create policy "warenschaden_comments insert" on public.warenschaden_comments
  for insert to authenticated
  with check (organization_id in (select public.member_org_ids())
              and organization_id in (select public.edit_org_ids('claims'))
              and author_id = (select auth.uid())
              and removed_at is null and removed_by is null);
-- update / delete политик нет намеренно, и права отозваны ниже.

revoke all on public.warenschaden_comments from anon, authenticated;
grant select, insert on public.warenschaden_comments to authenticated;

drop trigger if exists zzz_org_change_guard on public.warenschaden_comments;
create trigger zzz_org_change_guard before update on public.warenschaden_comments
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

-- ═══ 6. warenschaden_months — «оплачено фирмой за месяц» ════════════════════
-- Одна строка на организацию и месяц (первое число). Итоги по статусам не храним.

create table public.warenschaden_months (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  month date not null constraint warenschaden_months_first_day check (month = date_trunc('month', month)::date),
  company_paid_eur numeric(10,2) not null constraint warenschaden_months_paid_check check (company_paid_eur >= 0),
  paid_on date,
  note text not null default '',
  file_paths text[] not null default '{}',
  entered_by uuid default auth.uid() references auth.users (id) on delete set null,
  entered_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint warenschaden_months_org_month_key unique (organization_id, month)
);

create trigger warenschaden_months_set_updated_at
before update on public.warenschaden_months
for each row execute function public.set_updated_at();

alter table public.warenschaden_months enable row level security;

create policy "warenschaden_months select" on public.warenschaden_months
  for select to authenticated
  using (organization_id in (select public.member_org_ids())
         and organization_id in (select public.module_org_ids('claims')));
create policy "warenschaden_months insert" on public.warenschaden_months
  for insert to authenticated
  with check (organization_id in (select public.member_org_ids())
              and organization_id in (select public.edit_org_ids('claims')));
create policy "warenschaden_months update" on public.warenschaden_months
  for update to authenticated
  using (organization_id in (select public.member_org_ids())
         and organization_id in (select public.edit_org_ids('claims')))
  with check (organization_id in (select public.member_org_ids())
              and organization_id in (select public.edit_org_ids('claims')));
create policy "warenschaden_months delete" on public.warenschaden_months
  for delete to authenticated
  using (organization_id in (select public.member_org_ids())
         and organization_id in (select public.edit_org_ids('claims')));

revoke all on public.warenschaden_months from anon, authenticated;
grant select, insert, update, delete on public.warenschaden_months to authenticated;

drop trigger if exists zzz_org_change_guard on public.warenschaden_months;
create trigger zzz_org_change_guard before update on public.warenschaden_months
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

-- ═══ 7. Бэкфилл: ожидаемое требование каждой жалобе «потеряна» ══════════════
-- p_ids = null — все такие жалобы. created_at / status_changed_at = now() (п. 11).
-- Дополнительные посылки жалобы копируются в warenschaden_parcels тем же оператором.

create function public.warenschaden_backfill(p_ids uuid[] default null)
returns integer
language plpgsql
set search_path = public
as $$
declare v_count integer;
begin
  with ins as (
    insert into public.warenschaden_claims
      (organization_id, complaint_id, parcel_number, status, kind, gls_tour_no,
       driver_id, driver_source, created_at, status_changed_at)
    select c.organization_id, c.id, c.parcel_number, 'expected', 'lost', c.gls_tour_no,
           c.driver_id, case when c.driver_id is null then null else 'complaint' end,
           now(), now()
      from public.complaints c
     where c.status = 'lost'
       and (p_ids is null or c.id = any (p_ids))
       and not exists (select 1 from public.warenschaden_claims w where w.complaint_id = c.id)
    returning id, organization_id, complaint_id
  ), parcels as (
    insert into public.warenschaden_parcels (organization_id, claim_id, parcel_number)
    select i.organization_id, i.id, p.parcel_number
      from ins i
      join public.complaint_parcels p on p.complaint_id = i.complaint_id
    returning 1
  )
  select count(*) into v_count from ins;
  return v_count;
end;
$$;

comment on function public.warenschaden_backfill(uuid[]) is
  'Бэкфилл 267: ожидаемое требование (expected, lost) с посылками каждой жалобе status = lost без требования. Вызывается миграцией и смоуком; клиенту не выдан.';

revoke all on function public.warenschaden_backfill(uuid[]) from public, anon, authenticated;

select public.warenschaden_backfill(null);

-- ═══ 8. Триггеры путей и ссылок (после бэкфилла: колонки → бэкфилл → триггеры) ═

-- Требование: три колонки путей. На UPDATE проверяются только добавленные пути.
create function public.warenschaden_claims_paths_own_org()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare v_added text[];
begin
  if tg_op = 'INSERT' then
    v_added := new.source_file_paths || new.proof_file_paths || new.split_file_paths;
  else
    select coalesce(array_agg(p), '{}') into v_added
      from (
        select p from unnest(new.source_file_paths) as p
         where not (p = any (coalesce(old.source_file_paths, '{}')))
        union all
        select p from unnest(new.proof_file_paths) as p
         where not (p = any (coalesce(old.proof_file_paths, '{}')))
        union all
        select p from unnest(new.split_file_paths) as p
         where not (p = any (coalesce(old.split_file_paths, '{}')))
      ) x;
  end if;
  if not public.warenschaden_paths_ok(new.organization_id, v_added) then
    raise exception 'warenschaden_path_foreign'
      using errcode = '42501',
            detail = 'source/proof/split_file_paths: путь обязан начинаться с <organization_id>/warenschaden/';
  end if;
  return new;
end;
$$;

revoke all on function public.warenschaden_claims_paths_own_org() from public, anon, authenticated;

create trigger warenschaden_claims_paths_own_org
before insert or update of source_file_paths, proof_file_paths, split_file_paths on public.warenschaden_claims
for each row execute function public.warenschaden_claims_paths_own_org();

-- Страж ссылок требования (как complaints_refs_same_company, 258): driver_id и complaint_id
-- — простые FK, и claims: edit мог бы вписать uuid сотрудника или жалобы чужой фирмы —
-- definer-перевод водителя той фирмы утащил бы требование к ней, а крон закрыл бы её
-- жалобу. Водитель — только своей компании (соседнее депо — только водитель); жалоба —
-- организации своей компании (жалоба, оставшаяся в старом депо при переводе, законна).
-- На UPDATE проверяется только изменённая ссылка. Definer: claims не читает employees.
create function public.warenschaden_claims_refs_same_company()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare v_company uuid;
begin
  select coalesce(o.parent_id, o.id) into v_company
    from public.organizations o where o.id = new.organization_id;

  if new.driver_id is not null
     and (tg_op = 'INSERT' or new.driver_id is distinct from old.driver_id)
     and not exists (
       select 1 from public.employees e
        where e.id = new.driver_id
          and e.organization_id in (select public.company_org_ids(v_company))
          and (e.organization_id = new.organization_id or e.is_driver)) then
    raise exception 'warenschaden_driver_foreign'
      using errcode = '42501', detail = 'driver_id: сотрудник другой компании';
  end if;

  if new.complaint_id is not null
     and (tg_op = 'INSERT' or new.complaint_id is distinct from old.complaint_id)
     and not exists (
       select 1 from public.complaints c
        where c.id = new.complaint_id
          and c.organization_id in (select public.company_org_ids(v_company))) then
    raise exception 'warenschaden_complaint_foreign'
      using errcode = '42501', detail = 'complaint_id: жалоба другой компании';
  end if;

  return new;
end;
$$;

revoke all on function public.warenschaden_claims_refs_same_company() from public, anon, authenticated;

create trigger warenschaden_claims_refs_same_company
before insert or update of driver_id, complaint_id on public.warenschaden_claims
for each row execute function public.warenschaden_claims_refs_same_company();

-- Часы крона «ohne Folgen» идут от created_at (п. 11): клиент не задаёт его задним
-- числом. Служебный ключ и postgres (сид, бэкфилл) — могут.
create function public.warenschaden_claims_stamp_created()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.created_at := now();
    new.status_changed_at := now();
  end if;
  return new;
end;
$$;

revoke all on function public.warenschaden_claims_stamp_created() from public, anon, authenticated;

create trigger warenschaden_claims_stamp_created
before insert on public.warenschaden_claims
for each row execute function public.warenschaden_claims_stamp_created();

-- Месяц: скан выписки / подписанного листа.
create function public.warenschaden_months_paths_own_org()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare v_added text[];
begin
  if tg_op = 'INSERT' then
    v_added := new.file_paths;
  else
    select coalesce(array_agg(p), '{}') into v_added
      from unnest(new.file_paths) as p
     where not (p = any (coalesce(old.file_paths, '{}')));
  end if;
  if not public.warenschaden_paths_ok(new.organization_id, v_added) then
    raise exception 'warenschaden_path_foreign'
      using errcode = '42501',
            detail = 'file_paths: путь обязан начинаться с <organization_id>/warenschaden/';
  end if;
  return new;
end;
$$;

revoke all on function public.warenschaden_months_paths_own_org() from public, anon, authenticated;

create trigger warenschaden_months_paths_own_org
before insert or update of file_paths on public.warenschaden_months
for each row execute function public.warenschaden_months_paths_own_org();

-- ═══ 9. Хранилище: папка warenschaden — только по праву claims (как 259) ════

-- Общее чтение участниками: тело из 259 дословно, в исключения добавлена папка warenschaden.
drop policy if exists "org members read their files" on storage.objects;
create policy "org members read their files" on storage.objects for select to authenticated
  using (
    bucket_id = any (array['vehicle-photos', 'damage-photos', 'documents', 'invoices'])
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.member_org_ids())
    and not (bucket_id = 'documents'
             and (storage.foldername(name))[2] = any (array['employee-docs', 'incidents', 'sick-notes', 'pq', 'pq-restricted', 'inventory', 'workshop', 'complaints', 'warenschaden']))
  );

-- documents/<организация>/warenschaden/<файл>: участник этой организации с правом claims.
drop policy if exists "claims read warenschaden files" on storage.objects;
create policy "claims read warenschaden files" on storage.objects for select to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[2] = 'warenschaden'
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.member_org_ids())
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.module_org_ids('claims'))
  );

-- ═══ 10. История: ветка 'warenschaden' в audit_entity_events (от 258) ═══════
-- Тело 258 целиком; отличий два, помечены «267».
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
    -- 258: жалоба — право claims; жалоба обязана лежать в p_org сейчас (как штраф и ДТП).
    when p_entity_type = 'complaint' and p_entity_id is not null
      then public.current_user_has_module(p_org, 'claims')
       and exists (select 1 from public.complaints c where c.id = p_entity_id and c.organization_id = p_org)
    -- 267: требование GLS — право claims; требование обязано лежать в p_org сейчас.
    when p_entity_type = 'warenschaden' and p_entity_id is not null
      then public.current_user_has_module(p_org, 'claims')
       and exists (select 1 from public.warenschaden_claims w where w.id = p_entity_id and w.organization_id = p_org)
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
  -- 258: жалоба переезжает с водителем (move_employee_to_location), её события остаются
  -- в журнале прежнего депо — ищем по компании, как у штрафа и ДТП.
  -- 267: требование GLS переезжает с водителем так же.
  if p_entity_type in ('fine', 'accident', 'complaint', 'warenschaden') then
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

-- ═══ 11. Перевод сотрудника: требования GLS едут с водителем (от 258) ═══════
-- Версия 258 целиком; отличий от её тела три — все вставки, помечены «267»:
--   1. три переменные в declare (id остающихся требований и два счёта);
--   2. после переноса жалоб — перенос его требований expected / open (п. 8) своей
--      компании, кроме тех, чей gls_claim_key уже есть в целевом депо или повторяется
--      среди переносимых (едет самое раннее), и тех, чья жалоба осталась в старом депо.
--      Посылки и лента едут каскадом составного FK;
--   3. ключи ответа warenschaden_moved, warenschaden_kept.
-- Сигнатура и права прежние (132: execute — authenticated; проверка — company_admin_or_raise).
CREATE OR REPLACE FUNCTION public.move_employee_to_location(p_employee uuid, p_target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_source uuid;
  v_company uuid;
  v_target_company uuid;
  v_code text;
  v_code_cleared boolean := false;
  v_vehicles integer := 0;
  v_cards integer := 0;
  v_plan_removed integer := 0;
  v_complaints integer := 0;
  v_tour_taken text;
  -- 245: «сегодня» старой локации и счёт отменённых дней курьеров.
  v_today date;
  v_days_removed integer := 0;
  v_help_removed integer := 0;
  -- 258: жалобы, которые остаются в старом депо (их задача GLS уже есть в целевом).
  v_kept_ids uuid[] := '{}';
  v_complaints_kept integer := 0;
  -- 267: требования GLS, которые остаются (их Schaden-Nr. уже есть в целевом), и счёт.
  v_ws_kept_ids uuid[] := '{}';
  v_ws_moved integer := 0;
  v_ws_kept integer := 0;
begin
  -- 245: тот же ключ, что у set_courier_days, — замена дней ждёт переезда и наоборот.
  perform pg_advisory_xact_lock(hashtextextended('courier_day:' || p_employee::text, 0));
  select organization_id, employee_code into v_source, v_code
    from public.employees where id = p_employee for update;
  if v_source is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v_source = p_target then raise exception 'same_location' using errcode = '22023'; end if;
  select coalesce(parent_id, id) into v_company from public.organizations where id = v_source;
  select coalesce(parent_id, id) into v_target_company from public.organizations where id = p_target;
  if v_target_company is null or v_target_company <> v_company then
    raise exception 'other_company' using errcode = '42501';
  end if;
  perform public.company_admin_or_raise(v_company);

  if v_code is not null and exists (
    select 1 from public.employees where organization_id = p_target and employee_code = v_code
  ) then
    v_code_cleared := true;
  end if;

  -- 150: машины старой локации остаются без него — закрываем и открытые закрепления,
  -- чтобы история водителей машины не держала висящую строку.
  with u as (
    update public.vehicles set assigned_employee_id = null
     where assigned_employee_id = p_employee and organization_id <> p_target
    returning id
  ), closed as (
    update public.vehicle_assignments a
       set released_at = now()
      from u
     where a.vehicle_id = u.id and a.employee_id = p_employee and a.released_at is null
    returning 1
  )
  select count(*) into v_vehicles from u;
  with c as (
    update public.fuel_cards set current_holder_id = null
     where current_holder_id = p_employee and organization_id <> p_target
    returning 1
  ) select count(*) into v_cards from c;

  update public.employees
     set organization_id = p_target,
         employee_code = case when v_code_cleared then null else employee_code end
   where id = p_employee;
  update public.employee_documents set organization_id = p_target where employee_id = p_employee;
  update public.employment_periods set organization_id = p_target where employee_id = p_employee;
  update public.leaves set organization_id = p_target where employee_id = p_employee;
  update public.sick_leaves set organization_id = p_target where employee_id = p_employee;
  update public.employee_ausweis_notices set organization_id = p_target where employee_id = p_employee;
  -- 215: отпуск по годам (214) и здоровье — после employees, same-org-триггеры
  -- сверяют с уже новой организацией сотрудника.
  update public.employee_vacation_years set organization_id = p_target where employee_id = p_employee;
  update public.employee_hr_health set organization_id = p_target where employee_id = p_employee;
  -- 232: учёт рабочего времени едет за сотрудником (закон считает по работодателю,
  -- депо — одна фирма). Журнал и ставки неизменяемы — переезд только под флагом.
  perform set_config('kepwise.move', 'on', true);
  update public.worktime_days set organization_id = p_target where employee_id = p_employee;
  update public.worktime_employee_months set organization_id = p_target where employee_id = p_employee;
  update public.worktime_employee_settings set organization_id = p_target where employee_id = p_employee;
  update public.employee_pay_terms set organization_id = p_target where employee_id = p_employee;
  update public.worktime_events set organization_id = p_target where employee_id = p_employee;
  -- 245: дни курьера FLEX едут с ним, живые и отменённые, — как отпуска.
  update public.courier_day_entries set organization_id = p_target
   where employee_id = p_employee and organization_id <> p_target;
  perform set_config('kepwise.move', 'off', true);
  -- 245: его будущие назначения не переезжают — новая локация планирует заново.
  -- День — по поясу старой локации; frei и заметка без назначения остаются.
  -- Пояс с опечаткой (колонка без check) не должен ронять весь переезд.
  begin
    v_today := (now() at time zone coalesce(
          (select o.timezone from public.organizations o where o.id = v_source), 'Europe/Berlin'))::date;
  exception when others then
    v_today := (now() at time zone 'Europe/Berlin')::date;
  end;
  with own as (
    update public.courier_day_entries
       set removed_at = now(), removed_by = auth.uid()
     where employee_id = p_employee and removed_at is null
       and kind in ('tour_help', 'own_depot', 'other_place')
       and plan_date >= v_today
    returning 1
  ) select count(*) into v_days_removed from own;
  -- 258: жалоба, чей ключ задачи GLS уже есть в целевом депо, не переезжает — иначе
  -- unique (organization_id, gls_task_key) уронил бы весь перевод на 23505. Из
  -- нескольких его жалоб с одним ключом (из разных депо) едет одна, самая ранняя.
  -- Решение — ДО переноса: после него сравнивать уже не с чем.
  select coalesce(array_agg(k.id), '{}') into v_kept_ids
    from (
      select c.id, c.gls_task_key,
             row_number() over (partition by c.gls_task_key order by c.recorded_at, c.id) as rn
        from public.complaints c
       where c.driver_id = p_employee and c.organization_id <> p_target
         and c.gls_task_key is not null
    ) k
   where k.rn > 1
      or exists (select 1 from public.complaints x
                  where x.organization_id = p_target and x.gls_task_key = k.gls_task_key);
  v_complaints_kept := cardinality(v_kept_ids);
  -- Посылки и лента (257) едут сами: составной FK (complaint_id, organization_id)
  -- с ON UPDATE CASCADE. Сами их не трогаем — иначе 23503 до переезда жалобы.
  with cm as (
    update public.complaints set organization_id = p_target
     where driver_id = p_employee and organization_id <> p_target
       and not (id = any (v_kept_ids))
    returning 1
  ) select count(*) into v_complaints from cm;
  -- 267: требования GLS водителя — только ещё не закрытые (expected / open, п. 8):
  -- закрытые остаются в депо, где считался их месяц. Требование, чей Schaden-Nr. уже есть
  -- в целевом депо, остаётся — иначе unique (organization_id, gls_claim_key) уронил бы
  -- перевод; из нескольких его с одним ключом едет самое раннее. Решение — до переноса.
  select coalesce(array_agg(k.id), '{}') into v_ws_kept_ids
    from (
      select w.id, w.gls_claim_key,
             row_number() over (partition by w.gls_claim_key order by w.created_at, w.id) as rn
        from public.warenschaden_claims w
       where w.driver_id = p_employee and w.organization_id <> p_target
         and w.organization_id in (select public.company_org_ids(v_company))
         and w.status in ('expected', 'open')
         and w.gls_claim_key is not null
    ) k
   where k.rn > 1
      or exists (select 1 from public.warenschaden_claims x
                  where x.organization_id = p_target and x.gls_claim_key = k.gls_claim_key);
  -- Посылки и лента едут каскадом составного FK (claim_id, organization_id). Только
  -- требования своей компании (вторая линия к стражу ссылок) и не те, чья жалоба осталась
  -- в старом депо (v_kept_ids, п. 3: требование живёт там же, где жалоба).
  with wm as (
    update public.warenschaden_claims set organization_id = p_target
     where driver_id = p_employee and organization_id <> p_target
       and organization_id in (select public.company_org_ids(v_company))
       and status in ('expected', 'open')
       and not (id = any (v_ws_kept_ids))
       -- требование живёт там же, где жалоба: оставшаяся жалоба держит и его
       and (complaint_id is null or not (complaint_id = any (v_kept_ids)))
    returning 1
  ) select count(*) into v_ws_moved from wm;
  -- Осталось в старом депо: и по Schaden-Nr., и за оставшейся жалобой.
  select count(*) into v_ws_kept
    from public.warenschaden_claims w
   where w.driver_id = p_employee and w.organization_id <> p_target
     and w.organization_id in (select public.company_org_ids(v_company))
     and w.status in ('expected', 'open');
  -- Занятый номер тура в целевой локации (174). Проверяем ДО переноса: иначе
  -- `unique (organization_id, tour_number)` уронит весь переезд человека на 23505,
  -- и он прочитает «Такая запись уже есть» без единого намёка, что именно занято.
  -- Архивные туры тоже считаются: ограничение на них распространяется.
  select t.tour_number into v_tour_taken
    from public.tours t
   where t.assigned_employee_id = p_employee
     and t.organization_id <> p_target
     and exists (
       select 1 from public.tours x
        where x.organization_id = p_target
          and x.tour_number = t.tour_number
          and x.assigned_employee_id is distinct from p_employee
     )
   order by t.tour_number
   limit 1;
  if v_tour_taken is not null then
    raise exception 'tour_number_taken:%', v_tour_taken using errcode = '23505';
  end if;

  -- Туры человека и план по ним (135); переезд записей — только под флагом.
  perform set_config('kepwise.move', 'on', true);
  update public.tour_plan_entries set organization_id = p_target
   where tour_id in (select id from public.tours where assigned_employee_id = p_employee);
  update public.tours set organization_id = p_target where assigned_employee_id = p_employee;
  update public.tour_plan_entries set organization_id = p_target
   where kind = 'intern' and employee_id = p_employee;
  -- Что осталось живым в старой локации с ним в роли замены/flex — на чужих
  -- турах: отменяем. removed_by триггер сам берёт из сессии, если она есть.
  with r as (
    update public.tour_plan_entries
       set removed_at = now(), removed_by = auth.uid()
     where employee_id = p_employee and removed_at is null and kind <> 'intern'
       and organization_id <> p_target
    returning 1
  ) select count(*) into v_plan_removed from r;
  -- 245: чужая «помощь на туре» в старой локации на его турах — тур уехал с ним.
  -- Отменяем сегодня и вперёд (день — по поясу старой локации), прошлое остаётся.
  with helpers as (
    update public.courier_day_entries
       set removed_at = now(), removed_by = auth.uid()
     where kind = 'tour_help' and removed_at is null
       and employee_id <> p_employee and organization_id = v_source
       and tour_id in (select id from public.tours where assigned_employee_id = p_employee)
       and plan_date >= v_today
    returning 1
  ) select count(*) into v_help_removed from helpers;
  perform set_config('kepwise.move', 'off', true);

  return jsonb_build_object(
    'from', v_source, 'to', p_target,
    'code_cleared', v_code_cleared,
    -- Прежний табельный номер (174): стирая его, обязаны сказать, что стёрли.
    -- Приложение кладёт весь ответ в audit_log обеих локаций.
    'employee_code_before', v_code,
    'vehicles_unassigned', v_vehicles,
    'cards_released', v_cards,
    'plan_entries_removed', v_plan_removed,
    'complaints_moved', v_complaints,
    -- 245: сколько будущих дней курьеров отменил переезд — его собственных и
    -- чужой помощи на его турах.
    'courier_days_removed', v_days_removed,
    'courier_help_removed', v_help_removed,
    -- 258: сколько его жалоб осталось в старом депо (задача GLS уже есть в целевом).
    'complaints_kept', v_complaints_kept,
    -- 267: сколько его незакрытых требований GLS переехало и сколько осталось
    -- (Schaden-Nr. уже есть в целевом депо или жалоба осталась в старом).
    'warenschaden_moved', v_ws_moved,
    'warenschaden_kept', v_ws_kept
  );
end;
$function$;

-- ═══ 12. Витрина ассистента ai.warenschaden ═════════════════════════════════
-- Имя водителя — по праву claims; водитель — только из организаций компании требования
-- (driver_id — простой FK). Набор организаций — соединением с organizations, без вызова
-- company_org_ids (как ai.complaints, 258).
create view ai.warenschaden with (security_barrier = true) as
select
  w.parcel_number,
  w.status,
  w.kind,
  w.amount_eur,
  w.received_on,
  w.search_due_at,
  w.closed_at,
  w.gls_claim_no,
  w.gls_tour_no,
  w.no_prior_complaint,
  w.prior_signature,
  w.company_eur,
  w.driver_eur,
  w.fault_level,
  case when ai.can('claims') then e.full_name end as driver
from public.warenschaden_claims w
join public.organizations co on co.id = w.organization_id
left join public.employees e
  on e.id = w.driver_id
 and e.organization_id in (
       select o.id from public.organizations o
        where o.id = coalesce(co.parent_id, co.id) or o.parent_id = coalesce(co.parent_id, co.id))
where w.organization_id = ai.require_org('claims');

grant select on ai.warenschaden to ai_reader;

commit;

-- Проверка ДО (в облаке, перед применением) — ожидается true:
-- select to_regclass('public.warenschaden_claims') is null as not_yet_applied;

-- Проверка ПОСЛЕ — в каждой колонке ожидаемое значение справа:
-- select
--   (select count(*) from information_schema.columns
--     where table_schema = 'public' and table_name = 'warenschaden_claims') as claims_columns,      -- 42
--   (select count(*) from pg_class
--     where oid in ('public.warenschaden_claims'::regclass, 'public.warenschaden_parcels'::regclass,
--                   'public.warenschaden_comments'::regclass, 'public.warenschaden_months'::regclass)
--       and relrowsecurity) as rls_tables,                                                        -- 4
--   (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
--     and policyname = 'claims read warenschaden files') as storage_policy,                       -- 1
--   (select qual like '%warenschaden%' from pg_policies where schemaname = 'storage' and tablename = 'objects'
--     and policyname = 'org members read their files') as read_excludes_warenschaden,             -- true
--   has_function_privilege('authenticated', 'public.warenschaden_paths_ok(uuid,text[])', 'execute') as paths_fn_auth,  -- false
--   has_function_privilege('authenticated', 'public.warenschaden_backfill(uuid[])', 'execute') as backfill_fn_auth,    -- false
--   has_table_privilege('authenticated', 'public.warenschaden_comments', 'update') as comments_update,                 -- false
--   (select count(*) from pg_trigger where not tgisinternal and tgname in
--     ('warenschaden_claims_refs_same_company', 'warenschaden_claims_stamp_created',
--      'warenschaden_claims_paths_own_org', 'warenschaden_months_paths_own_org')) as guard_triggers,                  -- 4
--   (select count(*) from public.warenschaden_claims where status = 'expected')
--     = (select count(*) from public.complaints where status = 'lost') as backfill_matches,       -- true
--   (select count(*) from information_schema.columns where table_schema = 'public'
--     and table_name = 'organizations'
--     and column_name in ('warenschaden_fault_required', 'warenschaden_expect_days')) as org_columns, -- 2
--   (select count(*) from information_schema.views
--     where table_schema = 'ai' and table_name = 'warenschaden') as ai_view;                      -- 1
