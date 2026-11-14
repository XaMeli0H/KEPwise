-- Смоук мастерской (миграции 246–249, 252, 253, 255, 279, 280, 282, 290): склад и оборудование на фирме,
-- схема ремонтов в три этапа, функции этапов и удержание статуса машины, закупки, склад по партиям
-- («сначала старые», 279), восстановление удалённой закупки (280) и закупка из счёта (282) — на
-- живой базе. Цена запчасти из склада с 279 — по партиям, а не «последняя».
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
-- Секции 249 перечислены у своего блока (переезд, передача, удаление, витрины ассистента).
-- Секции 253 (завершённый ремонт закрыт, деньги и бумаги правятся на месте):
-- done_is_closed_four_functions, done_is_closed_step_back_reopens, done_money_edits_in_place,
-- done_money_forbidden_keys, done_money_rights, done_money_part_price, done_money_parts_closed,
-- done_money_step_back_keeps_odometer, done_is_closed_recorded_edits_in_place, schema_253;
-- done_money_archived_vehicle живёт в блоке архивной машины (248, рядом с
-- no_reopen_on_archived_vehicle).
-- Под 253 переведены и секции 248: done_resets_points_and_counter (правка содержания
-- завершённого — отказ repair_done_closed, в том числе вперемешку со стоимостью; затем шаг
-- назад → завершить заново), clean_input_codes (запчасти — на записанной работе),
-- no_reopen_on_archived_vehicle (у завершённого на архивной машине правятся только деньги
-- и бумаги: шага назад там нет).
-- Секции 252 (закупки): purchase_shape_checks, purchase_reversal_must_match,
-- purchase_reversal_needs_reason, purchase_reversal_foreign_denied,
-- purchase_reversal_cancels_receipt, purchase_reversal_once,
-- purchase_last_price_skips_reversed, purchase_adjustment_gives_price,
-- purchase_ai_stock_last_price, schema_252.
-- Секции 255: check_void (отмена проверки UVV), repair_vehicles_fleet_number, ai_views_barrier_all,
-- schema_255.
-- Секции 279 (в самом конце, после 255): lots_fifo_consumption (расход — старая партия до конца,
-- потом новая; разбор хранится; сумма точная, цена — округлённая), lots_uncovered_filled_by_next_receipt
-- (часть без партии — «цена неизвестна», следующий приход гасит её). В секциях 248/252 под 279
-- переписаны: stock_part_goes_negative (остаток 3, списали 5 — покрыто 3 из 5, цена неизвестна),
-- purchase_last_price_skips_reversed (цену даёт партия; отмена закрывает партию и лишает цены
-- строки, что из неё брали), schema_248/schema_252/ai_stock_flags (триггер line_total, unpriced_stock).
-- Секции 280 (в самом конце, после 279): purchase_restore (восстановление: копия прихода с
-- replaces_id, партия гасит списания без закупки и возвращает цену строке ремонта; отказы
-- workshop_purchase_gone / workshop_item_archived / repair_no_access; право M, не V/X/N/F), schema_280.
-- Секции 282 (там же): invoice_book (проведение счёта одной транзакцией: файл, новая и
-- существующая позиции, приходы со ссылкой; откат всего при плохой строке; отказы по форме пути,
-- праву и дате), invoice_files (политики чтения и вставки, CHECK пути, журнал не правится и не
-- стирается, страж, restrict), invoice_carry (правка и восстановление закупки сохраняют ссылку
-- на счёт), schema_282 (права, definer, политики таблицы и Storage). Сцена: позиции IR1…IR3,
-- файл счёта FI1 на головной WS Smoke; счета в живой базе других фирм не трогаются.
-- Сцена 253/252: машины Z1…Z3 (Nord), позиции «Zündkerze» и «Kabelbinder», позиции закупок
-- «Kauf …» заводит сам мастер M. На Z1 два ремонта подряд: RC (закрытость и шаг назад) и
-- RD (деньги на месте, цена запчасти, last_finished_odometer).

