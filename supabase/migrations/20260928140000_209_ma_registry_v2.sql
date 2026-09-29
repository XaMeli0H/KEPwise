-- supabase/migrations/20260928140000_209_ma_registry_v2.sql
-- 209. Marktzugang v2, шаг 3 из 4: реестр компании — документы с экземплярами,
--      пакеты загрузки, отметки «не относится» по спискам, отклонённые
--      предупреждения, журнал регистрации, руководители, оборот; перенос данных.
--
-- Зачем: спек `2026-09-28-marktzugang-v2-design.md` § 7 (решения прогулки
-- П1–П16) и § 9 (ответы владельца). Ключевое:
--   * реестр — у КОМПАНИИ: строки депо переезжают на головную организацию;
--   * документ засчитывается во все списки (BNetzA / PQ-KEP / GLS), а
--     «не относится» — отметка на ПУНКТ СПИСКА, не на документ (П6);
--   * справка кассы — по одной на кассу: «текущий» документ — по паре
--     (тип, экземпляр), иначе одна свежая справка закрывала девять
--     просроченных (П3);
--   * ИИ-поля (этап 3) лежат здесь заранее: распознанное не считается, пока
--     человек не подтвердил (статус `needs_confirmation`);
--   * статус регистрации «не указано» — новое умолчание: красный «штраф до
--     500 000 €» только если человек сам отметил «не подавал» (П5);
--   * журнал статусов регистрации — только дописывание: повторная подача после
--     отказа не даёт временного разрешения (Vfg. 42/2026 Z. 3), это должно быть
--     видно и через год.
--
-- Перенос старых ключей (32 → справочник 208):
--   однозначные ручные записи → тот же документ, `status ok`, подтверждены датой
--   создания (иначе в день выката всё зелёное стало бы серым);
--   неоднозначные → `needs_confirmation`, серый «уточните тип»:
--     `bnetza` (может оказаться старой Anzeige § 36 — в пакете BRO так и есть),
--     `ubb_bg` (простая или квалифицированная), справки касс, чья касса не
--     узнана по названию, `fuehrungszeugnis` (не указан руководитель);
--   прочие снятые 14.09 пункты → `OTHER`, старый ключ в `legacy_doc_type`
--   (название показывается по нему);
--   отметки «Nicht zutreffend» → `ma_item_marks` списка GLS (они ставились для
--   листа GLS), сами строки удаляются, след — в `audit_log`.
--
-- Файлы остаются по старым путям (`<депо>/pq/…`): подписывает их сервер
-- служебным ключом после гарда уровня компании (П2), путь сверяется с
-- организациями компании. Новые файлы — `<компания>/pq/…`, документы высокой
-- чувствительности — `<компания>/pq-restricted/…` (только админ головной, П8).
--
-- ПОРЯДОК ВЫКАТА — исключение из правила «миграция задолго до кода»: 207 и 208
-- аддитивны и применяются заранее; 209 и 210 — непосредственно перед пушем кода
-- этапа 2 (окно — время деплоя, 2–4 минуты). Старый код читает `state` и старые
-- ключи и после 209 не работает. До 209 — запрос-предпроверка (в конце файла):
-- владелец видит профили депо, держателей `compliance` только в депо и подписи
-- справок касс, и решает, кому выдать право `marktzugang` руками.

begin;

-- ═══ 0. Право `marktzugang` — повторно (207 применена раньше кода) ═══════════
-- Между 207 и выкатом кода этапа 2 админ мог пересохранить права сотрудника
-- старым пикером, который ключа `marktzugang` не знает. Повторяем выдачу тем же
-- правилом, что в 207; у кого ключ уже есть — ничего не меняется.
with granted as (
  update public.organization_members m
     set module_access = m.module_access || jsonb_build_object('marktzugang', m.module_access ->> 'compliance')
    from public.organizations o
   where o.id = m.organization_id
     and o.parent_id is null
     and (m.module_access ->> 'compliance') in ('view', 'edit')
     and not (m.module_access ? 'marktzugang')
  returning m.organization_id, m.user_id, m.module_access ->> 'marktzugang' as level
)
insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
select organization_id, 'organization_member', user_id, 'ma_access_migrated', null,
       jsonb_build_object('marktzugang', level, 'from', 'compliance', 'migration', '209')
  from granted;
set local lock_timeout = '5s';

-- ═══ 1. Новые таблицы ═════════════════════════════════════════════════════════

-- Пакет загрузки: один файл (PDF из 20 страниц или фото), из него — N документов.
create table public.ma_upload_batches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- null — исходник удалён после разрезки ИИ на документы (этап 3, решение
  -- владельца 29.09: каждый документ живёт своим файлом); хеш остаётся.
  file_path text,
  file_name text not null default '',
  file_hash text not null check (file_hash ~ '^[0-9a-f]{64}$'),
  pages int check (pages between 1 and 500),
  status text not null default 'uploaded' check (status in ('uploaded', 'processing', 'done', 'failed')),
  result jsonb not null default '{}'::jsonb,
  discarded_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Дубль — тот же файл в той же компании, пока пакет не выброшен (П9).
create unique index ma_upload_batches_hash_uniq on public.ma_upload_batches (organization_id, file_hash)
  where discarded_at is null;
create index ma_upload_batches_org_idx on public.ma_upload_batches (organization_id, created_at desc);
create trigger ma_upload_batches_set_updated_at before update on public.ma_upload_batches
  for each row execute function public.set_updated_at();

-- «Не относится к нам» — на пункт списка (П6).
create table public.ma_item_marks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  list_code text not null references public.ma_lists (code),
  doc_type text not null references public.ma_doc_types (code),
  instance_key text,
  reason text not null default '',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by uuid references auth.users (id) on delete set null
);
create unique index ma_item_marks_active_uniq on public.ma_item_marks
  (organization_id, list_code, doc_type, coalesce(instance_key, '')) where removed_at is null;

-- Отклонённое предупреждение (П12): находки считаются, храним только «игнорировать».
create table public.ma_finding_dismissals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  rule_code text not null references public.ma_rules (code),
  list_code text references public.ma_lists (code),
  document_id uuid,                            -- ссылка ниже, после колонок ma_documents
  instance_key text,
  params_hash text not null default '',        -- изменились параметры → отклонение не действует
  params jsonb not null default '{}'::jsonb,
  -- Снимок «документ закрытый» на момент отклонения: RLS отклонений не должна
  -- зависеть от живой строки документа, которую читатель и не видит (этап 4).
  document_restricted boolean not null default false,
  reason text not null check (length(btrim(reason)) between 3 and 500),
  dismissed_by uuid references auth.users (id) on delete set null,
  dismissed_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid references auth.users (id) on delete set null
);
create index ma_finding_dismissals_org_idx on public.ma_finding_dismissals (organization_id, rule_code);

-- Журнал регистрации BNetzA — только дописывание.
create table public.ma_registration_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  status public.ma_registration_status not null,
  happened_on date,
  stammnummer text not null default '',
  note text not null default '',
  recorded_by uuid references auth.users (id) on delete set null,
  recorded_at timestamptz not null default now()
);
create index ma_registration_events_org_idx on public.ma_registration_events (organization_id, recorded_at desc);

-- Руководители (gesetzliche Vertreter): Führungszeugnis и налоговая справка —
-- по каждому. GF бывает без трудового договора, поэтому свой список (П10).
create table public.ma_directors (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  full_name text not null check (length(btrim(full_name)) between 2 and 200),
  employee_id uuid references public.employees (id) on delete set null,
  since date,
  until date,
  fz_ordered_on date,                          -- Führungszeugnis Belegart O заказан (файл НЕ храним)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (until is null or since is null or until >= since)
);
create index ma_directors_org_idx on public.ma_directors (organization_id);
create trigger ma_directors_set_updated_at before update on public.ma_directors
  for each row execute function public.set_updated_at();

