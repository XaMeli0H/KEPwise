-- Сверка ПОСЛЕ миграции 290 (supabase/migrations/20261114160000_290_workshop_replace_only_by_functions.sql).
-- Только чтение: ничего не пишет и не меняет. В файле ОДИН запрос — выполнить в SQL Editor
-- целиком, ответ прислать в чат.
--
-- ЧТО СМОТРЕТЬ В ОТВЕТЕ. Пять строк; в колонке ok везде должно быть true.
--   Все false — миграция не применена: так выглядит база ДО неё.
with c as (
  select
    coalesce((select not p.prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'workshop_movement_replace_integrity'), false) as guard_invoker,
    coalesce((select position('current_user in' in p.prosrc) > 0 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'workshop_movement_replace_integrity'), false) as guard_checks_writer,
    (select count(*) from pg_trigger where tgname = 'workshop_movement_replace_integrity'
        and tgrelid = to_regclass('public.workshop_movements') and not tgisinternal and tgenabled = 'O') as guard_trigger,
    coalesce((select not has_function_privilege('authenticated', p.oid, 'execute')
                 and not has_function_privilege('anon', p.oid, 'execute')
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'repair_parts_line_total'), false) as line_total_closed,
    (select count(*) from pg_trigger where tgname = 'repair_parts_line_total'
        and tgrelid = to_regclass('public.repair_parts') and not tgisinternal and tgenabled = 'O') as line_total_trigger
)
select 290 as migration, 1 as step, 'страж замены смотрит, кто пишет строку' as what, guard_invoker::text as value, 'true' as expected, guard_invoker as ok from c
union all select 290, 2, 'прямой запрос клиента с пометкой — отказ', guard_checks_writer::text, 'true', guard_checks_writer from c
union all select 290, 3, 'триггер стража стоит и включён', guard_trigger::text, '1', guard_trigger = 1 from c
union all select 290, 4, 'функция суммы строки клиенту не выдана', line_total_closed::text, 'true', line_total_closed from c
union all select 290, 5, 'триггер суммы строки стоит и включён', line_total_trigger::text, '1', line_total_trigger = 1 from c
order by 2;