-- Секции 290 (в самом конце): replace_only_by_functions (пометку «заменяет закупку» пишут только
-- функции правки и восстановления; прямой запрос мастера — отказ; служебная роль — как раньше),
-- schema_290. Под 290 строже стала и schema_248: repair_parts_line_total клиенту не выдана.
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
  -- 279: line_total считает триггер до проверок, и отрицательная цена даёт отрицательную сумму;
  -- проверка суммы стоит по имени раньше проверки цены (обе нарушены — сообщает первая).
  perform smoke.expect('repair_parts_shape: отрицательная цена',
    'new row for relation "repair_parts" violates check constraint "repair_parts_line_total_check"',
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
  -- 279: цену даёт разбор по партиям. Партия (3 л по 9,90) покрывает только 3 из 5 л — строка
  -- без цены (price_known = false, 0 / 0), пока остальное не покрыто следующим приходом.
  perform smoke.ok('stock_part_goes_negative: остаток 3, списали 5 → баланс −2, строка запчасти есть, цена неизвестна (покрыто 3 из 5)',
    smoke.balance('I3') = -2
    and smoke.q($q$select (source = 'stock' and item_id = smoke.id('I3') and quantity = 5 and unit = 'liter' and unit_price = 0
                          and line_total = 0 and not price_known and name = 'WS Smoke Motoröl' and part_number = 'OEL-5W30' and removed_at is null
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

  -- 253: завершённый ремонт закрыт. Снять галочку, поправить дату, суть или пробег на месте
  -- нельзя; на месте правятся только деньги и бумаги (секции done_money_*). Хватает одного
  -- ключа содержания, чтобы отказ получил весь payload — стоимость вперемешку с галочками не
  -- проходит и ничего не сдвигает. Содержание на месте правится только у записанной работы —
  -- секция done_is_closed_recorded_edits_in_place.
  perform smoke.expect('done_resets_points_and_counter: стоимость вперемешку с галочками — завершённый закрыт целиком', 'repair_done_closed',
    format($q$select public.repair_update(smoke.id('RA'), %L::jsonb)$q$,
      jsonb_build_object('labor_cost', 200, 'reset_counter', false, 'reset_item_ids', jsonb_build_array(smoke.id('SP1')))));
  perform smoke.expect('done_resets_points_and_counter: дата работы и суть — тот же отказ', 'repair_done_closed',
    format($q$select public.repair_update(smoke.id('RA'), %L::jsonb)$q$,
      jsonb_build_object('occurred_on', current_date - 2, 'description', 'WS Smoke Kupplung neu')));
  perform smoke.expect('done_resets_points_and_counter: пробег у завершённого — «закрыт», а не «не тот этап»', 'repair_done_closed',
    $q$select public.repair_update(smoke.id('RA'), '{"odometer": 100700}')$q$);
  perform smoke.expect('done_resets_points_and_counter: неизвестный ключ — «закрыт» важнее ввода', 'repair_done_closed',
    $q$select public.repair_update(smoke.id('RA'), '{"labour": 1}')$q$);
  perform smoke.expect('done_resets_points_and_counter: дата работы в будущем — тоже «закрыт»', 'repair_done_closed',
    format($q$select public.repair_update(smoke.id('RA'), '{"occurred_on": "%s"}')$q$, current_date + 2));
  perform smoke.ok('done_resets_points_and_counter: отказы ничего не сдвинули — обе точки, счётчик, стоимость и суть прежние, строк «edited» нет',
    smoke.q($q$select count(*)::text from public.vehicle_service_points
                where vehicle_id = smoke.id('V2') and item_id in (smoke.id('SP1'), smoke.id('SP2'))
                  and last_done_odometer = 100600 and last_done_on = current_date - 1
                  and set_by_repair_id = smoke.id('RA')$q$) = '2'
    and smoke.q($q$select last_service_odometer::text from public.vehicles where id = smoke.id('V2')$q$) = '100600'
    and smoke.q($q$select (labor_cost = 120.5 and description = 'WS Smoke Kupplung' and occurred_on = current_date - 1
                          and counter_before = 90000)::text from public.repairs where id = smoke.id('RA')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.repair_stage_events
                    where repair_id = smoke.id('RA') and reason = 'edited'$q$) = '0');

  -- Путь правки — шаг назад: он откатывает ВСЕ галочки и «Общее ТО», завершение ставит
  -- заново только отмеченное. Сняли «Bremsen» и «Общее ТО», поправили стоимость и дату.
  v := public.repair_set_stage(smoke.id('RA'), 'in_progress', '{}');
  perform smoke.ok('done_resets_points_and_counter: шаг назад вернул «Bremsen» к 70 000, счётчик — к 90 000, точку «Ölwechsel» убрал (её не было)',
    v = '{"not_reverted": []}'::jsonb
    and smoke.q($q$select (last_done_odometer = 70000 and set_by_repair_id is null)::text from public.vehicle_service_points
                    where vehicle_id = smoke.id('V2') and item_id = smoke.id('SP2')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.vehicle_service_points
                    where vehicle_id = smoke.id('V2') and item_id = smoke.id('SP1')$q$) = '0'
    and smoke.q($q$select last_service_odometer::text from public.vehicles where id = smoke.id('V2')$q$) = '90000'
    and smoke.q($q$select (counter_before is null)::text from public.repairs where id = smoke.id('RA')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.repair_service_resets where repair_id = smoke.id('RA') and reverted_at is null$q$) = '0');
  v := public.repair_set_stage(smoke.id('RA'), 'done',
         jsonb_build_object('occurred_on', current_date - 2, 'finished_odometer', 100600, 'labor_cost', 200,
                            'reset_item_ids', jsonb_build_array(smoke.id('SP1'))));
  perform smoke.ok('done_resets_points_and_counter: повторное завершение без галочки «Bremsen» и без «Общего ТО» — они остались откатанными, стоимость новая',
    v = '{"not_reverted": []}'::jsonb
    and smoke.q($q$select (last_done_odometer = 70000 and set_by_repair_id is null)::text from public.vehicle_service_points
                    where vehicle_id = smoke.id('V2') and item_id = smoke.id('SP2')$q$) = 'true'
    and smoke.q($q$select last_service_odometer::text from public.vehicles where id = smoke.id('V2')$q$) = '90000'
    and smoke.q($q$select (labor_cost = 200 and counter_before is null)::text from public.repairs where id = smoke.id('RA')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.repair_service_resets where repair_id = smoke.id('RA') and reverted_at is null$q$) = '1');
  perform smoke.ok('done_resets_points_and_counter: новая дата работы — точка «Ölwechsel» стоит от неё',
    smoke.q($q$select (last_done_on = current_date - 2 and last_done_odometer = 100600 and set_by_repair_id = smoke.id('RA'))::text
                 from public.vehicle_service_points
                where vehicle_id = smoke.id('V2') and item_id = smoke.id('SP1')$q$) = 'true');
  -- Вернули обе галочки и «Общее ТО» тем же путём — для следующей секции.
  perform public.repair_set_stage(smoke.id('RA'), 'in_progress', '{}');
  perform public.repair_set_stage(smoke.id('RA'), 'done',
    jsonb_build_object('occurred_on', current_date - 1, 'finished_odometer', 100600, 'reset_counter', true,
                       'reset_item_ids', jsonb_build_array(smoke.id('SP1'), smoke.id('SP2'))));
  perform smoke.ok('done_resets_points_and_counter: журнал этапов хранит каждый шаг назад и каждое завершение; строк done → done «edited» у ремонта нет',
    smoke.q($q$select count(*)::text from public.repair_stage_events
                where repair_id = smoke.id('RA') and from_stage = 'done' and to_stage = 'in_progress'
                  and actor_id = smoke.id('M')$q$) = '3'
    and smoke.q($q$select count(*)::text from public.repair_stage_events
                    where repair_id = smoke.id('RA') and from_stage = 'in_progress' and to_stage = 'done'
                      and actor_id = smoke.id('M')$q$) = '4'
    and smoke.q($q$select count(*)::text from public.repair_stage_events
                    where repair_id = smoke.id('RA') and from_stage = 'done' and to_stage = 'done'$q$) = '0');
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
  perform smoke.ok('void_restores_pre_repair_odometer: ремонт на текущем пробеге точки не писал; после удаления пробег не упал до 100 000',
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
                          and r.odometer_entry_id is null and e.recorded_by = smoke.id('M'))::text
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
  perform smoke.ok('done_writes_final_odometer: шаг назад аннулировал точку завершения, пробег вернулся к 20 000 (точки создания не было: ремонт заведён на текущем пробеге)',
    smoke.odo('V12') = 20000
    and smoke.q($q$select (finished_odometer_entry_id is null and finished_odometer is null)::text
                     from public.repairs where id = smoke.id('RY')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.vehicle_odometer_entries
                    where vehicle_id = smoke.id('V12') and odometer = 20300 and voided_at is not null
                      and void_reason = 'repair reopened'$q$) = '1'
    and smoke.q($q$select (odometer_entry_id is null)::text from public.repairs where id = smoke.id('RY')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.vehicle_odometer_entries
                    where vehicle_id = smoke.id('V12') and voided_at is null$q$) = '1'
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
  -- Запчасти — на записанной работе RW: завершённый ремонт RY с 253 закрыт (его отказ
  -- стоит раньше разбора ввода — секция done_is_closed_five_functions).
  perform smoke.expect('clean_input_codes: количество со склада за пределом', 'repair_invalid_payload',
    $q$select public.repair_add_stock_part(smoke.id('RW'), smoke.id('I3'), 100000000)$q$);
  perform smoke.expect('clean_input_codes: цена разовой покупки отрицательная', 'repair_invalid_payload',
    $q$select public.repair_add_one_off_part(smoke.id('RW'), 'y', 1, 'pcs', -1, '')$q$);
  perform smoke.run('PY', $q$select public.repair_add_stock_part(smoke.id('RW'), smoke.id('I4'), 1)$q$);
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

-- ═══ 248 (раунд 3). equal_odometer_writes_no_point ══════════════════════════
-- Ремонт пишет точку в журнал пробега, только когда приносит новое, более высокое
-- показание. Пробег «как на карточке» — не показание прибора: точка «сегодня, тот же
-- пробег» сдвигала бы километры и расход между периодами. V14: пробег 41 000, живых
-- точек нет.
do $$
declare
  v jsonb;
  v_entries text;
begin
  perform smoke.as_user('M');
  v_entries := smoke.q($q$select count(*)::text from public.vehicle_odometer_entries where vehicle_id = smoke.id('V14')$q$);

  perform smoke.run('RE1', $q$select public.repair_create(smoke.id('V14'), 41000, 'WS Smoke gleicher Stand', 'breakdown')$q$);
  perform smoke.ok('equal_odometer_writes_no_point: новый ремонт ровно на текущем пробеге — строк в журнале не прибавилось, ссылки на точку нет, пробег в ремонте есть',
    smoke.q($q$select count(*)::text from public.vehicle_odometer_entries where vehicle_id = smoke.id('V14')$q$) = v_entries
    and smoke.q($q$select (odometer_entry_id is null and odometer_before is null and odometer = 41000)::text
                     from public.repairs where id = smoke.id('RE1')$q$) = 'true'
    and smoke.odo('V14') = 41000 and smoke.vstatus('V14') = 'out_of_service');
  v := public.repair_delete(smoke.id('RE1'));
  perform smoke.ok('equal_odometer_writes_no_point: удаление проходит, пробег не изменился, в журнале ничего не аннулировано',
    smoke.odo('V14') = 41000 and smoke.vstatus('V14') = 'at_base'
    and smoke.q($q$select count(*)::text from public.repairs where id = smoke.id('RE1')$q$) = '0'
    and smoke.q($q$select count(*)::text from public.vehicle_odometer_entries where vehicle_id = smoke.id('V14')$q$) = v_entries);

  -- Правка пробега нового ремонта: до текущего — точки нет, выше — точка есть.
  perform smoke.run('RE2', $q$select public.repair_create(smoke.id('V14'), 41200, 'WS Smoke Korrektur', 'breakdown')$q$);
  v := public.repair_update(smoke.id('RE2'), '{"odometer": 41000}');
  perform smoke.ok('equal_odometer_writes_no_point: правка пробега нового ремонта до текущего (41 000) — прежняя точка аннулирована, новой нет',
    smoke.odo('V14') = 41000
    and smoke.q($q$select (odometer_entry_id is null and odometer = 41000)::text from public.repairs where id = smoke.id('RE2')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.vehicle_odometer_entries
                    where vehicle_id = smoke.id('V14') and voided_at is null$q$) = '0');
  v := public.repair_cancel(smoke.id('RE2'), 'Nur Test');
  perform smoke.ok('equal_odometer_writes_no_point: отмена ремонта без точки ничего не аннулирует, пробег 41 000', smoke.odo('V14') = 41000);
  perform public.repair_restore(smoke.id('RE2'));
  perform smoke.ok('equal_odometer_writes_no_point: возврат из отмены на текущем пробеге точки не пишет',
    smoke.q($q$select (odometer_entry_id is null)::text from public.repairs where id = smoke.id('RE2')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.vehicle_odometer_entries
                    where vehicle_id = smoke.id('V14') and voided_at is null$q$) = '0');
  v := public.repair_delete(smoke.id('RE2'));

  -- Записанная работа: кузовной ремонт передаёт пробег с карточки — точки нет.
  v_entries := smoke.q($q$select count(*)::text from public.vehicle_odometer_entries where vehicle_id = smoke.id('V14')$q$);
  perform smoke.run('RE3', $q$select public.repair_record_done(smoke.id('V14'), '{"odometer": 41000, "description": "WS Smoke Karosserie"}')$q$);
  perform smoke.ok('equal_odometer_writes_no_point: записанная работа ровно на текущем пробеге — точки нет',
    smoke.q($q$select count(*)::text from public.vehicle_odometer_entries where vehicle_id = smoke.id('V14')$q$) = v_entries
    and smoke.q($q$select (odometer_entry_id is null and odometer = 41000 and finished_odometer = 41000)::text
                     from public.repairs where id = smoke.id('RE3')$q$) = 'true'
    and smoke.odo('V14') = 41000);
  perform smoke.run('RE4', $q$select public.repair_record_done(smoke.id('V14'), '{"odometer": 41500, "description": "WS Smoke Inspektion"}')$q$);
  perform smoke.ok('equal_odometer_writes_no_point: записанная работа выше текущего — ровно одна новая точка, пробег 41 500',
    smoke.q($q$select count(*)::text from public.vehicle_odometer_entries where vehicle_id = smoke.id('V14')$q$)::int = v_entries::int + 1
    and smoke.q($q$select (e.odometer = 41500 and e.source = 'repair' and e.voided_at is null)::text
                     from public.repairs r join public.vehicle_odometer_entries e on e.id = r.odometer_entry_id
                    where r.id = smoke.id('RE4')$q$) = 'true'
    and smoke.odo('V14') = 41500);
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
  -- Третий ремонт уйдёт в архив уже «в работе» (no_reopen_on_archived_vehicle).
  perform smoke.run('RV3', $q$select public.repair_create(smoke.id('V4'), 30000, 'WS Smoke in Arbeit', 'breakdown')$q$);
  perform public.repair_set_stage(smoke.id('RV3'), 'in_progress', '{}');
end $$;
reset role;
-- Автопарк убрал машину в архив (как archiveVehicle: is_archived + «Не на ходу»).
update public.vehicles set is_archived = true, archived_at = now(), status = 'out_of_service' where id = smoke.id('V4');
set local role authenticated;
do $$
declare
  v_events text;
  v_money jsonb;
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

  -- no_reopen_on_archived_vehicle: на архивной машине ремонт движется только к закрытию.
  perform smoke.expect('no_reopen_on_archived_vehicle: шаг назад из «Завершён» на архивной машине', 'repair_vehicle_archived',
    $q$select public.repair_set_stage(smoke.id('RV'), 'in_progress', '{}')$q$);
  perform smoke.expect('no_reopen_on_archived_vehicle: шаг назад из «В работе» в «Новый»', 'repair_vehicle_archived',
    $q$select public.repair_set_stage(smoke.id('RV3'), 'new', '{}')$q$);
  perform smoke.expect('no_reopen_on_archived_vehicle: вернуть отменённый ремонт', 'repair_vehicle_archived',
    $q$select public.repair_restore(smoke.id('RV2'))$q$);
  perform smoke.expect('no_reopen_on_archived_vehicle: неверный переход остаётся «не тем этапом»', 'repair_wrong_stage',
    $q$select public.repair_set_stage(smoke.id('RV'), 'new', '{}')$q$);
  perform smoke.ok('no_reopen_on_archived_vehicle: отказы ничего не сдвинули',
    smoke.q($q$select string_agg(status::text, ',' order by description) from public.repairs where vehicle_id = smoke.id('V4')$q$)
      = 'cancelled,in_progress,done');
  -- Закрывать можно: ремонт «в работе» отменяется (и завершается — RV выше). У завершённого
  -- на архивной машине шага назад нет (отказ выше), поэтому с 253 у него правятся только
  -- деньги и бумаги — на месте; содержание и запчасти закрыты. Это названная цена решения
  -- 253, а не недосмотр.
  perform public.repair_cancel(smoke.id('RV3'), 'Fahrzeug verkauft');
  perform smoke.expect('no_reopen_on_archived_vehicle: содержание завершённого ремонта архивной машины на месте не правится', 'repair_done_closed',
    $q$select public.repair_update(smoke.id('RV'), '{"description": "WS Smoke nachgetragen"}')$q$);
  perform smoke.expect('no_reopen_on_archived_vehicle: деньги вперемешку с комментарием — тот же отказ', 'repair_done_closed',
    $q$select public.repair_update(smoke.id('RV'), '{"labor_cost": 80, "comment": "Nachtrag"}')$q$);
  perform smoke.expect('no_reopen_on_archived_vehicle: и запчасть в него не добавить', 'repair_done_closed',
    $q$select public.repair_add_one_off_part(smoke.id('RV'), 'WS Smoke Nachtrag', 1, 'pcs', 5, '')$q$);
  perform smoke.ok('no_reopen_on_archived_vehicle: отказы у завершённого ничего не оставили — стоимость, счёт и журнал прежние',
    smoke.q($q$select (status = 'done' and labor_cost = 0 and invoice_number = '' and comment = '')::text
                 from public.repairs where id = smoke.id('RV')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.repair_stage_events
                    where repair_id = smoke.id('RV') and reason = 'edited'$q$) = '0');
  -- done_money_archived_vehicle: правка денег — единственный путь, и он открыт.
  v_money := public.repair_update(smoke.id('RV'), '{"labor_cost": 80, "invoice_number": "RE-9"}');
  perform smoke.ok('done_money_archived_vehicle: стоимость и № счёта завершённого ремонта архивной машины правятся на месте, в журнале — done → done «edited»',
    v_money = '{"not_reverted": []}'::jsonb
    and smoke.q($q$select (status = 'done' and labor_cost = 80 and invoice_number = 'RE-9')::text
                     from public.repairs where id = smoke.id('RV')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.repair_stage_events
                    where repair_id = smoke.id('RV') and from_stage = 'done' and to_stage = 'done'
                      and reason = 'edited' and actor_id = smoke.id('M')$q$) = '1');
  perform smoke.ok('no_reopen_on_archived_vehicle: ремонт «в работе» отменён, завершённый остался завершённым и без запчастей; статус машины и события статуса не тронуты',
    smoke.q($q$select status::text from public.repairs where id = smoke.id('RV3')$q$) = 'cancelled'
    and smoke.q($q$select status::text from public.repairs where id = smoke.id('RV')$q$) = 'done'
    and smoke.q($q$select count(*)::text from public.repair_parts where repair_id = smoke.id('RV')$q$) = '0'
    and smoke.vstatus('V4') = 'out_of_service'
    and smoke.q($q$select is_archived::text from public.vehicles where id = smoke.id('V4')$q$) = 'true'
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
         -- 279: repair_parts_line_total — триггерная функция без доступа к таблицам (только
         -- round(quantity × unit_price) над new), исполняется правами вставляющего, не definer.
         and p.proname <> 'repair_parts_line_total'
         and (not p.prosecdef or p.proconfig is null or not ('search_path=public' = any(p.proconfig)))));
  perform smoke.ok('schema_279: repair_parts_line_total — триггерная функция (returns trigger), не definer',
    exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace
              and p.proname = 'repair_parts_line_total' and not p.prosecdef and p.prorettype = 'trigger'::regtype));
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

-- ═══════════════════════════════════════════════════════════════════════════
-- ═══ 249. Зависимые объекты: переезд, передача, удаление, витрины ассистента ═
-- ═══════════════════════════════════════════════════════════════════════════
-- Секции: move_vehicle_carries_repairs, transfer_blocked_by_open_repair,
-- transfer_allowed_after_cancel, transferred_out_repairs_stay, transfer_return_brings_repairs_back,
-- depot_delete_refused_with_stock_repairs, company_delete_clears_workshop, ai_views_scoped,
-- ai_repairs_parts_total_live_only, ai_stock_flags, ai_equipment_uses_passed_check,
-- ai_views_barrier, ai_run_query_no_value_in_error, ai_run_query_runtime_errors_are_silent,
-- ai_run_query_gate_cannot_carry_data, schema_249.
-- Сцена 249: A — Anton Admin (админ головной: переносит машины между локациями);
-- T — Tom Transfer («Автопарк: изменять» в Nord и в WS Fremd: передаёт машины);
-- связка WS Smoke ↔ WS Fremd активна; W1 (Nord) — переедет в Süd с открытым ремонтом;
-- W2 (Nord) — уйдёт в WS Fremd и вернётся; депо «WS Smoke Ost» с W4 — удаляется;
-- позиции «Keilriemen» (5 шт. по 12,50), «Minus», «Knapp»; оборудование E2…E4.

-- Ожидаемый отказ с DETAIL (образец — scripts/inventory-smoke.sql).
create function smoke.expect_detail(p_label text, p_code text, p_detail text, p_sql text) returns void language plpgsql as $$
declare v_msg text; v_detail text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_msg = message_text, v_detail = pg_exception_detail;
    if v_msg = p_code and v_detail is not distinct from p_detail then
      raise notice 'ok  % → % (%)', p_label, p_code, p_detail;
      return;
    end if;
    raise exception 'SMOKE FAIL [%]: ждали % (%), получили % (%)', p_label, p_code, p_detail, v_msg, v_detail;
  end;
  raise exception 'SMOKE FAIL [%]: ждали % (%), вызов прошёл', p_label, p_code, p_detail;
end $$;

-- Вопрос ассистента: витрины читаются только через ai.run_query, от имени человека.
create function smoke.ai(p_org text, p_sql text) returns jsonb language plpgsql as $$
begin
  return ai.run_query(p_sql, smoke.id(p_org));
end $$;

-- Сколько строк ответа, где колонка подходит под шаблон like.
create function smoke.rows_like(p_rows jsonb, p_col text, p_pattern text) returns bigint language sql immutable as $$
  select count(*) from jsonb_array_elements(p_rows) e where e ->> p_col like p_pattern;
$$;

-- Слепок журнала склада фирмы: любое изменение существующих строк меняет его.
create function smoke.movements_md5(p_company text) returns text language sql security definer as $$
  select md5(coalesce(string_agg(to_jsonb(m)::text, '|' order by m.id), ''))
    from public.workshop_movements m where m.company_id = smoke.id(p_company);
$$;

grant execute on all functions in schema smoke to authenticated;

select smoke.put('A',   'a2490000-0000-4000-8000-000000000001'),
       smoke.put('T',   'a2490000-0000-4000-8000-000000000002'),
       smoke.put('W1',  'a2490000-0000-4000-8000-000000000011'),
       smoke.put('W2',  'a2490000-0000-4000-8000-000000000012'),
       smoke.put('W4',  'a2490000-0000-4000-8000-000000000014'),
       smoke.put('WK',  'a2490000-0000-4000-8000-000000000015'),
       smoke.put('WK2', 'a2490000-0000-4000-8000-000000000016'),
       smoke.put('WD',  'a2490000-0000-4000-8000-000000000017'),
       smoke.put('I5',  'a2490000-0000-4000-8000-000000000021'),
       smoke.put('I6',  'a2490000-0000-4000-8000-000000000022'),
       smoke.put('I7',  'a2490000-0000-4000-8000-000000000023'),
       smoke.put('IK',  'a2490000-0000-4000-8000-000000000024'),
       smoke.put('IK2', 'a2490000-0000-4000-8000-000000000025'),
       smoke.put('ID',  'a2490000-0000-4000-8000-000000000026'),
       smoke.put('E2',  'a2490000-0000-4000-8000-000000000031'),
       smoke.put('E3',  'a2490000-0000-4000-8000-000000000032'),
       smoke.put('E4',  'a2490000-0000-4000-8000-000000000033'),
       smoke.put('EK',  'a2490000-0000-4000-8000-000000000034'),
       smoke.put('HO',  'a2490000-0000-4000-8000-000000000041'),
       smoke.put('K',   'a2490000-0000-4000-8000-000000000042'),
       smoke.put('KD',  'a2490000-0000-4000-8000-000000000043'),
       smoke.put('K2',  'a2490000-0000-4000-8000-000000000044'),
       smoke.put('DH',  'a2490000-0000-4000-8000-000000000045'),
       smoke.put('DD',  'a2490000-0000-4000-8000-000000000046'),
       smoke.put('RO',  'a2490000-0000-4000-8000-000000000051'),
       smoke.put('RK',  'a2490000-0000-4000-8000-000000000052'),
       smoke.put('RK2', 'a2490000-0000-4000-8000-000000000053'),
       smoke.put('RD',  'a2490000-0000-4000-8000-000000000054'),
       smoke.put('PK',  'a2490000-0000-4000-8000-000000000061'),
       smoke.put('PK2', 'a2490000-0000-4000-8000-000000000062'),
       smoke.put('PD',  'a2490000-0000-4000-8000-000000000063'),
       smoke.put('SPK', 'a2490000-0000-4000-8000-000000000071') \g /dev/null

do $$
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values
    (smoke.id('A'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-a@workshop.test', '{"full_name":"Anton Admin"}', now(), now()),
    (smoke.id('T'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-t@workshop.test', '{"full_name":"Tom Transfer"}', now(), now());
  insert into public.organization_members (organization_id, user_id, is_owner, module_access) values
    (smoke.id('H'),  smoke.id('A'), false, '{"admin":"edit"}'),
    (smoke.id('HN'), smoke.id('T'), false, '{"fleet":"edit"}'),
    (smoke.id('FR'), smoke.id('T'), false, '{"fleet":"edit"}');
  insert into public.company_links (company_a, company_b, status)
  select least(smoke.id('H'), smoke.id('FR')), greatest(smoke.id('H'), smoke.id('FR')), 'active';

  insert into public.organizations (id, name, parent_id) values (smoke.id('HO'), 'WS Smoke Ost', smoke.id('H'));
  insert into public.vehicles (id, organization_id, fleet_number, plate_number, make, model, year, status, current_odometer, last_service_odometer)
  values (smoke.id('W1'), smoke.id('HN'), 'WS-249A', 'WS-SM 21', 'MERCEDES-BENZ', 'Sprinter', 2021, 'at_base', 40000, 30000),
         (smoke.id('W2'), smoke.id('HN'), 'WS-249B', 'WS-SM 22', 'FORD', 'Transit', 2020, 'at_base', 7000, 0),
         (smoke.id('W4'), smoke.id('HO'), 'WS-249D', 'WS-SM 24', 'FORD', 'Transit', 2020, 'at_base', 9000, 0);

  insert into public.workshop_items (id, company_id, name, unit, min_quantity)
  values (smoke.id('I5'), smoke.id('H'), 'WS Smoke Keilriemen', 'pcs', 0),
         (smoke.id('I6'), smoke.id('H'), 'WS Smoke Minus', 'pcs', 0),
         (smoke.id('I7'), smoke.id('H'), 'WS Smoke Knapp', 'pcs', 5);
  insert into public.workshop_movements (company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by, reason)
  values (smoke.id('H'), smoke.id('I5'), 'in',  5, 12.50, current_date, smoke.id('M'), ''),
         (smoke.id('H'), smoke.id('I6'), 'in',  1,  4.00, current_date, smoke.id('M'), ''),
         (smoke.id('H'), smoke.id('I6'), 'out', 3,  null, current_date, smoke.id('M'), 'WS Smoke Zählfehler'),
         (smoke.id('H'), smoke.id('I7'), 'in',  2,  3.00, current_date, smoke.id('M'), '');

  -- E2: пройдена 400 дней назад, 10 дней назад — проверка с замечаниями. E3: пройденной
  -- нет вовсе. E4: журнал пуст.
  insert into public.workshop_equipment (id, company_id, name, uvv_interval_months)
  values (smoke.id('E2'), smoke.id('H'), 'WS Smoke Kompressor', 12),
         (smoke.id('E3'), smoke.id('H'), 'WS Smoke Wagenheber', 6),
         (smoke.id('E4'), smoke.id('H'), 'WS Smoke Presse', 12);
  insert into public.workshop_equipment_checks (company_id, equipment_id, checked_on, result, recorded_by)
  values (smoke.id('H'), smoke.id('E2'), current_date - 400, 'passed', smoke.id('M')),
         (smoke.id('H'), smoke.id('E2'), current_date - 10,  'issues', smoke.id('M')),
         (smoke.id('H'), smoke.id('E3'), current_date - 30,  'issues', smoke.id('M')),
         (smoke.id('H'), smoke.id('E3'), current_date - 20,  'issues', smoke.id('M'));
end $$;

set local role authenticated;

-- ═══ 249. move_vehicle_carries_repairs ══════════════════════════════════════
-- Машина с ремонтом «в работе» переезжает Nord → Süd: ремонт и его запчасти (живые и
-- убранные) едут за ней, фирма прежняя, журнал склада не тронут, ремонт ведётся дальше.
do $$
declare
  v_mov text;
  v_events text;
  v jsonb;
begin
  perform smoke.as_user('M');
  perform smoke.run('RW1', $q$select public.repair_create(smoke.id('W1'), 40000, 'WS Smoke Umzug', 'breakdown')$q$);
  perform public.repair_set_stage(smoke.id('RW1'), 'in_progress', '{}');
  perform smoke.run('PW1', $q$select public.repair_add_stock_part(smoke.id('RW1'), smoke.id('I5'), 1)$q$);
  perform smoke.run('PW2', $q$select public.repair_add_one_off_part(smoke.id('RW1'), 'WS Smoke Schraube', 2, 'pcs', 15, 'Baumarkt')$q$);
  perform smoke.run('PW3', $q$select public.repair_add_one_off_part(smoke.id('RW1'), 'WS Smoke Fehlkauf', 1, 'pcs', 100, '')$q$);
  perform public.repair_remove_part(smoke.id('PW3'));
  v_mov := smoke.movements_md5('H');
  v_events := smoke.q($q$select count(*)::text from public.repair_stage_events where vehicle_id = smoke.id('W1')$q$);

  perform smoke.expect('move_vehicle_carries_repairs: мастер (не админ фирмы) машину не переносит', 'forbidden',
    $q$select public.move_vehicle_to_location(smoke.id('W1'), smoke.id('HS'))$q$);

  perform smoke.as_user('A');
  v := public.move_vehicle_to_location(smoke.id('W1'), smoke.id('HS'));
  perform smoke.ok('move_vehicle_carries_repairs: машина с открытым ремонтом переехала в Süd, статус по ремонту прежний',
    (v ->> 'to')::uuid = smoke.id('HS')
    and smoke.q($q$select organization_id::text from public.vehicles where id = smoke.id('W1')$q$) = smoke.id('HS')::text
    and smoke.vstatus('W1') = 'in_maintenance');
  perform smoke.ok('move_vehicle_carries_repairs: ремонт — в организации машины, фирма прежняя, этап не тронут',
    smoke.q($q$select (organization_id = smoke.id('HS') and company_id = smoke.id('H') and status = 'in_progress')::text
                 from public.repairs where id = smoke.id('RW1')$q$) = 'true');
  perform smoke.ok('move_vehicle_carries_repairs: все три запчасти (и убранная) — в Süd, фирма прежняя',
    smoke.q($q$select (count(*) = 3 and bool_and(organization_id = smoke.id('HS') and company_id = smoke.id('H'))
                      and count(*) filter (where removed_at is not null) = 1)::text
                 from public.repair_parts where repair_id = smoke.id('RW1')$q$) = 'true');
  perform smoke.ok('move_vehicle_carries_repairs: движения склада фирмы не тронуты',
    smoke.movements_md5('H') = v_mov);
  perform smoke.ok('move_vehicle_carries_repairs: журнал этапов остался на фирме, строк столько же',
    smoke.q($q$select count(*)::text from public.repair_stage_events
                where vehicle_id = smoke.id('W1') and company_id = smoke.id('H')$q$) = v_events);

  perform smoke.as_user('G');
  perform smoke.ok('move_vehicle_carries_repairs: G («Автопарк» в Süd) теперь видит открытый ремонт машины',
    (select count(*) from public.vehicle_open_repairs(smoke.id('W1'))) = 1);
  perform smoke.as_user('F');
  perform smoke.ok('move_vehicle_carries_repairs: F («Автопарк» в Nord) его больше не видит',
    (select count(*) from public.vehicle_open_repairs(smoke.id('W1'))) = 0);

  -- Мастер ведёт ремонт дальше: списание после переезда, убрать, разовая без цены, завершить.
  perform smoke.as_user('M');
  perform smoke.run('PW4', $q$select public.repair_add_stock_part(smoke.id('RW1'), smoke.id('I5'), 2)$q$);
  perform smoke.ok('move_vehicle_carries_repairs: новая запчасть после переезда — в Süd, списание — на складе фирмы',
    smoke.q($q$select (organization_id = smoke.id('HS') and company_id = smoke.id('H'))::text
                 from public.repair_parts where id = smoke.id('PW4')$q$) = 'true'
    and smoke.balance('I5') = 2);
  perform public.repair_remove_part(smoke.id('PW4'));
  perform smoke.run('PW5', $q$select public.repair_add_one_off_part(smoke.id('RW1'), 'WS Smoke Dichtung', 1, 'pcs', null::numeric, '')$q$);
  perform public.repair_set_stage(smoke.id('RW1'), 'done', '{"labor_cost": 50}');
  perform smoke.ok('move_vehicle_carries_repairs: ремонт завершён после переезда, машина вернулась «На базе», событие — в Süd',
    smoke.q($q$select status::text from public.repairs where id = smoke.id('RW1')$q$) = 'done'
    and smoke.vstatus('W1') = 'at_base' and smoke.balance('I5') = 4
    and smoke.q($q$select organization_id::text from public.vehicle_status_events
                    where vehicle_id = smoke.id('W1') and event_type = 'repaired'$q$) = smoke.id('HS')::text);
end $$;

-- ═══ 249. transfer_blocked_by_open_repair / transfer_allowed_after_cancel ═══
-- Передача в связанную фирму: новый ремонт и ремонт «в работе» держат, завершённая
-- работа и отменённый ремонт — нет.
do $$
declare v jsonb;
begin
  perform smoke.as_user('T');
  perform smoke.run('RT1', $q$select public.repair_create(smoke.id('W2'), 7000, 'WS Smoke vor Übergabe', 'breakdown')$q$);
  v := public.vehicle_transfer_preview(smoke.id('W2'), smoke.id('FR'));
  perform smoke.ok('transfer_blocked_by_open_repair: превью с новым ремонтом — open_repairs',
    v -> 'blockers' = '["open_repairs"]'::jsonb);
  perform smoke.expect('transfer_blocked_by_open_repair: новый ремонт держит передачу', 'open_repairs',
    $q$select public.transfer_vehicle_to_company(smoke.id('W2'), smoke.id('FR'), '[]')$q$);

  perform smoke.as_user('M');
  perform public.repair_set_stage(smoke.id('RT1'), 'in_progress', '{}');
  perform smoke.as_user('T');
  v := public.vehicle_transfer_preview(smoke.id('W2'), smoke.id('FR'));
  perform smoke.ok('transfer_blocked_by_open_repair: превью с ремонтом «в работе» — open_repairs',
    v -> 'blockers' = '["open_repairs"]'::jsonb);
  perform smoke.expect('transfer_blocked_by_open_repair: ремонт «в работе» держит передачу', 'open_repairs',
    $q$select public.transfer_vehicle_to_company(smoke.id('W2'), smoke.id('FR'), '[]')$q$);

  perform smoke.as_user('M');
  perform smoke.run('RT2', $q$select public.repair_record_done(smoke.id('W2'), '{"odometer": 7000, "description": "WS Smoke Ölservice"}')$q$);
  perform public.repair_cancel(smoke.id('RT1'), 'Falsch angelegt');
  perform smoke.ok('transfer_allowed_after_cancel: после отмены машина вернулась «На базе»',
    smoke.vstatus('W2') = 'at_base');

  perform smoke.as_user('T');
  v := public.vehicle_transfer_preview(smoke.id('W2'), smoke.id('FR'));
  perform smoke.ok('transfer_allowed_after_cancel: отменённый ремонт и записанная работа не держат; оба остаются у WS Smoke',
    v -> 'blockers' = '[]'::jsonb and (v #>> '{stays,repairs}')::int = 2);
  v := public.transfer_vehicle_to_company(smoke.id('W2'), smoke.id('FR'), '[]');
  perform smoke.put('W2B', (v ->> 'target_id')::uuid);
  perform smoke.ok('transfer_allowed_after_cancel: машина передана — у WS Smoke архив, у WS Fremd новая карточка',
    (v ->> 'is_return')::boolean = false
    and smoke.q($q$select (is_archived and status = 'out_of_service' and organization_id = smoke.id('HN'))::text
                    from public.vehicles where id = smoke.id('W2')$q$) = 'true'
    and smoke.q($q$select (not is_archived and status = 'at_base' and organization_id = smoke.id('FR'))::text
                    from public.vehicles where id = smoke.id('W2B')$q$) = 'true');
end $$;

-- ═══ 249. transferred_out_repairs_stay ══════════════════════════════════════
-- Ремонты переданной машины остаются у прежней фирмы при её архивной карточке (237);
-- функции 248 на такой машине ведут себя как на архивной и ничем неожиданным не падают.
do $$
begin
  perform smoke.ok('transferred_out_repairs_stay: оба ремонта — у Nord при старой карточке, у новой машины WS Fremd ремонтов и журнала нет',
    smoke.q($q$select (count(*) = 2 and bool_and(organization_id = smoke.id('HN') and company_id = smoke.id('H')))::text
                 from public.repairs where vehicle_id = smoke.id('W2')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.repairs where vehicle_id = smoke.id('W2B')$q$) = '0'
    and smoke.q($q$select count(*)::text from public.repair_stage_events where vehicle_id = smoke.id('W2B')$q$) = '0'
    and smoke.q($q$select count(*)::text from public.repair_stage_events where vehicle_id = smoke.id('W2')$q$)::int >= 4);

  perform smoke.as_user('M');
  perform smoke.expect('transferred_out_repairs_stay: новый ремонт на переданной машине', 'repair_vehicle_archived',
    $q$select public.repair_create(smoke.id('W2'), 7000, 'x', 'breakdown')$q$);
  perform smoke.expect('transferred_out_repairs_stay: записанная работа на переданной машине', 'repair_vehicle_archived',
    $q$select public.repair_record_done(smoke.id('W2'), '{"odometer": 7000, "description": "x"}')$q$);
  perform smoke.expect('transferred_out_repairs_stay: вернуть из отмены ремонт переданной машины', 'repair_vehicle_archived',
    $q$select public.repair_restore(smoke.id('RT1'))$q$);
  perform public.repair_update(smoke.id('RT2'), '{"comment": "Nachtrag nach der Übergabe"}');
  perform smoke.run('PT1', $q$select public.repair_add_one_off_part(smoke.id('RT2'), 'WS Smoke Ölfilter', 1, 'pcs', 8, '')$q$);
  perform smoke.ok('transferred_out_repairs_stay: завершённую работу переданной машины мастер дополняет; запчасть — в её организации',
    smoke.q($q$select comment from public.repairs where id = smoke.id('RT2')$q$) = 'Nachtrag nach der Übergabe'
    and smoke.q($q$select (organization_id = smoke.id('HN') and company_id = smoke.id('H'))::text
                    from public.repair_parts where id = smoke.id('PT1')$q$) = 'true');
  perform smoke.ok('transferred_out_repairs_stay: архивная карточка не тронута, в списке мастерской она есть с отметкой',
    smoke.q($q$select (is_archived and status = 'out_of_service')::text from public.vehicles where id = smoke.id('W2')$q$) = 'true'
    and (select count(*) = 1 and bool_and(w.is_archived)
           from public.workshop_repair_vehicles(smoke.id('H')) w where w.vehicle_id = smoke.id('W2')));

  perform smoke.as_user('X');
  perform smoke.run('RX2', $q$select public.repair_create(smoke.id('W2B'), 7000, 'WS Fremd Empfang', 'breakdown')$q$);
  perform smoke.ok('transferred_out_repairs_stay: у получателя ремонт заводится в его организации и фирме',
    smoke.q($q$select (organization_id = smoke.id('FR') and company_id = smoke.id('FR'))::text
                 from public.repairs where id = smoke.id('RX2')$q$) = 'true'
    and smoke.vstatus('W2B') = 'out_of_service');
end $$;

-- ═══ 249. transfer_return_brings_repairs_back ═══════════════════════════════
-- Возврат: открытый ремонт получателя держит и его; после отмены прежняя карточка
-- оживает, и её ремонты снова при живой машине.
do $$
declare v jsonb;
begin
  perform smoke.as_user('T');
  v := public.vehicle_transfer_preview(smoke.id('W2B'), smoke.id('H'));
  perform smoke.ok('transfer_return_brings_repairs_back: возврат с открытым ремонтом у получателя — open_repairs',
    v -> 'blockers' = '["open_repairs"]'::jsonb and (v ->> 'is_return')::boolean);
  perform smoke.as_user('X');
  perform public.repair_cancel(smoke.id('RX2'), 'Geht zurück');
  perform smoke.as_user('T');
  v := public.transfer_vehicle_to_company(smoke.id('W2B'), smoke.id('H'), '[]');
  perform smoke.ok('transfer_return_brings_repairs_back: вернулась прежняя карточка — живая, «На базе», в Nord',
    (v ->> 'is_return')::boolean and (v ->> 'target_id')::uuid = smoke.id('W2')
    and smoke.q($q$select (not is_archived and status = 'at_base' and organization_id = smoke.id('HN'))::text
                    from public.vehicles where id = smoke.id('W2')$q$) = 'true');
  perform smoke.ok('transfer_return_brings_repairs_back: ремонты каждой фирмы остались у своей карточки',
    smoke.q($q$select (count(*) = 2 and bool_and(organization_id = smoke.id('HN')))::text
                 from public.repairs where vehicle_id = smoke.id('W2')$q$) = 'true'
    and smoke.q($q$select (count(*) = 1 and bool_and(organization_id = smoke.id('FR') and status = 'cancelled'))::text
                    from public.repairs where vehicle_id = smoke.id('W2B')$q$) = 'true');

  perform smoke.as_user('M');
  perform public.repair_restore(smoke.id('RT1'));
  perform smoke.ok('transfer_return_brings_repairs_back: отменённый ремонт вернувшейся машины возвращается из отмены, машина «Сломана»',
    smoke.q($q$select status::text from public.repairs where id = smoke.id('RT1')$q$) = 'new'
    and smoke.vstatus('W2') = 'out_of_service');
  perform public.repair_cancel(smoke.id('RT1'), 'Smoke Ende');
end $$;

reset role;

-- ═══ 249. depot_delete_refused_with_stock_repairs ═══════════════════════════
-- Депо, у ремонтов которого есть движения склада, не удаляется: списание — след на
-- голове. Депо без таких ремонтов уходит вместе с ремонтами, журналом и сбросами.
-- Удаляет платформа служебным ключом (роль в JWT — service_role).
do $$
declare v_mov text;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);

  perform smoke.expect_detail('depot_delete_refused_with_stock_repairs: Süd (машина с ремонтом, по которому списывали со склада)',
    'depot_has_repairs', 'stock_history',
    format('select public.delete_organization_cascade(%L)', smoke.id('HS')));
  perform smoke.ok('depot_delete_refused_with_stock_repairs: депо, его машина и ремонт на месте',
    exists (select 1 from public.organizations where id = smoke.id('HS'))
    and exists (select 1 from public.repairs where id = smoke.id('RW1')));

  -- Ost: завершённая работа с одной разовой покупкой, строка журнала и сброс пункта.
  insert into public.repairs (id, organization_id, vehicle_id, occurred_on, description, recorded_by, status, kind)
  values (smoke.id('RO'), smoke.id('HO'), smoke.id('W4'), current_date, 'WS Smoke Ost Wischer', smoke.id('M'), 'done', 'recorded');
  insert into public.repair_parts (organization_id, repair_id, source, name, quantity, unit_price, created_by)
  values (smoke.id('HO'), smoke.id('RO'), 'one_off', 'WS Smoke Wischerblatt', 2, 9, smoke.id('M'));
  insert into public.repair_stage_events (company_id, vehicle_id, repair_id, to_stage, actor_id)
  values (smoke.id('H'), smoke.id('W4'), smoke.id('RO'), 'done', smoke.id('M'));
  insert into public.repair_service_resets (company_id, repair_id, item_id, vehicle_id, point_before)
  values (smoke.id('H'), smoke.id('RO'), smoke.id('SP1'), smoke.id('W4'), '{"existed": false}');
  v_mov := smoke.movements_md5('H');
  perform public.delete_organization_cascade(smoke.id('HO'));
  perform smoke.ok('depot_delete_refused_with_stock_repairs: депо без списаний удалено с ремонтом, запчастью, журналом и сбросом',
    not exists (select 1 from public.organizations where id = smoke.id('HO'))
    and not exists (select 1 from public.repairs where id = smoke.id('RO'))
    and not exists (select 1 from public.repair_parts where repair_id = smoke.id('RO'))
    and not exists (select 1 from public.repair_stage_events where vehicle_id = smoke.id('W4'))
    and not exists (select 1 from public.repair_service_resets where vehicle_id = smoke.id('W4')));
  perform smoke.ok('depot_delete_refused_with_stock_repairs: склад фирмы при удалении депо не тронут',
    smoke.movements_md5('H') = v_mov);

  -- Демо-площадка (ночной сброс удаляет площадки раньше головы): уходит вместе со своими
  -- списаниями; приход головы остаётся, пока жива голова.
  insert into public.organizations (id, name, is_demo) values (smoke.id('DH'), 'WS Demo', true);
  insert into public.organizations (id, name, parent_id, is_demo) values (smoke.id('DD'), 'WS Demo Platz', smoke.id('DH'), true);
  insert into public.vehicles (id, organization_id, fleet_number, plate_number) values (smoke.id('WD'), smoke.id('DD'), 'WS-249G', 'WS-DM 1');
  insert into public.workshop_items (id, company_id, name) values (smoke.id('ID'), smoke.id('DH'), 'WS Demo Öl');
  insert into public.repairs (id, organization_id, vehicle_id, occurred_on, description, recorded_by, status)
  values (smoke.id('RD'), smoke.id('DD'), smoke.id('WD'), current_date, 'WS Demo Reparatur', smoke.id('M'), 'in_progress');
  insert into public.repair_parts (id, organization_id, repair_id, source, item_id, name, quantity, unit_price, created_by)
  values (smoke.id('PD'), smoke.id('DD'), smoke.id('RD'), 'stock', smoke.id('ID'), 'WS Demo Öl', 1, 5, smoke.id('M'));
  insert into public.workshop_movements (company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by, repair_part_id)
  values (smoke.id('DH'), smoke.id('ID'), 'in',  3, 5, current_date, smoke.id('M'), null),
         (smoke.id('DH'), smoke.id('ID'), 'out', 1, 5, current_date, smoke.id('M'), smoke.id('PD'));
  perform public.delete_organization_cascade(smoke.id('DD'));
  perform smoke.ok('depot_delete_refused_with_stock_repairs: демо-площадка удалена вместе со списанием, приход головы остался',
    not exists (select 1 from public.organizations where id = smoke.id('DD'))
    and not exists (select 1 from public.repairs where id = smoke.id('RD'))
    and (select count(*) = 1 and bool_and(kind = 'in') from public.workshop_movements where company_id = smoke.id('DH')));
  perform public.delete_organization_cascade(smoke.id('DH'));
  perform smoke.ok('depot_delete_refused_with_stock_repairs: следом уходит и голова демо со складом',
    not exists (select 1 from public.organizations where id = smoke.id('DH'))
    and not exists (select 1 from public.workshop_items where id = smoke.id('ID')));
end $$;

-- ═══ 249. company_delete_clears_workshop ════════════════════════════════════
-- Компания целиком: списание со склада держит запчасть (restrict), запчасть — позицию
-- (restrict). Функция убирает их раньше депо и каскада головы. Два случая: голова с
-- депо и голова без депо (машина на самой голове).
do $$
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  insert into public.organizations (id, name) values (smoke.id('K'), 'WS Wegwerf'), (smoke.id('K2'), 'WS Wegwerf Solo');
  insert into public.organizations (id, name, parent_id) values (smoke.id('KD'), 'WS Wegwerf Depot', smoke.id('K'));
  insert into public.vehicles (id, organization_id, fleet_number, plate_number)
  values (smoke.id('WK'),  smoke.id('KD'), 'WS-249E', 'WS-WG 1'),
         (smoke.id('WK2'), smoke.id('K2'), 'WS-249F', 'WS-WG 2');
  insert into public.workshop_items (id, company_id, name)
  values (smoke.id('IK'), smoke.id('K'), 'WS Wegwerf Öl'), (smoke.id('IK2'), smoke.id('K2'), 'WS Wegwerf Solo Öl');
  insert into public.workshop_equipment (id, company_id, name, uvv_interval_months) values (smoke.id('EK'), smoke.id('K'), 'WS Wegwerf Heber', 12);
  insert into public.workshop_equipment_checks (company_id, equipment_id, checked_on, recorded_by)
  values (smoke.id('K'), smoke.id('EK'), current_date, smoke.id('M'));
  insert into public.service_plan_items (id, company_id, make, model, make_key, model_key, title, title_key, interval_km)
  values (smoke.id('SPK'), smoke.id('K'), 'FORD', 'Transit', 'ford', 'transit', 'Wegwerf', 'wegwerf', 10000);
  insert into public.repairs (id, organization_id, vehicle_id, occurred_on, description, recorded_by, status)
  values (smoke.id('RK'),  smoke.id('KD'), smoke.id('WK'),  current_date, 'WS Wegwerf Reparatur', smoke.id('M'), 'in_progress'),
         (smoke.id('RK2'), smoke.id('K2'), smoke.id('WK2'), current_date, 'WS Wegwerf Solo Reparatur', smoke.id('M'), 'in_progress');
  insert into public.repair_parts (id, organization_id, repair_id, source, item_id, name, quantity, unit_price, created_by)
  values (smoke.id('PK'),  smoke.id('KD'), smoke.id('RK'),  'stock', smoke.id('IK'),  'WS Wegwerf Öl', 1, 5, smoke.id('M')),
         (smoke.id('PK2'), smoke.id('K2'), smoke.id('RK2'), 'stock', smoke.id('IK2'), 'WS Wegwerf Solo Öl', 1, 5, smoke.id('M'));
  insert into public.workshop_movements (company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by, repair_part_id)
  values (smoke.id('K'),  smoke.id('IK'),  'in',  3, 5, current_date, smoke.id('M'), null),
         (smoke.id('K'),  smoke.id('IK'),  'out', 1, 5, current_date, smoke.id('M'), smoke.id('PK')),
         (smoke.id('K2'), smoke.id('IK2'), 'in',  3, 5, current_date, smoke.id('M'), null),
         (smoke.id('K2'), smoke.id('IK2'), 'out', 1, 5, current_date, smoke.id('M'), smoke.id('PK2'));
  insert into public.repair_stage_events (company_id, vehicle_id, repair_id, to_stage, actor_id)
  values (smoke.id('K'), smoke.id('WK'), smoke.id('RK'), 'new', smoke.id('M')),
         (smoke.id('K2'), smoke.id('WK2'), smoke.id('RK2'), 'new', smoke.id('M'));
  insert into public.repair_service_resets (company_id, repair_id, item_id, vehicle_id, point_before)
  values (smoke.id('K'), smoke.id('RK'), smoke.id('SPK'), smoke.id('WK'), '{"existed": false}');

  perform smoke.ok('company_delete_clears_workshop: сцена собрана — фирма ремонта и запчасти посчитана по голове',
    (select company_id from public.repairs where id = smoke.id('RK')) = smoke.id('K')
    and (select company_id from public.repair_parts where id = smoke.id('PK')) = smoke.id('K'));

  perform public.delete_organization_cascade(smoke.id('K'));
  perform smoke.ok('company_delete_clears_workshop: компания с депо удалена — ни склада, ни оборудования, ни ремонтов, ни журналов',
    not exists (select 1 from public.organizations where id in (smoke.id('K'), smoke.id('KD')))
    and not exists (select 1 from public.workshop_items where company_id = smoke.id('K'))
    and not exists (select 1 from public.workshop_movements where company_id = smoke.id('K'))
    and not exists (select 1 from public.workshop_equipment where company_id = smoke.id('K'))
    and not exists (select 1 from public.workshop_equipment_checks where company_id = smoke.id('K'))
    and not exists (select 1 from public.repairs where company_id = smoke.id('K'))
    and not exists (select 1 from public.repair_parts where company_id = smoke.id('K'))
    and not exists (select 1 from public.repair_stage_events where company_id = smoke.id('K'))
    and not exists (select 1 from public.repair_service_resets where company_id = smoke.id('K')));

  perform public.delete_organization_cascade(smoke.id('K2'));
  perform smoke.ok('company_delete_clears_workshop: компания без депо удалена так же',
    not exists (select 1 from public.organizations where id = smoke.id('K2'))
    and not exists (select 1 from public.workshop_movements where company_id = smoke.id('K2'))
    and not exists (select 1 from public.repair_parts where company_id = smoke.id('K2'))
    and not exists (select 1 from public.repairs where company_id = smoke.id('K2')));

  perform smoke.ok('company_delete_clears_workshop: соседние фирмы целы',
    exists (select 1 from public.workshop_items where id = smoke.id('I5'))
    and exists (select 1 from public.repairs where id = smoke.id('RW1'))
    and exists (select 1 from public.workshop_items where id = smoke.id('IX')));
end $$;

set local role authenticated;

-- ═══ 249. ai_views_scoped ═══════════════════════════════════════════════════
-- Витрины ассистента отдают мастерскую ФИРМЫ запроса и только её; без права — отказ,
-- а не пустой ответ. Читаются только через ai.run_query.
do $$
declare
  v_stock jsonb;
  v_equipment jsonb;
  v_repairs jsonb;
  t text;
begin
  -- Mia: право только в Süd — видит склад, оборудование и ремонты всей фирмы.
  perform smoke.as_user('M');
  v_stock := smoke.ai('HS', 'select name from ai.stock');
  v_equipment := smoke.ai('HS', 'select name from ai.equipment');
  v_repairs := smoke.ai('HS', 'select description, location, plate_number from ai.repairs');
  perform smoke.ok('ai_views_scoped: M (Süd) видит склад фирмы целиком и ни одной позиции WS Fremd',
    smoke.rows_like(v_stock, 'name', 'WS Smoke Keilriemen') = 1
    and jsonb_array_length(v_stock)
        = smoke.q($q$select count(*)::text from public.workshop_items where company_id = smoke.id('H') and archived_at is null$q$)::int
    and smoke.rows_like(v_stock, 'name', 'WS Fremd%') = 0);
  perform smoke.ok('ai_views_scoped: M видит оборудование фирмы и ни одного предмета WS Fremd',
    smoke.rows_like(v_equipment, 'name', 'WS Smoke Hebebühne') = 1
    and jsonb_array_length(v_equipment)
        = smoke.q($q$select count(*)::text from public.workshop_equipment where company_id = smoke.id('H')$q$)::int
    and smoke.rows_like(v_equipment, 'name', 'WS Fremd%') = 0);
  perform smoke.ok('ai_views_scoped: M видит ремонты обеих локаций фирмы с номером машины и ни одного ремонта WS Fremd',
    (select count(*) = 1 from jsonb_array_elements(v_repairs) e
      where e ->> 'description' = 'WS Smoke Umzug' and e ->> 'location' = 'WS Smoke Süd' and e ->> 'plate_number' = 'WS-SM 21')
    and (select count(*) = 1 from jsonb_array_elements(v_repairs) e
          where e ->> 'description' = 'WS Smoke Ölservice' and e ->> 'location' = 'WS Smoke Nord' and e ->> 'plate_number' = 'WS-SM 22')
    and jsonb_array_length(v_repairs)
        = smoke.q($q$select count(*)::text from public.repairs where company_id = smoke.id('H')$q$)::int
    and smoke.rows_like(v_repairs, 'description', 'WS Fremd%') = 0);

  -- Vera: «только просмотр» в Nord — те же строки.
  perform smoke.as_user('V');
  perform smoke.ok('ai_views_scoped: V (просмотр в Nord) получает те же три витрины',
    jsonb_array_length(smoke.ai('HN', 'select name from ai.stock')) = jsonb_array_length(v_stock)
    and jsonb_array_length(smoke.ai('HN', 'select name from ai.equipment')) = jsonb_array_length(v_equipment)
    and jsonb_array_length(smoke.ai('HN', 'select description from ai.repairs')) = jsonb_array_length(v_repairs));

  -- Xaver: чужая фирма — только своё.
  perform smoke.as_user('X');
  v_stock := smoke.ai('FR', 'select name from ai.stock');
  v_equipment := smoke.ai('FR', 'select name from ai.equipment');
  v_repairs := smoke.ai('FR', 'select description, plate_number from ai.repairs');
  perform smoke.ok('ai_views_scoped: X (WS Fremd) видит свой склад и ни одной позиции WS Smoke',
    smoke.rows_like(v_stock, 'name', 'WS Fremd Filter') = 1 and smoke.rows_like(v_stock, 'name', 'WS Smoke%') = 0
    and jsonb_array_length(v_stock)
        = smoke.q($q$select count(*)::text from public.workshop_items where company_id = smoke.id('FR') and archived_at is null$q$)::int);
  perform smoke.ok('ai_views_scoped: X видит своё оборудование и ни одного предмета WS Smoke',
    smoke.rows_like(v_equipment, 'name', 'WS Fremd Kompressor') = 1 and smoke.rows_like(v_equipment, 'name', 'WS Smoke%') = 0);
  perform smoke.ok('ai_views_scoped: X видит свой ремонт и ни одного ремонта WS Smoke',
    smoke.rows_like(v_repairs, 'description', 'WS Fremd Empfang') = 1 and smoke.rows_like(v_repairs, 'description', 'WS Smoke%') = 0
    and jsonb_array_length(v_repairs)
        = smoke.q($q$select count(*)::text from public.repairs where company_id = smoke.id('FR')$q$)::int);
  foreach t in array array['ai.stock', 'ai.equipment', 'ai.repairs'] loop
    perform smoke.expect('ai_views_scoped: X спрашивает ' || t || ' от имени WS Smoke', 'not_a_member',
      format('select smoke.ai(%L, %L)', 'H', 'select * from ' || t));
    perform smoke.expect('ai_views_scoped: X спрашивает ' || t || ' от имени депо Süd', 'not_a_member',
      format('select smoke.ai(%L, %L)', 'HS', 'select * from ' || t));
  end loop;

  -- Без «Мастерской» — отказ, а не «данных нет».
  foreach t in array array['ai.stock', 'ai.equipment', 'ai.repairs'] loop
    perform smoke.as_user('N');
    perform smoke.expect('ai_views_scoped: N (участник головной без «Мастерской») — ' || t, 'module_forbidden:maintenance',
      format('select smoke.ai(%L, %L)', 'H', 'select * from ' || t));
    perform smoke.as_user('F');
    perform smoke.expect('ai_views_scoped: F (только «Автопарк» в Nord) — ' || t, 'module_forbidden:maintenance',
      format('select smoke.ai(%L, %L)', 'HN', 'select * from ' || t));
  end loop;

  -- Мимо ai.run_query витрины не читаются.
  perform smoke.as_user('M');
  foreach t in array array['ai.stock', 'ai.equipment', 'ai.repairs'] loop
    perform smoke.expect('ai_views_scoped: прямое чтение ' || t || ' клиентом',
      'permission denied for view ' || split_part(t, '.', 2), 'select count(*) from ' || t);
  end loop;
end $$;

-- ═══ 249. ai_repairs_parts_total_live_only / ai_stock_flags ═════════════════
do $$
declare
  e jsonb;
  v jsonb;
begin
  perform smoke.as_user('M');
  -- RW1: со склада 1 × 12,50 + разовая 2 × 15,00 + разовая без цены; убраны разовая за 100
  -- и списание 2 × 12,50. Работа 50.
  v := smoke.ai('HS', $q$select * from ai.repairs where description = 'WS Smoke Umzug'$q$);
  e := v -> 0;
  perform smoke.ok('ai_repairs_parts_total_live_only: детали — только живые строки (42,50), убранные не входят',
    jsonb_array_length(v) = 1 and (e ->> 'parts_cost')::numeric = 42.50 and (e ->> 'parts_without_price')::int = 1);
  perform smoke.ok('ai_repairs_parts_total_live_only: работа 50 + детали 42,50 = 92,50',
    (e ->> 'labor_cost')::numeric = 50 and (e ->> 'total_cost')::numeric = 92.50);
  perform smoke.ok('ai_repairs_parts_total_live_only: этап, вид, причина, пробег, даты и машина',
    e ->> 'stage' = 'done' and e ->> 'kind' = 'repair' and e ->> 'cause' = 'breakdown'
    and (e ->> 'odometer')::int = 40000 and (e ->> 'finished_odometer')::int = 40000
    and e ->> 'occurred_on' is not null and e ->> 'started_on' is not null and e ->> 'finished_on' is not null
    and e ->> 'cancelled_on' is null
    and e ->> 'make' = 'MERCEDES-BENZ' and e ->> 'model' = 'Sprinter' and (e ->> 'vehicle_archived')::boolean = false);
  perform smoke.ok('ai_repairs_parts_total_live_only: набор колонок — ровно объявленный, снятых колонок нет',
    (select array_agg(k order by k) from jsonb_object_keys(e) k)
      = (select array_agg(k order by k) from unnest(array[
           'plate_number', 'make', 'model', 'location', 'vehicle_archived', 'kind', 'cause', 'stage', 'description',
           'occurred_on', 'started_on', 'finished_on', 'cancelled_on', 'cancel_reason', 'odometer', 'finished_odometer',
           'is_external', 'service_name', 'under_warranty', 'work_warranty_until', 'labor_cost', 'parts_cost',
           'parts_without_price', 'total_cost']) k));

  v := smoke.ai('HS', $q$select stage, kind, cancel_reason, cancelled_on, parts_cost, total_cost from ai.repairs where description = 'WS Smoke vor Übergabe'$q$);
  e := v -> 0;
  perform smoke.ok('ai_repairs_parts_total_live_only: отменённый ремонт виден этапом и причиной, деталей в нём нет',
    jsonb_array_length(v) = 1 and e ->> 'stage' = 'cancelled' and e ->> 'kind' = 'repair'
    and e ->> 'cancel_reason' = 'Smoke Ende' and e ->> 'cancelled_on' is not null
    and (e ->> 'parts_cost')::numeric = 0 and (e ->> 'total_cost')::numeric = 0);
  v := smoke.ai('HS', $q$select stage, kind, parts_cost from ai.repairs where description = 'WS Smoke Ölservice'$q$);
  perform smoke.ok('ai_repairs_parts_total_live_only: записанная работа — kind recorded, этап done, разовая 1 × 8',
    v -> 0 ->> 'kind' = 'recorded' and v -> 0 ->> 'stage' = 'done' and (v -> 0 ->> 'parts_cost')::numeric = 8);
  -- Этап отдан текстом, как обещает каталог: like и string_agg по нему работают.
  v := smoke.ai('HS', $q$select string_agg(distinct stage, ',' order by stage) as stages,
                                count(*) filter (where stage like 'in_%') as in_work from ai.repairs$q$);
  perform smoke.ok('ai_repairs_parts_total_live_only: stage — текст (like и string_agg не падают)',
    v -> 0 ->> 'stages' like '%done%' and (v -> 0 ->> 'in_work')::int >= 0);

  -- Склад: остаток из движений, минимум, минус — отдельным флагом.
  v := smoke.ai('HS', $q$select * from ai.stock where name like 'WS Smoke K%' or name = 'WS Smoke Minus'$q$);
  select x into e from jsonb_array_elements(v) x where x ->> 'name' = 'WS Smoke Keilriemen';
  perform smoke.ok('ai_stock_flags: остаток — сумма движений (5 − 1 − 2 + 2 = 4), цена — последний приход с ценой',
    (e ->> 'stock')::numeric = 4 and e ->> 'unit' = 'pcs' and (e ->> 'last_price')::numeric = 12.50
    and (e ->> 'stock_value')::numeric = 50 and not (e ->> 'below_minimum')::boolean and not (e ->> 'negative_stock')::boolean);
  perform smoke.ok('ai_stock_flags: набор колонок — ровно объявленный',
    (select array_agg(k order by k) from jsonb_object_keys(e) k)
      = (select array_agg(k order by k) from unnest(array[
           'name', 'category', 'unit', 'part_number', 'min_quantity', 'stock', 'below_minimum', 'negative_stock',
           'last_price', 'stock_value', 'unpriced_stock']) k));
  -- 279: все партии Keilriemen с ценой — штук без цены нет.
  perform smoke.ok('ai_stock_flags: unpriced_stock — все партии с ценой, штук без цены 0',
    (e ->> 'unpriced_stock')::numeric = 0);
  select x into e from jsonb_array_elements(v) x where x ->> 'name' = 'WS Smoke Minus';
  perform smoke.ok('ai_stock_flags: минус (1 − 3 = −2) — negative_stock, без минимума не «ниже минимума», оценка 0',
    (e ->> 'stock')::numeric = -2 and (e ->> 'negative_stock')::boolean and not (e ->> 'below_minimum')::boolean
    and (e ->> 'stock_value')::numeric = 0);
  select x into e from jsonb_array_elements(v) x where x ->> 'name' = 'WS Smoke Knapp';
  perform smoke.ok('ai_stock_flags: остаток 2 при минимуме 5 — below_minimum, не минус',
    (e ->> 'stock')::numeric = 2 and (e ->> 'min_quantity')::numeric = 5 and (e ->> 'below_minimum')::boolean
    and not (e ->> 'negative_stock')::boolean and (e ->> 'stock_value')::numeric = 6);
end $$;

-- ═══ 249. ai_equipment_uses_passed_check ════════════════════════════════════
-- Срок UVV — от последней ПРОЙДЕННОЙ проверки, как на экране (uvvState): проверка с
-- замечаниями срок не двигает и видна как открытый дефект.
do $$
declare
  e jsonb;
  v jsonb;
begin
  perform smoke.as_user('V');
  v := smoke.ai('HN', $q$select * from ai.equipment where name like 'WS Smoke %'$q$);
  select x into e from jsonb_array_elements(v) x where x ->> 'name' = 'WS Smoke Kompressor';
  perform smoke.ok('ai_equipment_uses_passed_check: срок — от пройденной 400 дней назад, а не от проверки с замечаниями 10 дней назад',
    (e ->> 'last_passed_check')::date = current_date - 400
    and (e ->> 'last_check')::date = current_date - 10 and e ->> 'last_check_result' = 'issues'
    and (e ->> 'next_uvv')::date = (current_date - 400 + interval '12 months')::date
    and (e ->> 'next_uvv')::date <> (current_date - 10 + interval '12 months')::date);
  perform smoke.ok('ai_equipment_uses_passed_check: просрочка видна отрицательным days_to_uvv, дефект открыт',
    (e ->> 'days_to_uvv')::int < 0 and (e ->> 'defect_open')::boolean);
  perform smoke.ok('ai_equipment_uses_passed_check: набор колонок — ровно объявленный',
    (select array_agg(k order by k) from jsonb_object_keys(e) k)
      = (select array_agg(k order by k) from unnest(array[
           'name', 'description', 'purchased_on', 'purchase_cost', 'supplier', 'serial_number', 'status',
           'warranty_until', 'uvv_interval_months', 'last_check', 'last_check_result', 'last_passed_check',
           'defect_open', 'next_uvv', 'days_to_uvv']) k));
  select x into e from jsonb_array_elements(v) x where x ->> 'name' = 'WS Smoke Wagenheber';
  perform smoke.ok('ai_equipment_uses_passed_check: пройденной нет — срок от самой ранней записи журнала, дефект открыт',
    e ->> 'last_passed_check' is null and (e ->> 'last_check')::date = current_date - 20
    and (e ->> 'next_uvv')::date = (current_date - 30 + interval '6 months')::date and (e ->> 'defect_open')::boolean);
  select x into e from jsonb_array_elements(v) x where x ->> 'name' = 'WS Smoke Presse';
  perform smoke.ok('ai_equipment_uses_passed_check: журнал пуст — срок от дня заведения, дефекта нет',
    e ->> 'last_check' is null and e ->> 'last_passed_check' is null and not (e ->> 'defect_open')::boolean
    and (e ->> 'next_uvv')::date = ((now() at time zone 'Europe/Berlin')::date + interval '12 months')::date
    and (e ->> 'days_to_uvv')::int > 300);
  select x into e from jsonb_array_elements(v) x where x ->> 'name' = 'WS Smoke Hebebühne';
  perform smoke.ok('ai_equipment_uses_passed_check: пройдена сегодня — дефекта нет, срок через год',
    e ->> 'last_check_result' = 'passed' and not (e ->> 'defect_open')::boolean
    and (e ->> 'next_uvv')::date = ((e ->> 'last_passed_check')::date + interval '12 months')::date);
end $$;

reset role;

-- ═══ 249. ai_views_barrier ══════════════════════════════════════════════════
-- Условие из запроса человека не должно вычисляться на строках чужой фирмы: без
-- security_barrier планировщик опускает его под фильтр фирмы, и упавшее приведение
-- типа выносит чужой текст в сообщении об ошибке. Чужие строки помечены меткой; условие
-- падает только на них — своя фирма его проходит. Ждём пустой ответ без ошибки.
do $$
begin
  insert into public.repairs (organization_id, vehicle_id, occurred_on, description, recorded_by, status, kind)
  values (smoke.id('FR'), smoke.id('VX'), current_date, 'LEAKMARK Fremd Reparatur', smoke.id('X'), 'done', 'recorded');
  insert into public.workshop_items (company_id, name) values (smoke.id('FR'), 'LEAKMARK Fremd Teil');
  insert into public.workshop_equipment (company_id, name) values (smoke.id('FR'), 'LEAKMARK Fremd Gerät');
end $$;

-- Ответ запроса или текст ошибки — одной строкой.
create function smoke.ai_try(p_org text, p_sql text) returns text language plpgsql as $$
begin
  return 'rows:' || jsonb_array_length(ai.run_query(p_sql, smoke.id(p_org)))::text;
exception when others then
  return 'error:' || sqlerrm;
end $$;
grant execute on function smoke.ai_try(text, text) to authenticated;

-- Без этого проверка зависела бы от плана: на маленьких таблицах планировщик берёт
-- индекс по company_id и чужих строк не касается вовсе — и утечки не видно даже без
-- барьера. Последовательное чтение с хэш-соединением вычисляет условие на всех строках
-- таблицы, если оно опущено под фильтр фирмы.
set local enable_indexscan = off;
set local enable_bitmapscan = off;
set local enable_nestloop = off;

set local role authenticated;
do $$
declare
  v text;
  r record;
begin
  perform smoke.as_user('M');
  for r in
    select * from (values
      ('ai.repairs',   'description'),
      ('ai.stock',     'name'),
      ('ai.equipment', 'name')) t(view_name, col)
  loop
    v := smoke.ai_try('HS', format(
      $q$select 1 as hit from %s where case when %I like 'LEAKMARK%%' then %I::int else 0 end = 1$q$,
      r.view_name, r.col, r.col));
    perform smoke.ok('ai_views_barrier: ' || r.view_name || ' — условие с приведением типа не дошло до строк WS Fremd (' || v || ')',
      v = 'rows:0' and position('LEAKMARK' in v) = 0);
    -- Грубая форма того же: приведение падает уже на своих строках. Текст ошибки данных
    -- ai.run_query отдаёт без значения (см. секцию ниже) — чужого в нём нет тем более.
    v := smoke.ai_try('HS', format('select 1 as hit from %s where %I::int = 1', r.view_name, r.col));
    perform smoke.ok('ai_views_barrier: ' || r.view_name || ' — ошибка приведения на своих строках не несёт ни своего, ни чужого значения',
      v = 'error:ai_data_error');
  end loop;
  -- Сам Xaver свои помеченные строки видит: метка в базе есть, проверка не пустая.
  perform smoke.as_user('X');
  perform smoke.ok('ai_views_barrier: X видит свои помеченные строки во всех трёх витринах',
    smoke.ai_try('FR', $q$select 1 as hit from ai.repairs where description like 'LEAKMARK%'$q$) = 'rows:1'
    and smoke.ai_try('FR', $q$select 1 as hit from ai.stock where name like 'LEAKMARK%'$q$) = 'rows:1'
    and smoke.ai_try('FR', $q$select 1 as hit from ai.equipment where name like 'LEAKMARK%'$q$) = 'rows:1');
end $$;
reset role;

-- ═══ 249. ai_run_query_no_value_in_error ════════════════════════════════════
-- ai.run_query выдана каждому вошедшему и зовётся и напрямую через API. У вью без
-- security_barrier (здесь — ai.vehicles) условие из запроса доходит до строк чужой фирмы;
-- текст ошибки данных не должен выносить их содержимое. Планы — те же принудительные,
-- что в секции выше.
do $$
begin
  insert into public.vehicles (organization_id, fleet_number, plate_number)
  values (smoke.id('FR'), 'WS-249L', 'LEAKMARK-FR 9'),
         -- годится в имя отношения: `::regclass` на нём даёт «relation "leakmark_fr8" does not exist»
         (smoke.id('FR'), 'WS-249M', 'LEAKMARK_FR8');
end $$;

-- Ответ запроса или «SQLSTATE|текст ошибки».
create function smoke.ai_state(p_org text, p_sql text) returns text language plpgsql as $$
begin
  return 'rows:' || jsonb_array_length(ai.run_query(p_sql, smoke.id(p_org)))::text;
exception when others then
  return sqlstate || '|' || sqlerrm;
end $$;
grant execute on function smoke.ai_state(text, text) to authenticated;

set local role authenticated;
do $$
declare v text;
begin
  perform smoke.as_user('F');
  v := smoke.ai_state('HN', $q$select 1 as hit from ai.vehicles
                                 where case when plate_number like 'LEAKMARK%' then plate_number::int else 0 end = 1$q$);
  perform smoke.ok('ai_run_query_no_value_in_error: приведение типа на строке чужой фирмы — код прежний, значения в тексте нет (' || v || ')',
    position('LEAKMARK' in v) = 0 and v in ('22P02|ai_data_error', 'rows:0'));
  v := smoke.ai_state('HN', 'select 1 as hit from ai.vehicles where plate_number::int = 1');
  perform smoke.ok('ai_run_query_no_value_in_error: и своё значение в тексте ошибки не называется (' || v || ')',
    v = '22P02|ai_data_error');
  v := smoke.ai_state('HN', 'select 1 / (current_odometer - current_odometer) as hit from ai.vehicles');
  perform smoke.ok('ai_run_query_no_value_in_error: деление на ноль — свой код 22012, тот же текст',
    v = '22012|ai_data_error');
  v := smoke.ai_state('HN', 'select nope from ai.vehicles');
  perform smoke.ok('ai_run_query_no_value_in_error: неизвестная колонка по-прежнему названа (' || v || ')',
    v = '42703|column "nope" does not exist');
  v := smoke.ai_state('HN', 'select name from ai.stock');
  perform smoke.ok('ai_run_query_no_value_in_error: отказ гейта не изменился (' || v || ')',
    v = '42501|module_forbidden:maintenance');
  perform smoke.ok('ai_run_query_no_value_in_error: отказы самой функции не изменились',
    smoke.ai_state('H', 'select 1 as hit from ai.vehicles') = '42501|not_a_member'
    and smoke.ai_state('HN', 'drop view ai.vehicles') = '42501|not_select');
  v := smoke.ai_state('HN', $q$select plate_number from ai.vehicles where plate_number like 'WS-SM%'$q$);
  perform smoke.ok('ai_run_query_no_value_in_error: обычный запрос отдаёт строки своей организации (' || v || ')',
    v like 'rows:%' and v <> 'rows:0');
  perform smoke.ok('ai_run_query_no_value_in_error: после пойманной ошибки настройки запроса не остались испорченными — следующий вызов работает',
    smoke.ai_state('HN', 'select 1 as hit from ai.vehicles limit 1') = 'rows:1');
end $$;

-- ═══ 249. ai_run_query_runtime_errors_are_silent ════════════════════════════
-- Значение строки несут ошибки не только класса 22: `…::regclass` на тексте строки даёт
-- 42P01 «relation "<значение>" does not exist». Любая ошибка исполнения выходит из
-- ai.run_query с тем же SQLSTATE и постоянным текстом; ошибки разбора (текст самого
-- запроса и имена каталога) и отказы гейта — дословно. Та же вью без барьера, те же
-- принудительные планы, та же чужая машина с меткой в госномере.
do $$
declare v text;
begin
  perform smoke.as_user('F');
  -- (a) regclass на значении чужой строки. Имя отношения база приводит к нижнему регистру.
  v := smoke.ai_state('HN', $q$select 1 as hit from ai.vehicles
                                 where case when plate_number like 'LEAKMARK%8' then plate_number::regclass::text else '' end = 'x'$q$);
  perform smoke.ok('ai_run_query_runtime_errors_are_silent: (a) ::regclass на строке чужой фирмы — код 42P01, значения в тексте нет (' || v || ')',
    position('leakmark' in lower(v)) = 0 and v in ('42P01|ai_query_failed', 'rows:0'));
  v := smoke.ai_state('HN', 'select 1 as hit from ai.vehicles where plate_number::regclass::text = ''x''');
  perform smoke.ok('ai_run_query_runtime_errors_are_silent: (a) то же на своих строках (госномер с пробелом — 42602) — текст постоянный (' || v || ')',
    v ~ '^42[0-9A-Z]{3}[|]ai_query_failed$');
  v := smoke.ai_state('HN', 'select 1 as hit from ai.vehicles where plate_number::regtype::text = ''x''');
  perform smoke.ok('ai_run_query_runtime_errors_are_silent: (a) ::regtype — код класса 42 без значения (' || v || ')',
    v ~ '^42[0-9A-Z]{3}[|]ai_query_failed$');
  -- (b) класс 22 по-прежнему без значения.
  v := smoke.ai_state('HN', $q$select 1 as hit from ai.vehicles
                                 where case when plate_number like 'LEAKMARK%' then plate_number::int else 0 end = 1$q$);
  perform smoke.ok('ai_run_query_runtime_errors_are_silent: (b) приведение к числу — 22P02 без значения (' || v || ')',
    position('LEAKMARK' in v) = 0 and v in ('22P02|ai_data_error', 'rows:0'));
  -- (c), (d), (e) — ошибки разбора: дословно, строк они не читали.
  v := smoke.ai_state('HN', 'select nope from ai.vehicles');
  perform smoke.ok('ai_run_query_runtime_errors_are_silent: (c) неизвестная колонка — дословно (' || v || ')',
    v = '42703|column "nope" does not exist');
  v := smoke.ai_state('HN', 'select 1 as hit from ai.no_such_view');
  perform smoke.ok('ai_run_query_runtime_errors_are_silent: (d) неизвестная вью — дословно (' || v || ')',
    v = '42P01|relation "ai.no_such_view" does not exist');
  v := smoke.ai_state('HN', $q$select 'abc'::int as x from ai.vehicles$q$);
  perform smoke.ok('ai_run_query_runtime_errors_are_silent: (e) плохой литерал в тексте запроса — дословно, это текст самого запроса (' || v || ')',
    v = '22P02|invalid input syntax for type integer: "abc"');
  v := smoke.ai_state('HN', 'select plate_number + 1 as x from ai.vehicles');
  perform smoke.ok('ai_run_query_runtime_errors_are_silent: (e) несовпадение типов — дословно (' || v || ')',
    v like '42883|operator does not exist: text + integer%');
  -- (f) отказы гейта — дословно, хотя приходят уже из исполнения.
  v := smoke.ai_state('HN', 'select name from ai.stock');
  perform smoke.ok('ai_run_query_runtime_errors_are_silent: (f) нет права на модуль — дословно (' || v || ')',
    v = '42501|module_forbidden:maintenance');
  perform smoke.ok('ai_run_query_runtime_errors_are_silent: (f) отказы самой функции — дословно',
    smoke.ai_state('H', 'select 1 as hit from ai.vehicles') = '42501|not_a_member'
    and smoke.ai_state('HN', 'explain select 1 as hit from ai.vehicles') = '42501|not_select'
    and smoke.ai_state('HN', 'select 1 as hit from public.vehicles') = '42501|unknown_relation');
  -- (g) обычный запрос.
  v := smoke.ai_state('HN', $q$select plate_number from ai.vehicles where plate_number like 'WS-SM%'$q$);
  perform smoke.ok('ai_run_query_runtime_errors_are_silent: (g) обычный запрос отдаёт строки (' || v || ')',
    v like 'rows:%' and v <> 'rows:0');
  perform smoke.ok('ai_run_query_runtime_errors_are_silent: подготовленный оператор разбора не остаётся в сеансе',
    (select count(*) from pg_prepared_statements where name = 'kepwise_ai_probe') = 0);
end $$;

-- (h) Тайм-аут: отмена запроса не ловится обработчиком функции и выходит как была.
-- 288: generate_series шлюз теперь отклоняет, поэтому долгий запрос — перекрёстное
-- соединение трёх списков по 3 000 строк (2,7·10^10 сочетаний): только процессор, без
-- временных файлов на диске. Генератор на миллиарды строк здесь не ставить — 13.11.2026
-- такой запрос без предела времени заполнил диск и уронил Docker.
set local statement_timeout = '3s';
do $$
declare v text;
begin
  perform smoke.as_user('F');
  perform smoke.ok('ai_run_query_runtime_errors_are_silent: (h) генератор строк отклонён до исполнения (288)',
    smoke.ai_state('HN', 'select count(*) as n from generate_series(1, 10) g') = '42501|forbidden_keyword');
  begin
    v := 'no_timeout:' || smoke.ai_state('HN', $q$select count(*) as n
      from unnest(string_to_array(repeat('x,', 3000), ',')) a,
           unnest(string_to_array(repeat('x,', 3000), ',')) b,
           unnest(string_to_array(repeat('x,', 3000), ',')) c$q$);
  exception when query_canceled then
    v := sqlstate || '|' || sqlerrm;
  end;
  perform smoke.ok('ai_run_query_runtime_errors_are_silent: (h) долгий запрос обрывается тайм-аутом, текст отмены прежний (' || v || ')',
    v = '57014|canceling statement due to statement timeout');
  perform smoke.ok('ai_run_query_runtime_errors_are_silent: (h) после отмены оператор разбора не остался, следующий вызов работает',
    (select count(*) from pg_prepared_statements where name = 'kepwise_ai_probe') = 0
    and smoke.ai_state('HN', 'select 1 as hit from ai.vehicles limit 1') = 'rows:1');
end $$;
set local statement_timeout = 0;
reset role;

-- ═══ 249. ai_run_query_gate_cannot_carry_data ═══════════════════════════════
-- Отказ гейта уходит из ai.run_query дословно — значит, он не должен уметь нести данные.
-- ai.require_org вписывает в отказ свой аргумент: вызванная из запроса человека с
-- закодированным значением строки, она выносила бы его целиком. Два замка: запрос не
-- вызывает функций схем ai и public вовсе; дословно проходит отказ только с ключом модуля
-- из закрытого списка. Второй проверяется отдельно от первого — через вью, которая сама
-- поднимает такой отказ (в запросе человека имени функции нет).
create function smoke.zz_gate(p_message text) returns integer language plpgsql volatile as $$
begin
  raise exception '%', p_message using errcode = '42501';
end $$;
create view ai.zz_gate_leak as select smoke.zz_gate('module_forbidden:zzzleak') as x;
create view ai.zz_gate_real as select smoke.zz_gate('module_forbidden:maintenance') as x;
grant usage on schema smoke to ai_reader;
grant execute on function smoke.zz_gate(text) to ai_reader;
grant select on ai.zz_gate_leak, ai.zz_gate_real to ai_reader;

set local role authenticated;
do $$
declare
  v text;
  t text;
  v_marker text := translate(encode(convert_to('LEAKMARK_FR8', 'UTF8'), 'hex'), '0123456789', 'ghijklmnop');
begin
  perform smoke.as_user('F');   -- обычный участник: «Автопарк» в Nord, «Мастерской» нет

  -- (a) Атака: значение чужой строки, закодированное буквами, — аргументом ai.require_org.
  v := smoke.ai_state('HN', $q$select 1 as hit from ai.vehicles
         where case when plate_number like 'LEAKMARK%8'
                    then ai.require_org(translate(encode(convert_to(plate_number, 'UTF8'), 'hex'), '0123456789', 'ghijklmnop')) is not null
                    else false end$q$);
  perform smoke.ok('ai_run_query_gate_cannot_carry_data: (a) ai.require_org(<значение строки>) — отказ до исполнения, значения в тексте нет (' || v || ')',
    v = '42501|forbidden_keyword' and position(v_marker in v) = 0);
  -- Тот же приём без условия на метку: до 249 (раунд 4) отказ выносил закодированное
  -- значение первой прочитанной строки дословно — 'module_forbidden:<буквы>'.
  v := smoke.ai_state('HN', $q$select 1 as hit from ai.vehicles
         where ai.require_org(translate(encode(convert_to(plate_number, 'UTF8'), 'hex'), '0123456789', 'ghijklmnop')) is not null$q$);
  perform smoke.ok('ai_run_query_gate_cannot_carry_data: (a) закодированное значение строки аргументом — отказ до исполнения (' || v || ')',
    v = '42501|forbidden_keyword');

  -- (b) То же без схемы, в другом регистре, с пробелами, в кавычках; прочие помощники
  -- слоя; функции public — без схемы и через CTE с именем схемы.
  foreach t in array array[
    $q$select require_org('x') as m from ai.vehicles$q$,
    $q$select REQUIRE_ORG  ('x') as m from ai.vehicles$q$,
    $q$select "ai" . "require_org" ('x') as m from ai.vehicles$q$,
    $q$select ai .require_org('x') as m from ai.vehicles$q$,
    $q$select "require_org"('x') as m from ai.vehicles$q$,
    $q$select 1 as hit from ai.vehicles where Ai.Require_Org(plate_number) is not null$q$,
    $q$select can('fleet') as m from ai.vehicles$q$,
    $q$select member_has_module(null, plate_number) as m from ai.vehicles$q$,
    $q$select ai.member_of(null) as m from ai.vehicles$q$,
    $q$select org_today() as m from ai.vehicles$q$,
    $q$select is_platform_admin() as m from ai.vehicles$q$,
    $q$select has_active_support_session(null) as m from ai.vehicles$q$,
    $q$select workdays_between(now()::date, now()::date) as m from ai.vehicles$q$,
    $q$with public as (select 1 as a) select public.is_platform_admin() as m from public$q$
  ] loop
    v := smoke.ai_state('HN', t);
    perform smoke.ok('ai_run_query_gate_cannot_carry_data: (b) ' || t || ' → ' || v, v = '42501|forbidden_keyword');
  end loop;

  -- (c) Рекурсия.
  perform smoke.ok('ai_run_query_gate_cannot_carry_data: (c) ai.run_query внутри запроса — отказ',
    smoke.ai_state('HN', format($q$select ai.run_query('select 1 as x', %L) as m$q$, smoke.id('HN'))) = '42501|forbidden_keyword'
    and smoke.ai_state('HN', format($q$select run_query('select 1 as x', %L) as m$q$, smoke.id('HN'))) = '42501|forbidden_keyword');

  -- (d) Настоящий отказ — дословно, как был.
  v := smoke.ai_state('HN', 'select description from ai.repairs');
  perform smoke.ok('ai_run_query_gate_cannot_carry_data: (d) нет права на «Мастерскую» — дословно (' || v || ')',
    v = '42501|module_forbidden:maintenance');

  -- (e) Второй замок сам по себе: отказ с ключом не из списка выходит постоянным текстом,
  -- с ключом из списка — дословно. Имени функции в запросе нет — первый замок не при чём.
  v := smoke.ai_state('HN', 'select x from ai.zz_gate_leak');
  perform smoke.ok('ai_run_query_gate_cannot_carry_data: (e) module_forbidden:zzzleak из исполнения — не дословно (' || v || ')',
    v = '42501|ai_query_failed');
  v := smoke.ai_state('HN', 'select x from ai.zz_gate_real');
  perform smoke.ok('ai_run_query_gate_cannot_carry_data: (e) module_forbidden:maintenance из исполнения — дословно (' || v || ')',
    v = '42501|module_forbidden:maintenance');

  -- (раунд 5) Склейка имени в кавычках с соседним токеном: лексер видит имя как токен,
  -- а правила границы слова по тексту без кавычек его теряли. Любая двойная кавычка (и
  -- доллар) — отказ; правила идут и по тексту с кавычками-как-пробелами.
  foreach t in array array[
    $q$select 1 as hit from ai.vehicles where"require_org"('x') is null$q$,
    $q$select 1 as hit from ai.vehicles where"can"('fleet') is null$q$,
    $q$select 1 as hit from ai.vehicles where"has_active_support_session"(null) is null$q$,
    $q$select 1 as hit from ai.vehicles where"ts_stat"('select 1') is null$q$,
    $q$select 1 as hit from ai.vehicles where"ts_rewrite"('x','y','z') is null$q$,
    $q$select 1 as hit from"public"."employees" limit 1$q$,
    $q$select 1 as hit from ai.vehicles where"set_config"('x','y',true) is null$q$,
    $q$select 1 as hit from ai.vehicles where require_org$q$ || chr(9) || $q$('x') is null$q$,
    $q$select 1 as hit from ai.vehicles where require_org$q$ || chr(10) || $q$('x') is null$q$
  ] loop
    v := smoke.ai_state('HN', t);
    perform smoke.ok('ai_run_query_gate_cannot_carry_data: склейка/кавычка/доллар — отказ: ' || replace(t, chr(10), ' ') || ' → ' || v,
      v in ('42501|forbidden_keyword', '42501|not_select'));
  end loop;
  -- CTE с именем ai сам по себе безвреден (это отношение, не схема): функций он не даёт,
  -- `select a from ai` отдаёт строки. Но вызов ai.<fn>( через него правило 1 всё равно ловит.
  perform smoke.ok('ai_run_query_gate_cannot_carry_data: CTE с именем ai отдаёт строки; ai.require_org( через него — отказ',
    smoke.ai_state('HN', 'with ai as (select 1 as a) select a from ai') = 'rows:1'
    and smoke.ai_state('HN', 'with ai as (select 1 as a) select ai.require_org(''x'') as m from ai') = '42501|forbidden_keyword');
  -- Доллар-квотинг и позиционный параметр — строки с chr(36), иначе $q$ сам бы сломался.
  perform smoke.ok('ai_run_query_gate_cannot_carry_data: доллар-квотинг $tag$…$tag$ — forbidden_keyword',
    smoke.ai_state('HN', 'select 1 as hit from ai.vehicles where plate_number = ' || chr(36) || 'tag' || chr(36) || 'x' || chr(36) || 'tag' || chr(36)) = '42501|forbidden_keyword');
  perform smoke.ok('ai_run_query_gate_cannot_carry_data: позиционный параметр ' || chr(36) || '1 — forbidden_keyword',
    smoke.ai_state('HN', 'select ' || chr(36) || '1 as x from ai.vehicles') = '42501|forbidden_keyword');

  -- Встроенные функции под запрет не попали.
  v := smoke.ai_state('HN', $q$select count(*) as n, lower(max(plate_number)) as p, coalesce(sum(current_odometer), 0) as km,
                                      to_char(now(), 'YYYY') as y, string_agg(distinct make, ',') as makes
                                 from ai.vehicles where plate_number like 'WS-SM%'$q$);
  perform smoke.ok('ai_run_query_gate_cannot_carry_data: обычный запрос со встроенными функциями проходит (' || v || ')',
    v = 'rows:1');
  v := smoke.ai_state('HN', $q$select plate_number as nummer, make, year as baujahr from ai.vehicles where plate_number like 'WS-SM%'$q$);
  perform smoke.ok('ai_run_query_gate_cannot_carry_data: обычный select с псевдонимами без кавычек проходит (' || v || ')',
    v like 'rows:%' and v <> 'rows:0');

  -- Остаток подготовленного оператора от оборванного вызова не мешает следующему.
  execute 'prepare kepwise_ai_probe as select 1';
  v := smoke.ai_state('HN', 'select 1 as hit from ai.vehicles limit 1');
  perform smoke.ok('ai_run_query_gate_cannot_carry_data: остаток kepwise_ai_probe в сеансе убирается, вызов работает (' || v || ')',
    v = 'rows:1' and (select count(*) from pg_prepared_statements where name = 'kepwise_ai_probe') = 0);
  -- Свои prepare / execute / deallocate человек подать не может.
  perform smoke.ok('ai_run_query_gate_cannot_carry_data: prepare / execute / deallocate в запросе — not_select',
    smoke.ai_state('HN', 'prepare zz as select 1') = '42501|not_select'
    and smoke.ai_state('HN', 'execute kepwise_ai_probe') = '42501|not_select'
    and smoke.ai_state('HN', 'deallocate kepwise_ai_probe') = '42501|not_select');
  -- Параметр в тексте запроса.
  -- Параметр в тексте запроса: с раунда 5 любой доллар — forbidden_keyword (см. секцию
  -- склейки выше), до исполнения.
  perform smoke.ok('ai_run_query_gate_cannot_carry_data: ' || chr(36) || '1 в запросе — forbidden_keyword до исполнения',
    smoke.ai_state('HN', 'select ' || chr(36) || '1 as x from ai.vehicles') = '42501|forbidden_keyword');
end $$;
reset role;
drop view ai.zz_gate_leak, ai.zz_gate_real;
revoke usage on schema smoke from ai_reader;
set local enable_indexscan = on;
set local enable_bitmapscan = on;
set local enable_nestloop = on;

-- ═══ 249. Схема ═════════════════════════════════════════════════════════════
do $$
declare t text;
begin
  foreach t in array array['ai.repairs', 'ai.stock', 'ai.equipment'] loop
    perform smoke.ok('schema_249: ' || t || ' — читает ai_reader, не клиент',
      has_table_privilege('ai_reader', t, 'select')
      and not has_table_privilege('authenticated', t, 'select')
      and not has_table_privilege('anon', t, 'select'));
  end loop;
  perform smoke.ok('schema_249: ни одна функция схем ai и public не названа как встроенная (иначе гейт тихо запретил бы встроенную)',
    not exists (
      select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('ai', 'public') and p.proname ~ '^[a-z_0-9]+$'
         and exists (select 1 from pg_proc b join pg_namespace bn on bn.oid = b.pronamespace
                      where bn.nspname = 'pg_catalog' and b.proname = p.proname)));
  perform smoke.ok('schema_249: ai.run_query — владелец ai_reader, исполняет authenticated, не anon; флаг ремонтов в списке настроек',
    (select p.proowner::regrole::text = 'ai_reader' and p.prosecdef
            and p.prosrc like '%''kepwise.repair_rpc''%' and p.prosrc like '%query_changed_settings%'
       from pg_proc p where p.oid = 'ai.run_query(text, uuid, int)'::regprocedure)
    and has_function_privilege('authenticated', 'ai.run_query(text, uuid, int)', 'execute')
    and not has_function_privilege('anon', 'ai.run_query(text, uuid, int)', 'execute'));
  perform smoke.ok('schema_249: три витрины мастерской — с security_barrier',
    (select count(*) = 3 from pg_class c
      where c.relnamespace = 'ai'::regnamespace and c.relname in ('repairs', 'stock', 'equipment')
        and c.reloptions @> array['security_barrier=true']));
  perform smoke.ok('schema_249: переезд и превью передачи исполняет authenticated, не anon; удаление организации — только служебный ключ',
    has_function_privilege('authenticated', 'public.move_vehicle_to_location(uuid, uuid)', 'execute')
    and not has_function_privilege('anon', 'public.move_vehicle_to_location(uuid, uuid)', 'execute')
    and has_function_privilege('authenticated', 'public.vehicle_transfer_preview(uuid, uuid)', 'execute')
    and not has_function_privilege('anon', 'public.vehicle_transfer_preview(uuid, uuid)', 'execute')
    and has_function_privilege('service_role', 'public.delete_organization_cascade(uuid)', 'execute')
    and not has_function_privilege('authenticated', 'public.delete_organization_cascade(uuid)', 'execute')
    and not has_function_privilege('anon', 'public.delete_organization_cascade(uuid)', 'execute'));
  perform smoke.ok('schema_249: три переопределённые функции — security definer с search_path = public',
    (select count(*) = 3 and bool_and(p.prosecdef and 'search_path=public' = any(p.proconfig))
       from pg_proc p
      where p.pronamespace = 'public'::regnamespace
        and p.proname in ('move_vehicle_to_location', 'vehicle_transfer_preview', 'delete_organization_cascade')));
  perform smoke.ok('schema_249: ни одна функция и ни одна вью не читает снятых колонок ремонтов и склада',
    not exists (
      select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('public', 'ai')
         and p.prosrc ~ '\m(is_service|service_item_id|service_point_before|repair_status|repair_severity)\M')
    and not exists (
      select 1 from pg_views w
       where w.schemaname in ('public', 'ai')
         and w.definition ~ '\m(is_service|service_item_id|service_point_before|repair_status|repair_severity)\M'));
end $$;

-- ═══════════════════════════════════════════════════════════════════════════
-- ═══ 253. Завершённый ремонт закрыт ═════════════════════════════════════════
-- ═══════════════════════════════════════════════════════════════════════════
-- Секции: done_is_closed_four_functions, done_is_closed_step_back_reopens,
-- done_money_edits_in_place, done_money_forbidden_keys, done_money_rights,
-- done_money_part_price, done_money_parts_closed, done_money_step_back_keeps_odometer,
-- done_is_closed_recorded_edits_in_place, schema_253.
-- Сцена 253: Z1 и Z2 — Sprinter в Nord (у Z2 точка «Bremsen» стоит руками на 40 000);
-- позиции «Zündkerze» (приход 3 шт. по 5,00) и «Kabelbinder» (приход без цены).
-- Правка завершённого на месте в секциях 248 переведена сюда же: содержание ремонта — на
-- путь «шаг назад → правка → завершить», деньги и бумаги ремонта — на месте (done_money_*),
-- у записанной работы всё осталось как было.
select smoke.put('Z1',  'a2530000-0000-4000-8000-000000000001'),
       smoke.put('Z2',  'a2530000-0000-4000-8000-000000000002'),
       smoke.put('IC',  'a2530000-0000-4000-8000-000000000011'),
       smoke.put('IN',  'a2530000-0000-4000-8000-000000000012') \g /dev/null

do $$
begin
  insert into public.vehicles (id, organization_id, fleet_number, plate_number, make, model, year, status, current_odometer, last_service_odometer)
  values (smoke.id('Z1'), smoke.id('HN'), 'WS-253A', 'WS-SM 31', 'MERCEDES-BENZ', 'Sprinter', 2021, 'at_base', 45000, 30000),
         (smoke.id('Z2'), smoke.id('HN'), 'WS-253B', 'WS-SM 32', 'MERCEDES-BENZ', 'Sprinter', 2021, 'at_base', 60000, 50000);
  insert into public.vehicle_odometer_entries (organization_id, vehicle_id, odometer, recorded_by, source)
  values (smoke.id('HN'), smoke.id('Z1'), 45000, smoke.id('F'), 'manual'),
         (smoke.id('HN'), smoke.id('Z2'), 60000, smoke.id('F'), 'manual');
  insert into public.workshop_items (id, company_id, name, unit)
  values (smoke.id('IC'), smoke.id('H'), 'WS Smoke Zündkerze', 'pcs'),
         (smoke.id('IN'), smoke.id('H'), 'WS Smoke Kabelbinder', 'pcs');
  insert into public.workshop_movements (company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by)
  values (smoke.id('H'), smoke.id('IC'), 'in', 3, 5.00, current_date, smoke.id('M')),
         (smoke.id('H'), smoke.id('IN'), 'in', 2, null, current_date, smoke.id('M'));
  insert into public.vehicle_service_points (company_id, vehicle_id, item_id, last_done_odometer, last_done_on)
  values (smoke.id('H'), smoke.id('Z2'), smoke.id('SP2'), 40000, current_date - 100);
end $$;

set local role authenticated;

-- ═══ 253. done_is_closed_four_functions ═════════════════════════════════════
-- «Завершён» — закрытая стадия: правка содержания и три функции запчастей отказывают
-- ремонту вида repair одним кодом, и отказ ничего не оставляет. Пятая функция —
-- repair_set_part_price — у завершённого работает (done_money_part_price), как и правка
-- денег и бумаг (done_money_edits_in_place).
do $$
declare t text;
begin
  perform smoke.as_user('M');
  perform smoke.run('RC', $q$select public.repair_create(smoke.id('Z1'), 45200, 'WS Smoke Zündung', 'breakdown')$q$);
  perform public.repair_set_stage(smoke.id('RC'), 'in_progress', '{}');
  perform smoke.run('PC1', $q$select public.repair_add_stock_part(smoke.id('RC'), smoke.id('IC'), 1)$q$);
  perform smoke.run('PC2', $q$select public.repair_add_stock_part(smoke.id('RC'), smoke.id('IN'), 1)$q$);
  perform smoke.run('PC3', $q$select public.repair_add_one_off_part(smoke.id('RC'), 'WS Smoke Stecker', 1, 'pcs', 3, 'Baumarkt')$q$);
  perform public.repair_set_stage(smoke.id('RC'), 'done', '{"labor_cost": 100, "invoice_number": "RE-253"}');
  perform smoke.ok('done_is_closed_four_functions: сцена — ремонт вида repair завершён: три живые запчасти, цена «Kabelbinder» неизвестна',
    smoke.q($q$select (status = 'done' and kind = 'repair' and labor_cost = 100)::text from public.repairs where id = smoke.id('RC')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.repair_parts where repair_id = smoke.id('RC') and removed_at is null$q$) = '3'
    and smoke.q($q$select (not price_known)::text from public.repair_parts where id = smoke.id('PC2')$q$) = 'true'
    and smoke.balance('IC') = 2 and smoke.balance('IN') = 1);

  foreach t in array array[
    $q$select public.repair_update(smoke.id('RC'), '{"labor_cost": 150, "invoice_number": "RE-254", "comment": "Nachtrag"}')$q$,
    $q$select public.repair_add_stock_part(smoke.id('RC'), smoke.id('IC'), 1)$q$,
    $q$select public.repair_add_one_off_part(smoke.id('RC'), 'WS Smoke Nachkauf', 1, 'pcs', 2, '')$q$,
    $q$select public.repair_remove_part(smoke.id('PC1'))$q$
  ] loop
    perform smoke.expect('done_is_closed_four_functions: завершённый ремонт: ' || substring(t from 'public\.(\w+)'), 'repair_done_closed', t);
  end loop;
  -- «Закрыт» стоит раньше разбора ввода: плохой ввод не превращает отказ в «исправьте поле».
  perform smoke.expect('done_is_closed_four_functions: неизвестный ключ правки — «закрыт», а не «плохой ввод»', 'repair_done_closed',
    $q$select public.repair_update(smoke.id('RC'), '{"labour": 1}')$q$);
  perform smoke.expect('done_is_closed_four_functions: количество ноль — «закрыт», а не «плохой ввод»', 'repair_done_closed',
    $q$select public.repair_add_stock_part(smoke.id('RC'), smoke.id('IC'), 0)$q$);
  perform smoke.expect('done_is_closed_four_functions: позиция чужой фирмы — «закрыт», а не «чужая фирма»', 'repair_done_closed',
    $q$select public.repair_add_stock_part(smoke.id('RC'), smoke.id('IX'), 1)$q$);
  perform smoke.expect('done_is_closed_four_functions: разовая без названия — «закрыт»', 'repair_done_closed',
    $q$select public.repair_add_one_off_part(smoke.id('RC'), ' ', 1, 'pcs', 1, '')$q$);
  -- Цена запчасти у завершённого вносится (253, «вариант А»), поэтому пустая цена — это уже
  -- обычный отказ ввода, а не «закрыт».
  perform smoke.expect('done_is_closed_four_functions: цена без значения — «плохой ввод», функция цены завершённому не отказывает', 'repair_invalid_payload',
    $q$select public.repair_set_part_price(smoke.id('PC2'), null)$q$);
  -- Пустой payload запрещённых ключей не несёт: вызов проходит и ничего не меняет — в том
  -- числе не пишет строку «edited» (проверка ниже: в журнале по-прежнему три строки).
  perform smoke.ok('done_is_closed_four_functions: пустой payload правки проходит вхолостую',
    public.repair_update(smoke.id('RC'), '{}') = '{"not_reverted": []}'::jsonb);
  perform smoke.ok('done_is_closed_four_functions: отказы ничего не оставили — поля, запчасти, склад и журнал этапов прежние',
    smoke.q($q$select (status = 'done' and labor_cost = 100 and invoice_number = 'RE-253' and comment = '')::text
                 from public.repairs where id = smoke.id('RC')$q$) = 'true'
    and smoke.q($q$select (count(*) = 3 and count(*) filter (where removed_at is null) = 3)::text
                     from public.repair_parts where repair_id = smoke.id('RC')$q$) = 'true'
    and smoke.q($q$select (unit_price = 0 and not price_known)::text from public.repair_parts where id = smoke.id('PC2')$q$) = 'true'
    and smoke.balance('IC') = 2 and smoke.balance('IN') = 1
    and smoke.q($q$select count(*)::text from public.repair_stage_events where repair_id = smoke.id('RC')$q$) = '3');

  -- Кто ремонта не ведёт, о закрытости не узнаёт: отказ доступа стоит раньше.
  perform smoke.as_user('X');
  perform smoke.expect('done_is_closed_four_functions: X (чужая фирма) получает «нет доступа», не «закрыт»', 'repair_no_access',
    $q$select public.repair_update(smoke.id('RC'), '{"labor_cost": 1}')$q$);
  perform smoke.as_user('F');
  perform smoke.expect('done_is_closed_four_functions: F (только «Автопарк») — тоже «нет доступа»', 'repair_no_access',
    $q$select public.repair_remove_part(smoke.id('PC1'))$q$);
end $$;

-- ═══ 253. done_is_closed_step_back_reopens ══════════════════════════════════
-- Путь правки — шаг назад: запчасти снова правятся, поля завершения вносит повторное
-- завершение, а журнал этапов хранит оба перехода.
do $$
declare v jsonb;
begin
  perform smoke.as_user('M');
  v := public.repair_set_stage(smoke.id('RC'), 'in_progress', '{}');
  perform smoke.ok('done_is_closed_step_back_reopens: шаг назад прошёл — ремонт в работе, машина «В ремонте», поля завершения сохранены',
    v = '{"not_reverted": []}'::jsonb and smoke.vstatus('Z1') = 'in_maintenance'
    and smoke.q($q$select (status = 'in_progress' and finished_at is null and labor_cost = 100 and invoice_number = 'RE-253')::text
                     from public.repairs where id = smoke.id('RC')$q$) = 'true');

  perform smoke.run('PC4', $q$select public.repair_add_stock_part(smoke.id('RC'), smoke.id('IC'), 1)$q$);
  perform smoke.run('PC5', $q$select public.repair_add_one_off_part(smoke.id('RC'), 'WS Smoke Nachkauf', 1, 'pcs', 2, '')$q$);
  perform public.repair_remove_part(smoke.id('PC1'));
  perform public.repair_set_part_price(smoke.id('PC2'), 4);
  perform smoke.ok('done_is_closed_step_back_reopens: те же четыре действия с запчастями после шага назад проходят',
    smoke.q($q$select (count(*) = 5 and count(*) filter (where removed_at is null) = 4)::text
                 from public.repair_parts where repair_id = smoke.id('RC')$q$) = 'true'
    and smoke.q($q$select (removed_at is not null and removed_by = smoke.id('M'))::text from public.repair_parts where id = smoke.id('PC1')$q$) = 'true'
    and smoke.q($q$select (unit_price = 4 and price_known)::text from public.repair_parts where id = smoke.id('PC2')$q$) = 'true'
    and smoke.q($q$select (unit_price = 5 and price_known and source = 'stock')::text from public.repair_parts where id = smoke.id('PC4')$q$) = 'true'
    and smoke.balance('IC') = 2 and smoke.balance('IN') = 1);
  -- Поля завершения у ремонта «в работе» repair_update не правит (правило 248: он правит
  -- новый и завершённый) — их вносит форма завершения.
  perform smoke.expect('done_is_closed_step_back_reopens: repair_update у ремонта «в работе» — «не тот этап», как и до 253', 'repair_wrong_stage',
    $q$select public.repair_update(smoke.id('RC'), '{"labor_cost": 150}')$q$);
  v := public.repair_set_stage(smoke.id('RC'), 'done', '{"labor_cost": 150, "invoice_number": "RE-254", "comment": "Nachtrag"}');
  perform smoke.ok('done_is_closed_step_back_reopens: повторное завершение внесло правку полей, машина вернулась «На базе»',
    smoke.vstatus('Z1') = 'at_base'
    and smoke.q($q$select (status = 'done' and labor_cost = 150 and invoice_number = 'RE-254' and comment = 'Nachtrag'
                          and finished_at is not null)::text from public.repairs where id = smoke.id('RC')$q$) = 'true');
  perform smoke.ok('done_is_closed_step_back_reopens: журнал этапов хранит оба перехода — шаг назад и повторное завершение (всего пять строк)',
    smoke.q($q$select count(*)::text from public.repair_stage_events where repair_id = smoke.id('RC')$q$) = '5'
    and smoke.q($q$select count(*)::text from public.repair_stage_events
                    where repair_id = smoke.id('RC') and from_stage = 'done' and to_stage = 'in_progress'
                      and actor_id = smoke.id('M')$q$) = '1'
    and smoke.q($q$select count(*)::text from public.repair_stage_events
                    where repair_id = smoke.id('RC') and from_stage = 'in_progress' and to_stage = 'done'
                      and actor_id = smoke.id('M')$q$) = '2');
  perform smoke.ok('done_is_closed_step_back_reopens: строк done → done у ремонта нет',
    smoke.q($q$select count(*)::text from public.repair_stage_events
                where repair_id = smoke.id('RC') and (reason = 'edited' or (from_stage = 'done' and to_stage = 'done'))$q$) = '0');
  perform smoke.expect('done_is_closed_step_back_reopens: после повторного завершения ремонт снова закрыт', 'repair_done_closed',
    $q$select public.repair_remove_part(smoke.id('PC4'))$q$);
end $$;

-- ═══ 253. done_money_* ══════════════════════════════════════════════════════
-- Решение владельца («вариант А»): завершённый ремонт закрыт, но деньги и бумаги правятся на
-- месте — счёт приходит позже работы, а шаг назад ради номера счёта аннулировал бы точку
-- пробега и откатывал пункты регламента. Сцена: второй ремонт на Z1 (RD) с галочкой
-- «Ölwechsel», «Общим ТО», итоговым пробегом выше текущего (значит, своя точка пробега) и
-- двумя запчастями — «Zündkerze» с ценой и «Kabelbinder» без цены.
do $$
declare
  v jsonb;
  v_entry text;
  v_entries text;
  v_edited text;
begin
  perform smoke.as_user('M');
  perform smoke.run('RD', $q$select public.repair_create(smoke.id('Z1'), 45300, 'WS Smoke Rechnung später', 'breakdown')$q$);
  perform public.repair_set_stage(smoke.id('RD'), 'in_progress', '{}');
  perform smoke.run('PD1', $q$select public.repair_add_stock_part(smoke.id('RD'), smoke.id('IC'), 1)$q$);
  perform smoke.run('PD2', $q$select public.repair_add_stock_part(smoke.id('RD'), smoke.id('IN'), 1)$q$);
  perform public.repair_set_stage(smoke.id('RD'), 'done',
    jsonb_build_object('occurred_on', current_date - 1, 'finished_odometer', 45400, 'labor_cost', 80,
                       'reset_counter', true, 'reset_item_ids', jsonb_build_array(smoke.id('SP1'))));
  v_entry := smoke.q($q$select finished_odometer_entry_id::text from public.repairs where id = smoke.id('RD')$q$);
  v_entries := smoke.q($q$select count(*)::text || '/' || count(*) filter (where voided_at is null)::text
                            from public.vehicle_odometer_entries where vehicle_id = smoke.id('Z1')$q$);
  perform smoke.ok('done_money_edits_in_place: сцена — ремонт вида repair завершён: точка «Ölwechsel» и счётчик ТО от него, своя точка пробега 45 400, цена «Kabelbinder» неизвестна',
    smoke.q($q$select (status = 'done' and kind = 'repair' and labor_cost = 80 and invoice_number = ''
                      and finished_odometer = 45400 and last_finished_odometer is null
                      and counter_before = 30000 and occurred_on = current_date - 1)::text
                 from public.repairs where id = smoke.id('RD')$q$) = 'true'
    and v_entry is not null and smoke.odo('Z1') = 45400
    and smoke.q($q$select (last_done_odometer = 45400 and last_done_on = current_date - 1 and set_by_repair_id = smoke.id('RD'))::text
                     from public.vehicle_service_points
                    where vehicle_id = smoke.id('Z1') and item_id = smoke.id('SP1')$q$) = 'true'
    and smoke.q($q$select last_service_odometer::text from public.vehicles where id = smoke.id('Z1')$q$) = '45400'
    and smoke.q($q$select (unit_price = 0 and not price_known)::text from public.repair_parts where id = smoke.id('PD2')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.repair_stage_events where repair_id = smoke.id('RD')$q$) = '3');

  -- ── done_money_edits_in_place ──
  v := public.repair_update(smoke.id('RD'), '{"labor_cost": 95.5, "invoice_number": "RE-777"}');
  perform smoke.ok('done_money_edits_in_place: стоимость и № счёта записаны, ремонт остался завершённым',
    v = '{"not_reverted": []}'::jsonb
    and smoke.q($q$select (status = 'done' and labor_cost = 95.5 and invoice_number = 'RE-777' and finished_at is not null)::text
                     from public.repairs where id = smoke.id('RD')$q$) = 'true');
  perform smoke.ok('done_money_edits_in_place: в журнале этапов — одна строка done → done «edited» от M',
    smoke.q($q$select count(*)::text from public.repair_stage_events
                where repair_id = smoke.id('RD') and from_stage = 'done' and to_stage = 'done'
                  and reason = 'edited' and actor_id = smoke.id('M')$q$) = '1'
    and smoke.q($q$select count(*)::text from public.repair_stage_events where repair_id = smoke.id('RD')$q$) = '4');
  perform smoke.ok('done_money_edits_in_place: пункт регламента, «Общее ТО» и снимки не тронуты',
    smoke.q($q$select (last_done_odometer = 45400 and last_done_on = current_date - 1 and set_by_repair_id = smoke.id('RD'))::text
                 from public.vehicle_service_points
                where vehicle_id = smoke.id('Z1') and item_id = smoke.id('SP1')$q$) = 'true'
    and smoke.q($q$select last_service_odometer::text from public.vehicles where id = smoke.id('Z1')$q$) = '45400'
    and smoke.q($q$select (count(*) = 1 and count(*) filter (where reverted_at is null) = 1)::text
                     from public.repair_service_resets where repair_id = smoke.id('RD')$q$) = 'true'
    and smoke.q($q$select (counter_before = 30000)::text from public.repairs where id = smoke.id('RD')$q$) = 'true');
  perform smoke.ok('done_money_edits_in_place: точка пробега, итоговый пробег, дата работы и суть не тронуты',
    smoke.q($q$select finished_odometer_entry_id::text from public.repairs where id = smoke.id('RD')$q$) = v_entry
    and smoke.q($q$select (e.voided_at is null and e.odometer = 45400)::text from public.repairs r
                     join public.vehicle_odometer_entries e on e.id = r.finished_odometer_entry_id
                    where r.id = smoke.id('RD')$q$) = 'true'
    and smoke.q($q$select count(*)::text || '/' || count(*) filter (where voided_at is null)::text
                     from public.vehicle_odometer_entries where vehicle_id = smoke.id('Z1')$q$) = v_entries
    and smoke.odo('Z1') = 45400 and smoke.vstatus('Z1') = 'at_base'
    and smoke.q($q$select (occurred_on = current_date - 1 and description = 'WS Smoke Rechnung später'
                          and odometer = 45300 and finished_odometer = 45400 and last_finished_odometer is null
                          and comment = '')::text
                     from public.repairs where id = smoke.id('RD')$q$) = 'true');
  -- Остальные четыре ключа «денег и бумаг» — тем же путём.
  perform public.repair_update(smoke.id('RD'), format(
    '{"is_external": true, "service_name": "WS Smoke Werkstatt GmbH", "under_warranty": true, "work_warranty_until": "%s"}',
    current_date + 365)::jsonb);
  perform smoke.ok('done_money_edits_in_place: внешний сервис, «по гарантии» и гарантия на работу тоже правятся на месте; стоимость и счёт от этого не сбросились, в журнале вторая «edited»',
    smoke.q($q$select (is_external and service_name = 'WS Smoke Werkstatt GmbH' and under_warranty
                      and work_warranty_until = current_date + 365
                      and labor_cost = 95.5 and invoice_number = 'RE-777' and status = 'done')::text
                 from public.repairs where id = smoke.id('RD')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.repair_stage_events
                    where repair_id = smoke.id('RD') and from_stage = 'done' and to_stage = 'done' and reason = 'edited'$q$) = '2');
  perform smoke.expect('done_money_edits_in_place: стоимость не числом — обычный отказ ввода', 'repair_invalid_payload',
    $q$select public.repair_update(smoke.id('RD'), '{"labor_cost": "viel"}')$q$);

  -- ── done_money_forbidden_keys ──
  -- Каждый ключ содержания по отдельности — «закрыт»; так же и вперемешку с разрешённым.
  v_edited := smoke.q($q$select count(*)::text from public.repair_stage_events
                          where repair_id = smoke.id('RD') and reason = 'edited'$q$);
  perform smoke.expect('done_money_forbidden_keys: occurred_on', 'repair_done_closed',
    format($q$select public.repair_update(smoke.id('RD'), '{"occurred_on": "%s"}')$q$, current_date - 3));
  perform smoke.expect('done_money_forbidden_keys: description', 'repair_done_closed',
    $q$select public.repair_update(smoke.id('RD'), '{"description": "WS Smoke umgeschrieben"}')$q$);
  perform smoke.expect('done_money_forbidden_keys: odometer', 'repair_done_closed',
    $q$select public.repair_update(smoke.id('RD'), '{"odometer": 45350}')$q$);
  perform smoke.expect('done_money_forbidden_keys: reset_item_ids', 'repair_done_closed',
    $q$select public.repair_update(smoke.id('RD'), '{"reset_item_ids": []}')$q$);
  perform smoke.expect('done_money_forbidden_keys: reset_counter', 'repair_done_closed',
    $q$select public.repair_update(smoke.id('RD'), '{"reset_counter": false}')$q$);
  perform smoke.expect('done_money_forbidden_keys: comment', 'repair_done_closed',
    $q$select public.repair_update(smoke.id('RD'), '{"comment": "Nachtrag"}')$q$);
  perform smoke.expect('done_money_forbidden_keys: finished_odometer (ключ формы завершения)', 'repair_done_closed',
    $q$select public.repair_update(smoke.id('RD'), '{"finished_odometer": 45450}')$q$);
  perform smoke.expect('done_money_forbidden_keys: cause', 'repair_done_closed',
    $q$select public.repair_update(smoke.id('RD'), '{"cause": "accident"}')$q$);
  perform smoke.expect('done_money_forbidden_keys: смешанный payload — стоимость и комментарий', 'repair_done_closed',
    $q$select public.repair_update(smoke.id('RD'), '{"labor_cost": 300, "comment": "Nachtrag"}')$q$);
  perform smoke.expect('done_money_forbidden_keys: смешанный payload — счёт и снятая галочка', 'repair_done_closed',
    $q$select public.repair_update(smoke.id('RD'), '{"invoice_number": "RE-778", "reset_item_ids": []}')$q$);
  perform smoke.ok('done_money_forbidden_keys: отказы ничего не изменили — стоимость, счёт, содержание, галочка, счётчик и журнал прежние',
    smoke.q($q$select (labor_cost = 95.5 and invoice_number = 'RE-777' and comment = '' and cause = 'breakdown'
                      and description = 'WS Smoke Rechnung später' and occurred_on = current_date - 1
                      and odometer = 45300 and finished_odometer = 45400 and counter_before = 30000)::text
                 from public.repairs where id = smoke.id('RD')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.repair_service_resets where repair_id = smoke.id('RD') and reverted_at is null$q$) = '1'
    and smoke.q($q$select last_service_odometer::text from public.vehicles where id = smoke.id('Z1')$q$) = '45400'
    and smoke.q($q$select count(*)::text from public.repair_stage_events
                    where repair_id = smoke.id('RD') and reason = 'edited'$q$) = v_edited);

  -- ── done_money_rights ──
  -- Правка денег — та же запись в ремонт: «только просмотр» и чужая фирма её не получают.
  perform smoke.as_user('V');
  perform smoke.expect('done_money_rights: V («Мастерская: только просмотр») стоимость не правит', 'repair_no_access',
    $q$select public.repair_update(smoke.id('RD'), '{"labor_cost": 1}')$q$);
  perform smoke.expect('done_money_rights: V цену запчасти не вносит', 'repair_no_access',
    $q$select public.repair_set_part_price(smoke.id('PD2'), 1)$q$);
  perform smoke.as_user('X');
  perform smoke.expect('done_money_rights: X (чужая фирма) счёт не правит', 'repair_no_access',
    $q$select public.repair_update(smoke.id('RD'), '{"invoice_number": "FREMD-1"}')$q$);
  perform smoke.expect('done_money_rights: X цену запчасти не вносит', 'repair_no_access',
    $q$select public.repair_set_part_price(smoke.id('PD2'), 1)$q$);
  perform smoke.as_user('N');
  perform smoke.expect('done_money_rights: N (без «Мастерской») стоимость не правит', 'repair_no_access',
    $q$select public.repair_update(smoke.id('RD'), '{"labor_cost": 1}')$q$);
  perform smoke.as_user('F');
  perform smoke.expect('done_money_rights: F (только «Автопарк») цену запчасти не вносит', 'repair_no_access',
    $q$select public.repair_set_part_price(smoke.id('PD2'), 1)$q$);
  perform smoke.as_user('M');
  perform smoke.ok('done_money_rights: отказы ничего не оставили — стоимость, счёт, цена запчасти и журнал прежние',
    smoke.q($q$select (labor_cost = 95.5 and invoice_number = 'RE-777')::text from public.repairs where id = smoke.id('RD')$q$) = 'true'
    and smoke.q($q$select (unit_price = 0 and not price_known)::text from public.repair_parts where id = smoke.id('PD2')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.repair_stage_events
                    where repair_id = smoke.id('RD') and reason = 'edited'$q$) = v_edited);

  -- ── done_money_part_price ──
  perform smoke.expect('done_money_part_price: цена без значения — отказ ввода', 'repair_invalid_payload',
    $q$select public.repair_set_part_price(smoke.id('PD2'), null)$q$);
  perform smoke.expect('done_money_part_price: у запчасти с известной ценой цену не меняют', 'repair_price_already_known',
    $q$select public.repair_set_part_price(smoke.id('PD1'), 6)$q$);
  perform public.repair_set_part_price(smoke.id('PD2'), 7.5);
  perform smoke.ok('done_money_part_price: «цена неизвестна» у завершённого ремонта получила цену; количество, склад и статус ремонта прежние',
    smoke.q($q$select (unit_price = 7.50 and price_known and quantity = 1 and removed_at is null)::text
                 from public.repair_parts where id = smoke.id('PD2')$q$) = 'true'
    and smoke.q($q$select (unit_price = 5 and price_known)::text from public.repair_parts where id = smoke.id('PD1')$q$) = 'true'
    and smoke.q($q$select status::text from public.repairs where id = smoke.id('RD')$q$) = 'done'
    and smoke.q($q$select count(*)::text from public.workshop_movements where repair_part_id = smoke.id('PD2')$q$) = '1');
  perform smoke.ok('done_money_part_price: внесённая цена оставила в журнале этапов свою строку done → done «edited»',
    smoke.q($q$select count(*)::text from public.repair_stage_events
                where repair_id = smoke.id('RD') and from_stage = 'done' and to_stage = 'done'
                  and reason = 'edited' and actor_id = smoke.id('M')$q$) = (v_edited::int + 1)::text);
  perform smoke.expect('done_money_part_price: второй раз цену не внести', 'repair_price_already_known',
    $q$select public.repair_set_part_price(smoke.id('PD2'), 9)$q$);
  perform smoke.ok('done_money_part_price: отказ цену не тронул и строки в журнал не добавил',
    smoke.q($q$select (unit_price = 7.50 and price_known)::text from public.repair_parts where id = smoke.id('PD2')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.repair_stage_events
                    where repair_id = smoke.id('RD') and reason = 'edited'$q$) = (v_edited::int + 1)::text);

  -- ── done_money_parts_closed ──
  -- Правка денег ремонт не открывает: состав запчастей по-прежнему закрыт.
  perform smoke.expect('done_money_parts_closed: запчасть со склада в завершённый ремонт', 'repair_done_closed',
    $q$select public.repair_add_stock_part(smoke.id('RD'), smoke.id('IC'), 1)$q$);
  perform smoke.expect('done_money_parts_closed: разовая покупка в завершённый ремонт', 'repair_done_closed',
    $q$select public.repair_add_one_off_part(smoke.id('RD'), 'WS Smoke Nachkauf', 1, 'pcs', 2, '')$q$);
  perform smoke.expect('done_money_parts_closed: убрать запчасть из завершённого ремонта', 'repair_done_closed',
    $q$select public.repair_remove_part(smoke.id('PD1'))$q$);
  perform smoke.expect('done_money_parts_closed: убрать запчасть, которой только что внесли цену', 'repair_done_closed',
    $q$select public.repair_remove_part(smoke.id('PD2'))$q$);
  perform smoke.ok('done_money_parts_closed: отказы ничего не оставили — две живые запчасти, движений склада не прибавилось',
    smoke.q($q$select (count(*) = 2 and count(*) filter (where removed_at is null) = 2)::text
                 from public.repair_parts where repair_id = smoke.id('RD')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.workshop_movements m
                     join public.repair_parts rp on rp.id = m.repair_part_id
                    where rp.repair_id = smoke.id('RD')$q$) = '2');
end $$;

-- ═══ 253/248. done_money_step_back_keeps_odometer ═══════════════════════════
-- Шаг назад обнуляет finished_odometer (ремонт снова открыт), но запоминает его в
-- last_finished_odometer — форме повторного завершения нужен прежний итог, а не пробег
-- начала ремонта. Завершение подсказку не трогает; следующий шаг назад её обновляет.
do $$
declare v jsonb;
begin
  perform smoke.as_user('M');
  v := public.repair_set_stage(smoke.id('RD'), 'in_progress', '{}');
  perform smoke.ok('done_money_step_back_keeps_odometer: шаг назад — итоговый пробег обнулён, прежний (45 400) сохранён; деньги и бумаги на месте',
    v = '{"not_reverted": []}'::jsonb
    and smoke.q($q$select (status = 'in_progress' and finished_odometer is null and finished_odometer_entry_id is null
                          and last_finished_odometer = 45400 and odometer = 45300
                          and labor_cost = 95.5 and invoice_number = 'RE-777')::text
                     from public.repairs where id = smoke.id('RD')$q$) = 'true'
    and smoke.odo('Z1') = 45300);
  perform public.repair_set_stage(smoke.id('RD'), 'done', '{"finished_odometer": 45650}');
  perform smoke.ok('done_money_step_back_keeps_odometer: новое завершение пишет новый итог, подсказка остаётся прежней до следующего шага назад',
    smoke.q($q$select (status = 'done' and finished_odometer = 45650 and last_finished_odometer = 45400)::text
                 from public.repairs where id = smoke.id('RD')$q$) = 'true'
    and smoke.odo('Z1') = 45650);
  perform public.repair_set_stage(smoke.id('RD'), 'in_progress', '{}');
  perform smoke.ok('done_money_step_back_keeps_odometer: повторный шаг назад обновил подсказку — 45 650',
    smoke.q($q$select (status = 'in_progress' and finished_odometer is null and last_finished_odometer = 45650)::text
                 from public.repairs where id = smoke.id('RD')$q$) = 'true'
    and smoke.odo('Z1') = 45300);
  -- Клиент подсказку сам не пишет: запись в repairs закрыта (247), путь один — шаг назад.
  perform smoke.ok('done_money_step_back_keeps_odometer: прямой UPDATE подсказки клиенту закрыт',
    not has_column_privilege('authenticated', 'public.repairs', 'last_finished_odometer', 'UPDATE'));
  perform public.repair_set_stage(smoke.id('RD'), 'done', '{"finished_odometer": 45650}');
  perform smoke.ok('done_money_step_back_keeps_odometer: ремонт завершён заново, машина «На базе»; правки денег пережили шаги назад, строки «edited» в журнале остались',
    smoke.vstatus('Z1') = 'at_base'
    and smoke.q($q$select (status = 'done' and finished_odometer = 45650 and last_finished_odometer = 45650
                          and labor_cost = 95.5 and invoice_number = 'RE-777')::text
                     from public.repairs where id = smoke.id('RD')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.repair_stage_events
                    where repair_id = smoke.id('RD') and from_stage = 'done' and to_stage = 'done' and reason = 'edited'$q$) = '3'
    and smoke.q($q$select count(*)::text from public.repair_stage_events
                    where repair_id = smoke.id('RD') and from_stage = 'done' and to_stage = 'in_progress'$q$) = '2');
end $$;

-- ═══ 253. done_is_closed_recorded_edits_in_place ════════════════════════════
-- Записанная работа шага назад не имеет (в «В работе» она не была), поэтому правится на
-- месте, как до 253: галочки регламента откатываются по одной, дата работы двигает точку,
-- каждая правка полей пишет в журнал done → done «edited». Сюда переехали проверки
-- правки завершённого из done_resets_points_and_counter (248).
do $$
declare
  v jsonb;
  v_bal numeric;
begin
  perform smoke.as_user('M');
  v_bal := smoke.balance('IC');
  perform smoke.run('RQ', format($q$select public.repair_record_done(smoke.id('Z2'), %L::jsonb)$q$,
    jsonb_build_object('occurred_on', current_date - 1, 'odometer', 60500, 'description', 'WS Smoke Nachtrag',
      'labor_cost', 50, 'reset_counter', true,
      'reset_item_ids', jsonb_build_array(smoke.id('SP1'), smoke.id('SP2')),
      'parts', jsonb_build_array(
        jsonb_build_object('source', 'stock', 'item_id', smoke.id('IC'), 'quantity', 1),
        jsonb_build_object('source', 'stock', 'item_id', smoke.id('IN'), 'quantity', 1)))));
  perform smoke.put('PQ1', smoke.q($q$select id::text from public.repair_parts where repair_id = smoke.id('RQ') and item_id = smoke.id('IC')$q$)::uuid);
  perform smoke.put('PQ2', smoke.q($q$select id::text from public.repair_parts where repair_id = smoke.id('RQ') and item_id = smoke.id('IN')$q$)::uuid);
  perform smoke.ok('done_is_closed_recorded_edits_in_place: сцена — работа записана завершённой: обе точки от неё, счётчик ТО 60 500, прежний сохранён',
    smoke.q($q$select (kind = 'recorded' and status = 'done' and counter_before = 50000)::text from public.repairs where id = smoke.id('RQ')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.vehicle_service_points
                    where vehicle_id = smoke.id('Z2') and item_id in (smoke.id('SP1'), smoke.id('SP2'))
                      and last_done_odometer = 60500 and last_done_on = current_date - 1
                      and set_by_repair_id = smoke.id('RQ')$q$) = '2'
    and smoke.q($q$select last_service_odometer::text from public.vehicles where id = smoke.id('Z2')$q$) = '60500'
    and smoke.balance('IC') = v_bal - 1);

  -- Правка на месте: сняли галочку «Bremsen» и «Общее ТО», поправили стоимость.
  v := public.repair_update(smoke.id('RQ'),
         jsonb_build_object('labor_cost', 200, 'reset_counter', false, 'reset_item_ids', jsonb_build_array(smoke.id('SP1'))));
  perform smoke.ok('done_is_closed_recorded_edits_in_place: снятая галочка вернула «Bremsen» к 40 000, счётчик — к 50 000; «Ölwechsel» стоит',
    v = '{"not_reverted": []}'::jsonb
    and smoke.q($q$select (last_done_odometer = 40000 and last_done_on = current_date - 100 and set_by_repair_id is null)::text
                     from public.vehicle_service_points
                    where vehicle_id = smoke.id('Z2') and item_id = smoke.id('SP2')$q$) = 'true'
    and smoke.q($q$select (last_done_odometer = 60500 and set_by_repair_id = smoke.id('RQ'))::text
                     from public.vehicle_service_points
                    where vehicle_id = smoke.id('Z2') and item_id = smoke.id('SP1')$q$) = 'true'
    and smoke.q($q$select last_service_odometer::text from public.vehicles where id = smoke.id('Z2')$q$) = '50000'
    and smoke.q($q$select (status = 'done' and labor_cost = 200 and counter_before is null)::text from public.repairs where id = smoke.id('RQ')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.repair_service_resets where repair_id = smoke.id('RQ') and reverted_at is null$q$) = '1');
  -- Поправили дату работы: точка, стоящая от записи, едет за ней.
  perform public.repair_update(smoke.id('RQ'), jsonb_build_object('occurred_on', current_date - 2, 'description', 'WS Smoke Nachtrag neu'));
  perform smoke.ok('done_is_closed_recorded_edits_in_place: смена даты работы сдвигает точку этой записи, суть поправлена',
    smoke.q($q$select last_done_on::text from public.vehicle_service_points
                where vehicle_id = smoke.id('Z2') and item_id = smoke.id('SP1')$q$) = (current_date - 2)::text
    and smoke.q($q$select description from public.repairs where id = smoke.id('RQ')$q$) = 'WS Smoke Nachtrag neu');
  perform smoke.expect('done_is_closed_recorded_edits_in_place: пробег у завершённой записи не правится', 'repair_wrong_stage',
    $q$select public.repair_update(smoke.id('RQ'), '{"odometer": 60700}')$q$);
  perform smoke.expect('done_is_closed_recorded_edits_in_place: неизвестный ключ', 'repair_invalid_payload',
    $q$select public.repair_update(smoke.id('RQ'), '{"labour": 1}')$q$);
  perform smoke.expect('done_is_closed_recorded_edits_in_place: дата работы в будущем', 'repair_invalid_payload',
    format($q$select public.repair_update(smoke.id('RQ'), '{"occurred_on": "%s"}')$q$, current_date + 2));
  -- Вернули обе галочки и «Общее ТО».
  perform public.repair_update(smoke.id('RQ'),
    jsonb_build_object('reset_counter', true, 'reset_item_ids', jsonb_build_array(smoke.id('SP1'), smoke.id('SP2'))));
  perform smoke.ok('done_is_closed_recorded_edits_in_place: возвращённые галочки снова ставят точку «Bremsen» и счётчик от записи',
    smoke.q($q$select (last_done_odometer = 60500 and last_done_on = current_date - 2 and set_by_repair_id = smoke.id('RQ'))::text
                 from public.vehicle_service_points
                where vehicle_id = smoke.id('Z2') and item_id = smoke.id('SP2')$q$) = 'true'
    and smoke.q($q$select last_service_odometer::text from public.vehicles where id = smoke.id('Z2')$q$) = '60500');
  perform smoke.ok('done_is_closed_recorded_edits_in_place: каждая правка оставила строку журнала done → done «edited» (отказы — нет)',
    smoke.q($q$select count(*)::text from public.repair_stage_events
                where repair_id = smoke.id('RQ') and from_stage = 'done' and to_stage = 'done'
                  and reason = 'edited' and actor_id = smoke.id('M')$q$) = '3');

  -- Запчасти записанной работы — тоже на месте: добавить, убрать, внести цену.
  perform smoke.run('PQ3', $q$select public.repair_add_stock_part(smoke.id('RQ'), smoke.id('IC'), 1)$q$);
  perform smoke.run('PQ4', $q$select public.repair_add_one_off_part(smoke.id('RQ'), 'WS Smoke Schlauch', 1, 'pcs', 3, '')$q$);
  perform public.repair_remove_part(smoke.id('PQ1'));
  perform public.repair_set_part_price(smoke.id('PQ2'), 4.5);
  perform smoke.ok('done_is_closed_recorded_edits_in_place: все четыре действия с запчастями у записанной работы проходят',
    smoke.q($q$select (count(*) = 4 and count(*) filter (where removed_at is null) = 3)::text
                 from public.repair_parts where repair_id = smoke.id('RQ')$q$) = 'true'
    and smoke.q($q$select (unit_price = 4.50 and price_known)::text from public.repair_parts where id = smoke.id('PQ2')$q$) = 'true'
    and smoke.q($q$select (removed_at is not null)::text from public.repair_parts where id = smoke.id('PQ1')$q$) = 'true'
    and smoke.balance('IC') = v_bal - 1
    and smoke.q($q$select status::text from public.repairs where id = smoke.id('RQ')$q$) = 'done');
  perform smoke.expect('done_is_closed_recorded_edits_in_place: шага назад у записанной работы по-прежнему нет', 'repair_recorded_no_step_back',
    $q$select public.repair_set_stage(smoke.id('RQ'), 'in_progress', '{}')$q$);
end $$;
reset role;

-- ═══ 253. Схема ═════════════════════════════════════════════════════════════
do $$
begin
  perform smoke.ok('schema_253: код repair_done_closed знают четыре функции — правка и три функции запчастей',
    (select count(*) = 4
       from pg_proc p
      where p.pronamespace = 'public'::regnamespace
        and p.proname in ('repair_update', 'repair_add_stock_part', 'repair_add_one_off_part',
                          'repair_remove_part')
        and p.prosrc like '%repair_done_closed%'));
  perform smoke.ok('schema_253: цена запчасти кода не знает — у завершённого она вносится; правка знает и «закрыт», и ключи денег',
    (select p.prosrc not like '%repair_done_closed%' and p.prosrc like '%repair_log_stage%' from pg_proc p
      where p.oid = 'public.repair_set_part_price(uuid, numeric)'::regprocedure)
    and (select p.prosrc like '%''invoice_number''%' and p.prosrc like '%''labor_cost''%'
            and p.prosrc like '%repair_done_closed%' from pg_proc p
          where p.oid = 'public.repair_update(uuid, jsonb)'::regprocedure));
  perform smoke.ok('schema_253: все пять функций остались security definer с search_path, вошедшему открыты, анониму — нет',
    (select count(*) = 5 and bool_and(p.prosecdef and 'search_path=public' = any(p.proconfig)
                                      and has_function_privilege('authenticated', p.oid, 'EXECUTE')
                                      and not has_function_privilege('anon', p.oid, 'EXECUTE'))
       from pg_proc p
      where p.pronamespace = 'public'::regnamespace
        and p.proname in ('repair_update', 'repair_add_stock_part', 'repair_add_one_off_part',
                          'repair_remove_part', 'repair_set_part_price')));
  perform smoke.ok('schema_253: repairs.last_finished_odometer — integer, nullable, с проверкой «не меньше нуля»',
    (select c.data_type = 'integer' and c.is_nullable = 'YES' from information_schema.columns c
      where c.table_schema = 'public' and c.table_name = 'repairs' and c.column_name = 'last_finished_odometer')
    and exists (select 1 from pg_constraint k
                 where k.conrelid = 'public.repairs'::regclass and k.conname = 'repairs_last_finished_odometer_check'));
  perform smoke.ok('schema_253: шаг назад пишет last_finished_odometer',
    (select p.prosrc like '%last_finished_odometer = coalesce(finished_odometer, last_finished_odometer)%' from pg_proc p
      where p.oid = 'public.repair_set_stage(uuid, public.repair_stage, jsonb)'::regprocedure));
  perform smoke.ok('schema_253: шаг назад кода не знает — он и есть путь правки',
    (select p.prosrc not like '%repair_done_closed%' from pg_proc p
      where p.oid = 'public.repair_set_stage(uuid, public.repair_stage, jsonb)'::regprocedure));
end $$;

-- ═══════════════════════════════════════════════════════════════════════════
-- ═══ 252. Закупки: поставщик, вид прихода, сторно ═══════════════════════════
-- ═══════════════════════════════════════════════════════════════════════════
-- Секции: purchase_shape_checks, purchase_reversal_must_match, purchase_reversal_needs_reason,
-- purchase_reversal_foreign_denied, purchase_reversal_cancels_receipt, purchase_reversal_once,
-- purchase_last_price_skips_reversed, purchase_adjustment_gives_price,
-- purchase_ai_stock_last_price, schema_252.
-- Сцена 252: позиции заводит и приходует сам мастер M (политика 247), X — приход в своей
-- фирме; машина Z3 (Nord) с ремонтом «в работе» — для «последней цены».
select smoke.put('Z3',   'a2520000-0000-4000-8000-000000000001'),
       smoke.put('IP1',  'a2520000-0000-4000-8000-000000000011'),
       smoke.put('IP2',  'a2520000-0000-4000-8000-000000000012'),
       smoke.put('IP3',  'a2520000-0000-4000-8000-000000000013'),
       smoke.put('IP4',  'a2520000-0000-4000-8000-000000000014'),
       smoke.put('IP5',  'a2520000-0000-4000-8000-000000000015'),
       smoke.put('MP1',  'a2520000-0000-4000-8000-000000000021'),
       smoke.put('MP2A', 'a2520000-0000-4000-8000-000000000022'),
       smoke.put('MP2B', 'a2520000-0000-4000-8000-000000000023'),
       smoke.put('MP3',  'a2520000-0000-4000-8000-000000000024'),
       smoke.put('MP4',  'a2520000-0000-4000-8000-000000000025'),
       smoke.put('MP5',  'a2520000-0000-4000-8000-000000000026'),
       smoke.put('MP5O', 'a2520000-0000-4000-8000-000000000027'),
       smoke.put('MPX',  'a2520000-0000-4000-8000-000000000028'),
       smoke.put('MS1',  'a2520000-0000-4000-8000-000000000031') \g /dev/null

insert into public.vehicles (id, organization_id, fleet_number, plate_number, make, model, year, status, current_odometer, last_service_odometer)
values (smoke.id('Z3'), smoke.id('HN'), 'WS-252A', 'WS-SM 41', 'FORD', 'Transit', 2020, 'at_base', 15000, 0);

set local role authenticated;

-- ═══ 252. purchase_shape_checks ═════════════════════════════════════════════
-- Поставщик и «не закупка» — свойства прихода без ремонта; сторно — только списание.
do $$
begin
  perform smoke.as_user('M');
  insert into public.workshop_items (id, company_id, name, unit)
  values (smoke.id('IP1'), smoke.id('H'), 'WS Smoke Kauf Filter', 'pcs'),
         (smoke.id('IP2'), smoke.id('H'), 'WS Smoke Kauf Bremsscheibe', 'pcs'),
         (smoke.id('IP3'), smoke.id('H'), 'WS Smoke Kauf Wischer', 'pcs'),
         (smoke.id('IP4'), smoke.id('H'), 'WS Smoke Kauf Altbestand', 'pcs'),
         (smoke.id('IP5'), smoke.id('H'), 'WS Smoke Kauf Schrott', 'pcs');
  perform smoke.ok('purchase_shape_checks: приход с поставщиком проходит',
    smoke.affected($q$insert into public.workshop_movements (id, company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by, supplier)
       values (smoke.id('MP1'), smoke.id('H'), smoke.id('IP1'), 'in', 4, 10, current_date, smoke.id('M'), 'WS Teile GmbH')$q$) = 1);
  perform smoke.ok('purchase_shape_checks: поставщик записан; умолчания — без поставщика, закупка, не сторно',
    (select supplier = 'WS Teile GmbH' and not is_adjustment and reverses_id is null
           from public.workshop_movements where id = smoke.id('MP1'))
    and (select supplier = '' and not is_adjustment and reverses_id is null
           from public.workshop_movements where id = smoke.id('MV1')));

  perform smoke.expect('purchase_shape_checks: поставщик у расхода',
    'new row for relation "workshop_movements" violates check constraint "workshop_movements_supplier_check"',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, reason, supplier)
       values (smoke.id('H'), smoke.id('IP1'), 'out', 1, current_date, smoke.id('M'), 'Bruch', 'WS Teile GmbH')$q$);
  perform smoke.expect('purchase_shape_checks: поставщик длиннее 120 знаков',
    'new row for relation "workshop_movements" violates check constraint "workshop_movements_supplier_check"',
    format($q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, supplier)
       values (smoke.id('H'), smoke.id('IP1'), 'in', 1, current_date, smoke.id('M'), '%s')$q$, repeat('x', 121)));
  perform smoke.expect('purchase_shape_checks: «не закупка» у расхода',
    'new row for relation "workshop_movements" violates check constraint "workshop_movements_adjustment_check"',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, reason, is_adjustment)
       values (smoke.id('H'), smoke.id('IP1'), 'out', 1, current_date, smoke.id('M'), 'Bruch', true)$q$);
  -- Страж сторно стоит раньше CHECK: до него доходит только «приход» с верной целью.
  perform smoke.expect('purchase_shape_checks: reverses_id у прихода',
    'new row for relation "workshop_movements" violates check constraint "workshop_movements_reversal_check"',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, reverses_id)
       values (smoke.id('H'), smoke.id('IP1'), 'in', 4, current_date, smoke.id('M'), smoke.id('MP1'))$q$);
  perform smoke.ok('purchase_shape_checks: отказы ничего не оставили — у позиции одно движение, остаток 4',
    (select count(*) from public.workshop_movements where item_id = smoke.id('IP1')) = 1
    and smoke.balance('IP1') = 4);
end $$;

-- ═══ 252. purchase_reversal_must_match / purchase_reversal_needs_reason ═════
-- Сторно отменяет приход без ремонта той же фирмы и позиции тем же количеством.
do $$
declare v_return uuid;
begin
  perform smoke.as_user('X');
  insert into public.workshop_movements (id, company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by)
  values (smoke.id('MPX'), smoke.id('FR'), smoke.id('IX'), 'in', 4, 10, current_date, smoke.id('X'));

  perform smoke.as_user('M');
  insert into public.workshop_movements (id, company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by)
  values (smoke.id('MP5'), smoke.id('H'), smoke.id('IP5'), 'in', 2, 1, current_date, smoke.id('M'));
  insert into public.workshop_movements (id, company_id, item_id, kind, quantity, occurred_on, recorded_by, reason)
  values (smoke.id('MP5O'), smoke.id('H'), smoke.id('IP5'), 'out', 2, current_date, smoke.id('M'), 'Verschrottet');
  -- Возврат из ремонта — приход с repair_part_id (PC1 убрали в done_is_closed_step_back_reopens).
  v_return := smoke.q($q$select id::text from public.workshop_movements
                          where repair_part_id = smoke.id('PC1') and kind = 'in'$q$)::uuid;
  perform smoke.put('MRET', v_return);

  perform smoke.expect('purchase_reversal_must_match: другое количество', 'workshop_reversal_invalid',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, reason, reverses_id)
       values (smoke.id('H'), smoke.id('IP1'), 'out', 3, current_date, smoke.id('M'), 'Falsch gebucht', smoke.id('MP1'))$q$);
  perform smoke.expect('purchase_reversal_must_match: другая позиция', 'workshop_reversal_invalid',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, reason, reverses_id)
       values (smoke.id('H'), smoke.id('IP2'), 'out', 4, current_date, smoke.id('M'), 'Falsch gebucht', smoke.id('MP1'))$q$);
  perform smoke.expect('purchase_reversal_must_match: приход чужой фирмы', 'workshop_reversal_invalid',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, reason, reverses_id)
       values (smoke.id('H'), smoke.id('IP1'), 'out', 4, current_date, smoke.id('M'), 'Falsch gebucht', smoke.id('MPX'))$q$);
  perform smoke.expect('purchase_reversal_must_match: возврат из ремонта (приход с repair_part_id)', 'workshop_reversal_invalid',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, reason, reverses_id)
       values (smoke.id('H'), smoke.id('IC'), 'out', 1, current_date, smoke.id('M'), 'Falsch gebucht', smoke.id('MRET'))$q$);
  perform smoke.expect('purchase_reversal_must_match: расход', 'workshop_reversal_invalid',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, reason, reverses_id)
       values (smoke.id('H'), smoke.id('IP5'), 'out', 2, current_date, smoke.id('M'), 'Falsch gebucht', smoke.id('MP5O'))$q$);
  perform smoke.expect('purchase_reversal_must_match: несуществующее движение', 'workshop_reversal_invalid',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, reason, reverses_id)
       values (smoke.id('H'), smoke.id('IP1'), 'out', 4, current_date, smoke.id('M'), 'Falsch gebucht', gen_random_uuid())$q$);
  perform smoke.expect('purchase_reversal_must_match: приход с reverses_id на расход — страж раньше CHECK', 'workshop_reversal_invalid',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, reverses_id)
       values (smoke.id('H'), smoke.id('IP5'), 'in', 2, current_date, smoke.id('M'), smoke.id('MP5O'))$q$);

  perform smoke.expect('purchase_reversal_needs_reason: сторно без причины',
    'new row for relation "workshop_movements" violates check constraint "workshop_movements_free_out_reason_check"',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, reverses_id)
       values (smoke.id('H'), smoke.id('IP1'), 'out', 4, current_date, smoke.id('M'), smoke.id('MP1'))$q$);
  perform smoke.expect('purchase_reversal_needs_reason: причина из пробелов',
    'new row for relation "workshop_movements" violates check constraint "workshop_movements_free_out_reason_check"',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, reason, reverses_id)
       values (smoke.id('H'), smoke.id('IP1'), 'out', 4, current_date, smoke.id('M'), '  ', smoke.id('MP1'))$q$);
  perform smoke.ok('purchase_reversal_must_match: отказы ничего не оставили — сторно в журнале фирмы нет, остатки прежние',
    smoke.q($q$select count(*)::text from public.workshop_movements where reverses_id is not null and company_id = smoke.id('H')$q$) = '0'
    and smoke.balance('IP1') = 4 and smoke.balance('IP5') = 0);
