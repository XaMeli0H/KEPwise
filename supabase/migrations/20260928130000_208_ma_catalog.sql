-- supabase/migrations/20260928130000_208_ma_catalog.sql
-- 208. Marktzugang v2, шаг 2 из 4: общие справочники — типы документов, списки
--      требований (BNetzA / PQ-KEP / GLS), пункты списков, правила, кассы.
--
-- Зачем (ТЗ v2 § 2, § 3.2–3.3; спек § 7 П4, П13): требования меняются — PQ-KEP
-- поменял список 12.08.2026, PostG меняется с 2027. До 208 список жил в коде
-- (`NACHWEIS_RULES`, 14 пунктов) и один на всё: закон, сертификация и договор
-- смешивались в одно кольцо «готовности», отсюда ложные тревоги.
--
-- Решения:
--   * справочники ОБЩИЕ для всех фирм (как марки, 084): без organization_id,
--     читают все вошедшие, пишут только миграции. UI хоста для правки — позже;
--     до него любая правка — миграцией, чтобы облако, сид и тесты не расходились
--     (урок 13.09: check-ограничение жило только в облаке);
--   * СРОК ДЕЙСТВИЯ — В ПУНКТЕ СПИСКА, не только в типе: справка Finanzamt для
--     PQ-KEP — «ежегодно», для договора GLS — «раз в полгода». Сроки — в
--     МЕСЯЦАХ (справка кассы 02.07 действует до 02.10, а не 90 дней до 30.09);
--     в днях — только где закон считает днями;
--   * «не старше 3 месяцев на момент проверки» (Grundlagen PQ-KEP v7.4, 4.1) —
--     отдельная колонка `max_age_at_check_months`: считается к дате отправки в
--     PQ-KEP, не красит трекер (прогулка, M4);
--   * альтернативы — `group_code`: одна лицензия GüKG ИЛИ EU закрывает пункт;
--   * версии пунктов — `active_from/active_to`; пересечение версий одного
--     пункта запрещено триггером (без btree_gist — как fuel_prices, 151);
--   * правила (R-A1 … R-G2 из ТЗ § 6): логика — код с тестами, здесь —
--     включено/серьёзность/пороги/к каким спискам/ключ текста. Поменять порог
--     или выключить правило = строка, без релиза;
--   * общий срок временного разрешения BNetzA (31.03.2027, Vfg. 42/2026 Z. 5) —
--     параметр правила R-F7, а не поле каждой фирмы;
--   * Führungszeugnis Belegart O для BNetzA — НЕ тип документа: он идёт из
--     Bundesamt für Justiz прямо в BNetzA, храним только отметку «заказан».
--     «Führungszeugnis des Frachtführers» из листа GLS — тип с высокой
--     чувствительностью (решение владельца 28.09);
--   * кассы — справочник GKV-Spitzenverband на 28.09.2026 (93) + Minijob-Zentrale
--     + частная страховка. IKK Brandenburg und Berlin с 01.10.2026 — в IKK gesund
--     plus: запись остаётся (старые справки действуют), `merged_into` ведёт к
--     преемнику.
--
-- Правовая база — `docs/superpowers/specs/2026-09-28-marktzugang-v2-legal.md`.

begin;

-- ── Типы документов ──────────────────────────────────────────────────────────

create table public.ma_doc_types (
  code text primary key check (code ~ '^[A-Z0-9_]{2,40}$'),
  name_de text not null,                       -- запасное название, если ключа словаря ещё нет
  name_key text not null,                      -- ключ словаря (6 локалей)
  issuer_hint text not null default '',
  recognition_hints jsonb not null default '[]'::jsonb,
  validity_source text not null check (validity_source in ('issue_date', 'explicit_until', 'on_change')),
  default_max_age_months int check (default_max_age_months between 1 and 60),
  default_max_age_days int check (default_max_age_days between 1 and 1000),
  instance_kind text not null default 'none' check (instance_kind in ('none', 'insurer', 'director', 'gemeinde')),
  superseded_by text references public.ma_doc_types (code),
  sensitivity text not null default 'normal' check (sensitivity in ('normal', 'high')),
  extract_schema jsonb not null default '{}'::jsonb,
  sort_order int not null default 0,
  active_from date not null default date '2024-07-18',
  active_to date,
  check (active_to is null or active_to >= active_from)
);

-- ── Списки требований ────────────────────────────────────────────────────────

create table public.ma_lists (
  code text primary key check (code ~ '^[A-Z0-9_]{2,20}$'),
  name_de text not null,
  name_key text not null,
  version text not null,
  source_url text not null default '',
  is_statutory boolean not null default false, -- закон (штраф) — только BNETZA
  client_code text,                            -- договорный список: показывать, если заказчик фирмы такой
  sort_order int not null default 0,
  valid_from date not null,
  valid_to date,
  check (valid_to is null or valid_to >= valid_from)
);

create table public.ma_list_items (
  id uuid primary key default gen_random_uuid(),
  list_code text not null references public.ma_lists (code),
  doc_type text not null references public.ma_doc_types (code),
  group_code text,                             -- альтернативы: любой из группы закрывает пункт
  mandatory boolean not null default true,
  condition text check (condition in (
    'has_employees', 'no_employees', 'has_heavy_vehicles',
    'route_documents', 'route_license', 'legal_person', 'bnetza_filed'
  )),
  max_age_months int check (max_age_months between 1 and 60),
  max_age_days int check (max_age_days between 1 and 1000),
  max_age_at_check_months int check (max_age_at_check_months between 1 and 12),
  warn_days int not null default 30 check (warn_days between 0 and 365),
  sort_order int not null default 0,
  note_key text,
  active_from date not null,
  active_to date,
  check (active_to is null or active_to >= active_from),
  check (max_age_months is null or max_age_days is null)
);
create index ma_list_items_list_idx on public.ma_list_items (list_code, sort_order);

