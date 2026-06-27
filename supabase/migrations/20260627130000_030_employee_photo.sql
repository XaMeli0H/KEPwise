-- 030: фото сотрудника. Сам файл лежит в приватном bucket `documents`
-- по ключу `<org_id>/employees/<employee_id>/photo-<ts>.webp` (org-scoped RLS уже есть,
-- см. 008_storage_buckets.sql). Здесь только ссылка на ключ.

begin;

alter table employees
  add column if not exists photo_path text;

commit;
