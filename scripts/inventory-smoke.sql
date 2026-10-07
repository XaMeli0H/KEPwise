-- Смоук «Инвентаря» (миграции 223/224/235): функции реестра, пересчёта и наклеек на живой базе.
--
-- Запуск (локальный стек):
--   PGPASSWORD=postgres psql -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 54322 -U postgres -f scripts/inventory-smoke.sql
-- Последняя строка вывода — `INVENTORY SMOKE OK`. Любая неудача — исключение
-- `SMOKE FAIL [метка]: …` и остановка.
--
-- Скрипт самодостаточен: свои пользователи, фирмы, места и вещи — всё внутри
-- begin … rollback, база после прогона прежняя. Пользователь имитируется как в
-- scripts/qa-rls.mjs: `set local role authenticated` + `request.jwt.claims`.
-- Весь прогон — одна транзакция, поэтому `now()` в ней одно; время отметок и
-- подписей стражи 224 берут из clock_timestamp(), и «подпись устарела» видна.
--
-- Сцена:
--   Smoke GmbH (головная, «Zentrale») + локация Smoke Süd; чужая фирма Fremd GmbH.
--   L  — Lea Leiter: «Инвентарь: изменять» в обеих локациях Smoke (не владелец);
--   C  — Carl Zähler: «Инвентарь: изменять» только в Zentrale;
--   V  — Vera: «Инвентарь: смотреть» в Zentrale;
--   N  — Nina: участник Zentrale без права «Инвентаря»;
--   O  — Otto: владелец чужой фирмы;
--   S  — платформа (platform_admins) с сеансом поддержки в Zentrale, не участник;
--   D, F — Dora и Fritz: «Инвентарь: изменять» в Smoke Süd (пересчёт K3).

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
    raise exception 'SMOKE FAIL [%]', p_label;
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

-- Строка пересчёта по вещи (под ролью вызывающего, через RLS). volatile: stable
-- планировщик вычисляет заранее по снимку начала do-блока — строк, вставленных в
-- этом же блоке, он не видит.
create function smoke.line(p_count text, p_item text) returns uuid language plpgsql volatile as $$
declare v uuid;
begin
  select l.id into v from public.inventory_count_lines l
   where l.count_id = smoke.id(p_count) and l.item_id = smoke.id(p_item)
   order by l.line_no limit 1;
  if v is null then raise exception 'SMOKE FAIL: нет строки % / %', p_count, p_item; end if;
  return v;
end $$;

create function smoke.today() returns date language sql stable as $$
  select (now() at time zone 'Europe/Berlin')::date
$$;

grant execute on all functions in schema smoke to authenticated;

-- ═══ Сцена (postgres) ═══════════════════════════════════════════════════════
select smoke.put('L',  'a1000000-0000-4000-8000-000000000001'),
       smoke.put('C',  'a1000000-0000-4000-8000-000000000002'),
       smoke.put('V',  'a1000000-0000-4000-8000-000000000003'),
       smoke.put('N',  'a1000000-0000-4000-8000-000000000004'),
       smoke.put('O',  'a1000000-0000-4000-8000-000000000005'),
       smoke.put('S',  'a1000000-0000-4000-8000-000000000006'),
       smoke.put('D',  'a1000000-0000-4000-8000-000000000007'),
       smoke.put('F',  'a1000000-0000-4000-8000-000000000008'),
       smoke.put('A',  'b1000000-0000-4000-8000-000000000001'),
       smoke.put('A2', 'b1000000-0000-4000-8000-000000000002'),
       smoke.put('B',  'b1000000-0000-4000-8000-000000000003'),
       smoke.put('PA1', 'c1000000-0000-4000-8000-000000000001'),
       smoke.put('PA2', 'c1000000-0000-4000-8000-000000000002'),
       smoke.put('PA3', 'c1000000-0000-4000-8000-000000000003'),
       smoke.put('PS1', 'c1000000-0000-4000-8000-000000000004'),
       smoke.put('PS2', 'c1000000-0000-4000-8000-000000000005'),
       smoke.put('PB1', 'c1000000-0000-4000-8000-000000000006'),
       smoke.put('I1', 'd1000000-0000-4000-8000-000000000001'),
       smoke.put('I2', 'd1000000-0000-4000-8000-000000000002'),
       smoke.put('I3', 'd1000000-0000-4000-8000-000000000003'),
       smoke.put('I4', 'd1000000-0000-4000-8000-000000000004'),
       smoke.put('I5', 'd1000000-0000-4000-8000-000000000005'),
       smoke.put('I6', 'd1000000-0000-4000-8000-000000000006'),
       smoke.put('I7', 'd1000000-0000-4000-8000-000000000007'),
       smoke.put('I8', 'd1000000-0000-4000-8000-000000000008'),
       smoke.put('I9', 'd1000000-0000-4000-8000-000000000009'),
       smoke.put('I10', 'd1000000-0000-4000-8000-000000000010'),
       smoke.put('X1', 'e1000000-0000-4000-8000-000000000001'),
       smoke.put('X2', 'e1000000-0000-4000-8000-000000000002'),
       smoke.put('X3', 'e1000000-0000-4000-8000-000000000003'),
       smoke.put('X4', 'e1000000-0000-4000-8000-000000000004'),
       smoke.put('X5', 'e1000000-0000-4000-8000-000000000005'),
       smoke.put('E1', 'f1000000-0000-4000-8000-000000000001') \g /dev/null

