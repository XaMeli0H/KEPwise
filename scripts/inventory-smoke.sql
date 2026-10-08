-- Смоук «Инвентаря» (миграции 223/224/235/240/241/242/243): функции реестра, пересчёта и наклеек на живой базе.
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
--   D, F — Dora и Fritz: «Инвентарь: изменять» в Smoke Süd (пересчёт K3);
--   BEA — Bea: «Инвентарь: изменять» только в Smoke Süd (не член головной, 240).
--   W  — Wim: в головной только «Автопарк», в Smoke Süd «Инвентарь: смотреть» (241,
--        права по локации места, а не по фирме).
--   Smoke Ost — вторая локация Smoke (240: удаление депо с инвентарём); Smoke West —
--   третья (242: место вне рамки и вне членства всех из сцены); Smoke Demo +
--   Demo Depot — демо-компания (is_demo) для удаления площадки ночным сбросом.
--
-- Порядок: секции 240 (location_places_exist … demo_depot_deletes_inventory), секции 241
-- (per_location_right … move_to_location_gone), реестр «0» и QR «15» по форме 241, затем
-- пересчёт фирмы 242: сцена (старый пересчёт Süd KS, локация Smoke West),
-- old_count_readable_by_location, старт, K1 на Zentrale + Süd (1–7, 12, 5 —
-- one_open_per_company, numbering_continues, depot_counter_records_own_line,
-- leader_needs_full_view, room_appended_to_open_count, signature_path_head …), 11, K2 (13),
-- K3 под депо-руководителем Dora (14), 8, 9.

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