-- Оборот для Eigenerklärung Umsätze — только админ головной (Р9).
create table public.ma_turnover (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  year int not null check (year between 2000 and 2100),
  subcontractor_id uuid,
  total_eur numeric(14, 2) check (total_eur >= 0),
  kep_eur numeric(14, 2) check (kep_eur >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (kep_eur is null or total_eur is null or kep_eur <= total_eur),
  -- Составной ключ: субподрядчик только своей компании (как в 070).
  foreign key (subcontractor_id, organization_id) references public.ma_subcontractors (id, organization_id) on delete cascade
);
create unique index ma_turnover_uniq on public.ma_turnover
  (organization_id, year, coalesce(subcontractor_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index ma_turnover_sub_idx on public.ma_turnover (subcontractor_id) where subcontractor_id is not null;
create trigger ma_turnover_set_updated_at before update on public.ma_turnover
  for each row execute function public.set_updated_at();

-- ═══ 2. Колонки существующих таблиц ═══════════════════════════════════════════

alter table public.ma_documents
  add column legacy_doc_type text,
  add column instance_key text,
  add column batch_id uuid references public.ma_upload_batches (id) on delete set null,
  add column page_from int check (page_from >= 1),
  add column page_to int,
  add column issuer_name text not null default '',
  add column extracted jsonb not null default '{}'::jsonb,
  add column confidence numeric(3, 2) check (confidence between 0 and 1),
  add column confirmed_at timestamptz,
  add column confirmed_by uuid references auth.users (id) on delete set null,
  add column status text not null default 'needs_confirmation'
    check (status in ('processing', 'needs_confirmation', 'ok', 'rejected_quality')),
  add column supersedes_id uuid references public.ma_documents (id) on delete set null,
  add column restricted boolean not null default false,
  add constraint ma_documents_pages_order check (page_to is null or page_from is null or page_to >= page_from);
-- Дата выдачи неизвестна, пока ИИ не прочитал или человек не ввёл.
alter table public.ma_documents alter column issued_on drop not null;
alter table public.ma_documents
  add constraint ma_documents_ok_has_issue check (status <> 'ok' or issued_on is not null or valid_until is not null);

alter table public.ma_finding_dismissals
  -- set null, не cascade: удалил документ — отклонение (кто и почему снял
  -- находку) остаётся в журнале (прогулка этапа 4, п. 15).
  add constraint ma_finding_dismissals_document_fk foreign key (document_id) references public.ma_documents (id) on delete set null;

alter table public.ma_company_profiles
  add column legal_form_code text check (legal_form_code in
    ('gmbh', 'ug', 'ag', 'gmbh_co_kg', 'kg', 'ohg', 'gbr', 'ek', 'einzel', 'other')),
  add column betriebsnummer text not null default '' check (betriebsnummer ~ '^([0-9]{8})?$'),
  add column steuernummer text not null default '',
  add column ust_id text not null default '' check (ust_id ~ '^(DE[0-9]{9})?$'),
  add column ihk_ident text not null default '',
  add column bg_number text not null default '',
  add column pq_reg_nr text not null default '',
  add column pq_next_check_on date,
  add column has_employees text check (has_employees in ('yes', 'no')),   -- null = не указано (П16)
  add column bnetza_route text check (bnetza_route in ('license', 'documents')), -- null = не выбран
  add column elster_ready boolean not null default false,
  add column bnetza_customer_reported_on date,
  add column bnetza_confirmation_doc_id uuid references public.ma_documents (id) on delete set null;

alter table public.ma_company_profiles alter column bnetza_status set default 'unknown';

alter table public.ma_subcontractors
  add column drivers_count int check (drivers_count between 0 and 10000),
  add column pq_reg_nr text not null default '';

-- ═══ 3. Перенос: депо → компания ══════════════════════════════════════════════

-- Профиль: слияние ПО ПОЛЯМ (ревью migration-guard 28.09, находка 5). Регистрация
-- BNetzA — из профиля с самым продвинутым статусом (внесена > временное
-- разрешение > подана > отказ > не подавал); прочие текстовые поля — из
-- компании, пустые дополняются из самого свежего профиля депо; заказчики —
-- объединением. Все профили депо целиком — в журнал, затем удаляются.
insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
select p.organization_id, 'ma_profile', p.id, 'ma_profile_merged_into_company', null,
       to_jsonb(p) || jsonb_build_object('company_id', o.parent_id, 'migration', '209')
  from public.ma_company_profiles p
  join public.organizations o on o.id = p.organization_id and o.parent_id is not null;

-- Компаниям без профиля — пустой профиль, чтобы слияние шло одним путём.
insert into public.ma_company_profiles (organization_id)
select distinct o.parent_id
  from public.ma_company_profiles p
  join public.organizations o on o.id = p.organization_id and o.parent_id is not null
 where not exists (select 1 from public.ma_company_profiles c where c.organization_id = o.parent_id);

create temp table ma_profile_rank on commit drop as
select p.*, coalesce(o.parent_id, o.id) as company_id,
       case p.bnetza_status::text when 'registered' then 5 when 'provisional' then 4 when 'submitted' then 3
                                  when 'rejected' then 2 when 'not_submitted' then 1 else 0 end as status_rank,
       (o.parent_id is null) as is_company
  from public.ma_company_profiles p
  join public.organizations o on o.id = p.organization_id;

-- Регистрация — из лучшего по статусу (при равенстве — профиль компании, затем свежий).
with best as (
  select distinct on (company_id) *
    from ma_profile_rank
   order by company_id, status_rank desc, is_company desc, updated_at desc
)
update public.ma_company_profiles c
   set bnetza_status = best.bnetza_status,
       bnetza_applied_on = best.bnetza_applied_on,
       bnetza_stammnummer = best.bnetza_stammnummer,
       bnetza_registered_on = best.bnetza_registered_on,
       bnetza_provisional_until = best.bnetza_provisional_until,
       bnetza_note = best.bnetza_note
  from best
 where c.organization_id = best.company_id and not best.is_company;

-- Текстовые поля: у компании пусто — берём из самого свежего депо, где заполнено.
with depot as (
  select * from ma_profile_rank where not is_company
)
update public.ma_company_profiles c
   set legal_form = coalesce(nullif(c.legal_form, ''), (select d.legal_form from depot d where d.company_id = c.organization_id and d.legal_form <> '' order by d.updated_at desc limit 1), ''),
       hr_number = coalesce(nullif(c.hr_number, ''), (select d.hr_number from depot d where d.company_id = c.organization_id and d.hr_number <> '' order by d.updated_at desc limit 1), ''),
       hr_court = coalesce(nullif(c.hr_court, ''), (select d.hr_court from depot d where d.company_id = c.organization_id and d.hr_court <> '' order by d.updated_at desc limit 1), ''),
       hr_registered = c.hr_registered or exists (select 1 from depot d where d.company_id = c.organization_id and d.hr_registered),
       street = coalesce(nullif(c.street, ''), (select d.street from depot d where d.company_id = c.organization_id and d.street <> '' order by d.updated_at desc limit 1), ''),
       postal_code = coalesce(nullif(c.postal_code, ''), (select d.postal_code from depot d where d.company_id = c.organization_id and d.postal_code <> '' order by d.updated_at desc limit 1), ''),
       city = coalesce(nullif(c.city, ''), (select d.city from depot d where d.company_id = c.organization_id and d.city <> '' order by d.updated_at desc limit 1), ''),
       homepage = coalesce(nullif(c.homepage, ''), (select d.homepage from depot d where d.company_id = c.organization_id and d.homepage <> '' order by d.updated_at desc limit 1), ''),
       contact_name = coalesce(nullif(c.contact_name, ''), (select d.contact_name from depot d where d.company_id = c.organization_id and d.contact_name <> '' order by d.updated_at desc limit 1), ''),
       contact_function = coalesce(nullif(c.contact_function, ''), (select d.contact_function from depot d where d.company_id = c.organization_id and d.contact_function <> '' order by d.updated_at desc limit 1), ''),
       contact_phone = coalesce(nullif(c.contact_phone, ''), (select d.contact_phone from depot d where d.company_id = c.organization_id and d.contact_phone <> '' order by d.updated_at desc limit 1), ''),
       contact_email = coalesce(nullif(c.contact_email, ''), (select d.contact_email from depot d where d.company_id = c.organization_id and d.contact_email <> '' order by d.updated_at desc limit 1), ''),
       branches = c.branches || coalesce((
                    select jsonb_agg(b) from depot d, jsonb_array_elements(d.branches) b
                     where d.company_id = c.organization_id and not (c.branches @> jsonb_build_array(b))), '[]'::jsonb),
       clients = (select coalesce(array_agg(distinct x), '{}') from (
                    select unnest(c.clients) as x
                    union select unnest(d.clients) from depot d where d.company_id = c.organization_id) u)
 where exists (select 1 from depot d where d.company_id = c.organization_id);

delete from public.ma_company_profiles p
 using public.organizations o
 where o.id = p.organization_id and o.parent_id is not null;

-- Документы и субподрядчики депо — на компанию; откуда — в журнал.
insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
select o.parent_id, 'ma_document', d.id, 'ma_moved_to_company', null,
       jsonb_build_object('from_org', d.organization_id, 'migration', '209')
  from public.ma_documents d
  join public.organizations o on o.id = d.organization_id and o.parent_id is not null;

update public.ma_documents d
   set organization_id = o.parent_id
  from public.organizations o
 where o.id = d.organization_id and o.parent_id is not null;

update public.ma_subcontractors s
   set organization_id = o.parent_id
  from public.organizations o
 where o.id = s.organization_id and o.parent_id is not null;

-- ═══ 4. Перенос старых ключей ═════════════════════════════════════════════════

-- Старая витрина ассистента держит колонку `state`; новая — в разделе 8.
drop view if exists ai.marktzugang;

alter table public.ma_documents drop constraint if exists ma_documents_doc_type_check;

update public.ma_documents set legacy_doc_type = doc_type;

-- «Nicht zutreffend» → отметка пункта GLS; строка уходит, след — в журнал.
insert into public.ma_item_marks (organization_id, list_code, doc_type, reason, created_by, created_at)
select distinct on (d.organization_id, m.new_type)
       d.organization_id, 'GLS', m.new_type, coalesce(nullif(d.note, ''), ''), d.created_by, d.created_at
  from public.ma_documents d
  join (values
    ('briefbogen', 'BRIEFBOGEN'), ('gewerbeanmeldung', 'GEWERBE'), ('bonitaet', 'BONITAET'),
    ('bnetza', 'BNETZA_AV'), ('eu_lizenz', 'EU_LIZENZ'), ('guekg_erlaubnis', 'GUEKG'),
    ('handelsregister', 'HRA'), ('gzr', 'GZR'), ('fuehrungszeugnis', 'FZ_FRACHTFUEHRER'),
    ('vorsteuerabzug', 'VORSTEUER'), ('ubb_bg', 'UBB_BG_QUAL'), ('ihk', 'IHK'), ('pq', 'PQ_CERT'),
    ('finanzamt_unbedenklichkeit', 'STEUER_FA'), ('krankenkasse_unbedenklichkeit', 'UB_KK')
  ) as m(old_type, new_type) on m.old_type = d.doc_type
 where d.state = 'not_applicable'
   -- Файл того же типа, загруженный ПОЗЖЕ отметки (в любом депо), сильнее её (137).
   and not exists (
     select 1 from public.ma_documents p
      where p.organization_id = d.organization_id and p.doc_type = d.doc_type
        and p.state = 'provided' and p.created_at > d.created_at)
 order by d.organization_id, m.new_type, d.created_at desc;

insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
select d.organization_id, 'ma_document', d.id, 'ma_not_applicable_to_mark', null,
       jsonb_build_object('doc_type', d.doc_type, 'note', d.note, 'created_at', d.created_at, 'migration', '209')
  from public.ma_documents d
 where d.state = 'not_applicable';

delete from public.ma_documents where state = 'not_applicable';

alter table public.ma_documents drop constraint if exists ma_documents_state_check;
alter table public.ma_documents drop column state;

-- Однозначные.
update public.ma_documents d
   set doc_type = m.new_type, status = 'ok', confirmed_at = d.created_at, confirmed_by = d.created_by
  from (values
    ('briefbogen', 'BRIEFBOGEN'), ('gewerbeanmeldung', 'GEWERBE'), ('bonitaet', 'BONITAET'),
    ('eu_lizenz', 'EU_LIZENZ'), ('guekg_erlaubnis', 'GUEKG'), ('handelsregister', 'HRA'),
    ('gzr', 'GZR'), ('vorsteuerabzug', 'VORSTEUER'), ('ihk', 'IHK'), ('pq', 'PQ_CERT'),
    ('finanzamt_unbedenklichkeit', 'STEUER_FA'),
    ('betriebshaftpflicht', 'BETRIEBSHAFTPFLICHT'), ('verkehrshaftpflicht', 'VERKEHRSHAFTPFLICHT'),
    ('kfz_haftpflicht', 'KFZ_HAFTPFLICHT')
  ) as m(old_type, new_type)
 where d.doc_type = m.old_type;

-- Неоднозначные: тип предположен, человек подтверждает.
update public.ma_documents set doc_type = 'BNETZA_AV', status = 'needs_confirmation' where doc_type = 'bnetza';
update public.ma_documents set doc_type = 'UBB_BG_QUAL', status = 'needs_confirmation' where doc_type = 'ubb_bg';
update public.ma_documents
   set doc_type = 'FZ_FRACHTFUEHRER', status = 'needs_confirmation', restricted = true
 where doc_type = 'fuehrungszeugnis';

-- Справки касс: касса — по подписи (`label`), только точное название или
-- псевдоним без учёта регистра. «AOK» без региона не угадываем (их 11).
update public.ma_documents d
   set doc_type = 'UB_KK',
       instance_key = hi.code,
       status = case when hi.code is null then 'needs_confirmation' else 'ok' end,
       confirmed_at = case when hi.code is null then null else d.created_at end,
       confirmed_by = case when hi.code is null then null else d.created_by end
  from (select d2.id, public.ma_match_insurer(d2.label) as code
          from public.ma_documents d2
         where d2.doc_type = 'krankenkasse_unbedenklichkeit') hi
 where d.id = hi.id;

-- Прочие снятые 14.09 пункты — «Sonstiges», старый ключ хранит название.
update public.ma_documents
   set doc_type = 'OTHER', status = 'ok', confirmed_at = created_at, confirmed_by = created_by
 where doc_type in ('sanktionsliste', 'internetcheck', 'auftraggeber', 'beteiligungen',
   'mitarbeiter_fahrzeuge', 'bnetza_kontrolle', 'balm_kontrolle', 'gesellschafterliste',
   'bg_mitgliedschaft', 'gefahrgut_beauftragter', 'gg_bestellung', 'steuerberater',
   'arbeitsschutz_koordinator', 'sv_nummer_ssr');

-- Всё прочее, чего не ждали, — тоже «Sonstiges» на подтверждение (не теряем строку).
update public.ma_documents set doc_type = 'OTHER', status = 'needs_confirmation'
 where doc_type not in (select code from public.ma_doc_types);

alter table public.ma_documents
  add constraint ma_documents_doc_type_fk foreign key (doc_type) references public.ma_doc_types (code);

create index ma_documents_org_type_idx on public.ma_documents (organization_id, doc_type, instance_key);
create index ma_documents_batch_idx on public.ma_documents (batch_id) where batch_id is not null;

-- ═══ 5. Регистрация: «не указано» и журнал ════════════════════════════════════

-- `not_submitted` остаётся, только если человек сам его выбирал (событие в журнале).
update public.ma_company_profiles p
   set bnetza_status = 'unknown'
 where p.bnetza_status = 'not_submitted'
   and not exists (
     select 1 from public.audit_log a
      where a.entity_type = 'ma_registration' and a.action = 'updated'
        and a.payload ->> 'status' = 'not_submitted'
        and a.organization_id in (select public.company_org_ids(p.organization_id))
   );

-- Отправная точка журнала — нынешний статус (кроме «не указано»).
insert into public.ma_registration_events (organization_id, status, happened_on, stammnummer, note, recorded_at)
select p.organization_id, p.bnetza_status,
       coalesce(p.bnetza_registered_on, p.bnetza_applied_on),
       p.bnetza_stammnummer, 'migration 209', p.updated_at
  from public.ma_company_profiles p
 where p.bnetza_status <> 'unknown';

-- Правовая форма: закрытый набор (П15); не узнанное — пусто и в «не хватает данных».
update public.ma_company_profiles set legal_form_code = case
    when legal_form ~* 'gmbh\s*&\s*co\.?\s*kg' then 'gmbh_co_kg'
    when legal_form ~* '(ug|haftungsbeschr).*&\s*co' then 'gmbh_co_kg'
    when legal_form ~* '^\s*ug\b|haftungsbeschr' then 'ug'
    when legal_form ~* '^\s*gmbh\s*$' then 'gmbh'
    when legal_form ~* '^\s*ag\s*$' then 'ag'
    when legal_form ~* '^\s*kg\s*$' then 'kg'
    when legal_form ~* '^\s*ohg\s*$' then 'ohg'
    when legal_form ~* '^\s*gbr\s*$' then 'gbr'
    when legal_form ~* '^\s*e\.?\s*k\.?\s*$|eingetragene[rn]? kauf' then 'ek'
    when legal_form ~* 'einzelunternehm' then 'einzel'
    else null end
 where btrim(legal_form) <> '';

-- ═══ 5б. Сторожа целостности (ревью migration-guard 28.09) ═══════════════════

-- Документ: автора и время создания ставит база, «подтвердил» — тот, кто
-- подтверждает; `restricted` следует из чувствительности типа, а не из клиента;
-- ссылки на пакет и прежнюю версию — только своей компании. Под определителем
-- и служебным ключом (миграции, сервер после гарда) правила не действуют.
-- Путь файла уже занят документом или пакетом компании (QA 29.09, S1/S2).
-- Под определителем: сторожа ниже работают с правами клиента и закрытых
-- строк не видят, а подставленный путь закрытого файла надо поймать именно там.
create or replace function public.ma_path_in_use(p_org uuid, p_path text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.ma_documents d where d.organization_id = p_org and d.file_path = p_path)
      or exists (select 1 from public.ma_upload_batches b where b.organization_id = p_org and b.file_path = p_path)
$$;
revoke all on function public.ma_path_in_use(uuid, text) from public, anon;
grant execute on function public.ma_path_in_use(uuid, text) to authenticated;

create or replace function public.ma_documents_guard()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  new.restricted := coalesce((select t.sensitivity = 'high' from public.ma_doc_types t where t.code = new.doc_type), false);
  if new.batch_id is not null and not exists (
       select 1 from public.ma_upload_batches b where b.id = new.batch_id and b.organization_id = new.organization_id) then
    raise exception 'ma_batch_other_company' using errcode = '23503';
  end if;
  if new.supersedes_id is not null and not exists (
       select 1 from public.ma_documents d where d.id = new.supersedes_id and d.organization_id = new.organization_id) then
    raise exception 'ma_supersedes_other_company' using errcode = '23503';
  end if;
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.created_by := public.verified_uid();
    new.created_at := now();
  else
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  if new.confirmed_at is distinct from (case when tg_op = 'UPDATE' then old.confirmed_at end) then
    new.confirmed_by := case when new.confirmed_at is null then null else public.verified_uid() end;
    if new.confirmed_at is not null then new.confirmed_at := now(); end if;
  elsif tg_op = 'UPDATE' then
    new.confirmed_by := old.confirmed_by;
  end if;
  -- Путь файла и пакет — от сервера, не от клиента (QA этапа 3): сервисный
  -- ключ режет, переносит и удаляет файлы по пути из строки, и подставленный
  -- через PostgREST путь (закрытый исходник пакета, чужая папка) иначе ушёл бы
  -- в открытую папку. Правкой строки их не меняют, новая строка берёт файл
  -- только своей папки, а с пакетом — ровно файл этого пакета.
  if tg_op = 'UPDATE' then
    if new.file_path is distinct from old.file_path or new.batch_id is distinct from old.batch_id then
      raise exception 'ma_file_locked' using errcode = '42501';
    end if;
  elsif new.file_path is not null then
    if new.file_path like '%..%'
       or new.file_path not like new.organization_id::text
            || (case when new.restricted then '/pq-restricted/%' else '/pq/%' end) then
      raise exception 'ma_restricted_path' using errcode = '42501';
    end if;
    if new.batch_id is not null and not exists (
         select 1 from public.ma_upload_batches b where b.id = new.batch_id and b.file_path = new.file_path) then
      raise exception 'ma_batch_other_file' using errcode = '42501';
    end if;
    -- Без пакета — только свежий файл: чужой путь (в том числе закрытого
    -- документа, оставшегося в pq/) иначе открылся бы через подпись сервера.
    if new.batch_id is null and public.ma_path_in_use(new.organization_id, new.file_path) then
      raise exception 'ma_path_in_use' using errcode = '42501';
    end if;
  end if;
  -- Файл высокой чувствительности — только в закрытой папке (П8).
  if new.restricted and new.file_path is not null
     and new.file_path is distinct from (case when tg_op = 'UPDATE' then old.file_path end)
     and new.file_path not like new.organization_id::text || '/pq-restricted/%' then
    raise exception 'ma_restricted_path' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.ma_documents_guard() from public, anon, authenticated;
create trigger ma_documents_guard before insert or update on public.ma_documents
  for each row execute function public.ma_documents_guard();

-- Отметка «не относится»: снять можно, вернуть снятую — нет (новая строка);
-- кто снял — ставит база.
create or replace function public.ma_item_marks_guard()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if tg_op = 'INSERT' then
    new.created_by := public.verified_uid(); new.created_at := now();
    new.removed_at := null; new.removed_by := null;
  else
    if old.removed_at is not null then
      raise exception 'ma_mark_already_removed' using errcode = '42501';
    end if;
    if new.removed_at is not null then
      new.removed_at := now(); new.removed_by := public.verified_uid();
    end if;
  end if;
  return new;
end $$;
revoke all on function public.ma_item_marks_guard() from public, anon, authenticated;
create trigger ma_item_marks_guard before insert or update on public.ma_item_marks
  for each row execute function public.ma_item_marks_guard();

-- Документ отклонения: компания и закрытость — определителем. Под RLS
-- вызывающего закрытая строка не видна, и проверка «закрытый ли» молча
-- давала бы «нет» (migration-guard этапа 4, п. 1, 3). Только для документов
-- компаний, которые вызывающий читает.
create or replace function public.ma_document_meta(p_id uuid, out org uuid, out restricted boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select d.organization_id, d.restricted
    from public.ma_documents d
   where d.id = p_id and d.organization_id in (select public.ma_read_company_ids());
$$;
revoke all on function public.ma_document_meta(uuid) from public, anon;
grant execute on function public.ma_document_meta(uuid) to authenticated;

-- Отклонённое предупреждение (этап 4): документ — своей компании; правило
-- решает, кто может (`ma_rules.dismiss_by`, второй слой); по закрытому
-- документу — только тот, кому закрытое открыто.
create or replace function public.ma_finding_dismissals_guard()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare
  who text;
  doc_org uuid;
  doc_restricted boolean;
  client boolean := current_user in ('authenticated', 'anon');
begin
  if tg_op = 'INSERT' then
    if new.document_id is not null then
      if client then
        select m.org, m.restricted into doc_org, doc_restricted from public.ma_document_meta(new.document_id) m;
      else
        select d.organization_id, d.restricted into doc_org, doc_restricted from public.ma_documents d where d.id = new.document_id;
      end if;
      if doc_org is distinct from new.organization_id then
        raise exception 'ma_document_other_company' using errcode = '23503';
      end if;
      new.document_restricted := coalesce(doc_restricted, false);
    else
      new.document_restricted := false;
    end if;
  end if;
  if not client then return new; end if;
  if tg_op = 'INSERT' then
    select r.dismiss_by into who from public.ma_rules r where r.code = new.rule_code;
    if who is null or who = 'none' then
      raise exception 'ma_dismiss_not_allowed' using errcode = '42501';
    end if;
    if (who = 'admin' or new.document_restricted)
       and new.organization_id not in (select public.ma_restricted_company_ids()) then
      raise exception 'ma_dismiss_admin_only' using errcode = '42501';
    end if;
    new.dismissed_by := public.verified_uid(); new.dismissed_at := now();
    new.revoked_at := null; new.revoked_by := null;
  else
    if old.revoked_at is not null then
      raise exception 'ma_dismissal_already_revoked' using errcode = '42501';
    end if;
    -- Вернуть решение админа может только тот, кто может его принять (QA этапа 4).
    select r.dismiss_by into who from public.ma_rules r where r.code = old.rule_code;
    if (who = 'admin' or old.document_restricted)
       and old.organization_id not in (select public.ma_restricted_company_ids()) then
      raise exception 'ma_dismiss_admin_only' using errcode = '42501';
    end if;
    if new.revoked_at is not null then
      new.revoked_at := now(); new.revoked_by := public.verified_uid();
    end if;
  end if;
  return new;
end $$;
revoke all on function public.ma_finding_dismissals_guard() from public, anon, authenticated;
create trigger ma_finding_dismissals_guard before insert or update on public.ma_finding_dismissals
  for each row execute function public.ma_finding_dismissals_guard();

-- Документ удалён — его отклонения снимаются: строка остаётся в журнале, но
-- ничего не отклоняет и не совпадёт с находкой уровня компании (п. 2).
create or replace function public.ma_documents_revoke_dismissals()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.ma_finding_dismissals set revoked_at = now()
   where document_id = old.id and revoked_at is null;
  return old;
end $$;
revoke all on function public.ma_documents_revoke_dismissals() from public, anon, authenticated;
create trigger ma_documents_revoke_dismissals before delete on public.ma_documents
  for each row execute function public.ma_documents_revoke_dismissals();

-- Журнал регистрации: автор и момент записи — от базы (хранится 10 лет).
create or replace function public.ma_registration_events_stamp()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.recorded_by := public.verified_uid();
    new.recorded_at := now();
  end if;
  return new;
end $$;
revoke all on function public.ma_registration_events_stamp() from public, anon, authenticated;
create trigger ma_registration_events_stamp before insert on public.ma_registration_events
  for each row execute function public.ma_registration_events_stamp();

-- Подтверждение регистрации — документ своей компании.
create or replace function public.ma_profiles_doc_guard()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if new.bnetza_confirmation_doc_id is not null and not exists (
       select 1 from public.ma_documents d
        where d.id = new.bnetza_confirmation_doc_id and d.organization_id = new.organization_id) then
    raise exception 'ma_document_other_company' using errcode = '23503';
  end if;
  return new;
end $$;
revoke all on function public.ma_profiles_doc_guard() from public, anon, authenticated;
create trigger ma_profiles_doc_guard before insert or update of bnetza_confirmation_doc_id on public.ma_company_profiles
  for each row execute function public.ma_profiles_doc_guard();

create index ma_documents_supersedes_idx on public.ma_documents (supersedes_id) where supersedes_id is not null;
create index ma_finding_dismissals_doc_idx on public.ma_finding_dismissals (document_id) where document_id is not null;

-- ═══ 6. Права строк: уровень компании, ключ `marktzugang` ══════════════════════

drop policy if exists "ma profiles select" on public.ma_company_profiles;
drop policy if exists "ma profiles write" on public.ma_company_profiles;
create policy "ma profiles select" on public.ma_company_profiles for select to authenticated
  using (organization_id in (select public.ma_read_company_ids()));
create policy "ma profiles write" on public.ma_company_profiles for all to authenticated
  using (organization_id in (select public.ma_edit_company_ids()))
  with check (organization_id in (select public.ma_edit_company_ids()) and organization_id = public.ma_company_of(organization_id));

drop policy if exists "ma documents select" on public.ma_documents;
drop policy if exists "ma documents write" on public.ma_documents;
-- Документ высокой чувствительности (Führungszeugnis, данные GF) — строкой видит
-- только админ головной (П8); остальным трекер показывает «есть / нет» через
-- сводку сервера, а не строку.
create policy "ma documents select" on public.ma_documents for select to authenticated
  using (organization_id in (select public.ma_read_company_ids())
         and (not restricted or organization_id in (select public.ma_restricted_company_ids())));
create policy "ma documents insert" on public.ma_documents for insert to authenticated
  with check (organization_id in (select public.ma_edit_company_ids())
              and (not restricted or organization_id in (select public.ma_restricted_company_ids())));
create policy "ma documents update" on public.ma_documents for update to authenticated
  using (organization_id in (select public.ma_edit_company_ids())
         and (not restricted or organization_id in (select public.ma_restricted_company_ids())))
  with check (organization_id in (select public.ma_edit_company_ids())
              and (not restricted or organization_id in (select public.ma_restricted_company_ids())));
-- Удаляет админ головной — или автор свою запись («отозвать своё», прогулка B3).
create policy "ma documents delete" on public.ma_documents for delete to authenticated
  using ((organization_id in (select public.ma_admin_company_ids()) and not restricted)
         or organization_id in (select public.ma_restricted_company_ids())
         or (organization_id in (select public.ma_edit_company_ids())
             and created_by = (select public.verified_uid()) and not restricted));

drop policy if exists "ma subcontractors select" on public.ma_subcontractors;
drop policy if exists "ma subcontractors write" on public.ma_subcontractors;
create policy "ma subcontractors select" on public.ma_subcontractors for select to authenticated
  using (organization_id in (select public.ma_read_company_ids()));
create policy "ma subcontractors write" on public.ma_subcontractors for all to authenticated
  using (organization_id in (select public.ma_edit_company_ids()))
  with check (organization_id in (select public.ma_edit_company_ids()));

alter table public.ma_upload_batches enable row level security;
create policy "ma batches select" on public.ma_upload_batches for select to authenticated
  using (organization_id in (select public.ma_read_company_ids()));
create policy "ma batches write" on public.ma_upload_batches for all to authenticated
  using (organization_id in (select public.ma_edit_company_ids()))
  with check (organization_id in (select public.ma_edit_company_ids()));

alter table public.ma_item_marks enable row level security;
create policy "ma marks select" on public.ma_item_marks for select to authenticated
  using (organization_id in (select public.ma_read_company_ids()));
create policy "ma marks insert" on public.ma_item_marks for insert to authenticated
  with check (organization_id in (select public.ma_edit_company_ids()));
-- Снять отметку — это update removed_at; удалять строку нельзя (история).
create policy "ma marks update" on public.ma_item_marks for update to authenticated
  using (organization_id in (select public.ma_edit_company_ids()))
  with check (organization_id in (select public.ma_edit_company_ids()));

alter table public.ma_finding_dismissals enable row level security;
create policy "ma dismissals select" on public.ma_finding_dismissals for select to authenticated
  using (organization_id in (select public.ma_read_company_ids())
         and (not document_restricted or organization_id in (select public.ma_restricted_company_ids())));
create policy "ma dismissals insert" on public.ma_finding_dismissals for insert to authenticated
  with check (organization_id in (select public.ma_edit_company_ids()));
create policy "ma dismissals update" on public.ma_finding_dismissals for update to authenticated
  using (organization_id in (select public.ma_edit_company_ids()))
  with check (organization_id in (select public.ma_edit_company_ids()));

-- Журнал регистрации: читать и дописывать; ни update, ни delete.
alter table public.ma_registration_events enable row level security;
create policy "ma registration events select" on public.ma_registration_events for select to authenticated
  using (organization_id in (select public.ma_read_company_ids()));
create policy "ma registration events insert" on public.ma_registration_events for insert to authenticated
  with check (organization_id in (select public.ma_edit_company_ids()));
revoke update, delete, truncate on public.ma_registration_events from authenticated;

alter table public.ma_directors enable row level security;
create policy "ma directors select" on public.ma_directors for select to authenticated
  using (organization_id in (select public.ma_read_company_ids()));
create policy "ma directors write" on public.ma_directors for all to authenticated
  using (organization_id in (select public.ma_edit_company_ids()))
  with check (organization_id in (select public.ma_edit_company_ids()));

-- Оборот — только админ головной организации (Р9).
alter table public.ma_turnover enable row level security;
create policy "ma turnover admin" on public.ma_turnover for all to authenticated
  using (organization_id in (select public.ma_admin_company_ids()))
  with check (organization_id in (select public.ma_admin_company_ids()));

revoke all on public.ma_upload_batches from anon;
revoke all on public.ma_item_marks from anon;
revoke all on public.ma_finding_dismissals from anon;
revoke all on public.ma_registration_events from anon;
revoke all on public.ma_directors from anon;
revoke all on public.ma_turnover from anon;

-- Пакет: путь, статус и итог распознавания пишет только сервер (QA этапа 3 —
-- «Повторить» и разрезка берут путь из строки пакета служебным ключом).
-- Клиенту остаётся вставить пакет ручной загрузки (свой файл в своей папке,
-- сразу «done») и отменить его.
revoke update, delete, truncate on public.ma_upload_batches from authenticated;
grant update (discarded_at) on public.ma_upload_batches to authenticated;
create or replace function public.ma_upload_batches_guard()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    -- Выброшенный пакет не возвращается; момент ставит база.
    if old.discarded_at is not null then
      raise exception 'ma_batch_discarded' using errcode = '42501';
    end if;
    if new.discarded_at is not null then new.discarded_at := now(); end if;
    return new;
  end if;
  new.status := 'done';
  new.result := '{}'::jsonb;
  new.created_by := public.verified_uid();
  new.created_at := now();
  if new.file_path is null or new.file_path like '%..%'
     or not (new.file_path like new.organization_id::text || '/pq/%'
             or new.file_path like new.organization_id::text || '/pq-restricted/%') then
    raise exception 'ma_restricted_path' using errcode = '42501';
  end if;
  -- Закрытая папка — только тому, кому закрытое открыто: иначе пакет сослался
  -- бы на чужой закрытый файл (migration-guard этапа 4, п. 4).
  if new.file_path like new.organization_id::text || '/pq-restricted/%'
     and new.organization_id not in (select public.ma_restricted_company_ids()) then
    raise exception 'ma_restricted_path' using errcode = '42501';
  end if;
  -- Путь чужого документа или пакета не берётся: отмена такого пакета стёрла
  -- бы чужой оригинал служебным ключом (QA 29.09, S1).
  if public.ma_path_in_use(new.organization_id, new.file_path) then
    raise exception 'ma_path_in_use' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.ma_upload_batches_guard() from public, anon, authenticated;
create trigger ma_upload_batches_guard before insert or update on public.ma_upload_batches
  for each row execute function public.ma_upload_batches_guard();

-- История решений: править можно только отметку снятия/отзыва; удалять — нельзя.
revoke update, delete, truncate on public.ma_item_marks from authenticated;
grant update (removed_at, removed_by) on public.ma_item_marks to authenticated;
revoke update, delete, truncate on public.ma_finding_dismissals from authenticated;
grant update (revoked_at, revoked_by) on public.ma_finding_dismissals to authenticated;

-- Смена organization_id — та же страж-функция, что у всех таблиц (194).
create trigger zzz_org_change_guard before update on public.ma_upload_batches
  for each row when (old.organization_id is distinct from new.organization_id) execute function public.guard_org_change();
create trigger zzz_org_change_guard before update on public.ma_item_marks
  for each row when (old.organization_id is distinct from new.organization_id) execute function public.guard_org_change();
create trigger zzz_org_change_guard before update on public.ma_finding_dismissals
  for each row when (old.organization_id is distinct from new.organization_id) execute function public.guard_org_change();
create trigger zzz_org_change_guard before update on public.ma_directors
  for each row when (old.organization_id is distinct from new.organization_id) execute function public.guard_org_change();
create trigger zzz_org_change_guard before update on public.ma_turnover
  for each row when (old.organization_id is distinct from new.organization_id) execute function public.guard_org_change();
create trigger zzz_org_change_guard before update on public.ma_registration_events
  for each row when (old.organization_id is distinct from new.organization_id) execute function public.guard_org_change();

-- ═══ 7. Хранилище: папки компании ═════════════════════════════════════════════

-- Общие правила «член организации читает/пишет свою папку» больше не про Marktzugang.
drop policy if exists "org members read their files" on storage.objects;
create policy "org members read their files" on storage.objects for select to authenticated
  using (
    bucket_id = any (array['vehicle-photos', 'damage-photos', 'documents', 'invoices'])
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.member_org_ids())
    and not (bucket_id = 'documents'
             and (storage.foldername(name))[2] = any (array['employee-docs', 'incidents', 'sick-notes', 'pq', 'pq-restricted']))
  );

drop policy if exists "org members upload their files" on storage.objects;
create policy "org members upload their files" on storage.objects for insert to authenticated
  with check (
    bucket_id = any (array['vehicle-photos', 'damage-photos', 'documents', 'invoices'])
    and (public.current_user_is_active_member_direct(public.try_cast_uuid((storage.foldername(name))[1]))
         or (public.is_platform_admin() and public.has_active_support_session(public.try_cast_uuid((storage.foldername(name))[1]))))
    and not (bucket_id = 'documents' and (storage.foldername(name))[2] = any (array['incidents', 'pq', 'pq-restricted']))
  );

create policy "marktzugang reads company files" on storage.objects for select to authenticated
  using (
    bucket_id = 'documents'
    and (
      ((storage.foldername(name))[2] = 'pq'
        and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.ma_read_company_ids()))
      or ((storage.foldername(name))[2] = 'pq-restricted'
        and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.ma_restricted_company_ids()))
    )
  );

create policy "marktzugang uploads company files" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'documents'
    and (
      ((storage.foldername(name))[2] = 'pq'
        and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.ma_edit_company_ids()))
      or ((storage.foldername(name))[2] = 'pq-restricted'
        and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.ma_restricted_company_ids()))
    )
  );

