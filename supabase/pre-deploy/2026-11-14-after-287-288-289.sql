-- Сверка ПОСЛЕ миграций 287, 288 и 289. Только чтение: ничего не пишет и не меняет.
-- В файле ОДИН запрос — выполнить в SQL Editor целиком, ответ прислать в чат.
--
-- ЧТО СМОТРЕТЬ В ОТВЕТЕ. Семнадцать строк; в колонке ok везде должно быть true.
--   Строка с false называет, какая миграция (колонка migration) и что именно не встало.
--   Первые восемь строк 287 false — она не применена: так выглядит база ДО неё.
--   Строки 287.9 и 287.10 — про файлы, а не про схему (их же спрашивает проверка «до»,
--   supabase/pre-deploy/2026-11-13-287-before.sql): 9 — подписи в папке, которой 287 не знает,
--   после миграции никому не читаются; 10 — исходник акта, положенный человеком, а не сервером.
with m287 as (
  select
    (select count(*) from pg_policies where schemaname = 'storage' and policyname = 'org members upload reports') as upload_reports,
    (select count(*) from pg_policies where schemaname = 'storage' and policyname in (
       'insurance module reads insurance files', 'fleet and workshop read vehicle documents',
       'author and platform read feedback photos', 'modules read their signatures')) as new_read,
    (select count(*) from pg_policies where schemaname = 'storage' and policyname = 'org members read signatures') as old_signatures,
    (select count(*) from pg_policies where schemaname = 'public' and tablename = 'telematics_connections') as telematics_policies,
    (select count(*) from pg_trigger where tgname = 'telematics_connections_platform_columns' and not tgisinternal) as telematics_trigger,
    (select count(*) from pg_policies where schemaname = 'public' and tablename = 'ai_usage') as ai_usage_policies,
    (select count(*) from pg_policies where schemaname = 'public' and tablename = 'notifications' and cmd = 'INSERT') as notif_insert,
    (select coalesce(string_agg(column_name, ',' order by column_name), 'нет') from information_schema.column_privileges
      where table_schema = 'public' and table_name = 'notifications'
        and grantee = 'authenticated' and privilege_type = 'UPDATE') as notif_update
), sig as (
  select case when split_part(name, '/', 2) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-' then '<uuid>'
              else split_part(name, '/', 2) end as folder
    from storage.objects
   where bucket_id = 'signatures'
), sig_unknown as (
  select folder, count(*) as n
    from sig
   where folder not in ('handover', 'briefing', 'accidents', 'cards', 'inventur', '<uuid>')
   group by folder
), rep as (
  select count(*) filter (where name like '%.orig.html' and owner_id is not null) as orig_by_person
    from storage.objects
   where bucket_id = 'reports'
), m288 as (
  select
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'ai' and p.proname = 'ai_allowed') as ai_allowed,
    coalesce((select 'statement_timeout=4s' = any (proconfig) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'ai_run_query'), false) as wrapper_limit,
    coalesce((select position('ai_disabled' in prosrc) > 0 and position('generate_subscripts' in prosrc) > 0
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'ai' and p.proname = 'run_query'), false) as run_query_locks,
    coalesce((select position('ai.can(' in pg_get_viewdef(c.oid)) > 0
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'ai' and c.relname = 'absences'), false) as sick_history_by_right,
    (to_regclass('public.ai_feedback') is null) as feedback_gone
), m289 as (
  select count(*) as constraints,
         count(*) filter (where convalidated) as validated
    from pg_constraint
   where contype = 'c'
     and connamespace = 'public'::regnamespace
     and conname ~ '_(path|paths|url)_shape$'
     and conname not in ('import_runs_file_path_shape', 'sick_leave_certificates_path_shape')
)
select 287 as migration, 1 as step, 'человек больше не кладёт файлы в снимки актов' as what, upload_reports::text as value, '0' as expected, upload_reports = 0 as ok from m287
union all select 287, 2, 'четыре новые политики чтения файлов', new_read::text, '4', new_read = 4 from m287
union all select 287, 3, 'старая политика «подписи читает вся фирма» убрана', old_signatures::text, '0', old_signatures = 0 from m287
union all select 287, 4, 'политик у подключений телематики', telematics_policies::text, '2', telematics_policies = 2 from m287
union all select 287, 5, 'триггер платформенных колонок телематики', telematics_trigger::text, '1', telematics_trigger = 1 from m287
union all select 287, 6, 'политик у счётчика расхода ИИ', ai_usage_policies::text, '1', ai_usage_policies = 1 from m287
union all select 287, 7, 'политика вставки уведомлений', notif_insert::text, '1', notif_insert = 1 from m287
union all select 287, 8, 'в уведомлении человек правит только «прочитано»', notif_update, 'is_read', notif_update = 'is_read' from m287
union all select 287, 9, 'подписи в незнакомых папках',
       coalesce((select string_agg(folder || ' (' || n || ')', ', ' order by folder) from sig_unknown), 'нет'), 'нет',
       not exists (select 1 from sig_unknown)
union all select 287, 10, 'исходники актов, положенные человеком', orig_by_person::text, '0', orig_by_person = 0 from rep
union all select 288, 1, 'проверка выключателя ИИ в базе (ai.ai_allowed)', ai_allowed::text, '1', ai_allowed = 1 from m288
union all select 288, 2, 'предел 4 секунды на запрос ассистента', wrapper_limit::text, 'true', wrapper_limit from m288
union all select 288, 3, 'замки в запросе: выключатель и запрет генераторов', run_query_locks::text, 'true', run_query_locks from m288
union all select 288, 4, 'прошлые больничные — по праву «Персонал»', sick_history_by_right::text, 'true', sick_history_by_right from m288
union all select 288, 5, 'журнал ai_feedback удалён', feedback_gone::text, 'true', feedback_gone from m288
union all select 289, 1, 'ограничений формы пути', constraints::text, '35', constraints = 35 from m289
union all select 289, 2, 'из них проверено по строкам', validated::text, '35', validated = 35 from m289
order by 1, 2;
