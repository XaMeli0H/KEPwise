-- Смоук мастерской (миграции 246–247 и далее): склад и оборудование на фирме, схема
-- ремонтов в три этапа — на живой базе.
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
--   X — Xaver Fremd: «Мастерская: изменять» в WS Fremd;
--   V — Vera Viewer: «Мастерская: только просмотр» в Nord.
--   Машина WS-SM 247 стоит в Nord, WS-FR 1 — в чужой фирме; пункт регламента
--   «Ölwechsel» — на головной.
--
-- Секции 246: stock_is_company_wide, stock_head_only, movement_author_enforced,
-- free_out_needs_reason, no_rights_sees_nothing, journals_append_only,
-- company_immutable, other_company, view_only_cannot_write (ревью 246).
-- Секции 247: repairs_client_write_closed, repair_company_follows_vehicle,
-- resets_unique_live, repair_parts_shape, movement_part_other_company,
-- movement_part_item_mismatch, repair_journal, odometer_source_repair,
-- client_cannot_link_movement_to_part, schema_247.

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
       smoke.put('V',  'a2460000-0000-4000-8000-000000000005'),
       smoke.put('VEH', 'a2470000-0000-4000-8000-000000000001'),
       smoke.put('SP1', 'a2470000-0000-4000-8000-000000000002'),
       smoke.put('R1',  'a2470000-0000-4000-8000-000000000003'),
       smoke.put('RX',  'a2470000-0000-4000-8000-000000000004'),
       smoke.put('P1',  'a2470000-0000-4000-8000-000000000005'),
       smoke.put('RS1', 'a2470000-0000-4000-8000-000000000006'),
       smoke.put('MV2', 'a2470000-0000-4000-8000-000000000007'),
       smoke.put('VX',  'a2470000-0000-4000-8000-000000000008'),
       smoke.put('PX',  'a2470000-0000-4000-8000-000000000009'),
       smoke.put('P2',  'a2470000-0000-4000-8000-00000000000a'),
       smoke.put('I2',  'a2470000-0000-4000-8000-00000000000b'),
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
    (smoke.id('X'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-x@workshop.test', '{"full_name":"Xaver Fremd"}', now(), now()),
    (smoke.id('V'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-v@workshop.test', '{"full_name":"Vera Viewer"}', now(), now());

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
    (smoke.id('FR'), smoke.id('X'), false, '{"maintenance":"edit"}'),
    (smoke.id('HN'), smoke.id('V'), false, '{"maintenance":"view"}');

  insert into public.vehicles (id, organization_id, fleet_number, plate_number)
  values (smoke.id('VEH'), smoke.id('HN'), 'WS-247', 'WS-SM 247'),
         (smoke.id('VX'),  smoke.id('FR'), 'WS-FR1', 'WS-FR 1');
  insert into public.service_plan_items (id, company_id, make, model, make_key, model_key, title, title_key, interval_km)
  values (smoke.id('SP1'), smoke.id('H'), 'MERCEDES-BENZ', 'Sprinter', 'mercedes-benz', 'sprinter', 'Ölwechsel', 'olwechsel', 30000);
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

-- ═══ 246/247. journals_append_only ══════════════════════════════════════════
-- Движения и проверки только дописываются; позиции и оборудование не удаляются (архив).
-- С 247 это держат права роли, а не одна RLS: отказ — «permission denied», не «ноль строк».
do $$
begin
  perform smoke.as_user('M');
  perform smoke.expect('journals_append_only: движение не правится', 'permission denied for table workshop_movements',
    $q$update public.workshop_movements set quantity = 99 where id = smoke.id('MV1')$q$);
  perform smoke.expect('journals_append_only: движение не удаляется', 'permission denied for table workshop_movements',
    $q$delete from public.workshop_movements where id = smoke.id('MV1')$q$);
  perform smoke.expect('journals_append_only: проверка не правится', 'permission denied for table workshop_equipment_checks',
    $q$update public.workshop_equipment_checks set note = 'x' where id = smoke.id('CH1')$q$);
  perform smoke.expect('journals_append_only: проверка не удаляется', 'permission denied for table workshop_equipment_checks',
    $q$delete from public.workshop_equipment_checks where id = smoke.id('CH1')$q$);
  perform smoke.expect('journals_append_only: позиция не удаляется', 'permission denied for table workshop_items',
    $q$delete from public.workshop_items where id = smoke.id('I1')$q$);
  perform smoke.expect('journals_append_only: оборудование не удаляется', 'permission denied for table workshop_equipment',
    $q$delete from public.workshop_equipment where id = smoke.id('E1')$q$);
end $$;

-- ═══ Ревью 246. view_only_cannot_write ══════════════════════════════════════
-- «Только просмотр» видит мастерскую фирмы, но не пишет: вставка — отказ политики,
-- правка — ноль строк (using политики update её строк не находит).
do $$
begin
  perform smoke.as_user('V');
  perform smoke.ok('view_only_cannot_write: V (просмотр в Nord) видит позицию, движение, оборудование и проверку фирмы',
    (select count(*) from public.workshop_items where id = smoke.id('I1')) = 1
    and (select count(*) from public.workshop_movements where id = smoke.id('MV1')) = 1
    and (select count(*) from public.workshop_equipment where id = smoke.id('E1')) = 1
    and (select count(*) from public.workshop_equipment_checks where id = smoke.id('CH1')) = 1);
  perform smoke.expect('view_only_cannot_write: V не заводит позицию',
    'new row violates row-level security policy for table "workshop_items"',
    $q$insert into public.workshop_items (company_id, name) values (smoke.id('H'), 'WS Smoke V')$q$);
  perform smoke.expect('view_only_cannot_write: V не пишет движение',
    'new row violates row-level security policy for table "workshop_movements"',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by)
       values (smoke.id('H'), smoke.id('I1'), 'in', 1, current_date, smoke.id('V'))$q$);
  perform smoke.expect('view_only_cannot_write: V не заводит оборудование',
    'new row violates row-level security policy for table "workshop_equipment"',
    $q$insert into public.workshop_equipment (company_id, name) values (smoke.id('H'), 'WS Smoke V')$q$);
  perform smoke.ok('view_only_cannot_write: V не правит позицию и оборудование (ноль строк)',
    smoke.affected($q$update public.workshop_items set note = 'v' where id = smoke.id('I1')$q$) = 0
    and smoke.affected($q$update public.workshop_equipment set description = 'v' where id = smoke.id('E1')$q$) = 0);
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

-- ═══ 247. repair_company_follows_vehicle (postgres — так пишут функции 248) ═══
-- Ремонт принадлежит машине: его организация при создании — организация машины
-- (иначе отказ), а company_id — головная её фирмы: его ставит триггер, подменить
-- нельзя, переезд между депо фирму не меняет.
do $$
declare v_company uuid;
begin
  insert into public.repairs (id, organization_id, vehicle_id, occurred_on, description, recorded_by)
  values (smoke.id('R1'), smoke.id('HN'), smoke.id('VEH'), current_date, 'WS Smoke Bremsen', smoke.id('F'));
  select company_id into v_company from public.repairs where id = smoke.id('R1');
  perform smoke.ok('repair_company_follows_vehicle: ремонт машины из Nord получает company_id головной',
    v_company = smoke.id('H'));
  perform smoke.ok('repair_company_follows_vehicle: умолчания — этап new, вид repair, причина breakdown',
    (select status = 'new' and kind = 'repair' and cause = 'breakdown' and cancel_reason = ''
       from public.repairs where id = smoke.id('R1')));

  -- Ремонт заводится только в организации своей машины.
  perform smoke.expect('repair_company_follows_vehicle: ремонт машины из Nord в чужой фирме', 'repair_vehicle_org_mismatch',
    $q$insert into public.repairs (organization_id, vehicle_id, occurred_on, description, recorded_by)
       values (smoke.id('FR'), smoke.id('VEH'), current_date, 'x', smoke.id('X'))$q$);
  perform smoke.expect('repair_company_follows_vehicle: ремонт машины из Nord в соседнем депо Süd', 'repair_vehicle_org_mismatch',
    $q$insert into public.repairs (organization_id, vehicle_id, occurred_on, description, recorded_by)
       values (smoke.id('HS'), smoke.id('VEH'), current_date, 'x', smoke.id('M'))$q$);
  perform smoke.expect('repair_company_follows_vehicle: ремонт не переложить на машину другой организации', 'repair_vehicle_org_mismatch',
    $q$update public.repairs set vehicle_id = smoke.id('VX') where id = smoke.id('R1')$q$);

  -- Чужой company_id во вставке и в правке заменяется вычисленным.
  insert into public.repairs (id, organization_id, company_id, vehicle_id, occurred_on, description, recorded_by)
  values (smoke.id('RX'), smoke.id('FR'), smoke.id('H'), smoke.id('VX'), current_date, 'WS Fremd Reparatur', smoke.id('X'));
  perform smoke.ok('repair_company_follows_vehicle: подложенный company_id заменён фирмой организации',
    (select company_id from public.repairs where id = smoke.id('RX')) = smoke.id('FR'));
  update public.repairs set company_id = smoke.id('FR') where id = smoke.id('R1');
  perform smoke.ok('repair_company_follows_vehicle: правка company_id не проходит мимо триггера',
    (select company_id from public.repairs where id = smoke.id('R1')) = smoke.id('H'));

  -- Запчасть: тот же триггер.
  insert into public.repair_parts (id, organization_id, company_id, repair_id, source, item_id, name, quantity, unit_price, created_by)
  values (smoke.id('P1'), smoke.id('HN'), smoke.id('FR'), smoke.id('R1'), 'stock', smoke.id('I1'), 'WS Smoke Bremsbelag', 2, 25.50, smoke.id('M'));
  perform smoke.ok('repair_company_follows_vehicle: запчасть получает company_id головной',
    (select company_id from public.repair_parts where id = smoke.id('P1')) = smoke.id('H'));

  -- Переезд машины в Süd (132/187 двигают organization_id ремонта и запчастей; машина
  -- к этому моменту уже перенесена, одна смена организации ремонта не сверяется).
  update public.repairs set organization_id = smoke.id('HS') where id = smoke.id('R1');
  update public.repair_parts set organization_id = smoke.id('HS') where id = smoke.id('P1');
  perform smoke.ok('repair_company_follows_vehicle: после переезда в Süd фирма прежняя',
    (select company_id from public.repairs where id = smoke.id('R1')) = smoke.id('H')
    and (select company_id from public.repair_parts where id = smoke.id('P1')) = smoke.id('H'));
  update public.repairs set organization_id = smoke.id('HN') where id = smoke.id('R1');
  update public.repair_parts set organization_id = smoke.id('HN') where id = smoke.id('P1');
end $$;

-- ═══ 247. resets_unique_live ════════════════════════════════════════════════
-- Один живой сброс пункта на ремонт; откатанная строка остаётся историей и новому не мешает.
do $$
begin
  insert into public.repair_service_resets (id, company_id, repair_id, item_id, vehicle_id, point_before)
  values (smoke.id('RS1'), smoke.id('H'), smoke.id('R1'), smoke.id('SP1'), smoke.id('VEH'), '{"existed":false}');
  perform smoke.expect('resets_unique_live: второй живой сброс того же пункта',
    'duplicate key value violates unique constraint "repair_service_resets_live_uidx"',
    $q$insert into public.repair_service_resets (company_id, repair_id, item_id, vehicle_id, point_before)
       values (smoke.id('H'), smoke.id('R1'), smoke.id('SP1'), smoke.id('VEH'), '{"last_done_odometer":1000}')$q$);
  update public.repair_service_resets set reverted_at = now() where id = smoke.id('RS1');
  perform smoke.ok('resets_unique_live: после отката пункт сбрасывается снова',
    smoke.affected($q$insert into public.repair_service_resets (company_id, repair_id, item_id, vehicle_id, point_before)
       values (smoke.id('H'), smoke.id('R1'), smoke.id('SP1'), smoke.id('VEH'), '{"last_done_odometer":1000}')$q$) = 1);
  perform smoke.expect('resets_unique_live: снимок обязателен',
    'null value in column "point_before" of relation "repair_service_resets" violates not-null constraint',
    $q$insert into public.repair_service_resets (company_id, repair_id, item_id, vehicle_id, point_before)
       values (smoke.id('H'), smoke.id('RX'), smoke.id('SP1'), smoke.id('VEH'), null)$q$);
end $$;

-- ═══ 247. repair_parts_shape ════════════════════════════════════════════════
do $$
begin
  perform smoke.expect('repair_parts_shape: запчасть со склада без позиции',
    'new row for relation "repair_parts" violates check constraint "repair_parts_stock_item_check"',
    $q$insert into public.repair_parts (organization_id, repair_id, source, name, quantity, created_by)
       values (smoke.id('HN'), smoke.id('R1'), 'stock', 'x', 1, smoke.id('M'))$q$);
  perform smoke.expect('repair_parts_shape: неизвестный источник',
    'new row for relation "repair_parts" violates check constraint "repair_parts_source_check"',
    $q$insert into public.repair_parts (organization_id, repair_id, source, name, quantity, created_by)
       values (smoke.id('HN'), smoke.id('R1'), 'gift', 'x', 1, smoke.id('M'))$q$);
  perform smoke.expect('repair_parts_shape: количество ноль',
    'new row for relation "repair_parts" violates check constraint "repair_parts_quantity_check"',
    $q$insert into public.repair_parts (organization_id, repair_id, source, name, quantity, created_by)
       values (smoke.id('HN'), smoke.id('R1'), 'one_off', 'x', 0, smoke.id('M'))$q$);
  perform smoke.expect('repair_parts_shape: отрицательная цена',
    'new row for relation "repair_parts" violates check constraint "repair_parts_unit_price_check"',
    $q$insert into public.repair_parts (organization_id, repair_id, source, name, quantity, unit_price, created_by)
       values (smoke.id('HN'), smoke.id('R1'), 'one_off', 'x', 1, -1, smoke.id('M'))$q$);
  perform smoke.ok('repair_parts_shape: разовая покупка без позиции проходит, цена по умолчанию известна',
    smoke.affected($q$insert into public.repair_parts (organization_id, repair_id, source, name, quantity, unit, unit_price, supplier, created_by)
       values (smoke.id('HN'), smoke.id('R1'), 'one_off', 'WS Smoke Schraube', 4, 'pcs', 0.80, 'Baumarkt', smoke.id('M'))$q$) = 1
    and (select bool_and(price_known) from public.repair_parts where repair_id = smoke.id('R1')));

  -- Движение склада ↔ запчасть: расход по запчасти причины не требует; ссылка настоящая.
  insert into public.workshop_movements (id, company_id, item_id, kind, quantity, occurred_on, recorded_by, repair_part_id)
  values (smoke.id('MV2'), smoke.id('H'), smoke.id('I1'), 'out', 2, current_date, smoke.id('M'), smoke.id('P1'));
  perform smoke.expect('repair_parts_shape: движение по несуществующей запчасти',
    'insert or update on table "workshop_movements" violates foreign key constraint "workshop_movements_repair_part_id_fkey"',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, repair_part_id)
       values (smoke.id('H'), smoke.id('I1'), 'out', 1, current_date, smoke.id('M'), gen_random_uuid())$q$);
  perform smoke.expect('repair_parts_shape: запчасть со списанием не удалить',
    'update or delete on table "repair_parts" violates foreign key constraint "workshop_movements_repair_part_id_fkey" on table "workshop_movements"',
    $q$delete from public.repair_parts where id = smoke.id('P1')$q$);
  perform smoke.expect('repair_parts_shape: ремонт со списанием не удалить',
    'update or delete on table "repair_parts" violates foreign key constraint "workshop_movements_repair_part_id_fkey" on table "workshop_movements"',
    $q$delete from public.repairs where id = smoke.id('R1')$q$);
  perform smoke.expect('repair_parts_shape: позицию склада с запчастью ремонта не удалить',
    'update or delete on table "workshop_items" violates foreign key constraint "repair_parts_item_id_fkey" on table "repair_parts"',
    $q$delete from public.workshop_items where id = smoke.id('I1')$q$);
end $$;

-- ═══ 247. movement_part_other_company / movement_part_item_mismatch ═════════
-- Ссылка движения на запчасть честная и для служебной роли: та же фирма, запчасть со
-- склада, та же позиция.
do $$
begin
  insert into public.repair_parts (id, organization_id, repair_id, source, item_id, name, quantity, created_by)
  values (smoke.id('PX'), smoke.id('FR'), smoke.id('RX'), 'stock', smoke.id('IX'), 'WS Fremd Filter', 1, smoke.id('X'));
  insert into public.repair_parts (id, organization_id, repair_id, source, name, quantity, created_by)
  values (smoke.id('P2'), smoke.id('HN'), smoke.id('R1'), 'one_off', 'WS Smoke Dichtung', 1, smoke.id('M'));
  insert into public.workshop_items (id, company_id, name) values (smoke.id('I2'), smoke.id('H'), 'WS Smoke Ölfilter');

  perform smoke.expect('movement_part_other_company: движение WS Smoke по запчасти WS Fremd', 'workshop_part_other_company',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, repair_part_id)
       values (smoke.id('H'), smoke.id('I1'), 'out', 1, current_date, smoke.id('M'), smoke.id('PX'))$q$);
  perform smoke.expect('movement_part_item_mismatch: движение по другой позиции, чем у запчасти', 'workshop_part_item_mismatch',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, repair_part_id)
       values (smoke.id('H'), smoke.id('I2'), 'out', 1, current_date, smoke.id('M'), smoke.id('P1'))$q$);
  perform smoke.expect('movement_part_item_mismatch: движение по разовой покупке', 'workshop_part_item_mismatch',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, repair_part_id)
       values (smoke.id('H'), smoke.id('I1'), 'out', 1, current_date, smoke.id('M'), smoke.id('P2'))$q$);
  perform smoke.expect('movement_part_other_company: готовое движение не переложить на чужую запчасть', 'workshop_part_other_company',
    $q$update public.workshop_movements set repair_part_id = smoke.id('PX') where id = smoke.id('MV2')$q$);
  perform smoke.ok('movement_part_item_mismatch: возврат по своей запчасти и своей позиции проходит',
    smoke.affected($q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, repair_part_id)
       values (smoke.id('H'), smoke.id('I1'), 'in', 1, current_date, smoke.id('M'), smoke.id('P1'))$q$) = 1);
