-- scripts/qa-gls-catalog.sql
-- Проверочные запросы к миграции 270 (Auftraggeber вместо GLS). Выполнять в SQL Editor
-- Supabase (облако) или локально: docker exec -i supabase_db_kepwise psql -U postgres < scripts/qa-gls-catalog.sql
-- Каждый блок самостоятелен; ожидаемый ответ — в комментарии над ним.

-- (0) ДО применения 270, пробный запуск: проходит ли в SQL Editor режим без триггеров, на
-- котором 270 переносит статусы жалоб. Ожидание: без ошибки (SET … ROLLBACK). Если отказ
-- «permission denied to set parameter» — 270 не применять, сообщить исполнителю.
-- begin; set local session_replication_role = replica; rollback;

-- (3a) ДО применения 270: снимок статусов жалоб. Сохранить ответ.
-- select status, gls_status::text as client_status, resolution, coalesce(driver_source, '∅') as driver_source, count(*)
--   from public.complaints group by 1, 2, 3, 4 order by 1, 2, 3, 4;

-- (1) ПОСЛЕ 270: поиск «gls» по каталогу схем public и ai. Ожидание: 0 строк.
-- Допустимы только исторические значения двух check-ограничений (вырезаны ниже):
-- ma_export_submissions.recipient 'GLS' и ma_export_snapshots.kind 'gls_package' / 'gls_file'.
select hit from (
  select 'function ' || p.oid::regprocedure::text as hit
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'ai') and p.prokind in ('f', 'p')
     and (p.proname ilike '%gls%' or pg_get_functiondef(p.oid) ilike '%gls%')
  union all
  select 'view ' || schemaname || '.' || viewname from pg_views
   where schemaname in ('public', 'ai') and (viewname ilike '%gls%' or definition ilike '%gls%')
  union all
  select 'matview ' || schemaname || '.' || matviewname from pg_matviews
   where schemaname in ('public', 'ai') and (matviewname ilike '%gls%' or definition ilike '%gls%')
  union all
  select 'policy ' || schemaname || '.' || tablename || ' ' || policyname from pg_policies
   where schemaname in ('public', 'ai')
     and (policyname ilike '%gls%' or qual ilike '%gls%' or with_check ilike '%gls%')
  union all
  select 'constraint ' || c.conrelid::regclass::text || ' ' || c.conname
    from pg_constraint c join pg_namespace n on n.oid = c.connamespace
   where n.nspname in ('public', 'ai')
     and (c.conname ilike '%gls%'
          or (case when c.conname in ('ma_export_submissions_recipient_check', 'ma_export_snapshots_kind_check')
                   then replace(replace(replace(pg_get_constraintdef(c.oid),
                          '''GLS''::text', ''), '''gls_package''::text', ''), '''gls_file''::text', '')
                   else pg_get_constraintdef(c.oid) end) ilike '%gls%')
  union all
  select 'index ' || schemaname || '.' || indexname from pg_indexes
   where schemaname in ('public', 'ai') and (indexname ilike '%gls%' or indexdef ilike '%gls%')
  union all
  select 'trigger ' || t.tgrelid::regclass::text || ' ' || t.tgname
    from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
   where n.nspname in ('public', 'ai') and not t.tgisinternal and t.tgname ilike '%gls%'
  union all
  select 'relation ' || n.nspname || '.' || c.relname
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname in ('public', 'ai') and c.relname ilike '%gls%'
  union all
  select 'column ' || c.relname || '.' || a.attname
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
   where n.nspname in ('public', 'ai')
     and a.attnum > 0 and not a.attisdropped and a.attname ilike '%gls%'
  union all
  select 'default ' || d.adrelid::regclass::text
    from pg_attrdef d join pg_class c on c.oid = d.adrelid join pg_namespace n on n.oid = c.relnamespace
   where n.nspname in ('public', 'ai') and pg_get_expr(d.adbin, d.adrelid) ilike '%gls%'
  union all
  select 'type ' || n.nspname || '.' || t.typname
    from pg_type t join pg_namespace n on n.oid = t.typnamespace
   where n.nspname in ('public', 'ai') and t.typname ilike '%gls%'
  union all
  select 'enum ' || t.typname || '.' || e.enumlabel
    from pg_enum e join pg_type t on t.oid = e.enumtypid join pg_namespace n on n.oid = t.typnamespace
   where n.nspname in ('public', 'ai') and e.enumlabel ilike '%gls%'
  union all
  select 'comment ' || d.classoid::regclass::text || ' ' || d.objoid::text || '/' || d.objsubid::text
    from pg_description d
   where d.description ilike '%gls%'
     and (d.classoid <> 'pg_proc'::regclass
          or d.objoid in (select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                           where n.nspname in ('public', 'ai')))
     and (d.classoid <> 'pg_class'::regclass
          or d.objoid in (select c.oid from pg_class c join pg_namespace n on n.oid = c.relnamespace
                           where n.nspname in ('public', 'ai')))
) s order by hit;

-- (2) ПОСЛЕ 270: кода GLS в Marktzugang нет. Ожидание: все нули; строка AUFTRAGGEBER — 1.
select 'ma_lists GLS' as what, count(*) from public.ma_lists where code = 'GLS' or client_code = 'GLS'
union all select 'ma_list_items GLS', count(*) from public.ma_list_items where list_code = 'GLS'
union all select 'ma_item_marks GLS', count(*) from public.ma_item_marks where list_code = 'GLS'
union all select 'ma_finding_dismissals GLS', count(*) from public.ma_finding_dismissals where list_code = 'GLS'
union all select 'ma_rules GLS', count(*) from public.ma_rules where 'GLS' = any (lists)
union all select 'complaints waiting_gls / gls_name', count(*) from public.complaints
                 where status = 'waiting_gls' or driver_source = 'gls_name'
union all select 'ma_lists AUFTRAGGEBER (ожидание 1)', count(*) from public.ma_lists where code = 'AUFTRAGGEBER';

-- (3b) ПОСЛЕ 270: тот же снимок статусов. Ожидание: совпадает с (3a) построчно, кроме
-- waiting_gls → waiting_client и gls_name → client_name.
select status, client_status::text as client_status, resolution, coalesce(driver_source, '∅') as driver_source, count(*)
  from public.complaints group by 1, 2, 3, 4 order by 1, 2, 3, 4;

-- (4) ПОСЛЕ 270: ассистент под человеком без права claims имён водителей не видит.
-- Подставить uuid участника БЕЗ claims и его организацию. Ожидание: ERROR
-- module_forbidden:claims — витрина ai.complaints целиком требует claims (ai.require_org),
-- колонка имени водителя `driver` дополнительно закрыта ai.can('claims'). Так было и до 270.
-- Для сравнения — участник С claims: строки с `driver` и колонками client_*.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims',
--   '{"sub":"<user-uuid-без-claims>","role":"authenticated","aal":"aal1"}', true);
-- select public.ai_run_query('select driver, client_status, client_tour_no from ai.complaints', '<org-uuid>', 50);
-- rollback;
