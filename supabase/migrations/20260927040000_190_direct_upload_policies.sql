-- 190 — прямая загрузка файлов в бакет documents: запись только у тех, кто
-- вправе сохранить сам документ.
--
-- Зачем. Тело server action ограничено 2 МБ, а формы обещали «Foto oder PDF,
-- bis 15 MB»: фото с телефона (2–6 МБ) и сканы PDF падали. С 27.09 документы
-- машины, файлы полиса, документы Marktzugang и фото сотрудника браузер кладёт
-- в бакет сам (как уже делали документы сотрудника и фото ДТП), а действие
-- получает только путь и сверяет его.
--
-- Что меняется. Пока файл клал сервер после гарда, общей политики «любой
-- действующий член организации пишет в свою папку» (008 → 060 → 162) хватало:
-- до бакета доходил только тот, кого пропустил гард. Теперь пишет браузер, и
-- эта политика пускала бы в папки чужих модулей любого — например, водителя в
-- папку полисов. Строку он не заведёт (гард действия), но мусор в чужой папке
-- и чужое имя в ней — лишнее.
--
-- Решение: ОГРАНИЧИВАЮЩАЯ (restrictive) политика на INSERT поверх общей — для
-- четырёх папок бакета documents требует право правки того модуля, чьё
-- действие потом примет путь (то же правило, что у гарда):
--   <org>/<vehicle uuid>/…  — документы машины: fleet или maintenance
--                              (requireVehicleDocAccess);
--   <org>/insurance/…       — файлы полиса: insurance (requireInsuranceEdit);
--   <org>/pq/…              — документы Marktzugang: compliance
--                              (requireComplianceAccess);
--   <org>/employees/…       — фото сотрудника: fleet или hr (requireEmployeeAccess).
-- Прочие папки и бакеты политика не трогает (ветка `else true`): их правила —
-- в своих миграциях (incidents — 162, employee-docs/sick-notes — 121/182).
-- `edit_org_ids` уже включает владельца, admin=edit и сессию поддержки
-- платформы; биллинг (read_only) Storage не знает — запись строки держит гард
-- действия (`canEditModule`). Уборка брошенного файла (`discardDirectUpload`,
-- src/lib/actions/uploads.ts) биллинг-гейта НЕ имеет намеренно: подписку могли
-- закрыть между загрузкой и записью, и свой несвязанный объект убрать нужно и
-- в read_only. Удаляет она служебным ключом после своих проверок (право без
-- биллинга, путь своей сущности, ни одна строка не ссылается) — не через RLS.
--
-- Сервисный ключ RLS не проходит — серверные загрузки не затронуты.

begin;
set local lock_timeout = '5s';

drop policy if exists "documents direct uploads need module edit" on storage.objects;
create policy "documents direct uploads need module edit" on storage.objects
  as restrictive
  for insert to authenticated
  with check (
    bucket_id <> 'documents'
    or case
      when (storage.foldername(name))[2] = 'insurance' then
        public.try_cast_uuid((storage.foldername(name))[1]) in (select public.edit_org_ids('insurance'))
      when (storage.foldername(name))[2] = 'pq' then
        public.try_cast_uuid((storage.foldername(name))[1]) in (select public.edit_org_ids('compliance'))
      when (storage.foldername(name))[2] = 'employees' then
        public.try_cast_uuid((storage.foldername(name))[1]) in (select public.edit_org_ids('fleet'))
        or public.try_cast_uuid((storage.foldername(name))[1]) in (select public.edit_org_ids('hr'))
      when public.try_cast_uuid((storage.foldername(name))[2]) is not null then
        public.try_cast_uuid((storage.foldername(name))[1]) in (select public.edit_org_ids('fleet'))
        or public.try_cast_uuid((storage.foldername(name))[1]) in (select public.edit_org_ids('maintenance'))
      else true
    end
  );

commit;