end $$;

-- ═══ 247. repair_journal ════════════════════════════════════════════════════
-- Журнал этапов: строка «deleted» переживает ремонт (repair_id обнуляется, машина остаётся).
do $$
begin
  insert into public.repair_stage_events (company_id, vehicle_id, repair_id, from_stage, to_stage, actor_id)
  values (smoke.id('H'), smoke.id('VEH'), smoke.id('R1'), null, 'new', smoke.id('F')),
         (smoke.id('FR'), smoke.id('VX'), smoke.id('RX'), null, 'new', smoke.id('X')),
         (smoke.id('FR'), smoke.id('VX'), smoke.id('RX'), 'new', 'deleted', smoke.id('X'));
  perform smoke.expect('repair_journal: неизвестный этап',
    'new row for relation "repair_stage_events" violates check constraint "repair_stage_events_to_stage_check"',
    $q$insert into public.repair_stage_events (company_id, vehicle_id, repair_id, to_stage, actor_id)
       values (smoke.id('H'), smoke.id('VEH'), smoke.id('R1'), 'open', smoke.id('F'))$q$);
  delete from public.repairs where id = smoke.id('RX');
  perform smoke.ok('repair_journal: после удаления ремонта строки журнала остались без repair_id',
    (select count(*) from public.repair_stage_events
      where company_id = smoke.id('FR') and vehicle_id = smoke.id('VX') and repair_id is null) = 2);
