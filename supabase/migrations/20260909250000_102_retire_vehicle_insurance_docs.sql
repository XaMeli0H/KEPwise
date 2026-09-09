-- 102: страховка окончательно уезжает из документов машины.
--
-- Это вторая половина переезда. Первая (100) скопировала полисы в реестр, ничего
-- не удаляя, — и правильно: код тогда ещё писал в старое место. Теперь форма
-- документов страховку не предлагает, импорт заводит полис в реестре, а
-- напоминания читают сроки оттуда же. Старое место осталось без единого автора,
-- и держать два ответа на вопрос «чем застрахована машина» больше незачем.
--
-- Порядок внутри миграции важен: сначала добираем то, что могли завести между
-- 100 и этой миграцией, и только потом удаляем.
--
-- Что НЕ трогаем: метку `insurance` в перечислении vehicle_document_type.
-- Удалять значение enum в PostgreSQL нельзя без пересоздания типа, а пользы от
-- этого никакой — новых строк с ней всё равно не появится.

begin;

-- 1. Хвост: полисы, заведённые в документах уже после переноса.
insert into public.insurance_policies (
  organization_id, scope, vehicle_id, kind, insurer, policy_number,
  expires_on, deductible, created_at, source_document_id
)
select
  d.organization_id,
  'vehicle',
  d.vehicle_id,
  case d.insurance_kind
    when 'haftpflicht' then 'kfz_haftpflicht'
    when 'teilkasko' then 'kfz_teilkasko'
    when 'vollkasko' then 'kfz_vollkasko'
    else 'kfz_haftpflicht'
  end,
  coalesce(d.provider, ''),
  coalesce(d.number, ''),
  d.expires_on,
  d.deductible,
  d.created_at,
  d.id
from public.vehicle_documents d
where d.doc_type = 'insurance'
  and not exists (
    select 1 from public.insurance_policies p where p.source_document_id = d.id
  );

insert into public.insurance_premiums (organization_id, policy_id, valid_from, amount, period)
select p.organization_id, p.id, d.created_at::date, d.premium, coalesce(d.premium_period, 'year')
from public.vehicle_documents d
join public.insurance_policies p on p.source_document_id = d.id
where d.premium is not null
on conflict (policy_id, valid_from) do nothing;

insert into public.insurance_files (organization_id, policy_id, file_path, created_at)
select p.organization_id, p.id, d.file_path, d.created_at
from public.vehicle_documents d
join public.insurance_policies p on p.source_document_id = d.id
where d.file_path is not null
  and d.file_path <> ''
  and not exists (
    select 1 from public.insurance_files f
    where f.policy_id = p.id and f.file_path = d.file_path
  );

-- 2. Ссылка на источник больше ни на что не указывает: строки уходят следом.
--    Сам столбец оставляем — по нему видно, какие полисы пришли из документов,
--    а не заведены руками.
alter table public.insurance_policies
  drop constraint if exists insurance_policies_source_document_id_fkey;

-- 3. Старые строки. Скан остаётся в бакете по прежнему пути — на него теперь
--    ссылается insurance_files, поэтому удаляем только запись документа.
delete from public.vehicle_documents where doc_type = 'insurance';

-- 4. Колонки, которых больше некому заполнять.
alter table public.vehicle_documents
  drop column if exists insurance_kind,
  drop column if exists deductible,
  drop column if exists premium,
  drop column if exists premium_period;

commit;