end $$;

-- ═══ 252. purchase_reversal_foreign_denied ══════════════════════════════════
-- Отменить приход может только тот, кто ведёт склад этой фирмы.
do $$
begin
  perform smoke.as_user('X');
  perform smoke.expect('purchase_reversal_foreign_denied: X (мастер чужой фирмы) сторнирует приход WS Smoke в её журнале',
    'new row violates row-level security policy for table "workshop_movements"',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, reason, reverses_id)
       values (smoke.id('H'), smoke.id('IP1'), 'out', 4, current_date, smoke.id('X'), 'Fremd', smoke.id('MP1'))$q$);
  perform smoke.expect('purchase_reversal_foreign_denied: X сторнирует приход WS Smoke из своего журнала', 'workshop_reversal_invalid',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, reason, reverses_id)
       values (smoke.id('FR'), smoke.id('IX'), 'out', 4, current_date, smoke.id('X'), 'Fremd', smoke.id('MP1'))$q$);
  perform smoke.as_user('V');
  perform smoke.expect('purchase_reversal_foreign_denied: V («Мастерская: только просмотр»)',
    'new row violates row-level security policy for table "workshop_movements"',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, reason, reverses_id)
       values (smoke.id('H'), smoke.id('IP1'), 'out', 4, current_date, smoke.id('V'), 'Nur Ansicht', smoke.id('MP1'))$q$);
  perform smoke.as_user('F');
  perform smoke.expect('purchase_reversal_foreign_denied: F (только «Автопарк»)',
    'new row violates row-level security policy for table "workshop_movements"',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, reason, reverses_id)
       values (smoke.id('H'), smoke.id('IP1'), 'out', 4, current_date, smoke.id('F'), 'Fuhrpark', smoke.id('MP1'))$q$);
  perform smoke.ok('purchase_reversal_foreign_denied: приход WS Smoke не отменён',
    smoke.q($q$select count(*)::text from public.workshop_movements where reverses_id = smoke.id('MP1')$q$) = '0'
    and smoke.balance('IP1') = 4);
