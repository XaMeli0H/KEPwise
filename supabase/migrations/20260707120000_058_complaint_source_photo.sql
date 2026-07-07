-- 058: фото бумаги-первоисточника жалобы. Файл лежит в приватном bucket
-- `documents` по пути <org_id>/complaints/<uuid>.<ext> (политики — 008).
-- Здесь только ссылка на ключ.
alter table public.complaints
  add column source_photo_path text;
