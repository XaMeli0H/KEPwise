-- Смоук мастерской (миграция 246 и далее): склад и оборудование на фирме, на живой базе.
--
-- Запуск (локальный стек):
--   docker exec -i supabase_db_kepwise psql -U postgres -d postgres -v ON_ERROR_STOP=1 < scripts/workshop-smoke.sql
-- Последняя строка вывода — `WORKSHOP SMOKE OK`. Любая неудача — исключение
-- `SMOKE FAIL [метка]: …` и остановка.
--
-- Скрипт самодостаточен: свои пользователи, фирмы и позиции — всё внутри
-- begin … rollback, база после прогона прежняя (строк «WS Smoke» не остаётся).
-- Пользователь имитируется как в scripts/inventory-smoke.sql:
-- `set local role authenticated` + `request.jwt.claims`.
--
-- Сцена:
--   WS Smoke (головная, «Zentrale») + депо WS Smoke Nord и WS Smoke Süd; чужая фирма WS Fremd.
--   M — Mia Meister: «Мастерская: изменять» только в Süd (не член головной);
--   F — Finn Fuhrpark: «Автопарк: изменять» только в Nord;
--   N — Nora Niemand: участник головной без «Мастерской» и без «Автопарка»;
--   X — Xaver Fremd: «Мастерская: изменять» в WS Fremd.
--
-- Секции 246: stock_is_company_wide, stock_head_only, movement_author_enforced,
-- free_out_needs_reason, no_rights_sees_nothing, journals_append_only,
-- company_immutable, other_company.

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