end $$;

-- ═══ 252. purchase_reversal_cancels_receipt / purchase_reversal_once ════════
-- Сторно — списание со ссылкой на приход: журнал дописан, остаток сошёлся в ноль.
do $$
begin
  perform smoke.as_user('M');
  perform smoke.ok('purchase_reversal_cancels_receipt: мастер отменяет свой приход — та же позиция, то же количество, причина',
    smoke.affected($q$insert into public.workshop_movements (id, company_id, item_id, kind, quantity, occurred_on, recorded_by, reason, reverses_id)
       values (smoke.id('MS1'), smoke.id('H'), smoke.id('IP1'), 'out', 4, current_date, smoke.id('M'), 'Falsch gebucht', smoke.id('MP1'))$q$) = 1);
  perform smoke.ok('purchase_reversal_cancels_receipt: остаток позиции 0; приход на месте, сторно ссылается на него',
    smoke.balance('IP1') = 0
    and (select count(*) from public.workshop_movements where item_id = smoke.id('IP1')) = 2
    and (select kind = 'in' and quantity = 4 and supplier = 'WS Teile GmbH' and reverses_id is null
           from public.workshop_movements where id = smoke.id('MP1'))
    and (select kind = 'out' and quantity = 4 and reverses_id = smoke.id('MP1') and reason = 'Falsch gebucht'
                and repair_part_id is null and recorded_by = smoke.id('M')
           from public.workshop_movements where id = smoke.id('MS1')));

  perform smoke.expect('purchase_reversal_once: второе сторно того же прихода', 'workshop_already_reversed',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, reason, reverses_id)
       values (smoke.id('H'), smoke.id('IP1'), 'out', 4, current_date, smoke.id('M'), 'Noch einmal', smoke.id('MP1'))$q$);
  perform smoke.expect('purchase_reversal_once: сторно самого сторно (цель — расход)', 'workshop_reversal_invalid',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, reason, reverses_id)
       values (smoke.id('H'), smoke.id('IP1'), 'out', 4, current_date, smoke.id('M'), 'Zurück', smoke.id('MS1'))$q$);
  perform smoke.expect('purchase_reversal_once: сторно не правится — журнал только дописывается', 'permission denied for table workshop_movements',
    $q$update public.workshop_movements set reverses_id = null where id = smoke.id('MS1')$q$);
  perform smoke.expect('purchase_reversal_once: и не удаляется', 'permission denied for table workshop_movements',
    $q$delete from public.workshop_movements where id = smoke.id('MS1')$q$);
  perform smoke.ok('purchase_reversal_once: отказы ничего не оставили — сторно одно, остаток 0',
    (select count(*) from public.workshop_movements where reverses_id = smoke.id('MP1')) = 1
    and smoke.balance('IP1') = 0);
