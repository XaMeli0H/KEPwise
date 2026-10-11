-- Смоук мастерской (миграции 246–248 и далее): склад и оборудование на фирме, схема
-- ремонтов в три этапа, функции этапов и удержание статуса машины — на живой базе.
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
-- Секции 248: create_sets_broken, handover_keeps_repair_status, stage_forward_and_back,
-- two_open_repairs, stock_part_goes_negative, remove_part_returns_stock,
-- unknown_price_then_set, done_resets_points_and_counter, recorded_done_backdated,
-- revert_skips_moved_point, cancel_voids_odometer_and_returns_parts, restore_from_cancel,
-- delete_voids_odometer, fleet_author_deletes_own_empty, delete_refused_with_stock_history,
-- recorded_cancel_returns_and_reverts, update_new_odometer_revoids,
-- depot_master_runs_foreign_repair, foreign_company_denied, archived_vehicle,
-- repair_vehicles_lists_whole_fleet, schema_248.
-- Ревью 248: void_restores_pre_repair_odometer, done_writes_final_odometer,
-- finished_below_start_rejected, fleet_other_org_refused, cancel_restore_cancel,
-- one_off_price_unknown, clean_input_codes.
-- Сцена 248: машины V2…V10 (Nord, V6 — Süd; V10 — архивная без ремонтов), позиции «Motoröl» (приход 3 л по 9,90) и
-- «Lampe H7» (приход без цены), пункт «Bremsen».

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

-- ═══════════════════════════════════════════════════════════════════════════
-- ═══ 248. Функции этапов и удержание статуса ════════════════════════════════
-- ═══════════════════════════════════════════════════════════════════════════
-- Пишут только функции; вызывает их человек (роль authenticated), а состояние машин,
-- склада и точек читает smoke.q — от владельца: мастер из Süd таблицу vehicles депо
-- Nord не читает, в этом и смысл функций.
create function smoke.q(p_sql text) returns text language plpgsql security definer as $$
declare v text;
begin
  execute p_sql into v;
  return v;
end $$;

-- Вызов функции, возвращающей uuid; результат кладётся под ключ.
create function smoke.run(p_key text, p_sql text) returns uuid language plpgsql as $$
declare v uuid;
begin
  execute p_sql into v;
  if v is null then raise exception 'SMOKE FAIL [%]: функция вернула null', p_key; end if;
  return smoke.put(p_key, v);
end $$;

-- Остаток позиции склада = приходы − расходы.
create function smoke.balance(p_key text) returns numeric language sql security definer as $$
  select coalesce(sum(case when kind = 'in' then quantity else -quantity end), 0)
    from public.workshop_movements where item_id = smoke.id(p_key);
$$;

create function smoke.vstatus(p_key text) returns text language sql security definer as $$
  select status::text from public.vehicles where id = smoke.id(p_key);
$$;

create function smoke.odo(p_key text) returns integer language sql security definer as $$
  select current_odometer from public.vehicles where id = smoke.id(p_key);
$$;

grant execute on all functions in schema smoke to authenticated;

select smoke.put('V2',  'a2480000-0000-4000-8000-000000000002'),
       smoke.put('V3',  'a2480000-0000-4000-8000-000000000003'),
       smoke.put('V4',  'a2480000-0000-4000-8000-000000000004'),
       smoke.put('V5',  'a2480000-0000-4000-8000-000000000005'),
       smoke.put('V6',  'a2480000-0000-4000-8000-000000000006'),
       smoke.put('V7',  'a2480000-0000-4000-8000-000000000007'),
       smoke.put('V8',  'a2480000-0000-4000-8000-000000000008'),
       smoke.put('V9',  'a2480000-0000-4000-8000-000000000009'),
       smoke.put('V10', 'a2480000-0000-4000-8000-00000000000a'),
       smoke.put('V11', 'a2480000-0000-4000-8000-00000000000b'),
       smoke.put('V12', 'a2480000-0000-4000-8000-00000000000c'),
       smoke.put('V13', 'a2480000-0000-4000-8000-00000000000d'),
       smoke.put('G',   'a2480000-0000-4000-8000-0000000000f1'),
       smoke.put('V14', 'a2480000-0000-4000-8000-00000000000e'),
       smoke.put('V15', 'a2480000-0000-4000-8000-00000000000f'),
       smoke.put('V14_ENTRY', 'a2480000-0000-4000-8000-0000000000e1'),
       smoke.put('I3',  'a2480000-0000-4000-8000-000000000013'),
       smoke.put('I4',  'a2480000-0000-4000-8000-000000000014'),
       smoke.put('SP2', 'a2480000-0000-4000-8000-000000000022'),
       smoke.put('SPX', 'a2480000-0000-4000-8000-000000000023') \g /dev/null