-- Ожидаемый отказ: точный текст SQLERRM.
create function smoke.expect(p_label text, p_code text, p_sql text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm = p_code then
      raise notice 'ok  % → %', p_label, p_code;
      return;
    end if;
    raise exception 'SMOKE FAIL [%]: ждали %, получили % (%)', p_label, p_code, sqlerrm, sqlstate;
  end;
  raise exception 'SMOKE FAIL [%]: ждали %, вызов прошёл', p_label, p_code;
end $$;

-- Сколько строк задел запрос (UPDATE/DELETE под RLS: отказ политики — ноль строк без ошибки).
create function smoke.affected(p_sql text) returns bigint language plpgsql as $$
declare v bigint;
begin
  execute p_sql;
  get diagnostics v = row_count;
  return v;
end $$;

grant execute on all functions in schema smoke to authenticated;

-- ═══ Сцена (postgres) ═══════════════════════════════════════════════════════
select smoke.put('M',  'a2460000-0000-4000-8000-000000000001'),
       smoke.put('F',  'a2460000-0000-4000-8000-000000000002'),
       smoke.put('N',  'a2460000-0000-4000-8000-000000000003'),
       smoke.put('X',  'a2460000-0000-4000-8000-000000000004'),
       smoke.put('H',  'b2460000-0000-4000-8000-000000000001'),
       smoke.put('HN', 'b2460000-0000-4000-8000-000000000002'),
       smoke.put('HS', 'b2460000-0000-4000-8000-000000000003'),
       smoke.put('FR', 'b2460000-0000-4000-8000-000000000004'),
       smoke.put('I1', 'c2460000-0000-4000-8000-000000000001'),
       smoke.put('IX', 'c2460000-0000-4000-8000-000000000002'),
       smoke.put('MV1', 'd2460000-0000-4000-8000-000000000001'),
       smoke.put('E1', 'e2460000-0000-4000-8000-000000000001'),
       smoke.put('EX', 'e2460000-0000-4000-8000-000000000002'),
       smoke.put('CH1', 'f2460000-0000-4000-8000-000000000001') \g /dev/null

do $$
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values
    (smoke.id('M'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-m@workshop.test', '{"full_name":"Mia Meister"}', now(), now()),
    (smoke.id('F'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-f@workshop.test', '{"full_name":"Finn Fuhrpark"}', now(), now()),
    (smoke.id('N'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-n@workshop.test', '{"full_name":"Nora Niemand"}', now(), now()),
    (smoke.id('X'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-x@workshop.test', '{"full_name":"Xaver Fremd"}', now(), now());

  insert into public.organizations (id, name, location_name) values
    (smoke.id('H'),  'WS Smoke', 'Zentrale'),
    (smoke.id('FR'), 'WS Fremd', null);
  insert into public.organizations (id, name, parent_id) values
    (smoke.id('HN'), 'WS Smoke Nord', smoke.id('H')),
    (smoke.id('HS'), 'WS Smoke Süd',  smoke.id('H'));

  insert into public.organization_members (organization_id, user_id, is_owner, module_access) values
    (smoke.id('HS'), smoke.id('M'), false, '{"maintenance":"edit"}'),
    (smoke.id('HN'), smoke.id('F'), false, '{"fleet":"edit"}'),
    (smoke.id('H'),  smoke.id('N'), false, '{"hr":"edit"}'),
    (smoke.id('FR'), smoke.id('X'), false, '{"maintenance":"edit"}');
end $$;

-- ═══ 246. stock_is_company_wide ═════════════════════════════════════════════
-- Мастер из депо (право только в Süd) ведёт склад и оборудование всей фирмы: строки
-- лежат на головной. Чужая фирма их не видит и в них не пишет.
set local role authenticated;
do $$
begin
  perform smoke.as_user('M');
  insert into public.workshop_items (id, company_id, name, compatible_models)
  values (smoke.id('I1'), smoke.id('H'), 'WS Smoke Bremsbelag',
          '[{"make":"MERCEDES-BENZ","model":"Sprinter","make_key":"mercedes-benz","model_key":"sprinter","year_from":2019}]');
  insert into public.workshop_movements (id, company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by)
  values (smoke.id('MV1'), smoke.id('H'), smoke.id('I1'), 'in', 4, 25.50, current_date, smoke.id('M'));
  insert into public.workshop_equipment (id, company_id, name, uvv_interval_months)
  values (smoke.id('E1'), smoke.id('H'), 'WS Smoke Hebebühne', 12);
  insert into public.workshop_equipment_checks (id, company_id, equipment_id, checked_on, recorded_by)
  values (smoke.id('CH1'), smoke.id('H'), smoke.id('E1'), current_date, smoke.id('M'));

  perform smoke.ok('stock_is_company_wide: M (право только в Süd) видит позицию, движение, оборудование и проверку фирмы',
    (select count(*) from public.workshop_items where id = smoke.id('I1')) = 1
    and (select count(*) from public.workshop_movements where id = smoke.id('MV1')) = 1
    and (select count(*) from public.workshop_equipment where id = smoke.id('E1')) = 1
    and (select count(*) from public.workshop_equipment_checks where id = smoke.id('CH1')) = 1);
  perform smoke.ok('stock_is_company_wide: M правит позицию и оборудование фирмы',
    smoke.affected($q$update public.workshop_items set note = 'Regal 3' where id = smoke.id('I1')$q$) = 1
    and smoke.affected($q$update public.workshop_equipment set description = 'Halle 1' where id = smoke.id('E1')$q$) = 1);

  perform smoke.as_user('X');
  perform smoke.ok('stock_is_company_wide: X (чужая фирма) не видит ни одной из четырёх таблиц WS Smoke',
    (select count(*) from public.workshop_items where company_id = smoke.id('H')) = 0
    and (select count(*) from public.workshop_movements where company_id = smoke.id('H')) = 0
    and (select count(*) from public.workshop_equipment where company_id = smoke.id('H')) = 0
    and (select count(*) from public.workshop_equipment_checks where company_id = smoke.id('H')) = 0);
  perform smoke.expect('stock_is_company_wide: X не заводит позицию в чужой фирме',
    'new row violates row-level security policy for table "workshop_items"',
    $q$insert into public.workshop_items (company_id, name) values (smoke.id('H'), 'WS Smoke fremd')$q$);
  perform smoke.ok('stock_is_company_wide: X не правит позицию чужой фирмы (ноль строк)',
    smoke.affected($q$update public.workshop_items set note = 'x' where id = smoke.id('I1')$q$) = 0);

  -- X заводит своё — оно понадобится секции other_company.
  insert into public.workshop_items (id, company_id, name) values (smoke.id('IX'), smoke.id('FR'), 'WS Fremd Filter');
  insert into public.workshop_equipment (id, company_id, name) values (smoke.id('EX'), smoke.id('FR'), 'WS Fremd Kompressor');
end $$;

-- ═══ 246. stock_head_only ═══════════════════════════════════════════════════
-- Строки мастерской — только на головной организации: депо складом не владеет.
do $$
begin
  perform smoke.as_user('M');
  perform smoke.expect('stock_head_only: позиция на депо Süd', 'workshop_head_only',
    $q$insert into public.workshop_items (company_id, name) values (smoke.id('HS'), 'WS Smoke Depot')$q$);
  perform smoke.expect('stock_head_only: движение на депо Süd', 'workshop_head_only',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by)
       values (smoke.id('HS'), smoke.id('I1'), 'in', 1, current_date, smoke.id('M'))$q$);
  perform smoke.expect('stock_head_only: оборудование на депо Süd', 'workshop_head_only',
    $q$insert into public.workshop_equipment (company_id, name) values (smoke.id('HS'), 'WS Smoke Depot')$q$);
  perform smoke.expect('stock_head_only: проверка на депо Süd', 'workshop_head_only',
    $q$insert into public.workshop_equipment_checks (company_id, equipment_id, checked_on, recorded_by)
       values (smoke.id('HS'), smoke.id('E1'), current_date, smoke.id('M'))$q$);
end $$;

-- ═══ 246. movement_author_enforced ══════════════════════════════════════════
-- Автор записи журнала — тот, кто её пишет (потеряно в 083, возвращено в 246).
do $$
begin
  perform smoke.as_user('M');
  perform smoke.expect('movement_author_enforced: движение от чужого имени',
    'new row violates row-level security policy for table "workshop_movements"',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by)
       values (smoke.id('H'), smoke.id('I1'), 'in', 1, current_date, smoke.id('F'))$q$);
  perform smoke.expect('movement_author_enforced: проверка от чужого имени',
    'new row violates row-level security policy for table "workshop_equipment_checks"',
    $q$insert into public.workshop_equipment_checks (company_id, equipment_id, checked_on, recorded_by)
       values (smoke.id('H'), smoke.id('E1'), current_date, smoke.id('F'))$q$);
end $$;

-- ═══ 246. free_out_needs_reason ═════════════════════════════════════════════
-- Расход без записи о работе обязан объяснить, куда ушла запчасть.
do $$
begin
  perform smoke.as_user('M');
  perform smoke.expect('free_out_needs_reason: расход без причины',
    'new row for relation "workshop_movements" violates check constraint "workshop_movements_free_out_reason_check"',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by)
       values (smoke.id('H'), smoke.id('I1'), 'out', 1, current_date, smoke.id('M'))$q$);
  perform smoke.expect('free_out_needs_reason: причина из пробелов',
    'new row for relation "workshop_movements" violates check constraint "workshop_movements_free_out_reason_check"',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, reason)
       values (smoke.id('H'), smoke.id('I1'), 'out', 1, current_date, smoke.id('M'), '   ')$q$);
  perform smoke.ok('free_out_needs_reason: расход с причиной проходит',
    smoke.affected($q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, reason)
       values (smoke.id('H'), smoke.id('I1'), 'out', 1, current_date, smoke.id('M'), 'Beschädigt beim Auspacken')$q$) = 1);
  perform smoke.ok('free_out_needs_reason: приход причины не требует',
    smoke.affected($q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by)
       values (smoke.id('H'), smoke.id('I1'), 'in', 2, current_date, smoke.id('M'))$q$) = 1);
end $$;

-- ═══ 246. no_rights_sees_nothing ════════════════════════════════════════════
-- Без «Мастерской» склад и оборудование не видны: ни участнику головной, ни «Автопарку».
do $$
begin
  perform smoke.as_user('N');
  perform smoke.ok('no_rights_sees_nothing: N (участник головной без права) — ноль строк во всех четырёх',
    (select count(*) from public.workshop_items) = 0
    and (select count(*) from public.workshop_movements) = 0
    and (select count(*) from public.workshop_equipment) = 0
    and (select count(*) from public.workshop_equipment_checks) = 0);
  perform smoke.expect('no_rights_sees_nothing: N не заводит позицию',
    'new row violates row-level security policy for table "workshop_items"',
    $q$insert into public.workshop_items (company_id, name) values (smoke.id('H'), 'WS Smoke N')$q$);

  perform smoke.as_user('F');
  perform smoke.ok('no_rights_sees_nothing: F (только «Автопарк» в Nord) — ноль строк во всех четырёх',
    (select count(*) from public.workshop_items) = 0
    and (select count(*) from public.workshop_movements) = 0
    and (select count(*) from public.workshop_equipment) = 0
    and (select count(*) from public.workshop_equipment_checks) = 0);
  perform smoke.expect('no_rights_sees_nothing: F не пишет движение',
    'new row violates row-level security policy for table "workshop_movements"',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by)
       values (smoke.id('H'), smoke.id('I1'), 'in', 1, current_date, smoke.id('F'))$q$);
end $$;

-- ═══ 246. journals_append_only ══════════════════════════════════════════════
-- Движения и проверки только дописываются; позиции и оборудование не удаляются (архив).
do $$
begin
  perform smoke.as_user('M');
  perform smoke.ok('journals_append_only: движение не правится и не удаляется',
    smoke.affected($q$update public.workshop_movements set quantity = 99 where id = smoke.id('MV1')$q$) = 0
    and smoke.affected($q$delete from public.workshop_movements where id = smoke.id('MV1')$q$) = 0);
  perform smoke.ok('journals_append_only: проверка не правится и не удаляется',
    smoke.affected($q$update public.workshop_equipment_checks set note = 'x' where id = smoke.id('CH1')$q$) = 0
    and smoke.affected($q$delete from public.workshop_equipment_checks where id = smoke.id('CH1')$q$) = 0);
  perform smoke.ok('journals_append_only: позиция и оборудование не удаляются',
    smoke.affected($q$delete from public.workshop_items where id = smoke.id('I1')$q$) = 0
    and smoke.affected($q$delete from public.workshop_equipment where id = smoke.id('E1')$q$) = 0);
end $$;
reset role;

-- ═══ 246. company_immutable / other_company (postgres: триггер держит и служебную роль) ══
do $$
begin
  perform smoke.expect('company_immutable: позицию не унести в другую фирму', 'company_immutable',
    $q$update public.workshop_items set company_id = smoke.id('FR') where id = smoke.id('I1')$q$);
  perform smoke.expect('company_immutable: движение', 'company_immutable',
    $q$update public.workshop_movements set company_id = smoke.id('FR') where id = smoke.id('MV1')$q$);
  perform smoke.expect('company_immutable: оборудование', 'company_immutable',
    $q$update public.workshop_equipment set company_id = smoke.id('FR') where id = smoke.id('E1')$q$);
  perform smoke.expect('company_immutable: проверка', 'company_immutable',
    $q$update public.workshop_equipment_checks set company_id = smoke.id('FR') where id = smoke.id('CH1')$q$);

  perform smoke.expect('other_company: движение по позиции чужой фирмы', 'other_company',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by)
       values (smoke.id('H'), smoke.id('IX'), 'in', 1, current_date, smoke.id('M'))$q$);
  perform smoke.expect('other_company: проверка оборудования чужой фирмы', 'other_company',
    $q$insert into public.workshop_equipment_checks (company_id, equipment_id, checked_on, recorded_by)
       values (smoke.id('H'), smoke.id('EX'), current_date, smoke.id('M'))$q$);
  perform smoke.expect('other_company: движение не переложить на позицию чужой фирмы', 'other_company',
    $q$update public.workshop_movements set item_id = smoke.id('IX') where id = smoke.id('MV1')$q$);
end $$;

-- ═══ 246. Схема: чего больше нет и что появилось ═════════════════════════════
do $$
begin
  perform smoke.ok('schema: organization_id ушёл из четырёх таблиц, vehicle_id — из движений',
    not exists (
      select 1 from information_schema.columns
       where table_schema = 'public'
         and ((table_name in ('workshop_items', 'workshop_movements', 'workshop_equipment', 'workshop_equipment_checks')
               and column_name = 'organization_id')
           or (table_name = 'workshop_movements' and column_name = 'vehicle_id'))));
  perform smoke.ok('schema: у каждой из четырёх таблиц индекс с company_id первым',
    (select count(distinct c.relname)
       from pg_index i
       join pg_class c on c.oid = i.indrelid
       join pg_attribute a on a.attrelid = c.oid and a.attnum = i.indkey[0]
      where c.relnamespace = 'public'::regnamespace
        and c.relname in ('workshop_items', 'workshop_movements', 'workshop_equipment', 'workshop_equipment_checks')
        and a.attname = 'company_id') = 4);
  perform smoke.ok('schema: у журналов нет политик update/delete, у справочников — delete',
    not exists (
      select 1 from pg_policies
       where schemaname = 'public'
         and ((tablename in ('workshop_movements', 'workshop_equipment_checks') and cmd in ('UPDATE', 'DELETE', 'ALL'))
           or (tablename in ('workshop_items', 'workshop_equipment') and cmd in ('DELETE', 'ALL')))));
end $$;

rollback;

\pset tuples_only on
\pset format unaligned
select 'WORKSHOP SMOKE OK';