create or replace function public.ma_list_items_no_overlap()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if exists (
    select 1 from public.ma_list_items i
     where i.list_code = new.list_code and i.doc_type = new.doc_type
       and i.condition is not distinct from new.condition and i.id <> new.id
       and i.active_from <= coalesce(new.active_to, date '9999-12-31')
       and new.active_from <= coalesce(i.active_to, date '9999-12-31')
  ) then
    raise exception 'ma_list_items_overlap' using errcode = '23P01';
  end if;
  return new;
end $$;
revoke all on function public.ma_list_items_no_overlap() from public, anon, authenticated;
create trigger ma_list_items_no_overlap before insert or update on public.ma_list_items
  for each row execute function public.ma_list_items_no_overlap();

-- ── Правила проверки ─────────────────────────────────────────────────────────

create table public.ma_rules (
  code text primary key check (code ~ '^R-[A-G][0-9]{1,2}$'),
  enabled boolean not null default true,
  severity text not null check (severity in ('info', 'warning', 'critical')),
  lists text[] not null default '{}',          -- пусто = все списки
  params jsonb not null default '{}'::jsonb,
  message_key text not null,
  note text not null default ''                -- что проверяет — для людей, читающих базу
);

-- ── Кассы ────────────────────────────────────────────────────────────────────

create table public.health_insurers (
  code text primary key check (code ~ '^[A-Z0-9_]{2,40}$'),
  name text not null,
  kind text not null check (kind in ('aok', 'bkk', 'ikk', 'ersatzkasse', 'knappschaft', 'lkk', 'minijob', 'pkv')),
  aliases text[] not null default '{}',
  active_to date,                              -- последний день самостоятельной кассы
  merged_into text references public.health_insurers (code)
);

-- ── Доступ: читают все вошедшие, пишут только миграции ───────────────────────

alter table public.ma_doc_types enable row level security;
alter table public.ma_lists enable row level security;
alter table public.ma_list_items enable row level security;
alter table public.ma_rules enable row level security;
alter table public.health_insurers enable row level security;

create policy "ma doc types read" on public.ma_doc_types for select to authenticated using (true);
create policy "ma lists read" on public.ma_lists for select to authenticated using (true);
create policy "ma list items read" on public.ma_list_items for select to authenticated using (true);
create policy "ma rules read" on public.ma_rules for select to authenticated using (true);
create policy "health insurers read" on public.health_insurers for select to authenticated using (true);

revoke all on public.ma_doc_types from anon;
revoke insert, update, delete, truncate on public.ma_doc_types from authenticated;
revoke all on public.ma_lists from anon;
revoke insert, update, delete, truncate on public.ma_lists from authenticated;
revoke all on public.ma_list_items from anon;
revoke insert, update, delete, truncate on public.ma_list_items from authenticated;
revoke all on public.ma_rules from anon;
revoke insert, update, delete, truncate on public.ma_rules from authenticated;
revoke all on public.health_insurers from anon;
revoke insert, update, delete, truncate on public.health_insurers from authenticated;

-- ── Засев: типы ──────────────────────────────────────────────────────────────
-- (code, name_de, validity, months, days, instance, sensitivity, issuer, sort)

insert into public.ma_doc_types
  (code, name_de, name_key, validity_source, default_max_age_months, default_max_age_days, instance_kind, sensitivity, issuer_hint, sort_order)