-- Ожидаемый отказ с DETAIL (240: depot_has_inventory говорит, что мешает — items|records).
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
       smoke.put('E1', 'f1000000-0000-4000-8000-000000000001'),
       -- 240
       smoke.put('BEA', 'a1000000-0000-4000-8000-000000000009'),
       smoke.put('A3', 'b1000000-0000-4000-8000-000000000004'),
       smoke.put('A5', 'b1000000-0000-4000-8000-000000000005'),
       smoke.put('A6', 'b1000000-0000-4000-8000-000000000006'),
       smoke.put('PZ1', 'c2400000-0000-4000-8000-000000000001'),
       smoke.put('PS9', 'c2400000-0000-4000-8000-000000000002'),
       smoke.put('PO1', 'c2400000-0000-4000-8000-000000000003'),
       smoke.put('PG1', 'c2400000-0000-4000-8000-000000000004'),
       smoke.put('PD1', 'c2400000-0000-4000-8000-000000000005'),
       smoke.put('POLD', 'c2400000-0000-4000-8000-000000000006'),
       smoke.put('POE', 'c2400000-0000-4000-8000-000000000007'),
       smoke.put('IZ1', 'd2400000-0000-4000-8000-000000000001'),
       smoke.put('IS9', 'd2400000-0000-4000-8000-000000000002'),
       smoke.put('IG1', 'd2400000-0000-4000-8000-000000000003'),
       smoke.put('IO1', 'd2400000-0000-4000-8000-000000000004'),
       smoke.put('ID1', 'd2400000-0000-4000-8000-000000000005'),
       smoke.put('IOLD', 'd2400000-0000-4000-8000-000000000006'),
       smoke.put('KOST', 'f2400000-0000-4000-8000-000000000001'),
       -- финальная волна 08.10 (R19): рамка пересчёта и удаление компании целиком
       smoke.put('KFR', 'f2400000-0000-4000-8000-000000000002'),
       smoke.put('KG8', 'f2400000-0000-4000-8000-000000000003'),
       smoke.put('A7', 'b1000000-0000-4000-8000-000000000007'),
       smoke.put('A8', 'b1000000-0000-4000-8000-000000000008'),
       smoke.put('A9', 'b1000000-0000-4000-8000-000000000009'),
       smoke.put('IG7', 'd2400000-0000-4000-8000-000000000007'),
       smoke.put('IG8', 'd2400000-0000-4000-8000-000000000008'),
       smoke.put('IG9', 'd2400000-0000-4000-8000-000000000009'),
       -- 241
       smoke.put('W',   'a1000000-0000-4000-8000-000000000010'),
       smoke.put('PRG', 'c2410000-0000-4000-8000-000000000001'),
       smoke.put('PGS', 'c2410000-0000-4000-8000-000000000002'),
       smoke.put('IR1', 'd2410000-0000-4000-8000-000000000001'),
       smoke.put('IR2', 'd2410000-0000-4000-8000-000000000002'),
       smoke.put('IB1', 'd2410000-0000-4000-8000-000000000003') \g /dev/null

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
    (smoke.id('F'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-f@inventory.test', '{"full_name":"Fritz Fehlt"}', now(), now()),
    (smoke.id('BEA'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-bea@inventory.test', '{"full_name":"Bea Süd"}', now(), now()),
    (smoke.id('W'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-w@inventory.test', '{"full_name":"Wim Wagen"}', now(), now());

  insert into public.organizations (id, name, location_name) values
    (smoke.id('A'), 'Smoke GmbH', 'Zentrale'),
    (smoke.id('B'), 'Fremd GmbH', null);
  insert into public.organizations (id, name, parent_id) values
    (smoke.id('A2'), 'Smoke Süd', smoke.id('A')),
    (smoke.id('A3'), 'Smoke Ost', smoke.id('A'));

  insert into public.organization_members (organization_id, user_id, is_owner, module_access) values
    (smoke.id('A'),  smoke.id('L'), false, '{"inventory":"edit"}'),
    (smoke.id('A2'), smoke.id('L'), false, '{"inventory":"edit"}'),
    (smoke.id('A'),  smoke.id('C'), false, '{"inventory":"edit"}'),
    (smoke.id('A'),  smoke.id('V'), false, '{"inventory":"view"}'),
    (smoke.id('A'),  smoke.id('N'), false, '{"fleet":"edit"}'),
    (smoke.id('A2'), smoke.id('D'), false, '{"inventory":"edit"}'),
    (smoke.id('A2'), smoke.id('F'), false, '{"inventory":"edit"}'),
    (smoke.id('A2'), smoke.id('BEA'), false, '{"inventory":"edit"}'),
    (smoke.id('A'),  smoke.id('W'), false, '{"fleet":"edit"}'),
    (smoke.id('A2'), smoke.id('W'), false, '{"inventory":"view"}'),
    (smoke.id('B'),  smoke.id('O'), true,  '{}');

  insert into public.platform_admins (user_id) values (smoke.id('S'));
  insert into public.platform_support_sessions (admin_user_id, organization_id, reason)
  values (smoke.id('S'), smoke.id('A'), 'smoke');
end $$;

-- ═══ 240. Места-локации на голове ═══════════════════════════════════════════
-- Миграция 240 и триггер на organizations заводят каждой организации место-локацию;
-- строки инвентаря — только на голове (Smoke GmbH), подпись головной — Zentrale.
do $$
declare
  v_a uuid := smoke.id('A');
  v_locs uuid[] := array[smoke.id('A'), smoke.id('A2'), smoke.id('A3')];
begin
  perform smoke.ok('location_places_exist: у Zentrale, Süd и Ost ровно по одному месту-локации, все на голове',
    (select count(*) from public.inventory_places p
      where p.kind = 'location' and p.location_org_id = any (v_locs)) = 3
    and (select count(distinct p.location_org_id) from public.inventory_places p
          where p.kind = 'location' and p.location_org_id = any (v_locs)) = 3
    and not exists (select 1 from public.inventory_places p
                     where p.kind = 'location' and p.location_org_id = any (v_locs)
                       and (p.organization_id <> v_a or p.name is not null or p.parent_place_id is not null))
    and (select count(*) from public.inventory_places p
          where p.kind = 'location' and p.location_org_id = smoke.id('B') and p.organization_id = smoke.id('B')) = 1);
  perform smoke.put('LA',  (select p.id from public.inventory_places p where p.kind = 'location' and p.location_org_id = v_a));
  perform smoke.put('LA2', (select p.id from public.inventory_places p where p.kind = 'location' and p.location_org_id = smoke.id('A2')));
  perform smoke.put('LA3', (select p.id from public.inventory_places p where p.kind = 'location' and p.location_org_id = smoke.id('A3')));
  perform smoke.put('LB',  (select p.id from public.inventory_places p where p.kind = 'location' and p.location_org_id = smoke.id('B')));

  -- Место-локацию руками не переименовать, не убрать в архив, не удалить, не переложить
  -- (решение 11) — даже служебной ролью.
  perform smoke.expect('location_place_locked: имя', 'place_is_location',
    $q$update public.inventory_places set name = 'Zentrale' where id = smoke.id('LA')$q$);
  perform smoke.expect('location_place_locked: архив', 'place_is_location',
    $q$update public.inventory_places set archived_at = now() where id = smoke.id('LA')$q$);
  perform smoke.expect('location_place_locked: удаление', 'place_is_location',
    $q$delete from public.inventory_places where id = smoke.id('LA')$q$);
  perform smoke.expect('location_place_locked: вид без функции', 'place_immutable',
    $q$update public.inventory_places set kind = 'shared', location_org_id = null where id = smoke.id('LA')$q$);
  update public.inventory_places set note = 'Empfang links' where id = smoke.id('LA');
  perform smoke.ok('location_place_locked: заметка места-локации правится',
    (select note = 'Empfang links' from public.inventory_places where id = smoke.id('LA')));
end $$;

-- Комнаты, общее место и вещи заводит L (член Zentrale и Süd) под RLS.
set local role authenticated;
do $$
declare v_ret uuid;
begin
  perform smoke.as_user('L');
  insert into public.inventory_places (id, organization_id, kind, parent_place_id, name) values
    (smoke.id('PZ1'), smoke.id('A'), 'room', smoke.id('LA'), 'Lager'),
    (smoke.id('PS9'), smoke.id('A'), 'room', smoke.id('LA2'), 'Werkstatt');
  insert into public.inventory_places (id, organization_id, kind, name) values
    (smoke.id('PG1'), smoke.id('A'), 'shared', 'Garage');
  perform smoke.ok('rooms_take_location: комната берёт локацию родителя, общее место — без локации',
    (select location_org_id = smoke.id('A') from public.inventory_places where id = smoke.id('PZ1'))
    and (select location_org_id = smoke.id('A2') from public.inventory_places where id = smoke.id('PS9'))
    and (select location_org_id is null and parent_place_id is null from public.inventory_places where id = smoke.id('PG1')));
  perform smoke.expect('room_needs_membership: L не член Ost — комнату там не заводит',
    'new row violates row-level security policy for table "inventory_places"',
    format($q$insert into public.inventory_places (organization_id, kind, parent_place_id, name) values (%L, 'room', %L, 'Fremdraum')$q$,
           smoke.id('A'), smoke.id('LA3')));
  perform smoke.expect('room_needs_location_parent: родитель комнаты — только место-локация', 'place_parent_invalid',
    format($q$insert into public.inventory_places (organization_id, kind, parent_place_id, name) values (%L, 'room', %L, 'Unterraum')$q$,
           smoke.id('A'), smoke.id('PZ1')));
  perform smoke.expect('room_name_unique: имя комнаты занято в той же локации',
    'duplicate key value violates unique constraint "inventory_places_room_name_key"',
    format($q$insert into public.inventory_places (organization_id, kind, parent_place_id, name) values (%L, 'room', %L, ' lager ')$q$,
           smoke.id('A'), smoke.id('LA')));
  -- То же имя в другой локации — можно (до 240 «Lager» Zentrale и Süd жили в разных
  -- организациях). С RETURNING, как PostgREST: новую строку проверяет и политика чтения.
  insert into public.inventory_places (organization_id, kind, parent_place_id, name)
  values (smoke.id('A'), 'room', smoke.id('LA2'), 'Lager')
  returning id into v_ret;
  perform smoke.ok('room_insert_returning: вставка с RETURNING отдаёт новую комнату', v_ret is not null);
  perform smoke.expect('location_by_client_refused: место-локацию клиент не заводит',
    'permission denied for table inventory_places',
    format($q$insert into public.inventory_places (organization_id, kind, location_org_id) values (%L, 'location', %L)$q$,
           smoke.id('A'), smoke.id('A3')));

  insert into public.inventory_items (id, organization_id, kind, inventory_number, name, place_id) values
    (smoke.id('IZ1'), smoke.id('A'), 'piece', 'Z-240', 'Zentralmonitor', smoke.id('PZ1')),
    (smoke.id('IS9'), smoke.id('A'), 'piece', 'S-240', 'Südbohrer', smoke.id('PS9')),
    (smoke.id('IG1'), smoke.id('A'), 'piece', 'G-240', 'Garagenleiter', smoke.id('PG1'));
  perform smoke.ok('items_on_head: вещи на голове, событие «Добавлена» на голове',
    (select count(*) from public.inventory_items
      where id in (smoke.id('IZ1'), smoke.id('IS9'), smoke.id('IG1')) and organization_id = smoke.id('A') and company_id = smoke.id('A')) = 3
    and (select count(*) from public.inventory_events
          where item_id in (smoke.id('IZ1'), smoke.id('IS9'), smoke.id('IG1')) and kind = 'created' and organization_id = smoke.id('A')) = 3);
end $$;
reset role;

-- Комнаты Ost и Fremd — служебной ролью (L там не член).
do $$
begin
  insert into public.inventory_places (id, organization_id, kind, parent_place_id, name) values
    (smoke.id('PO1'), smoke.id('A'), 'room', smoke.id('LA3'), 'Ostlager'),
    (smoke.id('POE'), smoke.id('A'), 'room', smoke.id('LA3'), 'Ost leer'),
    (smoke.id('PB1'), smoke.id('B'), 'room', smoke.id('LB'), 'Fremdlager');
end $$;

-- ═══ 240. Перенос «как до 240»: место депо → комната, вещь и журнал → голова ═
do $$
declare
  v_def text;
  v_place jsonb;
  v_item jsonb;
  v_events integer;
  r jsonb;
begin
  -- Строка формы до 240 (место без родителя на депо) нарушает CHECK формы места: на
  -- время вставки он снят, ниже возвращается — и проверяет перенесённую строку.
  -- Стражи 240 («только голова», форма места) на время вставки выключены: postgres в
  -- Supabase не суперпользователь, session_replication_role ему недоступен. Всё внутри
  -- транзакции смоука и откатывается.
  select pg_get_constraintdef(c.oid) into v_def
    from pg_constraint c
   where c.conrelid = 'public.inventory_places'::regclass and c.conname = 'inventory_places_shape';
  if v_def is null then
    raise exception 'SMOKE FAIL [old_places_became_rooms]: нет CHECK inventory_places_shape';
  end if;
  alter table public.inventory_places drop constraint inventory_places_shape;
  alter table public.inventory_places disable trigger inventory_places_guard;
  alter table public.inventory_places disable trigger inventory_data_head_only;
  alter table public.inventory_items disable trigger inventory_data_head_only;
  alter table public.inventory_events disable trigger inventory_data_head_only;
  insert into public.inventory_places (id, organization_id, kind, name)
  values (smoke.id('POLD'), smoke.id('A2'), 'room', 'Altlager');
  insert into public.inventory_items
    (id, organization_id, company_id, kind, inventory_number, number_source, name, place_id, qr_code)
  values
    (smoke.id('IOLD'), smoke.id('A2'), smoke.id('A'), 'piece', 'ALT-1', 'own', 'Altschrank', smoke.id('POLD'), 'ALTALT22');
  -- Событие «Добавлена» с id депо пишет триггер журнала 223 (его не выключаем).
  alter table public.inventory_places enable trigger inventory_places_guard;
  alter table public.inventory_places enable trigger inventory_data_head_only;
  alter table public.inventory_items enable trigger inventory_data_head_only;
  alter table public.inventory_events enable trigger inventory_data_head_only;

  r := public.inventory_240_move_org_data(smoke.id('A2'));
  perform smoke.ok('old_places_became_rooms: место — комната под местом-локацией Süd, на голове',
    (select kind = 'room' and parent_place_id = smoke.id('LA2') and location_org_id = smoke.id('A2')
            and organization_id = smoke.id('A')
       from public.inventory_places where id = smoke.id('POLD')));
  perform smoke.ok('old_places_became_rooms: вещь на голове, место прежнее; журнал на голове',
    (select organization_id = smoke.id('A') and company_id = smoke.id('A') and place_id = smoke.id('POLD')
       from public.inventory_items where id = smoke.id('IOLD'))
    and not exists (select 1 from public.inventory_events
                     where item_id = smoke.id('IOLD') and organization_id <> smoke.id('A'))
    and (r ->> 'places')::int = 1 and (r ->> 'items')::int = 1 and (r ->> 'events')::int = 1
    and (r ->> 'location_created')::boolean = false);

  select to_jsonb(p) into v_place from public.inventory_places p where p.id = smoke.id('POLD');
  select to_jsonb(i) into v_item from public.inventory_items i where i.id = smoke.id('IOLD');
  select count(*) into v_events from public.inventory_events where item_id = smoke.id('IOLD');
  r := public.inventory_240_move_org_data(smoke.id('A2'));
  perform smoke.ok('old_places_became_rooms: повторный вызов ничего не меняет',
    (r ->> 'places')::int = 0 and (r ->> 'items')::int = 0 and (r ->> 'events')::int = 0
    and (r ->> 'location_created')::boolean = false
    and (select to_jsonb(p) from public.inventory_places p where p.id = smoke.id('POLD')) = v_place
    and (select to_jsonb(i) from public.inventory_items i where i.id = smoke.id('IOLD')) = v_item
    and (select count(*) from public.inventory_events where item_id = smoke.id('IOLD')) = v_events
    and (select count(*) from public.inventory_places where kind = 'location' and location_org_id = smoke.id('A2')) = 1);

  execute format('alter table public.inventory_places add constraint inventory_places_shape %s', v_def);
  perform smoke.ok('old_places_became_rooms: CHECK формы вернулся и принял перенесённое место',
    exists (select 1 from pg_constraint c
             where c.conrelid = 'public.inventory_places'::regclass and c.conname = 'inventory_places_shape'
               and c.convalidated));
end $$;

-- ═══ 240. Видимость по членству ════════════════════════════════════════════
set local role authenticated;
do $$
declare v_n integer;
begin
  perform smoke.as_user('BEA');
  perform smoke.ok('bea_sees_sued_not_zentrale: из мест-локаций видна только Süd',
    (select count(*) from public.inventory_places where kind = 'location') = 1
    and (select location_org_id = smoke.id('A2') from public.inventory_places where kind = 'location'));
  perform smoke.ok('bea_sees_sued_not_zentrale: комната и вещь Zentrale не видны; Süd и общее место — видны',
    not exists (select 1 from public.inventory_items where id = smoke.id('IZ1'))
    and not exists (select 1 from public.inventory_places where id = smoke.id('PZ1'))
    and exists (select 1 from public.inventory_items where id = smoke.id('IG1'))
    and exists (select 1 from public.inventory_places where id = smoke.id('PG1'))
    and exists (select 1 from public.inventory_items where id = smoke.id('IS9'))
    and exists (select 1 from public.inventory_items where id = smoke.id('IOLD')));
  perform smoke.ok('bea_sees_sued_not_zentrale: журнал — только видимых вещей',
    not exists (select 1 from public.inventory_events where item_id = smoke.id('IZ1'))
    and exists (select 1 from public.inventory_events where item_id = smoke.id('IS9'))
    and exists (select 1 from public.inventory_events where item_id = smoke.id('IG1')));
  -- Bea ведёт свою локацию и общие места, но не Zentrale.
  insert into public.inventory_places (organization_id, kind, parent_place_id, name)
  values (smoke.id('A'), 'room', smoke.id('LA2'), 'Bea Raum');
  insert into public.inventory_places (organization_id, kind, name)
  values (smoke.id('A'), 'shared', 'Bea Regal');
  perform smoke.expect('bea_sees_sued_not_zentrale: комнату в Zentrale не заводит',
    'new row violates row-level security policy for table "inventory_places"',
    format($q$insert into public.inventory_places (organization_id, kind, parent_place_id, name) values (%L, 'room', %L, 'Bea dort')$q$,
           smoke.id('A'), smoke.id('LA')));
  perform smoke.expect('bea_sees_sued_not_zentrale: вещь в комнату Zentrale не заводит',
    'new row violates row-level security policy for table "inventory_items"',
    format($q$insert into public.inventory_items (organization_id, kind, inventory_number, name, place_id) values (%L, 'piece', 'B-1', 'Bea dort', %L)$q$,
           smoke.id('A'), smoke.id('PZ1')));
  update public.inventory_items set note = 'von Bea' where id = smoke.id('IZ1');
  get diagnostics v_n = row_count;
  perform smoke.ok('bea_sees_sued_not_zentrale: описание вещи Zentrale — 0 строк', v_n = 0);
  update public.inventory_items set note = 'von Bea' where id = smoke.id('IS9');
  get diagnostics v_n = row_count;
  perform smoke.ok('bea_sees_sued_not_zentrale: описание вещи Süd правится', v_n = 1);

  perform smoke.as_user('C');
  perform smoke.ok('membership_c: C (только Zentrale) видит Zentrale и общее место, не Süd',
    (select count(*) from public.inventory_places where kind = 'location') = 1
    and (select location_org_id = smoke.id('A') from public.inventory_places where kind = 'location')
    and exists (select 1 from public.inventory_items where id = smoke.id('IZ1'))
    and exists (select 1 from public.inventory_items where id = smoke.id('IG1'))
    and not exists (select 1 from public.inventory_items where id = smoke.id('IS9')));

  perform smoke.as_user('V');
  perform smoke.ok('membership_v: просмотр видит Zentrale', exists (select 1 from public.inventory_items where id = smoke.id('IZ1')));
  update public.inventory_items set note = 'von Vera' where id = smoke.id('IZ1');
  get diagnostics v_n = row_count;
  perform smoke.ok('membership_v: просмотр не правит — 0 строк', v_n = 0);
  perform smoke.expect('membership_v: просмотр не заводит общее место',
    'new row violates row-level security policy for table "inventory_places"',
    format($q$insert into public.inventory_places (organization_id, kind, name) values (%L, 'shared', 'Vera')$q$, smoke.id('A')));

  perform smoke.as_user('N');
  perform smoke.ok('membership_n: без права «Инвентаря» — ни мест, ни вещей',
    not exists (select 1 from public.inventory_places where organization_id = smoke.id('A'))
    and not exists (select 1 from public.inventory_items where organization_id = smoke.id('A')));

  perform smoke.as_user('O');
  perform smoke.ok('membership_o: чужая фирма видит свою, не Smoke',
    not exists (select 1 from public.inventory_places where organization_id = smoke.id('A'))
    and exists (select 1 from public.inventory_places where id = smoke.id('PB1')));

  perform smoke.as_user('S');
  perform smoke.ok('membership_s: сеанс поддержки видит все места компании',
    (select count(*) from public.inventory_places where kind = 'location' and organization_id = smoke.id('A')) = 3
    and exists (select 1 from public.inventory_items where id = smoke.id('IS9')));
end $$;

-- ═══ 240. Только голова ════════════════════════════════════════════════════
do $$
begin
  perform smoke.as_user('L');
  perform smoke.expect('head_only_trigger: место с id локации', 'inventory_head_only',
    format($q$insert into public.inventory_places (organization_id, kind, name) values (%L, 'shared', 'Süd-Regal')$q$, smoke.id('A2')));
  perform smoke.expect('head_only_trigger: вещь с id локации', 'inventory_head_only',
    format($q$insert into public.inventory_items (organization_id, kind, inventory_number, name, place_id) values (%L, 'piece', 'S-2', 'Südding', %L)$q$,
           smoke.id('A2'), smoke.id('PS9')));
end $$;
reset role;

do $$
begin
  perform smoke.expect('head_only_trigger: перенос места на депо служебной ролью', 'inventory_head_only',
    $q$update public.inventory_places set organization_id = smoke.id('A2') where id = smoke.id('PG1')$q$);
  perform smoke.expect('head_only_trigger: пересчёт на депо', 'inventory_head_only',
    format($q$insert into public.inventory_counts (organization_id, count_no, title, method, reference_date, snapshot_on)
              values (%L, 99, 'Depot', 'stichtag', current_date, current_date)$q$, smoke.id('A2')));

  -- Старый пересчёт (до 240) остаётся на своей локации: повторная выдача протокола
  -- пишет строку export в хэш-журнал с id депо — это разрешено.
  -- Закрытый пересчёт Ost «до 240»: вставка мимо стражей (они выключены на время).
  alter table public.inventory_counts disable trigger inventory_counts_guard;
  alter table public.inventory_counts disable trigger inventory_data_head_only;
  insert into public.inventory_counts
    (id, organization_id, count_no, title, method, reference_date, snapshot_on, status, closed_at)
  values (smoke.id('KOST'), smoke.id('A3'), 1, 'Inventur Ost alt', 'stichtag', current_date, current_date, 'closed', now());
  alter table public.inventory_counts enable trigger inventory_counts_guard;
  alter table public.inventory_counts enable trigger inventory_data_head_only;
  insert into public.inventory_count_report_hashes (organization_id, count_id, kind, sha256, export_id)
  values (smoke.id('A3'), smoke.id('KOST'), 'export', repeat('a', 64), gen_random_uuid());
  perform smoke.ok('head_only_trigger: export старого пересчёта на депо пишется', true);
  perform smoke.expect('head_only_trigger: хэш с id депо не своего пересчёта', 'inventory_head_only',
    format($q$insert into public.inventory_count_report_hashes (organization_id, count_id, kind, sha256, export_id)
              values (%L, %L, 'export', repeat('b', 64), gen_random_uuid())$q$, smoke.id('A2'), smoke.id('KOST')));
end $$;

-- ═══ 240. Подпись места в снимке ═══════════════════════════════════════════
do $$
begin
  perform smoke.ok('single_location_snapshot: фирма с одной локацией — комната без приставки',
    public.inventory_place_label(smoke.id('PB1')) = 'Fremdlager'
    and public.inventory_place_label(smoke.id('LB')) = 'Fremd GmbH');
  perform smoke.ok('single_location_snapshot: фирма с локациями — «Локация · Комната»',
    public.inventory_place_label(smoke.id('PZ1')) = 'Zentrale · Lager'
    and public.inventory_place_label(smoke.id('PS9')) = 'Smoke Süd · Werkstatt'
    and public.inventory_place_label(smoke.id('LA')) = 'Zentrale'
    and public.inventory_place_label(smoke.id('LA2')) = 'Smoke Süd'
    and public.inventory_place_label(smoke.id('PG1')) = 'Garage');
  perform smoke.ok('single_location_snapshot: «Добавлена» хранит полную подпись места',
    (select to_place_name from public.inventory_events where item_id = smoke.id('IZ1') and kind = 'created') = 'Zentrale · Lager'
    and (select to_place_name from public.inventory_events where item_id = smoke.id('IG1') and kind = 'created') = 'Garage');
end $$;

-- ═══ 240. Удаление депо с инвентарём ═══════════════════════════════════════
do $$
begin
  -- Платформенная функция: служебный ключ — это пустые claims.
  perform set_config('request.jwt.claims', '', true);
  insert into public.inventory_items (id, organization_id, kind, inventory_number, name, place_id)
  values (smoke.id('IO1'), smoke.id('A'), 'piece', 'O-240', 'Ostregal', smoke.id('PO1'));

  -- Протокол важнее живой вещи: удалить нельзя вовсе, «перенеси вещи» не поможет.
  perform smoke.expect_detail('depot_has_inventory: старый пересчёт на депо', 'depot_has_inventory', 'records',
    format('select public.delete_organization_cascade(%L)', smoke.id('A3')));
  perform set_config('kepwise.org_delete', 'on', true);
  delete from public.inventory_count_report_hashes where count_id = smoke.id('KOST');
  delete from public.inventory_counts where id = smoke.id('KOST');
  perform set_config('kepwise.org_delete', '', true);

  perform smoke.expect_detail('depot_has_inventory: живая вещь в комнате депо', 'depot_has_inventory', 'items',
    format('select public.delete_organization_cascade(%L)', smoke.id('A3')));

  -- Списанная вещь — уже история (10 лет), перенести её нельзя.
  perform set_config('kepwise.inventory_rpc', 'on', true);
  update public.inventory_items
     set status = 'disposed', disposed_on = smoke.today(), disposal_reason = 'scrapped'
   where id = smoke.id('IO1');
  perform set_config('kepwise.inventory_rpc', '', true);
  perform smoke.expect_detail('depot_has_inventory: списанная вещь в комнате депо', 'depot_has_inventory', 'records',
    format('select public.delete_organization_cascade(%L)', smoke.id('A3')));
  delete from public.inventory_items where id = smoke.id('IO1');

  -- Закрытый пересчёт фирмы, в рамку которого входили комната и место-локация депо,
  -- но без единой строки там (R19): рамка депо не держит — место без строк ничего не
  -- посчитало. Пересчёт остаётся до конца раздела: удаление ниже проходит при нём.
  alter table public.inventory_counts disable trigger inventory_counts_guard;
  insert into public.inventory_counts
    (id, organization_id, count_no, title, method, reference_date, snapshot_on, status, closed_at, company_wide, place_ids)
  values (smoke.id('KFR'), smoke.id('A'), 900, 'Rahmen Ost', 'stichtag', current_date, current_date, 'closed', now(), true,
          array[smoke.id('LA3'), smoke.id('POE'), smoke.id('PS9')]);
  alter table public.inventory_counts enable trigger inventory_counts_guard;

  -- Строка пересчёта фирмы с местом депо (рамка — вся фирма).
  insert into public.inventory_counts (organization_id, count_no, title, method, reference_date, snapshot_on)
  values (smoke.id('A'), 901, 'Zeile Ost', 'stichtag', current_date, current_date);
  insert into public.inventory_count_lines
    (organization_id, count_id, line_no, source, item_kind, inventory_number, item_name, unit, place_id, place_name)
  select smoke.id('A'), c.id, 1, 'snapshot', 'piece', 'O-9', 'Ostding', 'pcs', smoke.id('POE'), 'Smoke Ost · Ost leer'
    from public.inventory_counts c where c.organization_id = smoke.id('A') and c.count_no = 901;
  perform smoke.expect_detail('depot_has_inventory: строка пересчёта с местом депо', 'depot_has_inventory', 'records',
    format('select public.delete_organization_cascade(%L)', smoke.id('A3')));
  perform set_config('kepwise.org_delete', 'on', true);
  delete from public.inventory_count_lines where place_id = smoke.id('POE');
  delete from public.inventory_counts where organization_id = smoke.id('A') and count_no = 901;
  perform set_config('kepwise.org_delete', '', true);

  -- Файл вещи под префиксом депо (вещь давно в другой локации).
  update public.inventory_items set photo_path = smoke.id('A3')::text || '/inventory/' || smoke.id('IZ1')::text || '/p.jpg'
   where id = smoke.id('IZ1');
  perform smoke.expect_detail('depot_has_inventory: файл вещи в папке депо', 'depot_has_inventory', 'records',
    format('select public.delete_organization_cascade(%L)', smoke.id('A3')));
  update public.inventory_items set photo_path = null where id = smoke.id('IZ1');

  -- Пустые комнаты не держат: депо удаляется вместе с ними и местом-локацией.
  perform public.delete_organization_cascade(smoke.id('A3'));
  perform smoke.ok('depot_has_inventory: пустое депо удалено с комнатами и местом-локацией',
    not exists (select 1 from public.organizations where id = smoke.id('A3'))
    and not exists (select 1 from public.inventory_places
                     where id in (smoke.id('LA3'), smoke.id('PO1'), smoke.id('POE')))
    and exists (select 1 from public.inventory_places where id = smoke.id('PS9'))
    and exists (select 1 from public.inventory_places where id = smoke.id('LA2')));
  -- Рамка закрытого пересчёта (R19) удалению не помешала; пересчёт цел, id удалённых
  -- мест в рамке остаются (протокол печатает места из снимков строк, печать рамку не
  -- включает), живое место рамки — на месте.
  perform smoke.ok('depot_frame_only_deletable: депо удалено при закрытом пересчёте с его местами в рамке',
    (select status from public.inventory_counts where id = smoke.id('KFR')) = 'closed'
    and (select place_ids from public.inventory_counts where id = smoke.id('KFR'))
        = array[smoke.id('LA3'), smoke.id('POE'), smoke.id('PS9')]);
  perform set_config('kepwise.org_delete', 'on', true);
  delete from public.inventory_counts where id = smoke.id('KFR');
  perform set_config('kepwise.org_delete', '', true);
end $$;

-- Демо-компания (is_demo): ночной сброс удаляет площадку раньше головы, вещи
-- выдуманы — хранить нечего, площадка уходит вместе с вещами своих комнат.
do $$
begin
  insert into public.organizations (id, name, is_demo) values (smoke.id('A5'), 'Smoke Demo', true);
  insert into public.organizations (id, name, parent_id, is_demo)
  values (smoke.id('A6'), 'Smoke Demo Depot', smoke.id('A5'), true);
  perform smoke.ok('location_place_on_new_org: новая компания и её площадка получили места-локации на голове',
    (select count(*) from public.inventory_places
      where kind = 'location' and organization_id = smoke.id('A5')
        and location_org_id in (smoke.id('A5'), smoke.id('A6'))) = 2);
  insert into public.inventory_places (id, organization_id, kind, parent_place_id, name)
  select smoke.id('PD1'), smoke.id('A5'), 'room', p.id, 'Halle'
    from public.inventory_places p where p.kind = 'location' and p.location_org_id = smoke.id('A6');
  insert into public.inventory_items (id, organization_id, kind, inventory_number, name, place_id)
  values (smoke.id('ID1'), smoke.id('A5'), 'piece', 'D-1', 'Hubwagen', smoke.id('PD1'));

  perform public.delete_organization_cascade(smoke.id('A6'));
  perform smoke.ok('demo_depot_deletes_inventory: демо-площадка удалена вместе с комнатой и вещью',
    not exists (select 1 from public.organizations where id = smoke.id('A6'))
    and not exists (select 1 from public.inventory_places where id = smoke.id('PD1') or location_org_id = smoke.id('A6'))
    and not exists (select 1 from public.inventory_items where id = smoke.id('ID1')));
  perform public.delete_organization_cascade(smoke.id('A5'));
  perform smoke.ok('demo_depot_deletes_inventory: компания целиком — как было',
    not exists (select 1 from public.organizations where id = smoke.id('A5'))
    and not exists (select 1 from public.inventory_places where organization_id = smoke.id('A5')));
end $$;

-- Удаление компании целиком (спек § 4 «как было», R19): голова уносит свои депо в той
-- же операции — с инвентарём фирмы (вещи в комнатах депо, живые и списанные, журнал
-- перемещений между депо и головой, пересчёт фирмы со строками и отметками в местах
-- депо, старый пересчёт депо с хэш-журналом, файл под префиксом депо). Депо по одному
-- такое не удалить никогда (depot_has_inventory 'records'), поэтому без этой ветки
-- компания осталась бы неудаляемой.
do $$
declare
  v_room_d uuid;
  v_room_h uuid;
  v_count uuid := gen_random_uuid();
  v_line uuid := gen_random_uuid();
begin
  perform set_config('request.jwt.claims', '', true);
  insert into public.organizations (id, name, location_name) values (smoke.id('A7'), 'Smoke Ganz GmbH', 'Mitte');
  insert into public.organizations (id, name, parent_id) values
    (smoke.id('A8'), 'Smoke Ganz Nord', smoke.id('A7')),
    (smoke.id('A9'), 'Smoke Ganz Ost', smoke.id('A7'));
  insert into public.inventory_places (organization_id, kind, parent_place_id, name)
  select smoke.id('A7'), 'room', p.id, 'Halle Nord'
    from public.inventory_places p where p.kind = 'location' and p.location_org_id = smoke.id('A8')
  returning id into v_room_d;
  insert into public.inventory_places (organization_id, kind, parent_place_id, name)
  select smoke.id('A7'), 'room', p.id, 'Büro'
    from public.inventory_places p where p.kind = 'location' and p.location_org_id = smoke.id('A7')
  returning id into v_room_h;
  insert into public.inventory_places (organization_id, kind, name) values (smoke.id('A7'), 'shared', 'Garage Ganz');

  insert into public.inventory_items (id, organization_id, kind, inventory_number, name, place_id, photo_path) values
    (smoke.id('IG7'), smoke.id('A7'), 'piece', 'G-1', 'Hubwagen', v_room_d, null),
    (smoke.id('IG8'), smoke.id('A7'), 'piece', 'G-2', 'Leiter', v_room_d, null),
    (smoke.id('IG9'), smoke.id('A7'), 'piece', 'G-3', 'Laptop', v_room_d,
     smoke.id('A8')::text || '/inventory/' || smoke.id('IG9')::text || '/p.jpg');
  -- Перемещение депо → голова (журнал ссылается на место депо) и списание в депо.
  perform set_config('kepwise.inventory_rpc', 'on', true);
  update public.inventory_items set place_id = v_room_h where id = smoke.id('IG9');
  update public.inventory_items
     set status = 'disposed', disposed_on = smoke.today(), disposal_reason = 'scrapped'
   where id = smoke.id('IG8');
  perform set_config('kepwise.inventory_rpc', '', true);

  -- Пересчёт фирмы со строкой и отметкой в месте депо.
  insert into public.inventory_counts
    (id, organization_id, count_no, title, method, reference_date, snapshot_on, company_wide, place_ids)
  values (v_count, smoke.id('A7'), 1, 'Ganz', 'stichtag', current_date, current_date, true, array[v_room_d, v_room_h]);
  insert into public.inventory_count_lines
    (id, organization_id, count_id, line_no, source, item_id, item_kind, inventory_number, item_name, unit, place_id, place_name)
  values (v_line, smoke.id('A7'), v_count, 1, 'snapshot', smoke.id('IG7'), 'piece', 'G-1', 'Hubwagen', 'pcs', v_room_d,
          'Smoke Ganz Nord · Halle Nord');
  insert into public.inventory_count_entries
    (organization_id, count_id, line_id, counted_qty, found_place_id, found_place_name, counter_name)
  values (smoke.id('A7'), v_count, v_line, 1, v_room_d, 'Smoke Ganz Nord · Halle Nord', 'Smoke');

  -- Старый пересчёт депо (до 240) с хэш-журналом.
  alter table public.inventory_counts disable trigger inventory_counts_guard;
  alter table public.inventory_counts disable trigger inventory_data_head_only;
  insert into public.inventory_counts
    (id, organization_id, count_no, title, method, reference_date, snapshot_on, status, closed_at)
  values (smoke.id('KG8'), smoke.id('A8'), 1, 'Nord alt', 'stichtag', current_date, current_date, 'closed', now());
  alter table public.inventory_counts enable trigger inventory_counts_guard;
  alter table public.inventory_counts enable trigger inventory_data_head_only;
  insert into public.inventory_count_report_hashes (organization_id, count_id, kind, sha256, export_id)
  values (smoke.id('A8'), smoke.id('KG8'), 'export', repeat('c', 64), gen_random_uuid());

  -- Депо по одному — отказ, как и прежде.
  perform smoke.expect_detail('company_delete_whole: депо со следами по одному не удаляется', 'depot_has_inventory', 'records',
    format('select public.delete_organization_cascade(%L)', smoke.id('A8')));

  perform public.delete_organization_cascade(smoke.id('A7'));
  perform smoke.ok('company_delete_whole: компания удалена вместе с депо и всем инвентарём',
    not exists (select 1 from public.organizations where id in (smoke.id('A7'), smoke.id('A8'), smoke.id('A9')))
    and not exists (select 1 from public.inventory_places
                     where organization_id = smoke.id('A7') or id in (v_room_d, v_room_h)
                        or location_org_id in (smoke.id('A7'), smoke.id('A8'), smoke.id('A9')))
    and not exists (select 1 from public.inventory_items where id in (smoke.id('IG7'), smoke.id('IG8'), smoke.id('IG9')))
    and not exists (select 1 from public.inventory_events where item_id in (smoke.id('IG7'), smoke.id('IG8'), smoke.id('IG9')))
    and not exists (select 1 from public.inventory_counts where id in (v_count, smoke.id('KG8')))
    and not exists (select 1 from public.inventory_count_lines where id = v_line)
    and not exists (select 1 from public.inventory_count_report_hashes where count_id = smoke.id('KG8')));
  perform smoke.ok('company_delete_whole: соседняя компания не задета',
    exists (select 1 from public.organizations where id = smoke.id('A'))
    and exists (select 1 from public.inventory_places where id = smoke.id('LA2')));
end $$;

-- ═══ 241. Права по месту, «Изменить, где место», файлы на голове ═══════════
-- Сцена 241 (служебная роль): комната «Regal» в Süd с двумя вещами (одна списана),
-- комната «Garage» в Süd (имя занято общим местом), вещь Беи в мастерской Süd.
do $$
begin
  insert into public.inventory_places (id, organization_id, kind, parent_place_id, name) values
    (smoke.id('PRG'), smoke.id('A'), 'room', smoke.id('LA2'), 'Regal'),
    (smoke.id('PGS'), smoke.id('A'), 'room', smoke.id('LA2'), 'Garage');
  insert into public.inventory_items (id, organization_id, kind, inventory_number, name, place_id) values
    (smoke.id('IR1'), smoke.id('A'), 'piece', 'R-241', 'Regalleiter', smoke.id('PRG')),
    (smoke.id('IR2'), smoke.id('A'), 'piece', 'R-242', 'Altregal', smoke.id('PRG')),
    (smoke.id('IB1'), smoke.id('A'), 'piece', 'B-241', 'Beas Bohrer', smoke.id('PS9'));
  perform set_config('kepwise.inventory_rpc', 'on', true);
  update public.inventory_items
     set status = 'disposed', disposed_on = smoke.today(), disposal_reason = 'scrapped'
   where id = smoke.id('IR2');
  perform set_config('kepwise.inventory_rpc', '', true);
  -- Код наклейки вещи Zentrale — для разрешения кода Беей (ей строку не видно).
  perform set_config('smoke.qr_iz1', (select qr_code from public.inventory_items where id = smoke.id('IZ1')), true);
  perform set_config('smoke.qr_ig1', (select qr_code from public.inventory_items where id = smoke.id('IG1')), true);
end $$;

set local role authenticated;

-- R8: право «Инвентаря» — в локации места, а не где-нибудь в фирме. W состоит в
-- головной (только автопарк) и в Süd (просмотр): до 241 членства в головной и права
-- на фирму хватало, чтобы видеть комнаты головной.
do $$
declare v_n integer;
begin
  perform smoke.as_user('W');
  perform smoke.ok('per_location_right: W видит Süd и общее место, не место-локацию и комнаты головной',
    exists (select 1 from public.inventory_places where id = smoke.id('PS9'))
    and exists (select 1 from public.inventory_items where id = smoke.id('IS9'))
    and exists (select 1 from public.inventory_places where id = smoke.id('PG1'))
    and exists (select 1 from public.inventory_items where id = smoke.id('IG1'))
    and not exists (select 1 from public.inventory_places where id in (smoke.id('LA'), smoke.id('PZ1')))
    and not exists (select 1 from public.inventory_items where id = smoke.id('IZ1'))
    and not exists (select 1 from public.inventory_events where item_id = smoke.id('IZ1')));
  perform smoke.ok('per_location_right: хелперы говорят то же, правки нет нигде',
    smoke.id('PS9') in (select public.inventory_visible_place_ids())
    and smoke.id('PG1') in (select public.inventory_visible_place_ids())
    and smoke.id('PZ1') not in (select public.inventory_visible_place_ids())
    and not exists (select 1 from public.inventory_editable_place_ids()));
  update public.inventory_items set note = 'von Wim' where id = smoke.id('IS9');
  get diagnostics v_n = row_count;
  perform smoke.ok('per_location_right: просмотр в Süd — правка описания 0 строк', v_n = 0);
  perform smoke.expect('per_location_right: перемещение вещи Süd', 'no_right',
    $q$select public.inventory_move_item(smoke.id('IS9'), smoke.id('PG1'), null, null, null)$q$);
  perform smoke.expect('per_location_right: вещь головной не видна', 'not_found',
    $q$select public.inventory_set_missing(smoke.id('IZ1'), true, null, null)$q$);
  perform smoke.expect('per_location_right: комнату в Süd не заводит',
    'new row violates row-level security policy for table "inventory_places"',
    format($q$insert into public.inventory_places (organization_id, kind, parent_place_id, name) values (%L, 'room', %L, 'Wim')$q$,
           smoke.id('A'), smoke.id('LA2')));
end $$;

-- Номер занят в невидимом месте — без подписи; код наклейки невидимой вещи — без id.
do $$
declare v_keys text[]; v_null boolean; v_r jsonb;
begin
  perform smoke.as_user('BEA');
  select array_agg(n.number_key order by n.number_key), bool_and(n.location_label is null)
    into v_keys, v_null
    from public.inventory_import_numbers(smoke.id('A2'), array['Z-240', 's-240', 'G-240', 'nope']) n;
  perform smoke.ok('hidden_number_no_label: только номер вещи в невидимом месте, подписи нет',
    v_keys = array['z-240'] and v_null);
  perform smoke.as_user('W');
  perform smoke.expect('hidden_number_no_label: просмотр не импортирует', 'no_right',
    $q$select * from public.inventory_import_numbers(smoke.id('A2'), array['x'])$q$);
  perform smoke.as_user('BEA');

  v_r := public.inventory_resolve_code(current_setting('smoke.qr_iz1'));
  perform smoke.ok('hidden_number_no_label: код вещи Zentrale — не открыть, локация названа, без id',
    (v_r ->> 'can_open')::boolean = false and v_r ->> 'location_label' = 'Zentrale'
    and (v_r ->> 'organization_id')::uuid = smoke.id('A')
    and not (v_r ? 'item_id') and not (v_r ? 'no_right'));
  v_r := public.inventory_resolve_item(smoke.id('IS9'));
  perform smoke.ok('hidden_number_no_label: своя вещь открывается, организация — голова',
    (v_r ->> 'can_open')::boolean and (v_r ->> 'organization_id')::uuid = smoke.id('A'));

  perform smoke.as_user('N');
  v_r := public.inventory_resolve_item(smoke.id('IZ1'));
  perform smoke.ok('hidden_number_no_label: участник без права «Инвентаря» — no_right',
    (v_r ->> 'no_right')::boolean and (v_r ->> 'can_open')::boolean = false and not (v_r ? 'item_id'));
  v_r := public.inventory_resolve_code(current_setting('smoke.qr_ig1'));
  perform smoke.ok('hidden_number_no_label: общее место без права — подписи нет',
    (v_r ->> 'no_right')::boolean and v_r ->> 'location_label' is null);

  perform smoke.as_user('O');
  perform smoke.ok('hidden_number_no_label: чужая фирма — null',
    public.inventory_resolve_item(smoke.id('IZ1')) is null
    and public.inventory_resolve_code(current_setting('smoke.qr_iz1')) is null);
end $$;

-- Файлы вещи — documents/<голова>/inventory/<вещь>/<имя>: по праву правки места вещи.
do $$
declare v_n integer;
begin
  perform smoke.as_user('BEA');
  insert into storage.objects (bucket_id, name)
  values ('documents', smoke.id('A') || '/inventory/' || smoke.id('IS9') || '/p.jpg');
  perform smoke.ok('depot_only_photo_policy: Bea кладёт фото вещи Süd под голову', true);
  perform smoke.expect('depot_only_photo_policy: Bea — фото вещи Zentrale',
    'new row violates row-level security policy for table "objects"',
    format($q$insert into storage.objects (bucket_id, name) values ('documents', %L)$q$,
           smoke.id('A') || '/inventory/' || smoke.id('IZ1') || '/p.jpg'));
  perform smoke.expect('depot_only_photo_policy: вложенная папка',
    'new row violates row-level security policy for table "objects"',
    format($q$insert into storage.objects (bucket_id, name) values ('documents', %L)$q$,
           smoke.id('A') || '/inventory/' || smoke.id('IS9') || '/x/p.jpg'));
  -- Старый путь под локацией (код до 241) — по прежнему правилу, пока его не сменит код.
  insert into storage.objects (bucket_id, name)
  values ('documents', smoke.id('A2') || '/inventory/' || smoke.id('IS9') || '/q.jpg');
  perform smoke.ok('depot_only_photo_policy: путь под своей локацией — по старому правилу', true);

  perform smoke.as_user('C');
  -- Общая разрешающая (член головной) пускает, ограничительная 223/241 — нет.
  perform smoke.expect('depot_only_photo_policy: C (правка только в головной) — в папку вещи Süd под головой',
    'new row violates row-level security policy "documents inventory uploads need inventory edit" for table "objects"',
    format($q$insert into storage.objects (bucket_id, name) values ('documents', %L)$q$,
           smoke.id('A') || '/inventory/' || smoke.id('IS9') || '/c.jpg'));
  perform smoke.as_user('L');
  insert into storage.objects (bucket_id, name)
  values ('documents', smoke.id('A') || '/inventory/' || smoke.id('IZ1') || '/l.jpg');
  perform smoke.ok('depot_only_photo_policy: L кладёт фото вещи Zentrale', true);

  -- Удаление: своё — да, вещи невидимого места — нет (без WHERE: чтения папки у
  -- клиента нет, файлы отдаются ссылкой, а DELETE … WHERE требует и чтения).
  perform smoke.as_user('BEA');
  perform set_config('storage.allow_delete_query', 'true', true);
  delete from storage.objects;
  get diagnostics v_n = row_count;
  perform set_config('storage.allow_delete_query', '', true);
  perform smoke.ok('depot_only_photo_policy: Bea удаляет ровно фото вещи Süd под головой', v_n = 1);
end $$;
reset role;
do $$
begin
  perform smoke.ok('depot_only_photo_policy: фото вещи Zentrale и путь под локацией на месте',
    exists (select 1 from storage.objects where name = smoke.id('A') || '/inventory/' || smoke.id('IZ1') || '/l.jpg')
    and exists (select 1 from storage.objects where name = smoke.id('A2') || '/inventory/' || smoke.id('IS9') || '/q.jpg')
    and not exists (select 1 from storage.objects where name = smoke.id('A') || '/inventory/' || smoke.id('IS9') || '/p.jpg'));
end $$;
set local role authenticated;

-- Перемещение: права по обоим местам, журнал помнит смену локации.
do $$
begin
  perform smoke.as_user('BEA');
  perform public.inventory_move_item(smoke.id('IS9'), smoke.id('PG1'), 'Haken 2', null, null);
  perform smoke.ok('bea_moves_sued_to_shared: вещь в общем месте, событие со снимками и локацией «откуда»',
    (select place_id = smoke.id('PG1') and place_detail = 'Haken 2' from public.inventory_items where id = smoke.id('IS9'))
    and exists (select 1 from public.inventory_events e
                 where e.item_id = smoke.id('IS9') and e.kind = 'moved'
                   and e.from_place_id = smoke.id('PS9') and e.from_place_name = 'Smoke Süd · Werkstatt'
                   and e.to_place_id = smoke.id('PG1') and e.to_place_name = 'Garage'
                   and e.from_org_id = smoke.id('A2') and e.from_org_name = 'Smoke Süd'
                   and e.to_org_id is null and e.to_org_name is null));
  perform smoke.expect('bea_cannot_move_into_zentrale: в комнату Zentrale', 'no_right',
    $q$select public.inventory_move_item(smoke.id('IS9'), smoke.id('PZ1'), null, null, null)$q$);
  perform smoke.expect('bea_cannot_move_into_zentrale: в место-локацию Zentrale', 'no_right',
    $q$select public.inventory_move_item(smoke.id('IS9'), smoke.id('LA'), null, null, null)$q$);
  perform smoke.expect('bea_cannot_move_into_zentrale: вещь Zentrale', 'not_found',
    $q$select public.inventory_move_item(smoke.id('IZ1'), smoke.id('PG1'), null, null, null)$q$);
  perform smoke.expect('bea_cannot_move_into_zentrale: место чужой фирмы', 'no_right',
    $q$select public.inventory_move_item(smoke.id('IS9'), smoke.id('PB1'), null, null, null)$q$);

  -- Внутри одной локации — без локаций в событии; прямо в место-локацию — можно.
  perform public.inventory_move_item(smoke.id('IB1'), smoke.id('PRG'), null, null, null);
  perform smoke.ok('bea_moves_within_location: локации в событии нет',
    exists (select 1 from public.inventory_events e
             where e.item_id = smoke.id('IB1') and e.kind = 'moved'
               and e.from_place_name = 'Smoke Süd · Werkstatt' and e.to_place_name = 'Smoke Süd · Regal'
               and e.from_org_id is null and e.to_org_id is null and e.from_org_name is null));

  -- Восстановление — в место, которое можно править.
  perform public.inventory_dispose_item(smoke.id('IB1'), 'defect', null, null, null);
  perform smoke.expect('restore_place_editable: в комнату Zentrale', 'no_right',
    $q$select public.inventory_restore_item(smoke.id('IB1'), 'Irrtum', smoke.id('PZ1'))$q$);
  perform public.inventory_restore_item(smoke.id('IB1'), 'Irrtum', smoke.id('PG1'));
  perform smoke.ok('restore_place_editable: восстановлена в общее место, снимки и локация «откуда»',
    (select status = 'active' and place_id = smoke.id('PG1') from public.inventory_items where id = smoke.id('IB1'))
    and exists (select 1 from public.inventory_events e
                 where e.item_id = smoke.id('IB1') and e.kind = 'restored'
                   and e.from_place_name = 'Smoke Süd · Regal' and e.to_place_name = 'Garage'
                   and e.from_org_id = smoke.id('A2') and e.to_org_id is null));

  -- Лея (член обеих): из комнаты Süd в комнату Zentrale — обе локации в событии.
  perform smoke.as_user('L');
  perform public.inventory_move_item(smoke.id('IOLD'), smoke.id('PZ1'), null, 'Umzug', null);
  perform smoke.ok('l_moves_sued_to_zentrale: «из Smoke Süd в Zentrale»',
    exists (select 1 from public.inventory_events e
             where e.item_id = smoke.id('IOLD') and e.kind = 'moved' and e.note = 'Umzug'
               and e.from_place_name = 'Smoke Süd · Altlager' and e.to_place_name = 'Zentrale · Lager'
               and e.from_org_id = smoke.id('A2') and e.from_org_name = 'Smoke Süd'
               and e.to_org_id = smoke.id('A') and e.to_org_name = 'Zentrale'));
end $$;

-- «Изменить, где место»: комната ↔ общее место ↔ комната другой локации.
do $$
begin
  perform smoke.as_user('L');
  perform public.inventory_relocate_place(smoke.id('PRG'), 'shared', null);
  perform smoke.ok('relocate_place_room_to_shared: место стало общим',
    (select kind = 'shared' and parent_place_id is null and location_org_id is null and name = 'Regal'
       from public.inventory_places where id = smoke.id('PRG')));
  perform smoke.ok('relocate_place_room_to_shared: вещи места — событие moved, место прежнее; списанной — нет',
    (select count(*) from public.inventory_events e
      where e.item_id = smoke.id('IR1') and e.kind = 'moved'
        and e.from_place_id = smoke.id('PRG') and e.to_place_id = smoke.id('PRG')
        and e.from_place_name = 'Smoke Süd · Regal' and e.to_place_name = 'Regal'
        and e.from_org_id = smoke.id('A2') and e.from_org_name = 'Smoke Süd'
        and e.to_org_id is null) = 1
    and not exists (select 1 from public.inventory_events e where e.item_id = smoke.id('IR2') and e.kind = 'moved')
    and (select place_id = smoke.id('PRG') from public.inventory_items where id = smoke.id('IR1')));

  perform public.inventory_relocate_place(smoke.id('PRG'), 'room', smoke.id('A'));
  perform smoke.ok('relocate_place_shared_to_room: общее место → комната Zentrale',
    (select kind = 'room' and parent_place_id = smoke.id('LA') and location_org_id = smoke.id('A')
       from public.inventory_places where id = smoke.id('PRG'))
    and exists (select 1 from public.inventory_events e
                 where e.item_id = smoke.id('IR1') and e.kind = 'moved'
                   and e.from_place_name = 'Regal' and e.to_place_name = 'Zentrale · Regal'
                   and e.from_org_id is null and e.to_org_id = smoke.id('A') and e.to_org_name = 'Zentrale'));
  perform public.inventory_relocate_place(smoke.id('PRG'), 'room', smoke.id('A2'));
  perform public.inventory_relocate_place(smoke.id('PRG'), 'room', smoke.id('A2'));
  perform smoke.ok('relocate_place_room_to_room: комната Zentrale → комната Süd, повтор без события',
    (select kind = 'room' and parent_place_id = smoke.id('LA2') and location_org_id = smoke.id('A2')
       from public.inventory_places where id = smoke.id('PRG'))
    and (select count(*) from public.inventory_events e where e.item_id = smoke.id('IR1') and e.kind = 'moved') = 3
    and exists (select 1 from public.inventory_events e
                 where e.item_id = smoke.id('IR1') and e.kind = 'moved'
                   and e.from_place_name = 'Zentrale · Regal' and e.to_place_name = 'Smoke Süd · Regal'
                   and e.from_org_id = smoke.id('A') and e.to_org_id = smoke.id('A2')));

  perform smoke.expect('relocate_place: место-локацию не переложить', 'place_is_location',
    $q$select public.inventory_relocate_place(smoke.id('LA2'), 'shared', null)$q$);
  perform smoke.expect('relocate_place: вид только room или shared', 'place_kind_invalid',
    $q$select public.inventory_relocate_place(smoke.id('PRG'), 'location', smoke.id('A'))$q$);
  perform smoke.expect('relocate_place: комнате нужна локация', 'place_kind_invalid',
    $q$select public.inventory_relocate_place(smoke.id('PRG'), 'room', null)$q$);
  perform smoke.expect('relocate_place: общему месту локация не нужна', 'place_kind_invalid',
    $q$select public.inventory_relocate_place(smoke.id('PRG'), 'shared', smoke.id('A'))$q$);
  perform smoke.expect('relocate_place: имя занято среди общих мест', 'place_name_taken',
    $q$select public.inventory_relocate_place(smoke.id('PGS'), 'shared', null)$q$);
  perform smoke.expect('relocate_place: имя занято в новой локации', 'place_name_taken',
    $q$select public.inventory_relocate_place(smoke.id('PG1'), 'room', smoke.id('A2'))$q$);
  perform smoke.expect('relocate_place: локация чужой фирмы', 'place_other_company',
    $q$select public.inventory_relocate_place(smoke.id('PRG'), 'room', smoke.id('B'))$q$);

  perform smoke.as_user('BEA');
  perform smoke.expect('relocate_place: Bea — в Zentrale нельзя (цель без правки)', 'no_right',
    $q$select public.inventory_relocate_place(smoke.id('PRG'), 'room', smoke.id('A'))$q$);
  perform smoke.expect('relocate_place: Bea — комнату Zentrale не видно', 'not_found',
    $q$select public.inventory_relocate_place(smoke.id('PZ1'), 'shared', null)$q$);
  perform smoke.as_user('V');
  perform smoke.expect('relocate_place: просмотр', 'no_right',
    $q$select public.inventory_relocate_place(smoke.id('PZ1'), 'shared', null)$q$);
end $$;
reset role;

-- Inventursperre: ни место, ни его вещи, ни цель не в открытом пересчёте. Каждый
-- случай — в подтранзакции, которая откатывается (пересчёт одного на фирму).
do $$
begin
  perform smoke.as_user('L');
  begin
    insert into public.inventory_counts (organization_id, count_no, title, method, reference_date, snapshot_on, place_ids, company_wide)
    values (smoke.id('A'), 941, 'Rahmen Regal', 'stichtag', current_date, current_date, array[smoke.id('PRG')], true);
    perform smoke.expect_detail('relocate_place_blocked_in_count: место в рамке', 'place_in_count', 'Rahmen Regal',
      $q$select public.inventory_relocate_place(smoke.id('PRG'), 'shared', null)$q$);
    raise exception 'smoke_undo';
  exception when raise_exception then
    if sqlerrm <> 'smoke_undo' then raise; end if;
  end;
  begin
    insert into public.inventory_counts (id, organization_id, count_no, title, method, reference_date, snapshot_on, place_ids, company_wide)
    values ('f2410000-0000-4000-8000-000000000001', smoke.id('A'), 942, 'Zeile Regal', 'stichtag', current_date, current_date,
            array[smoke.id('PZ1')], true);
    insert into public.inventory_count_lines
      (organization_id, count_id, line_no, source, item_kind, inventory_number, item_name, unit, place_id, place_name, item_id)
    values (smoke.id('A'), 'f2410000-0000-4000-8000-000000000001', 1, 'snapshot', 'piece', 'R-241', 'Regalleiter', 'pcs',
            smoke.id('PZ1'), 'Zentrale · Lager', smoke.id('IR1'));
    perform smoke.expect_detail('relocate_place_blocked_in_count: вещь места в пересчёте', 'place_in_count', 'Zeile Regal',
      $q$select public.inventory_relocate_place(smoke.id('PRG'), 'shared', null)$q$);
    raise exception 'smoke_undo';
  exception when raise_exception then
    if sqlerrm <> 'smoke_undo' then raise; end if;
  end;
  begin
    insert into public.inventory_counts (organization_id, count_no, title, method, reference_date, snapshot_on, place_ids, company_wide)
    values (smoke.id('A'), 943, 'Zentrale komplett', 'stichtag', current_date, current_date, array[smoke.id('LA'), smoke.id('PZ1')], true);
    perform smoke.expect_detail('relocate_place_blocked_in_count: место-локация цели в рамке', 'place_in_count', 'Zentrale komplett',
      $q$select public.inventory_relocate_place(smoke.id('PRG'), 'room', smoke.id('A'))$q$);
    raise exception 'smoke_undo';
  exception when raise_exception then
    if sqlerrm <> 'smoke_undo' then raise; end if;
  end;
  perform smoke.ok('relocate_place_blocked_in_count: пересчётов не осталось, место прежнее',
    not exists (select 1 from public.inventory_counts where count_no in (941, 942, 943))
    and (select kind = 'room' and location_org_id = smoke.id('A2') from public.inventory_places where id = smoke.id('PRG')));
  perform set_config('request.jwt.claims', '', true);

  perform smoke.ok('move_to_location_gone: перенос в другую локацию — обычное перемещение',
    to_regprocedure('public.inventory_move_item_to_location(uuid,uuid,uuid,text)') is null
    and to_regprocedure('public.inventory_relocate_place(uuid,text,uuid)') is not null);
  perform smoke.ok('move_to_location_gone: служебный перенос 240 не выдан и служебному ключу',
    not has_function_privilege('service_role', 'public.inventory_240_move_org_data(uuid)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.inventory_relocate_place(uuid,text,uuid)', 'EXECUTE'));
end $$;

set local role authenticated;

-- ═══ 0. Реестр без пересчёта (241: комнаты мест-локаций, вещи на голове) ════
do $$
declare v numeric; v_status text;
begin
  perform smoke.as_user('L');
  insert into public.inventory_places (id, organization_id, kind, parent_place_id, name) values
    (smoke.id('PA1'), smoke.id('A'), 'room', smoke.id('LA'), 'Büro 1'),
    (smoke.id('PA2'), smoke.id('A'), 'room', smoke.id('LA'), 'Archiv'),
    (smoke.id('PA3'), smoke.id('A'), 'room', smoke.id('LA'), 'Küche'),
    (smoke.id('PS1'), smoke.id('A'), 'room', smoke.id('LA2'), 'Halle'),
    (smoke.id('PS2'), smoke.id('A'), 'room', smoke.id('LA2'), 'Keller');

  insert into public.inventory_items (id, organization_id, kind, inventory_number, name, place_id, unit, quantity) values
    (smoke.id('I1'), smoke.id('A'), 'piece', 'M-1', 'Monitor', smoke.id('PA1'), 'pcs', 1),
    (smoke.id('I2'), smoke.id('A'), 'piece', 'M-2', 'Laptop', smoke.id('PA1'), 'pcs', 1),
    (smoke.id('I3'), smoke.id('A'), 'piece', 'M-3', 'Drucker', smoke.id('PA1'), 'pcs', 1),
    (smoke.id('I4'), smoke.id('A'), 'stock', 'P-1', 'Papier A4', smoke.id('PA2'), 'ream', 10),
    (smoke.id('I5'), smoke.id('A'), 'piece', 'M-5', 'Beamer', smoke.id('PA1'), 'pcs', 1),
    (smoke.id('I6'), smoke.id('A'), 'piece', 'S-17', 'Schrank', smoke.id('PS1'), 'pcs', 1),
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

  -- Перемещение внутри локации: снимки — полная подпись (у фирмы две локации).
  perform public.inventory_move_item(smoke.id('I7'), smoke.id('PA2'), 'Ecke', null, smoke.today());
  perform smoke.ok('0.6 перемещение + событие moved',
    (select i.place_id = smoke.id('PA2') and i.place_detail = 'Ecke' from public.inventory_items i where i.id = smoke.id('I7'))
    and exists (select 1 from public.inventory_events e where e.item_id = smoke.id('I7') and e.kind = 'moved'
                 and e.from_place_name = 'Zentrale · Küche' and e.to_place_name = 'Zentrale · Archiv'
                 and e.from_org_id is null and e.to_org_id is null));
  perform smoke.expect('0.6 место чужой фирмы', 'no_right',
    $q$select public.inventory_move_item(smoke.id('I7'), smoke.id('PB1'), null, null, null)$q$);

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
  perform smoke.ok('0.8 QR: просмотр открывает (вещь видна — подпись локации не нужна)',
    (r ->> 'can_open')::boolean and (r ->> 'organization_id')::uuid = smoke.id('A') and r ->> 'location_label' is null);

  perform smoke.as_user('N');
  perform smoke.expect('0.9 без права: приход', 'not_found',
    $q$select public.inventory_book_quantity(smoke.id('I4'), 'in', 1, null, null)$q$);
  r := public.inventory_resolve_item(smoke.id('I1'));
  perform smoke.ok('0.9 QR: участник без права → no_right без данных вещи',
    r = jsonb_build_object('organization_id', smoke.id('A'), 'can_open', false, 'location_label', 'Zentrale', 'no_right', true));

  perform smoke.as_user('O');
  perform smoke.expect('0.10 чужая фирма: приход', 'not_found',
    $q$select public.inventory_book_quantity(smoke.id('I4'), 'in', 1, null, null)$q$);
  perform smoke.ok('0.10 QR: чужая фирма → null', public.inventory_resolve_item(smoke.id('I1')) is null);
end $$;

reset role;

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
  perform smoke.ok('15f смена названия отметку НЕ сбрасывает (на ленте только номер)',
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
  v_r := public.inventory_resolve_code(v_code);
  perform smoke.ok('15l участник без права: no_right без item_id',
    (v_r ->> 'no_right')::boolean and (v_r ->> 'can_open')::boolean = false and not (v_r ? 'item_id'));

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
  perform smoke.ok('15o профиль: автор подставлен по умолчанию',
    (select created_by = smoke.id('L')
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
  update public.inventory_label_profiles set tape_mm = 12 where id = smoke.id('PR1');
  perform smoke.ok('15s правка профиля',
    (select tape_mm = 12 from public.inventory_label_profiles where id = smoke.id('PR1')));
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

-- ═══ 242. Сцена пересчёта фирмы (postgres) ═════════════════════════════════
-- Старый закрытый пересчёт Smoke Süd «до 240» (на локации, номер 5, строка и подпись);
-- локация Smoke West (депо, в ней никто из сцены не состоит) с комнатой и вещью.
do $$
begin
  perform smoke.put('KS',  'f2420000-0000-4000-8000-000000000001');
  perform smoke.put('A4',  'b1000000-0000-4000-8000-000000000007');
  perform smoke.put('PW1', 'c2420000-0000-4000-8000-000000000001');
  perform smoke.put('PWN', 'c2420000-0000-4000-8000-000000000002');
  perform smoke.put('PNEU', 'c2420000-0000-4000-8000-000000000003');
  perform smoke.put('IW1', 'd2420000-0000-4000-8000-000000000001');
  perform smoke.put('X7',  'e1000000-0000-4000-8000-000000000007');

  -- Мимо стражей (как KOST в секции 240): строки «до 240» сегодня не вставить.
  alter table public.inventory_counts disable trigger inventory_counts_guard;
  alter table public.inventory_counts disable trigger inventory_data_head_only;
  alter table public.inventory_count_lines disable trigger inventory_count_lines_guard;
  alter table public.inventory_count_lines disable trigger inventory_data_head_only;
  alter table public.inventory_count_signatures disable trigger inventory_count_signatures_guard;
  alter table public.inventory_count_signatures disable trigger inventory_data_head_only;
  insert into public.inventory_counts
    (id, organization_id, count_no, title, method, reference_date, snapshot_on, status, closed_at)
  values (smoke.id('KS'), smoke.id('A2'), 5, 'Inventur Süd alt', 'stichtag', current_date - 30, current_date - 30,
          'closed', now());
  insert into public.inventory_count_lines
    (organization_id, count_id, line_no, source, item_kind, inventory_number, item_name, unit, place_id, place_name, result)
  values (smoke.id('A2'), smoke.id('KS'), 1, 'snapshot', 'piece', 'S-17', 'Schrank', 'pcs', smoke.id('PS1'), 'Halle', 'ok');
  insert into public.inventory_count_signatures
    (organization_id, count_id, role, signer_user_id, captured_by, signer_name, signature_path, signed_at, status)
  values (smoke.id('A2'), smoke.id('KS'), 'leader', smoke.id('D'), smoke.id('D'), 'Dora Depot',
          smoke.id('A2') || '/inventur/' || smoke.id('KS') || '/d.png', now(), 'signed');
  alter table public.inventory_counts enable trigger inventory_counts_guard;
  alter table public.inventory_counts enable trigger inventory_data_head_only;
  alter table public.inventory_count_lines enable trigger inventory_count_lines_guard;
  alter table public.inventory_count_lines enable trigger inventory_data_head_only;
  alter table public.inventory_count_signatures enable trigger inventory_count_signatures_guard;
  alter table public.inventory_count_signatures enable trigger inventory_data_head_only;
  -- R6: повторная выдача протокола старого пересчёта пишет export на его локацию.
  insert into public.inventory_count_report_hashes (organization_id, count_id, kind, sha256, export_id)
  values (smoke.id('A2'), smoke.id('KS'), 'export', repeat('c', 64), gen_random_uuid());

  insert into public.organizations (id, name, parent_id) values (smoke.id('A4'), 'Smoke West', smoke.id('A'));
  perform smoke.put('LW', (select p.id from public.inventory_places p
                            where p.kind = 'location' and p.location_org_id = smoke.id('A4')));
  insert into public.inventory_places (id, organization_id, kind, parent_place_id, name)
  values (smoke.id('PW1'), smoke.id('A'), 'room', smoke.id('LW'), 'Westlager');
  insert into public.inventory_items (id, organization_id, kind, inventory_number, name, place_id)
  values (smoke.id('IW1'), smoke.id('A'), 'piece', 'W-242', 'Westleiter', smoke.id('PW1'));
end $$;

set local role authenticated;

-- Старый пересчёт локации читают её члены, как в 223; действия — прежние отказы 224.
do $$
declare v_line uuid;
begin
  perform smoke.as_user('D');
  perform smoke.ok('old_count_readable_by_location: D (Süd) видит старый пересчёт Süd, строку, подпись, хэш',
    exists (select 1 from public.inventory_counts where id = smoke.id('KS') and not company_wide)
    and exists (select 1 from public.inventory_count_lines where count_id = smoke.id('KS'))
    and exists (select 1 from public.inventory_count_signatures where count_id = smoke.id('KS'))
    and exists (select 1 from public.inventory_count_report_hashes where count_id = smoke.id('KS'))
    and public.inventory_count_full_view(smoke.id('KS'))
    and public.inventory_count_leader(smoke.id('KS')));
  select id into v_line from public.inventory_count_lines where count_id = smoke.id('KS');
  perform smoke.expect('old_count_readable_by_location: старый закрыт — отметка', 'count_not_open',
    format('select public.inventory_record_entry(%L, gen_random_uuid(), %L, 1, null, null, null, false, null)',
           smoke.id('KS'), v_line));
  perform smoke.expect('old_count_readable_by_location: старый закрыт — аннулировать', 'count_closed_final',
    $q$select public.inventory_annul_count(smoke.id('KS'), 'x')$q$);

  perform smoke.as_user('C');
  perform smoke.ok('old_count_readable_by_location: C (только Zentrale) — ни заголовка, ни строк, ни подписей, ни хэша',
    not exists (select 1 from public.inventory_counts where id = smoke.id('KS'))
    and not exists (select 1 from public.inventory_count_lines where count_id = smoke.id('KS'))
    and not exists (select 1 from public.inventory_count_signatures where count_id = smoke.id('KS'))
    and not exists (select 1 from public.inventory_count_report_hashes where count_id = smoke.id('KS'))
    and not public.inventory_count_full_view(smoke.id('KS'))
    and not public.inventory_count_leader(smoke.id('KS')));
  perform smoke.expect('old_count_readable_by_location: C — старый пересчёт не найден', 'not_found',
    $q$select public.inventory_annul_count(smoke.id('KS'), 'x')$q$);
end $$;

-- Старт: рамка обязательна, места — с правкой.
do $$
begin
  perform smoke.as_user('L');
  -- Пустая комната Süd в архив — место из архива в рамку не берут.
  update public.inventory_places set archived_at = now()
   where organization_id = smoke.id('A') and kind = 'room' and name = 'Bea Raum';
  perform smoke.expect('start: без рамки', 'places_required',
    $q$select public.inventory_start_count(smoke.id('A'), 'x', 'stichtag', null, null, true, '')$q$);
  perform smoke.expect('start: пустая рамка', 'places_required',
    $q$select public.inventory_start_count(smoke.id('A'), 'x', 'stichtag', null, '{}'::uuid[], true, '')$q$);
  perform smoke.expect('start: место чужой фирмы', 'no_right',
    $q$select public.inventory_start_count(smoke.id('A'), 'x', 'stichtag', null, array[smoke.id('PB1')], true, '')$q$);
  perform smoke.expect('start: место локации, где Лея не состоит', 'no_right',
    $q$select public.inventory_start_count(smoke.id('A'), 'x', 'stichtag', null, array[smoke.id('LW')], true, '')$q$);
  perform smoke.expect('start: место из архива', 'place_archived',
    $q$select public.inventory_start_count(smoke.id('A'), 'x', 'stichtag', null,
         array[(select id from public.inventory_places where kind = 'room' and name = 'Bea Raum')], true, '')$q$);
  perform smoke.as_user('BEA');
  perform smoke.expect('start: Bea — место Zentrale без правки', 'no_right',
    $q$select public.inventory_start_count(smoke.id('A2'), 'x', 'stichtag', null, array[smoke.id('LA')], true, '')$q$);
end $$;

-- ═══ 1–7, 12. Пересчёт фирмы K1: Zentrale и Smoke Süd ══════════════════════
do $$
declare v_k uuid; r jsonb; v_ids uuid[];
begin
  perform smoke.as_user('L');
  -- p_org — любая организация фирмы: пересчёт ляжет на голову.
  v_k := public.inventory_start_count(smoke.id('A2'), 'Jahresinventur', 'stichtag', null,
                                      array[smoke.id('LA'), smoke.id('LA2')], true, 'Alles zählen');
  perform smoke.put('K1', v_k);
  select place_ids into v_ids from public.inventory_counts where id = v_k;
  perform smoke.ok('one_open_per_company: пересчёт фирмы на голове, рамка — места-локации и их комнаты не из архива',
    (select organization_id = smoke.id('A') and company_wide and status = 'counting'
            and started_by_name = 'Lea Leiter' and snapshot_on = smoke.today()
       from public.inventory_counts where id = v_k)
    and v_ids @> array[smoke.id('LA'), smoke.id('LA2'), smoke.id('PZ1'), smoke.id('PA1'), smoke.id('PA2'),
                       smoke.id('PA3'), smoke.id('PS1'), smoke.id('PS2'), smoke.id('PRG')]
    and cardinality(v_ids) = (select count(*) from public.inventory_places p
                               where p.id in (smoke.id('LA'), smoke.id('LA2'))
                                  or (p.kind = 'room' and p.archived_at is null
                                      and p.parent_place_id in (smoke.id('LA'), smoke.id('LA2'))))
    and not (smoke.id('PG1') = any (v_ids))
    and not exists (select 1 from public.inventory_places p where p.id = any (v_ids) and p.archived_at is not null));
  perform smoke.ok('numbering_continues: номер — после старого пересчёта Süd (5)',
    (select count_no = 6 from public.inventory_counts where id = v_k));
  perform smoke.ok('1.0 снимок: 15 строк — вещи рамки, подпись места «Локация · Комната»',
    (select count(*) from public.inventory_count_lines where count_id = v_k) = 15
    and (select count(*) from public.inventory_items
          where place_id = any (v_ids) and status <> 'disposed') = 15
    and (select place_name = 'Zentrale · Büro 1' from public.inventory_count_lines where id = smoke.line('K1', 'I1'))
    and (select place_name = 'Smoke Süd · Halle' from public.inventory_count_lines where id = smoke.line('K1', 'I6')));
  perform smoke.expect('1.0 второй открытый пересчёт', 'count_open',
    $q$select public.inventory_start_count(smoke.id('A'), 'noch einer', 'stichtag', null, array[smoke.id('PA1')], true, '')$q$);
  -- Строки для тех, кому их не видно (smoke.line читает под ролью вызывающего).
  perform smoke.put('LI2', smoke.line('K1', 'I2'));
  perform smoke.put('LI6', smoke.line('K1', 'I6'));
  perform smoke.put('LI9', smoke.line('K1', 'I9'));
  perform smoke.put('LIR1', smoke.line('K1', 'IR1'));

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
  -- Место рамки: «Изменить, где место» закрыто (241), рамка — с обеих сторон (R13).
  perform smoke.expect_detail('4g «Изменить, где место» для места рамки', 'place_in_count', 'Jahresinventur',
    $q$select public.inventory_relocate_place(smoke.id('PRG'), 'shared', null)$q$);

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
  perform smoke.expect('1f найдено в месте вне рамки (общее место)', 'place_not_in_count',
    $q$select public.inventory_record_entry(smoke.id('K1'), gen_random_uuid(), smoke.line('K1', 'I1'), 1, smoke.id('PG1'), null, null, false, null)$q$);
  perform smoke.expect('1f найдено в месте чужой фирмы', 'place_not_in_count',
    $q$select public.inventory_record_entry(smoke.id('K1'), gen_random_uuid(), smoke.line('K1', 'I1'), 1, smoke.id('PB1'), null, null, false, null)$q$);

  perform smoke.as_user('D');
  perform smoke.expect('one_open_per_company: D не начинает пересчёт Süd, пока открыт пересчёт фирмы', 'count_open',
    $q$select public.inventory_start_count(smoke.id('A2'), 'Süd', 'stichtag', null, array[smoke.id('LA2')], true, '')$q$);
end $$;

-- Считающий депо: только строки своих мест.
do $$
declare r jsonb;
begin
  perform smoke.as_user('BEA');
  perform smoke.ok('depot_counter_records_own_line: заголовок пересчёта фирмы виден, строки — только мест Süd',
    exists (select 1 from public.inventory_counts where id = smoke.id('K1'))
    and (select count(*) from public.inventory_count_lines where count_id = smoke.id('K1')) = 2
    and (select bool_and(item_id in (smoke.id('I6'), smoke.id('IR1')))
           from public.inventory_count_lines where count_id = smoke.id('K1')));
  perform smoke.ok('depot_counter_records_own_line: роли — считающий Süd, не руководитель, протокол целиком не виден',
    public.inventory_count_counter(smoke.id('K1'), smoke.id('PRG'))
    and not public.inventory_count_counter(smoke.id('K1'), smoke.id('PA1'))
    and not public.inventory_count_counter(smoke.id('K1'), smoke.id('PG1'))
    and not public.inventory_count_counter(smoke.id('K1'), null)
    and not public.inventory_count_leader(smoke.id('K1'))
    and not public.inventory_count_full_view(smoke.id('K1')));
  r := public.inventory_record_entry(smoke.id('K1'), gen_random_uuid(), smoke.id('LIR1'), 1, null, null, null, false, now());
  perform smoke.ok('depot_counter_records_own_line: отметка на строке Süd',
    (r ->> 'duplicate')::boolean = false and (r ->> 'line_id')::uuid = smoke.id('LIR1'));
  perform smoke.expect('depot_counter_records_own_line: строка Zentrale', 'no_right',
    $q$select public.inventory_record_entry(smoke.id('K1'), gen_random_uuid(), smoke.id('LI9'), 1, null, null, null, false, null)$q$);
  perform smoke.expect('depot_counter_records_own_line: найдено в месте Zentrale (не видно)', 'no_right',
    $q$select public.inventory_record_entry(smoke.id('K1'), gen_random_uuid(), smoke.id('LIR1'), 1, smoke.id('PA1'), null, null, false, null)$q$);
  perform smoke.expect('depot_counter_records_own_line: новая вещь в комнату Zentrale', 'no_right',
    $q$select public.inventory_add_item_during_count(smoke.id('K1'), gen_random_uuid(), 'piece', 'x', '', 1, 'pcs', smoke.id('PA1'))$q$);
  perform smoke.expect('leader_needs_full_view: Bea закрывает', 'no_right',
    $q$select public.inventory_close_count(smoke.id('K1'))$q$);
  perform smoke.expect('leader_needs_full_view: Bea — к проверке', 'no_right',
    $q$select public.inventory_set_count_status(smoke.id('K1'), 'review')$q$);
  perform smoke.expect('leader_needs_full_view: Bea аннулирует', 'no_right',
    $q$select public.inventory_annul_count(smoke.id('K1'), 'x')$q$);

  perform smoke.as_user('V');
  perform smoke.expect('просмотр не считает', 'no_right',
    $q$select public.inventory_record_entry(smoke.id('K1'), gen_random_uuid(), smoke.id('LI9'), 1, null, null, null, false, null)$q$);
  perform smoke.as_user('N');
  perform smoke.ok('без права «Инвентаря» заголовка не видно', not exists (select 1 from public.inventory_counts where id = smoke.id('K1')));
  perform smoke.expect('без права «Инвентаря» — not_found', 'not_found',
    $q$select public.inventory_record_entry(smoke.id('K1'), gen_random_uuid(), smoke.id('LI9'), 1, null, null, null, false, null)$q$);
end $$;

-- Второй считающий (Zentrale).
do $$
declare v_k uuid := smoke.id('K1'); r jsonb; v_num text;
begin
  perform smoke.as_user('C');
  perform public.inventory_record_entry(v_k, gen_random_uuid(), smoke.line('K1', 'I2'), 0, null, null, null, false, now());
  perform public.inventory_record_entry(v_k, gen_random_uuid(), smoke.line('K1', 'I3'), 1, smoke.id('PA2'), null, null, false, now());
  perform public.inventory_record_entry(v_k, gen_random_uuid(), smoke.line('K1', 'I4'), 8, null, null, null, false, now());
  perform public.inventory_record_entry(v_k, gen_random_uuid(), smoke.line('K1', 'I5'), 0, null, null, null, false, now());
  perform public.inventory_record_entry(v_k, gen_random_uuid(), smoke.line('K1', 'I7'), 1, null, null, null, false, now());
  perform smoke.ok('C видит строки Zentrale, не Süd',
    not exists (select 1 from public.inventory_count_lines where count_id = v_k and id in (smoke.id('LI6'), smoke.id('LIR1')))
    and exists (select 1 from public.inventory_count_lines where count_id = v_k and id = smoke.id('LI9')));
  perform smoke.expect('C: строка Süd', 'no_right',
    $q$select public.inventory_record_entry(smoke.id('K1'), gen_random_uuid(), smoke.id('LI6'), 1, null, null, null, false, null)$q$);
  perform smoke.ok('найденное место — снимок полной подписью',
    exists (select 1 from public.inventory_count_entries e
             where e.line_id = smoke.line('K1', 'I3') and e.found_place_name = 'Zentrale · Archiv'));

  -- 2. Повтор добавления с тем же id вещи.
  r := public.inventory_add_item_during_count(v_k, smoke.id('X1'), 'piece', 'Kaffeemaschine', '', 1, 'pcs', smoke.id('PA3'));
  perform smoke.ok('2a добавлена при обходе', (r ->> 'duplicate')::boolean = false and (r ->> 'item_id')::uuid = smoke.id('X1'));
  r := public.inventory_add_item_during_count(v_k, smoke.id('X1'), 'piece', 'Kaffeemaschine', '', 1, 'pcs', smoke.id('PA3'));
  perform smoke.ok('2b повтор → duplicate', (r ->> 'duplicate')::boolean = true and (r ->> 'item_id')::uuid = smoke.id('X1'));
  select inventory_number into v_num from public.inventory_items where id = smoke.id('X1');
  perform smoke.ok('2c вещь одна на голове, номер INV-, событие created со ссылкой на пересчёт, строка с подписью места',
    (select count(*) from public.inventory_items where id = smoke.id('X1') and organization_id = smoke.id('A')) = 1
    and v_num like 'INV-%'
    and (select count(*) from public.inventory_count_lines
          where count_id = v_k and item_id = smoke.id('X1') and source = 'added' and place_name = 'Zentrale · Küche') = 1
    and exists (select 1 from public.inventory_events e where e.item_id = smoke.id('X1') and e.kind = 'created' and e.count_id = v_k)
    and (select count(*) from public.inventory_count_entries e where e.line_id = smoke.line('K1', 'X1') and e.counted_qty = 1) = 1);
  perform smoke.expect('2a2 новая вещь в место вне рамки', 'place_not_in_count',
    $q$select public.inventory_add_item_during_count(smoke.id('K1'), gen_random_uuid(), 'piece', 'x', '', 1, 'pcs', smoke.id('PG1'))$q$);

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

  -- 3. Номер вещи вне рамки, в месте, которого Carl не видит (Smoke West).
  r := public.inventory_add_item_during_count(v_k, smoke.id('X2'), 'piece', 'Leiter', 'w-242', 1, 'pcs', smoke.id('PA3'));
  perform smoke.ok('3a вещь вне рамки в невидимом месте: без подписи места и без переноса',
    (r -> 'other_location' ->> 'item_id')::uuid = smoke.id('IW1')
    and r -> 'other_location' ->> 'location_label' is null
    and (r -> 'other_location' ->> 'can_move')::boolean = false
    and not exists (select 1 from public.inventory_items where id = smoke.id('X2')));
  perform smoke.expect('3a «перенести сюда» без правки места вещи', 'no_right',
    $q$select public.inventory_move_item_here(smoke.id('K1'), smoke.id('IW1'), smoke.id('PA3'), null, null)$q$);

  -- 7. Дубли обхода.
  perform public.inventory_add_item_during_count(v_k, smoke.id('X3'), 'piece', 'Tablet (doppelt)', '', 1, 'pcs', smoke.id('PA1'));
  perform public.inventory_add_item_during_count(v_k, smoke.id('X4'), 'piece', 'Irrtum', '', 1, 'pcs', smoke.id('PA3'));
end $$;

-- Лея: «перенести сюда» из общего места, дубли, комната во время пересчёта, остальной счёт.
do $$
declare v_k uuid := smoke.id('K1'); r jsonb; v_lx3 uuid; v_lx4 uuid; v_item text;
begin
  perform smoke.as_user('L');
  r := public.inventory_add_item_during_count(v_k, smoke.id('X2'), 'piece', 'Leiter', 'g-240', 1, 'pcs', smoke.id('PA3'));
  perform smoke.ok('3b вещь вне рамки в видимом месте: подпись места и перенос',
    (r -> 'other_location' ->> 'item_id')::uuid = smoke.id('IG1')
    and r -> 'other_location' ->> 'location_label' = 'Garage'
    and (r -> 'other_location' ->> 'can_move')::boolean = true);
  -- R13: обычное перемещение в место, которое сейчас считают, — нет.
  perform smoke.expect('3b перемещение в рамку открытого пересчёта', 'target_in_open_count',
    $q$select public.inventory_move_item(smoke.id('IG1'), smoke.id('PA3'), null, null, null)$q$);
  perform smoke.expect('3b «перенести сюда» в место вне рамки', 'place_not_in_count',
    $q$select public.inventory_move_item_here(smoke.id('K1'), smoke.id('IG1'), smoke.id('PG1'), null, null)$q$);
  -- «Перенести сюда» — обычное перемещение и строка обхода одной транзакцией.
  r := public.inventory_move_item_here(v_k, smoke.id('IG1'), smoke.id('PA3'), null, 'bei Inventur gefunden');
  perform smoke.ok('3c перемещена в место рамки, событие moved со снимками и локацией, строка на эту вещь',
    (r ->> 'item_id')::uuid = smoke.id('IG1') and (r ->> 'duplicate')::boolean = false
    and (select organization_id = smoke.id('A') and place_id = smoke.id('PA3') from public.inventory_items where id = smoke.id('IG1'))
    and exists (select 1 from public.inventory_events e
                 where e.item_id = smoke.id('IG1') and e.kind = 'moved' and e.note = 'bei Inventur gefunden'
                   and e.from_place_name = 'Garage' and e.to_place_name = 'Zentrale · Küche'
                   and e.from_org_id is null and e.to_org_id = smoke.id('A') and e.to_org_name = 'Zentrale')
    and not exists (select 1 from public.inventory_items where id = smoke.id('X2')));
  -- Повтор «Перенести сюда» (вещь уже здесь) — та же строка.
  r := public.inventory_move_item_here(v_k, smoke.id('IG1'), smoke.id('PA3'), null, null);
  perform smoke.ok('3d повтор «Перенести сюда» → duplicate', (r ->> 'item_id')::uuid = smoke.id('IG1') and (r ->> 'duplicate')::boolean = true);
  r := public.inventory_add_item_during_count(v_k, smoke.id('X2'), 'piece', 'Leiter', 'G-240', 1, 'pcs', smoke.id('PA3'));
  perform smoke.ok('3d повтор добавления → duplicate', (r ->> 'item_id')::uuid = smoke.id('IG1') and (r ->> 'duplicate')::boolean = true);
  perform smoke.expect('3e номер из снимка этого пересчёта', 'number_taken_here',
    $q$select public.inventory_add_item_during_count(smoke.id('K1'), gen_random_uuid(), 'piece', 'Monitor', 'm-1', 1, 'pcs', smoke.id('PA1'))$q$);

  -- 7. «Добавлено по ошибке» и «Это та же вещь».
  v_lx3 := smoke.line('K1', 'X3');
  v_lx4 := smoke.line('K1', 'X4');
  perform smoke.put('LX3', v_lx3);
  perform smoke.put('LX4', v_lx4);
  perform smoke.put('LX1', smoke.line('K1', 'X1'));
  perform smoke.as_user('BEA');
  perform smoke.expect('7a Bea снимает строку обхода Zentrale', 'no_right',
    format('select public.inventory_withdraw_added_line(%L, %L)', v_lx4, 'falsch'));
  perform smoke.expect('7c Bea привязывает строки Zentrale', 'no_right',
    format('select public.inventory_link_same_item(%L, %L)', v_lx3, smoke.id('LI9')));
  perform smoke.as_user('L');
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

  -- Комната, заведённая во время пересчёта в месте-локации из рамки, — в рамке.
  insert into public.inventory_places (id, organization_id, kind, parent_place_id, name)
  values (smoke.id('PNEU'), smoke.id('A'), 'room', smoke.id('LA2'), 'Neuraum');
  perform smoke.ok('room_appended_to_open_count: новая комната Süd дописана в рамку',
    (select smoke.id('PNEU') = any (place_ids) from public.inventory_counts where id = v_k)
    and public.inventory_count_leader(v_k));
  r := public.inventory_add_item_during_count(v_k, smoke.id('X7'), 'piece', 'Neuer Stuhl', '', 1, 'pcs', smoke.id('PNEU'));
  perform smoke.ok('room_appended_to_open_count: в новую комнату вносят вещь',
    (r ->> 'duplicate')::boolean = false
    and (select place_name = 'Smoke Süd · Neuraum' from public.inventory_count_lines where id = (r ->> 'line_id')::uuid));

  -- Комната из архива, возвращённая во время пересчёта в месте-локации рамки, — тоже в рамке.
  update public.inventory_places set archived_at = null
   where organization_id = smoke.id('A') and kind = 'room' and name = 'Bea Raum';
  perform smoke.ok('room_unarchived_appended: комната Süd, возвращённая из архива, дописана в рамку',
    (select (select p.id from public.inventory_places p where p.kind = 'room' and p.name = 'Bea Raum') = any (place_ids)
       from public.inventory_counts where id = v_k));
  -- Inventursperre «внести» (решение 13): списанную не восстановить в место рамки, вещь
  -- мимо «нет в списке — добавить» в место рамки не завести; вне рамки — можно.
  perform smoke.expect_detail('restore_into_counted_place: восстановление в место рамки', 'target_in_open_count', 'Jahresinventur',
    $q$select public.inventory_restore_item(smoke.id('IR2'), 'Irrtum', null)$q$);
  perform smoke.ok('restore_into_counted_place: вещь осталась списанной',
    (select status = 'disposed' from public.inventory_items where id = smoke.id('IR2')));
  perform smoke.expect_detail('client_insert_into_counted_place: вещь в место рамки мимо обхода', 'target_in_open_count', 'Jahresinventur',
    format($q$insert into public.inventory_items (organization_id, kind, inventory_number, name, place_id) values (%L, 'piece', 'K-242', 'Vorbei', %L)$q$,
           smoke.id('A'), smoke.id('PA1')));
  insert into public.inventory_items (organization_id, kind, inventory_number, name, place_id)
  values (smoke.id('A'), 'piece', 'K-243', 'Garagenkiste', smoke.id('PG1'));
  perform smoke.ok('client_insert_into_counted_place: вне рамки — можно',
    exists (select 1 from public.inventory_items where inventory_number = 'K-243' and place_id = smoke.id('PG1')));

  -- Остальной счёт Леи (обе локации).
  foreach v_item in array array['IZ1', 'IOLD', 'Q1', 'R1', 'R2', 'I6'] loop
    perform public.inventory_record_entry(v_k, gen_random_uuid(), smoke.line('K1', v_item), 1, null, null, null, false, now());
  end loop;
end $$;

reset role;
do $$
declare v_before uuid[];
begin
  -- Комната локации вне рамки (Smoke West) — не дописывается.
  select place_ids into v_before from public.inventory_counts where id = smoke.id('K1');
  insert into public.inventory_places (id, organization_id, kind, parent_place_id, name)
  values (smoke.id('PWN'), smoke.id('A'), 'room', smoke.id('LW'), 'Westhalle');
  perform smoke.ok('room_appended_to_open_count: комната локации вне рамки не дописана',
    (select place_ids = v_before from public.inventory_counts where id = smoke.id('K1')));
  -- Рамку иначе не дописать и не сократить — даже служебной ролью.
  perform smoke.expect('room_appended_to_open_count: общее место в рамку', 'count_immutable',
    $q$update public.inventory_counts set place_ids = place_ids || smoke.id('PG1') where id = smoke.id('K1')$q$);
  perform smoke.expect('room_appended_to_open_count: комната чужой локации в рамку', 'count_immutable',
    $q$update public.inventory_counts set place_ids = place_ids || smoke.id('PWN') where id = smoke.id('K1')$q$);
  perform smoke.expect('room_appended_to_open_count: рамку не сократить', 'count_immutable',
    $q$update public.inventory_counts set place_ids = place_ids[2:] where id = smoke.id('K1')$q$);

  -- R9: строка без места (функции таких не пишут) видна только тому, кто видит протокол
  -- целиком. Вставка служебной ролью; ниже снимается флагом удаления фирмы.
  insert into public.inventory_count_lines
    (id, organization_id, count_id, line_no, source, item_kind, inventory_number, item_name, unit)
  values ('e2420000-0000-4000-8000-000000000001', smoke.id('A'), smoke.id('K1'), 999, 'snapshot', 'piece',
          'NULL-1', 'Ohne Ort', 'pcs');
end $$;
-- Вещь в месте рамки без строки (заведена под флагом обхода этого пересчёта): номер
-- знает и считающий, который её места не видит, — но ни строки, ни названия не получает.
do $$
begin
  perform set_config('kepwise.inventory_count_id', smoke.id('K1')::text, true);
  insert into public.inventory_items (id, organization_id, kind, inventory_number, name, place_id)
  values ('d2420000-0000-4000-8000-000000000009', smoke.id('A'), 'piece', 'H-242', 'Geheimer Tresor', smoke.id('PA1'));
  perform set_config('kepwise.inventory_count_id', '', true);
end $$;
set local role authenticated;
do $$
begin
  perform smoke.as_user('BEA');
  perform smoke.ok('null_place_line: Bea не видит строку без места',
    not exists (select 1 from public.inventory_count_lines where id = 'e2420000-0000-4000-8000-000000000001'));
  perform smoke.expect('null_place_line: Bea её не отмечает', 'no_right',
    $q$select public.inventory_record_entry(smoke.id('K1'), gen_random_uuid(), 'e2420000-0000-4000-8000-000000000001', 1, null, null, null, false, null)$q$);
  perform smoke.expect('hidden_item_number: номер вещи из невидимого места рамки', 'number_taken_here',
    $q$select public.inventory_add_item_during_count(smoke.id('K1'), gen_random_uuid(), 'piece', 'x', 'h-242', 1, 'pcs', smoke.id('PRG'))$q$);
  perform smoke.ok('hidden_item_number: строки на эту вещь не появилось',
    not exists (select 1 from public.inventory_count_lines l
                 where l.count_id = smoke.id('K1') and l.inventory_number = 'H-242'));
  perform smoke.as_user('L');
  perform smoke.ok('null_place_line: руководитель видит',
    exists (select 1 from public.inventory_count_lines where id = 'e2420000-0000-4000-8000-000000000001'));
end $$;
reset role;
do $$
begin
  perform set_config('kepwise.org_delete', 'on', true);
  delete from public.inventory_count_lines where id = 'e2420000-0000-4000-8000-000000000001';
  perform set_config('kepwise.org_delete', '', true);
end $$;
set local role authenticated;

-- 12. Сеанс поддержки: всё, что формирует протокол, — нет.
do $$
begin
  perform smoke.as_user('S');
  perform smoke.expect('12a отметка из сеанса поддержки', 'support_session_forbidden',
    $q$select public.inventory_record_entry(smoke.id('K1'), gen_random_uuid(), smoke.id('LI9'), 1, null, null, null, false, null)$q$);
  perform smoke.expect('12b добавление из сеанса поддержки', 'support_session_forbidden',
    $q$select public.inventory_add_item_during_count(smoke.id('K1'), gen_random_uuid(), 'piece', 'x', '', 1, 'pcs', smoke.id('PA1'))$q$);
  perform smoke.expect('12c подпись из сеанса поддержки', 'support_session_forbidden',
    format('select public.inventory_add_signature(%L, %L, %L, %L, %L)', smoke.id('K1'), 'leader', smoke.id('L'), 'Lea',
           smoke.id('A') || '/inventur/' || smoke.id('K1') || '/s.png'));
  perform smoke.expect('12d «не может подписать» из сеанса поддержки', 'support_session_forbidden',
    format('select public.inventory_mark_signature_unable(%L, %L, %L, %L)', smoke.id('K1'), smoke.id('C'), 'Carl', 'krank'));
  perform smoke.expect('12e старт из сеанса поддержки', 'support_session_forbidden',
    $q$select public.inventory_start_count(smoke.id('A'), 'Support', 'stichtag', null, null, true, '')$q$);
  perform smoke.expect('12f статус из сеанса поддержки', 'support_session_forbidden',
    $q$select public.inventory_set_count_status(smoke.id('K1'), 'review')$q$);
  perform smoke.expect('12g причина из сеанса поддержки', 'support_session_forbidden',
    $q$select public.inventory_set_line_resolution(smoke.id('LI2'), 'lost', null, false)$q$);
  perform smoke.expect('12h снять строку из сеанса поддержки', 'support_session_forbidden',
    $q$select public.inventory_withdraw_added_line(smoke.id('LX1'), 'x')$q$);
  perform smoke.expect('12i «та же вещь» из сеанса поддержки', 'support_session_forbidden',
    $q$select public.inventory_link_same_item(smoke.id('LX1'), smoke.id('LI9'))$q$);
  perform smoke.expect('12j «остальное не найдено» из сеанса поддержки', 'support_session_forbidden',
    $q$select public.inventory_mark_rest_missing(smoke.id('K1'), null, 'lost')$q$);
  perform smoke.expect('12k закрытие из сеанса поддержки', 'support_session_forbidden',
    $q$select public.inventory_close_count(smoke.id('K1'))$q$);
  perform smoke.expect('12l аннулирование из сеанса поддержки', 'support_session_forbidden',
    $q$select public.inventory_annul_count(smoke.id('K1'), 'Support')$q$);
  perform smoke.expect('12m «перенести сюда» из сеанса поддержки', 'support_session_forbidden',
    $q$select public.inventory_move_item_here(smoke.id('K1'), smoke.id('IW1'), smoke.id('PA3'), null, null)$q$);
end $$;

-- Подписи — в папке пересчёта на голове; кладёт руководитель (signatures/<голова>/inventur/<K1>/…).
do $$
begin
  perform smoke.as_user('L');
  insert into storage.objects (bucket_id, name)
  values ('signatures', smoke.id('A') || '/inventur/' || smoke.id('K1') || '/leader-1.png');
  perform smoke.ok('signature_path_head: руководитель кладёт подпись в папку пересчёта на голове', true);
  perform smoke.expect('signature_path_head: вложенная папка',
    'new row violates row-level security policy "signatures inventur uploads need open count" for table "objects"',
    format($q$insert into storage.objects (bucket_id, name) values ('signatures', %L)$q$,
           smoke.id('A') || '/inventur/' || smoke.id('K1') || '/x/l.png'));
  perform smoke.as_user('BEA');
  perform smoke.expect('signature_path_head: считающий депо (не руководитель) — нет',
    'new row violates row-level security policy for table "objects"',
    format($q$insert into storage.objects (bucket_id, name) values ('signatures', %L)$q$,
           smoke.id('A') || '/inventur/' || smoke.id('K1') || '/bea.png'));
  perform smoke.as_user('C');
  -- Общая 060 пускает члена головы, ограничительная 242 — только руководителя.
  perform smoke.expect('signature_path_head: член головы, не руководитель — нет',
    'new row violates row-level security policy "signatures inventur uploads need open count" for table "objects"',
    format($q$insert into storage.objects (bucket_id, name) values ('signatures', %L)$q$,
           smoke.id('A') || '/inventur/' || smoke.id('K1') || '/c.png'));
  perform smoke.ok('signature_path_head: C (член головы без мест Süd) картинку не читает',
    not exists (select 1 from storage.objects where bucket_id = 'signatures'
                 and name = smoke.id('A') || '/inventur/' || smoke.id('K1') || '/leader-1.png'));
  perform smoke.as_user('BEA');
  perform smoke.ok('signature_path_head: Bea картинку не читает',
    not exists (select 1 from storage.objects where bucket_id = 'signatures'
                 and name = smoke.id('A') || '/inventur/' || smoke.id('K1') || '/leader-1.png'));
  perform smoke.as_user('L');
  perform smoke.ok('signature_path_head: руководитель читает',
    exists (select 1 from storage.objects where bucket_id = 'signatures'
             and name = smoke.id('A') || '/inventur/' || smoke.id('K1') || '/leader-1.png'));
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
  perform smoke.expect('5.6 путь подписи под локацией, а не головой', 'signature_path_invalid',
    format('select public.inventory_add_signature(%L, %L, %L, %L, %L)', v_k, 'leader', smoke.id('L'), 'Lea',
           smoke.id('A2') || '/inventur/' || v_k || '/l.png'));
  perform public.inventory_add_signature(v_k, 'leader', smoke.id('L'), 'Lea Leiter', v_path || 'l.png');
  -- Подпись Carl на телефоне Леи (captured_by = Лея).
  perform smoke.put('SIG_C1', public.inventory_add_signature(v_k, 'counter', smoke.id('C'), '', v_path || 'c1.png'));
  perform smoke.ok('5.7 подпись на чужом устройстве: captured_by, имя снимком',
    (select captured_by = smoke.id('L') and signer_name = 'Carl Zähler' and status = 'signed'
       from public.inventory_count_signatures where id = smoke.id('SIG_C1')));
  -- Подписант — член любой локации фирмы: Bea состоит только в Smoke Süd.
  perform smoke.put('SIG_B', public.inventory_add_signature(v_k, 'counter', smoke.id('BEA'), '', v_path || 'bea.png'));
  perform smoke.ok('signer_any_location: подпись Беи (член только депо) принята',
    (select status = 'signed' and signer_name = 'Bea Süd' and organization_id = smoke.id('A')
       from public.inventory_count_signatures where id = smoke.id('SIG_B')));
  perform smoke.expect('5.8 «не может подписать» — не считал', 'not_found',
    format('select public.inventory_mark_signature_unable(%L, %L, %L, %L)', v_k, smoke.id('N'), 'Nina', 'krank'));
  perform smoke.expect('5.9 отмена подписи без причины', 'reason_missing',
    format('select public.inventory_void_signature(%L, %L)', smoke.id('SIG_C1'), ''));
end $$;

-- Подписи берёт только руководитель.
do $$
begin
  perform smoke.as_user('C');
  perform smoke.expect('leader_needs_full_view: C (только Zentrale) подпись не берёт', 'no_right',
    format('select public.inventory_add_signature(%L, %L, %L, %L, %L)', smoke.id('K1'), 'counter', smoke.id('C'), '',
           smoke.id('A') || '/inventur/' || smoke.id('K1') || '/c9.png'));
  perform smoke.expect('leader_needs_full_view: C не снимает подпись', 'no_right',
    format('select public.inventory_void_signature(%L, %L)', smoke.id('SIG_C1'), 'x'));
  perform smoke.expect('leader_needs_full_view: C причину не ставит', 'no_right',
    format('select public.inventory_set_line_resolution(%L, %L, %L, %L)', smoke.line('K1', 'I2'), 'lost', null, false));
  perform smoke.ok('C подписей пересчёта фирмы не видит (протокол целиком ему не виден)',
    not exists (select 1 from public.inventory_count_signatures where count_id = smoke.id('K1')));
  perform smoke.as_user('BEA');
  -- Видны отметки строк Süd: её IR1, Леи I6 и «Neuraum»; отметок Carl (Zentrale) нет.
  perform smoke.ok('Bea подписей не видит, отметки — только строк мест Süd',
    not exists (select 1 from public.inventory_count_signatures where count_id = smoke.id('K1'))
    and (select count(*) from public.inventory_count_entries where count_id = smoke.id('K1')) = 3
    and exists (select 1 from public.inventory_count_entries where count_id = smoke.id('K1') and counted_by = smoke.id('BEA'))
    and not exists (select 1 from public.inventory_count_entries where count_id = smoke.id('K1') and counted_by = smoke.id('C')));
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

-- Просмотр всех мест рамки — протокол целиком (подписи, хэш, картинка), но не руководство.
reset role;
insert into public.organization_members (organization_id, user_id, is_owner, module_access)
values (smoke.id('A2'), smoke.id('V'), false, '{"inventory":"view"}');
set local role authenticated;
do $$
begin
  perform smoke.as_user('V');
  perform smoke.ok('full_view_by_view_right: V (просмотр в обеих локациях) видит протокол, но не руководит и не считает',
    public.inventory_count_full_view(smoke.id('K1'))
    and not public.inventory_count_leader(smoke.id('K1'))
    and not public.inventory_count_counter(smoke.id('K1'), smoke.id('PA1'))
    and (select count(*) from public.inventory_count_signatures where count_id = smoke.id('K1')) >= 4
    and exists (select 1 from storage.objects where bucket_id = 'signatures'
                 and name = smoke.id('A') || '/inventur/' || smoke.id('K1') || '/leader-1.png'));
  perform smoke.expect('full_view_by_view_right: V не закрывает', 'no_right',
    $q$select public.inventory_close_count(smoke.id('K1'))$q$);
  perform smoke.as_user('BEA');
  perform smoke.expect('leader_needs_full_view: Bea закрывает и в проверке', 'no_right',
    $q$select public.inventory_close_count(smoke.id('K1'))$q$);
end $$;

do $$
declare v_k uuid := smoke.id('K1'); r jsonb; v_day date;
begin
  perform smoke.as_user('L');
  r := public.inventory_close_count(v_k);
  perform smoke.ok('leader_needs_full_view: руководитель закрыл', (r ->> 'already_closed')::boolean = false
    and (select status = 'closed' and closed_by = smoke.id('L') and leader_name = 'Lea Leiter' from public.inventory_counts where id = v_k));
  perform smoke.ok('5.14 итоги в ответе',
    (r -> 'results' ->> 'ok')::int = 10 and (r -> 'results' ->> 'missing')::int = 3
    and (r -> 'results' ->> 'still_missing')::int = 1 and (r -> 'results' ->> 'moved')::int = 1
    and (r -> 'results' ->> 'recorded')::int = 3 and (r -> 'results' ->> 'found')::int = 1
    and (r ->> 'lines')::int = 19);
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
  perform smoke.ok('5.16 found (перенесена сюда)', (select result = 'found' from public.inventory_count_lines where id = smoke.line('K1', 'IG1')));
  perform smoke.ok('5.16 строка депо (Bea) — ok', (select result = 'ok' from public.inventory_count_lines where id = smoke.id('LIR1')));
  perform smoke.ok('5.16 «та же вещь» засчитала строку снимка',
    (select result = 'ok' and counted_qty = 1 from public.inventory_count_lines where id = smoke.line('K1', 'I8')));
  perform smoke.ok('5.16 снятые строки без итога',
    (select count(*) from public.inventory_count_lines where id in (smoke.id('LX3'), smoke.id('LX4')) and result is null) = 2);

  -- Реестр.
  perform smoke.ok('5.17 реестр: пропала, перенесена, остаток 8, отметка пересчёта',
    (select status = 'missing' from public.inventory_items where id = smoke.id('I2'))
    and (select place_id = smoke.id('PA2') from public.inventory_items where id = smoke.id('I3'))
    and (select quantity = 8 from public.inventory_items where id = smoke.id('I4'))
    and (select last_count_id = v_k and last_counted_at is not null from public.inventory_items where id = smoke.id('I1'))
    and (select last_count_id = v_k from public.inventory_items where id = smoke.id('IR1')));
  -- События закрытия датированы днём снимка и ссылаются на пересчёт.
  perform smoke.ok('5.18 события закрытия: occurred_on = день снимка, перенос — полной подписью',
    exists (select 1 from public.inventory_events where item_id = smoke.id('I2') and kind = 'marked_missing' and count_id = v_k and occurred_on = v_day and reason = 'stolen')
    and exists (select 1 from public.inventory_events where item_id = smoke.id('I3') and kind = 'moved' and count_id = v_k and occurred_on = v_day
                  and from_place_name = 'Zentrale · Büro 1' and to_place_name = 'Zentrale · Archiv' and from_org_id is null)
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
  perform smoke.expect('8c2 подпись в папку закрытого пересчёта',
    'new row violates row-level security policy "signatures inventur uploads need open count" for table "objects"',
    format($q$insert into storage.objects (bucket_id, name) values ('signatures', %L)$q$,
           smoke.id('A') || '/inventur/' || smoke.id('K1') || '/late.png'));
end $$;

-- Печать пересчёта фирмы (пишет сервер служебным ключом) — на голове; видна протоколу целиком.
reset role;
insert into public.inventory_count_report_hashes (organization_id, count_id, kind, sha256)
values (smoke.id('A'), smoke.id('K1'), 'sealed', repeat('d', 64));
set local role authenticated;
do $$
begin
  perform smoke.as_user('V');
  perform smoke.ok('печать K1 видна тому, кто видит протокол целиком',
    exists (select 1 from public.inventory_count_report_hashes where count_id = smoke.id('K1')));
  perform smoke.as_user('C');
  perform smoke.ok('печать K1 не видна без мест Süd',
    not exists (select 1 from public.inventory_count_report_hashes where count_id = smoke.id('K1')));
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

-- ═══ 13. K2: места в рамке открытого пересчёта; «перенести сюда»; аннулирование ═
do $$
declare v_k2 uuid; r jsonb;
begin
  perform smoke.as_user('L');
  v_k2 := public.inventory_start_count(smoke.id('A2'), 'Keller', 'permanent', smoke.today(), array[smoke.id('PS2')], false, '');
  perform smoke.put('K2', v_k2);
  perform smoke.ok('13a пересчёт пустого места: номер следующий',
    (select count(*) from public.inventory_count_lines where count_id = v_k2) = 0
    and (select count_no = 7 and place_ids = array[smoke.id('PS2')] from public.inventory_counts where id = v_k2));
  perform smoke.expect('13b удалить место из рамки открытого пересчёта', 'count_open',
    $q$delete from public.inventory_places where id = smoke.id('PS2')$q$);
  perform smoke.expect('13c в архив место из рамки открытого пересчёта', 'count_open',
    $q$update public.inventory_places set archived_at = now() where id = smoke.id('PS2')$q$);
  perform smoke.expect('13d удалить место с вещами', 'place_not_empty',
    $q$delete from public.inventory_places where id = smoke.id('PS1')$q$);
  -- Шов 4: в архив — только пустое место (держит база, не только экран).
  perform smoke.expect('13d2 в архив место с вещами', 'place_not_empty',
    $q$update public.inventory_places set archived_at = now() where id = smoke.id('PS1')$q$);
  -- R13: вещь не въезжает в место, которое сейчас считают.
  perform smoke.expect('13h перемещение в место открытого пересчёта', 'target_in_open_count',
    $q$select public.inventory_move_item(smoke.id('I7'), smoke.id('PS2'), null, null, null)$q$);
  perform public.inventory_move_item(smoke.id('I7'), smoke.id('PS1'), 'Regal', null, null);
  perform smoke.ok('13j перемещение вне рамки (в другую локацию) — можно',
    (select place_id = smoke.id('PS1') and place_detail = 'Regal' from public.inventory_items where id = smoke.id('I7')));
  -- M2 + шов 5: вещь в строке обхода заперта (уточнение места), снятая строка — нет.
  r := public.inventory_move_item_here(v_k2, smoke.id('I7'), smoke.id('PS2'), null, null);
  perform smoke.ok('13k «перенести сюда» внутри локации: строка обхода, событие без смены локации',
    (r ->> 'duplicate')::boolean = false
    and (select place_id = smoke.id('PS2') from public.inventory_items where id = smoke.id('I7'))
    and exists (select 1 from public.inventory_events e
                 where e.item_id = smoke.id('I7') and e.kind = 'moved' and e.to_place_name = 'Smoke Süd · Keller'
                   and e.from_org_id is null and e.to_org_id is null));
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
  -- Строка протокола держит место (удалить нельзя), но пустое — в архив можно.
  perform public.inventory_move_item(smoke.id('I7'), smoke.id('PS1'), null, null, null);
  update public.inventory_places set archived_at = now() where id = smoke.id('PS2');
  perform smoke.ok('13g после аннулирования пустое место уходит в архив',
    (select archived_at is not null from public.inventory_places where id = smoke.id('PS2')));
end $$;

-- ═══ 14. K3 руководит депо (Dora): «не может подписать», удалённый аккаунт, закрытие из счёта ═
do $$
declare v_k3 uuid; v_path text;
begin
  perform smoke.as_user('D');
  v_k3 := public.inventory_start_count(smoke.id('A2'), 'Süd', 'stichtag', null, array[smoke.id('PS1')], true, '');
  perform smoke.put('K3', v_k3);
  v_path := smoke.id('A') || '/inventur/' || v_k3 || '/';
  perform smoke.ok('14a депо-руководитель начал пересчёт своей комнаты: две строки, на голове',
    (select count(*) from public.inventory_count_lines where count_id = v_k3) = 2
    and (select organization_id = smoke.id('A') and company_wide from public.inventory_counts where id = v_k3)
    and public.inventory_count_leader(v_k3));

  perform public.inventory_record_entry(v_k3, gen_random_uuid(), smoke.line('K3', 'I6'), 1, null, null, null, false, now());
  perform public.inventory_record_entry(v_k3, gen_random_uuid(), smoke.line('K3', 'I7'), 1, null, null, null, false, now());
  -- Депо-руководитель (не член головы) кладёт картинку подписи в папку на голове.
  insert into storage.objects (bucket_id, name) values ('signatures', v_path || 'd.png');
  perform smoke.ok('depot_leader_signature: картинка в папке на голове положена и читается',
    exists (select 1 from storage.objects where bucket_id = 'signatures' and name = v_path || 'd.png'));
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
  perform smoke.ok('14e аккаунт Доры удалён: отметки и подпись без uuid, имя на месте',
    (select bool_and(counted_by is null) from public.inventory_count_entries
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
    (r ->> 'already_closed')::boolean = false and (r -> 'results' ->> 'ok')::int = 2
    and (select status = 'closed' and review_started_at is not null and closed_at is not null
           from public.inventory_counts where id = v_k3)
    and (select bool_and(result = 'ok') from public.inventory_count_lines where count_id = v_k3)
    and (select last_count_id = v_k3 from public.inventory_items where id = smoke.id('I7')));
end $$;

reset role;

-- ═══ 243. Снимки загрузки «Инвентаря» — по видимости записи (R16) ═══════════
-- Загрузка лежит на Smoke Süd (активная локация загружающего L, как в import-archive).
-- BEA (только Süd, «Инвентарь: изменять» — лист ей доступен) видит саму загрузку и
-- снимки своей локации, но не снимки вещи и места Zentrale; L (член обеих) — все.
-- Вещи уже нет — решает место из снимка; нет и снимка (вещь завёл импорт) — скрыт.
-- Снимки прочих таблиц — как были. import_run_hidden_snapshots считает невидимые
-- снимки ЖИВЫХ записей — по нему откат закрывается до заявки.
do $$
declare
  v_run uuid := gen_random_uuid();
  v_item_z uuid;
  v_item_s uuid;
begin
  select i.id into v_item_z
    from public.inventory_items i join public.inventory_places p on p.id = i.place_id
   where p.location_org_id = smoke.id('A') order by i.id limit 1;
  select i.id into v_item_s
    from public.inventory_items i join public.inventory_places p on p.id = i.place_id
   where p.location_org_id = smoke.id('A2') order by i.id limit 1;
  perform smoke.ok('snapshot_scene: есть вещь в Zentrale и в Süd', v_item_z is not null and v_item_s is not null);
  perform smoke.put('R16RUN', v_run);
  insert into public.import_runs (id, organization_id, uploaded_by, sheet, file_name, file_path)
  values (v_run, smoke.id('A2'), smoke.id('L'), 'inventory', 'r16.xlsx', '');
  insert into public.import_row_snapshots (organization_id, run_id, table_name, record_id, before, seq) values
    (smoke.id('A2'), v_run, 'inventory_items', v_item_z, jsonb_build_object('name', 'Z alt', 'place_id', smoke.id('LA2')), 1),
    (smoke.id('A2'), v_run, 'inventory_items', v_item_s, jsonb_build_object('name', 'S alt'), 2),
    (smoke.id('A2'), v_run, 'inventory_places', smoke.id('LA'), null, 3),
    (smoke.id('A2'), v_run, 'inventory_places', smoke.id('LA2'), null, 4),
    (smoke.id('A2'), v_run, 'inventory_items', gen_random_uuid(), jsonb_build_object('place_id', smoke.id('LA')), 5),
    (smoke.id('A2'), v_run, 'inventory_items', gen_random_uuid(), jsonb_build_object('place_id', smoke.id('LA2')), 6),
    (smoke.id('A2'), v_run, 'inventory_items', gen_random_uuid(), null, 7),
    (smoke.id('A2'), v_run, 'vehicles', gen_random_uuid(), null, 8);
end $$;

set local role authenticated;
do $$
begin
  perform smoke.as_user('BEA');
  perform smoke.ok('snapshot_run_visible: BEA видит загрузку своей локации',
    exists (select 1 from public.import_runs where id = smoke.id('R16RUN')));
  perform smoke.ok('snapshot_hidden_other_location: снимки вещи и места Zentrale BEA не видит, свои и прочие — видит',
    (select array_agg(seq order by seq) from public.import_row_snapshots where run_id = smoke.id('R16RUN'))
      = array[2, 4, 6, 8]);
  perform smoke.ok('snapshot_hidden_count: невидимых снимков живых записей — 2 (вещь и место Zentrale)',
    public.import_run_hidden_snapshots(smoke.id('R16RUN')) = 2);
  perform smoke.as_user('L');
  perform smoke.ok('snapshot_member_sees: L (член Zentrale и Süd) видит всё, кроме снимка исчезнувшей вещи без места',
    (select array_agg(seq order by seq) from public.import_row_snapshots where run_id = smoke.id('R16RUN'))
      = array[1, 2, 3, 4, 5, 6, 8]);
  perform smoke.ok('snapshot_hidden_count_member: у L скрытых нет',
    public.import_run_hidden_snapshots(smoke.id('R16RUN')) = 0);
  perform smoke.as_user('C');
  perform smoke.ok('snapshot_not_member: C (только Zentrale) загрузки Süd не видит вовсе',
    not exists (select 1 from public.import_row_snapshots where run_id = smoke.id('R16RUN'))
    and public.import_run_hidden_snapshots(smoke.id('R16RUN')) is null);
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

rollback;

\pset tuples_only on
\pset format unaligned
select 'INVENTORY SMOKE OK';
