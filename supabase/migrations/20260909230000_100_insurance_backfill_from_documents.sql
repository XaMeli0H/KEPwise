-- 100: страховки машин из документов — в реестр. Только копия, ничего не удаляем.
--
-- 091 завёл реестр полисов, но карточка машины читает покрытие только из него.
-- Без переноса у клиента, где страховки заведены документами машины, все машины
-- разом показали бы «страховки нет», а раздел «Страховки» был бы пуст — при том
-- что данные никуда не делись. Поэтому копируем их сюда до выката кода.
--
-- Удаление исходных строк и колонок сознательно НЕ делаем: карточка машины и
-- импорт в них ещё пишут. Пока страховка живёт в двух местах; уборку выпустим
-- отдельной миграцией вместе с кодом, который перестанет туда писать.
--
-- source_document_id — не служебная мелочь, а то, из чего берётся идемпотентность:
-- по нему видно, что документ уже перенесён, и на нём же держатся взносы и сканы.
-- Прошлая редакция этого переноса связывала строки по совпадению created_at, и у
-- машины с двумя полисами (старый и продлённый — импорт это прямо допускает)
-- получался веер 2×2 и падение на уникальности даты взноса.

begin;

alter table public.insurance_policies
  add column if not exists source_document_id uuid
    references public.vehicle_documents (id) on delete set null;

comment on column public.insurance_policies.source_document_id is
  'Из какого документа машины перенесён полис. Пусто у заведённых вручную.';

create unique index if not exists insurance_policies_source_doc_uidx
  on public.insurance_policies (source_document_id)
  where source_document_id is not null;

-- 1. Сами полисы.
insert into public.insurance_policies (
  organization_id, scope, vehicle_id, kind, insurer, policy_number,
  expires_on, deductible, created_at, source_document_id
)
select
  d.organization_id,
  'vehicle',
  d.vehicle_id,
  -- Вид мог быть не заполнен: до 087 его негде было указать. По умолчанию
  -- Haftpflicht — она обязательна по закону, значит есть у любой машины.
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

-- 2. Цена полиса становится первой ступенью истории взносов.
insert into public.insurance_premiums (organization_id, policy_id, valid_from, amount, period)
select
  p.organization_id,
  p.id,
  -- Дату начала взноса не хранили; берём день заведения документа.
  d.created_at::date,
  d.premium,
  coalesce(d.premium_period, 'year')
from public.vehicle_documents d
join public.insurance_policies p on p.source_document_id = d.id
where d.premium is not null
on conflict (policy_id, valid_from) do nothing;

-- 3. Скан остаётся по прежнему пути в бакете, переносим только ссылку на него.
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

commit;