-- Удаление: общая политика админа организации — не про папки Marktzugang
-- (старые файлы депо админ депо удалил бы из реестра компании).
drop policy if exists "org admins delete their files" on storage.objects;
create policy "org admins delete their files" on storage.objects for delete to authenticated
  using (
    bucket_id = any (array['vehicle-photos', 'damage-photos', 'documents', 'invoices'])
    and public.current_user_is_org_admin(public.try_cast_uuid((storage.foldername(name))[1]))
    and not (bucket_id = 'documents' and (storage.foldername(name))[2] = any (array['sick-notes', 'pq', 'pq-restricted']))
  );
create policy "marktzugang admins delete company files" on storage.objects for delete to authenticated
  using (
    bucket_id = 'documents'
    and (
      ((storage.foldername(name))[2] = 'pq'
        and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.ma_admin_company_ids()))
      or ((storage.foldername(name))[2] = 'pq-restricted'
        and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.ma_restricted_company_ids()))
    )
  );

-- Файл документа высокой чувствительности, лежащий ещё в обычной папке
-- (перенесённые Führungszeugnis) — только админу головной, даже при праве на
-- папку. Проверка — определителем: под RLS вызывающего закрытая строка ему не
-- видна, и `not exists` пропустил бы файл (повторное ревью 28.09).
create or replace function public.ma_object_restricted_denied(p_name text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.ma_documents d
     where d.file_path = p_name and d.restricted
       and d.organization_id not in (select public.ma_restricted_company_ids()));
