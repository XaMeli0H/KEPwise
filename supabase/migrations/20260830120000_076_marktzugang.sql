-- supabase/migrations/20260830120000_076_marktzugang.sql
-- Перевод модуля PQ-KEP на требования Postgesetz (§§ 4–6): реестр Anbieterverzeichnis
-- Bundesnetzagentur вместо добровольной анкеты PQ-KEP.
-- Спека: docs/superpowers/specs/2026-08-30-marktzugang-design.md
-- Бэкап сознательно не снимается — решение пользователя от 30.08.2026: ценных данных
-- в удаляемых таблицах и в документах шести уходящих типов нет.

-- 1) Таблицы, существовавшие только ради анкеты PQ-KEP.
drop table if exists public.pq_subcontractor_revenues;
drop table if exists public.pq_revenues;
drop table if exists public.pq_headcount_overrides;

-- 2) Разрез gesamt/KEP нужен был только анкете.
alter table public.employees drop column if exists is_kep;

-- 3) Записи шести типов справок, которых § 6 PostG не требует.
--    Файлы в бакете 'documents' НЕ удаляем: сканы остаются физически доступны.
delete from public.pq_documents
where doc_type in ('handelsregister', 'ihk', 'krankenkasse', 'bg_verkehr', 'gzr', 'eigenerklaerungen');

-- 4) Новый enum типов справок. Значения из enum в Postgres не удаляются,
--    поэтому тип пересоздаётся, а не переименовывается.
create type public.ma_document_type as enum (
  'gewerbeanmeldung',           -- § 6 Abs. 2 S. 1 Nr. 1 · Empfangsbescheinigung § 15 Abs. 1 GewO
  'schuldnerverzeichnis',       -- § 6 Abs. 2 S. 1 Nr. 2 · aktuelle Auskunft
  'finanzamt',                  -- § 6 Abs. 2 S. 1 Nr. 3 · Bescheinigung in Steuersachen (Finanzamt)
  'gemeindesteueramt',          -- § 6 Abs. 2 S. 1 Nr. 3 · то же от Gemeindesteueramt
  'erklaerung_strafverfahren',  -- § 6 Abs. 2 S. 1 Nr. 4 · Erklärung über anhängige Verfahren
  'fuehrungszeugnis',           -- § 6 Abs. 3 · Führungszeugnis für Behörden, § 30 Abs. 5 BZRG
  'gueterkraft_lizenz',         -- § 6 Abs. 4 S. 1 · GüKG-Erlaubnis / EU-Gemeinschaftslizenz
  'zuverlaessigkeitsnachweis',  -- § 6 Abs. 4 S. 2 · akkreditierte Stelle, не старше 12 месяцев
  'bnetza'                      -- Eingangsbestätigung / Eintragungsbescheid Bundesnetzagentur
);

alter table public.pq_documents
  alter column doc_type type public.ma_document_type
  using doc_type::text::public.ma_document_type;

drop type public.pq_document_type;

-- 5) Имя исходного файла: в пути оно санитизировано (кириллица и умляуты → "_"),
--    а скачивать пользователь должен под человеческим именем.
alter table public.pq_documents add column file_name text not null default '';

-- 6) Статус регистрации в Anbieterverzeichnis (§ 4 PostG).
create type public.ma_registration_status as enum (
  'not_submitted',  -- заявление не подано; работа как поставщика почтовых услуг запрещена
  'submitted',      -- подано, ещё не принято к рассмотрению
  'provisional',    -- принято к рассмотрению → vorläufige Berechtigung
  'registered',     -- внесены в реестр
  'rejected'        -- отказано
);

alter table public.pq_company_profiles
  add column bnetza_status public.ma_registration_status not null default 'not_submitted',
  add column bnetza_applied_on date,
  add column bnetza_stammnummer text not null default '',
  add column bnetza_registered_on date,
  add column bnetza_provisional_until date,
  add column bnetza_note text not null default '',
  drop column pq_status,
  drop column pq_number,
  drop column pq_listed_since;

-- 7) Переименование pq_* → ma_*. Данные остаются на месте. Имена индексов и
--    триггеров сохраняются старыми — на поведение это не влияет.
alter table public.pq_company_profiles rename to ma_company_profiles;
alter table public.pq_subcontractors rename to ma_subcontractors;
alter table public.pq_documents rename to ma_documents;

alter policy "pq profiles select" on public.ma_company_profiles rename to "ma profiles select";
alter policy "pq profiles write" on public.ma_company_profiles rename to "ma profiles write";
alter policy "pq subcontractors select" on public.ma_subcontractors rename to "ma subcontractors select";
alter policy "pq subcontractors write" on public.ma_subcontractors rename to "ma subcontractors write";
alter policy "pq documents select" on public.ma_documents rename to "ma documents select";
alter policy "pq documents write" on public.ma_documents rename to "ma documents write";