end $$;

-- ═══ 252. purchase_last_price_skips_reversed / purchase_adjustment_gives_price ══
-- 279: цену списания в ремонт даёт не «последняя цена», а партия, из которой взято (сначала
-- старые). Отменённая закупка цену не даёт: её партия закрыта, а строки ремонта, что брали из
-- неё, теряют цену до верной закупки. Вид прихода (закупка или остаток/корректировка) не важен.
-- Опечатка в цене (99) стоит в СТАРОЙ партии — иначе FIFO до неё не дошёл бы раньше отмены.
do $$
begin
  perform smoke.as_user('M');
  insert into public.workshop_movements (id, company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by, supplier)
  values (smoke.id('MP2A'), smoke.id('H'), smoke.id('IP2'), 'in', 5, 10, current_date - 1, smoke.id('M'), 'WS Teile GmbH');
  insert into public.workshop_movements (id, company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by, supplier)
  values (smoke.id('MP2B'), smoke.id('H'), smoke.id('IP2'), 'in', 5, 99, current_date - 10, smoke.id('M'), 'WS Tippfehler AG');
  insert into public.workshop_movements (id, company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by)
  values (smoke.id('MP3'), smoke.id('H'), smoke.id('IP3'), 'in', 2, 7, current_date - 3, smoke.id('M'));
  insert into public.workshop_movements (id, company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by, is_adjustment)
  values (smoke.id('MP4'), smoke.id('H'), smoke.id('IP4'), 'in', 3, 6.5, current_date - 5, smoke.id('M'), true);

  perform smoke.run('RP', $q$select public.repair_create(smoke.id('Z3'), 15000, 'WS Smoke Preisprobe', 'breakdown')$q$);
  perform public.repair_set_stage(smoke.id('RP'), 'in_progress', '{}');

  perform smoke.run('PP0', $q$select public.repair_add_stock_part(smoke.id('RP'), smoke.id('IP2'), 1)$q$);
  perform smoke.ok('purchase_last_price_skips_reversed: до отмены цену даёт старая партия — 99',
    smoke.q($q$select (unit_price = 99 and line_total = 99 and price_known)::text from public.repair_parts where id = smoke.id('PP0')$q$) = 'true');

  insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, reason, reverses_id)
  values (smoke.id('H'), smoke.id('IP2'), 'out', 5, current_date, smoke.id('M'), 'Preis vertippt', smoke.id('MP2B'));
  perform smoke.ok('purchase_last_price_skips_reversed: приход по 99 отменён — строка, что брала из него, потеряла цену (279)',
    smoke.q($q$select (unit_price = 0 and line_total = 0 and not price_known)::text from public.repair_parts where id = smoke.id('PP0')$q$) = 'true');
  perform smoke.run('PP1', $q$select public.repair_add_stock_part(smoke.id('RP'), smoke.id('IP2'), 1)$q$);
  -- Журнал расхода цену не несёт (279, п. 12): сумма и состав — в строке ремонта и разборах.
  perform smoke.ok('purchase_last_price_skips_reversed: приход по 99 отменён — списание в ремонт берёт партию по 10, а не 99',
    smoke.q($q$select (unit_price = 10 and line_total = 10 and price_known and source = 'stock')::text from public.repair_parts where id = smoke.id('PP1')$q$) = 'true'
    and smoke.q($q$select (unit_price is null)::text from public.workshop_movements
                    where repair_part_id = smoke.id('PP1') and kind = 'out'$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.workshop_lot_takes t
                    join public.workshop_movements o on o.id = t.movement_id
                    where o.repair_part_id = smoke.id('PP1') and t.lot_id = smoke.id('MP2A')
                      and t.direction = 'take' and t.quantity = 1$q$) = '1');
  -- Возврат из ремонта — приход с ценой, но партии он не создаёт и цену не даёт (правило 248).
  perform public.repair_remove_part(smoke.id('PP0'));
  perform smoke.run('PP2', $q$select public.repair_add_stock_part(smoke.id('RP'), smoke.id('IP2'), 1)$q$);
  perform smoke.ok('purchase_last_price_skips_reversed: возврат из ремонта по 99 партией не стал — списание снова по 10',
    smoke.q($q$select (unit_price = 10 and price_known)::text from public.repair_parts where id = smoke.id('PP2')$q$) = 'true');

  insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, reason, reverses_id)
  values (smoke.id('H'), smoke.id('IP3'), 'out', 2, current_date, smoke.id('M'), 'Falsche Position', smoke.id('MP3'));
  perform smoke.run('PP3', $q$select public.repair_add_stock_part(smoke.id('RP'), smoke.id('IP3'), 1)$q$);
  perform smoke.ok('purchase_last_price_skips_reversed: отменены все приходы с ценой — цена 0, «цена неизвестна»',
    smoke.q($q$select (unit_price = 0 and not price_known)::text from public.repair_parts where id = smoke.id('PP3')$q$) = 'true'
    and smoke.q($q$select (unit_price is null)::text from public.workshop_movements
                    where repair_part_id = smoke.id('PP3') and kind = 'out'$q$) = 'true');

  perform smoke.run('PP4', $q$select public.repair_add_stock_part(smoke.id('RP'), smoke.id('IP4'), 1)$q$);
  perform smoke.ok('purchase_adjustment_gives_price: приход «не закупка» с ценой цену списанию даёт — 6,50',
    (select is_adjustment from public.workshop_movements where id = smoke.id('MP4'))
    and smoke.q($q$select (unit_price = 6.50 and price_known)::text from public.repair_parts where id = smoke.id('PP4')$q$) = 'true');