$$;
revoke all on function public.ma_object_restricted_denied(text) from public, anon;
grant execute on function public.ma_object_restricted_denied(text) to authenticated;
create index ma_documents_restricted_path_idx on public.ma_documents (file_path) where restricted;

create policy "marktzugang restricted files only admin" on storage.objects
  as restrictive
  for select to authenticated
  using (
    bucket_id <> 'documents'
    or (storage.foldername(name))[2] is distinct from 'pq'
    or not public.ma_object_restricted_denied(name)
  );

drop policy if exists "documents direct uploads need module edit" on storage.objects;
create policy "documents direct uploads need module edit" on storage.objects
  as restrictive
  for insert to authenticated
  with check (
    bucket_id <> 'documents'
    or case
      when (storage.foldername(name))[2] = 'insurance' then
        public.try_cast_uuid((storage.foldername(name))[1]) in (select public.edit_org_ids('insurance'))
      when (storage.foldername(name))[2] = 'pq' then
        public.try_cast_uuid((storage.foldername(name))[1]) in (select public.ma_edit_company_ids())
      when (storage.foldername(name))[2] = 'pq-restricted' then
        public.try_cast_uuid((storage.foldername(name))[1]) in (select public.ma_restricted_company_ids())
      when (storage.foldername(name))[2] = 'employees' then
        public.try_cast_uuid((storage.foldername(name))[1]) in (select public.edit_org_ids('fleet'))
        or public.try_cast_uuid((storage.foldername(name))[1]) in (select public.edit_org_ids('hr'))
      when public.try_cast_uuid((storage.foldername(name))[2]) is not null then
        public.try_cast_uuid((storage.foldername(name))[1]) in (select public.edit_org_ids('fleet'))
        or public.try_cast_uuid((storage.foldername(name))[1]) in (select public.edit_org_ids('maintenance'))
      else true
    end
  );

