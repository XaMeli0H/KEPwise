-- 121. Файлы кадровых документов в бакете documents читает только кадровик.
--
-- Документы сотрудника получают файл (скан договора, PDF, фото HEIC) по пути
-- <org>/employees/<employee_id>/<файл>. Строки employee_documents закрыты для
-- ролей «топливо» и «мастерская», но политика бакета из 008 пускала любого
-- члена организации по первому сегменту пути — договор с окладом открылся бы
-- через Storage API тому, кому карточка его не показывает.
--
-- Решение: политика «члены читают свои файлы» пересоздаётся с исключением
-- префикса employees/ в бакете documents, а сам префикс читает право `hr`
-- (владелец и админ — через module_org_ids). Запись — как была (член
-- организации; модуль проверяет server action). Удаление — только org-admin
-- (008) или сервисный клиент из action (как у документов машины).
-- Применять ДО первого загруженного файла.

begin;
set local lock_timeout = '5s';

drop policy if exists "org members read their files" on storage.objects;
create policy "org members read their files" on storage.objects
  for select to authenticated
  using (
    bucket_id = any (array['vehicle-photos', 'damage-photos', 'documents', 'invoices'])
    and try_cast_uuid((storage.foldername(name))[1]) in (select public.member_org_ids())
    and not (bucket_id = 'documents' and (storage.foldername(name))[2] = 'employees')
  );

drop policy if exists "hr reads employee files" on storage.objects;
create policy "hr reads employee files" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[2] = 'employees'
    and try_cast_uuid((storage.foldername(name))[1]) in (select public.module_org_ids('hr'))
  );

commit;
