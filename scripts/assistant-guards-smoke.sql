-- Смоук ассистента (миграция 288): прошлые больничные только праву «Персонал», выключатель ИИ
-- и запрет ИИ человеку внутри ai.run_query, отказ генераторам строк и рекурсии, предел
-- времени на обёртке, удалённый журнал ai_feedback — на живой базе.
--
-- Запуск (локальный стек):
--   docker exec -i supabase_db_kepwise psql -U postgres -d postgres -v ON_ERROR_STOP=1 < scripts/assistant-guards-smoke.sql
-- Последняя строка вывода — `ASSISTANT GUARDS SMOKE OK`. Любая неудача — исключение
-- `SMOKE FAIL [метка]: …` и остановка.
--
-- Скрипт самодостаточен: свои пользователи, фирмы, сотрудники и больничные — всё внутри
-- begin … rollback, база после прогона прежняя. Пользователь имитируется как в
-- scripts/workshop-smoke.sql: `set local role authenticated` + `request.jwt.claims`.
--
-- ТЯЖЁЛЫХ ЗАПРОСОВ ЗДЕСЬ НЕТ НАМЕРЕННО. Проверяется отказ генератору, а не его работа:
-- 13.11.2026 запрос `generate_series(1, 100000000000)` заполнил диск Mac временными
-- файлами и уронил Docker у всех проектов. Работу предела времени (4 с) проверяют через
-- API, перекрёстным соединением без временных файлов (часть D спека
-- docs/superpowers/specs/2026-11-13-security-audit-followups-design.md; 14.11 — обрыв на 4,01 с).
--
-- Сцена:
--   AI Smoke (головная, «Zentrale»); AI Aus (головная, ИИ выключен) + депо AI Aus Nord
--   (своя галочка включена); чужая фирма AI Fremd.
--   S  — Sven Planer:   «Отпуска: просмотр» в AI Smoke — без «Персонала»;
--   HR — Hanna Personal: «Отпуска» и «Персонал: просмотр»;
--   HO — Holger Nurpersonal: только «Персонал: изменять» (витрина ему закрыта целиком);
--   AD — Ada Admin:      админ фирмы (admin: edit), ключа hr нет;
--   BN — Bernd Gesperrt: «Отпуска» и «Персонал», но ИИ запрещён (ai: none);
--   OW — Olga Inhaberin: владелец с ai: none (владельцу ИИ открыт всегда);
--   IN — Ingo Inaktiv:   участник с «Персоналом», снят (is_active = false);
--   PF — Paul Plattform: платформа и участник AI Smoke с «Персоналом»;
--   X  — Xenia Fremd:    «Отпуска» и «Персонал» в AI Fremd;
--   OF — Otto Aus:       «Отпуска» в AI Aus;  OD — Oda Depot: «Отпуска» в AI Aus Nord.
--   Сотрудники AI Smoke: Anna Alt (больничный три года назад), Berta Grenze (кончился
--   31 декабря позапрошлого года), Carla Kante (кончился 1 января прошлого года), Dora
--   Neulich (месяц назад), Emil Jetzt (идёт, без даты окончания), Frieda Bald (начнётся через
--   пять дней), Gerd Gesund (ни одного), Hugo Archiv (в архиве, болел месяц назад).
--   В AI Fremd — Ylva Fremd с больничным месяц назад.

\set QUIET on
\set ON_ERROR_STOP on

begin;

-- ═══ Помощники смоука (схема живёт только в этой транзакции) ════════════════
create schema smoke;
grant usage on schema smoke to authenticated;

create function smoke.put(p_key text, p_val uuid) returns uuid language plpgsql as $$
begin
  perform set_config('smoke.' || p_key, p_val::text, true);
  return p_val;
end $$;

create function smoke.id(p_key text) returns uuid language plpgsql stable as $$
declare v text := nullif(current_setting('smoke.' || p_key, true), '');
begin
  if v is null then raise exception 'SMOKE FAIL: нет id %', p_key; end if;
  return v::uuid;
end $$;

