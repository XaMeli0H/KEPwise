-- 059: у одной жалобы может быть несколько бумаг-первоисточников
-- (Task Report + Paketdaten с одним Referenz-Nr). Одиночную колонку 058
-- заменяем массивом ключей в бакете documents.
alter table public.complaints
  add column source_photo_paths text[] not null default '{}';

update public.complaints
  set source_photo_paths = array[source_photo_path]
  where source_photo_path is not null and source_photo_path <> '';

alter table public.complaints
  drop column source_photo_path;