select v.code, v.name_de, 'maType_' || v.code, v.validity, v.months, v.days, v.inst, v.sens, v.issuer, v.ord
from (values
  ('BNETZA_AV',         'Bestätigung Eintrag Anbieterverzeichnis / Antragsbestätigung BNetzA', 'on_change',      null, null, 'none',     'normal', 'Bundesnetzagentur', 10),
  ('BNETZA_36_OLD',     'Anzeige nach § 36 PostG (alt)',                                     'on_change',      null, null, 'none',     'normal', 'Bundesnetzagentur', 11),
  ('PQ_CERT',           'PQ-KEP-Bescheinigung',                                              'on_change',      null, null, 'none',     'normal', 'Zertifizierung Bau GmbH', 20),
  ('HRA',               'Handelsregisterauszug',                                             'issue_date',     12,   null, 'none',     'normal', 'Registergericht', 30),
  ('GEWERBE',           'Gewerbeanmeldung (Empfangsbescheinigung)',                          'on_change',      null, null, 'none',     'normal', 'Gewerbeamt', 31),
  ('IHK',               'IHK-Bescheinigung (Berufsregister)',                                'issue_date',     12,   null, 'none',     'normal', 'IHK', 32),
  ('EIGENERKL_PQ',      'Eigenerklärungen PQ-KEP',                                           'issue_date',     12,   null, 'none',     'normal', 'eigene Erklärung', 33),
  ('STEUER_FA',         'Bescheinigung in Steuersachen (Finanzamt)',                         'issue_date',     12,   null, 'none',     'normal', 'Finanzamt', 40),
  ('STEUER_FA_VERTRETER','Bescheinigung in Steuersachen — gesetzlicher Vertreter',           'issue_date',     12,   null, 'director', 'high',   'Finanzamt', 41),
  ('STEUER_GEMEINDE',   'Bescheinigung in Steuersachen (Gemeindesteueramt)',                 'issue_date',     12,   null, 'gemeinde', 'normal', 'Gemeinde / Stadtkasse', 42),
  ('UBB_BG_QUAL',       'Qualifizierte Unbedenklichkeitsbescheinigung BG (mit Lohnsummen)',  'explicit_until', 12,   null, 'none',     'normal', 'BG Verkehr', 50),
  ('UBB_BG_SIMPLE',     'Unbedenklichkeitsbescheinigung BG (einfach)',                       'issue_date',     6,    null, 'none',     'normal', 'BG Verkehr', 51),
  ('UB_KK',             'Unbedenklichkeitsbescheinigung Krankenkasse',                       'issue_date',     3,    null, 'insurer',  'normal', 'Krankenkasse / Minijob-Zentrale', 52),
  ('MITGLIED_KK_GF',    'Mitgliedsbescheinigung Krankenkasse (Geschäftsführer)',             'issue_date',     3,    null, 'director', 'high',   'Krankenkasse', 53),
  ('GZR',               'Auskunft aus dem Gewerbezentralregister',                           'issue_date',     12,   null, 'none',     'normal', 'Bundesamt für Justiz', 60),
  ('SCHULDNER',         'Auskunft aus dem Schuldnerverzeichnis',                             'issue_date',     null, 90,   'none',     'normal', 'Zentrales Vollstreckungsgericht', 61),
  ('STRAF_ERKL',        'Erklärung über anhängige Straf- und Ermittlungsverfahren',          'on_change',      null, null, 'none',     'high',   'eigene Erklärung', 62),
  ('FZ_FRACHTFUEHRER',  'Führungszeugnis des Frachtführers',                                 'issue_date',     12,   null, 'director', 'high',   'Bundesamt für Justiz', 63),
  ('GUEKG',             'Erlaubnis nach § 3 GüKG',                                           'explicit_until', null, null, 'none',     'normal', 'Verkehrsbehörde', 70),
  ('EU_LIZENZ',         'EU-Gemeinschaftslizenz',                                            'explicit_until', null, null, 'none',     'normal', 'Verkehrsbehörde', 71),
  ('BRIEFBOGEN',        'Briefbogen',                                                        'on_change',      null, null, 'none',     'normal', 'eigenes Dokument', 80),
  ('BONITAET',          'Bonitätsauskunft',                                                  'issue_date',     12,   null, 'none',     'normal', 'Auskunftei', 81),
  ('VORSTEUER',         'Vorsteuerabzugsberechtigung',                                       'on_change',      null, null, 'none',     'normal', 'Finanzamt', 82),
  ('BETRIEBSHAFTPFLICHT','Betriebshaftpflichtversicherung',                                  'explicit_until', null, null, 'none',     'normal', 'Versicherer', 90),
  ('VERKEHRSHAFTPFLICHT','Verkehrshaftungsversicherung',                                     'explicit_until', null, null, 'none',     'normal', 'Versicherer', 91),
  ('KFZ_HAFTPFLICHT',   'Kfz-Haftpflichtversicherung',                                       'explicit_until', null, null, 'none',     'normal', 'Versicherer', 92),
  ('OTHER',             'Sonstiges Dokument',                                                'on_change',      null, null, 'none',     'normal', '', 99)
) as v(code, name_de, validity, months, days, inst, sens, issuer, ord);

update public.ma_doc_types set superseded_by = 'BNETZA_AV' where code = 'BNETZA_36_OLD';

-- ── Засев: списки ────────────────────────────────────────────────────────────

insert into public.ma_lists (code, name_de, name_key, version, source_url, is_statutory, client_code, sort_order, valid_from) values
  ('BNETZA', 'Anbieterverzeichnis BNetzA (§ 4 PostG)', 'maList_BNETZA', 'PostG 2024 · Vfg. 42/2026',
   'https://www.bundesnetzagentur.de/DE/Fachthemen/Post/Anbieterverzeichnis/artikel.html', true, null, 1, date '2024-07-18'),
  ('PQKEP', 'Präqualifikation PQ-KEP', 'maList_PQKEP', 'Grundlagen 3.0.2_800_v7.4 (12.08.2026)',
   'https://pq-kep.de', false, null, 2, date '2026-08-12'),
  ('GLS', 'Unterlagen Auftraggeber GLS', 'maList_GLS', 'Unternehmer-Liste 2026 (14 Punkte)',
   '', false, 'GLS', 3, date '2026-09-14');

-- ── Засев: пункты ────────────────────────────────────────────────────────────
-- BNetzA: § 6 Abs. 2 PostG (вариант «документы») или § 6 Abs. 4 S. 1 (лицензия
-- GüKG/EU — тогда Abs. 2 и 3, в том числе Führungszeugnis, не нужны).
insert into public.ma_list_items
  (list_code, doc_type, group_code, mandatory, condition, max_age_months, max_age_days, max_age_at_check_months, warn_days, sort_order, active_from) values
  ('BNETZA', 'GUEKG',               'LICENSE', true,  'route_license',   null, null, null, 60, 10, date '2024-07-18'),
  ('BNETZA', 'EU_LIZENZ',           'LICENSE', true,  'route_license',   null, null, null, 60, 11, date '2024-07-18'),
  ('BNETZA', 'GEWERBE',             null,      true,  'route_documents', null, null, null, 30, 20, date '2024-07-18'),
  ('BNETZA', 'SCHULDNER',           null,      true,  'route_documents', null, 90,   null, 14, 21, date '2024-07-18'),
  ('BNETZA', 'STEUER_FA',           null,      true,  'route_documents', 12,   null, null, 30, 22, date '2024-07-18'),
  ('BNETZA', 'STEUER_GEMEINDE',     null,      true,  'route_documents', 12,   null, null, 30, 23, date '2024-07-18'),
  ('BNETZA', 'STEUER_FA_VERTRETER', null,      true,  'legal_person',    12,   null, null, 30, 24, date '2024-07-18'),
  ('BNETZA', 'STRAF_ERKL',          null,      true,  'route_documents', null, null, null, 30, 25, date '2024-07-18'),
  ('BNETZA', 'BNETZA_AV',           null,      false, 'bnetza_filed',    null, null, null, 30, 30, date '2024-07-18'),