-- ═══ 8. Ассистент: витрина уровня компании, без высокой чувствительности ═════

create view ai.marktzugang as
select
  pr.bnetza_status,
  pr.bnetza_stammnummer,
  pr.bnetza_applied_on,
  pr.bnetza_registered_on,
  pr.bnetza_provisional_until,
  d.doc_type,
  d.instance_key,
  d.status,
  d.issued_on,
  d.valid_until,
  (d.valid_until - current_date) as days_left
from public.ma_documents d
left join public.ma_company_profiles pr on pr.organization_id = d.organization_id
where d.organization_id = public.ma_company_of(ai.require_org('marktzugang'))
  and not d.restricted;
grant select on ai.marktzugang to ai_reader;
-- Функцию внутри витрины исполняет вызывающий (ai_reader) — ему нужен EXECUTE.
grant execute on function public.ma_company_of(uuid) to ai_reader;


-- ═══ 9. Этап 4 — правила проверки (прогулка 29.09, спек § 11.8) ═══════════════

-- Имя фирмы по реестру — эталон для сверки адресата (C1/A5). Название
-- организации в KEPwise часто рабочее («GLS Pilot»): сверять с ним — шум на
-- каждом документе (п. 1). Пусто — правила имени молчат, в «не хватает данных».
-- Дополнительные Betriebsnummer — у площадок бывают свои (п. 5).
alter table public.ma_company_profiles
  add column legal_name text not null default '' check (length(legal_name) <= 200),
  add column extra_betriebsnummern text[] not null default '{}'
    check (array_position(extra_betriebsnummern, null) is null and cardinality(extra_betriebsnummern) <= 20
           and array_to_string(extra_betriebsnummern, ',') ~ '^([0-9]{8}(,[0-9]{8})*)?$');

