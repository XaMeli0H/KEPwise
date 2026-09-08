-- 087: страховка авто — то, чего не хватало карточке документа.
--
-- Страховка уже была отдельным типом в vehicle_documents: страховщик лежит в
-- `provider`, номер полиса (Versicherungsscheinnummer) — в `number`, срок — в
-- `expires_on`, скан — в `file_path`. Не хватало трёх вещей, ради которых
-- страховку и открывают: какой это полис, какая франшиза и сколько стоит.
--
-- Кладём колонками в ту же таблицу, а не отдельной сущностью: пользователь
-- просил «внутри документации авто, чтобы было компактно». Для прочих типов
-- документов поля остаются пустыми, интерфейс их не показывает.

begin;

alter table public.vehicle_documents
  add column if not exists insurance_kind text,
  add column if not exists deductible numeric(10, 2),
  add column if not exists premium numeric(10, 2),
  add column if not exists premium_period text;

alter table public.vehicle_documents
  drop constraint if exists vehicle_documents_insurance_kind_check;
alter table public.vehicle_documents
  add constraint vehicle_documents_insurance_kind_check check (
    insurance_kind is null or insurance_kind in ('haftpflicht', 'teilkasko', 'vollkasko')
  );

alter table public.vehicle_documents
  drop constraint if exists vehicle_documents_premium_period_check;
alter table public.vehicle_documents
  add constraint vehicle_documents_premium_period_check check (
    premium_period is null or premium_period in ('month', 'year')
  );

-- Страховые поля не должны жить у документа другого типа: интерфейс их там не
-- покажет, в сводку они не попадут — получится строка данных, которую никто
-- никогда не найдёт. Приложение чистит поля при смене типа (insuranceFields),
-- база это правило закрепляет.
alter table public.vehicle_documents
  drop constraint if exists vehicle_documents_insurance_only_check;
alter table public.vehicle_documents
  add constraint vehicle_documents_insurance_only_check check (
    doc_type = 'insurance'
    or (insurance_kind is null and deductible is null
        and premium is null and premium_period is null)
  );

-- Отрицательная франшиза или отрицательная премия — заведомо опечатка.
alter table public.vehicle_documents
  drop constraint if exists vehicle_documents_amounts_check;
alter table public.vehicle_documents
  add constraint vehicle_documents_amounts_check check (
    (deductible is null or deductible >= 0) and (premium is null or premium >= 0)
  );

comment on column public.vehicle_documents.insurance_kind is
  'Тип полиса: haftpflicht (обязательная) | teilkasko | vollkasko';
comment on column public.vehicle_documents.deductible is
  'Selbstbeteiligung в евро';
comment on column public.vehicle_documents.premium is
  'Стоимость полиса в евро за период premium_period';
comment on column public.vehicle_documents.premium_period is
  'Период стоимости: month | year';

commit;