do $$
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values
    (smoke.id('L'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-l@inventory.test', '{"full_name":"Lea Leiter"}', now(), now()),
    (smoke.id('C'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-c@inventory.test', '{"full_name":"Carl Zähler"}', now(), now()),
    (smoke.id('V'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-v@inventory.test', '{"full_name":"Vera Viewer"}', now(), now()),
    (smoke.id('N'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-n@inventory.test', '{"full_name":"Nina Ohnerecht"}', now(), now()),
    (smoke.id('O'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-o@inventory.test', '{"full_name":"Otto Fremd"}', now(), now()),
    (smoke.id('S'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-s@inventory.test', '{"full_name":"Support"}', now(), now()),
    (smoke.id('D'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-d@inventory.test', '{"full_name":"Dora Depot"}', now(), now()),
    (smoke.id('F'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-f@inventory.test', '{"full_name":"Fritz Fehlt"}', now(), now());

  insert into public.organizations (id, name, location_name) values
    (smoke.id('A'), 'Smoke GmbH', 'Zentrale'),
    (smoke.id('B'), 'Fremd GmbH', null);
  insert into public.organizations (id, name, parent_id) values
    (smoke.id('A2'), 'Smoke Süd', smoke.id('A'));

  insert into public.organization_members (organization_id, user_id, is_owner, module_access) values
    (smoke.id('A'),  smoke.id('L'), false, '{"inventory":"edit"}'),
    (smoke.id('A2'), smoke.id('L'), false, '{"inventory":"edit"}'),
    (smoke.id('A'),  smoke.id('C'), false, '{"inventory":"edit"}'),
    (smoke.id('A'),  smoke.id('V'), false, '{"inventory":"view"}'),
    (smoke.id('A'),  smoke.id('N'), false, '{"fleet":"edit"}'),
    (smoke.id('A2'), smoke.id('D'), false, '{"inventory":"edit"}'),
    (smoke.id('A2'), smoke.id('F'), false, '{"inventory":"edit"}'),
    (smoke.id('B'),  smoke.id('O'), true,  '{}');

  insert into public.platform_admins (user_id) values (smoke.id('S'));
  insert into public.platform_support_sessions (admin_user_id, organization_id, reason)
  values (smoke.id('S'), smoke.id('A'), 'smoke');

  insert into public.inventory_places (id, organization_id, name)
  values (smoke.id('PB1'), smoke.id('B'), 'Fremdlager');
end $$;

set local role authenticated;

-- ═══ 0. Реестр без пересчёта ════════════════════════════════════════════════
do $$
declare v numeric; v_status text;
begin
  perform smoke.as_user('L');
  insert into public.inventory_places (id, organization_id, name) values
    (smoke.id('PA1'), smoke.id('A'), 'Büro 1'),
    (smoke.id('PA2'), smoke.id('A'), 'Lager'),
    (smoke.id('PA3'), smoke.id('A'), 'Küche'),
    (smoke.id('PS1'), smoke.id('A2'), 'Halle'),
    (smoke.id('PS2'), smoke.id('A2'), 'Keller');

  insert into public.inventory_items (id, organization_id, kind, inventory_number, name, place_id, unit, quantity) values
    (smoke.id('I1'), smoke.id('A'), 'piece', 'M-1', 'Monitor', smoke.id('PA1'), 'pcs', 1),
    (smoke.id('I2'), smoke.id('A'), 'piece', 'M-2', 'Laptop', smoke.id('PA1'), 'pcs', 1),
    (smoke.id('I3'), smoke.id('A'), 'piece', 'M-3', 'Drucker', smoke.id('PA1'), 'pcs', 1),
    (smoke.id('I4'), smoke.id('A'), 'stock', 'P-1', 'Papier A4', smoke.id('PA2'), 'ream', 10),
    (smoke.id('I5'), smoke.id('A'), 'piece', 'M-5', 'Beamer', smoke.id('PA1'), 'pcs', 1),
    (smoke.id('I6'), smoke.id('A2'), 'piece', 'S-17', 'Schrank', smoke.id('PS1'), 'pcs', 1),
    (smoke.id('I7'), smoke.id('A'), 'piece', 'M-7', 'Stuhl', smoke.id('PA3'), 'pcs', 1),
    (smoke.id('I8'), smoke.id('A'), 'piece', 'M-8', 'Tablet', smoke.id('PA1'), 'pcs', 1),
    (smoke.id('I9'), smoke.id('A'), 'piece', 'M-9', 'Lampe', smoke.id('PA3'), 'pcs', 1),
    (smoke.id('I10'), smoke.id('A'), 'piece', '', 'Fehlanlage', smoke.id('PA3'), 'pcs', 1);

  -- Приход / расход / поправка.
  v := public.inventory_book_quantity(smoke.id('I4'), 'in', 5, smoke.today(), 'Lieferung');
  perform smoke.ok('0.1 приход 10+5 = 15', v = 15);
  perform smoke.expect('0.2 расход в минус', 'quantity_negative',
    $q$select public.inventory_book_quantity(smoke.id('I4'), 'out', 20, smoke.today(), null)$q$);
  perform smoke.expect('0.3 поправка без причины', 'reason_missing',
    $q$select public.inventory_book_quantity(smoke.id('I4'), 'correct', 12, smoke.today(), '  ')$q$);
  v := public.inventory_book_quantity(smoke.id('I4'), 'correct', 10, smoke.today(), 'Bestand geprüft');
  perform smoke.ok('0.3 поправка до 10', v = 10);
  perform smoke.ok('0.3 журнал: booked_in и corrected',
    (select count(*) from public.inventory_events e
      where e.item_id = smoke.id('I4') and e.kind in ('booked_in', 'corrected')) = 2);
  -- M3: NaN (в Postgres «NaN >= 0» — истина) не проходит ни функции, ни CHECK.
  perform smoke.expect('0.3a приход NaN', 'quantity_invalid',
    $q$select public.inventory_book_quantity(smoke.id('I4'), 'in', 'NaN', smoke.today(), null)$q$);
  perform smoke.expect('0.3b выручка NaN', 'quantity_invalid',
    $q$select public.inventory_dispose_item(smoke.id('I4'), 'sold', null, null, 'NaN')$q$);
  begin
    update public.inventory_items set min_quantity = 'NaN' where id = smoke.id('I4');
    raise exception 'SMOKE FAIL [0.3c минимум NaN прошёл]';
  exception when check_violation then
    raise notice 'ok  0.3c минимум NaN → CHECK';
  end;
  begin
    update public.inventory_items set unit_cost_net = 'NaN' where id = smoke.id('I4');
    raise exception 'SMOKE FAIL [0.3d цена NaN прошла]';
  exception when check_violation then
    raise notice 'ok  0.3d цена NaN → CHECK';
  end;
  perform smoke.expect('0.4 приход штучной', 'piece_quantity',
    $q$select public.inventory_book_quantity(smoke.id('I1'), 'in', 1, smoke.today(), null)$q$);
  -- 11а. Деловая дата не в будущем.
  perform smoke.expect('11a occurred_on завтра', 'occurred_on_future',
    $q$select public.inventory_book_quantity(smoke.id('I4'), 'in', 1, smoke.today() + 1, null)$q$);

  -- «Пропала» до пересчёта (для «Weiterhin vermisst»).
  perform public.inventory_set_missing(smoke.id('I5'), true, 'nicht auffindbar', smoke.today());
  select status into v_status from public.inventory_items where id = smoke.id('I5');
  perform smoke.ok('0.5 «Пропала»', v_status = 'missing');

  -- Перемещение внутри локации.
  perform public.inventory_move_item(smoke.id('I7'), smoke.id('PA2'), 'Ecke', null, smoke.today());
  perform smoke.ok('0.6 перемещение + событие moved',
    (select i.place_id = smoke.id('PA2') and i.place_detail = 'Ecke' from public.inventory_items i where i.id = smoke.id('I7'))
    and exists (select 1 from public.inventory_events e where e.item_id = smoke.id('I7') and e.kind = 'moved'
                 and e.from_place_name = 'Küche' and e.to_place_name = 'Lager'));
  perform smoke.expect('0.6 место другой локации', 'place_other_location',
    $q$select public.inventory_move_item(smoke.id('I7'), smoke.id('PS1'), null, null, null)$q$);

  -- Удаление добавленной по ошибке.
  perform public.inventory_delete_item(smoke.id('I10'));
  perform smoke.ok('0.7 удалена вещь без истории',
    not exists (select 1 from public.inventory_items where id = smoke.id('I10')));
  perform smoke.expect('0.7 удаление вещи с движением', 'item_has_history',
    $q$select public.inventory_delete_item(smoke.id('I7'))$q$);
end $$;

-- Права: просмотр, без права, чужая фирма.
do $$
declare r jsonb;
begin
  perform smoke.as_user('V');
  perform smoke.expect('0.8 просмотр: приход', 'no_right',
    $q$select public.inventory_book_quantity(smoke.id('I4'), 'in', 1, null, null)$q$);
  perform smoke.expect('0.8 просмотр: старт пересчёта', 'no_right',
    $q$select public.inventory_start_count(smoke.id('A'), 'x', 'stichtag', null, null, true, '')$q$);
  r := public.inventory_resolve_item(smoke.id('I1'));
  perform smoke.ok('0.8 QR: просмотр открывает',
    (r ->> 'can_open')::boolean and (r ->> 'organization_id')::uuid = smoke.id('A') and r ->> 'location_label' = 'Zentrale');

  perform smoke.as_user('N');
  perform smoke.expect('0.9 без права: приход', 'not_found',
    $q$select public.inventory_book_quantity(smoke.id('I4'), 'in', 1, null, null)$q$);
  r := public.inventory_resolve_item(smoke.id('I1'));
  perform smoke.ok('0.9 QR: участник без права → no_right без данных',
    r = '{"no_right": true}'::jsonb);

  perform smoke.as_user('O');
  perform smoke.expect('0.10 чужая фирма: приход', 'not_found',
    $q$select public.inventory_book_quantity(smoke.id('I4'), 'in', 1, null, null)$q$);
  perform smoke.ok('0.10 QR: чужая фирма → null', public.inventory_resolve_item(smoke.id('I1')) is null);
end $$;

-- ═══ 1–7, 12. Пересчёт K1 в Zentrale ═══════════════════════════════════════
do $$
declare v_k uuid; r jsonb;
begin
  perform smoke.as_user('L');
  v_k := public.inventory_start_count(smoke.id('A'), 'Jahresinventur', 'stichtag', null, null, true, 'Alles zählen');
  perform smoke.put('K1', v_k);
  perform smoke.ok('1.0 снимок: 8 строк, номер 1, день снимка сегодня',
    (select count(*) from public.inventory_count_lines where count_id = v_k) = 8
    and (select count_no = 1 and snapshot_on = smoke.today() and status = 'counting' and started_by_name = 'Lea Leiter'
           from public.inventory_counts where id = v_k));
  perform smoke.expect('1.0 второй открытый пересчёт', 'count_open',
    $q$select public.inventory_start_count(smoke.id('A'), 'noch einer', 'stichtag', null, null, true, '')$q$);

  -- 4. Inventursperre.
  perform smoke.expect('4a списание', 'item_in_open_count',
    $q$select public.inventory_dispose_item(smoke.id('I1'), 'sold', null, null, null)$q$);
  perform smoke.expect('4b «Пропала»', 'item_in_open_count',
    $q$select public.inventory_set_missing(smoke.id('I1'), true, null, null)$q$);
  perform smoke.expect('4c приход', 'item_in_open_count',
    $q$select public.inventory_book_quantity(smoke.id('I4'), 'in', 1, null, null)$q$);
  perform smoke.expect('4d единица', 'item_in_open_count',
    $q$update public.inventory_items set unit = 'box' where id = smoke.id('I4')$q$);
  perform smoke.expect('4d уточнение места (M2)', 'item_in_open_count',
    $q$update public.inventory_items set place_detail = 'Regal 3' where id = smoke.id('I1')$q$);
  update public.inventory_items set note = 'Kratzer' where id = smoke.id('I1');
  perform smoke.ok('4d описание открыто', (select note = 'Kratzer' from public.inventory_items where id = smoke.id('I1')));
  perform smoke.expect('4e перемещение', 'item_in_open_count',
    $q$select public.inventory_move_item(smoke.id('I1'), smoke.id('PA2'), null, null, null)$q$);
  perform smoke.expect('4f удаление', 'item_in_open_count',
    $q$select public.inventory_delete_item(smoke.id('I1'))$q$);
  perform smoke.expect('4g перенос в локацию', 'item_in_open_count',
    $q$select public.inventory_move_item_to_location(smoke.id('I1'), smoke.id('A2'), smoke.id('PS1'), null)$q$);

  -- 1. Повтор отметки с тем же id.
  r := public.inventory_record_entry(v_k, smoke.id('E1'), smoke.line('K1', 'I1'), 1, null, 'good', null, false, now());
  perform smoke.ok('1a первая отметка', (r ->> 'duplicate')::boolean = false and (r ->> 'line_id')::uuid = smoke.line('K1', 'I1'));
  r := public.inventory_record_entry(v_k, smoke.id('E1'), smoke.line('K1', 'I1'), 1, null, 'good', null, false, now());
  perform smoke.ok('1b повтор → duplicate', (r ->> 'duplicate')::boolean = true and (r ->> 'line_id')::uuid = smoke.line('K1', 'I1'));
  perform smoke.ok('1c отметка одна',
    (select count(*) from public.inventory_count_entries where id = smoke.id('E1')) = 1
    and (select count(*) from public.inventory_count_entries where line_id = smoke.line('K1', 'I1')) = 1);
  perform smoke.expect('1d штучная 2', 'piece_quantity',
    $q$select public.inventory_record_entry(smoke.id('K1'), gen_random_uuid(), smoke.line('K1', 'I1'), 2, null, null, null, false, null)$q$);
  perform smoke.expect('1e минус', 'quantity_negative',
    $q$select public.inventory_record_entry(smoke.id('K1'), gen_random_uuid(), smoke.line('K1', 'I4'), -1, null, null, null, false, null)$q$);
  perform smoke.expect('1e NaN', 'quantity_invalid',
    $q$select public.inventory_record_entry(smoke.id('K1'), gen_random_uuid(), smoke.line('K1', 'I4'), 'NaN', null, null, null, false, null)$q$);
  perform smoke.expect('1f место другой локации', 'place_other_location',
    $q$select public.inventory_record_entry(smoke.id('K1'), gen_random_uuid(), smoke.line('K1', 'I1'), 1, smoke.id('PS1'), null, null, false, null)$q$);
end $$;

-- Второй считающий.
do $$
declare v_k uuid := smoke.id('K1'); r jsonb; v_num text;
begin
  perform smoke.as_user('C');
  perform public.inventory_record_entry(v_k, gen_random_uuid(), smoke.line('K1', 'I2'), 0, null, null, null, false, now());
  perform public.inventory_record_entry(v_k, gen_random_uuid(), smoke.line('K1', 'I3'), 1, smoke.id('PA2'), null, null, false, now());
  perform public.inventory_record_entry(v_k, gen_random_uuid(), smoke.line('K1', 'I4'), 8, null, null, null, false, now());
  perform public.inventory_record_entry(v_k, gen_random_uuid(), smoke.line('K1', 'I5'), 0, null, null, null, false, now());
  perform public.inventory_record_entry(v_k, gen_random_uuid(), smoke.line('K1', 'I7'), 1, null, null, null, false, now());

  -- 2. Повтор добавления с тем же id вещи.
  r := public.inventory_add_item_during_count(v_k, smoke.id('X1'), 'piece', 'Kaffeemaschine', '', 1, 'pcs', smoke.id('PA3'));
  perform smoke.ok('2a добавлена при обходе', (r ->> 'duplicate')::boolean = false and (r ->> 'item_id')::uuid = smoke.id('X1'));
  r := public.inventory_add_item_during_count(v_k, smoke.id('X1'), 'piece', 'Kaffeemaschine', '', 1, 'pcs', smoke.id('PA3'));
  perform smoke.ok('2b повтор → duplicate', (r ->> 'duplicate')::boolean = true and (r ->> 'item_id')::uuid = smoke.id('X1'));
  select inventory_number into v_num from public.inventory_items where id = smoke.id('X1');
  perform smoke.ok('2c вещь одна, номер INV-, событие created со ссылкой на пересчёт',
    (select count(*) from public.inventory_items where id = smoke.id('X1')) = 1
    and v_num like 'INV-%'
    and (select count(*) from public.inventory_count_lines where count_id = v_k and item_id = smoke.id('X1') and source = 'added') = 1
    and exists (select 1 from public.inventory_events e where e.item_id = smoke.id('X1') and e.kind = 'created' and e.count_id = v_k)
    and (select count(*) from public.inventory_count_entries e where e.line_id = smoke.line('K1', 'X1') and e.counted_qty = 1) = 1);

  -- I1. Строка обхода: «нет» (0) у неё не бывает — только «Добавлено по ошибке».
  perform smoke.expect('2d строка обхода: отметка 0', 'added_line_zero',
    $q$select public.inventory_record_entry(smoke.id('K1'), gen_random_uuid(), smoke.line('K1', 'X1'), 0, null, null, null, false, null)$q$);
  perform smoke.expect('2e добавить по количеству 0', 'added_line_zero',
    $q$select public.inventory_add_item_during_count(smoke.id('K1'), gen_random_uuid(), 'stock', 'Leer', '', 0, 'pack', smoke.id('PA2'))$q$);
  perform smoke.expect('2e добавить NaN', 'quantity_invalid',
    $q$select public.inventory_add_item_during_count(smoke.id('K1'), gen_random_uuid(), 'stock', 'Leer', '', 'NaN', 'pack', smoke.id('PA2'))$q$);
  perform public.inventory_add_item_during_count(v_k, smoke.id('X5'), 'stock', 'Toner', '', 5, 'pack', smoke.id('PA2'));
  perform smoke.expect('2f строка обхода по количеству: отметка 0', 'added_line_zero',
    $q$select public.inventory_record_entry(smoke.id('K1'), gen_random_uuid(), smoke.line('K1', 'X5'), 0, null, null, null, false, null)$q$);
  -- Поправка «Записать» после добавления: закрытие выровняет остаток до 7.
  perform public.inventory_record_entry(v_k, gen_random_uuid(), smoke.line('K1', 'X5'), 7, null, null, null, false, now());

  -- 3. Номер другой локации: у Carl нет права в Smoke Süd.
  r := public.inventory_add_item_during_count(v_k, smoke.id('X2'), 'piece', 'Schrank', 's-17', 1, 'pcs', smoke.id('PA3'));
  perform smoke.ok('3a other_location без права переноса, чужая локация не названа',
    (r -> 'other_location' ->> 'item_id')::uuid = smoke.id('I6')
    and r -> 'other_location' ->> 'location_label' is null
    and (r -> 'other_location' ->> 'can_move')::boolean = false
    and not exists (select 1 from public.inventory_items where id = smoke.id('X2')));

  -- 7. Дубли обхода.
  perform public.inventory_add_item_during_count(v_k, smoke.id('X3'), 'piece', 'Tablet (doppelt)', '', 1, 'pcs', smoke.id('PA1'));
  perform public.inventory_add_item_during_count(v_k, smoke.id('X4'), 'piece', 'Irrtum', '', 1, 'pcs', smoke.id('PA3'));
end $$;

-- Лея: перенос «сюда» из другой локации, дубли, сеанс поддержки.
do $$
declare v_k uuid := smoke.id('K1'); r jsonb; v_lx3 uuid; v_lx4 uuid;
begin
  perform smoke.as_user('L');
  r := public.inventory_add_item_during_count(v_k, smoke.id('X2'), 'piece', 'Schrank', 'S-17', 1, 'pcs', smoke.id('PA3'));
  perform smoke.ok('3b other_location с правом переноса и названием локации',
    (r -> 'other_location' ->> 'can_move')::boolean = true and r -> 'other_location' ->> 'location_label' = 'Smoke Süd');
  -- R13: обычный перенос в место, которое сейчас считают, — нет.
  perform smoke.expect('3b перенос в рамку открытого пересчёта', 'target_in_open_count',
    $q$select public.inventory_move_item_to_location(smoke.id('I6'), smoke.id('A'), smoke.id('PA3'), null)$q$);
  -- «Перенести сюда» — перенос и строка обхода одной транзакцией.
  r := public.inventory_move_item_here(v_k, smoke.id('I6'), smoke.id('PA3'), null, 'bei Inventur gefunden');
  perform smoke.ok('3c после переноса — строка на эту вещь',
    (r ->> 'item_id')::uuid = smoke.id('I6') and (r ->> 'duplicate')::boolean = false
    and (select organization_id = smoke.id('A') and place_id = smoke.id('PA3') from public.inventory_items where id = smoke.id('I6'))
    and exists (select 1 from public.inventory_events e where e.item_id = smoke.id('I6') and e.kind = 'relocated' and e.note = 'bei Inventur gefunden')
    and not exists (select 1 from public.inventory_items where id = smoke.id('X2')));
  -- Повтор «Перенести сюда» (вещь уже здесь) — не «уже текущая локация», а та же строка.
  r := public.inventory_move_item_here(v_k, smoke.id('I6'), smoke.id('PA3'), null, null);
  perform smoke.ok('3d повтор «Перенести сюда» → duplicate', (r ->> 'item_id')::uuid = smoke.id('I6') and (r ->> 'duplicate')::boolean = true);
  r := public.inventory_add_item_during_count(v_k, smoke.id('X2'), 'piece', 'Schrank', 'S-17', 1, 'pcs', smoke.id('PA3'));
  perform smoke.ok('3d повтор добавления → duplicate', (r ->> 'item_id')::uuid = smoke.id('I6') and (r ->> 'duplicate')::boolean = true);
  perform smoke.expect('3e номер из снимка этой локации', 'number_taken_here',
    $q$select public.inventory_add_item_during_count(smoke.id('K1'), gen_random_uuid(), 'piece', 'Monitor', 'm-1', 1, 'pcs', smoke.id('PA1'))$q$);

  -- 7. «Добавлено по ошибке» и «Это та же вещь».
  v_lx3 := smoke.line('K1', 'X3');
  v_lx4 := smoke.line('K1', 'X4');
  perform smoke.put('LX3', v_lx3);
  perform smoke.put('LX4', v_lx4);
  perform smoke.expect('7a снять без причины', 'reason_missing',
    format('select public.inventory_withdraw_added_line(%L, %L)', v_lx4, ' '));
  perform public.inventory_withdraw_added_line(v_lx4, 'doppelt erfasst');
  perform smoke.ok('7a вещь удалена, строка снята',
    not exists (select 1 from public.inventory_items where id = smoke.id('X4'))
    and (select withdrawn_at is not null and withdrawn_reason = 'doppelt erfasst' and item_id is null
           from public.inventory_count_lines where id = v_lx4));
  perform smoke.expect('7b снять строку снимка', 'line_not_added',
    $q$select public.inventory_withdraw_added_line(smoke.line('K1', 'I1'), 'x')$q$);
  perform public.inventory_link_same_item(v_lx3, smoke.line('K1', 'I8'));
  perform smoke.ok('7c «та же вещь»: дубль удалён, строка привязана',
    not exists (select 1 from public.inventory_items where id = smoke.id('X3'))
    and (select same_as_line_id = smoke.line('K1', 'I8') from public.inventory_count_lines where id = v_lx3));
end $$;

-- 12. Сеанс поддержки: отметки и подписи — нет.
do $$
begin
  perform smoke.as_user('S');
  perform smoke.expect('12a отметка из сеанса поддержки', 'support_session_forbidden',
    $q$select public.inventory_record_entry(smoke.id('K1'), gen_random_uuid(), smoke.line('K1', 'I9'), 1, null, null, null, false, null)$q$);
  perform smoke.expect('12b добавление из сеанса поддержки', 'support_session_forbidden',
    $q$select public.inventory_add_item_during_count(smoke.id('K1'), gen_random_uuid(), 'piece', 'x', '', 1, 'pcs', smoke.id('PA1'))$q$);
  perform smoke.expect('12c подпись из сеанса поддержки', 'support_session_forbidden',
    format('select public.inventory_add_signature(%L, %L, %L, %L, %L)', smoke.id('K1'), 'leader', smoke.id('L'), 'Lea',
           smoke.id('A') || '/inventur/' || smoke.id('K1') || '/s.png'));
  perform smoke.expect('12d «не может подписать» из сеанса поддержки', 'support_session_forbidden',
    format('select public.inventory_mark_signature_unable(%L, %L, %L, %L)', smoke.id('K1'), smoke.id('C'), 'Carl', 'krank'));
  -- R4/R6: всё, что формирует протокол, — не из сеанса поддержки.
  perform smoke.expect('12e старт из сеанса поддержки', 'support_session_forbidden',
    $q$select public.inventory_start_count(smoke.id('A'), 'Support', 'stichtag', null, null, true, '')$q$);
  perform smoke.expect('12f статус из сеанса поддержки', 'support_session_forbidden',
    $q$select public.inventory_set_count_status(smoke.id('K1'), 'review')$q$);
  perform smoke.expect('12g причина из сеанса поддержки', 'support_session_forbidden',
    $q$select public.inventory_set_line_resolution(smoke.line('K1', 'I2'), 'lost', null, false)$q$);
  perform smoke.expect('12h снять строку из сеанса поддержки', 'support_session_forbidden',
    $q$select public.inventory_withdraw_added_line(smoke.line('K1', 'X1'), 'x')$q$);
  perform smoke.expect('12i «та же вещь» из сеанса поддержки', 'support_session_forbidden',
    $q$select public.inventory_link_same_item(smoke.line('K1', 'X1'), smoke.line('K1', 'I9'))$q$);
  perform smoke.expect('12j «остальное не найдено» из сеанса поддержки', 'support_session_forbidden',
    $q$select public.inventory_mark_rest_missing(smoke.id('K1'), null, 'lost')$q$);
  perform smoke.expect('12k закрытие из сеанса поддержки', 'support_session_forbidden',
    $q$select public.inventory_close_count(smoke.id('K1'))$q$);
  perform smoke.expect('12l аннулирование из сеанса поддержки', 'support_session_forbidden',
    $q$select public.inventory_annul_count(smoke.id('K1'), 'Support')$q$);
end $$;

-- 5. Проверка и закрытие.
do $$
declare v_k uuid := smoke.id('K1'); v_path text; n integer;
begin
  perform smoke.as_user('L');
  v_path := smoke.id('A') || '/inventur/' || v_k || '/';
  perform smoke.expect('5.0 «остальное не найдено» в счёте', 'count_not_open',
    $q$select public.inventory_mark_rest_missing(smoke.id('K1'), null, 'lost')$q$);
  perform smoke.expect('5.1 закрытие с непосчитанной строкой', 'lines_open',
    $q$select public.inventory_close_count(smoke.id('K1'))$q$);
  perform public.inventory_set_count_status(v_k, 'review');
  perform smoke.ok('5.2 review', (select status = 'review' and review_started_at is not null from public.inventory_counts where id = v_k));

  n := public.inventory_mark_rest_missing(v_k, null, 'lost');
  perform smoke.ok('5.3 «остальное не найдено»: одна строка, причина lost',
    n = 1 and (select difference_reason = 'lost' from public.inventory_count_lines where id = smoke.line('K1', 'I9'))
    and (select counted_qty = 0 and counted_by = smoke.id('L') from public.inventory_count_entries where line_id = smoke.line('K1', 'I9')));

  perform smoke.expect('5.4 штучная пропала без причины', 'reason_missing',
    $q$select public.inventory_close_count(smoke.id('K1'))$q$);
  perform public.inventory_set_line_resolution(smoke.line('K1', 'I2'), 'stolen', 'nicht auffindbar', false);
  perform public.inventory_set_line_resolution(smoke.line('K1', 'I3'), null, null, true);
  perform smoke.expect('5.5 без подписей', 'counter_signature_missing',
    $q$select public.inventory_close_count(smoke.id('K1'))$q$);

  perform smoke.expect('5.6 подписант не из фирмы', 'not_company_member',
    format('select public.inventory_add_signature(%L, %L, %L, %L, %L)', v_k, 'counter', smoke.id('O'), 'Otto', v_path || 'o.png'));
  perform smoke.expect('5.6 путь подписи не этого пересчёта', 'signature_path_invalid',
    format('select public.inventory_add_signature(%L, %L, %L, %L, %L)', v_k, 'leader', smoke.id('L'), 'Lea', smoke.id('A') || '/inventur/x/l.png'));
  perform public.inventory_add_signature(v_k, 'leader', smoke.id('L'), 'Lea Leiter', v_path || 'l.png');
  -- Подпись Carl на телефоне Леи (captured_by = Лея).
  perform smoke.put('SIG_C1', public.inventory_add_signature(v_k, 'counter', smoke.id('C'), '', v_path || 'c1.png'));
  perform smoke.ok('5.7 подпись на чужом устройстве: captured_by, имя снимком',
    (select captured_by = smoke.id('L') and signer_name = 'Carl Zähler' and status = 'signed'
       from public.inventory_count_signatures where id = smoke.id('SIG_C1')));
  perform smoke.expect('5.8 «не может подписать» — не считал', 'not_found',
    format('select public.inventory_mark_signature_unable(%L, %L, %L, %L)', v_k, smoke.id('N'), 'Nina', 'krank'));
  perform smoke.expect('5.9 отмена подписи без причины', 'reason_missing',
    format('select public.inventory_void_signature(%L, %L)', smoke.id('SIG_C1'), ''));
end $$;

-- Новая отметка Carl после подписи → подпись устарела.
do $$
declare v_k uuid := smoke.id('K1');
begin
  perform smoke.as_user('C');
  perform smoke.expect('5.10 отметка в проверке без причины', 'reason_missing',
    $q$select public.inventory_record_entry(smoke.id('K1'), gen_random_uuid(), smoke.line('K1', 'I4'), 8, null, null, '', false, null)$q$);
  perform public.inventory_record_entry(v_k, gen_random_uuid(), smoke.line('K1', 'I4'), 8, null, null, 'nachgezählt', false, now());
  perform smoke.ok('5.10 отметка в проверке пишет причину поправки',
    exists (select 1 from public.inventory_count_entries where count_id = v_k and correction_reason = 'nachgezählt'));
  perform smoke.as_user('L');
  perform smoke.expect('5.11 подпись устарела', 'counter_signature_stale',
    $q$select public.inventory_close_count(smoke.id('K1'))$q$);

  -- Пересчитать заново (Nachzählung).
  perform public.inventory_set_count_status(v_k, 'counting');
  perform smoke.as_user('C');
  perform public.inventory_record_entry(v_k, gen_random_uuid(), smoke.line('K1', 'I4'), 8, null, null, null, false, now());
  perform smoke.ok('5.12 отметка после возврата — пересчёт заново',
    (select is_recount from public.inventory_count_entries
      where count_id = v_k and line_id = smoke.line('K1', 'I4')
      order by created_at desc, id desc limit 1));
  perform smoke.as_user('L');
  perform public.inventory_set_count_status(v_k, 'review');
  -- Carl подписывает снова: прежняя подпись снимается сама.
  perform public.inventory_add_signature(v_k, 'counter', smoke.id('C'), 'Carl Zähler',
    smoke.id('A') || '/inventur/' || v_k || '/c2.png');
  perform smoke.ok('5.13 новая подпись заменила старую',
    (select count(*) from public.inventory_count_signatures where count_id = v_k and signer_user_id = smoke.id('C') and status = 'signed') = 1
    and (select status = 'voided' from public.inventory_count_signatures where id = smoke.id('SIG_C1')));
end $$;

do $$
declare v_k uuid := smoke.id('K1'); r jsonb; v_day date;
begin
  perform smoke.as_user('L');
  r := public.inventory_close_count(v_k);
  perform smoke.ok('5.14 закрыто', (r ->> 'already_closed')::boolean = false
    and (select status = 'closed' and closed_by = smoke.id('L') and leader_name = 'Lea Leiter' from public.inventory_counts where id = v_k));
  perform smoke.ok('5.14 итоги в ответе',
    (r -> 'results' ->> 'ok')::int = 3 and (r -> 'results' ->> 'missing')::int = 3
    and (r -> 'results' ->> 'still_missing')::int = 1 and (r -> 'results' ->> 'moved')::int = 1
    and (r -> 'results' ->> 'recorded')::int = 2 and (r -> 'results' ->> 'found')::int = 1);
  r := public.inventory_close_count(v_k);
  perform smoke.ok('5.15 повтор закрытия → already_closed', (r ->> 'already_closed')::boolean = true);

  select snapshot_on into v_day from public.inventory_counts where id = v_k;
  -- Итоги строк.
  perform smoke.ok('5.16 ok', (select result = 'ok' and difference = 0 from public.inventory_count_lines where id = smoke.line('K1', 'I1')));
  perform smoke.ok('5.16 missing (штучная, причина stolen)',
    (select result = 'missing' and difference = -1 and difference_reason = 'stolen' from public.inventory_count_lines where id = smoke.line('K1', 'I2')));
  perform smoke.ok('5.16 moved', (select result = 'moved' from public.inventory_count_lines where id = smoke.line('K1', 'I3')));
  perform smoke.ok('5.16 по количеству: −2, причина по умолчанию consumption',
    (select result = 'missing' and counted_qty = 8 and difference = -2 and difference_reason = 'consumption'
       from public.inventory_count_lines where id = smoke.line('K1', 'I4')));
  perform smoke.ok('5.16 recorded', (select result = 'recorded' and difference is null from public.inventory_count_lines where id = smoke.line('K1', 'X1')));
  perform smoke.ok('5.16 I1: строка обхода по количеству выровняла остаток (5 → 7) событием counted',
    (select result = 'recorded' and counted_qty = 7 from public.inventory_count_lines where id = smoke.line('K1', 'X5'))
    and (select quantity = 7 from public.inventory_items where id = smoke.id('X5'))
    and exists (select 1 from public.inventory_events where item_id = smoke.id('X5') and kind = 'counted'
                 and count_id = v_k and qty_delta = 2 and qty_after = 7));
  perform smoke.ok('5.16 found (перенесена сюда)', (select result = 'found' from public.inventory_count_lines where id = smoke.line('K1', 'I6')));
  perform smoke.ok('5.16 «та же вещь» засчитала строку снимка',
    (select result = 'ok' and counted_qty = 1 from public.inventory_count_lines where id = smoke.line('K1', 'I8')));
  perform smoke.ok('5.16 снятые строки без итога',
    (select count(*) from public.inventory_count_lines where id in (smoke.id('LX3'), smoke.id('LX4')) and result is null) = 2);

  -- Реестр.
  perform smoke.ok('5.17 реестр: пропала, перенесена, остаток 8, отметка пересчёта',
    (select status = 'missing' from public.inventory_items where id = smoke.id('I2'))
    and (select place_id = smoke.id('PA2') from public.inventory_items where id = smoke.id('I3'))
    and (select quantity = 8 from public.inventory_items where id = smoke.id('I4'))
    and (select last_count_id = v_k and last_counted_at is not null from public.inventory_items where id = smoke.id('I1')));
  -- События закрытия датированы днём снимка и ссылаются на пересчёт.
  perform smoke.ok('5.18 события закрытия: occurred_on = день снимка',
    exists (select 1 from public.inventory_events where item_id = smoke.id('I2') and kind = 'marked_missing' and count_id = v_k and occurred_on = v_day and reason = 'stolen')
    and exists (select 1 from public.inventory_events where item_id = smoke.id('I3') and kind = 'moved' and count_id = v_k and occurred_on = v_day and to_place_name = 'Lager')
    and exists (select 1 from public.inventory_events where item_id = smoke.id('I4') and kind = 'counted' and count_id = v_k and occurred_on = v_day and qty_delta = -2 and qty_after = 8)
    and not exists (select 1 from public.inventory_events where count_id = v_k and occurred_on <> v_day and kind <> 'created'));

  -- 6. «Weiterhin vermisst»: без причины и без второго минуса.
  perform smoke.ok('6 still_missing без причины и без события',
    (select result = 'still_missing' and difference_reason is null and difference is null
       from public.inventory_count_lines where id = smoke.line('K1', 'I5'))
    and (select status = 'missing' from public.inventory_items where id = smoke.id('I5'))
    and not exists (select 1 from public.inventory_events where item_id = smoke.id('I5') and count_id = v_k));

  -- Закрытый окончателен.
  perform smoke.expect('8a отметка в закрытом', 'count_not_open',
    $q$select public.inventory_record_entry(smoke.id('K1'), gen_random_uuid(), smoke.line('K1', 'I1'), 1, null, null, 'x', false, null)$q$);
  perform smoke.expect('8b аннулировать закрытый', 'count_closed_final',
    $q$select public.inventory_annul_count(smoke.id('K1'), 'Fehler')$q$);
  perform smoke.expect('8c причина в закрытом', 'count_not_open',
    $q$select public.inventory_set_line_resolution(smoke.line('K1', 'I2'), 'lost', null, false)$q$);
end $$;

-- 11б. Даты после закрытого пересчёта; списание и восстановление.
do $$
begin
  perform smoke.as_user('L');
  perform smoke.expect('11b приход раньше пересчёта', 'occurred_on_before_count',
    $q$select public.inventory_book_quantity(smoke.id('I4'), 'in', 1, smoke.today() - 1, null)$q$);
  perform smoke.ok('11b приход днём пересчёта', public.inventory_book_quantity(smoke.id('I4'), 'in', 2, smoke.today(), null) = 10);
  perform smoke.expect('11c списание раньше пересчёта, нашедшего вещь', 'dispose_before_count',
    $q$select public.inventory_dispose_item(smoke.id('I1'), 'defect', smoke.today() - 1, null, null)$q$);
  perform smoke.expect('11c списание без причины', 'reason_missing',
    $q$select public.inventory_dispose_item(smoke.id('I2'), null, smoke.today(), null, null)$q$);
  -- Пропавшую (пересчёт её не нашёл) списать задним числом можно.
  perform public.inventory_dispose_item(smoke.id('I2'), 'stolen', smoke.today() - 1, 'Anzeige erstattet', null);
  perform smoke.ok('11d списана',
    (select status = 'disposed' and disposed_on = smoke.today() - 1 and disposal_reason = 'stolen' from public.inventory_items where id = smoke.id('I2'))
    and exists (select 1 from public.inventory_events where item_id = smoke.id('I2') and kind = 'disposed' and occurred_on = smoke.today() - 1));
  perform smoke.expect('11e списанную двигать', 'item_disposed',
    $q$select public.inventory_move_item(smoke.id('I2'), smoke.id('PA2'), null, null, null)$q$);
  perform smoke.expect('11f восстановить без причины', 'reason_missing',
    $q$select public.inventory_restore_item(smoke.id('I2'), '', null)$q$);
  perform public.inventory_restore_item(smoke.id('I2'), 'irrtümlich ausgebucht', null);
  perform smoke.ok('11f восстановлена',
    (select status = 'active' and disposed_on is null and disposal_reason is null from public.inventory_items where id = smoke.id('I2'))
    and exists (select 1 from public.inventory_events where item_id = smoke.id('I2') and kind = 'restored' and reason = 'irrtümlich ausgebucht'));

  -- Удаление вещей с историей.
  perform smoke.expect('7d удалить вещь из закрытого пересчёта', 'item_has_history',
    $q$select public.inventory_delete_item(smoke.id('X1'))$q$);
end $$;

-- 10. Перенос в другую локацию фирмы.
do $$
begin
  perform smoke.as_user('C');
  perform smoke.expect('10a без права в целевой', 'no_right',
    $q$select public.inventory_move_item_to_location(smoke.id('I7'), smoke.id('A2'), smoke.id('PS1'), null)$q$);
  perform smoke.as_user('L');
  perform smoke.expect('10b в чужую фирму', 'target_other_company',
    $q$select public.inventory_move_item_to_location(smoke.id('I7'), smoke.id('B'), smoke.id('PB1'), null)$q$);
  perform smoke.expect('10c место не целевой локации', 'place_other_location',
    $q$select public.inventory_move_item_to_location(smoke.id('I7'), smoke.id('A2'), smoke.id('PA1'), null)$q$);
  perform public.inventory_move_item_to_location(smoke.id('I7'), smoke.id('A2'), smoke.id('PS1'), 'Umzug');
  perform smoke.ok('10d вещь и журнал в Smoke Süd, событие relocated со снимком названий',
    (select organization_id = smoke.id('A2') and place_id = smoke.id('PS1') and company_id = smoke.id('A')
       from public.inventory_items where id = smoke.id('I7'))
    and not exists (select 1 from public.inventory_events where item_id = smoke.id('I7') and organization_id <> smoke.id('A2'))
    and exists (select 1 from public.inventory_events where item_id = smoke.id('I7') and kind = 'relocated'
                  and from_org_name = 'Zentrale' and to_org_name = 'Smoke Süd'
                  and from_place_name = 'Lager' and to_place_name = 'Halle' and note = 'Umzug'));
end $$;

-- Места в рамке открытого пересчёта; аннулирование.
do $$
declare v_k2 uuid;
begin
  perform smoke.as_user('L');
  v_k2 := public.inventory_start_count(smoke.id('A2'), 'Keller', 'permanent', smoke.today(), array[smoke.id('PS2')], false, '');
  perform smoke.put('K2', v_k2);
  perform smoke.ok('13a пересчёт пустого места', (select count(*) from public.inventory_count_lines where count_id = v_k2) = 0);
  perform smoke.expect('13b удалить место из рамки открытого пересчёта', 'count_open',
    $q$delete from public.inventory_places where id = smoke.id('PS2')$q$);
  perform smoke.expect('13c в архив место из рамки открытого пересчёта', 'count_open',
    $q$update public.inventory_places set archived_at = now() where id = smoke.id('PS2')$q$);
  perform smoke.expect('13d удалить место с вещами', 'place_not_empty',
    $q$delete from public.inventory_places where id = smoke.id('PS1')$q$);
  -- Шов 4: в архив — только пустое место (держит база, не только экран).
  perform smoke.expect('13d2 в архив место с вещами', 'place_not_empty',
    $q$update public.inventory_places set archived_at = now() where id = smoke.id('PS1')$q$);
  -- R13: вещь не въезжает в место, которое сейчас считают, — ни внутри локации, ни переносом.
  perform smoke.expect('13h перемещение в место открытого пересчёта', 'target_in_open_count',
    $q$select public.inventory_move_item(smoke.id('I7'), smoke.id('PS2'), null, null, null)$q$);
  perform smoke.expect('13i перенос в место открытого пересчёта', 'target_in_open_count',
    $q$select public.inventory_move_item_to_location(smoke.id('I1'), smoke.id('A2'), smoke.id('PS2'), null)$q$);
  perform public.inventory_move_item(smoke.id('I7'), smoke.id('PS1'), 'Regal', null, null);
  perform smoke.ok('13j уточнение места вне рамки — можно',
    (select place_detail = 'Regal' from public.inventory_items where id = smoke.id('I7')));
  -- M2 + шов 5: вещь в строке обхода заперта (уточнение места), снятая строка — нет.
  perform public.inventory_add_item_during_count(v_k2, null, 'piece', 'Stuhl', 'M-7', 1, 'pcs', smoke.id('PS1'));
  perform smoke.expect('13k уточнение места вещи из строки обхода', 'item_in_open_count',
    $q$update public.inventory_items set place_detail = 'Tür' where id = smoke.id('I7')$q$);
  perform public.inventory_withdraw_added_line(smoke.line('K2', 'I7'), 'falsch gescannt');
  update public.inventory_items set place_detail = 'Tür' where id = smoke.id('I7');
  perform smoke.ok('13l строка снята — вещь осталась и больше не заперта',
    (select place_detail = 'Tür' from public.inventory_items where id = smoke.id('I7')));
  perform smoke.expect('13e аннулировать без причины', 'reason_missing',
    format('select public.inventory_annul_count(%L, %L)', v_k2, ''));
  perform public.inventory_annul_count(v_k2, 'versehentlich gestartet');
  perform smoke.ok('13f аннулирован', (select status = 'annulled' and annul_reason = 'versehentlich gestartet' and annulled_by = smoke.id('L')
                                         from public.inventory_counts where id = v_k2));
  delete from public.inventory_places where id = smoke.id('PS2');
  perform smoke.ok('13g после аннулирования место удаляется', not exists (select 1 from public.inventory_places where id = smoke.id('PS2')));
end $$;

-- ═══ 14. K3 в Smoke Süd: «не может подписать», удалённый аккаунт, закрытие из счёта ═
do $$
declare v_k3 uuid; v_path text;
begin
  perform smoke.as_user('L');
  v_k3 := public.inventory_start_count(smoke.id('A2'), 'Süd', 'stichtag', null, null, true, '');
  perform smoke.put('K3', v_k3);
  v_path := smoke.id('A2') || '/inventur/' || v_k3 || '/';
  perform smoke.ok('14a снимок K3: одна строка (Stuhl)',
    (select count(*) from public.inventory_count_lines where count_id = v_k3) = 1);

  perform smoke.as_user('D');
  perform public.inventory_record_entry(v_k3, gen_random_uuid(), smoke.line('K3', 'I7'), 1, null, null, null, false, now());
  perform public.inventory_add_signature(v_k3, 'counter', smoke.id('D'), '', v_path || 'd.png');
  perform smoke.as_user('F');
  perform public.inventory_record_entry(v_k3, gen_random_uuid(), smoke.line('K3', 'I7'), 1, null, null, null, false, now());

  perform smoke.as_user('L');
  perform smoke.expect('14b Fritz не подписал', 'counter_signature_missing',
    $q$select public.inventory_close_count(smoke.id('K3'))$q$);
  perform smoke.put('SIG_F', public.inventory_mark_signature_unable(v_k3, smoke.id('F'), null, 'langzeitkrank'));
  perform smoke.ok('14c «Unterschrift nicht möglich»: имя из отметок, причина, captured_by',
    (select status = 'unable' and signer_name = 'Fritz Fehlt' and unable_reason = 'langzeitkrank' and captured_by = smoke.id('L')
       from public.inventory_count_signatures where id = smoke.id('SIG_F')));
  perform public.inventory_add_signature(v_k3, 'leader', smoke.id('L'), 'Lea Leiter', v_path || 'l.png');
  perform smoke.ok('14d K3 всё ещё в счёте', (select status = 'counting' from public.inventory_counts where id = v_k3));
end $$;

-- Аккаунт Доры удалён, пока пересчёт открыт (служебная роль).
reset role;
do $$
begin
  delete from auth.users where id = smoke.id('D');
  perform smoke.ok('14e аккаунт Доры удалён: отметка и подпись без uuid, имя на месте',
    (select counted_by is null and counter_name = 'Dora Depot' from public.inventory_count_entries
      where count_id = smoke.id('K3') and counter_name = 'Dora Depot')
    and (select signer_user_id is null and status = 'signed' from public.inventory_count_signatures
          where count_id = smoke.id('K3') and signer_name = 'Dora Depot'));
end $$;
set local role authenticated;

do $$
declare v_k3 uuid := smoke.id('K3'); r jsonb;
begin
  perform smoke.as_user('L');
  r := public.inventory_close_count(v_k3);
  perform smoke.ok('14f закрыт прямо из счёта: unable и подпись удалённого аккаунта засчитаны',
    (r ->> 'already_closed')::boolean = false and (r -> 'results' ->> 'ok')::int = 1
    and (select status = 'closed' and review_started_at is not null and closed_at is not null
           from public.inventory_counts where id = v_k3)
    and (select result = 'ok' from public.inventory_count_lines where count_id = v_k3)
    and (select last_count_id = v_k3 from public.inventory_items where id = smoke.id('I7')));
end $$;

reset role;

-- ═══ 8, 9. Неизменность и удаление аккаунта (служебная роль) ═══════════════
do $$
begin
  perform smoke.expect('8d правка закрытого пересчёта', 'count_closed_immutable',
    $q$update public.inventory_counts set title = 'x' where id = smoke.id('K1')$q$);
  perform smoke.expect('8e удаление отметок', 'count_entry_immutable',
    $q$delete from public.inventory_count_entries where count_id = smoke.id('K1')$q$);
  perform smoke.expect('8f статус вещи мимо функций', 'item_state_via_function',
    $q$update public.inventory_items set status = 'missing' where id = smoke.id('I1')$q$);

  delete from auth.users where id = smoke.id('C');
  perform smoke.ok('9 аккаунт считающего удалён, имена на месте',
    not exists (select 1 from auth.users where id = smoke.id('C'))
    and (select count(*) from public.inventory_count_entries where count_id = smoke.id('K1') and counter_name = 'Carl Zähler' and counted_by is null) >= 5
    and not exists (select 1 from public.inventory_count_entries where count_id = smoke.id('K1') and counter_name = 'Carl Zähler' and counted_by is not null)
    and (select count(*) from public.inventory_count_signatures where count_id = smoke.id('K1') and signer_name = 'Carl Zähler' and signer_user_id is null) = 2
    and (select status = 'closed' from public.inventory_counts where id = smoke.id('K1')));
end $$;

-- ═══ 15. Миграция 235: код QR, сброс отметки, разрешение кода, профили ═════
do $$
begin
  perform smoke.ok('15a у всех вещей код: 8 знаков алфавита, без повторов',
    not exists (select 1 from public.inventory_items
                 where qr_code is null or qr_code !~ '^[2-9A-HJ-NP-Z]{8}$')
    and (select count(*) = count(distinct qr_code) from public.inventory_items));
end $$;

set local role authenticated;

do $$
declare v_code text; v_code_b text; v_r jsonb; v_n int; v_id uuid;
begin
  perform smoke.put('Q1', 'd2000000-0000-4000-8000-000000000001');
  perform smoke.put('QB', 'd2000000-0000-4000-8000-000000000002');

  -- Код ставит база, присланный игнорируется.
  perform smoke.as_user('L');
  insert into public.inventory_items (id, organization_id, kind, inventory_number, name, place_id, qr_code)
  values (smoke.id('Q1'), smoke.id('A'), 'piece', 'Q-1', 'Etikettendrucker', smoke.id('PA1'), 'AAAAAAAA');
  select qr_code into v_code from public.inventory_items where id = smoke.id('Q1');
  perform smoke.ok('15b вставка с qr_code = AAAAAAAA получает другой код',
    v_code <> 'AAAAAAAA' and v_code ~ '^[2-9A-HJ-NP-Z]{8}$');
  perform smoke.expect('15c клиент не правит код (нет права на колонку)',
    'permission denied for table inventory_items',
    $q$update public.inventory_items set qr_code = 'BBBBBBBB' where id = smoke.id('Q1')$q$);

  -- Сброс отметки «наклеены» при смене текста наклейки.
  update public.inventory_items set label_applied_at = clock_timestamp() where id = smoke.id('Q1');
  update public.inventory_items set note = 'neu' where id = smoke.id('Q1');
  perform smoke.ok('15d правка описания отметку не трогает',
    (select label_applied_at is not null from public.inventory_items where id = smoke.id('Q1')));
  update public.inventory_items set inventory_number = ' Q-1 ' where id = smoke.id('Q1');
  perform smoke.ok('15e пробелы по краям номера отметку не сбрасывают',
    (select label_applied_at is not null and inventory_number = 'Q-1' from public.inventory_items where id = smoke.id('Q1')));
  update public.inventory_items set name = 'Etikettendrucker P750W' where id = smoke.id('Q1');
  perform smoke.ok('15f смена названия отметку НЕ сбрасывает (название — галочка профиля)',
    (select label_applied_at is not null from public.inventory_items where id = smoke.id('Q1'))
    and not exists (select 1 from public.inventory_events e
                     where e.item_id = smoke.id('Q1') and e.kind = 'edited'
                       and e.changes ? 'name' and e.changes ? 'label_applied_at'));
  update public.inventory_items set inventory_number = 'Q-1a' where id = smoke.id('Q1');
  perform smoke.ok('15g смена номера обнуляет отметку, журнал пишет сброс в edited',
    (select label_applied_at is null from public.inventory_items where id = smoke.id('Q1'))
    and exists (select 1 from public.inventory_events e
                 where e.item_id = smoke.id('Q1') and e.kind = 'edited'
                   and e.changes ? 'inventory_number' and e.changes -> 'label_applied_at' -> 'to' = 'null'::jsonb));
  update public.inventory_items set label_applied_at = clock_timestamp() where id = smoke.id('Q1');
  update public.inventory_items set inventory_number = 'Q-1b', label_applied_at = clock_timestamp()
   where id = smoke.id('Q1');
  perform smoke.ok('15h смена номера с отметкой в той же правке — отметка остаётся',
    (select label_applied_at is not null from public.inventory_items where id = smoke.id('Q1')));

  -- Разрешение кода.
  v_r := public.inventory_resolve_code(' ' || lower(v_code) || ' ');
  perform smoke.ok('15i свой код (строчными, с пробелами): can_open и item_id',
    (v_r ->> 'can_open')::boolean and (v_r ->> 'item_id')::uuid = smoke.id('Q1')
    and (v_r ->> 'organization_id')::uuid = smoke.id('A'));
  perform smoke.ok('15j кривой код → null',
    public.inventory_resolve_code('O0O0O0O0') is null
    and public.inventory_resolve_code('ABC') is null
    and public.inventory_resolve_code(null) is null);

  perform smoke.as_user('V');
  v_r := public.inventory_resolve_code(v_code);
  perform smoke.ok('15k просмотр: can_open и item_id',
    (v_r ->> 'can_open')::boolean and (v_r ->> 'item_id')::uuid = smoke.id('Q1'));

  perform smoke.as_user('N');
  perform smoke.ok('15l участник без права: no_right без item_id',
    public.inventory_resolve_code(v_code) = '{"no_right": true}'::jsonb);

  perform smoke.as_user('O');
  insert into public.inventory_items (id, organization_id, kind, inventory_number, name, place_id)
  values (smoke.id('QB'), smoke.id('B'), 'piece', 'F-1', 'Fremdmonitor', smoke.id('PB1'));
  select qr_code into v_code_b from public.inventory_items where id = smoke.id('QB');
  perform smoke.ok('15m чужая фирма: мой код → null', public.inventory_resolve_code(v_code) is null);

  perform smoke.as_user('L');
  perform smoke.ok('15n код вещи чужой фирмы → null',
    v_code_b is not null and public.inventory_resolve_code(v_code_b) is null);

  -- Профили принтеров фирмы.
  insert into public.inventory_label_profiles (organization_id, name, model, tape_mm)
  values (smoke.id('A'), 'Büro · P750W', 'PT-P750W', 24)
  returning id into v_id;
  perform smoke.put('PR1', v_id);
  perform smoke.ok('15o профиль: автор и «без названия» по умолчанию',
    (select created_by = smoke.id('L') and show_name = false
       from public.inventory_label_profiles where id = smoke.id('PR1')));
  perform smoke.expect('15p профиль на локацию, а не на фирму',
    'new row violates row-level security policy for table "inventory_label_profiles"',
    $q$insert into public.inventory_label_profiles (organization_id, name, model, tape_mm)
       values (smoke.id('A2'), 'Halle', 'PT-P750W', 12)$q$);
  perform smoke.expect('15q то же имя другим регистром',
    'duplicate key value violates unique constraint "inventory_label_profiles_name_key"',
    $q$insert into public.inventory_label_profiles (organization_id, name, model, tape_mm)
       values (smoke.id('A'), 'BÜRO · P750W', 'PT-P750W', 12)$q$);
  insert into public.inventory_label_profiles (organization_id, name, model, tape_mm)
  values (smoke.id('A'), 'Büro', 'PT-P750W', 12);
  perform smoke.expect('15q2 «Büro» и «Büro » — одно имя',
    'duplicate key value violates unique constraint "inventory_label_profiles_name_key"',
    $q$insert into public.inventory_label_profiles (organization_id, name, model, tape_mm)
       values (smoke.id('A'), 'Büro ', 'PT-P750W', 12)$q$);
  perform smoke.expect('15q3 модель из пробелов',
    'new row for relation "inventory_label_profiles" violates check constraint "inventory_label_profiles_model_check"',
    $q$insert into public.inventory_label_profiles (organization_id, name, model, tape_mm)
       values (smoke.id('A'), 'Leer', '   ', 12)$q$);
  perform smoke.expect('15q4 автора при вставке не подставить',
    'permission denied for table inventory_label_profiles',
    $q$insert into public.inventory_label_profiles (organization_id, name, model, tape_mm, created_by)
       values (smoke.id('A'), 'Fremd', 'PT-P750W', 12, smoke.id('V'))$q$);
  perform smoke.expect('15r лента не из списка',
    'new row for relation "inventory_label_profiles" violates check constraint "inventory_label_profiles_tape_mm_check"',
    $q$insert into public.inventory_label_profiles (organization_id, name, model, tape_mm)
       values (smoke.id('A'), 'Lager', 'PT-P750W', 10)$q$);
  update public.inventory_label_profiles set tape_mm = 12, show_name = true where id = smoke.id('PR1');
  perform smoke.ok('15s правка профиля',
    (select tape_mm = 12 and show_name from public.inventory_label_profiles where id = smoke.id('PR1')));
  perform smoke.expect('15t автора профиля клиент не правит',
    'permission denied for table inventory_label_profiles',
    $q$update public.inventory_label_profiles set created_by = null where id = smoke.id('PR1')$q$);

  perform smoke.as_user('F');
  perform smoke.ok('15u право только в локации Süd: профиль фирмы виден',
    (select count(*) from public.inventory_label_profiles where id = smoke.id('PR1')) = 1);
  insert into public.inventory_label_profiles (organization_id, name, model, tape_mm)
  values (smoke.id('A'), 'Halle Süd', 'PT-P750W', 12)
  returning id into v_id;
  perform smoke.ok('15u2 участник одной локации-депо заводит профиль на голову фирмы',
    (select organization_id = smoke.id('A') and created_by = smoke.id('F')
       from public.inventory_label_profiles where id = v_id));
  perform smoke.expect('15u3 участник депо: профиль на саму локацию — отказ',
    'new row violates row-level security policy for table "inventory_label_profiles"',
    $q$insert into public.inventory_label_profiles (organization_id, name, model, tape_mm)
       values (smoke.id('A2'), 'Depot', 'PT-P750W', 12)$q$);

  perform smoke.as_user('N');
  perform smoke.ok('15v без права «Инвентаря»: профилей не видно',
    not exists (select 1 from public.inventory_label_profiles where id = smoke.id('PR1')));
  perform smoke.as_user('O');
  perform smoke.ok('15w чужая фирма: профилей не видно',
    not exists (select 1 from public.inventory_label_profiles where id = smoke.id('PR1')));

  perform smoke.as_user('V');
  perform smoke.ok('15x просмотр: профиль виден',
    (select count(*) from public.inventory_label_profiles where id = smoke.id('PR1')) = 1);
  delete from public.inventory_label_profiles where id = smoke.id('PR1');
  get diagnostics v_n = row_count;
  perform smoke.ok('15y просмотр: DELETE удаляет 0 строк', v_n = 0);

  perform smoke.as_user('L');
  delete from public.inventory_label_profiles where id = smoke.id('PR1');
  get diagnostics v_n = row_count;
  perform smoke.ok('15z правка: DELETE удаляет 1 строку', v_n = 1);
end $$;

reset role;

do $$
begin
  perform smoke.expect('15 страж: код не меняет и служебная роль', 'item_qr_code_immutable',
    $q$update public.inventory_items set qr_code = 'BBBBBBBB' where id = smoke.id('Q1')$q$);

  -- Восстановление из бэкапа: под флагом пришедший код правильной формы остаётся.
  perform smoke.put('R1', 'd2000000-0000-4000-8000-000000000011');
  perform smoke.put('R2', 'd2000000-0000-4000-8000-000000000012');
  perform set_config('kepwise.inventory_restore', 'on', true);
  insert into public.inventory_items (id, organization_id, kind, inventory_number, name, place_id, qr_code) values
    (smoke.id('R1'), smoke.id('A'), 'piece', 'R-1', 'Restore gut', smoke.id('PA1'), 'K7M2QX9A'),
    (smoke.id('R2'), smoke.id('A'), 'piece', 'R-2', 'Restore schief', smoke.id('PA1'), 'k7m2-x0O');
  perform set_config('kepwise.inventory_restore', '', true);
  perform smoke.ok('15r1 восстановление: код правильной формы остаётся',
    (select qr_code = 'K7M2QX9A' from public.inventory_items where id = smoke.id('R1')));
  perform smoke.ok('15r2 восстановление: код неверной формы заменён новым',
    (select qr_code <> 'k7m2-x0O' and qr_code ~ '^[2-9A-HJ-NP-Z]{8}$' from public.inventory_items where id = smoke.id('R2')));
end $$;

rollback;

\pset tuples_only on
\pset format unaligned
select 'INVENTORY SMOKE OK';