-- Журнал ключевых данных фирмы (п. 3, 4): F5 «сообщи об изменении» и сверка
-- документов со значением, действовавшим на дату выдачи. Пишет только триггер;
-- первое заполнение (пусто → значение) изменением не считается.
create table public.ma_key_data_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  field text not null check (field in ('legal_name', 'address', 'hr_number', 'legal_form_code', 'betriebsnummer')),
  old_value text not null,
  new_value text not null,
  changed_by uuid references auth.users (id) on delete set null,
  changed_at timestamptz not null default now()
);
create index ma_key_data_events_org_idx on public.ma_key_data_events (organization_id, changed_at desc);
alter table public.ma_key_data_events enable row level security;
create policy "ma key data events select" on public.ma_key_data_events for select to authenticated
  using (organization_id in (select public.ma_read_company_ids()));
revoke all on public.ma_key_data_events from anon;
revoke insert, update, delete, truncate on public.ma_key_data_events from authenticated;
create trigger zzz_org_change_guard before update on public.ma_key_data_events
  for each row when (old.organization_id is distinct from new.organization_id) execute function public.guard_org_change();

create or replace function public.ma_key_data_note(p_org uuid, p_field text, p_old text, p_new text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  -- Пробелы по краям — не изменение. Первое заполнение (пусто → значение)
  -- тоже пишется: правка опечатки в первые сутки склеивается с ним в одно
  -- «пусто → верное», а не в ложное «изменение» (правила, consolidateKeyEvents).
  if btrim(coalesce(p_old, '')) = btrim(coalesce(p_new, '')) then return; end if;
  insert into public.ma_key_data_events (organization_id, field, old_value, new_value, changed_by)
  values (p_org, p_field, btrim(coalesce(p_old, '')), btrim(coalesce(p_new, '')), public.verified_uid());
end $$;
revoke all on function public.ma_key_data_note(uuid, text, text, text) from public, anon, authenticated;

create or replace function public.ma_profile_key_data_log()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.ma_key_data_note(new.organization_id, 'legal_name', old.legal_name, new.legal_name);
  perform public.ma_key_data_note(new.organization_id, 'address',
    concat_ws(' ', btrim(old.street), btrim(old.postal_code), btrim(old.city)),
    concat_ws(' ', btrim(new.street), btrim(new.postal_code), btrim(new.city)));
  perform public.ma_key_data_note(new.organization_id, 'hr_number', old.hr_number, new.hr_number);
  perform public.ma_key_data_note(new.organization_id, 'legal_form_code', old.legal_form_code, new.legal_form_code);
  perform public.ma_key_data_note(new.organization_id, 'betriebsnummer', old.betriebsnummer, new.betriebsnummer);
  return new;
end $$;
revoke all on function public.ma_profile_key_data_log() from public, anon, authenticated;
create trigger ma_profile_key_data_log
  after update of legal_name, street, postal_code, city, hr_number, legal_form_code, betriebsnummer
  on public.ma_company_profiles
  for each row execute function public.ma_profile_key_data_log();

-- Правило: блокирует ли (строка трекера красная) и кто отклоняет (п. 2).
-- editor — любой с правом записи; admin — админ головной без сеанса поддержки;
-- none — не отклоняется (баннеры).
alter table public.ma_rules
  add column blocking boolean not null default false,
  add column dismiss_by text not null default 'editor' check (dismiss_by in ('editor', 'admin', 'none'));
-- Красный — только подтверждённый негатив в самом документе (Р5): долги и
-- Schuldnerverzeichnis. A5 и G1 не блокируют (п. 12, 13).
update public.ma_rules set blocking = true, dismiss_by = 'admin' where code in ('R-D1', 'R-D7');
update public.ma_rules set dismiss_by = 'admin' where code in ('R-A5', 'R-C3');
update public.ma_rules set dismiss_by = 'none' where code in ('R-F1', 'R-F3', 'R-F7', 'R-E14');
-- A3 дублировал серый пункт Gemeinde трекера (п. 14) — выключено.
update public.ma_rules set enabled = false, note = note || ' — выключено: закрывает пункт трекера (этап 4, п. 14)' where code = 'R-A3';
-- E2: допуск и окно согласованного набора справок (п. 8).
-- Допуск — Elternzeit, длительное Krankengeld: взносов в этот момент нет, в
-- справке человека может не быть. `pgr_exclude` — кого по PGR не считать
-- (Minijob, kurzfristig, «не заявлен», только Unfallversicherung).
update public.ma_rules set params = '{"tolerance": 2, "window_days": 21, "pgr_exclude": ["000", "109", "110", "190"]}'::jsonb where code = 'R-E2';
-- F5 висит до «Сообщил»; окно — год от внесения изменения (QA этапа 4).
update public.ma_rules set params = '{"days": 365, "pq_workdays": 10}'::jsonb, severity = 'warning' where code = 'R-F5';



-- ═══ 10. Этап 5 — экспорт (прогулка и ответы владельца 29.09, спек § 12.6) ════

-- Оборот: текущий год — «seit 01.01. bis …»; у субподрядчика — одна сумма за год
-- (Umsätze v1.2); только админ без сеанса поддержки (провайдер оборот не видит).
alter table public.ma_turnover
  add column through_date date,
  add constraint ma_turnover_sub_single check (subcontractor_id is null or kep_eur is null);
drop policy if exists "ma turnover admin" on public.ma_turnover;
create policy "ma turnover admin" on public.ma_turnover for all to authenticated
  using (organization_id in (select public.ma_restricted_company_ids()))
  with check (organization_id in (select public.ma_restricted_company_ids()));

-- Численность прошлых лет вручную (владелец 29.09): у фирмы, заведённой в
-- KEPwise недавно, ушедших и прежних типов занятости в системе нет. Есть ручные
-- цифры года — печатаются они, с пометкой «manuell erfasst».
create table public.ma_headcount_manual (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  year int not null check (year between 2000 and 2100),
  category text not null check (category in
    ('vollzeit', 'teilzeit', 'voruebergehend', 'verliehen', 'minijob', 'andere', 'ueberlassen', 'gf')),
  total numeric(7, 1) not null check (total >= 0),
  -- Пусто — «в KEP» не вносили: печатается пустым, не нулём (QA этапа 5).
  kep numeric(7, 1) check (kep >= 0),
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (kep is null or kep <= total)
);
create unique index ma_headcount_manual_uniq on public.ma_headcount_manual (organization_id, year, category);
create trigger ma_headcount_manual_set_updated_at before update on public.ma_headcount_manual
  for each row execute function public.set_updated_at();
create trigger zzz_org_change_guard before update on public.ma_headcount_manual
  for each row when (old.organization_id is distinct from new.organization_id) execute function public.guard_org_change();
alter table public.ma_headcount_manual enable row level security;
create policy "ma headcount manual select" on public.ma_headcount_manual for select to authenticated
  using (organization_id in (select public.ma_read_company_ids()));
create policy "ma headcount manual write" on public.ma_headcount_manual for all to authenticated
  using (organization_id in (select public.ma_restricted_company_ids()))
  with check (organization_id in (select public.ma_restricted_company_ids()));
revoke all on public.ma_headcount_manual from anon;

-- Снимок выгрузки (ТЗ § 3.9.5, Р14): что именно отдано — цифры, документы с
-- sha-256 каждого вложенного файла, sha-256 выданного файла. Только
-- дописывание, пишет сервер служебным ключом после гарда. Оборот — отдельной
-- колонкой, которую `authenticated` не читает (сервер отдаёт её только админу).
create table public.ma_export_snapshots (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  kind text not null check (kind in
    ('bnetza_checklist', 'bnetza_file', 'pq_ausfuellhilfe', 'pq_package', 'pq_file', 'gls_package', 'gls_file')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  support_session boolean not null default false,
  includes_restricted boolean not null default false,
  includes_turnover boolean not null default false,
  figures jsonb not null default '{}'::jsonb,
  documents jsonb not null default '[]'::jsonb,
  file_name text not null default '',
  file_sha256 text not null check (file_sha256 ~ '^[0-9a-f]{64}$'),
  stored_path text,
  turnover jsonb
);
create index ma_export_snapshots_org_idx on public.ma_export_snapshots (organization_id, created_at desc);
create trigger zzz_org_change_guard before update on public.ma_export_snapshots
  for each row when (old.organization_id is distinct from new.organization_id) execute function public.guard_org_change();
alter table public.ma_export_snapshots enable row level security;
create policy "ma export snapshots select" on public.ma_export_snapshots for select to authenticated
  using (organization_id in (select public.ma_read_company_ids()));
revoke all on public.ma_export_snapshots from anon, authenticated;
grant select (id, organization_id, kind, created_by, created_at, support_session, includes_restricted,
              includes_turnover, figures, documents, file_name, file_sha256, stored_path)
  on public.ma_export_snapshots to authenticated;

-- Сгенерированные листы выгрузок (чек-лист BNetzA, Ausfüllhilfe с оборотом)
-- хранятся постоянно — в своём приватном бакете БЕЗ политик для пользователей:
-- в `documents` их читал бы любой член организации и платформа (общая политика
-- чтения), мимо права на оборот (security-guard этапа 5). Читает и подписывает
-- ссылку только сервер после гарда.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ma-exports', 'ma-exports', false, 10485760, array['application/pdf'])
on conflict (id) do nothing;

-- «Als eingereicht markiert»: какой снимок, когда и кому подан. Только
-- дописывание; автора и момент ставит база.
create table public.ma_export_submissions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  snapshot_id uuid not null references public.ma_export_snapshots (id) on delete cascade,
  submitted_on date not null,
  recipient text not null check (recipient in ('BNETZA', 'PQKEP', 'GLS', 'OTHER')),
  note text not null default '' check (length(note) <= 500),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  -- Ошибочная отметка не удаляется, а отменяется с причиной (QA этапа 5).
  revoked_at timestamptz,
  revoked_by uuid references auth.users (id) on delete set null,
  revoke_reason text not null default '' check (length(revoke_reason) <= 500)
);
create index ma_export_submissions_org_idx on public.ma_export_submissions (organization_id, created_at desc);
create trigger zzz_org_change_guard before update on public.ma_export_submissions
  for each row when (old.organization_id is distinct from new.organization_id) execute function public.guard_org_change();
create or replace function public.ma_export_submissions_guard()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from public.ma_export_snapshots s
                  where s.id = new.snapshot_id and s.organization_id = new.organization_id) then
    raise exception 'ma_snapshot_other_company' using errcode = '23503';
  end if;
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.created_by := public.verified_uid();
      new.created_at := now();
      new.revoked_at := null; new.revoked_by := null; new.revoke_reason := '';
    else
      if old.revoked_at is not null then
        raise exception 'ma_submission_already_revoked' using errcode = '42501';
      end if;
      if new.revoked_at is not null then
        new.revoked_at := now(); new.revoked_by := public.verified_uid();
      end if;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.ma_export_submissions_guard() from public, anon, authenticated;