-- PQ-KEP Grundlagen v7.4, 4.1. «¹» — не старше 3 месяцев на момент проверки.
  ('PQKEP',  'BNETZA_AV',           null,      true,  null,              null, null, null, 30, 10, date '2026-08-12'),
  ('PQKEP',  'HRA',                 null,      true,  null,              12,   null, 3,    30, 20, date '2026-08-12'),
  ('PQKEP',  'GEWERBE',             null,      true,  null,              null, null, null, 30, 30, date '2026-08-12'),
  ('PQKEP',  'IHK',                 null,      true,  null,              12,   null, 3,    30, 40, date '2026-08-12'),
  ('PQKEP',  'EIGENERKL_PQ',        null,      true,  null,              12,   null, 3,    30, 50, date '2026-08-12'),
  ('PQKEP',  'STEUER_FA',           null,      true,  null,              12,   null, 3,    30, 60, date '2026-08-12'),
  ('PQKEP',  'UBB_BG_QUAL',         null,      true,  null,              null, null, 3,    30, 70, date '2026-08-12'),
  ('PQKEP',  'GZR',                 null,      true,  null,              12,   null, 3,    30, 80, date '2026-08-12'),
  ('PQKEP',  'GUEKG',               'LICENSE', true,  'has_heavy_vehicles', null, null, null, 60, 90, date '2026-08-12'),
  ('PQKEP',  'EU_LIZENZ',           'LICENSE', true,  'has_heavy_vehicles', null, null, null, 60, 91, date '2026-08-12'),
  ('PQKEP',  'UB_KK',               null,      true,  'has_employees',   3,    null, 3,    21, 100, date '2026-08-12'),
  ('PQKEP',  'MITGLIED_KK_GF',      null,      true,  'no_employees',    3,    null, 3,    21, 101, date '2026-08-12'),
-- GLS: 14 пунктов листа «Dokument / Unterlagen — Unternehmer» (решение 14.09),
-- циклы — как в листе до v2.
  ('GLS',    'BRIEFBOGEN',          null,      true,  null,              null, null, null, 30, 10, date '2026-09-14'),
  ('GLS',    'GEWERBE',             null,      true,  null,              null, null, null, 30, 20, date '2026-09-14'),
  ('GLS',    'BONITAET',            null,      true,  null,              12,   null, null, 30, 30, date '2026-09-14'),
  ('GLS',    'BNETZA_AV',           null,      true,  'bnetza_filed',    null, null, null, 30, 40, date '2026-09-14'),
  ('GLS',    'EU_LIZENZ',           'LICENSE', true,  'has_heavy_vehicles', null, null, null, 60, 50, date '2026-09-14'),
  ('GLS',    'GUEKG',               'LICENSE', true,  'has_heavy_vehicles', null, null, null, 60, 51, date '2026-09-14'),
  ('GLS',    'HRA',                 null,      true,  null,              6,    null, null, 30, 60, date '2026-09-14'),
  ('GLS',    'GZR',                 null,      true,  null,              12,   null, null, 30, 70, date '2026-09-14'),
  ('GLS',    'FZ_FRACHTFUEHRER',    null,      true,  null,              12,   null, null, 30, 80, date '2026-09-14'),
  ('GLS',    'VORSTEUER',           null,      true,  null,              null, null, null, 30, 90, date '2026-09-14'),
  ('GLS',    'UBB_BG_QUAL',         null,      true,  null,              6,    null, null, 30, 100, date '2026-09-14'),
  ('GLS',    'IHK',                 null,      true,  null,              12,   null, null, 30, 110, date '2026-09-14'),
  ('GLS',    'PQ_CERT',             null,      true,  null,              null, null, null, 60, 120, date '2026-09-14'),
  ('GLS',    'STEUER_FA',           null,      true,  null,              6,    null, null, 30, 130, date '2026-09-14'),
  ('GLS',    'UB_KK',               null,      true,  'has_employees',   6,    null, null, 30, 140, date '2026-09-14');

-- ── Засев: правила (ТЗ § 6) ──────────────────────────────────────────────────

