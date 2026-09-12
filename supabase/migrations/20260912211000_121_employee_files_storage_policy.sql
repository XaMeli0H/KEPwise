-- 121. Файлы кадровых документов в бакете documents — по правам на документы.
--
-- Документы сотрудника получают файл (скан договора, PDF, фото HEIC) по пути
-- <org>/employee-docs/<employee_id>/<файл>. Строки employee_documents читают
-- права fleet, hr, scheduling и compliance (116), а политика бакета из 008
-- пускала любого члена организации по первому сегменту пути — договор с
-- окладом открылся бы через Storage API тому, кому карточка его не показывает
-- («топливо», «мастерская»).
--
-- Префикс свой, а не employees/: там лежат ФОТО сотрудников
-- (employee-photo.ts), которые видят все, кто видит список — диспетчер с
-- правом только fleet, аватары водителей в автопарке. Закрыть employees/ целиком
-- значило бы молча убрать аватары у всех без hr (ревью 12.09).
--
-- Решение: политика «члены читают свои файлы» пересоздаётся с исключением
-- префикса employee-docs/ в бакете documents, а сам префикс читают те же
-- модули, что и строки документов. Запись — как была (член организации;
-- модуль проверяет server action). Удаление — org-admin (008) или сервисный
-- клиент из action, как у документов машины.

begin;
set local lock_timeout = '5s';

drop policy if exists "org members read their files" on storage.objects;
create policy "org members read their files" on storage.objects
  for select to authenticated
  using (
    bucket_id = any (array['vehicle-photos', 'damage-photos', 'documents', 'invoices'])
    and try_cast_uuid((storage.foldername(name))[1]) in (select public.member_org_ids())
    and not (bucket_id = 'documents' and (storage.foldername(name))[2] = 'employee-docs')
  );

drop policy if exists "hr reads employee files" on storage.objects;
drop policy if exists "personnel modules read employee files" on storage.objects;
create policy "personnel modules read employee files" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[2] = 'employee-docs'
    and (
      try_cast_uuid((storage.foldername(name))[1]) in (select public.module_org_ids('hr'))
      or try_cast_uuid((storage.foldername(name))[1]) in (select public.module_org_ids('fleet'))
      or try_cast_uuid((storage.foldername(name))[1]) in (select public.module_org_ids('scheduling'))
      or try_cast_uuid((storage.foldername(name))[1]) in (select public.module_org_ids('compliance'))
    )
  );

commit;