-- Сцена 248 (postgres). V2 — «обычная» машина с точкой пробега; V3 — машина из импорта:
-- пробег на карточке есть, точек в журнале нет; V4 — будущая архивная; V5 — «в резерве»;
-- V6 — в Süd, для записанной работы; V7 — для правки пробега нового ремонта; V8 — «сломана
-- ещё до ремонта».
do $$
begin
  insert into public.vehicles (id, organization_id, fleet_number, plate_number, make, model, year, status, current_odometer, last_service_odometer)
  values (smoke.id('V2'), smoke.id('HN'), 'WS-248B', 'WS-SM 2', 'MERCEDES-BENZ', 'Sprinter', 2021, 'active',   100000, 90000),
         (smoke.id('V3'), smoke.id('HN'), 'WS-248C', 'WS-SM 3', 'MERCEDES-BENZ', 'Sprinter', 2020, 'at_base',   50000, 40000),
         (smoke.id('V4'), smoke.id('HN'), 'WS-248D', 'WS-SM 4', 'FORD', 'Transit', 2019, 'at_base',   30000, 20000),
         (smoke.id('V5'), smoke.id('HN'), 'WS-248E', 'WS-SM 5', 'FORD', 'Transit', 2019, 'reserved',  10000, 0),
         (smoke.id('V6'), smoke.id('HS'), 'WS-248F', 'WS-SM 6', 'MERCEDES-BENZ', 'Sprinter', 2022, 'active',    80000, 60000),
         (smoke.id('V7'), smoke.id('HN'), 'WS-248G', 'WS-SM 7', 'FORD', 'Transit', 2019, 'at_base',   60000, 50000),
         (smoke.id('V8'), smoke.id('HN'), 'WS-248H', 'WS-SM 8', 'FORD', 'Transit', 2019, 'out_of_service', 0, 0),
         (smoke.id('V9'), smoke.id('HN'), 'WS-248I', 'WS-SM 9', 'FORD', 'Transit', 2019, 'at_base', 5000, 0);
  -- Ревью 248. V11 — импорт на 120 000 с точкой задним числом 100 000 (пробег выше журнала);
  -- V12 — для точки завершения; V13 — для отмены и возврата. G — Gabi Garage: «Автопарк:
  -- изменять» только в Süd (сосед по фирме, не организация машин Nord).
  insert into public.vehicles (id, organization_id, fleet_number, plate_number, make, model, year, status, current_odometer, last_service_odometer)
  values (smoke.id('V11'), smoke.id('HN'), 'WS-248K', 'WS-SM 11', 'FORD', 'Transit', 2019, 'at_base', 120000, 0),
         (smoke.id('V12'), smoke.id('HN'), 'WS-248L', 'WS-SM 12', 'MERCEDES-BENZ', 'Sprinter', 2021, 'at_base', 20000, 10000),
         (smoke.id('V13'), smoke.id('HN'), 'WS-248M', 'WS-SM 13', 'FORD', 'Transit', 2019, 'at_base', 30000, 0);
  insert into public.vehicle_odometer_entries (organization_id, vehicle_id, odometer, recorded_by, source)
  values (smoke.id('HN'), smoke.id('V11'), 100000, smoke.id('F'), 'monthly_round'),
         (smoke.id('HN'), smoke.id('V12'),  20000, smoke.id('F'), 'manual'),
         (smoke.id('HN'), smoke.id('V13'),  30000, smoke.id('F'), 'manual');
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values (smoke.id('G'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-g@workshop.test', '{"full_name":"Gabi Garage"}', now(), now());
  insert into public.organization_members (organization_id, user_id, is_owner, module_access)
  values (smoke.id('HS'), smoke.id('G'), false, '{"fleet":"edit"}');
  -- Ревью 248, раунд 2. V14 — пробег 40 000 держит одна ручная точка (её потом аннулируют
  -- руками); V15 — новая машина без пробега и без журнала.
  insert into public.vehicles (id, organization_id, fleet_number, plate_number, status, current_odometer)
  values (smoke.id('V14'), smoke.id('HN'), 'WS-248N', 'WS-SM 14', 'at_base', 40000),
         (smoke.id('V15'), smoke.id('HN'), 'WS-248O', 'WS-SM 15', 'at_base', 0);
  insert into public.vehicle_odometer_entries (id, organization_id, vehicle_id, odometer, recorded_by, source)
  values (smoke.id('V14_ENTRY'), smoke.id('HN'), smoke.id('V14'), 40000, smoke.id('F'), 'manual');
  -- V10 — архивная машина без единого ремонта.
  insert into public.vehicles (id, organization_id, fleet_number, plate_number, status, is_archived, archived_at)
  values (smoke.id('V10'), smoke.id('HN'), 'WS-248J', 'WS-SM 10', 'out_of_service', true, now());
  insert into public.vehicle_odometer_entries (organization_id, vehicle_id, odometer, recorded_by, source)
  values (smoke.id('HN'), smoke.id('V2'), 100000, smoke.id('F'), 'manual'),
         (smoke.id('HS'), smoke.id('V6'),  80000, smoke.id('M'), 'manual'),
         (smoke.id('HN'), smoke.id('V7'),  60000, smoke.id('F'), 'manual');

  insert into public.workshop_items (id, company_id, name, unit, part_number)
  values (smoke.id('I3'), smoke.id('H'), 'WS Smoke Motoröl', 'liter', 'OEL-5W30'),
         (smoke.id('I4'), smoke.id('H'), 'WS Smoke Lampe H7', 'pcs', '');
  insert into public.workshop_movements (company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by)
  values (smoke.id('H'), smoke.id('I3'), 'in', 3, 9.90, current_date, smoke.id('M')),
         (smoke.id('H'), smoke.id('I4'), 'in', 2, null, current_date, smoke.id('M'));   -- приход без цены

  insert into public.service_plan_items (id, company_id, make, model, make_key, model_key, title, title_key, interval_km)
  values (smoke.id('SP2'), smoke.id('H'),  'MERCEDES-BENZ', 'Sprinter', 'mercedes-benz', 'sprinter', 'Bremsen', 'bremsen', 60000),
         (smoke.id('SPX'), smoke.id('FR'), 'FORD', 'Transit', 'ford', 'transit', 'Fremd', 'fremd', 10000);
  -- У «Bremsen» на V2 точка уже была (руками): снимок обязан её запомнить.
  insert into public.vehicle_service_points (company_id, vehicle_id, item_id, last_done_odometer, last_done_on)
  values (smoke.id('H'), smoke.id('V2'), smoke.id('SP2'), 70000, current_date - 200);
end $$;

set local role authenticated;

-- ═══ 248. create_sets_broken ════════════════════════════════════════════════
-- Диспетчер с одним «Автопарком» заводит ремонт: машина «Сломана», пробег — в журнале.
do $$
begin
  perform smoke.as_user('F');
  perform smoke.run('RA', $q$select public.repair_create(smoke.id('V2'), 100500, 'WS Smoke Kupplung', 'breakdown')$q$);
  perform smoke.ok('create_sets_broken: ремонт — новый, в организации и фирме машины, статус «до» запомнен',
    smoke.q($q$select (status = 'new' and kind = 'repair' and cause = 'breakdown' and organization_id = smoke.id('HN')
                      and company_id = smoke.id('H') and vehicle_status_before = 'active' and odometer = 100500
                      and recorded_by = smoke.id('F') and odometer_entry_id is not null)::text
                 from public.repairs where id = smoke.id('RA')$q$) = 'true');
  perform smoke.ok('create_sets_broken: машина «Сломана», пробег поднят точкой с источником repair',
    smoke.vstatus('V2') = 'out_of_service' and smoke.odo('V2') = 100500
    and smoke.q($q$select (e.source = 'repair' and e.odometer = 100500 and e.voided_at is null and e.recorded_by = smoke.id('F'))::text
                    from public.vehicle_odometer_entries e join public.repairs r on r.odometer_entry_id = e.id
                   where r.id = smoke.id('RA')$q$) = 'true');
  perform smoke.ok('create_sets_broken: событие статуса с причиной и строка журнала этапов',
    smoke.q($q$select count(*)::text from public.vehicle_status_events
                where vehicle_id = smoke.id('V2') and previous_status = 'active' and new_status = 'out_of_service'
                  and event_type = 'breakdown' and actor_id = smoke.id('F') and organization_id = smoke.id('HN')$q$) = '1'
    and smoke.q($q$select count(*)::text from public.repair_stage_events
                    where repair_id = smoke.id('RA') and from_stage is null and to_stage = 'new' and actor_id = smoke.id('F')$q$) = '1');

  perform smoke.expect('create_sets_broken: пробег ниже текущего', 'repair_odometer_below_current',
    $q$select public.repair_create(smoke.id('V2'), 100499, 'x', 'breakdown')$q$);
  perform smoke.expect('create_sets_broken: пустая суть', 'repair_invalid_payload',
    $q$select public.repair_create(smoke.id('V2'), 100500, '  ', 'breakdown')$q$);
  perform smoke.expect('create_sets_broken: неизвестная причина', 'repair_invalid_payload',
    $q$select public.repair_create(smoke.id('V2'), 100500, 'x', 'scheduled')$q$);
  perform smoke.expect('create_sets_broken: несуществующая машина — тот же отказ, что и чужая', 'repair_no_access',
    $q$select public.repair_create(gen_random_uuid(), 1, 'x', 'breakdown')$q$);

  perform smoke.ok('create_sets_broken: F видит блок «Открытый ремонт»: свой, удалить можно',
    (select count(*) = 1 and bool_and(o.is_mine and o.can_delete and o.created_by_name = 'Finn Fuhrpark'
                                      and o.status = 'new' and o.description = 'WS Smoke Kupplung')
       from public.vehicle_open_repairs(smoke.id('V2')) o));

  perform smoke.as_user('N');
  perform smoke.expect('create_sets_broken: N (нет ни «Мастерской», ни «Автопарка»)', 'repair_no_access',
    $q$select public.repair_create(smoke.id('V2'), 100600, 'x', 'breakdown')$q$);
  perform smoke.ok('create_sets_broken: N не получает ни открытых ремонтов, ни истории',
    (select count(*) from public.vehicle_open_repairs(smoke.id('V2'))) = 0
    and (select count(*) from public.vehicle_repair_history(smoke.id('V2'))) = 0);
  perform smoke.as_user('V');
  perform smoke.expect('create_sets_broken: V («Мастерская: только просмотр»)', 'repair_no_access',
    $q$select public.repair_create(smoke.id('V2'), 100600, 'x', 'breakdown')$q$);
  perform smoke.ok('create_sets_broken: V читает открытый ремонт, но удалить не может',
    (select count(*) = 1 and bool_and(not o.is_mine and not o.can_delete) from public.vehicle_open_repairs(smoke.id('V2')) o));
end $$;

-- ═══ 248. handover_keeps_repair_status ══════════════════════════════════════
-- Акт возврата, ручная смена, импорт: update проходит, статус остаётся по ремонту.
do $$
begin
  perform smoke.as_user('F');
  perform smoke.ok('handover_keeps_repair_status: F ставит «На базе» — строка обновлена, статус остался «Сломана»',
    smoke.affected($q$update public.vehicles set status = 'at_base' where id = smoke.id('V2')$q$) = 1
    and smoke.vstatus('V2') = 'out_of_service');
  perform smoke.ok('handover_keeps_repair_status: служебная роль статус тоже не сдвигает',
    smoke.q($q$update public.vehicles set status = 'active' where id = smoke.id('V2') returning status$q$) = 'out_of_service');
  perform smoke.ok('handover_keeps_repair_status: флаг сеанса после функций не остался',
    coalesce(current_setting('kepwise.repair_rpc', true), '') <> 'on');
end $$;

-- ═══ 248. stage_forward_and_back ════════════════════════════════════════════
do $$
declare v jsonb;
begin
  perform smoke.as_user('F');
  perform smoke.expect('stage_forward_and_back: F (только «Автопарк») этап не ведёт', 'repair_no_access',
    $q$select public.repair_set_stage(smoke.id('RA'), 'in_progress', '{}')$q$);

  perform smoke.as_user('M');
  perform smoke.expect('stage_forward_and_back: новый сразу в «Завершён»', 'repair_wrong_stage',
    $q$select public.repair_set_stage(smoke.id('RA'), 'done', '{}')$q$);
  perform smoke.expect('stage_forward_and_back: тот же этап', 'repair_wrong_stage',
    $q$select public.repair_set_stage(smoke.id('RA'), 'new', '{}')$q$);
  perform smoke.expect('stage_forward_and_back: отмена — не шаг этапа', 'repair_wrong_stage',
    $q$select public.repair_set_stage(smoke.id('RA'), 'cancelled', '{}')$q$);

  v := public.repair_set_stage(smoke.id('RA'), 'in_progress', '{}');
  perform smoke.ok('stage_forward_and_back: new → in_progress: машина «В ремонте», started_at стоит, ответ с пустым not_reverted',
    smoke.vstatus('V2') = 'in_maintenance' and v = '{"not_reverted": []}'::jsonb
    and smoke.q($q$select (status = 'in_progress' and started_at is not null)::text from public.repairs where id = smoke.id('RA')$q$) = 'true');
  perform smoke.as_user('F');
  perform smoke.ok('stage_forward_and_back: в работе F статус тоже не сдвигает — «В ремонте»',
    smoke.affected($q$update public.vehicles set status = 'at_base' where id = smoke.id('V2')$q$) = 1
    and smoke.vstatus('V2') = 'in_maintenance');

  perform smoke.as_user('M');
  perform smoke.expect('finished_below_start_rejected: итоговый пробег ниже пробега ремонта', 'repair_invalid_payload',
    $q$select public.repair_set_stage(smoke.id('RA'), 'done', '{"finished_odometer": 100400}')$q$);
  v := public.repair_set_stage(smoke.id('RA'), 'done',
         jsonb_build_object('occurred_on', current_date - 1, 'labor_cost', 120.5, 'is_external', true,
                            'service_name', 'WS Werkstatt', 'invoice_number', 'RE-1', 'finished_odometer', 100600));
  perform smoke.ok('stage_forward_and_back: in_progress → done: машина вернулась в статус «до» (active), поля завершения записаны',
    smoke.vstatus('V2') = 'active'
    and smoke.q($q$select (status = 'done' and finished_at is not null and finished_odometer = 100600 and occurred_on = current_date - 1
                          and labor_cost = 120.5 and is_external and service_name = 'WS Werkstatt' and invoice_number = 'RE-1')::text
                     from public.repairs where id = smoke.id('RA')$q$) = 'true');

  v := public.repair_set_stage(smoke.id('RA'), 'in_progress', '{}');
  perform smoke.ok('stage_forward_and_back: done → in_progress: машина снова «В ремонте», завершение снято',
    smoke.vstatus('V2') = 'in_maintenance'
    and smoke.q($q$select (status = 'in_progress' and finished_at is null and finished_odometer is null and vehicle_status_before = 'active')::text
                     from public.repairs where id = smoke.id('RA')$q$) = 'true');
  v := public.repair_set_stage(smoke.id('RA'), 'new', '{}');
  perform smoke.ok('stage_forward_and_back: in_progress → new: машина снова «Сломана», started_at снят',
    smoke.vstatus('V2') = 'out_of_service'
    and smoke.q($q$select (status = 'new' and started_at is null)::text from public.repairs where id = smoke.id('RA')$q$) = 'true');
  perform smoke.ok('stage_forward_and_back: в журнале этапов создание и четыре шага, в событиях статуса — пять смен',
    smoke.q($q$select count(*)::text from public.repair_stage_events where repair_id = smoke.id('RA')$q$) = '5'
    and smoke.q($q$select count(*)::text from public.vehicle_status_events where vehicle_id = smoke.id('V2')$q$) = '5');
end $$;

-- ═══ 248. two_open_repairs ══════════════════════════════════════════════════
-- Статус держит «самый продвинутый» открытый ремонт; закрыли последний — статус «до».
do $$
begin
  perform smoke.as_user('F');
  perform smoke.run('RT1', $q$select public.repair_create(smoke.id('V5'), 10000, 'WS Smoke Reifen', 'accident')$q$);
  perform smoke.as_user('M');
  perform smoke.run('RT2', $q$select public.repair_create(smoke.id('V5'), 10000, 'WS Smoke Spiegel', 'breakdown')$q$);
  perform smoke.ok('two_open_repairs: второй ремонт берёт статус «до» у первого (reserved), а не «Сломана»',
    smoke.q($q$select vehicle_status_before::text from public.repairs where id = smoke.id('RT2')$q$) = 'reserved'
    and smoke.vstatus('V5') = 'out_of_service'
    and (select count(*) from public.vehicle_open_repairs(smoke.id('V5'))) = 2);
  perform public.repair_set_stage(smoke.id('RT1'), 'in_progress', '{}');
  perform smoke.ok('two_open_repairs: один в работе — машина «В ремонте»', smoke.vstatus('V5') = 'in_maintenance');
  perform public.repair_set_stage(smoke.id('RT1'), 'done', '{}');
  perform smoke.ok('two_open_repairs: закрыли один — статус по оставшемуся новому: «Сломана»', smoke.vstatus('V5') = 'out_of_service');
  perform public.repair_set_stage(smoke.id('RT2'), 'in_progress', '{}');
  perform public.repair_set_stage(smoke.id('RT2'), 'done', '{}');
  perform smoke.ok('two_open_repairs: закрыли последний — машина вернулась в «Резерв»', smoke.vstatus('V5') = 'reserved');
  perform smoke.ok('two_open_repairs: завершение без данных — дата работы и итоговый пробег по умолчанию',
    smoke.q($q$select (finished_odometer = 10000 and occurred_on is not null and labor_cost = 0)::text
                 from public.repairs where id = smoke.id('RT2')$q$) = 'true');

  -- Машина была «Сломана» ещё до ремонта: после закрытия — «На базе», а не обратно в поломку.
  perform smoke.run('RT3', $q$select public.repair_create(smoke.id('V8'), 0, 'WS Smoke Altschaden', 'breakdown')$q$);
  perform smoke.ok('two_open_repairs: пробег 0 принят, точки пробега нет',
    smoke.q($q$select (odometer_entry_id is null)::text from public.repairs where id = smoke.id('RT3')$q$) = 'true');
  perform public.repair_set_stage(smoke.id('RT3'), 'in_progress', '{}');
  perform public.repair_set_stage(smoke.id('RT3'), 'done', '{}');
  perform smoke.ok('two_open_repairs: статус «до» был «Сломана» — после ремонта «На базе»', smoke.vstatus('V8') = 'at_base');
end $$;

-- ═══ 248. stock_part_goes_negative / remove_part_returns_stock / unknown_price_then_set ══
do $$
begin
  perform smoke.as_user('M');
  perform smoke.expect('stock_part_goes_negative: в новом ремонте запчасти не добавляются', 'repair_wrong_stage',
    $q$select public.repair_add_stock_part(smoke.id('RA'), smoke.id('I3'), 1)$q$);
  perform public.repair_set_stage(smoke.id('RA'), 'in_progress', '{}');

  perform smoke.run('PA1', $q$select public.repair_add_stock_part(smoke.id('RA'), smoke.id('I3'), 5)$q$);
  perform smoke.ok('stock_part_goes_negative: остаток 3, списали 5 → баланс −2, строка запчасти есть',
    smoke.balance('I3') = -2
    and smoke.q($q$select (source = 'stock' and item_id = smoke.id('I3') and quantity = 5 and unit = 'liter' and unit_price = 9.90
                          and price_known and name = 'WS Smoke Motoröl' and part_number = 'OEL-5W30' and removed_at is null
                          and created_by = smoke.id('M') and organization_id = smoke.id('HN') and company_id = smoke.id('H'))::text
                     from public.repair_parts where id = smoke.id('PA1')$q$) = 'true');
  perform smoke.ok('stock_part_goes_negative: расход записан движением со ссылкой на запчасть, автор — мастер',
    smoke.q($q$select count(*)::text from public.workshop_movements
                where repair_part_id = smoke.id('PA1') and kind = 'out' and quantity = 5 and recorded_by = smoke.id('M')
                  and company_id = smoke.id('H') and item_id = smoke.id('I3')$q$) = '1');
  perform smoke.expect('stock_part_goes_negative: позиция склада чужой фирмы', 'repair_cross_company',
    $q$select public.repair_add_stock_part(smoke.id('RA'), smoke.id('IX'), 1)$q$);
  perform smoke.expect('stock_part_goes_negative: несуществующая позиция — тот же отказ', 'repair_cross_company',
    $q$select public.repair_add_stock_part(smoke.id('RA'), gen_random_uuid(), 1)$q$);
  perform smoke.expect('stock_part_goes_negative: количество ноль', 'repair_invalid_payload',
    $q$select public.repair_add_stock_part(smoke.id('RA'), smoke.id('I3'), 0)$q$);

  perform public.repair_remove_part(smoke.id('PA1'));
  perform smoke.ok('remove_part_returns_stock: баланс вернулся к 3, строка осталась с отметкой',
    smoke.balance('I3') = 3
    and smoke.q($q$select (removed_at is not null and removed_by = smoke.id('M'))::text from public.repair_parts where id = smoke.id('PA1')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.workshop_movements
                    where repair_part_id = smoke.id('PA1') and kind = 'in' and quantity = 5$q$) = '1');
  perform smoke.expect('remove_part_returns_stock: убрать второй раз', 'repair_part_removed',
    $q$select public.repair_remove_part(smoke.id('PA1'))$q$);
  perform smoke.expect('remove_part_returns_stock: несуществующая запчасть', 'repair_no_access',
    $q$select public.repair_remove_part(gen_random_uuid())$q$);

  perform smoke.run('PA2', $q$select public.repair_add_stock_part(smoke.id('RA'), smoke.id('I4'), 1)$q$);
  perform smoke.ok('unknown_price_then_set: прихода с ценой не было — цена 0, «цена неизвестна»',
    smoke.q($q$select (unit_price = 0 and not price_known)::text from public.repair_parts where id = smoke.id('PA2')$q$) = 'true');
  perform public.repair_set_part_price(smoke.id('PA2'), 4.5);
  perform smoke.ok('unknown_price_then_set: цена внесена, теперь известна',
    smoke.q($q$select (unit_price = 4.50 and price_known)::text from public.repair_parts where id = smoke.id('PA2')$q$) = 'true');
  perform smoke.expect('unknown_price_then_set: второй раз цену не внести', 'repair_price_already_known',
    $q$select public.repair_set_part_price(smoke.id('PA2'), 5)$q$);
  perform smoke.expect('unknown_price_then_set: цена у убранной запчасти', 'repair_part_removed',
    $q$select public.repair_set_part_price(smoke.id('PA1'), 5)$q$);

  perform smoke.run('PA3', $q$select public.repair_add_one_off_part(smoke.id('RA'), 'WS Smoke Schelle', 2, 'pcs', 3, 'Baumarkt')$q$);
  perform smoke.ok('unknown_price_then_set: разовая покупка — строка есть, склад не тронут',
    smoke.q($q$select (source = 'one_off' and item_id is null and quantity = 2 and unit_price = 3 and price_known and supplier = 'Baumarkt')::text
                 from public.repair_parts where id = smoke.id('PA3')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.workshop_movements where repair_part_id = smoke.id('PA3')$q$) = '0');
  perform smoke.expect('unknown_price_then_set: разовая покупка без названия', 'repair_invalid_payload',
    $q$select public.repair_add_one_off_part(smoke.id('RA'), ' ', 1, 'pcs', 1, '')$q$);
end $$;

-- ═══ 248. done_resets_points_and_counter ════════════════════════════════════
-- Отмеченные пункты и «Общее ТО» начинают отсчёт с пробега и даты ремонта; снимок «до» цел.
do $$
declare v jsonb;
begin
  perform smoke.as_user('M');
  perform smoke.expect('done_resets_points_and_counter: пункт регламента чужой фирмы', 'repair_cross_company',
    format($q$select public.repair_set_stage(smoke.id('RA'), 'done', '{"reset_item_ids": ["%s"]}')$q$, smoke.id('SPX')));
  perform smoke.ok('done_resets_points_and_counter: отказ ничего не оставил — ремонт в работе',
    smoke.q($q$select status::text from public.repairs where id = smoke.id('RA')$q$) = 'in_progress');

  v := public.repair_set_stage(smoke.id('RA'), 'done',
         jsonb_build_object('occurred_on', current_date - 1, 'finished_odometer', 100600, 'reset_counter', true,
                            'reset_item_ids', jsonb_build_array(smoke.id('SP1'), smoke.id('SP2'))));
  perform smoke.ok('done_resets_points_and_counter: обе точки стоят от ремонта — его пробег и дата',
    smoke.q($q$select count(*)::text from public.vehicle_service_points
                where vehicle_id = smoke.id('V2') and item_id in (smoke.id('SP1'), smoke.id('SP2'))
                  and last_done_odometer = 100600 and last_done_on = current_date - 1
                  and set_by_repair_id = smoke.id('RA') and company_id = smoke.id('H')$q$) = '2');
  perform smoke.ok('done_resets_points_and_counter: снимки: у «Ölwechsel» точки не было, у «Bremsen» была 70 000',
    smoke.q($q$select (point_before ->> 'existed')::text from public.repair_service_resets
                where repair_id = smoke.id('RA') and item_id = smoke.id('SP1') and reverted_at is null$q$) = 'false'
    and smoke.q($q$select (point_before ->> 'existed') || '/' || (point_before ->> 'last_done_odometer')
                     from public.repair_service_resets
                    where repair_id = smoke.id('RA') and item_id = smoke.id('SP2') and reverted_at is null$q$) = 'true/70000');
  perform smoke.ok('done_resets_points_and_counter: «Общее ТО» — счётчик машины = пробег ремонта, прежний сохранён',
    smoke.q($q$select last_service_odometer::text from public.vehicles where id = smoke.id('V2')$q$) = '100600'
    and smoke.q($q$select counter_before::text from public.repairs where id = smoke.id('RA')$q$) = '90000');

  -- Правка завершённого: сняли галочку «Bremsen» и «Общее ТО», поправили стоимость.
  v := public.repair_update(smoke.id('RA'),
         jsonb_build_object('labor_cost', 200, 'reset_counter', false, 'reset_item_ids', jsonb_build_array(smoke.id('SP1'))));
  perform smoke.ok('done_resets_points_and_counter: снятая галочка вернула «Bremsen» к 70 000, счётчик — к 90 000',
    v = '{"not_reverted": []}'::jsonb
    and smoke.q($q$select (last_done_odometer = 70000 and set_by_repair_id is null)::text from public.vehicle_service_points
                    where vehicle_id = smoke.id('V2') and item_id = smoke.id('SP2')$q$) = 'true'
    and smoke.q($q$select last_service_odometer::text from public.vehicles where id = smoke.id('V2')$q$) = '90000'
    and smoke.q($q$select (labor_cost = 200 and counter_before is null)::text from public.repairs where id = smoke.id('RA')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.repair_service_resets where repair_id = smoke.id('RA') and reverted_at is null$q$) = '1');
  -- Поправили дату работы: точка, стоящая от ремонта, едет за ней.
  perform public.repair_update(smoke.id('RA'), jsonb_build_object('occurred_on', current_date - 2, 'description', 'WS Smoke Kupplung neu'));
  perform smoke.ok('done_resets_points_and_counter: смена даты работы сдвигает точку этого ремонта',
    smoke.q($q$select last_done_on::text from public.vehicle_service_points
                where vehicle_id = smoke.id('V2') and item_id = smoke.id('SP1')$q$) = (current_date - 2)::text
    and smoke.q($q$select description from public.repairs where id = smoke.id('RA')$q$) = 'WS Smoke Kupplung neu');
  perform smoke.expect('done_resets_points_and_counter: пробег у завершённого не правится', 'repair_wrong_stage',
    $q$select public.repair_update(smoke.id('RA'), '{"odometer": 100700}')$q$);
  perform smoke.expect('done_resets_points_and_counter: неизвестный ключ', 'repair_invalid_payload',
    $q$select public.repair_update(smoke.id('RA'), '{"labour": 1}')$q$);
  -- Вернули обе галочки и «Общее ТО» — для следующей секции.
  perform public.repair_update(smoke.id('RA'),
    jsonb_build_object('reset_counter', true, 'reset_item_ids', jsonb_build_array(smoke.id('SP1'), smoke.id('SP2'))));
  perform smoke.ok('done_resets_points_and_counter: каждая правка завершённого оставила строку журнала done → done «edited» (отказы — нет)',
    smoke.q($q$select count(*)::text from public.repair_stage_events
                where repair_id = smoke.id('RA') and from_stage = 'done' and to_stage = 'done'
                  and reason = 'edited' and actor_id = smoke.id('M')$q$) = '3');
  perform smoke.expect('done_resets_points_and_counter: дата работы в будущем', 'repair_invalid_payload',
    format($q$select public.repair_update(smoke.id('RA'), '{"occurred_on": "%s"}')$q$, current_date + 2));
end $$;

-- ═══ 248. recorded_done_backdated ═══════════════════════════════════════════
-- «Записать выполненную работу»: сразу завершена, прошлое разрешено, машину не трогает.
do $$
begin
  perform smoke.as_user('F');
  perform smoke.expect('recorded_done_backdated: F (только «Автопарк») работу не записывает', 'repair_no_access',
    $q$select public.repair_record_done(smoke.id('V2'), '{"odometer": 1, "description": "x"}')$q$);

  perform smoke.as_user('M');
  perform smoke.run('RR1', format($q$select public.repair_record_done(smoke.id('V6'), %L::jsonb)$q$,
    jsonb_build_object('occurred_on', current_date - 30, 'odometer', 70000, 'description', 'WS Smoke Ölservice extern',
      'labor_cost', 50, 'is_external', true, 'service_name', 'ATU', 'invoice_number', 'A-77', 'under_warranty', false,
      'work_warranty_until', current_date + 300, 'reset_counter', false,
      'reset_item_ids', jsonb_build_array(smoke.id('SP1')), 'comment', 'Rechnung kam später',
      'parts', jsonb_build_array(
        jsonb_build_object('source', 'stock', 'item_id', smoke.id('I3'), 'quantity', 1),
        jsonb_build_object('source', 'one_off', 'name', 'WS Smoke Dichtring', 'quantity', 2, 'unit_price', 1.5, 'supplier', 'ATU')))));
  perform smoke.ok('recorded_done_backdated: запись сразу завершена, пробег ниже текущего принят',
    smoke.q($q$select (kind = 'recorded' and status = 'done' and odometer = 70000 and finished_odometer = 70000
                      and occurred_on = current_date - 30 and finished_at is not null and labor_cost = 50 and is_external
                      and service_name = 'ATU' and invoice_number = 'A-77' and work_warranty_until = current_date + 300
                      and comment = 'Rechnung kam später' and organization_id = smoke.id('HS') and vehicle_status_before is null)::text
                 from public.repairs where id = smoke.id('RR1')$q$) = 'true');
  perform smoke.ok('recorded_done_backdated: статус машины не изменился, событий статуса нет, точки пробега нет',
    smoke.vstatus('V6') = 'active' and smoke.odo('V6') = 80000
    and smoke.q($q$select count(*)::text from public.vehicle_status_events where vehicle_id = smoke.id('V6')$q$) = '0'
    and smoke.q($q$select count(*)::text from public.vehicle_odometer_entries where vehicle_id = smoke.id('V6') and source = 'repair'$q$) = '0'
    and smoke.q($q$select (odometer_entry_id is null)::text from public.repairs where id = smoke.id('RR1')$q$) = 'true');
  perform smoke.ok('recorded_done_backdated: запчасти записаны (со склада списано), пункт отсчитывается с пробега и даты работы',
    smoke.balance('I3') = 2
    and smoke.q($q$select count(*)::text from public.repair_parts where repair_id = smoke.id('RR1') and removed_at is null$q$) = '2'
    and smoke.q($q$select (last_done_odometer = 70000 and last_done_on = current_date - 30 and set_by_repair_id = smoke.id('RR1'))::text
                     from public.vehicle_service_points where vehicle_id = smoke.id('V6') and item_id = smoke.id('SP1')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.repair_stage_events
                    where repair_id = smoke.id('RR1') and from_stage is null and to_stage = 'done'$q$) = '1');
  perform smoke.ok('recorded_done_backdated: в блок «Открытый ремонт» запись не попадает, в историю — попадает',
    (select count(*) from public.vehicle_open_repairs(smoke.id('V6'))) = 0
    and (select count(*) = 1 and bool_and(h.kind = 'recorded' and h.status = 'done' and h.occurred_on = current_date - 30)
           from public.vehicle_repair_history(smoke.id('V6')) h));
  perform smoke.expect('recorded_done_backdated: шаг назад у записанной работы', 'repair_recorded_no_step_back',
    $q$select public.repair_set_stage(smoke.id('RR1'), 'in_progress', '{}')$q$);
  perform smoke.expect('recorded_done_backdated: без сути', 'repair_invalid_payload',
    $q$select public.repair_record_done(smoke.id('V6'), '{"odometer": 70000}')$q$);
  perform smoke.expect('recorded_done_backdated: запчасть с неизвестным источником', 'repair_invalid_payload',
    $q$select public.repair_record_done(smoke.id('V6'), '{"odometer": 70000, "description": "x", "parts": [{"source": "gift", "quantity": 1}]}')$q$);
  perform smoke.expect('recorded_done_backdated: позиция склада чужой фирмы', 'repair_cross_company',
    format($q$select public.repair_record_done(smoke.id('V6'), '{"odometer": 70000, "description": "x", "parts": [{"source": "stock", "item_id": "%s", "quantity": 1}]}')$q$, smoke.id('IX')));
  perform smoke.ok('recorded_done_backdated: отказы ничего не оставили',
    smoke.q($q$select count(*)::text from public.repairs where vehicle_id = smoke.id('V6')$q$) = '1');

  -- Пробег не ниже текущего — точка пишется; «Общее ТО» ставит счётчик.
  perform smoke.run('RR2', $q$select public.repair_record_done(smoke.id('V6'),
    '{"odometer": 80500, "description": "WS Smoke Lampe gewechselt", "reset_counter": true}')$q$);
  perform smoke.ok('recorded_done_backdated: пробег не ниже текущего — точка пробега записана, счётчик ТО сдвинут, статус прежний',
    smoke.odo('V6') = 80500 and smoke.vstatus('V6') = 'active'
    and smoke.q($q$select (odometer_entry_id is not null and counter_before = 60000 and occurred_on is not null)::text
                     from public.repairs where id = smoke.id('RR2')$q$) = 'true'
    and smoke.q($q$select last_service_odometer::text from public.vehicles where id = smoke.id('V6')$q$) = '80500');
end $$;

-- ═══ 248. revert_skips_moved_point ══════════════════════════════════════════
-- Ремонт А сбросил «Ölwechsel», работа Б сбросила его позже; у А шаг назад — точка Б цела.
do $$
declare v jsonb;
begin
  perform smoke.as_user('M');
  perform smoke.run('RB', format($q$select public.repair_record_done(smoke.id('V2'), %L::jsonb)$q$,
    jsonb_build_object('odometer', 100700, 'description', 'WS Smoke Öl nachgefüllt',
                       'reset_item_ids', jsonb_build_array(smoke.id('SP1')))));
  v := public.repair_set_stage(smoke.id('RA'), 'in_progress', '{}');
  perform smoke.ok('revert_skips_moved_point: функция назвала неоткатившийся пункт и причину',
    v = jsonb_build_object('not_reverted', jsonb_build_array(
          jsonb_build_object('item_id', smoke.id('SP1'), 'title', 'Ölwechsel', 'why', 'moved_by_other'))));
  perform smoke.ok('revert_skips_moved_point: точка «Ölwechsel» осталась за работой Б, «Bremsen» и счётчик откатились',
    smoke.q($q$select (last_done_odometer = 100700 and set_by_repair_id = smoke.id('RB'))::text from public.vehicle_service_points
                where vehicle_id = smoke.id('V2') and item_id = smoke.id('SP1')$q$) = 'true'
    and smoke.q($q$select (last_done_odometer = 70000 and set_by_repair_id is null)::text from public.vehicle_service_points
                    where vehicle_id = smoke.id('V2') and item_id = smoke.id('SP2')$q$) = 'true'
    and smoke.q($q$select last_service_odometer::text from public.vehicles where id = smoke.id('V2')$q$) = '90000'
    and smoke.q($q$select count(*)::text from public.repair_service_resets where repair_id = smoke.id('RA') and reverted_at is null$q$) = '0');
  perform smoke.ok('revert_skips_moved_point: машина снова «В ремонте»', smoke.vstatus('V2') = 'in_maintenance');
end $$;

-- ═══ 248. cancel_voids_odometer_and_returns_parts / restore_from_cancel ═════
do $$
declare v jsonb;
begin
  perform smoke.as_user('M');
  -- В RA живые: PA2 (со склада, I4) и PA3 (разовая). Добавим ещё масло.
  perform smoke.run('PA4', $q$select public.repair_add_stock_part(smoke.id('RA'), smoke.id('I3'), 2)$q$);
  perform smoke.ok('cancel_voids_odometer_and_returns_parts: перед отменой списано: масло 2 → 0, лампа 2 → 1',
    smoke.balance('I3') = 0 and smoke.balance('I4') = 1);
  perform smoke.expect('cancel_voids_odometer_and_returns_parts: без причины', 'repair_reason_required',
    $q$select public.repair_cancel(smoke.id('RA'), '   ')$q$);
  perform smoke.as_user('F');
  perform smoke.expect('cancel_voids_odometer_and_returns_parts: F отменить не может', 'repair_no_access',
    $q$select public.repair_cancel(smoke.id('RA'), 'x')$q$);
  perform smoke.as_user('M');
  v := public.repair_cancel(smoke.id('RA'), 'Falsches Fahrzeug');
  perform smoke.ok('cancel_voids_odometer_and_returns_parts: ремонт отменён с причиной',
    smoke.q($q$select (status = 'cancelled' and cancelled_at is not null and cancel_reason = 'Falsches Fahrzeug')::text
                 from public.repairs where id = smoke.id('RA')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.repair_stage_events
                    where repair_id = smoke.id('RA') and to_stage = 'cancelled' and reason = 'Falsches Fahrzeug'$q$) = '1');
  perform smoke.ok('cancel_voids_odometer_and_returns_parts: складские запчасти вернулись и помечены убранными, разовая осталась',
    smoke.balance('I3') = 2 and smoke.balance('I4') = 2
    and smoke.q($q$select count(*)::text from public.repair_parts
                    where repair_id = smoke.id('RA') and source = 'stock' and removed_at is null$q$) = '0'
    and smoke.q($q$select (removed_at is null)::text from public.repair_parts where id = smoke.id('PA3')$q$) = 'true');
  perform smoke.ok('cancel_voids_odometer_and_returns_parts: точка пробега ремонта аннулирована с причиной',
    smoke.q($q$select (e.voided_at is not null and e.void_reason = 'repair cancelled' and e.voided_by = smoke.id('M'))::text
                 from public.vehicle_odometer_entries e join public.repairs r on r.odometer_entry_id = e.id
                where r.id = smoke.id('RA')$q$) = 'true');
  perform smoke.ok('cancel_voids_odometer_and_returns_parts: машина вернулась в статус «до» (active)', smoke.vstatus('V2') = 'active');
  perform smoke.expect('cancel_voids_odometer_and_returns_parts: отменённый второй раз', 'repair_wrong_stage',
    $q$select public.repair_cancel(smoke.id('RA'), 'x')$q$);
  perform smoke.expect('cancel_voids_odometer_and_returns_parts: завершённый настоящий ремонт не отменяется', 'repair_wrong_stage',
    $q$select public.repair_cancel(smoke.id('RT1'), 'x')$q$);
  perform smoke.expect('cancel_voids_odometer_and_returns_parts: в отменённый запчасти не добавляются', 'repair_wrong_stage',
    $q$select public.repair_add_stock_part(smoke.id('RA'), smoke.id('I3'), 1)$q$);
  perform smoke.expect('cancel_voids_odometer_and_returns_parts: отменённый не правится', 'repair_wrong_stage',
    $q$select public.repair_update(smoke.id('RA'), '{"description": "x"}')$q$);

  perform smoke.as_user('F');
  perform smoke.expect('restore_from_cancel: F вернуть не может', 'repair_no_access',
    $q$select public.repair_restore(smoke.id('RA'))$q$);
  perform smoke.as_user('M');
  perform public.repair_restore(smoke.id('RA'));
  perform smoke.ok('restore_from_cancel: ремонт снова новый, машина снова «Сломана», причина отмены снята',
    smoke.vstatus('V2') = 'out_of_service'
    and smoke.q($q$select (status = 'new' and cancelled_at is null and cancel_reason = '' and started_at is null
                          and vehicle_status_before = 'active')::text from public.repairs where id = smoke.id('RA')$q$) = 'true');
  perform smoke.ok('restore_from_cancel: запчасти не восстановились, склад не тронут',
    smoke.balance('I3') = 2 and smoke.balance('I4') = 2
    and smoke.q($q$select count(*)::text from public.repair_parts
                    where repair_id = smoke.id('RA') and source = 'stock' and removed_at is null$q$) = '0');
  perform smoke.ok('restore_from_cancel: пробег ремонта (100 500) ниже текущего (100 700) — новой точки нет',
    smoke.q($q$select (odometer_entry_id is null)::text from public.repairs where id = smoke.id('RA')$q$) = 'true'
    and smoke.odo('V2') = 100700);
  perform smoke.expect('restore_from_cancel: неотменённый', 'repair_wrong_stage',
    $q$select public.repair_restore(smoke.id('RA'))$q$);
end $$;

-- ═══ 248. delete_voids_odometer ═════════════════════════════════════════════
-- «Не та машина»: ремонт с пробегом 250 000 удалён — точка аннулирована, пробег и статус
-- вернулись. V3 — из импорта: других точек в журнале нет.
do $$
declare v jsonb;
begin
  perform smoke.as_user('M');
  perform smoke.run('RD', $q$select public.repair_create(smoke.id('V3'), 250000, 'WS Smoke falsches Auto', 'breakdown')$q$);
  perform smoke.ok('delete_voids_odometer: до удаления — пробег 250 000, «Сломана»',
    smoke.odo('V3') = 250000 and smoke.vstatus('V3') = 'out_of_service');
  perform smoke.put('RD_ENTRY', smoke.q($q$select odometer_entry_id::text from public.repairs where id = smoke.id('RD')$q$)::uuid);
  v := public.repair_delete(smoke.id('RD'));
  perform smoke.ok('delete_voids_odometer: ремонта нет, точка аннулирована, пробег вернулся к 50 000, статус — «На базе»',
    smoke.q($q$select count(*)::text from public.repairs where id = smoke.id('RD')$q$) = '0'
    and smoke.q($q$select (voided_at is not null and void_reason = 'repair deleted')::text
                     from public.vehicle_odometer_entries where id = smoke.id('RD_ENTRY')$q$) = 'true'
    and smoke.odo('V3') = 50000 and smoke.vstatus('V3') = 'at_base');
  perform smoke.ok('delete_voids_odometer: в журнале этапов осталась строка «deleted» с машиной и без ремонта',
    smoke.q($q$select count(*)::text from public.repair_stage_events
                where vehicle_id = smoke.id('V3') and repair_id is null and from_stage = 'new' and to_stage = 'deleted'
                  and actor_id = smoke.id('M')$q$) = '1');
  perform smoke.expect('delete_voids_odometer: удалённого больше нет', 'repair_no_access',
    $q$select public.repair_delete(smoke.id('RD'))$q$);
end $$;

-- ═══ 248. fleet_author_deletes_own_empty / delete_refused_with_stock_history ═
do $$
begin
  perform smoke.as_user('F');
  perform smoke.run('RF', $q$select public.repair_create(smoke.id('V3'), 50000, 'WS Smoke Finn', 'breakdown')$q$);
  perform smoke.as_user('M');
  perform smoke.run('RM', $q$select public.repair_create(smoke.id('V3'), 50000, 'WS Smoke Mia', 'breakdown')$q$);

  perform smoke.as_user('F');
  perform smoke.expect('fleet_author_deletes_own_empty: чужой ремонт', 'repair_not_author',
    $q$select public.repair_delete(smoke.id('RM'))$q$);
  perform smoke.ok('fleet_author_deletes_own_empty: блок показывает F: свой — удалить можно, чужой — нельзя',
    (select count(*) = 2 and bool_and(o.can_delete = o.is_mine) and bool_or(o.is_mine) and bool_or(not o.is_mine)
       from public.vehicle_open_repairs(smoke.id('V3')) o));

  -- В ремонт F мастер добавил разовую покупку и вернул этап назад: новый, но не пустой.
  perform smoke.as_user('M');
  perform public.repair_set_stage(smoke.id('RF'), 'in_progress', '{}');
  perform smoke.run('PF1', $q$select public.repair_add_one_off_part(smoke.id('RF'), 'WS Smoke Sicherung', 1, 'pcs', 2, '')$q$);
  perform public.repair_set_stage(smoke.id('RF'), 'new', '{}');
  perform smoke.as_user('F');
  perform smoke.expect('fleet_author_deletes_own_empty: свой с запчастью', 'repair_not_empty',
    $q$select public.repair_delete(smoke.id('RF'))$q$);
  perform smoke.ok('fleet_author_deletes_own_empty: блок это знает заранее — can_delete = false',
    (select not o.can_delete from public.vehicle_open_repairs(smoke.id('V3')) o where o.id = smoke.id('RF')));
  perform smoke.expect('fleet_author_deletes_own_empty: F запчасть сам не уберёт', 'repair_no_access',
    $q$select public.repair_remove_part(smoke.id('PF1'))$q$);
  perform smoke.as_user('M');
  perform public.repair_remove_part(smoke.id('PF1'));
  perform smoke.as_user('F');
  perform public.repair_delete(smoke.id('RF'));
  perform smoke.ok('fleet_author_deletes_own_empty: F удалил свой пустой новый ремонт; машина ещё «Сломана» — открыт ремонт мастера',
    smoke.q($q$select count(*)::text from public.repairs where id = smoke.id('RF')$q$) = '0'
    and smoke.vstatus('V3') = 'out_of_service');
  perform smoke.as_user('N');
  perform smoke.expect('fleet_author_deletes_own_empty: N о ремонте не узнаёт', 'repair_no_access',
    $q$select public.repair_delete(smoke.id('RM'))$q$);

  -- delete_refused_with_stock_history: по ремонту хоть раз прошло движение склада.
  perform smoke.as_user('M');
  perform public.repair_set_stage(smoke.id('RM'), 'in_progress', '{}');
  perform smoke.expect('delete_refused_with_stock_history: ремонт в работе не удаляется', 'repair_wrong_stage',
    $q$select public.repair_delete(smoke.id('RM'))$q$);
  perform smoke.run('PM1', $q$select public.repair_add_stock_part(smoke.id('RM'), smoke.id('I3'), 1)$q$);
  perform public.repair_set_stage(smoke.id('RM'), 'new', '{}');
  perform smoke.expect('delete_refused_with_stock_history: новый с живой складской запчастью', 'repair_not_empty',
    $q$select public.repair_delete(smoke.id('RM'))$q$);
  perform public.repair_remove_part(smoke.id('PM1'));
  perform smoke.expect('delete_refused_with_stock_history: запчасть убрана, но движение склада было', 'repair_has_stock_history',
    $q$select public.repair_delete(smoke.id('RM'))$q$);
  perform smoke.ok('delete_refused_with_stock_history: блок: can_delete = false и у мастера',
    (select not o.can_delete from public.vehicle_open_repairs(smoke.id('V3')) o where o.id = smoke.id('RM')));
  perform public.repair_cancel(smoke.id('RM'), 'Doppelt angelegt');
  perform smoke.ok('delete_refused_with_stock_history: такой ремонт отменяется; склад сошёлся, машина «На базе»',
    smoke.balance('I3') = 2 and smoke.vstatus('V3') = 'at_base'
    and smoke.q($q$select status::text from public.repairs where id = smoke.id('RM')$q$) = 'cancelled');
  perform smoke.expect('delete_refused_with_stock_history: записанная работа со списанием со склада', 'repair_has_stock_history',
    $q$select public.repair_delete(smoke.id('RR1'))$q$);
end $$;

-- ═══ 248. recorded_cancel_returns_and_reverts ═══════════════════════════════
do $$
declare v jsonb;
begin
  perform smoke.as_user('M');
  perform smoke.expect('recorded_cancel_returns_and_reverts: причина обязательна', 'repair_reason_required',
    $q$select public.repair_cancel(smoke.id('RR1'), '')$q$);
  v := public.repair_cancel(smoke.id('RR1'), 'Doppelt erfasst');
  perform smoke.ok('recorded_cancel_returns_and_reverts: запись отменена, масло вернулось, пункт откатился (точки не было — её нет)',
    v = '{"not_reverted": []}'::jsonb
    and smoke.q($q$select status::text from public.repairs where id = smoke.id('RR1')$q$) = 'cancelled'
    and smoke.balance('I3') = 3
    and smoke.q($q$select count(*)::text from public.vehicle_service_points
                    where vehicle_id = smoke.id('V6') and item_id = smoke.id('SP1')$q$) = '0'
    and smoke.q($q$select count(*)::text from public.repair_service_resets where repair_id = smoke.id('RR1') and reverted_at is null$q$) = '0');
  perform smoke.ok('recorded_cancel_returns_and_reverts: статус машины не тронут, событий статуса нет',
    smoke.vstatus('V6') = 'active'
    and smoke.q($q$select count(*)::text from public.vehicle_status_events where vehicle_id = smoke.id('V6')$q$) = '0');
  perform smoke.expect('recorded_cancel_returns_and_reverts: вернуть из отмены записанную работу нельзя', 'repair_wrong_stage',
    $q$select public.repair_restore(smoke.id('RR1'))$q$);

  -- RR2 писала точку пробега и «Общее ТО»: отмена аннулирует точку и возвращает счётчик.
  v := public.repair_cancel(smoke.id('RR2'), 'Falsches Fahrzeug');
  perform smoke.ok('recorded_cancel_returns_and_reverts: точка пробега аннулирована, пробег и счётчик ТО вернулись',
    smoke.odo('V6') = 80000
    and smoke.q($q$select last_service_odometer::text from public.vehicles where id = smoke.id('V6')$q$) = '60000'
    and smoke.q($q$select (e.voided_at is not null and e.void_reason = 'repair cancelled' and e.odometer = 80500
                          and e.voided_by = smoke.id('M'))::text from public.vehicle_odometer_entries e
                     join public.repairs r on r.odometer_entry_id = e.id where r.id = smoke.id('RR2')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.vehicle_odometer_entries
                    where vehicle_id = smoke.id('V6') and voided_at is null and odometer = 80000$q$) = '1');
  -- Записанная работа без движений склада удаляется — но только мастерской.
  perform smoke.as_user('F');
  perform smoke.expect('recorded_cancel_returns_and_reverts: F записанную работу не удаляет', 'repair_not_author',
    $q$select public.repair_delete(smoke.id('RB'))$q$);
  perform smoke.as_user('M');
  v := public.repair_delete(smoke.id('RB'));
  perform smoke.ok('recorded_cancel_returns_and_reverts: удаление записанной работы без склада: точка «Ölwechsel» на V2 больше не её, точка пробега аннулирована',
    smoke.q($q$select count(*)::text from public.repairs where id = smoke.id('RB')$q$) = '0'
    and smoke.q($q$select count(*)::text from public.vehicle_service_points
                    where vehicle_id = smoke.id('V2') and item_id = smoke.id('SP1') and set_by_repair_id is not null$q$) = '0'
    and smoke.odo('V2') = 100000);
end $$;

-- ═══ 248. update_new_odometer_revoids ═══════════════════════════════════════
do $$
declare v jsonb;
begin
  perform smoke.as_user('M');
  perform smoke.run('RU', $q$select public.repair_create(smoke.id('V7'), 61000, 'WS Smoke Tippfehler', 'breakdown')$q$);
  perform smoke.put('RU_ENTRY', smoke.q($q$select odometer_entry_id::text from public.repairs where id = smoke.id('RU')$q$)::uuid);
  v := public.repair_update(smoke.id('RU'), '{"odometer": 60500, "description": "WS Smoke Bremse hinten", "cause": "accident"}');
  perform smoke.ok('update_new_odometer_revoids: старая точка аннулирована, новая записана и привязана, пробег машины 60 500',
    smoke.q($q$select (voided_at is not null and void_reason = 'repair corrected')::text
                 from public.vehicle_odometer_entries where id = smoke.id('RU_ENTRY')$q$) = 'true'
    and smoke.q($q$select (r.odometer = 60500 and r.description = 'WS Smoke Bremse hinten' and r.cause = 'accident'
                          and e.odometer = 60500 and e.voided_at is null and e.id <> smoke.id('RU_ENTRY'))::text
                     from public.repairs r join public.vehicle_odometer_entries e on e.id = r.odometer_entry_id
                    where r.id = smoke.id('RU')$q$) = 'true'
    and smoke.odo('V7') = 60500);
  perform smoke.expect('update_new_odometer_revoids: «не ниже текущего» — без собственной точки ремонта: 59 000 < 60 000', 'repair_odometer_below_current',
    $q$select public.repair_update(smoke.id('RU'), '{"odometer": 59000}')$q$);
  perform smoke.ok('update_new_odometer_revoids: отказ ничего не сдвинул — точка 60 500 жива',
    smoke.odo('V7') = 60500
    and smoke.q($q$select (e.odometer = 60500 and e.voided_at is null)::text
                     from public.repairs r join public.vehicle_odometer_entries e on e.id = r.odometer_entry_id
                    where r.id = smoke.id('RU')$q$) = 'true');
  perform smoke.ok('update_new_odometer_revoids: пробег, равный текущему без точки ремонта (60 000), принят',
    public.repair_update(smoke.id('RU'), '{"odometer": 60000}') is not null and smoke.odo('V7') = 60000);
  perform smoke.expect('update_new_odometer_revoids: поля завершения у нового ремонта', 'repair_wrong_stage',
    $q$select public.repair_update(smoke.id('RU'), '{"labor_cost": 10}')$q$);
  perform smoke.as_user('F');
  perform smoke.expect('update_new_odometer_revoids: F («Мастерской» нет) не правит', 'repair_no_access',
    $q$select public.repair_update(smoke.id('RU'), '{"description": "x"}')$q$);
end $$;

-- ═══ 248. void_restores_pre_repair_odometer ═════════════════════════════════
-- V11: импорт на 120 000 и точка задним числом 100 000 — пробег выше журнала (221 такое
-- состояние бережёт). Ремонт вбит как 250 000 и убран тремя путями: машина обязана
-- вернуться к 120 000, а не упасть до 100 000.
do $$
declare v jsonb;
begin
  perform smoke.as_user('M');
  perform smoke.run('RX1', $q$select public.repair_create(smoke.id('V11'), 250000, 'WS Smoke falsch 1', 'breakdown')$q$);
  perform smoke.ok('void_restores_pre_repair_odometer: ремонт поднял пробег до 250 000, «пол» 120 000 запомнен',
    smoke.odo('V11') = 250000
    and smoke.q($q$select odometer_before::text from public.repairs where id = smoke.id('RX1')$q$) = '120000');
  v := public.repair_delete(smoke.id('RX1'));
  perform smoke.ok('void_restores_pre_repair_odometer: удаление → ровно 120 000', smoke.odo('V11') = 120000);

  perform smoke.run('RX2', $q$select public.repair_create(smoke.id('V11'), 250000, 'WS Smoke falsch 2', 'breakdown')$q$);
  v := public.repair_cancel(smoke.id('RX2'), 'Falsches Fahrzeug');
  perform smoke.ok('void_restores_pre_repair_odometer: отмена → ровно 120 000', smoke.odo('V11') = 120000);

  perform smoke.run('RX3', $q$select public.repair_create(smoke.id('V11'), 250000, 'WS Smoke falsch 3', 'breakdown')$q$);
  perform smoke.expect('void_restores_pre_repair_odometer: правка пробега на 110 000 — ниже пробега машины без этого ремонта (120 000)',
    'repair_odometer_below_current',
    $q$select public.repair_update(smoke.id('RX3'), '{"odometer": 110000}')$q$);
  perform smoke.ok('void_restores_pre_repair_odometer: отказ ничего не сдвинул — 250 000', smoke.odo('V11') = 250000);
  v := public.repair_update(smoke.id('RX3'), '{"odometer": 125000}');
  perform smoke.ok('void_restores_pre_repair_odometer: правка пробега на 125 000 → ровно 125 000, «пол» прежний',
    smoke.odo('V11') = 125000
    and smoke.q($q$select odometer_before::text from public.repairs where id = smoke.id('RX3')$q$) = '120000');
  v := public.repair_delete(smoke.id('RX3'));
  perform smoke.ok('void_restores_pre_repair_odometer: и после неё удаление → ровно 120 000', smoke.odo('V11') = 120000);

  -- Диспетчер сообщил о поломке с пробегом «как на карточке» (120 000 = текущему).
  perform smoke.run('RX4', $q$select public.repair_create(smoke.id('V11'), 120000, 'WS Smoke gleich', 'breakdown')$q$);
  v := public.repair_delete(smoke.id('RX4'));
  perform smoke.ok('void_restores_pre_repair_odometer: точка, равная текущему пробегу, аннулирована — пробег не упал до 100 000',
    smoke.odo('V11') = 120000
    and smoke.q($q$select count(*)::text from public.vehicle_odometer_entries
                    where vehicle_id = smoke.id('V11') and voided_at is null$q$) = '1');
end $$;

-- ═══ 248. done_writes_final_odometer / finished_below_start_rejected ════════
do $$
declare v jsonb;
begin
  perform smoke.as_user('M');
  perform smoke.run('RY', $q$select public.repair_create(smoke.id('V12'), 20000, 'WS Smoke Getriebe', 'breakdown')$q$);
  perform smoke.expect('done_writes_final_odometer: вне завершения payload обязан быть пуст', 'repair_invalid_payload',
    $q$select public.repair_set_stage(smoke.id('RY'), 'in_progress', '{"labor_cost": 1}')$q$);
  perform public.repair_set_stage(smoke.id('RY'), 'in_progress', '{}');
  perform smoke.expect('finished_below_start_rejected: 19 999 при пробеге ремонта 20 000', 'repair_invalid_payload',
    $q$select public.repair_set_stage(smoke.id('RY'), 'done', '{"finished_odometer": 19999}')$q$);
  perform smoke.expect('done_writes_final_odometer: незнакомый ключ на завершении', 'repair_invalid_payload',
    $q$select public.repair_set_stage(smoke.id('RY'), 'done', '{"labour": 1}')$q$);
  perform smoke.expect('done_writes_final_odometer: дата работы в будущем', 'repair_invalid_payload',
    format($q$select public.repair_set_stage(smoke.id('RY'), 'done', '{"occurred_on": "%s"}')$q$, current_date + 2));
  perform smoke.expect('done_writes_final_odometer: стоимость работы отрицательная', 'repair_invalid_payload',
    $q$select public.repair_set_stage(smoke.id('RY'), 'done', '{"labor_cost": -1}')$q$);
  perform smoke.expect('done_writes_final_odometer: итоговый пробег дробный', 'repair_invalid_payload',
    $q$select public.repair_set_stage(smoke.id('RY'), 'done', '{"finished_odometer": 20300.5}')$q$);
  perform smoke.ok('done_writes_final_odometer: отказы ничего не оставили — ремонт в работе, пробег 20 000',
    smoke.q($q$select status::text from public.repairs where id = smoke.id('RY')$q$) = 'in_progress'
    and smoke.odo('V12') = 20000);

  v := public.repair_set_stage(smoke.id('RY'), 'done',
         jsonb_build_object('finished_odometer', 20300, 'reset_counter', true,
                            'reset_item_ids', jsonb_build_array(smoke.id('SP2'))));
  perform smoke.ok('done_writes_final_odometer: итоговый пробег выше текущего — точка в журнале, пробег машины 20 300',
    smoke.odo('V12') = 20300
    and smoke.q($q$select (e.source = 'repair' and e.odometer = 20300 and e.voided_at is null
                          and e.id <> r.odometer_entry_id and e.recorded_by = smoke.id('M'))::text
                     from public.repairs r join public.vehicle_odometer_entries e on e.id = r.finished_odometer_entry_id
                    where r.id = smoke.id('RY')$q$) = 'true');
  perform smoke.ok('done_writes_final_odometer: первый сброс «Bremsen» — точки не было; счётчик ТО = 20 300',
    smoke.q($q$select (point_before ->> 'existed')::text from public.repair_service_resets
                where repair_id = smoke.id('RY') and item_id = smoke.id('SP2') and reverted_at is null$q$) = 'false'
    and smoke.q($q$select last_service_odometer::text from public.vehicles where id = smoke.id('V12')$q$) = '20300');

  -- Счётчик ТО тем временем поменяли руками (форма машины): откат «Общего ТО» его не тронет.
  perform smoke.q($q$update public.vehicles set last_service_odometer = 20111 where id = smoke.id('V12') returning id$q$);
  v := public.repair_set_stage(smoke.id('RY'), 'in_progress', '{}');
  perform smoke.ok('done_writes_final_odometer: шаг назад назвал неоткатившееся «Общее ТО» (counter_changed), счётчик остался 20 111',
    v = jsonb_build_object('not_reverted', jsonb_build_array(
          jsonb_build_object('item_id', null, 'title', '', 'why', 'counter_changed')))
    and smoke.q($q$select last_service_odometer::text from public.vehicles where id = smoke.id('V12')$q$) = '20111');
  perform smoke.ok('done_writes_final_odometer: шаг назад аннулировал точку завершения, пробег вернулся к 20 000, точка создания жива',
    smoke.odo('V12') = 20000
    and smoke.q($q$select (finished_odometer_entry_id is null and finished_odometer is null)::text
                     from public.repairs where id = smoke.id('RY')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.vehicle_odometer_entries
                    where vehicle_id = smoke.id('V12') and odometer = 20300 and voided_at is not null
                      and void_reason = 'repair reopened'$q$) = '1'
    and smoke.q($q$select (e.voided_at is null)::text from public.repairs r
                     join public.vehicle_odometer_entries e on e.id = r.odometer_entry_id
                    where r.id = smoke.id('RY')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.vehicle_service_points
                    where vehicle_id = smoke.id('V12') and item_id = smoke.id('SP2')$q$) = '0');

  -- Пока ремонт снова в работе, точку «Bremsen» поставили руками: повторное завершение
  -- обязано снять СВЕЖИЙ снимок, а не вспомнить прежний.
  perform smoke.q($q$insert into public.vehicle_service_points (company_id, vehicle_id, item_id, last_done_odometer, last_done_on)
                    values (smoke.id('H'), smoke.id('V12'), smoke.id('SP2'), 15000, current_date - 90) returning item_id$q$);
  v := public.repair_set_stage(smoke.id('RY'), 'done',
         jsonb_build_object('reset_item_ids', jsonb_build_array(smoke.id('SP2'))));
  perform smoke.ok('done_writes_final_odometer: повторное завершение — свежий снимок (точка была, 15 000); прежний сброс остался историей',
    smoke.q($q$select (point_before ->> 'existed') || '/' || (point_before ->> 'last_done_odometer')
                 from public.repair_service_resets
                where repair_id = smoke.id('RY') and item_id = smoke.id('SP2') and reverted_at is null$q$) = 'true/15000'
    and smoke.q($q$select count(*)::text from public.repair_service_resets
                    where repair_id = smoke.id('RY') and reverted_at is not null$q$) = '1'
    and smoke.q($q$select (last_done_odometer = 20000 and set_by_repair_id = smoke.id('RY'))::text
                     from public.vehicle_service_points
                    where vehicle_id = smoke.id('V12') and item_id = smoke.id('SP2')$q$) = 'true');
  perform smoke.ok('done_writes_final_odometer: итоговый пробег не выше текущего — точки завершения нет',
    smoke.odo('V12') = 20000
    and smoke.q($q$select (finished_odometer = 20000 and finished_odometer_entry_id is null)::text
                     from public.repairs where id = smoke.id('RY')$q$) = 'true');
end $$;

-- ═══ 248. cancel_restore_cancel / one_off_price_unknown / clean_input_codes ═
do $$
declare v jsonb;
begin
  perform smoke.as_user('G');
  perform smoke.expect('fleet_other_org_refused: «Автопарк» соседнего депо (Süd) ремонт машины Nord не заводит', 'repair_no_access',
    $q$select public.repair_create(smoke.id('V9'), 5000, 'x', 'breakdown')$q$);
  perform smoke.ok('fleet_other_org_refused: и открытых ремонтов машины Nord не получает',
    (select count(*) from public.vehicle_open_repairs(smoke.id('V2'))) = 0);

  perform smoke.as_user('M');
  perform smoke.run('RZ', $q$select public.repair_create(smoke.id('V13'), 30500, 'WS Smoke hin und her', 'breakdown')$q$);
  perform smoke.expect('clean_input_codes: причина отмены длиннее 500 знаков', 'repair_invalid_payload',
    format($q$select public.repair_cancel(smoke.id('RZ'), '%s')$q$, repeat('x', 501)));
  v := public.repair_cancel(smoke.id('RZ'), 'Erster Irrtum');
  perform smoke.ok('cancel_restore_cancel: первая отмена — точка аннулирована, пробег 30 000', smoke.odo('V13') = 30000);
  perform public.repair_restore(smoke.id('RZ'));
  perform smoke.ok('cancel_restore_cancel: возврат — новая живая точка, пробег 30 500',
    smoke.odo('V13') = 30500
    and smoke.q($q$select (e.voided_at is null and e.odometer = 30500)::text from public.repairs r
                     join public.vehicle_odometer_entries e on e.id = r.odometer_entry_id
                    where r.id = smoke.id('RZ')$q$) = 'true');
  v := public.repair_cancel(smoke.id('RZ'), 'Zweiter Irrtum');
  perform smoke.ok('cancel_restore_cancel: вторая отмена — аннулирована и вторая точка, пробег снова 30 000, живых точек ремонта нет',
    smoke.odo('V13') = 30000
    and smoke.q($q$select count(*)::text from public.vehicle_odometer_entries
                    where vehicle_id = smoke.id('V13') and source = 'repair' and voided_at is not null$q$) = '2'
    and smoke.q($q$select count(*)::text from public.vehicle_odometer_entries
                    where vehicle_id = smoke.id('V13') and source = 'repair' and voided_at is null$q$) = '0');

  -- one_off_price_unknown: разовая покупка без цены в записанной работе — «цена неизвестна».
  perform smoke.run('RW', $q$select public.repair_record_done(smoke.id('V13'),
    '{"odometer": 29000, "description": "WS Smoke Kleinteil", "parts": [{"source": "one_off", "name": "WS Smoke Clip", "quantity": 3, "unit": "set"}]}')$q$);
  perform smoke.put('PW', smoke.q($q$select id::text from public.repair_parts where repair_id = smoke.id('RW')$q$)::uuid);
  perform smoke.ok('one_off_price_unknown: цена не названа — 0 и «цена неизвестна», единица из payload',
    smoke.q($q$select (unit_price = 0 and not price_known and unit = 'set' and quantity = 3)::text
                 from public.repair_parts where id = smoke.id('PW')$q$) = 'true');
  perform public.repair_set_part_price(smoke.id('PW'), 7);
  perform smoke.ok('one_off_price_unknown: цену внесли один раз',
    smoke.q($q$select (unit_price = 7 and price_known)::text from public.repair_parts where id = smoke.id('PW')$q$) = 'true');
  perform smoke.expect('one_off_price_unknown: второй раз — нет', 'repair_price_already_known',
    $q$select public.repair_set_part_price(smoke.id('PW'), 8)$q$);

  -- clean_input_codes: плохой ввод — код, а не сырая ошибка базы.
  perform smoke.expect('clean_input_codes: стоимость работы отрицательная', 'repair_invalid_payload',
    $q$select public.repair_record_done(smoke.id('V13'), '{"odometer": 1, "description": "x", "labor_cost": -1}')$q$);
  perform smoke.expect('clean_input_codes: стоимость работы за пределом numeric(10,2)', 'repair_invalid_payload',
    $q$select public.repair_record_done(smoke.id('V13'), '{"odometer": 1, "description": "x", "labor_cost": 100000000}')$q$);
  perform smoke.expect('clean_input_codes: стоимость работы строкой', 'repair_invalid_payload',
    $q$select public.repair_record_done(smoke.id('V13'), '{"odometer": 1, "description": "x", "labor_cost": "viel"}')$q$);
  perform smoke.expect('clean_input_codes: количество запчасти за пределом', 'repair_invalid_payload',
    $q$select public.repair_record_done(smoke.id('V13'), '{"odometer": 1, "description": "x", "parts": [{"source": "one_off", "name": "y", "quantity": 100000000}]}')$q$);
  perform smoke.expect('clean_input_codes: неизвестная единица запчасти', 'repair_invalid_payload',
    $q$select public.repair_record_done(smoke.id('V13'), '{"odometer": 1, "description": "x", "parts": [{"source": "one_off", "name": "y", "quantity": 1, "unit": "kg"}]}')$q$);
  perform smoke.expect('clean_input_codes: битый uuid позиции склада', 'repair_invalid_payload',
    $q$select public.repair_record_done(smoke.id('V13'), '{"odometer": 1, "description": "x", "parts": [{"source": "stock", "item_id": "nope", "quantity": 1}]}')$q$);
  perform smoke.expect('clean_input_codes: битый uuid пункта регламента', 'repair_invalid_payload',
    $q$select public.repair_record_done(smoke.id('V13'), '{"odometer": 1, "description": "x", "reset_item_ids": ["nope"]}')$q$);
  perform smoke.expect('clean_input_codes: дата не датой', 'repair_invalid_payload',
    $q$select public.repair_record_done(smoke.id('V13'), '{"odometer": 1, "description": "x", "occurred_on": "gestern"}')$q$);
  perform smoke.expect('clean_input_codes: 31 февраля', 'repair_invalid_payload',
    $q$select public.repair_record_done(smoke.id('V13'), '{"odometer": 1, "description": "x", "occurred_on": "2026-02-31"}')$q$);
  perform smoke.expect('clean_input_codes: дата работы в будущем', 'repair_invalid_payload',
    format($q$select public.repair_record_done(smoke.id('V13'), '{"odometer": 1, "description": "x", "occurred_on": "%s"}')$q$, current_date + 2));
  perform smoke.expect('clean_input_codes: суть длиннее 2000 знаков', 'repair_invalid_payload',
    format($q$select public.repair_record_done(smoke.id('V13'), '{"odometer": 1, "description": "%s"}')$q$, repeat('x', 2001)));
  perform smoke.expect('clean_input_codes: пробег дробный', 'repair_invalid_payload',
    $q$select public.repair_record_done(smoke.id('V13'), '{"odometer": 1.5, "description": "x"}')$q$);
  perform smoke.expect('clean_input_codes: незнакомый ключ записанной работы', 'repair_invalid_payload',
    $q$select public.repair_record_done(smoke.id('V13'), '{"odometer": 1, "description": "x", "severity": "major"}')$q$);
  perform smoke.expect('clean_input_codes: суть нового ремонта длиннее 2000 знаков', 'repair_invalid_payload',
    format($q$select public.repair_create(smoke.id('V13'), 30000, '%s', 'breakdown')$q$, repeat('x', 2001)));
  perform smoke.expect('clean_input_codes: количество со склада за пределом', 'repair_invalid_payload',
    $q$select public.repair_add_stock_part(smoke.id('RY'), smoke.id('I3'), 100000000)$q$);
  perform smoke.expect('clean_input_codes: цена разовой покупки отрицательная', 'repair_invalid_payload',
    $q$select public.repair_add_one_off_part(smoke.id('RY'), 'y', 1, 'pcs', -1, '')$q$);
  perform smoke.run('PY', $q$select public.repair_add_stock_part(smoke.id('RY'), smoke.id('I4'), 1)$q$);
  perform smoke.expect('clean_input_codes: цена запчасти за пределом', 'repair_invalid_payload',
    $q$select public.repair_set_part_price(smoke.id('PY'), 100000000)$q$);
  perform smoke.ok('clean_input_codes: отказы ничего не оставили — у V13 два ремонта, цена PY по-прежнему неизвестна',
    smoke.q($q$select count(*)::text from public.repairs where vehicle_id = smoke.id('V13')$q$) = '2'
    and smoke.q($q$select (not price_known)::text from public.repair_parts where id = smoke.id('PY')$q$) = 'true');
end $$;

-- ═══ 248 (раунд 2). stale_stage_is_wrong_stage / void_never_writes_zero ═════
do $$
declare v jsonb;
begin
  perform smoke.as_user('M');
  -- Форма завершения всегда шлёт payload. Повторный клик по уже завершённому ремонту и
  -- завершение ремонта, который коллега вернул в «Новый», — «не тот этап», не «плохой ввод».
  perform smoke.expect('stale_stage_is_wrong_stage: завершить уже завершённый (RY) с полным payload', 'repair_wrong_stage',
    format($q$select public.repair_set_stage(smoke.id('RY'), 'done', %L::jsonb)$q$,
      jsonb_build_object('occurred_on', current_date, 'labor_cost', 50, 'is_external', false, 'service_name', '',
                         'invoice_number', '', 'under_warranty', false, 'work_warranty_until', null,
                         'reset_counter', false, 'reset_item_ids', jsonb_build_array(), 'comment', '',
                         'finished_odometer', 20000)));
  perform smoke.expect('stale_stage_is_wrong_stage: завершить новый (RU), перескочив этап, с payload', 'repair_wrong_stage',
    $q$select public.repair_set_stage(smoke.id('RU'), 'done', '{"labor_cost": 50, "finished_odometer": 60000}')$q$);
  perform smoke.expect('stale_stage_is_wrong_stage: и с незнакомым ключом ответ тот же — этап важнее ввода', 'repair_wrong_stage',
    $q$select public.repair_set_stage(smoke.id('RU'), 'done', '{"labour": 1}')$q$);

  -- void_never_writes_zero: пробег V14 держала ручная точка 40 000; ремонт записал 41 000;
  -- ручную точку потом аннулировали (страж 157 пробег не трогает: живая точка ремонта выше).
  perform smoke.run('RN', $q$select public.repair_create(smoke.id('V14'), 41000, 'WS Smoke letzter Punkt', 'breakdown')$q$);
  perform smoke.ok('void_never_writes_zero: журнал держал пробег — пола у ремонта нет',
    smoke.q($q$select (odometer_before is null)::text from public.repairs where id = smoke.id('RN')$q$) = 'true');
  perform smoke.q($q$update public.vehicle_odometer_entries
                       set voided_at = now(), voided_by = smoke.id('F'), void_reason = 'Tippfehler'
                     where id = smoke.id('V14_ENTRY') returning id$q$);
  v := public.repair_delete(smoke.id('RN'));
  perform smoke.ok('void_never_writes_zero: живых точек не осталось, пола нет — пробег остался 41 000, не 0',
    smoke.odo('V14') = 41000
    and smoke.q($q$select count(*)::text from public.vehicle_odometer_entries
                    where vehicle_id = smoke.id('V14') and voided_at is null$q$) = '0');

  -- А у машины без пробега и без журнала пол — честный ноль: к нему она и возвращается.
  perform smoke.run('RO', $q$select public.repair_create(smoke.id('V15'), 250000, 'WS Smoke Neuwagen falsch', 'breakdown')$q$);
  perform smoke.ok('void_never_writes_zero: у новой машины пол = 0, пробег поднят до 250 000',
    smoke.odo('V15') = 250000
    and smoke.q($q$select odometer_before::text from public.repairs where id = smoke.id('RO')$q$) = '0');
  v := public.repair_delete(smoke.id('RO'));
  perform smoke.ok('void_never_writes_zero: удаление ремонта новой машины → ровно 0', smoke.odo('V15') = 0);
end $$;

-- ═══ 248. depot_master_runs_foreign_repair ══════════════════════════════════
-- Mia (право только в Süd) вела все ремонты машин Nord выше. Здесь — что она видит.
do $$
begin
  perform smoke.as_user('M');
  perform smoke.ok('depot_master_runs_foreign_repair: таблицу vehicles депо Nord мастер из Süd не читает',
    (select count(*) from public.vehicles where id = smoke.id('V2')) = 0);
  perform smoke.ok('depot_master_runs_foreign_repair: workshop_repair_vehicles отдаёт номер, модель, локацию, пробег и статус',
    (select count(*) = 1 and bool_and(w.plate = 'WS-SM 2' and w.make = 'MERCEDES-BENZ' and w.model = 'Sprinter' and w.year = 2021
                                      and w.organization_id = smoke.id('HN') and w.location_label = 'WS Smoke Nord'
                                      and w.current_odometer = 100000 and w.status = 'out_of_service')
       from public.workshop_repair_vehicles(smoke.id('H')) w where w.vehicle_id = smoke.id('V2')));
  perform smoke.ok('depot_master_runs_foreign_repair: машины чужой фирмы в списке нет, список чужой фирмы пуст',
    (select count(*) from public.workshop_repair_vehicles(smoke.id('H')) w where w.vehicle_id = smoke.id('VX')) = 0
    and (select count(*) from public.workshop_repair_vehicles(smoke.id('FR'))) = 0);
  perform smoke.ok('depot_master_runs_foreign_repair: мастер читает открытые ремонты и историю машины Nord',
    (select count(*) from public.vehicle_open_repairs(smoke.id('V2'))) = 1
    and (select count(*) from public.vehicle_repair_history(smoke.id('V2'))) = 1);
  perform smoke.as_user('F');
  perform smoke.ok('depot_master_runs_foreign_repair: F («Автопарк») список машин мастерской не получает, историю своей машины — получает, чужого депо — нет',
    (select count(*) from public.workshop_repair_vehicles(smoke.id('H'))) = 0
    and (select count(*) from public.vehicle_repair_history(smoke.id('V2'))) = 1
    and (select count(*) from public.vehicle_repair_history(smoke.id('V6'))) = 0);
end $$;

-- ═══ 248. foreign_company_denied ════════════════════════════════════════════
do $$
declare t text;
begin
  perform smoke.as_user('X');
  foreach t in array array[
    $q$select public.repair_set_stage(smoke.id('RA'), 'in_progress', '{}')$q$,
    $q$select public.repair_update(smoke.id('RA'), '{"description": "x"}')$q$,
    $q$select public.repair_cancel(smoke.id('RA'), 'x')$q$,
    $q$select public.repair_restore(smoke.id('RM'))$q$,
    $q$select public.repair_delete(smoke.id('RA'))$q$,
    $q$select public.repair_add_stock_part(smoke.id('RA'), smoke.id('IX'), 1)$q$,
    $q$select public.repair_add_one_off_part(smoke.id('RA'), 'x', 1, 'pcs', 1, '')$q$,
    $q$select public.repair_remove_part(smoke.id('PA3'))$q$,
    $q$select public.repair_set_part_price(smoke.id('PA3'), 1)$q$,
    $q$select public.repair_create(smoke.id('V2'), 999999, 'x', 'breakdown')$q$,
    $q$select public.repair_record_done(smoke.id('V2'), '{"odometer": 1, "description": "x"}')$q$,
    $q$select public.repair_set_stage(gen_random_uuid(), 'in_progress', '{}')$q$
  ] loop
    perform smoke.expect('foreign_company_denied: X (чужая фирма): ' || substring(t from 'public\.(\w+)'), 'repair_no_access', t);
  end loop;
  perform smoke.ok('foreign_company_denied: X не получает ни машин, ни открытых ремонтов, ни истории WS Smoke',
    (select count(*) from public.workshop_repair_vehicles(smoke.id('H'))) = 0
    and (select count(*) from public.vehicle_open_repairs(smoke.id('V2'))) = 0
    and (select count(*) from public.vehicle_repair_history(smoke.id('V2'))) = 0);
  -- Без входа (нет sub в JWT) — тот же отказ.
  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  perform smoke.expect('foreign_company_denied: без пользователя', 'repair_no_access',
    $q$select public.repair_set_stage(smoke.id('RA'), 'in_progress', '{}')$q$);
  perform smoke.ok('foreign_company_denied: без пользователя чтение пусто',
    (select count(*) from public.vehicle_open_repairs(smoke.id('V2'))) = 0);
end $$;

-- ═══ 248. archived_vehicle ══════════════════════════════════════════════════
do $$
begin
  perform smoke.as_user('M');
  perform smoke.run('RV', $q$select public.repair_create(smoke.id('V4'), 30000, 'WS Smoke vor Archiv', 'breakdown')$q$);
  perform smoke.run('RV2', $q$select public.repair_create(smoke.id('V4'), 30000, 'WS Smoke doppelt', 'breakdown')$q$);
  perform public.repair_cancel(smoke.id('RV2'), 'Doppelt');
end $$;
reset role;
-- Автопарк убрал машину в архив (как archiveVehicle: is_archived + «Не на ходу»).
update public.vehicles set is_archived = true, archived_at = now(), status = 'out_of_service' where id = smoke.id('V4');
set local role authenticated;
do $$
declare v_events text;
begin
  perform smoke.as_user('M');
  perform smoke.expect('archived_vehicle: новый ремонт на архивной машине', 'repair_vehicle_archived',
    $q$select public.repair_create(smoke.id('V4'), 30000, 'x', 'breakdown')$q$);
  perform smoke.expect('archived_vehicle: записанная работа на архивной машине', 'repair_vehicle_archived',
    $q$select public.repair_record_done(smoke.id('V4'), '{"odometer": 30000, "description": "x"}')$q$);
  perform smoke.expect('archived_vehicle: вернуть из отмены — это снова открыть ремонт', 'repair_vehicle_archived',
    $q$select public.repair_restore(smoke.id('RV2'))$q$);
  v_events := smoke.q($q$select count(*)::text from public.vehicle_status_events where vehicle_id = smoke.id('V4')$q$);
  perform public.repair_set_stage(smoke.id('RV'), 'in_progress', '{}');
  perform smoke.ok('archived_vehicle: этап существующего ремонта меняется, статус машины — нет',
    smoke.q($q$select status::text from public.repairs where id = smoke.id('RV')$q$) = 'in_progress'
    and smoke.vstatus('V4') = 'out_of_service');
  perform public.repair_set_stage(smoke.id('RV'), 'done', '{}');
  perform smoke.ok('archived_vehicle: и завершение статус не трогает, событий статуса не прибавилось',
    smoke.q($q$select status::text from public.repairs where id = smoke.id('RV')$q$) = 'done'
    and smoke.vstatus('V4') = 'out_of_service'
    and smoke.q($q$select count(*)::text from public.vehicle_status_events where vehicle_id = smoke.id('V4')$q$) = v_events);
end $$;

-- ═══ 248. repair_vehicles_lists_whole_fleet ═════════════════════════════════
-- Форма нового ремонта выбирает машину из workshop_repair_vehicles: мастер из Süd обязан
-- получить и машину Nord, у которой ремонтов ещё не было. Архивная без ремонтов не нужна
-- никому; архивная с ремонтом остаётся в списке с отметкой (её ремонт надо подписать).
do $$
begin
  perform smoke.as_user('M');
  perform smoke.ok('repair_vehicles_lists_whole_fleet: M (право только в Süd) получает машину Nord без единого ремонта',
    (select count(*) = 1 and bool_and(not w.is_archived and w.plate = 'WS-SM 9' and w.organization_id = smoke.id('HN')
                                      and w.location_label = 'WS Smoke Nord' and w.status = 'at_base')
       from public.workshop_repair_vehicles(smoke.id('H')) w where w.vehicle_id = smoke.id('V9'))
    and smoke.q($q$select count(*)::text from public.repairs where vehicle_id = smoke.id('V9')$q$) = '0');
  perform smoke.ok('repair_vehicles_lists_whole_fleet: архивной машины без ремонтов в списке нет',
    (select count(*) from public.workshop_repair_vehicles(smoke.id('H')) w where w.vehicle_id = smoke.id('V10')) = 0);
  perform smoke.ok('repair_vehicles_lists_whole_fleet: архивная машина с ремонтом в списке есть, is_archived = true',
    (select count(*) = 1 and bool_and(w.is_archived) from public.workshop_repair_vehicles(smoke.id('H')) w
      where w.vehicle_id = smoke.id('V4')));
  perform smoke.ok('repair_vehicles_lists_whole_fleet: в списке все неархивные машины фирмы (обе локации) и ни одной чужой',
    (select count(*) from public.workshop_repair_vehicles(smoke.id('H')) w where not w.is_archived)
      = smoke.q($q$select count(*)::text from public.vehicles
                    where organization_id in (smoke.id('H'), smoke.id('HN'), smoke.id('HS')) and not is_archived$q$)::bigint
    and (select count(*) from public.workshop_repair_vehicles(smoke.id('H')) w
          where w.organization_id not in (smoke.id('H'), smoke.id('HN'), smoke.id('HS'))) = 0);
  perform smoke.as_user('V');
  perform smoke.ok('repair_vehicles_lists_whole_fleet: V («Мастерская: только просмотр») список получает',
    (select count(*) from public.workshop_repair_vehicles(smoke.id('H')) w where w.vehicle_id = smoke.id('V9')) = 1);
  perform smoke.as_user('X');
  perform smoke.ok('repair_vehicles_lists_whole_fleet: X (чужая фирма) по WS Smoke не получает ничего',
    (select count(*) from public.workshop_repair_vehicles(smoke.id('H'))) = 0);
  perform smoke.as_user('F');
  perform smoke.ok('repair_vehicles_lists_whole_fleet: F (только «Автопарк») и N (без прав) — тоже ничего',
    (select count(*) from public.workshop_repair_vehicles(smoke.id('H'))) = 0);
  perform smoke.as_user('N');
  perform smoke.ok('repair_vehicles_lists_whole_fleet: N — ничего',
    (select count(*) from public.workshop_repair_vehicles(smoke.id('H'))) = 0);
end $$;
reset role;

-- ═══ 248. Схема ═════════════════════════════════════════════════════════════
do $$
declare
  v_client text[] := array[
    'repair_create(uuid, integer, text, text)',
    'repair_record_done(uuid, jsonb)',
    'repair_update(uuid, jsonb)',
    'repair_set_stage(uuid, public.repair_stage, jsonb)',
    'repair_cancel(uuid, text)',
    'repair_restore(uuid)',
    'repair_delete(uuid)',
    'repair_add_stock_part(uuid, uuid, numeric)',
    'repair_add_one_off_part(uuid, text, numeric, public.workshop_item_unit, numeric, text)',
    'repair_remove_part(uuid)',
    'repair_set_part_price(uuid, numeric)',
    'vehicle_open_repairs(uuid)',
    'vehicle_repair_history(uuid)',
    'workshop_repair_vehicles(uuid)'];
  f text;
begin
  foreach f in array v_client loop
    perform smoke.ok('schema_248: ' || f || ' — исполняет authenticated, не anon',
      has_function_privilege('authenticated', 'public.' || f, 'execute')
      and not has_function_privilege('anon', 'public.' || f, 'execute'));
  end loop;
  perform smoke.ok('schema_248: каждая функция ремонтов — security definer с search_path = public',
    not exists (
      select 1 from pg_proc p
       where p.pronamespace = 'public'::regnamespace
         and (p.proname like 'repair\_%' or p.proname in ('vehicle_open_repairs', 'vehicle_repair_history',
                                                         'workshop_repair_vehicles', 'vehicles_repair_status_hold'))
         and (not p.prosecdef or p.proconfig is null or not ('search_path=public' = any(p.proconfig)))));
  perform smoke.ok('schema_248: служебные функции (всё, что не в клиентском списке) клиенту не выданы',
    (select count(*) > 5 from pg_proc p
      where p.pronamespace = 'public'::regnamespace
        and (p.proname like 'repair\_%' or p.proname = 'vehicles_repair_status_hold'))
    and not exists (
      select 1 from pg_proc p
       where p.pronamespace = 'public'::regnamespace
         and (p.proname like 'repair\_%' or p.proname = 'vehicles_repair_status_hold')
         and p.proname not in ('repair_create', 'repair_record_done', 'repair_update', 'repair_set_stage', 'repair_cancel',
                               'repair_restore', 'repair_delete', 'repair_add_stock_part', 'repair_add_one_off_part',
                               'repair_remove_part', 'repair_set_part_price')
         and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))));
  perform smoke.ok('schema_248: триггер удержания статуса стоит на vehicles',
    exists (select 1 from pg_trigger where tgname = 'vehicles_repair_status_hold'
               and tgrelid = 'public.vehicles'::regclass and not tgisinternal));
end $$;

rollback;

\pset tuples_only on
\pset format unaligned
select 'WORKSHOP SMOKE OK';
