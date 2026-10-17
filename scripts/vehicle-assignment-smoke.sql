-- Смоук стражей водителя машины (миграция 265): водитель меняется только актом.
--
-- Запуск (локальный стек):
--   docker exec -i supabase_db_kepwise psql -U postgres -d postgres -v ON_ERROR_STOP=1 < scripts/vehicle-assignment-smoke.sql
-- Последняя строка вывода — `VEHICLE ASSIGNMENT SMOKE OK`. Любая неудача — исключение
-- `SMOKE FAIL [метка]: …` и остановка. Всё внутри begin … rollback, база после прогона прежняя.
-- Пользователь имитируется как в scripts/native-push-smoke.sql:
-- `set local role authenticated` + `request.jwt.claims`.
--
-- Сцена: фирма VA Eins (U — «Автопарк: изменять»; E1 — водитель машины V, E2 — без машины)
-- и чужая фирма VA Zwei (EX). Метки: прямая правка, история напрямую, подделанный
-- черновик, подпись без файла, чужой сотрудник, назначение, повтор, удаление, правка
-- назначенного, проведение, откат по записанному, повторный откат, откат без назначения,
-- откат после 15 минут.

\set QUIET on
\set ON_ERROR_STOP on

begin;

create schema smoke;
grant usage on schema smoke to authenticated, service_role;

create function smoke.put(p_key text, p_val text) returns text language plpgsql as $$
begin
  perform set_config('smoke.' || p_key, p_val, true);
  return p_val;
end $$;

create function smoke.v(p_key text) returns text language plpgsql stable as $$
declare v text := nullif(current_setting('smoke.' || p_key, true), '');
begin
  if v is null then raise exception 'SMOKE FAIL: нет значения %', p_key; end if;
  return v;
end $$;

create function smoke.id(p_key text) returns uuid language sql stable as $$
  select smoke.v(p_key)::uuid;
$$;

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