end $$;

-- ═══ 247. odometer_source_repair ════════════════════════════════════════════
do $$
declare v_entry uuid;
begin
  insert into public.vehicle_odometer_entries (organization_id, vehicle_id, odometer, recorded_by, source)
  values (smoke.id('HN'), smoke.id('VEH'), 120000, smoke.id('F'), 'repair')
  returning id into v_entry;
  update public.repairs set odometer_entry_id = v_entry where id = smoke.id('R1');
  perform smoke.ok('odometer_source_repair: точка пробега с источником repair пишется и привязывается к ремонту',
    (select odometer_entry_id from public.repairs where id = smoke.id('R1')) = v_entry);
  perform smoke.expect('odometer_source_repair: неизвестный источник по-прежнему отклонён',
    'new row for relation "vehicle_odometer_entries" violates check constraint "vehicle_odometer_entries_source_check"',
    $q$insert into public.vehicle_odometer_entries (organization_id, vehicle_id, odometer, recorded_by, source)
       values (smoke.id('HN'), smoke.id('VEH'), 120001, smoke.id('F'), 'workshop')$q$);
end $$;

-- ═══ 247. repairs_client_write_closed ═══════════════════════════════════════
-- Клиент ремонты только читает: пишут функции 248. Отказ — «permission denied» у роли,
-- даже у мастера с «Мастерская: изменять». Читает вся фирма с правом, остальные — ничего.
set local role authenticated;
do $$
declare t text;
begin
  perform smoke.as_user('M');
  perform smoke.expect('repairs_client_write_closed: M не вставляет ремонт', 'permission denied for table repairs',
    $q$insert into public.repairs (organization_id, vehicle_id, occurred_on, description, recorded_by)
       values (smoke.id('HS'), smoke.id('VEH'), current_date, 'x', smoke.id('M'))$q$);
  perform smoke.expect('repairs_client_write_closed: M не правит ремонт', 'permission denied for table repairs',
    $q$update public.repairs set status = 'done' where id = smoke.id('R1')$q$);
  perform smoke.expect('repairs_client_write_closed: M не удаляет ремонт', 'permission denied for table repairs',
    $q$delete from public.repairs where id = smoke.id('R1')$q$);
  perform smoke.expect('repairs_client_write_closed: M не вставляет запчасть', 'permission denied for table repair_parts',
    $q$insert into public.repair_parts (organization_id, repair_id, source, name, quantity, created_by)
       values (smoke.id('HN'), smoke.id('R1'), 'one_off', 'x', 1, smoke.id('M'))$q$);
  perform smoke.expect('repairs_client_write_closed: M не правит запчасть', 'permission denied for table repair_parts',
    $q$update public.repair_parts set unit_price = 1 where id = smoke.id('P1')$q$);
  perform smoke.expect('repairs_client_write_closed: M не удаляет запчасть', 'permission denied for table repair_parts',
    $q$delete from public.repair_parts where id = smoke.id('P1')$q$);
  perform smoke.expect('repairs_client_write_closed: M не пишет журнал этапов', 'permission denied for table repair_stage_events',
    $q$insert into public.repair_stage_events (company_id, vehicle_id, repair_id, to_stage, actor_id)
       values (smoke.id('H'), smoke.id('VEH'), smoke.id('R1'), 'done', smoke.id('M'))$q$);
  perform smoke.expect('repairs_client_write_closed: M не правит журнал этапов', 'permission denied for table repair_stage_events',
    $q$update public.repair_stage_events set reason = 'x'$q$);
  perform smoke.expect('repairs_client_write_closed: M не пишет сброс пункта', 'permission denied for table repair_service_resets',
    $q$insert into public.repair_service_resets (company_id, repair_id, item_id, vehicle_id, point_before)
       values (smoke.id('H'), smoke.id('R1'), smoke.id('SP1'), smoke.id('VEH'), '{}')$q$);
  perform smoke.expect('repairs_client_write_closed: M не откатывает сброс пункта', 'permission denied for table repair_service_resets',
    $q$update public.repair_service_resets set reverted_at = now()$q$);
  perform smoke.expect('repairs_client_write_closed: M не удаляет строки журнала этапов', 'permission denied for table repair_stage_events',
    $q$delete from public.repair_stage_events where repair_id = smoke.id('R1')$q$);
  perform smoke.expect('repairs_client_write_closed: M не удаляет сброс пункта', 'permission denied for table repair_service_resets',
    $q$delete from public.repair_service_resets where repair_id = smoke.id('R1')$q$);

  -- client_cannot_link_movement_to_part: движение по запчасти ремонта — только из функций 248.
  perform smoke.expect('client_cannot_link_movement_to_part: M не списывает со ссылкой на запчасть своей фирмы',
    'new row violates row-level security policy for table "workshop_movements"',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, repair_part_id)
       values (smoke.id('H'), smoke.id('I1'), 'out', 1, current_date, smoke.id('M'), smoke.id('P1'))$q$);
  perform smoke.expect('client_cannot_link_movement_to_part: M не «возвращает» на склад по запчасти',
    'new row violates row-level security policy for table "workshop_movements"',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, repair_part_id)
       values (smoke.id('H'), smoke.id('I1'), 'in', 1, current_date, smoke.id('M'), smoke.id('P1'))$q$);
  perform smoke.ok('client_cannot_link_movement_to_part: расход без запчасти, с причиной — по-прежнему проходит',
    smoke.affected($q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, reason)
       values (smoke.id('H'), smoke.id('I1'), 'out', 1, current_date, smoke.id('M'), 'Verloren')$q$) = 1);

  -- Чтение: мастер из Süd видит ремонт машины из Nord (право в любой организации фирмы).
  perform smoke.ok('repairs_client_write_closed: M (право только в Süd) читает ремонт машины из Nord, запчасти, журнал и сбросы',
    (select count(*) from public.repairs where id = smoke.id('R1')) = 1
    and (select count(*) from public.repair_parts where repair_id = smoke.id('R1')) = 3
    and (select count(*) from public.repair_stage_events where repair_id = smoke.id('R1')) = 1
    and (select count(*) from public.repair_service_resets where repair_id = smoke.id('R1')) = 2);
  perform smoke.as_user('V');
  perform smoke.ok('repairs_client_write_closed: V (только просмотр) читает то же',
    (select count(*) from public.repairs) = 1
    and (select count(*) from public.repair_parts) = 3
    and (select count(*) from public.repair_stage_events) = 1
    and (select count(*) from public.repair_service_resets) = 2);
  foreach t in array array['X', 'N', 'F'] loop
    perform smoke.as_user(t);
    perform smoke.ok(format('repairs_client_write_closed: %s не видит ремонтов WS Smoke ни в одной из четырёх таблиц', t),
      (select count(*) from public.repairs where company_id = smoke.id('H')) = 0
      and (select count(*) from public.repair_parts where company_id = smoke.id('H')) = 0
      and (select count(*) from public.repair_stage_events where company_id = smoke.id('H')) = 0
      and (select count(*) from public.repair_service_resets where company_id = smoke.id('H')) = 0);
  end loop;