create trigger ma_export_submissions_guard before insert or update on public.ma_export_submissions
  for each row execute function public.ma_export_submissions_guard();
alter table public.ma_export_submissions enable row level security;
create policy "ma export submissions select" on public.ma_export_submissions for select to authenticated
  using (organization_id in (select public.ma_read_company_ids()));
create policy "ma export submissions insert" on public.ma_export_submissions for insert to authenticated
  with check (organization_id in (select public.ma_edit_company_ids()));
revoke all on public.ma_export_submissions from anon;
revoke update, delete, truncate on public.ma_export_submissions from authenticated;
grant update (revoked_at, revoke_reason) on public.ma_export_submissions to authenticated;
create policy "ma export submissions revoke" on public.ma_export_submissions for update to authenticated
  using (organization_id in (select public.ma_edit_company_ids()))
  with check (organization_id in (select public.ma_edit_company_ids()));


-- ═══ 11. Этап 6 — рассылка напоминаний (спек § 13.7) ═══════════════════════════

-- Учёт рассылки: одно напоминание (ключ) на компанию — один раз. «Занять →
-- отправить → записать исход»: два прогона подряд не шлют дважды, а сбой
-- доставки (нет ключа Resend, отказ сервиса) не глушит напоминание навсегда.
-- Служебная таблица: пишет и читает только крон (служебный ключ), политик
-- для пользователей нет.
create table public.ma_reminder_sends (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  key text not null check (length(key) between 3 and 200),
  status text not null check (status in ('claimed', 'sent', 'suppressed', 'undelivered')),
  sent_on date not null,
  recipients uuid[] not null default '{}',
  channels jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index ma_reminder_sends_key_uniq on public.ma_reminder_sends (organization_id, key);
create index ma_reminder_sends_org_idx on public.ma_reminder_sends (organization_id, sent_on desc);
create trigger ma_reminder_sends_set_updated_at before update on public.ma_reminder_sends
  for each row execute function public.set_updated_at();
create trigger zzz_org_change_guard before update on public.ma_reminder_sends
  for each row when (old.organization_id is distinct from new.organization_id) execute function public.guard_org_change();
alter table public.ma_reminder_sends enable row level security;
-- Политик нет: сотрудник видит ноль строк (как у остальных служебных таблиц —
-- сторож qa:rls считает строки под сотрудником); писать не может никто, кроме крона.
revoke all on public.ma_reminder_sends from anon;
revoke insert, update, delete, truncate on public.ma_reminder_sends from authenticated;

commit;

-- Проверка (после применения):
-- select
--   (select count(*) from information_schema.tables where table_schema = 'public'
--     and table_name in ('ma_upload_batches','ma_item_marks','ma_finding_dismissals',
--                        'ma_registration_events','ma_directors','ma_turnover')) as new_tables,
--   (select count(*) from public.ma_documents d join public.organizations o on o.id = d.organization_id
--     where o.parent_id is not null) as docs_on_depots,
--   (select count(*) from public.ma_documents where doc_type not in (select code from public.ma_doc_types)) as unknown_types,
--   (select count(*) from public.ma_documents where status = 'needs_confirmation') as to_confirm,
--   (select count(*) from public.ma_company_profiles where bnetza_status = 'unknown') as status_unknown,
--   (select count(*) from pg_policies where policyname in
--     ('marktzugang reads company files','marktzugang uploads company files')) as storage_policies;
-- Ожидается: 6 | 0 | 0 | N | N | 2.
-- Этапы 3–4:
-- select
--   (select relrowsecurity from pg_class where oid = 'public.ma_key_data_events'::regclass) as events_rls,
--   (select prosecdef from pg_proc where proname = 'ma_profile_key_data_log') as key_log_definer,
--   (select count(*) from public.ma_rules where blocking) as blocking_rules,
--   (select count(*) from information_schema.columns where table_name = 'ma_company_profiles'
--     and column_name in ('legal_name', 'extra_betriebsnummern')) as profile_cols,
--   (select confdeltype from pg_constraint where conname = 'ma_finding_dismissals_document_fk') as dismissal_fk,
--   (select count(*) from pg_trigger where tgname in ('ma_upload_batches_guard', 'ma_documents_revoke_dismissals')) as new_triggers,
--   has_column_privilege('authenticated', 'public.ma_upload_batches', 'file_path', 'UPDATE') as batch_path_writable,
--   has_table_privilege('authenticated', 'public.ma_key_data_events', 'INSERT') as events_insertable;
-- Ожидается: t | t | 2 | 2 | n | 2 | f | f.

-- ── Предпроверка (выполнить на проде ДО 209 и показать владельцу) ─────────────
-- select o.id, o.parent_id, p.bnetza_status, p.bnetza_stammnummer, p.bnetza_provisional_until, p.updated_at
--   from ma_company_profiles p join organizations o on o.id = p.organization_id order by o.parent_id nulls first;
-- select d.organization_id, d.doc_type, d.state, count(*) from ma_documents d group by 1,2,3 order by 1,2;
-- select m.organization_id, m.user_id, m.module_access->>'compliance' from organization_members m
--   join organizations o on o.id = m.organization_id
--  where o.parent_id is not null and m.module_access->>'compliance' in ('view','edit') and m.is_active;
-- select doc_type, label from ma_documents where doc_type = 'krankenkasse_unbedenklichkeit';