create function smoke.as_user(p_key text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', smoke.id(p_key), 'role', 'authenticated', 'aal', 'aal1')::text, true);
end $$;

create function smoke.ok(p_label text, p_cond boolean) returns void language plpgsql as $$
begin
  if not coalesce(p_cond, false) then
    raise exception 'SMOKE FAIL [%]: условие не выполнено', p_label;
  end if;
  raise notice 'ok  %', p_label;
end $$;

-- Итог запроса ассистента одной строкой: число строк либо «SQLSTATE|текст отказа».
create function smoke.ai_state(p_org text, p_sql text) returns text language plpgsql as $$
begin
  return 'rows:' || jsonb_array_length(ai.run_query(p_sql, smoke.id(p_org)))::text;
exception when others then
  return sqlstate || '|' || sqlerrm;
end $$;

-- Имена сотрудников с больничными, которые видит спрашивающий, — через запятую по алфавиту.
create function smoke.sick_names(p_org text) returns text language plpgsql as $$
declare v jsonb;
begin
  v := ai.run_query($q$select employee from ai.absences where kind = 'sick' order by employee$q$, smoke.id(p_org));
  return coalesce((select string_agg(t.item ->> 'employee', ', ' order by t.item ->> 'employee')
                     from jsonb_array_elements(v) as t(item)), '');
exception when others then
  return sqlstate || '|' || sqlerrm;
end $$;

grant execute on all functions in schema smoke to authenticated;

-- ═══ Сцена (postgres) ═══════════════════════════════════════════════════════
select smoke.put('S',  'a2880000-0000-4000-8000-000000000001'),
       smoke.put('HR', 'a2880000-0000-4000-8000-000000000002'),
       smoke.put('HO', 'a2880000-0000-4000-8000-000000000003'),
       smoke.put('AD', 'a2880000-0000-4000-8000-000000000004'),
       smoke.put('BN', 'a2880000-0000-4000-8000-000000000005'),
       smoke.put('OW', 'a2880000-0000-4000-8000-000000000006'),
       smoke.put('IN', 'a2880000-0000-4000-8000-000000000007'),
       smoke.put('PF', 'a2880000-0000-4000-8000-000000000008'),
       smoke.put('X',  'a2880000-0000-4000-8000-000000000009'),
       smoke.put('OF', 'a2880000-0000-4000-8000-00000000000a'),
       smoke.put('OD', 'a2880000-0000-4000-8000-00000000000b'),
       smoke.put('A',   'b2880000-0000-4000-8000-000000000001'),
       smoke.put('B',   'b2880000-0000-4000-8000-000000000002'),
       smoke.put('OFF', 'b2880000-0000-4000-8000-000000000003'),
       smoke.put('OFFD', 'b2880000-0000-4000-8000-000000000004'),
       smoke.put('E1', 'c2880000-0000-4000-8000-000000000001'),
       smoke.put('E2', 'c2880000-0000-4000-8000-000000000002'),
       smoke.put('E3', 'c2880000-0000-4000-8000-000000000003'),
       smoke.put('E4', 'c2880000-0000-4000-8000-000000000004'),
       smoke.put('E5', 'c2880000-0000-4000-8000-000000000005'),
       smoke.put('E6', 'c2880000-0000-4000-8000-000000000006'),
       smoke.put('E7', 'c2880000-0000-4000-8000-000000000007'),
       smoke.put('E8', 'c2880000-0000-4000-8000-000000000008'),
       smoke.put('EX', 'c2880000-0000-4000-8000-000000000009') \g /dev/null

do $$
declare
  v_y int := extract(year from current_date)::int;
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  select smoke.id(k), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'smoke-' || lower(k) || '@assistant.test', jsonb_build_object('full_name', n), now(), now()
    from (values ('S', 'Sven Planer'), ('HR', 'Hanna Personal'), ('HO', 'Holger Nurpersonal'), ('AD', 'Ada Admin'),
                 ('BN', 'Bernd Gesperrt'), ('OW', 'Olga Inhaberin'), ('IN', 'Ingo Inaktiv'), ('PF', 'Paul Plattform'),
                 ('X', 'Xenia Fremd'), ('OF', 'Otto Aus'), ('OD', 'Oda Depot')) as u(k, n);

  insert into public.organizations (id, name, location_name) values
    (smoke.id('A'),   'AI Smoke', 'Zentrale'),
    (smoke.id('B'),   'AI Fremd', null),
    (smoke.id('OFF'), 'AI Aus',   'Zentrale');
  insert into public.organizations (id, name, parent_id) values
    (smoke.id('OFFD'), 'AI Aus Nord', smoke.id('OFF'));
  update public.organizations set ai_enabled = false where id = smoke.id('OFF');

  insert into public.organization_members (organization_id, user_id, is_owner, is_active, module_access) values
    (smoke.id('A'),    smoke.id('S'),  false, true,  '{"scheduling":"view"}'),
    (smoke.id('A'),    smoke.id('HR'), false, true,  '{"scheduling":"view","hr":"view"}'),
    (smoke.id('A'),    smoke.id('HO'), false, true,  '{"hr":"edit"}'),
    (smoke.id('A'),    smoke.id('AD'), false, true,  '{"admin":"edit"}'),
    (smoke.id('A'),    smoke.id('BN'), false, true,  '{"scheduling":"view","hr":"view","ai":"none"}'),
    (smoke.id('A'),    smoke.id('OW'), true,  true,  '{"ai":"none"}'),
    (smoke.id('A'),    smoke.id('IN'), false, false, '{"scheduling":"view","hr":"view"}'),
    (smoke.id('A'),    smoke.id('PF'), false, true,  '{"scheduling":"view","hr":"view"}'),
    (smoke.id('B'),    smoke.id('X'),  false, true,  '{"scheduling":"view","hr":"view"}'),
    (smoke.id('OFF'),  smoke.id('OF'), false, true,  '{"scheduling":"view"}'),
    (smoke.id('OFFD'), smoke.id('OD'), false, true,  '{"scheduling":"view"}');
  insert into public.platform_admins (user_id) values (smoke.id('PF'));

  insert into public.employees (id, organization_id, full_name) values
    (smoke.id('E1'), smoke.id('A'), 'Anna Alt'),
    (smoke.id('E2'), smoke.id('A'), 'Berta Grenze'),
    (smoke.id('E3'), smoke.id('A'), 'Carla Kante'),
    (smoke.id('E4'), smoke.id('A'), 'Dora Neulich'),
    (smoke.id('E5'), smoke.id('A'), 'Emil Jetzt'),
    (smoke.id('E6'), smoke.id('A'), 'Frieda Bald'),
    (smoke.id('E7'), smoke.id('A'), 'Gerd Gesund'),
    (smoke.id('E8'), smoke.id('A'), 'Hugo Archiv'),
    (smoke.id('EX'), smoke.id('B'), 'Ylva Fremd');
  update public.employees set archived_at = now() where id = smoke.id('E8');

  insert into public.sick_leaves (organization_id, employee_id, starts_on, ends_on, note) values
    (smoke.id('A'), smoke.id('E1'), make_date(v_y - 3, 6, 1),   make_date(v_y - 3, 6, 5),   'SMOKE-GRUND-ALT'),
    (smoke.id('A'), smoke.id('E2'), make_date(v_y - 2, 12, 20), make_date(v_y - 2, 12, 31), 'SMOKE-GRUND-GRENZE'),
    (smoke.id('A'), smoke.id('E3'), make_date(v_y - 2, 12, 20), make_date(v_y - 1, 1, 1),   'SMOKE-GRUND-KANTE'),
    (smoke.id('A'), smoke.id('E4'), current_date - 40,          current_date - 35,          'SMOKE-GRUND-NEULICH'),
    (smoke.id('A'), smoke.id('E5'), current_date - 2,           null,                       'SMOKE-GRUND-JETZT'),
    (smoke.id('A'), smoke.id('E6'), current_date + 5,           current_date + 7,           'SMOKE-GRUND-BALD'),
    (smoke.id('A'), smoke.id('E8'), current_date - 40,          current_date - 35,          'SMOKE-GRUND-ARCHIV'),
    (smoke.id('B'), smoke.id('EX'), current_date - 40,          current_date - 35,          'SMOKE-GRUND-FREMD');
end $$;

-- ═══ 288. sick_history_needs_hr ═════════════════════════════════════════════
-- Идущие и будущие больничные видит каждый, кому открыта витрина; прошлые — только право
-- «Персонал» (владелец и админ — тоже), не глубже 1 января прошлого года.
set local role authenticated;
do $$
declare v text;
begin
  perform smoke.as_user('S');
  v := smoke.sick_names('A');
  perform smoke.ok('sick_history_needs_hr: без «Персонала» — только идущий и будущий (' || v || ')',
    v = 'Emil Jetzt, Frieda Bald');

  perform smoke.as_user('HR');
  v := smoke.sick_names('A');
  perform smoke.ok('sick_history_needs_hr: «Персонал» видит прошлые за текущий и прошлый год; граница — 1 января прошлого года включительно (' || v || ')',
    v = 'Carla Kante, Dora Neulich, Emil Jetzt, Frieda Bald');
  perform smoke.ok('sick_history_needs_hr: больничный, кончившийся 31 декабря позапрошлого года, и трёхлетней давности не виден и «Персоналу»',
    position('Berta Grenze' in v) = 0 and position('Anna Alt' in v) = 0);
  perform smoke.ok('sick_history_needs_hr: сотрудник в архиве в витрину не попадает',
    position('Hugo Archiv' in v) = 0);

  perform smoke.as_user('AD');
  v := smoke.sick_names('A');
  perform smoke.ok('sick_history_needs_hr: админ фирмы без ключа hr видит то же, что «Персонал» (' || v || ')',
    v = 'Carla Kante, Dora Neulich, Emil Jetzt, Frieda Bald');

  perform smoke.as_user('OW');
  v := smoke.sick_names('A');
  perform smoke.ok('sick_history_needs_hr: владелец видит историю, и ai: none ему ИИ не закрывает (' || v || ')',
    v = 'Carla Kante, Dora Neulich, Emil Jetzt, Frieda Bald');

  perform smoke.as_user('HO');
  v := smoke.sick_names('A');
  perform smoke.ok('sick_history_needs_hr: «Персонал» без «Отпусков» витрину не открывает — отказ называет раздел (' || v || ')',
    v = '42501|module_forbidden:scheduling');

  perform smoke.as_user('PF');
  v := smoke.sick_names('A');
  perform smoke.ok('sick_history_needs_hr: аккаунт платформы больничных не видит вовсе, даже с «Персоналом» (' || v || ')',
    v = '');
  perform smoke.ok('sick_history_needs_hr: но людей без больничных платформа в витрине видит (не «никого нет»)',
    smoke.ai_state('A', 'select employee from ai.absences') like 'rows:%'
    and smoke.ai_state('A', 'select employee from ai.absences') <> 'rows:0');

  perform smoke.as_user('X');
  v := smoke.sick_names('B');
  perform smoke.ok('sick_history_needs_hr: чужая фирма видит только своё (' || v || ')',
    v = 'Ylva Fremd');
  perform smoke.ok('sick_history_needs_hr: и в AI Smoke её не пускают',
    smoke.sick_names('A') = '42501|not_a_member');
end $$;

-- Дни и поля: у прошлого больничного — календарные дни, причины и скана в витрине нет.
do $$
declare
  v jsonb;
  v_none text;
begin
  perform smoke.as_user('HR');
  v := ai.run_query($q$select * from ai.absences where employee = 'Dora Neulich' and kind = 'sick'$q$, smoke.id('A'));
  perform smoke.ok('sick_history_fields: один больничный, шесть календарных дней, статус approved',
    jsonb_array_length(v) = 1 and (v -> 0 ->> 'days')::int = 6 and v -> 0 ->> 'status' = 'approved');
  perform smoke.ok('sick_history_fields: колонки витрины прежние — причины, заметки и скана среди них нет',
    (select array_agg(t.k order by t.k) from jsonb_object_keys(v -> 0) as t(k))
      = array['days', 'employee', 'ends_on', 'job_role', 'kind', 'starts_on', 'status', 'year']
    and position('SMOKE-GRUND' in v::text) = 0);
  -- «Кто за год не брал больничный»: человек без больничных стоит в витрине строкой с kind = null.
  select string_agg(t.item ->> 'employee', ', ' order by t.item ->> 'employee') into v_none
    from jsonb_array_elements(ai.run_query(
      $q$select employee from ai.absences group by employee
         having count(*) filter (where kind = 'sick') = 0 order by employee$q$,
      smoke.id('A'))) as t(item);
  perform smoke.ok('sick_history_fields: «кто за год не брал больничный» решается запросом — Gerd Gesund в ответе, Dora Neulich нет (' || v_none || ')',
    position('Gerd Gesund' in v_none) > 0 and position('Dora Neulich' in v_none) = 0);
end $$;

-- ═══ 288. ai_switch_in_database ═════════════════════════════════════════════
-- Выключатель ИИ фирмы и запрет ИИ человеку держит сама функция: она выдана каждому
-- вошедшему и зовётся напрямую через API, мимо приложения.
do $$
declare v text;
begin
  perform smoke.as_user('BN');
  v := smoke.ai_state('A', 'select employee from ai.absences');
  perform smoke.ok('ai_switch_in_database: человеку с ai: none функция отказывает (' || v || ')',
    v = '42501|ai_disabled');

  perform smoke.as_user('OF');
  v := smoke.ai_state('OFF', 'select employee from ai.absences');
  perform smoke.ok('ai_switch_in_database: у фирмы ИИ выключен — отказ (' || v || ')',
    v = '42501|ai_disabled');

  perform smoke.as_user('OD');
  v := smoke.ai_state('OFFD', 'select employee from ai.absences');
  perform smoke.ok('ai_switch_in_database: депо следует за головной компанией — отказ и при своей включённой галочке (' || v || ')',
    v = '42501|ai_disabled');

  perform smoke.as_user('IN');
  v := smoke.ai_state('A', 'select employee from ai.absences');
  perform smoke.ok('ai_switch_in_database: снятый участник — прежний отказ членства, а не новый (' || v || ')',
    v = '42501|not_a_member');

  perform smoke.as_user('S');
  perform smoke.ok('ai_switch_in_database: обычному участнику включённой фирмы запрос по-прежнему отвечает',
    smoke.ai_state('A', 'select employee from ai.absences limit 1') = 'rows:1');
  perform smoke.ok('ai_switch_in_database: помощника из запроса человека не вызвать',
    smoke.ai_state('A', format($q$select ai_allowed(%L) as m from ai.absences$q$, smoke.id('OFF'))) = '42501|forbidden_keyword'
    and smoke.ai_state('A', format($q$select ai.ai_allowed(%L) as m from ai.absences$q$, smoke.id('OFF'))) = '42501|forbidden_keyword');
end $$;

-- ═══ 288. generators_refused ════════════════════════════════════════════════
-- Проверяется ОТКАЗ: до исполнения дело не доходит, тяжёлой работы база не делает.
do $$
declare v text;
begin
  perform smoke.as_user('S');
  v := smoke.ai_state('A', 'select count(*) as n from generate_series(1, 10) g');
  perform smoke.ok('generators_refused: generate_series в from (' || v || ')', v = '42501|forbidden_keyword');
  v := smoke.ai_state('A', 'select generate_series(1, 10) as n from ai.absences');
  perform smoke.ok('generators_refused: generate_series в списке выборки (' || v || ')', v = '42501|forbidden_keyword');
  v := smoke.ai_state('A', 'select GENERATE_SERIES (1, 10) as n from ai.absences');
  perform smoke.ok('generators_refused: регистр и пробел перед скобкой не помогают (' || v || ')', v = '42501|forbidden_keyword');
  v := smoke.ai_state('A', 'select generate_subscripts(array[1, 2], 1) as n from ai.absences');
  perform smoke.ok('generators_refused: generate_subscripts (' || v || ')', v = '42501|forbidden_keyword');
  v := smoke.ai_state('A', 'with recursive t as (select 1 as n union all select n + 1 from t where n < 3) select n from t');
  perform smoke.ok('generators_refused: рекурсивный CTE (' || v || ')', v = '42501|forbidden_keyword');
  perform smoke.ok('generators_refused: обычный CTE и группировка по месяцам работают как раньше',
    smoke.ai_state('A', $q$with m as (select date_trunc('month', starts_on) as mon, count(*) as n
                                        from ai.absences where kind is not null group by 1)
                           select mon, n from m order by mon$q$) like 'rows:%');
end $$;
reset role;

-- ═══ 288. schema_288 ════════════════════════════════════════════════════════
do $$
begin
  perform smoke.ok('schema_288: предел времени 4 с стоит настройкой обёртки public.ai_run_query',
    (select proconfig from pg_proc where oid = 'public.ai_run_query(text, uuid, integer)'::regprocedure)
      @> array['statement_timeout=4s']);
  perform smoke.ok('schema_288: ai.run_query по-прежнему исполняется от ai_reader и выдана только authenticated',
    (select r.rolname from pg_proc p join pg_roles r on r.oid = p.proowner
      where p.oid = 'ai.run_query(text, uuid, integer)'::regprocedure) = 'ai_reader'
    and has_function_privilege('authenticated', 'ai.run_query(text, uuid, integer)', 'execute')
    and not has_function_privilege('anon', 'ai.run_query(text, uuid, integer)', 'execute'));
  perform smoke.ok('schema_288: помощник ai_allowed выдан ai_reader и закрыт от anon',
    has_function_privilege('ai_reader', 'ai.ai_allowed(uuid)', 'execute')
    and not has_function_privilege('anon', 'ai.ai_allowed(uuid)', 'execute'));
  perform smoke.ok('schema_288: витрина ai.absences осталась с барьером и выдана ai_reader',
    (select 'security_barrier=true' = any (c.reloptions) from pg_class c
      where c.oid = 'ai.absences'::regclass)
    and has_table_privilege('ai_reader', 'ai.absences', 'select'));
  perform smoke.ok('schema_288: журнала ai_feedback больше нет',
    to_regclass('public.ai_feedback') is null);
end $$;

rollback;
\echo ASSISTANT GUARDS SMOKE OK