end $$;
reset role;

-- ═══ 247. Схема ═════════════════════════════════════════════════════════════
do $$
begin
  perform smoke.ok('schema_247: severity, is_service, service_item_id, service_point_before ушли; cost и install_odometer — из запчастей',
    not exists (
      select 1 from information_schema.columns
       where table_schema = 'public'
         and ((table_name = 'repairs' and column_name in ('severity', 'is_service', 'service_item_id', 'service_point_before'))
           or (table_name = 'repair_parts' and column_name in ('cost', 'install_odometer')))));
  perform smoke.ok('schema_247: типы repair_status и repair_severity удалены, repairs.status — repair_stage',
    not exists (select 1 from pg_type where typnamespace = 'public'::regnamespace and typname in ('repair_status', 'repair_severity'))
    and (select udt_name from information_schema.columns
          where table_schema = 'public' and table_name = 'repairs' and column_name = 'status') = 'repair_stage');
  perform smoke.ok('schema_247: триггер repairs_service_item_guard и его функция удалены',
    not exists (select 1 from pg_trigger where tgname = 'repairs_service_item_guard')
    and not exists (select 1 from pg_proc where proname = 'repairs_service_item_guard'));
  perform smoke.ok('schema_247: RLS включён и у каждой из четырёх таблиц ровно одна политика — select',
    (select count(*) from pg_class
      where relnamespace = 'public'::regnamespace and relrowsecurity
        and relname in ('repairs', 'repair_parts', 'repair_stage_events', 'repair_service_resets')) = 4
    and (select count(*) from pg_policies
          where schemaname = 'public' and cmd = 'SELECT'
            and tablename in ('repairs', 'repair_parts', 'repair_stage_events', 'repair_service_resets')) = 4
    and (select count(*) from pg_policies
          where schemaname = 'public'
            and tablename in ('repairs', 'repair_parts', 'repair_stage_events', 'repair_service_resets')) = 4);
  perform smoke.ok('schema_247: у authenticated на четырёх таблицах только SELECT, у anon — ничего',
    not exists (
      select 1 from information_schema.role_table_grants
       where table_schema = 'public'
         and table_name in ('repairs', 'repair_parts', 'repair_stage_events', 'repair_service_resets')
         and ((grantee = 'authenticated' and privilege_type <> 'SELECT') or grantee = 'anon')));
  perform smoke.ok('schema_247: у клиента нет update/delete на журналах склада и delete на позициях и оборудовании',
    not exists (
      select 1 from information_schema.role_table_grants
       where table_schema = 'public' and grantee in ('authenticated', 'anon')
         and ((table_name in ('workshop_movements', 'workshop_equipment_checks') and privilege_type in ('UPDATE', 'DELETE'))
           or (table_name in ('workshop_items', 'workshop_equipment') and privilege_type = 'DELETE'))));
  perform smoke.ok('schema_247: страж 194 стоит на repairs и repair_parts, синхронизация фирмы — на обеих',
    (select count(*) from pg_trigger
      where tgname = 'zzz_org_change_guard' and tgrelid in ('public.repairs'::regclass, 'public.repair_parts'::regclass)) = 2
    and (select count(*) from pg_trigger
          where tgname in ('repairs_company_sync', 'repair_parts_company_sync')) = 2);
  perform smoke.ok('schema_247: repair_company_sync и workshop_movement_part_integrity не исполняются клиентом',
    not has_function_privilege('authenticated', 'public.repair_company_sync()', 'execute')
    and not has_function_privilege('anon', 'public.repair_company_sync()', 'execute')
    and not has_function_privilege('authenticated', 'public.workshop_movement_part_integrity()', 'execute')
    and not has_function_privilege('anon', 'public.workshop_movement_part_integrity()', 'execute'));
end $$;

rollback;

\pset tuples_only on
\pset format unaligned
select 'WORKSHOP SMOKE OK';