end $$;

-- ═══ 252. purchase_ai_stock_last_price ══════════════════════════════════════
-- Витрина ассистента называет ту же «последнюю цену», что и списание в ремонт.
do $$
declare
  v jsonb;
  e jsonb;
begin
  perform smoke.as_user('M');
  v := smoke.ai('HS', $q$select name, stock, last_price, stock_value from ai.stock where name like 'WS Smoke Kauf%'$q$);
  select x into e from jsonb_array_elements(v) x where x ->> 'name' = 'WS Smoke Kauf Bremsscheibe';
  perform smoke.ok('purchase_ai_stock_last_price: отменённый приход по 99 цену не даёт — 10; остаток 5 − 2 = 3',
    (e ->> 'last_price')::numeric = 10 and (e ->> 'stock')::numeric = 3 and (e ->> 'stock_value')::numeric = 30);
  select x into e from jsonb_array_elements(v) x where x ->> 'name' = 'WS Smoke Kauf Wischer';
  perform smoke.ok('purchase_ai_stock_last_price: все приходы с ценой отменены — цены нет, оценка 0',
    e is not null and e ->> 'last_price' is null and (e ->> 'stock_value')::numeric = 0);
  select x into e from jsonb_array_elements(v) x where x ->> 'name' = 'WS Smoke Kauf Filter';
  perform smoke.ok('purchase_ai_stock_last_price: отменённый единственный приход — остаток 0, цены нет',
    (e ->> 'stock')::numeric = 0 and e ->> 'last_price' is null);
  select x into e from jsonb_array_elements(v) x where x ->> 'name' = 'WS Smoke Kauf Altbestand';
  perform smoke.ok('purchase_ai_stock_last_price: приход «не закупка» цену даёт — 6,50',
    (e ->> 'last_price')::numeric = 6.50 and (e ->> 'stock')::numeric = 2);
  -- Возврат из ремонта позже прихода: до 252 вью могла назвать его цену.
  v := smoke.ai('HS', $q$select last_price from ai.stock where name = 'WS Smoke Zündkerze'$q$);
  perform smoke.ok('purchase_ai_stock_last_price: возврат из ремонта цену витрине не даёт — цена прихода 5,00',
    (v -> 0 ->> 'last_price')::numeric = 5);
end $$;
reset role;

-- ═══ 252. Схема ═════════════════════════════════════════════════════════════
do $$
begin
  perform smoke.ok('schema_252: три колонки с умолчаниями, reverses_id — restrict на свой же журнал',
    (select count(*) = 3 from information_schema.columns
      where table_schema = 'public' and table_name = 'workshop_movements'
        and column_name in ('supplier', 'is_adjustment', 'reverses_id'))
    and exists (select 1 from pg_constraint c
                 where c.conrelid = 'public.workshop_movements'::regclass and c.contype = 'f'
                   and c.confrelid = 'public.workshop_movements'::regclass and c.confdeltype = 'r'));
  perform smoke.ok('schema_252: три CHECK, уникальный индекс сторно и страж-триггер стоят',
    (select count(*) = 3 from pg_constraint
      where conrelid = 'public.workshop_movements'::regclass
        and conname in ('workshop_movements_supplier_check', 'workshop_movements_adjustment_check',
                        'workshop_movements_reversal_check'))
    and exists (select 1 from pg_indexes
                 where schemaname = 'public' and indexname = 'workshop_movements_reverses_key' and indexdef like '%UNIQUE%')
    and exists (select 1 from pg_trigger where tgname = 'workshop_movement_reversal_integrity'
                   and tgrelid = 'public.workshop_movements'::regclass and not tgisinternal));
  perform smoke.ok('schema_252: страж и repair_part_put_stock клиенту не выданы; отменённое закрывает партию в разборе (279)',
    not has_function_privilege('authenticated', 'public.workshop_movement_reversal_integrity()', 'execute')
    and not has_function_privilege('anon', 'public.workshop_movement_reversal_integrity()', 'execute')
    and not has_function_privilege('authenticated', 'public.repair_part_put_stock(uuid, uuid, numeric)', 'execute')
    -- 279: «отменённое пропускается» живёт в разборе партий: отмена закрывает партию (return по
    -- разборам) и отвязывает списания; repair_part_put_stock цену больше не выбирает сам.
    and (select p.prosrc like '%reverses_id%' from pg_proc p
          where p.oid = 'public.workshop_lot_allocate(uuid)'::regprocedure)
    and (select p.prosrc like '%workshop_part_reprice%' and p.prosrc not like '%reverses_id%' from pg_proc p
          where p.oid = 'public.repair_part_put_stock(uuid, uuid, numeric)'::regprocedure)
    and not has_function_privilege('authenticated', 'public.workshop_lot_allocate(uuid)', 'execute'));
  perform smoke.ok('schema_252: ai.stock — права и security_barrier прежние',
    has_table_privilege('ai_reader', 'ai.stock', 'select')
    and not has_table_privilege('authenticated', 'ai.stock', 'select')
    and (select c.reloptions @> array['security_barrier=true'] from pg_class c
          where c.relnamespace = 'ai'::regnamespace and c.relname = 'stock'));