create function smoke.expect(p_label text, p_code text, p_sql text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm = p_code or sqlstate = p_code then
      raise notice 'ok  % → %', p_label, p_code;
      return;
    end if;
    raise exception 'SMOKE FAIL [%]: ждали %, получили % (%)', p_label, p_code, sqlerrm, sqlstate;
  end;
  raise exception 'SMOKE FAIL [%]: ждали %, вызов прошёл', p_label, p_code;
end $$;

-- Состояние мимо RLS.
create function smoke.driver(p_vehicle uuid) returns uuid language sql stable security definer set search_path = public as $$
  select assigned_employee_id from public.vehicles where id = p_vehicle;
$$;
create function smoke.open_driver(p_vehicle uuid) returns uuid language sql stable security definer set search_path = public as $$
  select employee_id from public.vehicle_assignments where vehicle_id = p_vehicle and released_at is null;
$$;
create function smoke.act(p_id uuid) returns public.vehicle_handovers language sql stable security definer set search_path = public as $$
  select * from public.vehicle_handovers where id = p_id;
$$;
-- «Загрузка» файла подписи (в жизни — Storage API под JWT).
create function smoke.upload(p_name text) returns void language sql security definer set search_path = public as $$
  insert into storage.objects (bucket_id, name) values ('signatures', p_name);
$$;

grant execute on all functions in schema smoke to authenticated, service_role;

select smoke.put('U',  'a2650000-0000-4000-8000-000000000001'),
       smoke.put('O1', 'b2650000-0000-4000-8000-000000000001'),
       smoke.put('O2', 'b2650000-0000-4000-8000-000000000002'),
       smoke.put('E1', 'c2650000-0000-4000-8000-000000000001'),
       smoke.put('E2', 'c2650000-0000-4000-8000-000000000002'),
       smoke.put('EX', 'c2650000-0000-4000-8000-000000000003'),
       smoke.put('V',  'd2650000-0000-4000-8000-000000000001') \g /dev/null

do $$
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values (smoke.id('U'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'smoke-u@vehicle-assign.test', '{"full_name":"Uwe"}', now(), now());
  insert into public.organizations (id, name) values (smoke.id('O1'), 'VA Eins'), (smoke.id('O2'), 'VA Zwei');
  insert into public.organization_members (organization_id, user_id, is_owner, module_access)
  values (smoke.id('O1'), smoke.id('U'), false, '{"fleet":"edit"}');
  insert into public.employees (id, organization_id, full_name) values
    (smoke.id('E1'), smoke.id('O1'), 'Erik Eins'),
    (smoke.id('E2'), smoke.id('O1'), 'Emil Zwei'),
    (smoke.id('EX'), smoke.id('O2'), 'Xaver Fremd');
  insert into public.vehicles (id, organization_id, fleet_number, plate_number, assigned_employee_id)
  values (smoke.id('V'), smoke.id('O1'), 'VA1', 'VA-SM 265', smoke.id('E1'));
  insert into public.vehicle_assignments (organization_id, vehicle_id, employee_id, assigned_by)
  values (smoke.id('O1'), smoke.id('V'), smoke.id('E1'), smoke.id('U'));
end $$;

set local role authenticated;
select smoke.as_user('U') \g /dev/null

-- ═══ Прямые записи мимо акта ════════════════════════════════════════════════
select smoke.expect('прямая правка: водитель машины', 'vehicle_assignment_act_required',
  format('update public.vehicles set assigned_employee_id = %L where id = %L', smoke.id('E2'), smoke.id('V'))) \g /dev/null
select smoke.expect('прямая правка: снять водителя с живой машины', 'vehicle_assignment_act_required',
  format('update public.vehicles set assigned_employee_id = null where id = %L', smoke.id('V'))) \g /dev/null
select smoke.expect('история напрямую: insert', 'vehicle_assignment_act_required',
  format('insert into public.vehicle_assignments (organization_id, vehicle_id, employee_id) values (%L, %L, %L)',
         smoke.id('O1'), smoke.id('V'), smoke.id('E2'))) \g /dev/null
select smoke.expect('история напрямую: закрыть строку', 'vehicle_assignment_act_required',
  format('update public.vehicle_assignments set released_at = now() where vehicle_id = %L and released_at is null', smoke.id('V'))) \g /dev/null

-- ═══ Подделанный черновик ═══════════════════════════════════════════════════
do $$
declare v_id uuid;
begin
  insert into public.vehicle_handovers (organization_id, vehicle_id, from_employee_id, to_employee_id, odometer_km,
                                        created_by, created_at, status, assignment_applied_at, assignment_previous_employee_id)
  values (smoke.id('O1'), smoke.id('V'), smoke.id('E1'), smoke.id('E2'), 1000,
          gen_random_uuid(), now() + interval '10 years', 'submitted', now(), smoke.id('E2'))
  returning id into v_id;
  perform smoke.put('H', v_id::text);
  perform smoke.ok('подделанный черновик: автор, момент, статус и assignment_* — факт записи',
    (select a.created_by = smoke.id('U') and a.created_at <= now() and a.status = 'draft'
            and a.assignment_applied_at is null and a.assignment_previous_employee_id is null
       from smoke.act(v_id) a));
  insert into public.vehicle_handover_signatures (organization_id, handover_id, role, signer_name, signature_path)
  values (smoke.id('O1'), v_id, 'company', 'Firma', smoke.v('O1') || '/handover/' || v_id::text || '/company.png');
end $$;
select smoke.expect('подпись без файла в Storage — не подпись', 'handover_signatures_required',
  format('select public.vehicle_assign_by_handover(%L)', smoke.id('H'))) \g /dev/null
select smoke.upload(smoke.v('O1') || '/handover/' || smoke.v('H') || '/company.png') \g /dev/null

-- ═══ Чужой сотрудник ════════════════════════════════════════════════════════
do $$
declare v_id uuid;
begin
  insert into public.vehicle_handovers (organization_id, vehicle_id, from_employee_id, to_employee_id, odometer_km)
  values (smoke.id('O1'), smoke.id('V'), smoke.id('E1'), smoke.id('EX'), 1000) returning id into v_id;
  insert into public.vehicle_handover_signatures (organization_id, handover_id, role, signer_name, signature_path)
  values (smoke.id('O1'), v_id, 'company', 'Firma', smoke.v('O1') || '/handover/' || v_id::text || '/company.png');
  perform smoke.upload(smoke.v('O1') || '/handover/' || v_id::text || '/company.png');
  perform smoke.put('HX', v_id::text);
end $$;
select smoke.expect('«кому» — сотрудник чужой фирмы', 'employee_not_found',
  format('select public.vehicle_assign_by_handover(%L)', smoke.id('HX'))) \g /dev/null

-- ═══ Назначение, повтор, удаление, правка ═══════════════════════════════════
do $$
begin
  perform public.vehicle_assign_by_handover(smoke.id('H'), 'active');
  perform smoke.ok('назначение: машина и открытая строка истории — у «кому»',
    smoke.driver(smoke.id('V')) = smoke.id('E2') and smoke.open_driver(smoke.id('V')) = smoke.id('E2'));
  perform smoke.ok('назначение: в акте записан фактический прежний водитель',
    (select a.assignment_applied_at is not null and a.assignment_previous_employee_id = smoke.id('E1')
       from smoke.act(smoke.id('H')) a));
end $$;
select smoke.expect('повтор назначения по тому же акту', 'forbidden',
  format('select public.vehicle_assign_by_handover(%L)', smoke.id('H'))) \g /dev/null
select smoke.expect('удалить черновик с действующим назначением', 'vehicle_assignment_act_required',
  format('delete from public.vehicle_handovers where id = %L', smoke.id('H'))) \g /dev/null
select smoke.expect('правка «от кого» у назначенного акта', 'vehicle_assignment_act_required',
  format('update public.vehicle_handovers set from_employee_id = %L where id = %L', smoke.id('E2'), smoke.id('H'))) \g /dev/null
select smoke.expect('правка записанного прежнего водителя', 'vehicle_assignment_act_required',
  format('update public.vehicle_handovers set assignment_previous_employee_id = %L where id = %L', smoke.id('E2'), smoke.id('H'))) \g /dev/null
do $$
begin
  update public.vehicle_handovers set status = 'submitted', submitted_at = now() where id = smoke.id('H');
  perform smoke.ok('проведение акта (статус и submitted_at) — как раньше',
    (select a.status = 'submitted' from smoke.act(smoke.id('H')) a));
end $$;

-- ═══ Откат ══════════════════════════════════════════════════════════════════
do $$
declare v_id uuid;
begin
  -- Подделка (b): «кому» = нынешний водитель, «от кого» = кто угодно, без назначения.
  insert into public.vehicle_handovers (organization_id, vehicle_id, from_employee_id, to_employee_id, odometer_km)
  values (smoke.id('O1'), smoke.id('V'), smoke.id('EX'), smoke.id('E2'), 1000) returning id into v_id;
  perform smoke.put('HF', v_id::text);
end $$;
select smoke.expect('откат акта без назначения', 'forbidden',
  format('select public.vehicle_revert_handover(%L)', smoke.id('HF'))) \g /dev/null
do $$
begin
  perform smoke.ok('откат: true', public.vehicle_revert_handover(smoke.id('H')));
  perform smoke.ok('откат возвращает ЗАПИСАННОГО прежнего водителя, история за ним',
    smoke.driver(smoke.id('V')) = smoke.id('E1') and smoke.open_driver(smoke.id('V')) = smoke.id('E1'));
end $$;
select smoke.expect('повторный откат', 'forbidden',
  format('select public.vehicle_revert_handover(%L)', smoke.id('H'))) \g /dev/null

-- Откат через 15 минут после назначения — закрыт (часы базы, не created_at).
do $$
declare v_id uuid;
begin
  insert into public.vehicle_handovers (organization_id, vehicle_id, from_employee_id, to_employee_id, odometer_km)
  values (smoke.id('O1'), smoke.id('V'), smoke.id('E1'), null, 1000) returning id into v_id;
  insert into public.vehicle_handover_signatures (organization_id, handover_id, role, signer_name, signature_path)
  values (smoke.id('O1'), v_id, 'company', 'Firma', smoke.v('O1') || '/handover/' || v_id::text || '/company.png');
  perform smoke.upload(smoke.v('O1') || '/handover/' || v_id::text || '/company.png');
  perform public.vehicle_assign_by_handover(v_id, 'at_base');
  perform smoke.put('HL', v_id::text);
end $$;
reset role;
update public.vehicle_handovers set assignment_applied_at = now() - interval '20 minutes' where id = smoke.id('HL');
set local role authenticated;
select smoke.as_user('U') \g /dev/null
select smoke.expect('откат через 20 минут после назначения', 'forbidden',
  format('select public.vehicle_revert_handover(%L)', smoke.id('HL'))) \g /dev/null

reset role;
rollback;
\echo VEHICLE ASSIGNMENT SMOKE OK