insert into public.ma_rules (code, enabled, severity, lists, params, message_key, note) values
  ('R-A1', true,  'warning',  '{BNETZA,PQKEP}', '{"transition_end":"2026-08-19"}', 'maRule_A1', 'старая Anzeige § 36 не засчитывается'),
  ('R-A2', true,  'warning',  '{PQKEP,GLS}',    '{}', 'maRule_A2', 'простая UBB BG вместо квалифицированной'),
  ('R-A3', true,  'warning',  '{BNETZA}',       '{}', 'maRule_A3', 'есть Finanzamt, нет Gemeindesteueramt'),
  ('R-A4', true,  'info',     '{}',             '{}', 'maRule_A4', 'тип не распознан'),
  ('R-A5', true,  'critical', '{}',             '{}', 'maRule_A5', 'документ выдан другой фирме'),
  ('R-B1', true,  'critical', '{}',             '{}', 'maRule_B1', 'старше срока пункта'),
  ('R-B2', true,  'warning',  '{}',             '{"warn_days":30}', 'maRule_B2', 'истекает скоро'),
  ('R-B3', true,  'critical', '{}',             '{}', 'maRule_B3', 'прошла явная дата gültig bis'),
  ('R-B4', true,  'warning',  '{}',             '{"warn_days":21}', 'maRule_B4', 'справки касс — напоминать за 21 день'),
  ('R-B5', true,  'info',     '{PQKEP}',        '{"months":12}', 'maRule_B5', 'Eigenerklärung старше 12 месяцев'),
  ('R-C1', true,  'warning',  '{}',             '{}', 'maRule_C1', 'имя фирмы отличается'),
  ('R-C2', true,  'warning',  '{}',             '{}', 'maRule_C2', 'адрес отличается'),
  ('R-C3', true,  'critical', '{}',             '{}', 'maRule_C3', 'Betriebsnummer не совпадает'),
  ('R-C4', true,  'warning',  '{}',             '{}', 'maRule_C4', 'HRB не совпадает'),
  ('R-C5', true,  'warning',  '{}',             '{}', 'maRule_C5', 'правовая форма отличается'),
  ('R-D1', true,  'critical', '{}',             '{}', 'maRule_D1', 'налоговые долги'),
  ('R-D2', true,  'warning',  '{}',             '{}', 'maRule_D2', 'платежи/декларации überwiegend verspätet'),
  ('R-D3', true,  'warning',  '{}',             '{}', 'maRule_D3', 'штрафы/производства за 36 мес'),
  ('R-D4', true,  'warning',  '{PQKEP}',        '{}', 'maRule_D4', 'не все 4 вида налогов (USt, LSt, GewSt, ESt/KSt)'),
  ('R-D5', true,  'warning',  '{}',             '{}', 'maRule_D5', 'касса: взносы не отмечены как уплаченные'),
  ('R-D6', true,  'warning',  '{}',             '{}', 'maRule_D6', 'Gewerbezentralregister: есть записи'),
  ('R-D7', true,  'critical', '{BNETZA}',       '{}', 'maRule_D7', 'Schuldnerverzeichnis: есть записи'),
  ('R-D8', true,  'info',     '{}',             '{}', 'maRule_D8', 'nur gültig im Original'),
  ('R-E1', true,  'info',     '{}',             '{}', 'maRule_E1', 'документа нет — серым'),
  ('R-E2', true,  'warning',  '{PQKEP,GLS}',    '{"tolerance":0}', 'maRule_E2', 'сумма по справкам касс ≠ численности на дату'),
  ('R-E3', true,  'warning',  '{PQKEP,GLS}',    '{}', 'maRule_E3', 'нет справки кассы, где есть сотрудники'),
  ('R-E4', true,  'info',     '{PQKEP,GLS}',    '{}', 'maRule_E4', 'справка кассы без сотрудников в приложении'),
  ('R-E5', true,  'warning',  '{BNETZA,PQKEP,GLS}', '{"heavy_kg":3500}', 'maRule_E5', 'ТС >3,5 т без лицензии'),
  ('R-E6', true,  'info',     '{}',             '{}', 'maRule_E6', 'дубликат'),
  ('R-E7', true,  'info',     '{}',             '{}', 'maRule_E7', 'новая версия заменяет старую'),
  ('R-E8', true,  'warning',  '{PQKEP,GLS}',    '{}', 'maRule_E8', 'есть Minijobber, нет справки Minijob-Zentrale'),
  ('R-E9', true,  'info',     '{PQKEP,GLS}',    '{}', 'maRule_E9', 'число в справке кассы ≠ людям этой кассы'),
  ('R-E10', true, 'warning',  '{BNETZA}',       '{}', 'maRule_E10', 'GF в HRA ≠ GF в приложении'),
  ('R-E11', false,'critical', '{}',             '{}', 'maRule_E11', 'Mindestlohn — вне рамок v2 (зарплат нет)'),
  ('R-E12', true, 'warning',  '{BNETZA}',       '{}', 'maRule_E12', 'справка Gemeinde от каждой общины площадок'),
  ('R-E13', true, 'info',     '{PQKEP,GLS}',    '{}', 'maRule_E13', 'субподрядчик без PQ-KEP-номера'),
  ('R-E14', true, 'info',     '{}',             '{}', 'maRule_E14', 'не хватает данных в модулях'),
  ('R-F1', true,  'warning',  '{PQKEP}',        '{}', 'maRule_F1', 'сначала BNetzA'),
  ('R-F2', true,  'warning',  '{BNETZA}',       '{"weeks":4}', 'maRule_F2', 'подал > 4 недель без подтверждения'),
  ('R-F3', true,  'critical', '{BNETZA}',       '{"fine_eur":500000}', 'maRule_F3', 'клиент сам отметил «не подавал»'),
  ('R-F4', true,  'warning',  '{BNETZA}',       '{}', 'maRule_F4', 'Führungszeugnis не заказан для GF'),
  ('R-F5', true,  'info',     '{BNETZA,PQKEP}', '{"pq_workdays":10}', 'maRule_F5', 'изменились данные фирмы'),
  ('R-F6', true,  'info',     '{BNETZA}',       '{}', 'maRule_F6', 'ELSTER/BundID не готов'),
  ('R-F7', true,  'critical', '{BNETZA}',       '{"provisional_until":"2027-03-31"}', 'maRule_F7', 'временное разрешение (Vfg. 42/2026) — общий срок'),
  ('R-F8', true,  'warning',  '{BNETZA}',       '{}', 'maRule_F8', 'заявка принята — сообщить заказчика в BNetzA (Vfg. 42/2026 Z. 2)'),
  ('R-G1', true,  'warning',  '{}',             '{}', 'maRule_G1', 'нечитаемое фото'),
  ('R-G2', true,  'info',     '{}',             '{"min_confidence":0.8}', 'maRule_G2', 'низкая уверенность распознавания');

-- ── Засев: кассы (GKV-Spitzenverband, 28.09.2026) ────────────────────────────

