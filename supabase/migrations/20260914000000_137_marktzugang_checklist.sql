-- 137. Marktzugang: 32 документа листа заказчика вместо девяти справок § 6 (13.09).
--
-- Зачем: заказчик (GLS/DPD) требует от подрядчика лист «Dokument / Unterlagen —
-- Unternehmer»: 32 позиции, 1–14 для договора и ad-hoc, 15–32 только для
-- договора. Сам модуль (центр готовности, регистрация в Anbieterverzeichnis,
-- субподрядчики, шпаргалка) не меняется — меняется только список документов и
-- их требования (src/lib/marktzugang/nachweise.ts).
--
-- Решения:
-- - doc_type из enum становится text с check по списку: новая позиция листа —
--   новая миграция (qa:cloud check-ограничения не сверяет, помнить об этом);
-- - state: 'provided' | 'not_applicable' («gibts nicht» на бумаге) — запись,
--   а не флаг у позиции: история «когда и кто решил, что не применимо»;
-- - прежние типы: gueterkraft_lizenz → guekg_erlaubnis (в 076 ключ покрывал и
--   EU-Lizenz; все старые записи идут в позицию 11, EU-Lizenz загружают в 12
--   заново), finanzamt → finanzamt_unbedenklichkeit, zuverlaessigkeitsnachweis
--   → pq (срок теперь вводится; старым записям без срока ставим issued_on + 12
--   месяцев — прежнее правило § 6 Abs. 4 S. 2, чтобы статус в день выката не
--   перевернулся при лежащем файле);
-- - schuldnerverzeichnis, gemeindesteueramt, erklaerung_strafverfahren на листе
--   отсутствуют — записи удаляются, как в 076 при уходе типов PQ-KEP, со
--   следом в audit_log (образец 126); файлы в бакете остаются (сироты,
--   восстановимы по пути из payload).
begin;
set local lock_timeout = '5s';

-- Витрина держит колонку — пересоздаём после смены типа.
drop view if exists ai.marktzugang;

alter table public.ma_documents
  alter column doc_type type text using doc_type::text;
drop type if exists public.ma_document_type;

alter table public.ma_documents
  add column if not exists state text not null default 'provided'
    constraint ma_documents_state_check check (state in ('provided', 'not_applicable'));

update public.ma_documents set doc_type = 'guekg_erlaubnis' where doc_type = 'gueterkraft_lizenz';
update public.ma_documents set doc_type = 'finanzamt_unbedenklichkeit' where doc_type = 'finanzamt';
update public.ma_documents
   set doc_type = 'pq',
       valid_until = coalesce(valid_until, issued_on + interval '12 months')
 where doc_type = 'zuverlaessigkeitsnachweis';
-- След в журнале (образец 126): приложение при удалении документа пишет
-- audit_log, миграция делает то же от имени системы (actor_id null) — иначе
-- на вопрос «куда делась справка из Schuldnerverzeichnis» ответа нет. Путь
-- файла в payload: по нему сироту в бакете можно найти и восстановить.
insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
select organization_id, 'ma_document', id, 'deleted', null,
       jsonb_build_object(
         'doc_type', doc_type, 'label', label, 'issued_on', issued_on, 'valid_until', valid_until,
         'file_path', file_path, 'file_name', file_name, 'reason', 'migration_137'
       )
  from public.ma_documents
 where doc_type in ('schuldnerverzeichnis', 'gemeindesteueramt', 'erklaerung_strafverfahren');

delete from public.ma_documents
 where doc_type in ('schuldnerverzeichnis', 'gemeindesteueramt', 'erklaerung_strafverfahren');

alter table public.ma_documents
  add constraint ma_documents_doc_type_check check (doc_type in (
    -- Vertrag и Ad-Hoc (1–14)
    'briefbogen', 'sanktionsliste', 'internetcheck', 'auftraggeber', 'beteiligungen',
    'mitarbeiter_fahrzeuge', 'gewerbeanmeldung', 'bonitaet', 'bnetza', 'bnetza_kontrolle',
    'guekg_erlaubnis', 'eu_lizenz', 'balm_kontrolle', 'handelsregister',
    -- только Vertrag (15–32)
    'gesellschafterliste', 'bg_mitgliedschaft', 'gzr', 'fuehrungszeugnis', 'vorsteuerabzug',
    'ubb_bg', 'ihk', 'betriebshaftpflicht', 'verkehrshaftpflicht', 'kfz_haftpflicht', 'pq',
    'gefahrgut_beauftragter', 'gg_bestellung', 'finanzamt_unbedenklichkeit',
    'krankenkasse_unbedenklichkeit', 'steuerberater', 'arbeitsschutz_koordinator', 'sv_nummer_ssr'
  ));

comment on column public.ma_documents.doc_type is
  'Позиция листа заказчика «Dokument / Unterlagen — Unternehmer» (src/lib/marktzugang/nachweise.ts).';
comment on column public.ma_documents.state is
  'provided — документ есть; not_applicable — «gibts nicht», позиция закрыта без файла.';

create index if not exists ma_documents_org_created_idx
  on public.ma_documents (organization_id, created_at desc);

-- Витрина ИИ: та же форма плюс state.
create or replace view ai.marktzugang as
select
  pr.bnetza_status,
  pr.bnetza_stammnummer,
  pr.bnetza_applied_on,
  pr.bnetza_registered_on,
  pr.bnetza_provisional_until,
  d.doc_type,
  d.state,
  d.label,
  d.issued_on,
  d.valid_until,
  (d.valid_until - current_date) as days_left
from public.ma_documents d
left join public.ma_company_profiles pr on pr.organization_id = d.organization_id
where d.organization_id = ai.require_org('compliance');
grant select on ai.marktzugang to ai_reader;

commit;
