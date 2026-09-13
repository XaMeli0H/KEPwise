-- 123. Исполнение машины, перенос гарантии дилера в документы, чтение машин
--      для роли «только осмотр».
--
-- Исполнение (`vehicles.trim`): «Facelift 2021», «L2H2», поколение — то, что
-- пользователь назвал «рестайлинг». Выбор поколения из каталога в форме
-- заполняет его подписью; ручной режим — свободный текст. Показывается в шапке
-- карточки рядом с годом.
--
-- Гарантия дилера: поля `warranty_expires_at`/`warranty_dealer_name` остаются
-- в таблице (импорт старых файлов, откат), но правда теперь в документе типа
-- `warranty` (122): переносим у машин, где такого документа ещё нет. Дата без
-- дилера и дилер без даты переносятся тоже — документ без срока законен.
-- Форма машины, ремонт и выгрузка читают документ, не поле.
--
-- Роль только с модулем `inspection` не видела ни одной машины (политика 116
-- пускает fleet, fuel, maintenance, compliance) — Auto Check-up у неё был пуст.
-- Политика по образцу 115/116, только select.

begin;
set local lock_timeout = '5s';

-- Облако (13.09): на vehicle_documents есть check-ограничение
-- vehicle_documents_doc_type_check со СТАРЫМ списком типов — его нет ни в одной
-- миграции и нет локально (создано мимо миграций). Оно дублирует enum и режет
-- 'warranty' из 122. Снимаем: типы держит сам enum vehicle_document_type.
alter table public.vehicle_documents drop constraint if exists vehicle_documents_doc_type_check;

alter table public.vehicles add column if not exists trim text;
comment on column public.vehicles.trim is 'Исполнение: поколение, рестайлинг, кузов (L2H2). Свободный текст, из каталога — подпись поколения.';

insert into public.vehicle_documents (organization_id, vehicle_id, doc_type, provider, expires_on)
select v.organization_id, v.id, 'warranty', v.warranty_dealer_name, v.warranty_expires_at
from public.vehicles v
where (v.warranty_expires_at is not null or nullif(trim(v.warranty_dealer_name), '') is not null)
  and not exists (
    select 1 from public.vehicle_documents d where d.vehicle_id = v.id and d.doc_type = 'warranty'
  );

drop policy if exists "vehicles select for inspection" on public.vehicles;
create policy "vehicles select for inspection" on public.vehicles
  for select to authenticated
  using (
    organization_id in (select public.member_org_ids())
    and organization_id in (select public.module_org_ids('inspection'))
  );

-- Витрина ассистента: новая колонка только в конце (create or replace view).
create or replace view ai.vehicles as
select
  v.id,
  v.fleet_number,
  v.plate_number,
  v.make,
  v.model,
  v.year,
  v.vehicle_class,
  v.fuel_type,
  v.status,
  v.current_odometer,
  v.tank_liters,
  v.avg_fuel_consumption,
  v.service_interval_km,
  v.last_service_odometer,
  case
    when v.service_interval_km is not null and v.last_service_odometer is not null
    then v.last_service_odometer + v.service_interval_km - v.current_odometer
  end as km_to_service,
  e.full_name as driver,
  v.is_archived,
  v.trim
from public.vehicles v
left join public.employees e on e.id = v.assigned_employee_id
where v.organization_id = ai.require_org('fleet');

commit;