insert into public.health_insurers (code, name, kind, aliases, active_to, merged_into) values
  ('AOK_BADEN_WUERTTEMBERG', 'AOK Baden-Württemberg', 'aok', array['AOK BW', 'AOK Baden-Wuerttemberg', 'AOK Baden-Württemberg – Die Gesundheitskasse']::text[], null, null),
  ('AOK_BAYERN', 'AOK Bayern – Die Gesundheitskasse', 'aok', array['AOK Bayern', 'AOK BY']::text[], null, null),
  ('AOK_BREMEN_BREMERHAVEN', 'AOK Bremen/Bremerhaven', 'aok', array['AOK Bremen', 'AOK Bremen / Bremerhaven', 'AOK HB']::text[], null, null),
  ('AOK_HESSEN', 'AOK – Die Gesundheitskasse in Hessen', 'aok', array['AOK Hessen', 'AOK HE']::text[], null, null),
  ('AOK_NIEDERSACHSEN', 'AOK – Die Gesundheitskasse für Niedersachsen', 'aok', array['AOK Niedersachsen', 'AOKN', 'AOK NDS']::text[], null, null),
  ('AOK_NORDOST', 'AOK Nordost – Die Gesundheitskasse', 'aok', array['AOK Nordost', 'AOK NO', 'AOK Berlin', 'AOK Brandenburg', 'AOK Mecklenburg-Vorpommern']::text[], null, null),
  ('AOK_NORDWEST', 'AOK NordWest – Die Gesundheitskasse', 'aok', array['AOK NordWest', 'AOK Nord-West', 'AOK NW', 'AOK Westfalen-Lippe', 'AOK Schleswig-Holstein']::text[], null, null),
  ('AOK_PLUS', 'AOK PLUS – Die Gesundheitskasse für Sachsen und Thüringen', 'aok', array['AOK PLUS', 'AOK Plus', 'AOK Sachsen', 'AOK Thüringen']::text[], null, null),
  ('AOK_RHEINLAND_HAMBURG', 'AOK Rheinland/Hamburg – Die Gesundheitskasse', 'aok', array['AOK Rheinland/Hamburg', 'AOK Rheinland Hamburg', 'AOK Rheinland', 'AOK Hamburg', 'AOK RH']::text[], null, null),
  ('AOK_RHEINLAND_PFALZ_SAARLAND', 'AOK Rheinland-Pfalz/Saarland – Die Gesundheitskasse', 'aok', array['AOK Rheinland-Pfalz/Saarland', 'AOK RPS', 'AOK Rheinland-Pfalz', 'AOK Saarland']::text[], null, null),
  ('AOK_SACHSEN_ANHALT', 'AOK Sachsen-Anhalt – Die Gesundheitskasse', 'aok', array['AOK Sachsen-Anhalt', 'AOK SAN', 'AOK LSA']::text[], null, null),
  ('TK', 'Techniker Krankenkasse', 'ersatzkasse', array['TK', 'Techniker']::text[], null, null),
  ('BARMER', 'BARMER', 'ersatzkasse', array['Barmer', 'BARMER GEK', 'Barmer Ersatzkasse']::text[], null, null),
  ('DAK', 'DAK-Gesundheit', 'ersatzkasse', array['DAK', 'DAK Gesundheit', 'Deutsche Angestellten-Krankenkasse']::text[], null, null),
  ('KKH', 'KKH Kaufmännische Krankenkasse', 'ersatzkasse', array['KKH', 'Kaufmännische Krankenkasse', 'Kaufmännische Krankenkasse - KKH', 'KKH-Allianz']::text[], null, null),
  ('HKK', 'hkk Krankenkasse', 'ersatzkasse', array['hkk', 'HKK', 'Handelskrankenkasse', 'Handelskrankenkasse (hkk)']::text[], null, null),
  ('HEK', 'HEK – Hanseatische Krankenkasse', 'ersatzkasse', array['HEK', 'Hanseatische Krankenkasse']::text[], null, null),
  ('KNAPPSCHAFT', 'KNAPPSCHAFT', 'knappschaft', array['Knappschaft', 'Deutsche Rentenversicherung Knappschaft-Bahn-See', 'DRV KBS', 'KBS']::text[], null, null),
  ('SVLFG', 'Sozialversicherung für Landwirtschaft, Forsten und Gartenbau (SVLFG)', 'lkk', array['SVLFG', 'LKK', 'Landwirtschaftliche Krankenkasse']::text[], null, null),
  ('IKK_CLASSIC', 'IKK classic', 'ikk', array['IKK classic', 'IKK Classic']::text[], null, null),
  ('IKK_GESUND_PLUS', 'IKK gesund plus', 'ikk', array['IKK gesund plus', 'IKK Gesund Plus', 'IKK gesundplus']::text[], null, null),
  ('IKK_SUEDWEST', 'IKK Südwest', 'ikk', array['IKK Südwest', 'IKK Suedwest', 'IKK SW']::text[], null, null),
  ('IKK_INNOVATIONSKASSE', 'IKK – Die Innovationskasse', 'ikk', array['IKK Die Innovationskasse', 'Die Innovationskasse', 'IKK Nord', 'IKK Nord Die Innovationskasse']::text[], null, null),
  ('IKK_BRANDENBURG_BERLIN', 'IKK Brandenburg und Berlin', 'ikk', array['IKK BB', 'IKK Brandenburg und Berlin', 'Innungskrankenkasse Brandenburg und Berlin']::text[], '2026-09-30', 'IKK_GESUND_PLUS'),
  ('AUDI_BKK', 'Audi BKK', 'bkk', array['Audi BKK']::text[], null, null),
  ('BAHN_BKK', 'BAHN-BKK', 'bkk', array['Bahn BKK', 'BAHN BKK']::text[], null, null),
  ('BERGISCHE_KRANKENKASSE', 'BERGISCHE KRANKENKASSE', 'bkk', array['Bergische Krankenkasse', 'Bergische BKK']::text[], null, null),
  ('BERTELSMANN_BKK', 'Bertelsmann BKK', 'bkk', array['Bertelsmann BKK']::text[], null, null),
  ('BKK_PFAFF', 'BKK PFAFF', 'bkk', array['BKK Pfaff', 'Betriebskrankenkasse der G.M. Pfaff AG']::text[], null, null),
  ('BKK_EWE', 'BKK EWE', 'bkk', array['BKK EWE', 'Betriebskrankenkasse EWE']::text[], null, null),
  ('BKK_MIELE', 'BKK Miele', 'bkk', array['BKK Miele', 'Betriebskrankenkasse Miele']::text[], null, null),
  ('MOBIL_KRANKENKASSE', 'Mobil Krankenkasse', 'bkk', array['Mobil Krankenkasse', 'BKK Mobil Oil', 'Mobil BKK', 'Betriebskrankenkasse Mobil']::text[], null, null),
  ('BKK_PWC', 'BKK PricewaterhouseCoopers', 'bkk', array['BKK PwC', 'PwC BKK', 'Betriebskrankenkasse PricewaterhouseCoopers']::text[], null, null),
  ('BKK_TECHNOFORM', 'BKK Technoform', 'bkk', array['BKK Technoform', 'Betriebskrankenkasse Technoform']::text[], null, null),
  ('BIG_DIREKT', 'BIG direkt gesund', 'bkk', array['BIG', 'BIG direkt', 'BIG direkt gesund']::text[], null, null),
  ('BKK_AKZO_NOBEL_BAYERN', 'BKK Akzo Nobel Bayern', 'bkk', array['BKK Akzo Nobel', 'BKK Akzo']::text[], null, null),
  ('BKK_BRAUN_AESCULAP', 'BKK B. Braun Aesculap', 'bkk', array['BKK B. Braun', 'BKK Braun Aesculap', 'BKK BBA']::text[], null, null),
  ('BKK_DEUTSCHE_BANK', 'BKK Deutsche Bank AG', 'bkk', array['BKK Deutsche Bank']::text[], null, null),
  ('BKK_DIAKONIE', 'BKK Diakonie', 'bkk', array['BKK Diakonie']::text[], null, null),
  ('BKK_EUREGIO', 'BKK EUREGIO', 'bkk', array['BKK Euregio']::text[], null, null),
  ('BKK_EVM', 'BKK evm', 'bkk', array['BKK evm', 'BKK EVM']::text[], null, null),
  ('BKK_EXKLUSIV', 'BKK exklusiv', 'bkk', array['BKK exklusiv', 'BKK Exklusiv']::text[], null, null),
  ('BKK_FABER_CASTELL', 'BKK Faber-Castell & Partner', 'bkk', array['BKK Faber-Castell', 'BKK Faber Castell']::text[], null, null),
  ('BKK_FIRMUS', 'BKK firmus', 'bkk', array['BKK firmus', 'BKK Firmus']::text[], null, null),
  ('BKK_FREUDENBERG', 'BKK Freudenberg', 'bkk', array['BKK Freudenberg']::text[], null, null),
  ('BKK_GILDEMEISTER_SEIDENSTICKER', 'BKK GILDEMEISTER SEIDENSTICKER', 'bkk', array['BKK Gildemeister Seidensticker', 'BKK GS']::text[], null, null),
  ('BKK_GROZ_BECKERT', 'BKK Groz-Beckert', 'bkk', array['BKK Groz-Beckert', 'BKK Groz Beckert']::text[], null, null),
  ('BKK_HERKULES', 'BKK Herkules', 'bkk', array['BKK Herkules']::text[], null, null),
  ('BKK_LINDE', 'BKK Linde', 'bkk', array['BKK Linde']::text[], null, null),
  ('BKK_MAHLE', 'BKK MAHLE', 'bkk', array['BKK Mahle']::text[], null, null),
  ('BKK_MELITTA_HMR', 'bkk melitta hmr', 'bkk', array['BKK Melitta HMR', 'BKK Melitta', 'BKK BPW']::text[], null, null),
  ('MKK', 'BKK mkk – meine krankenkasse', 'bkk', array['mkk', 'MKK', 'meine krankenkasse', 'BKK mkk', 'BKK Berlin', 'BKK VBU']::text[], null, null),
  ('BKK_MTU', 'BKK MTU', 'bkk', array['BKK MTU', 'BKK MTU Friedrichshafen']::text[], null, null),
  ('BKK_PFALZ', 'BKK Pfalz', 'bkk', array['BKK Pfalz']::text[], null, null),
  ('BKK_PROVITA', 'BKK ProVita', 'bkk', array['BKK ProVita', 'BKK Provita']::text[], null, null),
  ('BKK_PUBLIC', 'BKK Public', 'bkk', array['BKK Public']::text[], null, null),
  ('BKK_RIEKER_RICOSTA_WEISSER', 'BKK Rieker.RICOSTA.Weisser', 'bkk', array['BKK Rieker', 'BKK RRW', 'BKK Rieker-RICOSTA-Weisser']::text[], null, null),
  ('BKK_SALZGITTER', 'BKK Salzgitter', 'bkk', array['BKK Salzgitter']::text[], null, null),
  ('BKK_SCHEUFELEN', 'BKK Scheufelen', 'bkk', array['BKK Scheufelen']::text[], null, null),
  ('BKK_SBH', 'BKK Schwarzwald-Baar-Heuberg', 'bkk', array['BKK SBH', 'BKK Schwarzwald Baar Heuberg']::text[], null, null),
  ('BKK_VDN', 'BKK VDN', 'bkk', array['BKK VDN']::text[], null, null),
  ('BKK_VERBUNDPLUS', 'BKK VerbundPlus', 'bkk', array['BKK VerbundPlus', 'BKK Verbund Plus']::text[], null, null),
  ('BKK_WERRA_MEISSNER', 'BKK Werra-Meissner', 'bkk', array['BKK WERRA-MEISSNER', 'BKK Werra Meissner']::text[], null, null),
  ('BKK_WIRTSCHAFT_FINANZEN', 'BKK Wirtschaft & Finanzen', 'bkk', array['BKK WIRTSCHAFT UND FINANZEN', 'BKK W&F', 'BKK WuF']::text[], null, null),
  ('BKK_DUERKOPP_ADLER', 'BKK DürkoppAdler', 'bkk', array['BKK Dürkopp Adler', 'BKK DuerkoppAdler', 'BKK_DürkoppAdler']::text[], null, null),
  ('BKK24', 'BKK24', 'bkk', array['BKK 24']::text[], null, null),
  ('BKK_WUERTH', 'BKK Würth', 'bkk', array['BKK-Würth', 'BKK Wuerth']::text[], null, null),
  ('BMW_BKK', 'BMW BKK', 'bkk', array['BMW BKK']::text[], null, null),
  ('BOSCH_BKK', 'Bosch BKK', 'bkk', array['Bosch BKK']::text[], null, null),
  ('CONTINENTALE_BKK', 'Continentale Betriebskrankenkasse', 'bkk', array['Continentale BKK']::text[], null, null),
  ('DEBEKA_BKK', 'Debeka BKK', 'bkk', array['Debeka BKK']::text[], null, null),
  ('ENERGIE_BKK', 'energie-BKK', 'bkk', array['energie BKK', 'Energie-BKK', 'energie-Betriebskrankenkasse']::text[], null, null),
  ('EY_BKK', 'EY Betriebskrankenkasse', 'bkk', array['EY BKK', 'Ernst & Young BKK']::text[], null, null),
  ('HEIMAT_KRANKENKASSE', 'Heimat Krankenkasse', 'bkk', array['Heimat Krankenkasse', 'Heimat BKK']::text[], null, null),
  ('KARL_MAYER_BKK', 'KARL MAYER BKK', 'bkk', array['Karl Mayer BKK']::text[], null, null),
  ('KOENIG_BAUER_BKK', 'Koenig & Bauer BKK', 'bkk', array['Koenig & Bauer BKK', 'KBA BKK', 'BKK Koenig & Bauer']::text[], null, null),
  ('KRONES_BKK', 'Krones BKK', 'bkk', array['Krones Betriebskrankenkasse', 'BKK Krones']::text[], null, null),
  ('MERCEDES_BENZ_BKK', 'Mercedes-Benz BKK', 'bkk', array['Mercedes BKK', 'Daimler BKK', 'BKK Daimler']::text[], null, null),
  ('MERCK_BKK', 'Merck BKK', 'bkk', array['Merck BKK']::text[], null, null),
  ('MHPLUS', 'mhplus Krankenkasse', 'bkk', array['mhplus', 'mhplus BKK', 'mhplus Betriebskrankenkasse', 'BKK Textilgruppe Hof']::text[], null, null),
  ('NOVITAS_BKK', 'novitas bkk', 'bkk', array['novitas', 'Novitas BKK']::text[], null, null),
  ('PRONOVA_BKK', 'pronova BKK', 'bkk', array['Pronova BKK', 'pronova']::text[], null, null),
  ('RV_BKK', 'R+V Betriebskrankenkasse', 'bkk', array['R+V BKK', 'RV BKK']::text[], null, null),
  ('SALUS_BKK', 'Salus BKK', 'bkk', array['Salus BKK', 'Salus']::text[], null, null),
  ('SECURVITA_BKK', 'SECURVITA Krankenkasse', 'bkk', array['SECURVITA BKK', 'Securvita', 'Securvita BKK']::text[], null, null),
  ('SBK', 'SBK Siemens-Betriebskrankenkasse', 'bkk', array['SBK', 'Siemens BKK', 'Siemens-Betriebskrankenkasse (SBK)', 'BKK Voralb']::text[], null, null),
  ('SKD_BKK', 'SKD BKK', 'bkk', array['SKD BKK']::text[], null, null),
  ('SUEDZUCKER_BKK', 'Südzucker BKK', 'bkk', array['Suedzucker BKK', 'BKK Südzucker']::text[], null, null),
  ('TUI_BKK', 'TUI BKK', 'bkk', array['TUI BKK']::text[], null, null),
  ('VIACTIV', 'VIACTIV Krankenkasse', 'bkk', array['VIACTIV', 'Viactiv', 'Viactiv BKK']::text[], null, null),
  ('VIVIDA_BKK', 'vivida bkk', 'bkk', array['vivida', 'Vivida BKK']::text[], null, null),
  ('WMF_BKK', 'WMF BKK', 'bkk', array['WMF BKK', 'WMF Betriebskrankenkasse']::text[], null, null),
  ('ZF_BKK', 'ZF BKK', 'bkk', array['ZF BKK', 'BKK ZF & Partner']::text[], null, null),
  ('MINIJOB', 'Minijob-Zentrale (Knappschaft-Bahn-See)', 'minijob', array['Minijob-Zentrale', 'Minijobzentrale', 'Minijob', 'DRV Knappschaft-Bahn-See Minijob-Zentrale']::text[], null, null),
  ('PKV', 'Private Krankenversicherung', 'pkv', array['PKV', 'privat versichert', 'privat', 'private Krankenkasse']::text[], null, null);

-- Один разборщик кассы для документов (209), формы, импорта и сида (210) —
-- прогулка M10:
-- точное название или псевдоним без учёта регистра; «AOK» без региона — нет.
create or replace function public.ma_match_insurer(p_text text)
returns text language sql stable set search_path = public, pg_temp as $$
  select h.code from public.health_insurers h
   where btrim(coalesce(p_text, '')) <> ''
     and (lower(h.name) = lower(btrim(p_text))
          or lower(btrim(p_text)) = any (select lower(a) from unnest(h.aliases) a))
   order by h.code limit 1;
$$;
grant execute on function public.ma_match_insurer(text) to authenticated;

commit;

-- Проверка (после применения):
-- select
--   (select count(*) from public.ma_doc_types) as types,
--   (select count(*) from public.ma_lists) as lists,
--   (select count(*) from public.ma_list_items where list_code = 'PQKEP') as pq_items,
--   (select count(*) from public.ma_list_items where list_code = 'GLS') as gls_items,
--   (select count(*) from public.ma_rules) as rules,
--   (select count(*) from public.health_insurers) as insurers;
-- Ожидается: 27 | 3 | 12 | 15 | 47 | 95.
