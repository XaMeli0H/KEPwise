-- 182: скан Krankenschein у больничного.
--
-- Больничный заводился двумя датами и заметкой (010) — сам Krankenschein
-- (AU-Bescheinigung) лежал где-то на почте или в WhatsApp. Пилотная фирма
-- (25.09) просит хранить скан при записи и без него запись не принимать: при
-- проверке кассы или споре о зарплате бумага нужна сразу, а не «поищем».
-- Обязательность держит server action: старые строки остаются без файла, и
-- колонка nullable — дособрать сканы задним числом некому.
--
-- Файл — данные о здоровье (ст. 9 DSGVO), поэтому не в employee-docs/: тот
-- префикс (121) читает и «Автопарк», которому строки больничных показывают
-- лишь «кто на больничном», а оформлять их нельзя (038). Свой префикс
-- sick-notes/ читают те же права, что пишут больничные (hr, scheduling), и
-- никогда провайдер — как и сами строки (module_org_ids отдаёт платформенному
-- админу все организации, поэтому запрет явный). Запись — общей политикой
-- бакета (член организации; модуль проверяет server action). Удаление — только
-- сервисным клиентом из action вместе со строкой: общая delete-политика (008)
-- пускает org-админа с байпасом платформы, а стёртый мимо строки скан — потеря
-- данных ст. 9 без следа.
--
-- Список исключений общей политики чтения НАКОПИТЕЛЬНЫЙ: 121 (employee-docs) →
-- 162 (incidents) → 182 (sick-notes). Политики storage разрешающие и
-- складываются по OR — пересоздавая общую, переписывай её с ПОЛНЫМ списком,
-- иначе закрытый раньше префикс снова открыт всем членам организации.

begin;
set local lock_timeout = '5s';

alter table public.sick_leaves
  add column if not exists certificate_path text;

comment on column public.sick_leaves.certificate_path is
  'Скан Krankenschein в бакете documents под <org>/sick-notes/<employee>/; null только у записей до 182.';

-- Общая политика чтения (последнее определение — 162) — теперь мимо и sick-notes/.
drop policy if exists "org members read their files" on storage.objects;
create policy "org members read their files" on storage.objects
  for select to authenticated
  using (
    bucket_id = any (array['vehicle-photos', 'damage-photos', 'documents', 'invoices'])
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.member_org_ids())
    and not (
      bucket_id = 'documents'
      and (storage.foldername(name))[2] in ('employee-docs', 'incidents', 'sick-notes')
    )
  );

drop policy if exists "sick leave modules read sick notes" on storage.objects;
create policy "sick leave modules read sick notes" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[2] = 'sick-notes'
    and not (select public.is_platform_admin())
    and (
      public.try_cast_uuid((storage.foldername(name))[1]) in (select public.module_org_ids('hr'))
      or public.try_cast_uuid((storage.foldername(name))[1]) in (select public.module_org_ids('scheduling'))
    )
  );

-- Удаление скана пользовательским клиентом закрыто (см. шапку): только action
-- сервисным ключом, вместе со строкой sick_leaves.
drop policy if exists "org admins delete their files" on storage.objects;
create policy "org admins delete their files" on storage.objects
  for delete to authenticated
  using (
    bucket_id in ('vehicle-photos', 'damage-photos', 'documents', 'invoices')
    and public.current_user_is_org_admin(
      public.try_cast_uuid((storage.foldername(name))[1])
    )
    and not (bucket_id = 'documents' and (storage.foldername(name))[2] = 'sick-notes')
  );

commit;
