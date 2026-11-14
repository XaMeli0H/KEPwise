-- Проверка ПЕРЕД миграцией 287 (supabase/migrations/20261112120000_287_security_audit_hardening.sql).
-- Только чтение: ничего не пишет и не меняет. В файле ОДИН запрос — выполнить в SQL Editor целиком.
--
-- ЧТО СМОТРЕТЬ В ОТВЕТЕ. Четыре строки; в колонке ok везде должно быть true.
--   Есть false — миграцию 287 НЕ применять, ответ прислать в чат.
--   А — в хранилище подписей нет папок, которых миграция не знает
--       (знает: handover, briefing, accidents, cards, inventur и папки-uuid);
--   Б — среди снимков актов нет исходников («.orig.html»), положенных человеком, а не сервером;
--   две последние строки — для сведения, ok у них всегда true.
with sig as (
  select case when split_part(name, '/', 2) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-' then '<uuid>'
              else split_part(name, '/', 2) end as folder
    from storage.objects
   where bucket_id = 'signatures'
), unknown as (
  select folder, count(*) as n
    from sig
   where folder not in ('handover', 'briefing', 'accidents', 'cards', 'inventur', '<uuid>')
   group by folder
), rep as (
  select count(*) filter (where name like '%.orig.html' and owner_id is not null) as orig_by_person,
         count(*) filter (where name not like '%.orig.html'
           and not exists (select 1 from public.vehicle_handover_report_hashes h
                            where split_part(o.name, '/', 2) = h.handover_id::text || '.html')
           and not exists (select 1 from public.vehicle_damage_report_hashes d
                            where d.snapshot_path = o.name)) as html_without_hash,
         count(*) as total
    from storage.objects o
   where bucket_id = 'reports'
)
select 1 as step, 'А. подписи в незнакомых папках' as what,
       coalesce((select string_agg(folder || ' (' || n || ')', ', ' order by folder) from unknown), 'нет') as value,
       'нет' as expected,
       not exists (select 1 from unknown) as ok
union all
select 2, 'Б. исходники актов, положенные человеком', orig_by_person::text, '0', orig_by_person = 0 from rep
union all
select 3, 'для сведения: снимки актов без записи о хеше', html_without_hash::text, 'любое', true from rep
union all
select 4, 'для сведения: всего файлов актов', total::text, 'любое', true from rep
order by 1;
