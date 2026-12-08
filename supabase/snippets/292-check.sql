-- Проверка миграции 292 «акт выдачи закрывает ремонт». Каждая строка должна быть ok = true.
select 'колонки маркера' as check_292,
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'repairs'
           and column_name in ('closed_by_handover_id', 'handover_closed_from', 'handover_closed_occurred_on')) = 3 as ok
union all
select 'триггер очистки маркера',
       exists (select 1 from pg_trigger where tgname = 'repairs_handover_marker_clear' and not tgisinternal)
union all
select 'закрытие с клиента недоступно',
       not has_function_privilege('authenticated', 'public.repair_close_by_handover(uuid, uuid, integer, uuid)', 'execute')
union all
select 'акт выдачи закрывает ремонт',
       (select prosrc like '%repair_close_by_handover%' from pg_proc
         where proname = 'vehicle_assign_by_handover' and pronamespace = 'public'::regnamespace)
union all
select 'откат акта открывает ремонт',
       (select prosrc like '%handover_reverted%' from pg_proc
         where proname = 'vehicle_revert_handover' and pronamespace = 'public'::regnamespace);