end $$;

-- ═══ 255. check_void / repair_vehicles_fleet_number / ai_views_barrier_all ══
-- Отмена ошибочной проверки UVV — строка-отмена со ссылкой voids_id; журнал только дописывается.
select smoke.put('EV',   'a2550000-0000-4000-8000-000000000001'),
       smoke.put('EV2',  'a2550000-0000-4000-8000-000000000002'),
       smoke.put('CV1',  'a2550000-0000-4000-8000-000000000011'),
       smoke.put('CV2',  'a2550000-0000-4000-8000-000000000012'),
       smoke.put('CV3',  'a2550000-0000-4000-8000-000000000013'),
       smoke.put('CVX',  'a2550000-0000-4000-8000-000000000014'),
       smoke.put('VD1',  'a2550000-0000-4000-8000-000000000021'),
       smoke.put('VD2',  'a2550000-0000-4000-8000-000000000022') \g /dev/null

set local role authenticated;

do $$
declare
  v_row jsonb;
begin
  perform smoke.as_user('M');
  insert into public.workshop_equipment (id, company_id, name, uvv_interval_months)
  values (smoke.id('EV'), smoke.id('H'), 'WS Smoke Storno Heber', 12),
         (smoke.id('EV2'), smoke.id('H'), 'WS Smoke Storno Kompressor', 12);
  insert into public.workshop_equipment_checks (id, company_id, equipment_id, checked_on, result, recorded_by)
  values (smoke.id('CV1'), smoke.id('H'), smoke.id('EV'), current_date - 500, 'passed', smoke.id('M'));
  insert into public.workshop_equipment_checks (id, company_id, equipment_id, checked_on, result, recorded_by)
  values (smoke.id('CV2'), smoke.id('H'), smoke.id('EV'), current_date - 10, 'passed', smoke.id('M'));
  insert into public.workshop_equipment_checks (id, company_id, equipment_id, checked_on, result, recorded_by)
  values (smoke.id('CV3'), smoke.id('H'), smoke.id('EV2'), current_date - 5, 'issues', smoke.id('M'));

  v_row := smoke.ai('HS', $q$select last_check, last_passed_check, days_to_uvv from ai.equipment where name = 'WS Smoke Storno Heber'$q$) -> 0;
  perform smoke.ok('check_void: до отмены срок — от свежей пройденной',
    (v_row ->> 'last_passed_check')::date = current_date - 10 and (v_row ->> 'days_to_uvv')::int > 300);

  perform smoke.expect('check_void: отмена без причины',
    'new row for relation "workshop_equipment_checks" violates check constraint "workshop_equipment_checks_void_check"',
    $q$insert into public.workshop_equipment_checks (company_id, equipment_id, checked_on, recorded_by, voids_id, note)
       values (smoke.id('H'), smoke.id('EV'), current_date, smoke.id('M'), smoke.id('CV2'), '  ')$q$);
  perform smoke.expect('check_void: отмена проверки другого предмета', 'workshop_check_void_invalid',
    $q$insert into public.workshop_equipment_checks (company_id, equipment_id, checked_on, recorded_by, voids_id, note)
       values (smoke.id('H'), smoke.id('EV2'), current_date, smoke.id('M'), smoke.id('CV2'), 'falsch')$q$);
  perform smoke.expect('check_void: отмена несуществующей проверки', 'workshop_check_void_invalid',
    $q$insert into public.workshop_equipment_checks (company_id, equipment_id, checked_on, recorded_by, voids_id, note)
       values (smoke.id('H'), smoke.id('EV'), current_date, smoke.id('M'), smoke.id('CVX'), 'falsch')$q$);

  perform smoke.as_user('V');
  perform smoke.expect('check_void: с правом «смотреть» отменить нельзя',
    'new row violates row-level security policy for table "workshop_equipment_checks"',
    $q$insert into public.workshop_equipment_checks (company_id, equipment_id, checked_on, recorded_by, voids_id, note)
       values (smoke.id('H'), smoke.id('EV'), current_date, smoke.id('V'), smoke.id('CV2'), 'falsch')$q$);
  perform smoke.as_user('X');
  perform smoke.expect('check_void: чужая фирма не отменяет нашу проверку своей строкой', 'workshop_check_void_invalid',
    $q$insert into public.workshop_equipment_checks (company_id, equipment_id, checked_on, recorded_by, voids_id, note)
       values (smoke.id('FR'), smoke.id('EX'), current_date, smoke.id('X'), smoke.id('CV2'), 'falsch')$q$);

  perform smoke.as_user('M');
  perform smoke.ok('check_void: отмена проходит',
    smoke.affected($q$insert into public.workshop_equipment_checks (id, company_id, equipment_id, checked_on, result, recorded_by, voids_id, note)
       values (smoke.id('VD1'), smoke.id('H'), smoke.id('EV'), current_date, 'issues', smoke.id('M'), smoke.id('CV2'), 'falscher Heber')$q$) = 1);
  perform smoke.ok('check_void: результат строки-отмены скопирован с цели',
    (select result = 'passed' from public.workshop_equipment_checks where id = smoke.id('VD1')));
  perform smoke.expect('check_void: вторая отмена той же проверки', 'workshop_check_already_voided',
    $q$insert into public.workshop_equipment_checks (company_id, equipment_id, checked_on, recorded_by, voids_id, note)
       values (smoke.id('H'), smoke.id('EV'), current_date, smoke.id('M'), smoke.id('CV2'), 'noch einmal')$q$);
  perform smoke.expect('check_void: отмену не отменяют', 'workshop_check_void_invalid',
    $q$insert into public.workshop_equipment_checks (company_id, equipment_id, checked_on, recorded_by, voids_id, note)
       values (smoke.id('H'), smoke.id('EV'), current_date, smoke.id('M'), smoke.id('VD1'), 'zurück')$q$);
  perform smoke.expect('check_void: журнал по-прежнему не правится', 'permission denied for table workshop_equipment_checks',
    $q$update public.workshop_equipment_checks set voids_id = null where id = smoke.id('VD1')$q$);

  v_row := smoke.ai('HS', $q$select last_check, last_passed_check, days_to_uvv, defect_open from ai.equipment where name = 'WS Smoke Storno Heber'$q$) -> 0;
  perform smoke.ok('check_void: после отмены ai.equipment считает от прежней пройденной — просрочено',
    (v_row ->> 'last_check')::date = current_date - 500
    and (v_row ->> 'last_passed_check')::date = current_date - 500
    and (v_row ->> 'days_to_uvv')::int < 0);

  -- Отмена единственной проверки (с замечаниями): дефект закрыт, срок — от дня заведения.
  perform smoke.ok('check_void: отмена единственной проверки',
    smoke.affected($q$insert into public.workshop_equipment_checks (id, company_id, equipment_id, checked_on, recorded_by, voids_id, note)
       values (smoke.id('VD2'), smoke.id('H'), smoke.id('EV2'), current_date, smoke.id('M'), smoke.id('CV3'), 'kein Mangel')$q$) = 1);
  v_row := smoke.ai('HS', $q$select last_check, defect_open, next_uvv from ai.equipment where name = 'WS Smoke Storno Kompressor'$q$) -> 0;
  perform smoke.ok('check_void: проверок как не было — нет дефекта, срок от дня заведения',
    v_row ->> 'last_check' is null and not (v_row ->> 'defect_open')::boolean and v_row ->> 'next_uvv' is not null);
end $$;

-- Служебная роль: пара «отмена — цель» не расходится и при UPDATE мимо клиента.
reset role;
do $$
begin
  perform smoke.expect('check_void: voids_id не меняется и служебной ролью', 'workshop_check_void_invalid',
    $q$update public.workshop_equipment_checks set voids_id = null where id = smoke.id('VD1')$q$);
  perform smoke.expect('check_void: отменённая проверка не переезжает на другой предмет', 'workshop_check_void_invalid',
    $q$update public.workshop_equipment_checks set equipment_id = smoke.id('EV2') where id = smoke.id('CV2')$q$);
  -- Самоссылка не мешает удалению предмета вместе с журналом.
  perform smoke.ok('check_void: предмет с отменённой проверкой удаляется каскадом',
    smoke.affected($q$delete from public.workshop_equipment where id = smoke.id('EV')$q$) = 1);
  perform smoke.ok('check_void: журнал предмета ушёл вместе с ним',
    not exists (select 1 from public.workshop_equipment_checks where equipment_id = smoke.id('EV')));
end $$;

set local role authenticated;
do $$
begin
  perform smoke.as_user('M');
  perform smoke.ok('repair_vehicles_fleet_number: функция отдаёт номер парка',
    (select count(*) > 0 and bool_and(v.fleet_number is not null) from public.workshop_repair_vehicles(smoke.id('H')) v)
    and exists (select 1 from public.workshop_repair_vehicles(smoke.id('H')) v
                 where v.plate = 'WS-SM 41' and btrim(v.fleet_number) <> ''));
  perform smoke.as_user('X');
  perform smoke.ok('repair_vehicles_fleet_number: чужой фирме — пусто',
    (select count(*) = 0 from public.workshop_repair_vehicles(smoke.id('H'))));
end $$;

reset role;
do $$
begin
  perform smoke.ok('ai_views_barrier_all: в схеме ai нет вью без security_barrier',
    (select count(*) = 0 from pg_class c
      where c.relnamespace = 'ai'::regnamespace and c.relkind = 'v'
        and not coalesce(c.reloptions, '{}') @> array['security_barrier=true']));
  perform smoke.ok('schema_255: колонка, CHECK, индекс и страж на месте; страж клиенту не выдан',
    exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'workshop_equipment_checks' and column_name = 'voids_id')
    and exists (select 1 from pg_constraint where conname = 'workshop_equipment_checks_void_check')
    and exists (select 1 from pg_indexes where indexname = 'workshop_equipment_checks_voids_key' and indexdef like '%UNIQUE%')
    and exists (select 1 from pg_trigger where tgname = 'workshop_equipment_check_void_integrity'
                   and tgrelid = 'public.workshop_equipment_checks'::regclass and not tgisinternal)
    and not has_function_privilege('authenticated', 'public.workshop_equipment_check_void_integrity()', 'execute')
    and has_table_privilege('ai_reader', 'ai.equipment', 'select')
    and not has_table_privilege('authenticated', 'ai.equipment', 'select'));
end $$;

-- ═══ 279. lots_fifo_consumption / lots_uncovered_filled_by_next_receipt ══════
-- Склад по партиям: расход берёт старую партию до конца, потом следующую; цена строки ремонта —
-- точная сумма по партиям (unit_price — округлённая для показа); часть расхода без партии
-- (остаток был в минусе) — «цена неизвестна», пока следующий приход не погасит её.
select smoke.put('IF1', 'a2790000-0000-4000-8000-000000000011'),
       smoke.put('LF1', 'a2790000-0000-4000-8000-000000000021'),
       smoke.put('LF2', 'a2790000-0000-4000-8000-000000000022'),
       smoke.put('LF3', 'a2790000-0000-4000-8000-000000000023') \g /dev/null

set local role authenticated;
do $$
begin
  perform smoke.as_user('M');
  insert into public.workshop_items (id, company_id, name, unit)
  values (smoke.id('IF1'), smoke.id('H'), 'WS Smoke FIFO Öl', 'liter');
  -- Партии: 4 л по 2,50 (старая) и 6 л по 3,00 (новая).
  insert into public.workshop_movements (id, company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by)
  values (smoke.id('LF1'), smoke.id('H'), smoke.id('IF1'), 'in', 4, 2.50, current_date - 5, smoke.id('M'));
  insert into public.workshop_movements (id, company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by)
  values (smoke.id('LF2'), smoke.id('H'), smoke.id('IF1'), 'in', 6, 3.00, current_date - 2, smoke.id('M'));

  -- 6 л: вся старая партия (4 × 2,50 = 10) и 2 л новой (2 × 3,00 = 6) — 16,00, показ 2,67.
  perform smoke.run('FP1', $q$select public.repair_add_stock_part(smoke.id('RP'), smoke.id('IF1'), 6)$q$);
  perform smoke.ok('lots_fifo_consumption: 6 л = старая партия целиком + 2 л новой → сумма 16,00, цена 2,67, цена известна',
    smoke.q($q$select (line_total = 16.00 and unit_price = 2.67 and price_known)::text from public.repair_parts where id = smoke.id('FP1')$q$) = 'true'
    and smoke.q($q$select (public.workshop_lot_remaining(smoke.id('LF1')) = 0
                          and public.workshop_lot_remaining(smoke.id('LF2')) = 4)::text$q$) = 'true');
  perform smoke.ok('lots_fifo_consumption: разбор хранится — 4 л из старой партии и 2 л из новой',
    smoke.q($q$select count(*)::text from public.workshop_lot_takes t
                 join public.workshop_movements o on o.id = t.movement_id
                where o.repair_part_id = smoke.id('FP1') and t.direction = 'take'
                  and ((t.lot_id = smoke.id('LF1') and t.quantity = 4) or (t.lot_id = smoke.id('LF2') and t.quantity = 2))$q$) = '2');

  -- Ещё 6 л: в новой партии осталось 4 → 4 × 3,00 покрыто, 2 л без партии, остаток склада −2.
  perform smoke.run('FP2', $q$select public.repair_add_stock_part(smoke.id('RP'), smoke.id('IF1'), 6)$q$);
  perform smoke.ok('lots_uncovered_filled_by_next_receipt: покрыто 4 из 6 — цена неизвестна (0 / 0), баланс −2',
    smoke.q($q$select (line_total = 0 and unit_price = 0 and not price_known)::text from public.repair_parts where id = smoke.id('FP2')$q$) = 'true'
    and smoke.balance('IF1') = -2
    and smoke.q($q$select public.workshop_lot_remaining(smoke.id('LF2'))::text$q$)::numeric = 0);

  -- Следующий приход (8 л по 4,00) сначала гасит непокрытые 2 л, остаток 6 л — партия.
  -- В смоуке всё идёт одной транзакцией (now() одинаково у всех строк), а гасятся только
  -- расходы СТРОГО раньше прихода (279, п. 11) — поэтому created_at прихода задан явно, позже.
  insert into public.workshop_movements (id, company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by, created_at)
  values (smoke.id('LF3'), smoke.id('H'), smoke.id('IF1'), 'in', 8, 4.00, current_date, smoke.id('M'), clock_timestamp());
  perform smoke.ok('lots_uncovered_filled_by_next_receipt: приход погасил непокрытое — 4 × 3,00 + 2 × 4,00 = 20,00, цена 3,33',
    smoke.q($q$select (line_total = 20.00 and unit_price = 3.33 and price_known)::text from public.repair_parts where id = smoke.id('FP2')$q$) = 'true'
    and smoke.q($q$select public.workshop_lot_remaining(smoke.id('LF3'))::text$q$)::numeric = 6
    and smoke.balance('IF1') = 6);
end $$;
reset role;

-- ═══ 280. purchase_restore ═══════════════════════════════════════════════════
-- Восстановление удалённой закупки (280): новая строка-копия прихода со ссылкой replaces_id на
-- удалённую; её партия гасит списания, оставшиеся без закупки, и возвращает им цену. Только
-- удалённую (не исправленную, не живую), один раз, не на архивной позиции; право — «Мастерская:
-- изменять» на головной фирме; любой отказ по праву — repair_no_access без раскрытия существования.
-- Сцена: позиции IR1 (приход 3 шт. по 5,00, из него списано 2 в ремонт RP, потом приход отменён),
-- IR2 (приход 2 шт. — для отказов по праву и архива), IR3 (исправленный и живой приходы).
select smoke.put('IR1', 'a2800000-0000-4000-8000-000000000011'),
       smoke.put('IR2', 'a2800000-0000-4000-8000-000000000012'),
       smoke.put('IR3', 'a2800000-0000-4000-8000-000000000013'),
       smoke.put('MR1', 'a2800000-0000-4000-8000-000000000021'),
       smoke.put('MR1S','a2800000-0000-4000-8000-000000000022'),
       smoke.put('MR3', 'a2800000-0000-4000-8000-000000000023'),
       smoke.put('MR3L','a2800000-0000-4000-8000-000000000024'),
       smoke.put('MR4', 'a2800000-0000-4000-8000-000000000025'),
       smoke.put('MR4S','a2800000-0000-4000-8000-000000000026') \g /dev/null

set local role authenticated;
do $$
begin
  perform smoke.as_user('M');
  insert into public.workshop_items (id, company_id, name, unit)
  values (smoke.id('IR1'), smoke.id('H'), 'WS Smoke Restore Eins', 'pcs'),
         (smoke.id('IR2'), smoke.id('H'), 'WS Smoke Restore Zwei', 'pcs'),
         (smoke.id('IR3'), smoke.id('H'), 'WS Smoke Restore Drei', 'pcs');
  insert into public.workshop_movements (id, company_id, item_id, kind, quantity, unit_price, occurred_on, note, recorded_by, supplier)
  values (smoke.id('MR1'), smoke.id('H'), smoke.id('IR1'), 'in', 3, 5.00, current_date - 3, 'Rest', smoke.id('M'), 'WS Restore GmbH');
  perform smoke.run('RR1', $q$select public.repair_add_stock_part(smoke.id('RP'), smoke.id('IR1'), 2)$q$);
  perform smoke.ok('purchase_restore: до отмены строка ремонта 2 × 5,00 = 10,00, цена известна',
    smoke.q($q$select (line_total = 10.00 and unit_price = 5.00 and price_known)::text from public.repair_parts where id = smoke.id('RR1')$q$) = 'true');
  -- Удаление закупки = сторно (252): партия закрыта, строка ремонта теряет цену (279).
  insert into public.workshop_movements (id, company_id, item_id, kind, quantity, occurred_on, recorded_by, reason, reverses_id)
  values (smoke.id('MR1S'), smoke.id('H'), smoke.id('IR1'), 'out', 3, current_date, smoke.id('M'), 'Irrtum', smoke.id('MR1'));
  perform smoke.ok('purchase_restore: после удаления закупки строка ремонта без цены, баланс 3 − 2 − 3 = −2',
    smoke.q($q$select (line_total = 0 and unit_price = 0 and not price_known)::text from public.repair_parts where id = smoke.id('RR1')$q$) = 'true'
    and smoke.balance('IR1') = -2);
  -- Для отказов по праву и архива: приход IR2, который удалили.
  insert into public.workshop_movements (id, company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by)
  values (smoke.id('MR4'), smoke.id('H'), smoke.id('IR2'), 'in', 2, 1.00, current_date - 1, smoke.id('M'));
  insert into public.workshop_movements (id, company_id, item_id, kind, quantity, occurred_on, recorded_by, reason, reverses_id)
  values (smoke.id('MR4S'), smoke.id('H'), smoke.id('IR2'), 'out', 2, current_date, smoke.id('M'), 'Doppelt', smoke.id('MR4'));
end $$;
reset role;

-- Гашение непокрытого — только строк, записанных СТРОГО раньше новой партии (279, п. 11), а в
-- смоуке всё идёт одной транзакцией. Расход в ремонт сдвигаем на минуту назад служебной ролью —
-- так же он выглядел бы при живой работе (удаление и восстановление — позже списания).
update public.workshop_movements set created_at = created_at - interval '1 minute'
 where repair_part_id = smoke.id('RR1');

set local role authenticated;
do $$
begin
  perform smoke.as_user('M');
  perform smoke.run('MR1N', $q$select public.workshop_purchase_restore(smoke.id('MR1'))$q$);
  perform smoke.ok('purchase_restore: новая строка — копия прихода (3 шт. по 5,00, поставщик, заметка, дата), replaces_id → удалённая, автор M',
    smoke.q($q$select (kind = 'in' and quantity = 3 and unit_price = 5.00 and supplier = 'WS Restore GmbH' and note = 'Rest'
                       and occurred_on = current_date - 3 and reason = '' and not is_adjustment and replaces_id = smoke.id('MR1')
                       and reverses_id is null and repair_part_id is null and recorded_by = smoke.id('M')
                       and company_id = smoke.id('H') and item_id = smoke.id('IR1') and invoice_file_id is null)::text
                  from public.workshop_movements where id = smoke.id('MR1N')$q$) = 'true');
  perform smoke.ok('purchase_restore: журнал дописан — удалённый приход и его сторно на месте, восстановление одно',
    smoke.q($q$select count(*)::text from public.workshop_movements where item_id = smoke.id('IR1') and repair_part_id is null$q$) = '3'
    and smoke.q($q$select count(*)::text from public.workshop_movements where replaces_id = smoke.id('MR1')$q$) = '1'
    and smoke.q($q$select (quantity = 3 and reverses_id = smoke.id('MR1'))::text from public.workshop_movements where id = smoke.id('MR1S')$q$) = 'true');
  perform smoke.ok('purchase_restore: баланс −2 + 3 = 1; в новой партии осталось 1 (2 покрыли списание), в удалённой 0',
    smoke.balance('IR1') = 1
    and smoke.q($q$select public.workshop_lot_remaining(smoke.id('MR1N'))::text$q$)::numeric = 1
    and smoke.q($q$select public.workshop_lot_remaining(smoke.id('MR1'))::text$q$)::numeric = 0);
  perform smoke.ok('purchase_restore: строка ремонта вернула цену — 2 × 5,00 = 10,00, цена известна',
    smoke.q($q$select (line_total = 10.00 and unit_price = 5.00 and price_known)::text from public.repair_parts where id = smoke.id('RR1')$q$) = 'true'
    and smoke.q($q$select count(*)::text from public.workshop_lot_takes t join public.workshop_movements o on o.id = t.movement_id
                    where o.repair_part_id = smoke.id('RR1') and t.lot_id = smoke.id('MR1N') and t.direction = 'take' and t.quantity = 2$q$) = '1');

  -- Отказы.
  perform smoke.expect('purchase_restore: повторное восстановление той же закупки', 'workshop_purchase_gone',
    $q$select public.workshop_purchase_restore(smoke.id('MR1'))$q$);
  insert into public.workshop_movements (id, company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by)
  values (smoke.id('MR3'), smoke.id('H'), smoke.id('IR3'), 'in', 4, 2.00, current_date - 1, smoke.id('M'));
  perform smoke.expect('purchase_restore: живая (не удалённая) закупка', 'workshop_purchase_gone',
    $q$select public.workshop_purchase_restore(smoke.id('MR3'))$q$);
  perform smoke.run('MR3L', $q$select public.workshop_purchase_edit(smoke.id('MR3'),
    jsonb_build_object('occurred_on', current_date - 1, 'quantity', 5, 'unit_price', 2.00, 'supplier', '', 'note', ''))$q$);
  perform smoke.expect('purchase_restore: исправленная закупка (сторно с причиной replaced) не восстанавливается', 'workshop_purchase_gone',
    $q$select public.workshop_purchase_restore(smoke.id('MR3'))$q$);
  perform smoke.expect('purchase_restore: строка-расход (сторно) — не закупка', 'repair_no_access',
    $q$select public.workshop_purchase_restore(smoke.id('MR1S'))$q$);
  perform smoke.expect('purchase_restore: возврат из ремонта (приход со ссылкой на запчасть) — не закупка', 'repair_no_access',
    $q$select public.workshop_purchase_restore((select id from public.workshop_movements
                                                  where repair_part_id = smoke.id('PP0') and kind = 'in' limit 1))$q$);
  perform smoke.expect('purchase_restore: несуществующая строка', 'repair_no_access',
    $q$select public.workshop_purchase_restore(gen_random_uuid())$q$);

  -- Право: ни просмотр, ни другая фирма, ни участник без «Мастерской», ни «Автопарк».
  perform smoke.as_user('V');
  perform smoke.expect('purchase_restore: V («Мастерская: только просмотр») → repair_no_access', 'repair_no_access',
    $q$select public.workshop_purchase_restore(smoke.id('MR4'))$q$);
  perform smoke.as_user('X');
  perform smoke.expect('purchase_restore: X (мастер чужой фирмы) → repair_no_access', 'repair_no_access',
    $q$select public.workshop_purchase_restore(smoke.id('MR4'))$q$);
  perform smoke.as_user('N');
  perform smoke.expect('purchase_restore: N (участник без «Мастерской») → repair_no_access', 'repair_no_access',
    $q$select public.workshop_purchase_restore(smoke.id('MR4'))$q$);
  perform smoke.as_user('F');
  perform smoke.expect('purchase_restore: F (только «Автопарк») → repair_no_access', 'repair_no_access',
    $q$select public.workshop_purchase_restore(smoke.id('MR4'))$q$);
  perform smoke.ok('purchase_restore: отказы по праву ничего не записали — у MR4 нет восстановления',
    smoke.q($q$select count(*)::text from public.workshop_movements where replaces_id = smoke.id('MR4')$q$) = '0');

  -- Позиция в архиве — отказ, как у прихода.
  perform smoke.as_user('M');
  update public.workshop_items set archived_at = now() where id = smoke.id('IR2');
  perform smoke.expect('purchase_restore: позиция в архиве', 'workshop_item_archived',
    $q$select public.workshop_purchase_restore(smoke.id('MR4'))$q$);
  perform smoke.ok('purchase_restore: отказ по архиву ничего не записал, баланс IR2 = 0',
    smoke.q($q$select count(*)::text from public.workshop_movements where replaces_id = smoke.id('MR4')$q$) = '0'
    and smoke.balance('IR2') = 0);
end $$;
reset role;

do $$
begin
  perform smoke.ok('schema_280: workshop_purchase_restore — definer, search_path = public; authenticated исполняет, anon нет',
    (select p.prosecdef and 'search_path=public' = any(p.proconfig) from pg_proc p
      where p.oid = 'public.workshop_purchase_restore(uuid)'::regprocedure)
    and has_function_privilege('authenticated', 'public.workshop_purchase_restore(uuid)', 'execute')
    and not has_function_privilege('anon', 'public.workshop_purchase_restore(uuid)', 'execute'));
  perform smoke.ok('schema_280: «восстановить один раз» держит частичный уникальный индекс по replaces_id',
    exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'workshop_movements_replaces_key'
               and indexdef like '%UNIQUE%' and indexdef like '%replaces_id%'));
  perform smoke.ok('schema_280: клиент не правит и не стирает журнал — права UPDATE/DELETE на workshop_movements отозваны',
    not has_table_privilege('authenticated', 'public.workshop_movements', 'update')
    and not has_table_privilege('authenticated', 'public.workshop_movements', 'delete')
    and not has_table_privilege('anon', 'public.workshop_movements', 'insert'));
end $$;

-- ═══ 282. invoice_book / invoice_files ═══════════════════════════════════════
-- Закупка из счёта (282): workshop_book_invoice проводит счёт одной транзакцией — строка файла
-- (журнал, только дописывается), новые позиции, приходы со ссылкой invoice_file_id; всё или
-- ничего; ссылка на счёт переносится правкой и восстановлением закупки. Путь файла
-- <головная>/workshop/invoices/<имя>; читают «Мастерская: просмотр», пишут «изменять».
select smoke.put('FI1', 'a2820000-0000-4000-8000-000000000001') \g /dev/null

set local role authenticated;
do $$
declare
  v_res jsonb;
  v_path text := smoke.id('H')::text || '/workshop/invoices/rechnung-1.pdf';
begin
  perform smoke.as_user('M');
  v_res := public.workshop_book_invoice(v_path,
    jsonb_build_object('supplier', 'WS Rechnung GmbH', 'invoice_number', 'RE-2026-77', 'invoice_date', current_date - 2,
                       'net_total', 126.05, 'vat_total', 23.95, 'gross_total', 150.00, 'currency', '', 'ai_model', 'smoke-model',
                       'file_name', 'rechnung-1.pdf', 'mime_type', 'application/pdf', 'size_bytes', 1234,
                       'ai_result', jsonb_build_object('lines', 2)),
    jsonb_build_array(
      jsonb_build_object('mode', 'new', 'name', '  WS Smoke Rechnung Bremsbelag ', 'part_number', 'RB-1', 'unit', 'pcs',
                         'category', 'other', 'quantity', 4, 'unit_price', 12.50),
      jsonb_build_object('mode', 'existing', 'item_id', smoke.id('IR3'), 'quantity', 2, 'unit_price', 5.50)));
  perform smoke.put('FI1', (v_res ->> 'file_id')::uuid);
  perform smoke.ok('invoice_book: результат — 2 строки проведено, 1 новая позиция, id файла',
    (v_res ->> 'booked')::int = 2 and (v_res ->> 'new_items')::int = 1 and (v_res ->> 'file_id') is not null);
  perform smoke.ok('invoice_book: строка файла — фирма, путь, заголовок счёта, валюта по умолчанию EUR, автор M',
    smoke.q($q$select (company_id = smoke.id('H') and file_name = 'rechnung-1.pdf' and mime_type = 'application/pdf'
                       and size_bytes = 1234 and supplier = 'WS Rechnung GmbH' and invoice_number = 'RE-2026-77'
                       and invoice_date = current_date - 2 and net_total = 126.05 and vat_total = 23.95 and gross_total = 150.00
                       and currency = 'EUR' and ai_model = 'smoke-model' and ai_result = '{"lines": 2}'::jsonb
                       and uploaded_by = smoke.id('M') and file_path like '%/workshop/invoices/rechnung-1.pdf')::text
                  from public.workshop_invoice_files where id = smoke.id('FI1')$q$) = 'true');
  perform smoke.ok('invoice_book: новая позиция — на головной, имя без пробелов по краям, артикул, штуки, категория',
    smoke.q($q$select (company_id = smoke.id('H') and part_number = 'RB-1' and unit = 'pcs' and category = 'other' and archived_at is null)::text
                from public.workshop_items where name = 'WS Smoke Rechnung Bremsbelag'$q$) = 'true');
  perform smoke.ok('invoice_book: приходы — 4 × 12,50 на новую позицию и 2 × 5,50 на существующую, дата и поставщик счёта, ссылка на файл',
    smoke.q($q$select count(*)::text from public.workshop_movements
                where invoice_file_id = smoke.id('FI1') and kind = 'in' and occurred_on = current_date - 2
                  and supplier = 'WS Rechnung GmbH' and not is_adjustment and reason = '' and recorded_by = smoke.id('M')
                  and ((quantity = 4 and unit_price = 12.50 and item_id = (select id from public.workshop_items where name = 'WS Smoke Rechnung Bremsbelag'))
                       or (quantity = 2 and unit_price = 5.50 and item_id = smoke.id('IR3')))$q$) = '2');
end $$;
reset role;

set local role authenticated;
do $$
declare
  v_h text := smoke.id('H')::text;
  v_ok_line jsonb := jsonb_build_array(jsonb_build_object('mode', 'existing', 'item_id', smoke.id('IR3'), 'quantity', 1, 'unit_price', 1));
begin
  perform smoke.as_user('M');
  -- Всё или ничего: вторая строка с позицией чужой фирмы — вся транзакция откатывается, первая
  -- (новая позиция) и строка файла не остаются.
  perform smoke.expect_detail('invoice_book: вторая строка с позицией чужой фирмы — вся транзакция откатывается, индекс строки в detail',
    'repair_invalid_payload', 'line 2: item',
    format($q$select public.workshop_book_invoice(%L, '{}'::jsonb, jsonb_build_array(
        jsonb_build_object('mode', 'new', 'name', 'WS Smoke Rechnung Neu', 'quantity', 1, 'unit_price', 1),
        jsonb_build_object('mode', 'existing', 'item_id', %L::text, 'quantity', 1, 'unit_price', 1)))$q$,
      v_h || '/workshop/invoices/rechnung-2.pdf', smoke.id('IX')));
  perform smoke.ok('invoice_book: откат не оставил файла', smoke.q($q$select count(*)::text from public.workshop_invoice_files where file_path like '%rechnung-2.pdf'$q$) = '0');
  perform smoke.ok('invoice_book: откат не оставил позиции', smoke.q($q$select count(*)::text from public.workshop_items where name = 'WS Smoke Rechnung Neu'$q$) = '0');
  perform smoke.ok('invoice_book: откат не оставил прихода', smoke.q($q$select count(*)::text from public.workshop_movements where company_id = smoke.id('H') and invoice_file_id is not null$q$) = '2');

  perform smoke.expect_detail('invoice_book: дата счёта в будущем', 'repair_invalid_payload', 'invoice_date in future',
    format($q$select public.workshop_book_invoice(%L, jsonb_build_object('invoice_date', current_date + 3), %L::jsonb)$q$,
      v_h || '/workshop/invoices/rechnung-3.pdf', v_ok_line::text));
  perform smoke.expect_detail('invoice_book: неизвестный режим строки', 'repair_invalid_payload', 'line 1: mode',
    format($q$select public.workshop_book_invoice(%L, '{}'::jsonb, '[{"mode":"x","quantity":1}]'::jsonb)$q$, v_h || '/workshop/invoices/rechnung-3.pdf'));
  perform smoke.expect_detail('invoice_book: количество ноль', 'repair_invalid_payload', 'line 1: quantity',
    format($q$select public.workshop_book_invoice(%L, '{}'::jsonb, '[{"mode":"new","name":"x","quantity":0}]'::jsonb)$q$, v_h || '/workshop/invoices/rechnung-3.pdf'));
  perform smoke.expect_detail('invoice_book: новая позиция без имени', 'repair_invalid_payload', 'line 1: name',
    format($q$select public.workshop_book_invoice(%L, '{}'::jsonb, '[{"mode":"new","name":"   ","quantity":1}]'::jsonb)$q$, v_h || '/workshop/invoices/rechnung-3.pdf'));
  perform smoke.expect_detail('invoice_book: дробное количество штук', 'repair_invalid_payload', 'line 1: qty_whole',
    format($q$select public.workshop_book_invoice(%L, '{}'::jsonb, '[{"mode":"new","name":"WS Smoke Bruch","unit":"pcs","quantity":1.5}]'::jsonb)$q$, v_h || '/workshop/invoices/rechnung-3.pdf'));
  perform smoke.expect_detail('invoice_book: пустой список строк', 'repair_invalid_payload', 'no lines',
    format($q$select public.workshop_book_invoice(%L, '{}'::jsonb, '[]'::jsonb)$q$, v_h || '/workshop/invoices/rechnung-3.pdf'));
  perform smoke.expect_detail('invoice_book: заголовок не объект', 'repair_invalid_payload', '',
    format($q$select public.workshop_book_invoice(%L, '[]'::jsonb, %L::jsonb)$q$, v_h || '/workshop/invoices/rechnung-3.pdf', v_ok_line::text));
  perform smoke.expect('invoice_book: тот же путь второй раз — уникальный индекс пути',
    'duplicate key value violates unique constraint "workshop_invoice_files_path_key"',
    format($q$select public.workshop_book_invoice(%L, '{}'::jsonb, %L::jsonb)$q$, v_h || '/workshop/invoices/rechnung-1.pdf', v_ok_line::text));

  -- Форма пути: ровно <головная>/workshop/invoices/<имя>.
  perform smoke.expect('invoice_book: вложенная папка в пути → repair_no_access', 'repair_no_access',
    format($q$select public.workshop_book_invoice(%L, '{}'::jsonb, %L::jsonb)$q$, v_h || '/workshop/invoices/sub/x.pdf', v_ok_line::text));
  perform smoke.expect('invoice_book: папка оборудования вместо счетов → repair_no_access', 'repair_no_access',
    format($q$select public.workshop_book_invoice(%L, '{}'::jsonb, %L::jsonb)$q$, v_h || '/workshop/equipment/x.pdf', v_ok_line::text));
  perform smoke.expect('invoice_book: путь без фирмы → repair_no_access', 'repair_no_access',
    format($q$select public.workshop_book_invoice('invoices/x.pdf', '{}'::jsonb, %L::jsonb)$q$, v_ok_line::text));
  perform smoke.expect('invoice_book: путь чужой фирмы (M не ведёт её мастерскую) → repair_no_access', 'repair_no_access',
    format($q$select public.workshop_book_invoice(%L, '{}'::jsonb, %L::jsonb)$q$, smoke.id('FR')::text || '/workshop/invoices/x.pdf', v_ok_line::text));

  -- Право.
  perform smoke.as_user('V');
  perform smoke.expect('invoice_book: V («Мастерская: только просмотр») → repair_no_access', 'repair_no_access',
    format($q$select public.workshop_book_invoice(%L, '{}'::jsonb, %L::jsonb)$q$, v_h || '/workshop/invoices/v.pdf', v_ok_line::text));
  perform smoke.as_user('F');
  perform smoke.expect('invoice_book: F (только «Автопарк») → repair_no_access', 'repair_no_access',
    format($q$select public.workshop_book_invoice(%L, '{}'::jsonb, %L::jsonb)$q$, v_h || '/workshop/invoices/f.pdf', v_ok_line::text));
  perform smoke.as_user('N');
  perform smoke.expect('invoice_book: N (участник без «Мастерской») → repair_no_access', 'repair_no_access',
    format($q$select public.workshop_book_invoice(%L, '{}'::jsonb, %L::jsonb)$q$, v_h || '/workshop/invoices/n.pdf', v_ok_line::text));
  perform smoke.as_user('X');
  perform smoke.expect('invoice_book: X (мастер чужой фирмы) с путём WS Smoke → repair_no_access', 'repair_no_access',
    format($q$select public.workshop_book_invoice(%L, '{}'::jsonb, %L::jsonb)$q$, v_h || '/workshop/invoices/x.pdf', v_ok_line::text));
  perform smoke.ok('invoice_book: отказы по праву и форме ничего не записали — файл один, приходов со счётом два',
    smoke.q($q$select count(*)::text from public.workshop_invoice_files where company_id = smoke.id('H')$q$) = '1'
    and smoke.q($q$select count(*)::text from public.workshop_movements where company_id = smoke.id('H') and invoice_file_id is not null$q$) = '2');
end $$;

-- Чтение и прямая запись в таблицу счетов (политики 282).
do $$
declare v_h text := smoke.id('H')::text;
begin
  perform smoke.as_user('V');
  perform smoke.ok('invoice_files: V («Мастерская: просмотр») видит счёт фирмы',
    (select count(*) from public.workshop_invoice_files where id = smoke.id('FI1')) = 1);
  perform smoke.expect('invoice_files: V не вставляет строку файла напрямую',
    'new row violates row-level security policy for table "workshop_invoice_files"',
    format($q$insert into public.workshop_invoice_files (company_id, file_path, uploaded_by)
              values (%L, %L, %L)$q$, smoke.id('H'), v_h || '/workshop/invoices/direkt-v.pdf', smoke.id('V')));
  perform smoke.as_user('N');
  perform smoke.ok('invoice_files: N (без «Мастерской») счетов не видит',
    (select count(*) from public.workshop_invoice_files) = 0);
  perform smoke.as_user('X');
  perform smoke.ok('invoice_files: X (чужая фирма) счетов WS Smoke не видит',
    (select count(*) from public.workshop_invoice_files where company_id = smoke.id('H')) = 0);
  perform smoke.as_user('M');
  perform smoke.ok('invoice_files: M видит счёт и свои приходы со ссылкой на него',
    (select count(*) from public.workshop_invoice_files where id = smoke.id('FI1')) = 1
    and (select count(*) from public.workshop_movements where invoice_file_id = smoke.id('FI1')) = 2);
  perform smoke.expect('invoice_files: M не пишет чужого автора (uploaded_by ≠ он сам)',
    'new row violates row-level security policy for table "workshop_invoice_files"',
    format($q$insert into public.workshop_invoice_files (company_id, file_path, uploaded_by)
              values (%L, %L, %L)$q$, smoke.id('H'), v_h || '/workshop/invoices/direkt-m.pdf', smoke.id('N')));
  perform smoke.expect('invoice_files: путь с вложенной папкой — CHECK формы пути',
    'new row for relation "workshop_invoice_files" violates check constraint "workshop_invoice_files_path_check"',
    format($q$insert into public.workshop_invoice_files (company_id, file_path, uploaded_by)
              values (%L, %L, %L)$q$, smoke.id('H'), v_h || '/workshop/invoices/a/b.pdf', smoke.id('M')));
  perform smoke.expect('invoice_files: имя «..» — CHECK формы пути',
    'new row for relation "workshop_invoice_files" violates check constraint "workshop_invoice_files_path_check"',
    format($q$insert into public.workshop_invoice_files (company_id, file_path, uploaded_by)
              values (%L, %L, %L)$q$, smoke.id('H'), v_h || '/workshop/invoices/..', smoke.id('M')));
  perform smoke.expect('invoice_files: журнал не правится', 'permission denied for table workshop_invoice_files',
    $q$update public.workshop_invoice_files set supplier = 'x' where id = smoke.id('FI1')$q$);
  perform smoke.expect('invoice_files: журнал не стирается', 'permission denied for table workshop_invoice_files',
    $q$delete from public.workshop_invoice_files where id = smoke.id('FI1')$q$);
end $$;

-- Ссылка на счёт переносится правкой и восстановлением закупки (282, п. 4).
do $$
begin
  perform smoke.as_user('M');
  perform smoke.run('FE_OLD', $q$select smoke.q($s$select id::text from public.workshop_movements
                                where invoice_file_id = smoke.id('FI1') and kind = 'in' and quantity = 2$s$)::uuid$q$);
  perform smoke.run('FE_NEW', $q$select public.workshop_purchase_edit(smoke.id('FE_OLD'),
    jsonb_build_object('occurred_on', current_date - 2, 'quantity', 3, 'unit_price', 5.50, 'supplier', 'WS Rechnung GmbH', 'note', ''))$q$);
  perform smoke.ok('invoice_carry: правка закупки — новая строка (3 × 5,50) и сторно replaced сохранили ссылку на счёт',
    smoke.q($q$select (quantity = 3 and unit_price = 5.50 and replaces_id = smoke.id('FE_OLD') and invoice_file_id = smoke.id('FI1'))::text
                from public.workshop_movements where id = smoke.id('FE_NEW')$q$) = 'true'
    and smoke.q($q$select (reason = 'replaced' and invoice_file_id = smoke.id('FI1'))::text
                from public.workshop_movements where reverses_id = smoke.id('FE_OLD')$q$) = 'true');
  -- Удалить позицию счёта (4 × 12,50) и восстановить.
  perform smoke.run('FR_OLD', $q$select smoke.q($s$select id::text from public.workshop_movements
                                where invoice_file_id = smoke.id('FI1') and kind = 'in' and quantity = 4$s$)::uuid$q$);
  insert into public.workshop_movements (company_id, item_id, kind, quantity, occurred_on, recorded_by, reason, reverses_id)
  select company_id, item_id, 'out', quantity, current_date, smoke.id('M'), 'Irrtum', id
    from public.workshop_movements where id = smoke.id('FR_OLD');
  perform smoke.run('FR_NEW', $q$select public.workshop_purchase_restore(smoke.id('FR_OLD'))$q$);
  perform smoke.ok('invoice_carry: восстановление закупки из счёта — копия 4 × 12,50 со ссылкой на тот же счёт',
    smoke.q($q$select (quantity = 4 and unit_price = 12.50 and supplier = 'WS Rechnung GmbH' and replaces_id = smoke.id('FR_OLD')
                       and invoice_file_id = smoke.id('FI1') and occurred_on = current_date - 2)::text
                from public.workshop_movements where id = smoke.id('FR_NEW')$q$) = 'true'
    and smoke.q($q$select public.workshop_lot_remaining(smoke.id('FR_NEW'))::text$q$)::numeric = 4);
end $$;
reset role;

-- Служебной ролью: страж журнала, головная фирма, запрет стереть счёт с приходами.
do $$
begin
  perform smoke.expect('invoice_files: файл со ссылками приходов не стирается даже владельцем таблицы (restrict)',
    'update or delete on table "workshop_invoice_files" violates foreign key constraint "workshop_movements_invoice_file_id_fkey" on table "workshop_movements"',
    $q$delete from public.workshop_invoice_files where id = smoke.id('FI1')$q$);
  perform smoke.expect('invoice_files: страж — UPDATE строки журнала запрещён и служебной ролью', 'workshop_file_append_only',
    $q$update public.workshop_invoice_files set supplier = 'x' where id = smoke.id('FI1')$q$);
  perform smoke.expect('invoice_files: страж — счёт только на головной фирме (депо отказ)', 'workshop_head_only',
    format($q$insert into public.workshop_invoice_files (company_id, file_path, uploaded_by)
              values (%L, %L, %L)$q$, smoke.id('HN'), smoke.id('HN')::text || '/workshop/invoices/depot.pdf', smoke.id('M')));
end $$;

-- Путь в Storage: <головная>/workshop/invoices/<имя>, право — «Мастерская: изменять».
set local role authenticated;
do $$
begin
  perform smoke.as_user('M');
  perform smoke.ok('schema_282: workshop_invoice_uploadable — верный путь да; вложенная папка, чужая фирма и иная папка нет',
    public.workshop_invoice_uploadable(smoke.id('H')::text || '/workshop/invoices/a.pdf')
    and not public.workshop_invoice_uploadable(smoke.id('H')::text || '/workshop/invoices/s/a.pdf')
    and not public.workshop_invoice_uploadable(smoke.id('H')::text || '/workshop/equipment/a.pdf')
    and not public.workshop_invoice_uploadable(smoke.id('FR')::text || '/workshop/invoices/a.pdf')
    and not public.workshop_invoice_uploadable('мусор'));
  perform smoke.as_user('V');
  perform smoke.ok('schema_282: workshop_invoice_uploadable — V (только просмотр) нет',
    not public.workshop_invoice_uploadable(smoke.id('H')::text || '/workshop/invoices/a.pdf'));
end $$;
reset role;

do $$
begin
  perform smoke.ok('schema_282: таблица счетов — RLS включена, ровно две политики (чтение, вставка), UPDATE/DELETE/TRUNCATE клиенту отозваны',
    (select relrowsecurity from pg_class where oid = 'public.workshop_invoice_files'::regclass)
    and (select count(*) = 2 from pg_policies where schemaname = 'public' and tablename = 'workshop_invoice_files'
          and cmd in ('SELECT', 'INSERT'))
    and not has_table_privilege('authenticated', 'public.workshop_invoice_files', 'update')
    and not has_table_privilege('authenticated', 'public.workshop_invoice_files', 'delete')
    and not has_table_privilege('authenticated', 'public.workshop_invoice_files', 'truncate')
    and not has_table_privilege('anon', 'public.workshop_invoice_files', 'select')
    and not has_table_privilege('anon', 'public.workshop_invoice_files', 'insert'));
  perform smoke.ok('schema_282: workshop_book_invoice и workshop_invoice_uploadable — definer с search_path = public; authenticated исполняет, anon нет',
    (select bool_and(p.prosecdef and 'search_path=public' = any(p.proconfig)) from pg_proc p
      where p.oid in ('public.workshop_book_invoice(text, jsonb, jsonb)'::regprocedure, 'public.workshop_invoice_uploadable(text)'::regprocedure))
    and has_function_privilege('authenticated', 'public.workshop_book_invoice(text, jsonb, jsonb)', 'execute')
    and has_function_privilege('authenticated', 'public.workshop_invoice_uploadable(text)', 'execute')
    and not has_function_privilege('anon', 'public.workshop_book_invoice(text, jsonb, jsonb)', 'execute')
    and not has_function_privilege('anon', 'public.workshop_invoice_uploadable(text)', 'execute'));
  perform smoke.ok('schema_282: страж журнала счетов клиенту не выдан, триггер стоит',
    not has_function_privilege('authenticated', 'public.workshop_invoice_file_integrity()', 'execute')
    and not has_function_privilege('anon', 'public.workshop_invoice_file_integrity()', 'execute')
    and exists (select 1 from pg_trigger where tgname = 'workshop_invoice_file_integrity'
                   and tgrelid = 'public.workshop_invoice_files'::regclass and not tgisinternal));
  perform smoke.ok('schema_282: invoice_file_id — внешний ключ с on delete restrict; уникальный индекс пути',
    exists (select 1 from pg_constraint c where c.conrelid = 'public.workshop_movements'::regclass and c.contype = 'f'
              and c.confrelid = 'public.workshop_invoice_files'::regclass and c.confdeltype = 'r')
    and exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'workshop_invoice_files_path_key'
                   and indexdef like '%UNIQUE%'));
  perform smoke.ok('schema_282: политики Storage — разрешающая для счетов и ограничивающая со счетами внутри',
    exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
              and policyname = 'workshop uploads invoice files' and cmd = 'INSERT')
    and exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
                  and policyname = 'documents workshop uploads need maintenance edit' and permissive = 'RESTRICTIVE'
                  and with_check like '%workshop_invoice_uploadable%'));
end $$;

-- ═══ 290. replace_only_by_functions ══════════════════════════════════════════
-- Пометку «заменяет закупку» (replaces_id) пишут только функции правки и восстановления
-- (290). Прямой запрос клиента с такой пометкой — отказ, даже у мастера с «Мастерская:
-- изменять», даже на удалённую закупку своей фирмы и даже точной копией. До 290 страж смотрел
-- только на цель, и мастер мог вписать «восстановление» с любыми количеством и ценой, после
-- чего настоящая кнопка «Восстановить» отказывала. Служебная роль пишет как раньше.
-- Правку закупки после 290 держат секции 252/279/282 выше (purchase_edit, invoice_carry):
-- они идут тем же скриптом на базе с 290.
-- Сцена: позиция I290, удалённые приходы M290 (4 шт. по 7,00) и M291 (1 шт. по 2,00).
select smoke.put('I290',  'a2900000-0000-4000-8000-000000000011'),
       smoke.put('M290',  'a2900000-0000-4000-8000-000000000021'),
       smoke.put('M290S', 'a2900000-0000-4000-8000-000000000022'),
       smoke.put('M291',  'a2900000-0000-4000-8000-000000000023'),
       smoke.put('M291S', 'a2900000-0000-4000-8000-000000000024'),
       smoke.put('M291N', 'a2900000-0000-4000-8000-000000000025') \g /dev/null

set local role authenticated;
do $$
begin
  perform smoke.as_user('M');
  insert into public.workshop_items (id, company_id, name, unit)
  values (smoke.id('I290'), smoke.id('H'), 'WS Smoke Nur Funktionen', 'pcs');
  insert into public.workshop_movements (id, company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by, supplier)
  values (smoke.id('M290'), smoke.id('H'), smoke.id('I290'), 'in', 4, 7.00, current_date - 2, smoke.id('M'), 'WS Echt GmbH'),
         (smoke.id('M291'), smoke.id('H'), smoke.id('I290'), 'in', 1, 2.00, current_date - 2, smoke.id('M'), 'WS Echt GmbH');
  insert into public.workshop_movements (id, company_id, item_id, kind, quantity, occurred_on, recorded_by, reason, reverses_id)
  values (smoke.id('M290S'), smoke.id('H'), smoke.id('I290'), 'out', 4, current_date, smoke.id('M'), 'Irrtum', smoke.id('M290')),
         (smoke.id('M291S'), smoke.id('H'), smoke.id('I290'), 'out', 1, current_date, smoke.id('M'), 'Irrtum', smoke.id('M291'));

  perform smoke.expect_detail('replace_only_by_functions: мастер вписывает «восстановление» с другими количеством и ценой',
    'workshop_replace_invalid', 'замену и восстановление закупки записывают только функции правки и восстановления',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by, supplier, replaces_id)
       values (smoke.id('H'), smoke.id('I290'), 'in', 99, 1.00, current_date, smoke.id('M'), 'WS Falsch AG', smoke.id('M290'))$q$);
  perform smoke.expect_detail('replace_only_by_functions: и точной копией удалённого прихода — тоже отказ',
    'workshop_replace_invalid', 'замену и восстановление закупки записывают только функции правки и восстановления',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by, supplier, replaces_id)
       values (smoke.id('H'), smoke.id('I290'), 'in', 4, 7.00, current_date - 2, smoke.id('M'), 'WS Echt GmbH', smoke.id('M290'))$q$);
  perform smoke.ok('replace_only_by_functions: отказы ничего не записали — замены нет, остаток 0',
    smoke.q($q$select count(*)::text from public.workshop_movements where replaces_id = smoke.id('M290')$q$) = '0'
    and smoke.balance('I290') = 0);

  -- Обычный приход без пометки мастер пишет как раньше: 290 его не касается.
  insert into public.workshop_movements (company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by)
  values (smoke.id('H'), smoke.id('I290'), 'in', 2, 3.00, current_date, smoke.id('M'));
  perform smoke.ok('replace_only_by_functions: приход без пометки проходит как раньше — остаток 2',
    smoke.balance('I290') = 2);

  -- Настоящая кнопка после отказов работает: закупка осталась восстановимой.
  perform smoke.run('M290N', $q$select public.workshop_purchase_restore(smoke.id('M290'))$q$);
  perform smoke.ok('replace_only_by_functions: функция восстановления пишет пометку — копия 4 шт. по 7,00, автор M, остаток 6',
    smoke.q($q$select (kind = 'in' and quantity = 4 and unit_price = 7.00 and supplier = 'WS Echt GmbH'
                       and replaces_id = smoke.id('M290') and recorded_by = smoke.id('M'))::text
                  from public.workshop_movements where id = smoke.id('M290N')$q$) = 'true'
    and smoke.balance('I290') = 6);
end $$;
reset role;

-- Служебная роль (сиды, платформа) пишет пометку как раньше; прочие проверки стража на месте.
do $$
begin
  insert into public.workshop_movements (id, company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by, replaces_id)
  values (smoke.id('M291N'), smoke.id('H'), smoke.id('I290'), 'in', 1, 2.00, current_date - 2, smoke.id('M'), smoke.id('M291'));
  perform smoke.ok('replace_only_by_functions: служебная роль пишет пометку на удалённую закупку',
    exists (select 1 from public.workshop_movements where id = smoke.id('M291N') and replaces_id = smoke.id('M291')));
  perform smoke.expect_detail('replace_only_by_functions: служебной роли страж цели по-прежнему отказывает — замена живого прихода без сторно',
    'workshop_replace_invalid', 'замена без сторно заменяемого прихода',
    $q$insert into public.workshop_movements (company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by, replaces_id)
       values (smoke.id('H'), smoke.id('I290'), 'in', 4, 7.00, current_date, smoke.id('M'), smoke.id('M290N'))$q$);
  perform smoke.ok('schema_290: страж замены — функция вызывающего с search_path = public, клиенту не выдана, триггер стоит',
    exists (select 1 from pg_proc p where p.oid = 'public.workshop_movement_replace_integrity()'::regprocedure
              and not p.prosecdef and 'search_path=public' = any (p.proconfig))
    and not has_function_privilege('authenticated', 'public.workshop_movement_replace_integrity()', 'execute')
    and not has_function_privilege('anon', 'public.workshop_movement_replace_integrity()', 'execute')
    and exists (select 1 from pg_trigger where tgname = 'workshop_movement_replace_integrity'
                   and tgrelid = 'public.workshop_movements'::regclass and not tgisinternal));
  perform smoke.ok('schema_290: repair_parts_line_total клиенту не выдана, триггер суммы строки стоит',
    not has_function_privilege('authenticated', 'public.repair_parts_line_total()', 'execute')
    and not has_function_privilege('anon', 'public.repair_parts_line_total()', 'execute')
    and exists (select 1 from pg_trigger where tgname = 'repair_parts_line_total'
                   and tgrelid = 'public.repair_parts'::regclass and not tgisinternal));
end $$;

rollback;

\pset tuples_only on
\pset format unaligned
select 'WORKSHOP SMOKE OK';
