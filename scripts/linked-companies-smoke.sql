-- Смоук «Связанных фирм» (миграции 236–238, 243) на живой базе.
--
-- Запуск (локальный стек):
--   PGPASSWORD=postgres psql -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 54322 -U postgres -f scripts/linked-companies-smoke.sql
-- Последняя строка вывода — `LINKED SMOKE OK`. Любая неудача — исключение
-- `SMOKE FAIL [метка]: …` и остановка.
--
-- Скрипт самодостаточен: свои пользователи и фирмы — всё внутри begin … rollback,
-- база после прогона прежняя. Пользователь имитируется как в scripts/qa-rls.mjs:
-- `set local role authenticated` + `request.jwt.claims`. Образец —
-- scripts/inventory-smoke.sql. Раздел «машина» (237) идёт после «связки»;
-- раздел «вещь» (238) дописывается за ним.
--
-- Сцена:
--   Alpha GmbH и Beta GmbH — головные фирмы; Alpha Süd — локация Alpha;
--   Fremd GmbH — чужая головная фирма.
--   OA — владелец Alpha (и её локации);
--   OB — владелец Beta;
--   M  — админ Alpha (module_access.admin = edit), не владелец;
--   OF — владелец Fremd;
--   P  — платформа (platform_admins), ни в одной фирме не состоит;
--   OG — собственник сразу двух фирм: Gamma GmbH и Delta GmbH.
--   Раздел «машина» (237) добавляет FA (fleet: edit в Alpha, Beta, Fremd) и
--   C (fleet: edit только в Alpha) — сцена описана в начале раздела.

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

-- Связка под ролью вызывающего (через RLS). volatile: stable планировщик
-- считает заранее по снимку начала do-блока и не видит своих же изменений.
create function smoke.link_status(p_link text) returns text language plpgsql volatile as $$
declare v text;
begin
  select l.status into v from public.company_links l where l.id = smoke.id(p_link);
  return v;
end $$;

grant execute on all functions in schema smoke to authenticated;

-- ═══ Сцена (postgres) ═══════════════════════════════════════════════════════
select smoke.put('OA', 'a2000000-0000-4000-8000-000000000001'),
       smoke.put('OB', 'a2000000-0000-4000-8000-000000000002'),
       smoke.put('M',  'a2000000-0000-4000-8000-000000000003'),
       smoke.put('OF', 'a2000000-0000-4000-8000-000000000004'),
       smoke.put('P',  'a2000000-0000-4000-8000-000000000005'),
       smoke.put('A',  'b2000000-0000-4000-8000-000000000001'),
       smoke.put('A2', 'b2000000-0000-4000-8000-000000000002'),
       smoke.put('B',  'b2000000-0000-4000-8000-000000000003'),
       smoke.put('F',  'b2000000-0000-4000-8000-000000000004'),
       smoke.put('OG', 'a2000000-0000-4000-8000-000000000006'),
       smoke.put('G',  'b2000000-0000-4000-8000-000000000005'),
       smoke.put('D',  'b2000000-0000-4000-8000-000000000006') \g /dev/null

do $$
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values
    (smoke.id('OA'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-oa@linked.test', '{"full_name":"Olga Alpha"}', now(), now()),
    (smoke.id('OB'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-ob@linked.test', '{"full_name":"Oskar Beta"}', now(), now()),
    (smoke.id('M'),  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-m@linked.test',  '{"full_name":"Mia Admin"}', now(), now()),
    (smoke.id('OF'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-of@linked.test', '{"full_name":"Otto Fremd"}', now(), now()),
    (smoke.id('P'),  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-p@linked.test',  '{"full_name":"Plattform"}', now(), now()),
    (smoke.id('OG'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-og@linked.test', '{"full_name":"Greta Zwei"}', now(), now());

  insert into public.organizations (id, name) values
    (smoke.id('A'), 'Alpha GmbH'),
    (smoke.id('B'), 'Beta GmbH'),
    (smoke.id('F'), 'Fremd GmbH'),
    (smoke.id('G'), 'Gamma GmbH'),
    (smoke.id('D'), 'Delta GmbH');
  insert into public.organizations (id, name, parent_id) values
    (smoke.id('A2'), 'Alpha Süd', smoke.id('A'));

  insert into public.organization_members (organization_id, user_id, is_owner, module_access) values
    (smoke.id('A'),  smoke.id('OA'), true,  '{}'),
    (smoke.id('A2'), smoke.id('OA'), true,  '{}'),
    (smoke.id('B'),  smoke.id('OB'), true,  '{}'),
    (smoke.id('A'),  smoke.id('M'),  false, '{"admin":"edit"}'),
    (smoke.id('F'),  smoke.id('OF'), true,  '{}'),
    (smoke.id('G'),  smoke.id('OG'), true,  '{}'),
    (smoke.id('D'),  smoke.id('OG'), true,  '{}');

  insert into public.platform_admins (user_id) values (smoke.id('P'));
end $$;

set local role authenticated;

-- ═══ Связка: предложение ════════════════════════════════════════════════════
do $$
declare v_link uuid;
begin
  -- Предлагает только платформа.
  perform smoke.as_user('OA');
  perform smoke.expect('L1 собственник не предлагает', 'forbidden',
    $q$select public.propose_company_link(smoke.id('A'), smoke.id('B'))$q$);
  perform smoke.expect('L1a прямой insert в связки', 'permission denied for table company_links',
    $q$insert into public.company_links (company_a, company_b) values (smoke.id('A'), smoke.id('B'))$q$);

  perform smoke.as_user('P');
  perform smoke.expect('L2 локацию не связывают', 'not_a_company',
    $q$select public.propose_company_link(smoke.id('A2'), smoke.id('B'))$q$);
  perform smoke.expect('L2a фирму с собой не связывают', 'same_company',
    $q$select public.propose_company_link(smoke.id('A'), smoke.id('A'))$q$);
  perform smoke.expect('L2b пустая фирма — отдельный код', 'invalid_argument',
    $q$select public.propose_company_link(smoke.id('A'), null)$q$);
  perform smoke.expect('L2c пустая первая фирма', 'invalid_argument',
    $q$select public.propose_company_link(null, smoke.id('B'))$q$);

  -- Порядок аргументов не важен: пара нормализуется (company_a < company_b).
  v_link := public.propose_company_link(smoke.id('B'), smoke.id('A'));
  perform smoke.put('L', v_link);
  perform smoke.ok('L3 предложено',
    smoke.link_status('L') = 'proposed'
    and (select l.company_a < l.company_b and smoke.id('A') in (l.company_a, l.company_b)
                and smoke.id('B') in (l.company_a, l.company_b) and l.proposed_by = smoke.id('P')
           from public.company_links l where l.id = v_link));
  perform smoke.expect('L4 живая пара — второй раз нельзя', 'link_exists',
    $q$select public.propose_company_link(smoke.id('A'), smoke.id('B'))$q$);
end $$;

-- ═══ Связка: подтверждение ══════════════════════════════════════════════════
do $$
declare v text;
begin
  -- Админ Alpha видит запрос, но подтверждает только собственник.
  perform smoke.as_user('M');
  perform smoke.ok('L5 админ видит связку', smoke.link_status('L') = 'proposed');
  perform smoke.expect('L5a админ не подтверждает', 'forbidden',
    $q$select public.respond_company_link(smoke.id('L'), true)$q$);
  perform smoke.expect('L5b админ не рвёт', 'forbidden',
    $q$select public.dissolve_company_link(smoke.id('L'))$q$);

  -- Чужая фирма связку не видит и тронуть не может.
  perform smoke.as_user('OF');
  perform smoke.ok('L6 чужая фирма не видит связку',
    not exists (select 1 from public.company_links where id = smoke.id('L')));
  perform smoke.ok('L6a чужая фирма не видит журнал',
    not exists (select 1 from public.company_link_events where link_id = smoke.id('L')));
  perform smoke.expect('L6b чужой не подтверждает', 'forbidden',
    $q$select public.respond_company_link(smoke.id('L'), true)$q$);

  perform smoke.as_user('OA');
  v := public.respond_company_link(smoke.id('L'), true);
  perform smoke.ok('L7 подтвердил Alpha — ещё proposed', v = 'proposed' and smoke.link_status('L') = 'proposed');
  perform smoke.expect('L7a второй раз своей стороной', 'already_confirmed',
    $q$select public.respond_company_link(smoke.id('L'), true)$q$);
  perform smoke.ok('L7b до обоих подтверждений связанных фирм нет',
    not exists (select 1 from public.linked_company_ids(smoke.id('A'))));

  perform smoke.as_user('OB');
  v := public.respond_company_link(smoke.id('L'), true);
  perform smoke.ok('L8 подтвердил Beta — active', v = 'active' and smoke.link_status('L') = 'active');
  perform smoke.ok('L8a обе отметки подтверждения',
    (select l.a_confirmed_by is not null and l.a_confirmed_at is not null
            and l.b_confirmed_by is not null and l.b_confirmed_at is not null
       from public.company_links l where l.id = smoke.id('L')));
  perform smoke.ok('L8b Beta видит Alpha связанной',
    array(select public.linked_company_ids(smoke.id('B'))) = array[smoke.id('A')]);
  perform smoke.expect('L8c активную связку не подтверждают', 'link_closed',
    $q$select public.respond_company_link(smoke.id('L'), false)$q$);

  perform smoke.as_user('OA');
  perform smoke.ok('L9 из локации Alpha видна Beta',
    array(select public.linked_company_ids(smoke.id('A2'))) = array[smoke.id('B')]);

  perform smoke.as_user('OF');
  perform smoke.ok('L9a чужому связанные фирмы не отдаются',
    not exists (select 1 from public.linked_company_ids(smoke.id('A'))));

  perform smoke.as_user('P');
  perform smoke.expect('L9b при активной паре — link_exists', 'link_exists',
    $q$select public.propose_company_link(smoke.id('A'), smoke.id('B'))$q$);
end $$;

-- ═══ Связка: журнал append-only ═════════════════════════════════════════════
do $$
begin
  perform smoke.as_user('OA');
  perform smoke.expect('L10 журнал не правится', 'permission denied for table company_link_events',
    $q$update public.company_link_events set kind = 'declined' where link_id = smoke.id('L')$q$);
  perform smoke.expect('L10a журнал не удаляется', 'permission denied for table company_link_events',
    $q$delete from public.company_link_events where link_id = smoke.id('L')$q$);
  perform smoke.expect('L10b связку не правят мимо функций', 'permission denied for table company_links',
    $q$update public.company_links set status = 'dissolved' where id = smoke.id('L')$q$);
end $$;

-- ═══ Связка: разрыв ═════════════════════════════════════════════════════════
do $$
begin
  perform smoke.as_user('OB');
  perform public.dissolve_company_link(smoke.id('L'));
  perform smoke.ok('L11 разорвал Beta — dissolved',
    (select l.status = 'dissolved' and l.closed_by = smoke.id('OB') and l.closed_at is not null
       from public.company_links l where l.id = smoke.id('L')));
  perform smoke.ok('L11a событий ровно 4 (предложено, два подтверждения, разрыв)',
    (select count(*) from public.company_link_events where link_id = smoke.id('L')) = 4
    and (select count(*) filter (where kind = 'proposed') = 1
                and count(*) filter (where kind = 'confirmed') = 2
                and count(*) filter (where kind = 'dissolved') = 1
                and count(*) filter (where kind = 'confirmed' and organization_id is null) = 0
           from public.company_link_events where link_id = smoke.id('L')));
  perform smoke.ok('L11b после разрыва связанных фирм нет',
    not exists (select 1 from public.linked_company_ids(smoke.id('B'))));
  perform smoke.expect('L11c разорванную не рвут второй раз', 'link_closed',
    $q$select public.dissolve_company_link(smoke.id('L'))$q$);
  perform smoke.expect('L11d несуществующая связка', 'not_found',
    $q$select public.respond_company_link('00000000-0000-4000-8000-000000000000', true)$q$);
end $$;

-- ═══ Связка: отказ и новая пара после закрытой ══════════════════════════════
do $$
declare v_link uuid; v text;
begin
  perform smoke.as_user('P');
  v_link := public.propose_company_link(smoke.id('A'), smoke.id('B'));
  perform smoke.put('L2', v_link);
  perform smoke.ok('L12 после разрыва пару можно предложить снова', smoke.link_status('L2') = 'proposed');

  perform smoke.as_user('OB');
  v := public.respond_company_link(smoke.id('L2'), false);
  perform smoke.ok('L13 отказ Beta — declined', v = 'declined' and smoke.link_status('L2') = 'declined');
  perform smoke.expect('L13a отклонённую не подтверждают', 'link_closed',
    $q$select public.respond_company_link(smoke.id('L2'), true)$q$);

  -- Платформа рвёт предложенную пару (передумали до подтверждений).
  perform smoke.as_user('P');
  v_link := public.propose_company_link(smoke.id('A'), smoke.id('F'));
  perform public.dissolve_company_link(v_link);
  perform smoke.ok('L14 платформа рвёт предложенную',
    (select status from public.company_links where id = v_link) = 'dissolved');
end $$;

-- ═══ Связка: один собственник обеих фирм подтверждает дважды ════════════════
do $$
declare v_link uuid; v text;
begin
  perform smoke.as_user('P');
  v_link := public.propose_company_link(smoke.id('G'), smoke.id('D'));
  perform smoke.put('LG', v_link);

  perform smoke.as_user('OG');
  v := public.respond_company_link(v_link, true);
  perform smoke.ok('L15 первое подтверждение — одна сторона', v = 'proposed');
  v := public.respond_company_link(v_link, true);
  perform smoke.ok('L15a второе подтверждение — вторая сторона, active', v = 'active');
  perform smoke.expect('L15b третьего подтверждения нет', 'link_closed',
    $q$select public.respond_company_link(smoke.id('LG'), true)$q$);
  perform smoke.ok('L15c в журнале обе стороны',
    (select count(distinct organization_id) from public.company_link_events
      where link_id = v_link and kind = 'confirmed') = 2);
end $$;

reset role;

-- ═══ Связка: второй замок — триггер «только головные» (мимо функции) ═════════
do $$
begin
  perform smoke.expect('L16 триггер: локация в паре', 'not_a_company',
    $q$insert into public.company_links (company_a, company_b)
       select least(smoke.id('A2'), smoke.id('F')), greatest(smoke.id('A2'), smoke.id('F'))$q$);
end $$;

-- ═══ Машина (237): сцена ════════════════════════════════════════════════════
--   FA — fleet: edit в Alpha, Beta и Fremd (передаёт); C — fleet: edit только в Alpha;
--   VW — fleet: view только в Alpha (видит машину, данных получателя не видит).
--   Связки Alpha–Beta, Beta–Fremd, Fremd–Alpha — активные (цепочка А→Б→В→А).
--   V1 — полная машина Alpha: пробег, документы (HU с файлом, гарантия без файла,
--        Zulassung с файлом), заправки, регламент (Öl совпадает с Beta, Zahnriemen —
--        нет), огнетушитель, открытая и закрытая отметки повреждений, тур, отметка
--        дня в будущем.
--   V2 — выдана водителю; V3 — госномер занят живой машиной Beta; V5 — VIN занят;
--   V6 — открытый ремонт, открытая задача, неподписанный осмотр; V4 — чистая,
--        с двумя документами с файлами (проверка дублей пути копии).
select smoke.put('FA', 'a2000000-0000-4000-8000-000000000007'),
       smoke.put('C',  'a2000000-0000-4000-8000-000000000008'),
       smoke.put('VW', 'a2000000-0000-4000-8000-000000000009'),
       smoke.put('NV4', 'c2000000-0000-4000-8000-0000000000a4'),
       smoke.put('V1', 'c2000000-0000-4000-8000-000000000001'),
       smoke.put('V2', 'c2000000-0000-4000-8000-000000000002'),
       smoke.put('V3', 'c2000000-0000-4000-8000-000000000003'),
       smoke.put('V4', 'c2000000-0000-4000-8000-000000000004'),
       smoke.put('V5', 'c2000000-0000-4000-8000-000000000005'),
       smoke.put('V6', 'c2000000-0000-4000-8000-000000000006'),
       smoke.put('VB1', 'c2000000-0000-4000-8000-000000000011'),
       smoke.put('VB2', 'c2000000-0000-4000-8000-000000000012'),
       smoke.put('NB', 'c2000000-0000-4000-8000-0000000000b1'),
       smoke.put('NF', 'c2000000-0000-4000-8000-0000000000f1'),
       smoke.put('E1', 'd2000000-0000-4000-8000-000000000001'),
       smoke.put('T1', 'e2000000-0000-4000-8000-000000000001'),
       smoke.put('DHU', 'f2000000-0000-4000-8000-000000000001'),
       smoke.put('DWA', 'f2000000-0000-4000-8000-000000000002'),
       smoke.put('DREG', 'f2000000-0000-4000-8000-000000000003'),
       smoke.put('DI1', 'f2000000-0000-4000-8000-000000000011'),
       smoke.put('MK1', 'f2000000-0000-4000-8000-000000000021'),
       smoke.put('MK2', 'f2000000-0000-4000-8000-000000000022') \g /dev/null

do $$
declare v_link uuid;
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values
    (smoke.id('FA'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-fa@linked.test', '{"full_name":"Fritz Fuhrpark"}', now(), now()),
    (smoke.id('C'),  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-c@linked.test',  '{"full_name":"Carla Alpha"}', now(), now()),
    (smoke.id('VW'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-vw@linked.test', '{"full_name":"Vera Viewer"}', now(), now());

  insert into public.organization_members (organization_id, user_id, is_owner, module_access) values
    (smoke.id('A'), smoke.id('FA'), false, '{"fleet":"edit"}'),
    (smoke.id('B'), smoke.id('FA'), false, '{"fleet":"edit"}'),
    (smoke.id('F'), smoke.id('FA'), false, '{"fleet":"edit"}'),
    (smoke.id('A'), smoke.id('C'),  false, '{"fleet":"edit"}'),
    (smoke.id('A'), smoke.id('VW'), false, '{"fleet":"view"}');

  -- Связки: Alpha–Beta (новая после разрыва L), Beta–Fremd, Fremd–Alpha.
  perform smoke.as_user('P');
  v_link := public.propose_company_link(smoke.id('A'), smoke.id('B'));
  perform smoke.put('LV', v_link);
  perform smoke.as_user('OA'); perform public.respond_company_link(v_link, true);
  perform smoke.as_user('OB'); perform public.respond_company_link(v_link, true);
  perform smoke.as_user('P');
  v_link := public.propose_company_link(smoke.id('B'), smoke.id('F'));
  perform smoke.as_user('OB'); perform public.respond_company_link(v_link, true);
  perform smoke.as_user('OF'); perform public.respond_company_link(v_link, true);
  perform smoke.as_user('P');
  v_link := public.propose_company_link(smoke.id('F'), smoke.id('A'));
  perform smoke.as_user('OF'); perform public.respond_company_link(v_link, true);
  perform smoke.as_user('OA'); perform public.respond_company_link(v_link, true);

  -- Машины Beta: живая с госномером V3 и живая с VIN V5.
  insert into public.vehicles (id, organization_id, plate_number, make, model, vin) values
    (smoke.id('VB1'), smoke.id('B'), 'B-BE 300', 'Ford', 'Transit', 'WF0BETA0000000001'),
    (smoke.id('VB2'), smoke.id('B'), 'B-BE 301', 'Ford', 'Transit', 'WDBVINTAKEN000005');

  insert into public.tours (id, organization_id, tour_number) values (smoke.id('T1'), smoke.id('A'), 'T-101');
  insert into public.employees (id, organization_id, full_name) values (smoke.id('E1'), smoke.id('A'), 'Dieter Fahrer');

  insert into public.vehicles (id, organization_id, plate_number, make, model, year, vin, tour_id) values
    (smoke.id('V1'), smoke.id('A'), 'B-AL 101', 'Mercedes-Benz', 'Sprinter', 2020, 'WDB9066331S000001', smoke.id('T1'));
  insert into public.vehicles (id, organization_id, plate_number, make, model, vin, assigned_employee_id) values
    (smoke.id('V2'), smoke.id('A'), 'B-AL 102', 'Ford', 'Transit', 'WF0ALPHA000000002', smoke.id('E1'));
  insert into public.vehicles (id, organization_id, plate_number, make, model, vin) values
    (smoke.id('V3'), smoke.id('A'), 'B-BE 300', 'Ford', 'Transit', 'WF0ALPHA000000003'),
    (smoke.id('V4'), smoke.id('A'), 'B-AL 104', 'Ford', 'Transit', 'WF0ALPHA000000004'),
    (smoke.id('V5'), smoke.id('A'), 'B-AL 105', 'Ford', 'Transit', 'wdbvintaken000005'),
    (smoke.id('V6'), smoke.id('A'), 'B-AL 106', 'Ford', 'Transit', 'WF0ALPHA000000006');

  -- V1: пробег журналом (триггер 157 ставит current_odometer).
  insert into public.vehicle_odometer_entries (organization_id, vehicle_id, odometer, source, recorded_by)
  values (smoke.id('A'), smoke.id('V1'), 120000, 'manual', smoke.id('OA'));

  insert into public.vehicle_documents (id, organization_id, vehicle_id, doc_type, expires_on, file_path) values
    (smoke.id('DHU'), smoke.id('A'), smoke.id('V1'), 'tuv_hu', '2027-03-31', smoke.id('A') || '/' || smoke.id('V1') || '/hu.pdf'),
    (smoke.id('DWA'), smoke.id('A'), smoke.id('V1'), 'warranty', '2028-01-01', null),
    (smoke.id('DREG'), smoke.id('A'), smoke.id('V1'), 'registration', null, smoke.id('A') || '/' || smoke.id('V1') || '/zb1.pdf'),
    ('f2000000-0000-4000-8000-000000000004', smoke.id('A'), smoke.id('V4'), 'tuv_hu', '2027-01-31', smoke.id('A') || '/' || smoke.id('V4') || '/hu.pdf'),
    ('f2000000-0000-4000-8000-000000000005', smoke.id('A'), smoke.id('V4'), 'warranty', '2027-06-30', smoke.id('A') || '/' || smoke.id('V4') || '/garantie.pdf');

  insert into public.fuel_entries (organization_id, vehicle_id, period_month, liters, recorded_by) values
    (smoke.id('A'), smoke.id('V1'), '2026-08-01', 410, smoke.id('OA')),
    (smoke.id('A'), smoke.id('V1'), '2026-09-01', 395, smoke.id('OA'));

  -- Регламент: Ölwechsel есть у обеих фирм, Zahnriemen — только у Alpha.
  insert into public.service_plan_items (id, company_id, make, model, make_key, model_key, title, title_key, interval_km) values
    ('f2000000-0000-4000-8000-000000000031', smoke.id('A'), 'Mercedes-Benz', 'Sprinter', 'mercedesbenz', 'sprinter', 'Ölwechsel', 'ölwechsel', 30000),
    ('f2000000-0000-4000-8000-000000000032', smoke.id('A'), 'Mercedes-Benz', 'Sprinter', 'mercedesbenz', 'sprinter', 'Zahnriemen', 'zahnriemen', 150000),
    ('f2000000-0000-4000-8000-000000000033', smoke.id('B'), 'Mercedes-Benz', 'Sprinter', 'mercedesbenz', 'sprinter', 'Ölwechsel', 'ölwechsel', 25000);
  insert into public.vehicle_service_points (company_id, vehicle_id, item_id, last_done_odometer, last_done_on) values
    (smoke.id('A'), smoke.id('V1'), 'f2000000-0000-4000-8000-000000000031', 100000, '2026-06-01'),
    (smoke.id('A'), smoke.id('V1'), 'f2000000-0000-4000-8000-000000000032', 60000, '2025-01-10');

  -- Огнетушитель: последний обход отмечен без даты — срок берётся из обхода раньше.
  insert into public.vehicle_inspections (organization_id, vehicle_id, inspected_on, equipment, fire_extinguisher_due, inspected_by) values
    (smoke.id('A'), smoke.id('V1'), '2026-09-15', '{"fire_extinguisher": true, "first_aid_kit": true}', '2027-05-31', smoke.id('OA')),
    (smoke.id('A'), smoke.id('V1'), '2026-10-01', '{"fire_extinguisher": true, "first_aid_kit": true}', null, smoke.id('OA'));

  -- Повреждения: подписанный осмотр, две отметки, одна закрыта ремонтом.
  insert into public.vehicle_damage_inspections (id, organization_id, vehicle_id, created_by, status, submitted_at)
  values (smoke.id('DI1'), smoke.id('A'), smoke.id('V1'), smoke.id('OA'), 'submitted', now());
  insert into public.vehicle_damage_signatures (organization_id, inspection_id, role, signer_name, signature_path) values
    -- Пути — боевой формы (289 проверяет её ограничением): <орг>/<осмотр>/<роль>.png.
    (smoke.id('A'), smoke.id('DI1'), 'driver', 'Dieter Fahrer', smoke.id('A')::text || '/' || smoke.id('DI1')::text || '/driver.png'),
    (smoke.id('A'), smoke.id('DI1'), 'inspector', 'Olga Alpha', smoke.id('A')::text || '/' || smoke.id('DI1')::text || '/inspector.png');
  insert into public.vehicle_damage_marks (id, organization_id, inspection_id, view, zone_id, label, damage_type, mark_kind, points, photo_url) values
    (smoke.id('MK1'), smoke.id('A'), smoke.id('DI1'), 'left', 'door_front', 'Delle Fahrertür', 'dent', 'point', '[{"x":0.4,"y":0.5}]', smoke.id('A')::text || '/damage-marks/photo1.jpg'),
    (smoke.id('MK2'), smoke.id('A'), smoke.id('DI1'), 'rear', 'bumper', 'Kratzer Stoßstange', 'scratch', 'line', '[{"x":0.1,"y":0.2},{"x":0.3,"y":0.2}]', null);
  insert into public.vehicle_damage_repairs (id, organization_id, vehicle_id, created_by)
  values ('f2000000-0000-4000-8000-000000000041', smoke.id('A'), smoke.id('V1'), smoke.id('OA'));
  insert into public.vehicle_damage_repair_items (organization_id, repair_id, mark_id, resolution)
  values (smoke.id('A'), 'f2000000-0000-4000-8000-000000000041', smoke.id('MK2'), 'repaired');

  -- Отметка дня через три дня (W) и сегодняшняя (E — остаётся).
  insert into public.vehicle_day_marks (organization_id, vehicle_id, day, code, created_by) values
    (smoke.id('A'), smoke.id('V1'), (now() at time zone 'Europe/Berlin')::date + 3, 'W', smoke.id('OA')),
    (smoke.id('A'), smoke.id('V1'), (now() at time zone 'Europe/Berlin')::date, 'E', smoke.id('OA'));

  -- V6: открытый ремонт, открытая задача, черновик осмотра повреждений.
  insert into public.repairs (organization_id, vehicle_id, occurred_on, description, recorded_by, status)
  values (smoke.id('A'), smoke.id('V6'), '2026-10-01', 'Bremsen', smoke.id('OA'), 'in_progress');
  insert into public.vehicle_tasks (organization_id, vehicle_id, title) values (smoke.id('A'), smoke.id('V6'), 'Reifen prüfen');
  insert into public.vehicle_damage_inspections (organization_id, vehicle_id, created_by, status)
  values (smoke.id('A'), smoke.id('V6'), smoke.id('OA'), 'draft');
end $$;

set local role authenticated;

-- ═══ Машина: превью и отказы ════════════════════════════════════════════════
do $$
declare v jsonb;
begin
  perform smoke.as_user('FA');
  perform smoke.ok('V0 три связки активны',
    array(select public.linked_company_ids(smoke.id('A')) order by 1)
      = array(select x from unnest(array[smoke.id('B'), smoke.id('F')]) x order by 1));

  v := public.vehicle_transfer_preview(smoke.id('V1'), smoke.id('B'));
  perform smoke.ok('V1 превью: отказов нет, не возврат',
    v -> 'blockers' = '[]'::jsonb and (v ->> 'is_return')::boolean = false
    and (v ->> 'target_org')::uuid = smoke.id('B') and v -> 'target_vehicle_id' = 'null'::jsonb);
  perform smoke.ok('V1a превью: остаётся у Alpha',
    (v #>> '{stays,fuel_entries}')::int = 2 and (v #>> '{stays,documents_staying}')::int = 1
    and (v #>> '{stays,damage_reports}')::int = 1 and (v #>> '{stays,inspections}')::int = 2
    and (v #>> '{stays,repairs}')::int = 0 and (v #>> '{stays,tasks}')::int = 0);
  perform smoke.ok('V1b превью: что уедет',
    (v #>> '{goes,odometer}')::int = 120000 and v #>> '{goes,vin}' = 'WDB9066331S000001'
    and jsonb_array_length(v #> '{goes,documents}') = 2
    and (v #>> '{goes,service_points}')::int = 1
    and v #>> '{goes,fire_extinguisher_due}' = '2027-05-31'
    and (v #>> '{goes,damage_marks}')::int = 1);
  perform smoke.ok('V1c превью: что изменится',
    v #>> '{changes,fleet_number_before}' = '1' and v #>> '{changes,fleet_number_after}' = '3'
    and (v #>> '{changes,tour_cleared}')::boolean
    and jsonb_array_length(v #> '{changes,day_marks_removed}') = 1
    and v #>> '{changes,day_marks_removed,0,code}' = 'W'
    and (v #>> '{changes,service_points_unmatched}')::int = 1);
  perform smoke.ok('V1d превью: копировать файл только HU',
    jsonb_array_length(v -> 'documents_to_copy') = 1
    and (v #>> '{documents_to_copy,0,id}')::uuid = smoke.id('DHU')
    and v #>> '{documents_to_copy,0,doc_type}' = 'tuv_hu');

  v := public.vehicle_transfer_preview(smoke.id('V6'), smoke.id('B'));
  -- Неподписанный акт — с днём самого раннего такого акта (решение AA): у
  -- импортированного акта напоминания нет, без даты его не найти.
  perform smoke.ok('V2 превью: незакрытые дела — каждое своим кодом, акт с датой',
    v -> 'blockers' = jsonb_build_array('open_repairs',
      'unsigned_damage:' || to_char((now() at time zone 'Europe/Berlin')::date, 'YYYY-MM-DD'), 'open_tasks'));

  v := public.vehicle_transfer_preview(smoke.id('V3'), smoke.id('B'));
  perform smoke.ok('V2a превью: госномер с номером в коде',
    v -> 'blockers' = '["plate_taken:B-BE 300"]'::jsonb);

  perform smoke.expect('V3 выдана водителю', 'handed_out',
    $q$select public.transfer_vehicle_to_company(smoke.id('V2'), smoke.id('B'), '[]')$q$);
  perform smoke.expect('V3a госномер занят живой машиной Beta', 'plate_taken:B-BE 300',
    $q$select public.transfer_vehicle_to_company(smoke.id('V3'), smoke.id('B'), '[]')$q$);
  perform smoke.expect('V3b VIN занят (без учёта регистра)', 'vin_taken:wdbvintaken000005',
    $q$select public.transfer_vehicle_to_company(smoke.id('V5'), smoke.id('B'), '[]')$q$);
  perform smoke.expect('V3c открытый ремонт', 'open_repairs',
    $q$select public.transfer_vehicle_to_company(smoke.id('V6'), smoke.id('B'), '[]')$q$);
  perform smoke.expect('V3d в свою же локацию — не передача', 'same_company',
    $q$select public.transfer_vehicle_to_company(smoke.id('V4'), smoke.id('A2'), '[]')$q$);
  perform smoke.expect('V3e несуществующая машина', 'not_found',
    $q$select public.transfer_vehicle_to_company('00000000-0000-4000-8000-000000000000', smoke.id('B'), '[]')$q$);
  perform smoke.expect('V3f файл HU не скопирован — отказ', 'invalid_argument',
    $q$select public.transfer_vehicle_to_company(smoke.id('V1'), smoke.id('B'), '[]', smoke.id('NB'))$q$);
  perform smoke.expect('V3g копия не под префиксом получателя', 'invalid_argument',
    format($q$select public.transfer_vehicle_to_company(smoke.id('V1'), smoke.id('B'), %L, smoke.id('NB'))$q$,
      jsonb_build_array(jsonb_build_object('id', smoke.id('DHU'),
        'storage_path', smoke.id('A') || '/' || smoke.id('NB') || '/hu.pdf'))));
  perform smoke.expect('V3h два документа в один путь копии — отказ', 'invalid_argument',
    format($q$select public.transfer_vehicle_to_company(smoke.id('V4'), smoke.id('B'), %L, smoke.id('NV4'))$q$,
      jsonb_build_array(
        jsonb_build_object('id', 'f2000000-0000-4000-8000-000000000004',
          'storage_path', smoke.id('B') || '/' || smoke.id('NV4') || '/doc.pdf'),
        jsonb_build_object('id', 'f2000000-0000-4000-8000-000000000005',
          'storage_path', smoke.id('B') || '/' || smoke.id('NV4') || '/doc.pdf'))));
  perform smoke.ok('V3i после отказа V4 на месте, в Beta ничего не создано',
    (select not is_archived from public.vehicles where id = smoke.id('V4'))
    and not exists (select 1 from public.vehicles where id = smoke.id('NV4')));

  -- C: право только в Alpha — отказ, ничего не создано и не архивировано.
  perform smoke.as_user('C');
  v := public.vehicle_transfer_preview(smoke.id('V1'), smoke.id('B'));
  perform smoke.ok('V4 превью для C — forbidden', v -> 'blockers' = '["forbidden"]'::jsonb);
  perform smoke.expect('V4a C не передаёт', 'forbidden',
    $q$select public.transfer_vehicle_to_company(smoke.id('V1'), smoke.id('B'), '[]')$q$);
  perform smoke.ok('V4b машина в Alpha не архивирована',
    (select not is_archived from public.vehicles where id = smoke.id('V1')));

  -- Чужой: машину не видит вовсе.
  perform smoke.as_user('OF');
  perform smoke.expect('V4c чужой не видит превью', 'not_found',
    $q$select public.vehicle_transfer_preview(smoke.id('V1'), smoke.id('B'))$q$);
end $$;

-- ═══ Машина: удачная передача Alpha → Beta ══════════════════════════════════
do $$
declare v jsonb; v_path text := smoke.id('B') || '/' || smoke.id('NB') || '/hu.pdf';
begin
  perform smoke.as_user('FA');
  v := public.transfer_vehicle_to_company(smoke.id('V1'), smoke.id('B'),
    jsonb_build_array(jsonb_build_object('id', smoke.id('DHU'), 'storage_path', v_path)), smoke.id('NB'));
  perform smoke.put('TR1', (v ->> 'transfer_id')::uuid);
  perform smoke.ok('V5 ответ передачи',
    (v ->> 'target_id')::uuid = smoke.id('NB') and (v ->> 'is_return')::boolean = false
    and v ->> 'fleet_number' = '3' and v -> 'manifest' ? 'stays');

  perform smoke.ok('V5a в Beta новая машина с тем же VIN и номером из счётчика Beta',
    (select organization_id = smoke.id('B') and vin = 'WDB9066331S000001' and plate_number = 'B-AL 101'
            and fleet_number = '3' and not is_archived and tour_id is null and assigned_employee_id is null
            and current_odometer = 120000 and make = 'Mercedes-Benz' and year = 2020
       from public.vehicles where id = smoke.id('NB')));
  perform smoke.ok('V5b документы — только HU и гарантия, HU с новым путём',
    (select count(*) from public.vehicle_documents where vehicle_id = smoke.id('NB')) = 2
    and (select file_path from public.vehicle_documents where vehicle_id = smoke.id('NB') and doc_type = 'tuv_hu') = v_path
    and (select file_path is null from public.vehicle_documents where vehicle_id = smoke.id('NB') and doc_type = 'warranty')
    and (select count(*) from public.vehicle_documents where vehicle_id = smoke.id('V1')) = 3);
  perform smoke.ok('V5c в Alpha — архив, тур снят',
    (select is_archived and archived_at is not null and status = 'out_of_service' and tour_id is null
       from public.vehicles where id = smoke.id('V1')));
  perform smoke.ok('V5d пробег: закрывающая точка у Alpha, стартовая у Beta',
    (select count(*) from public.vehicle_odometer_entries
      where vehicle_id = smoke.id('V1') and source = 'transfer' and odometer = 120000) = 1
    and (select count(*) from public.vehicle_odometer_entries
      where vehicle_id = smoke.id('NB') and organization_id = smoke.id('B') and source = 'transfer' and odometer = 120000) = 1);
  perform smoke.ok('V5e события статуса с обеих сторон',
    exists (select 1 from public.vehicle_status_events where vehicle_id = smoke.id('V1') and event_type = 'transferred_out' and new_status = 'out_of_service')
    and exists (select 1 from public.vehicle_status_events where vehicle_id = smoke.id('NB') and event_type = 'transferred_in'));
  perform smoke.ok('V5f регламент: перенесена только совпавшая точка',
    (select count(*) from public.vehicle_service_points where vehicle_id = smoke.id('NB')) = 1
    and (select last_done_odometer from public.vehicle_service_points
          where vehicle_id = smoke.id('NB') and item_id = 'f2000000-0000-4000-8000-000000000033') = 100000);
  perform smoke.ok('V5g огнетушитель — стартовая отметка в Beta',
    (select count(*) from public.vehicle_inspections
      where vehicle_id = smoke.id('NB') and fire_extinguisher_due = '2027-05-31' and inspected_on = '2026-10-01'
        and origin = 'transfer') = 1
    and (select count(*) from public.vehicle_inspections where vehicle_id = smoke.id('NB')) = 1);
  perform smoke.ok('V5h повреждения — снимок одной открытой отметки, без фото Alpha',
    (select count(*) from public.vehicle_damage_marks m join public.vehicle_damage_inspections i on i.id = m.inspection_id
      where i.vehicle_id = smoke.id('NB') and i.status = 'submitted' and i.origin = 'transfer'
        and m.label = 'Delle Fahrertür' and m.photo_url is null) = 1
    and (select count(*) from public.vehicle_damage_marks m join public.vehicle_damage_inspections i on i.id = m.inspection_id
      where i.vehicle_id = smoke.id('NB')) = 1);
  perform smoke.ok('V5i будущая отметка дня снята, сегодняшняя осталась',
    (select code from public.vehicle_day_marks
      where vehicle_id = smoke.id('V1') and day = (now() at time zone 'Europe/Berlin')::date + 3
      order by created_at desc, id desc limit 1) is null
    and (select code from public.vehicle_day_marks
      where vehicle_id = smoke.id('V1') and day = (now() at time zone 'Europe/Berlin')::date
      order by created_at desc, id desc limit 1) = 'E');
  perform smoke.ok('V5j строка журнала',
    (select t.kind = 'vehicle' and t.object_key is not null and t.source_org = smoke.id('A') and t.target_org = smoke.id('B')
            and t.source_name = 'Alpha GmbH' and t.target_name = 'Beta GmbH' and t.returns_transfer_id is null
            and t.transferred_by = smoke.id('FA') and t.link_id = smoke.id('LV')
            and t.manifest #>> '{changes,fleet_number_after}' = '3'
            and not t.manifest ? 'documents_to_copy'
       from public.company_transfers t where t.source_id = smoke.id('V1') and t.target_id = smoke.id('NB')));
  perform smoke.ok('V5k снимок у получателя не считается неподписанным осмотром',
    not exists (select 1 from jsonb_array_elements_text(
      public.vehicle_transfer_preview(smoke.id('NB'), smoke.id('F')) -> 'blockers') b
      where b like 'unsigned_damage%'));
  perform smoke.expect('V5l второй раз ту же машину не передать', 'not_found',
    $q$select public.transfer_vehicle_to_company(smoke.id('V1'), smoke.id('B'), '[]')$q$);

  -- Журнал append-only.
  perform smoke.expect('V6 журнал не правится', 'permission denied for table company_transfers',
    $q$update public.company_transfers set target_name = 'X' where source_id = smoke.id('V1')$q$);
  perform smoke.expect('V6a журнал не удаляется', 'permission denied for table company_transfers',
    $q$delete from public.company_transfers where source_id = smoke.id('V1')$q$);
  perform smoke.expect('V6b журнал не пишут мимо функций', 'permission denied for table company_transfers',
    $q$insert into public.company_transfers (kind, object_key, source_id, target_id) values ('vehicle', gen_random_uuid(), gen_random_uuid(), gen_random_uuid())$q$);

  -- Заправки (право «топливо») видит владелец: у Alpha их столько же, у Beta — ни одной.
  perform smoke.as_user('OA');
  perform smoke.ok('V5m заправки остались у Alpha',
    (select count(*) from public.fuel_entries where vehicle_id = smoke.id('V1')) = 2);

  -- Владелец Beta без членства в Alpha: строку журнала видит, заправки Alpha — нет.
  perform smoke.as_user('OB');
  perform smoke.ok('V5n у Beta заправок новой машины нет',
    (select count(*) from public.fuel_entries where vehicle_id = smoke.id('NB')) = 0);
  perform smoke.ok('V7 Beta видит строку журнала как получатель',
    exists (select 1 from public.company_transfers where target_id = smoke.id('NB')));
  perform smoke.ok('V7a Beta не видит заправок и архивной машины Alpha',
    not exists (select 1 from public.fuel_entries where vehicle_id = smoke.id('V1'))
    and not exists (select 1 from public.vehicles where id = smoke.id('V1')));
  perform smoke.as_user('C');
  perform smoke.ok('V7b C видит строку журнала как отправитель',
    exists (select 1 from public.company_transfers where source_id = smoke.id('V1')));
  perform smoke.as_user('OF');
  perform smoke.ok('V7c чужая фирма строку не видит',
    not exists (select 1 from public.company_transfers where source_id = smoke.id('V1')));
end $$;

-- ═══ Машина: цепочка Alpha → Beta → Fremd → Alpha и снова в Beta ════════════
do $$
declare v jsonb; v_hu uuid; v_key uuid; v_vin_a int;
begin
  perform smoke.as_user('FA');
  select id into v_hu from public.vehicle_documents where vehicle_id = smoke.id('NB') and doc_type = 'tuv_hu';
  v := public.transfer_vehicle_to_company(smoke.id('NB'), smoke.id('F'),
    jsonb_build_array(jsonb_build_object('id', v_hu,
      'storage_path', smoke.id('F') || '/' || smoke.id('NF') || '/hu.pdf')), smoke.id('NF'));
  perform smoke.put('TR2', (v ->> 'transfer_id')::uuid);
  perform smoke.ok('V8 Beta → Fremd: новая машина в Fremd', (v ->> 'is_return')::boolean = false
    and (v ->> 'target_id')::uuid = smoke.id('NF'));

  -- Возврат в Alpha: локация в вызове (Alpha Süd) не важна — оживает прежняя карточка
  -- в её прежней локации.
  v := public.vehicle_transfer_preview(smoke.id('NF'), smoke.id('A2'));
  perform smoke.ok('V9 превью возврата',
    (v ->> 'is_return')::boolean and (v ->> 'target_vehicle_id')::uuid = smoke.id('V1')
    and (v ->> 'target_org')::uuid = smoke.id('A') and v #>> '{changes,fleet_number_after}' = '1'
    and jsonb_array_length(v -> 'documents_to_copy') = 0 and v -> 'blockers' = '[]'::jsonb);
  v := public.transfer_vehicle_to_company(smoke.id('NF'), smoke.id('A2'), '[]');
  perform smoke.ok('V9a ответ: возврат, прежний id и номер',
    (v ->> 'is_return')::boolean and (v ->> 'target_id')::uuid = smoke.id('V1') and v ->> 'fleet_number' = '1');
  -- Страж «как мяч» (238) пускает это оживление только из функции передачи (флаг).
  perform smoke.ok('V9b оживает исходная машина Alpha в прежней локации',
    (select not is_archived and archived_at is null and organization_id = smoke.id('A') and fleet_number = '1'
            and tour_id is null
       from public.vehicles where id = smoke.id('V1')));
  perform smoke.ok('V9c машина Fremd в архиве',
    (select is_archived from public.vehicles where id = smoke.id('NF')));
  select count(*) into v_vin_a from public.vehicles
   where vin = 'WDB9066331S000001' and organization_id in (smoke.id('A'), smoke.id('A2'));
  perform smoke.ok('V9d в Alpha одна машина с этим VIN', v_vin_a = 1);
  perform smoke.ok('V9e документы не задвоились, снимок повреждений не задвоился',
    (select count(*) from public.vehicle_documents where vehicle_id = smoke.id('V1')) = 3
    and (select count(*) from public.vehicle_damage_inspections where vehicle_id = smoke.id('V1')) = 1);
  perform smoke.ok('V9f журнал: возврат ссылается на последнюю передачу из Alpha, ключ один на цепочку',
    (select t.returns_transfer_id = smoke.id('TR1') from public.company_transfers t
      where t.source_id = smoke.id('NF') and t.target_id = smoke.id('V1'))
    and (select count(distinct object_key) = 1 and count(*) = 3 from public.company_transfers
          where smoke.id('V1') in (source_id, target_id) or smoke.id('NB') in (source_id, target_id)
             or smoke.id('NF') in (source_id, target_id)));
  perform smoke.ok('V9g событие возврата',
    exists (select 1 from public.vehicle_status_events where vehicle_id = smoke.id('V1') and event_type = 'returned_in'));

  -- Право только на просмотр в Alpha: отказ, и ни одного сведения о Beta —
  -- ни возврата, ни архивной карточки, ни номера, ни регламента, ни файлов.
  perform smoke.as_user('VW');
  v := public.vehicle_transfer_preview(smoke.id('V1'), smoke.id('B'));
  perform smoke.ok('V9h просмотр без права — только отказ и сведения об источнике',
    v -> 'blockers' = '["forbidden"]'::jsonb
    and v -> 'is_return' = 'null'::jsonb and v -> 'target_org' = 'null'::jsonb
    and v -> 'target_vehicle_id' = 'null'::jsonb
    and v #> '{changes,fleet_number_after}' = 'null'::jsonb
    and v #> '{changes,marks_left_open}' = 'null'::jsonb
    and v #> '{changes,service_points_unmatched}' = 'null'::jsonb
    and v #> '{goes,service_points}' = 'null'::jsonb
    and v -> 'documents_to_copy' = '[]'::jsonb
    and v #>> '{changes,fleet_number_before}' = '1' and (v #>> '{stays,fuel_entries}')::int = 2);
  perform smoke.as_user('FA');
  v := public.vehicle_transfer_preview(smoke.id('V1'), smoke.id('B'));
  perform smoke.ok('V9i тот же вопрос с правом — возврат в архивную карточку Beta',
    (v ->> 'is_return')::boolean and (v ->> 'target_vehicle_id')::uuid = smoke.id('NB')
    and (v #>> '{changes,marks_left_open}')::int = 0);

  -- И снова в Beta: оживает архивная машина Beta (NB) со своим номером.
  v := public.transfer_vehicle_to_company(smoke.id('V1'), smoke.id('B'), '[]');
  perform smoke.ok('V10 Alpha → Beta второй раз — возврат в Beta',
    (v ->> 'is_return')::boolean and (v ->> 'target_id')::uuid = smoke.id('NB') and v ->> 'fleet_number' = '3');
  perform smoke.ok('V10a в Beta одна живая машина с этим VIN, возврат ссылается на Beta → Fremd',
    (select count(*) from public.vehicles where vin = 'WDB9066331S000001' and organization_id = smoke.id('B')) = 1
    and (select t.returns_transfer_id = smoke.id('TR2') from public.company_transfers t
          where t.source_id = smoke.id('V1') and t.target_id = smoke.id('NB') and t.returns_transfer_id is not null));
end $$;

-- ═══ Машина: «как мяч» — переданную не оживить и не удалить мимо передачи ════
-- Решение Z (финальное ревью 08.10, страж company_transfer_lock в 238). Цепочка V1:
-- Alpha → Beta → Fremd → Alpha → Beta — живая машина NB в Beta. Заперты V1 (Alpha) и
-- NF (Fremd): обе — источники передачи, не конец цепочки. Код — с фирмой, где машина
-- сейчас: вернуть её можно только обратной передачей оттуда.
do $$
begin
  perform smoke.as_user('FA');
  perform smoke.expect('V10b «Вернуть в парк» у переданной машины', 'transferred_record_locked:Beta GmbH',
    $q$update public.vehicles set is_archived = false, archived_at = null, status = 'at_base'
        where id = smoke.id('V1')$q$);
  perform smoke.expect('V10c середина цепочки (Fremd) тоже заперта', 'transferred_record_locked:Beta GmbH',
    $q$update public.vehicles set is_archived = false where id = smoke.id('NF')$q$);
  -- Откат импорта пишет снимок строки select("*") целиком — со старым is_archived.
  perform smoke.expect('V10d откат импорта по снимку не оживляет', 'transferred_record_locked:Beta GmbH',
    $q$update public.vehicles set plate_number = plate_number, is_archived = false, archived_at = null,
        status = 'at_base', replacement_suggested_vehicle_id = null where id = smoke.id('V1')$q$);
  perform smoke.as_user('OA');
  perform smoke.expect('V10e «Удалить навсегда» админом Alpha', 'transferred_record_locked:Beta GmbH',
    $q$delete from public.vehicles where id = smoke.id('V1')$q$);
  perform smoke.as_user('FA');
  perform smoke.ok('V10f архив переданной на месте, живая — только NB в Beta',
    (select is_archived from public.vehicles where id = smoke.id('V1'))
    and (select is_archived from public.vehicles where id = smoke.id('NF'))
    and (select not is_archived from public.vehicles where id = smoke.id('NB')));
end $$;

-- ═══ Машина: связка разорвана ═══════════════════════════════════════════════
do $$
declare v jsonb;
begin
  perform smoke.as_user('OA');
  perform public.dissolve_company_link(smoke.id('LV'));
  perform smoke.as_user('FA');
  v := public.vehicle_transfer_preview(smoke.id('V4'), smoke.id('B'));
  perform smoke.ok('V11 превью при разорванной связке — link_inactive', v -> 'blockers' = '["link_inactive"]'::jsonb);
  perform smoke.expect('V11a передача при разорванной связке', 'link_inactive',
    $q$select public.transfer_vehicle_to_company(smoke.id('V4'), smoke.id('B'), '[]')$q$);
  perform smoke.ok('V11b журнал после разрыва на месте',
    (select count(*) from public.company_transfers where object_key =
      (select object_key from public.company_transfers where source_id = smoke.id('NF') limit 1)) = 4);
end $$;

-- ═══ Машина: цепочка для «Прошлой истории» — transfer_chain (решение W) ═════
-- Цепочка V1: Alpha → Beta → Fremd → Alpha → Beta (4 строки, связка Alpha–Beta уже
-- разорвана — журнал остаётся фактом). OF — владелец только Fremd: RLS журнала
-- показывает ему одну строку Beta → Fremd, функция — все четыре, но id Alpha и Beta
-- для него пусты. OG (Gamma/Delta) и платформа без сессии поддержки — пусто.
do $$
declare v_key uuid; n int; n_ids int; n_names int; r record;
begin
  perform smoke.as_user('OF');
  select object_key into v_key from public.company_transfers where source_id = smoke.id('NF') limit 1;
  perform smoke.ok('V13 RLS журнала: Fremd видит только свои строки',
    (select count(*) from public.company_transfers where object_key = v_key) = 2);
  select count(*), count(*) filter (where source_name <> '' and target_name <> '' and transferred_at is not null)
    into n, n_names from public.transfer_chain(v_key);
  perform smoke.ok('V13a transfer_chain: член Fremd видит всю цепочку — 4 строки с именами и датами',
    n = 4 and n_names = 4);
  perform smoke.ok('V13b порядок по времени: первая — Alpha → Beta, вторая — Beta → Fremd',
    (select string_agg(source_name || '>' || target_name, ',' order by ord)
       from (select source_name, target_name, row_number() over () as ord from public.transfer_chain(v_key)) q)
    = 'Alpha GmbH>Beta GmbH,Beta GmbH>Fremd GmbH,Fremd GmbH>Alpha GmbH,Alpha GmbH>Beta GmbH');
  -- Id Alpha и Beta (организации и записи) ему не отдаются; Fremd — отдаются.
  select count(*) into n_ids from public.transfer_chain(v_key) c
   where c.source_org in (smoke.id('A'), smoke.id('A2'), smoke.id('B')) or c.target_org in (smoke.id('A'), smoke.id('A2'), smoke.id('B'))
      or c.source_id in (smoke.id('V1'), smoke.id('NB')) or c.target_id in (smoke.id('V1'), smoke.id('NB'));
  perform smoke.ok('V13c чужие стороны — без id организации и записи', n_ids = 0);
  for r in select * from public.transfer_chain(v_key) loop
    if r.source_name = 'Alpha GmbH' or r.source_name = 'Beta GmbH' then
      perform smoke.ok('V13d сторона-источник чужой фирмы пуста', r.source_org is null and r.source_id is null);
    end if;
  end loop;
  perform smoke.ok('V13e своя сторона — с id: Beta → Fremd ведёт в NF',
    exists (select 1 from public.transfer_chain(v_key) c where c.target_org = smoke.id('F') and c.target_id = smoke.id('NF'))
    and exists (select 1 from public.transfer_chain(v_key) c where c.source_org = smoke.id('F') and c.source_id = smoke.id('NF')));

  perform smoke.as_user('FA');
  select count(*) into n from public.transfer_chain(v_key) c
   where c.source_id is not null and c.target_id is not null;
  perform smoke.ok('V13f член всех трёх фирм — все id на месте', n = 4);

  perform smoke.as_user('OG');
  perform smoke.ok('V13g посторонний — пусто', not exists (select 1 from public.transfer_chain(v_key)));
  perform smoke.as_user('P');
  perform smoke.ok('V13h платформа без сессии поддержки — пусто', not exists (select 1 from public.transfer_chain(v_key)));
  perform smoke.ok('V13i пустой ключ — пусто', not exists (select 1 from public.transfer_chain(null)));
end $$;

reset role;

-- ═══ Машина: журнал append-only и для служебной роли ════════════════════════
do $$
begin
  -- «Как мяч» держит и postgres без флага функции передачи (служебная роль — ниже, W13e).
  perform smoke.expect('V12b postgres не оживляет переданную', 'transferred_record_locked:Beta GmbH',
    $q$update public.vehicles set is_archived = false where id = smoke.id('V1')$q$);
  perform smoke.expect('V12c postgres не удаляет переданную', 'transferred_record_locked:Beta GmbH',
    $q$delete from public.vehicles where id = smoke.id('NF')$q$);
  perform smoke.expect('V12 служебная роль журнал не правит', 'company_transfers_append_only',
    $q$update public.company_transfers set target_name = 'X' where source_id = smoke.id('V1')$q$);
  perform smoke.expect('V12a служебная роль журнал не удаляет', 'company_transfers_append_only',
    $q$delete from public.company_transfers where source_id = smoke.id('V1')$q$);
end $$;

-- ═══ Вещь (238/243): сцена ══════════════════════════════════════════════════
--   Инвентарь — один на фирму (240): места и вещи на ГОЛОВЕ, видимость по месту.
--   Beta Nord (B2) — локация Beta.
--   IA — inventory: edit в Alpha и Beta (передаёт, состоит в обеих головных);
--   IC — inventory: edit только в Alpha;
--   ID — inventory: edit в Alpha и в Beta Nord (в головной Beta не состоит, 243);
--   IE — inventory: edit в Alpha Süd и в Beta Nord (243: возврат в место без правки);
--   IBN — inventory: edit только в Beta Nord (243: история передач по видимости вещи);
--   IV — inventory: VIEW в Alpha и edit в Beta: вещь источника видит, но не правит
--   (243: передача по праву правки места, а не по видимости).
--   Связка Alpha–Beta — новая активная (LV разорвана в разделе «машина»).
--   Alpha: комната PA «Büro» (место-локация Alpha), PAS «Süd-Lager» (Alpha Süd);
--   IP1 — штучная со своим номером AL-100, фото и чеком; IP2 — штучная с
--   номером из счётчика Alpha; IP3 — штучная для Inventur; IPX — номер DUP-1,
--   занятый в Beta; IPM — штучная, помеченная пропавшей; IS1 — бумага по
--   количеству, 10 пачек; IPD — дрель с фото (243, ID → Beta Nord); IPS — лестница
--   в Alpha Süd (243, IE → Beta Nord и возврат).
--   Beta: комнаты PB «Lager», PB2 «Keller» (место-локация Beta), PBN «Nordlager»
--   (Beta Nord); IBX — DUP-1; IBS — позиция в другой единице (pack); стул с номером
--   INV-00001 из счётчика Beta.
select smoke.put('IA', 'a2000000-0000-4000-8000-00000000000a'),
       smoke.put('IC', 'a2000000-0000-4000-8000-00000000000b'),
       smoke.put('PA', 'c3000000-0000-4000-8000-000000000001'),
       smoke.put('PB', 'c3000000-0000-4000-8000-000000000002'),
       smoke.put('PB2', 'c3000000-0000-4000-8000-000000000003'),
       smoke.put('IP1', 'd3000000-0000-4000-8000-000000000001'),
       smoke.put('IP2', 'd3000000-0000-4000-8000-000000000002'),
       smoke.put('IP3', 'd3000000-0000-4000-8000-000000000003'),
       smoke.put('IPX', 'd3000000-0000-4000-8000-000000000004'),
       smoke.put('IS1', 'd3000000-0000-4000-8000-000000000005'),
       smoke.put('IPM', 'd3000000-0000-4000-8000-000000000006'),
       smoke.put('IPR', 'd3000000-0000-4000-8000-000000000007'),
       smoke.put('NI2', 'd3000000-0000-4000-8000-0000000000a3'),
       smoke.put('IBX', 'd3000000-0000-4000-8000-000000000011'),
       smoke.put('IBS', 'd3000000-0000-4000-8000-000000000012'),
       smoke.put('NI1', 'd3000000-0000-4000-8000-0000000000a1'),
       smoke.put('NS1', 'd3000000-0000-4000-8000-0000000000a2'),
       smoke.put('ID',  'a2000000-0000-4000-8000-00000000000c'),
       smoke.put('IE',  'a2000000-0000-4000-8000-00000000000d'),
       smoke.put('IBN', 'a2000000-0000-4000-8000-00000000000e'),
       smoke.put('IV',  'a2000000-0000-4000-8000-00000000000f'),
       smoke.put('B2',  'b2000000-0000-4000-8000-000000000007'),
       smoke.put('PBN', 'c3000000-0000-4000-8000-000000000004'),
       smoke.put('PAS', 'c3000000-0000-4000-8000-000000000005'),
       smoke.put('IPD', 'd3000000-0000-4000-8000-000000000008'),
       smoke.put('IPS', 'd3000000-0000-4000-8000-000000000009'),
       smoke.put('NI3', 'd3000000-0000-4000-8000-0000000000a4'),
       smoke.put('NI4', 'd3000000-0000-4000-8000-0000000000a5') \g /dev/null

create function smoke.put_text(p_key text, p_val text) returns text language plpgsql as $$
begin
  perform set_config('smoke.' || p_key, p_val, true);
  return p_val;
end $$;
create function smoke.text(p_key text) returns text language plpgsql stable as $$
declare v text := nullif(current_setting('smoke.' || p_key, true), '');
begin
  if v is null then raise exception 'SMOKE FAIL: нет значения %', p_key; end if;
  return v;
end $$;
-- Путь копии файла вещи под папкой получателя.
create function smoke.inv_path(p_org text, p_item text, p_name text) returns text language sql stable as $$
  select smoke.id(p_org) || '/inventory/' || smoke.id(p_item) || '/' || p_name
$$;
-- Гонка номера: «параллельная транзакция» вставляет у Beta вещь с тем же своим
-- номером прямо во время вставки передачи — до проверки номера триггером 223
-- (aaa_…: тот отвечает number_taken_here) или после неё (zzz_…: падает
-- уникальный индекс). Срабатывает только при smoke.race = aaa | zzz.
create function smoke.race() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('smoke.race', true), '') = left(tg_name, 3)
     and new.inventory_number = 'RACE-1' and new.name <> 'Konkurrent' then
    insert into public.inventory_items (organization_id, kind, inventory_number, name, place_id, unit, quantity)
    values (new.organization_id, 'piece', 'RACE-1', 'Konkurrent', new.place_id, 'pcs', 1);
  end if;
  return new;
end $$;
create trigger aaa_smoke_race before insert on public.inventory_items
  for each row execute function smoke.race();
create trigger zzz_smoke_race before insert on public.inventory_items
  for each row execute function smoke.race();
grant execute on all functions in schema smoke to authenticated;

do $$
declare v_link uuid;
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values
    (smoke.id('IA'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-ia@linked.test', '{"full_name":"Ines Inventar"}', now(), now()),
    (smoke.id('IC'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-ic@linked.test', '{"full_name":"Ida Alpha"}', now(), now()),
    (smoke.id('ID'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-id@linked.test', '{"full_name":"Dana Nord"}', now(), now()),
    (smoke.id('IE'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-ie@linked.test', '{"full_name":"Emil Süd"}', now(), now()),
    (smoke.id('IBN'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-ibn@linked.test', '{"full_name":"Nora Nord"}', now(), now()),
    (smoke.id('IV'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-iv@linked.test', '{"full_name":"Vera View"}', now(), now());
  insert into public.organizations (id, name, parent_id) values
    (smoke.id('B2'), 'Beta Nord', smoke.id('B'));
  insert into public.organization_members (organization_id, user_id, is_owner, module_access) values
    (smoke.id('A'), smoke.id('IA'), false, '{"inventory":"edit"}'),
    (smoke.id('B'), smoke.id('IA'), false, '{"inventory":"edit"}'),
    (smoke.id('A'), smoke.id('IC'), false, '{"inventory":"edit"}'),
    (smoke.id('A'), smoke.id('ID'), false, '{"inventory":"edit"}'),
    (smoke.id('B2'), smoke.id('ID'), false, '{"inventory":"edit"}'),
    (smoke.id('A2'), smoke.id('IE'), false, '{"inventory":"edit"}'),
    (smoke.id('B2'), smoke.id('IE'), false, '{"inventory":"edit"}'),
    (smoke.id('B2'), smoke.id('IBN'), false, '{"inventory":"edit"}'),
    (smoke.id('A'), smoke.id('IV'), false, '{"inventory":"view"}'),
    (smoke.id('B'), smoke.id('IV'), false, '{"inventory":"edit"}');

  perform smoke.as_user('P');
  v_link := public.propose_company_link(smoke.id('A'), smoke.id('B'));
  perform smoke.put('LI', v_link);
  perform smoke.as_user('OA'); perform public.respond_company_link(v_link, true);
  perform smoke.as_user('OB'); perform public.respond_company_link(v_link, true);

  -- Места-локации заводит триггер 240 при вставке организации; комнаты — внутри них.
  perform smoke.put('LA',  (select id from public.inventory_places where kind = 'location' and location_org_id = smoke.id('A')));
  perform smoke.put('LA2', (select id from public.inventory_places where kind = 'location' and location_org_id = smoke.id('A2')));
  perform smoke.put('LB',  (select id from public.inventory_places where kind = 'location' and location_org_id = smoke.id('B')));
  perform smoke.put('LBN', (select id from public.inventory_places where kind = 'location' and location_org_id = smoke.id('B2')));
  insert into public.inventory_places (id, organization_id, kind, parent_place_id, name) values
    (smoke.id('PA'), smoke.id('A'), 'room', smoke.id('LA'), 'Büro'),
    (smoke.id('PAS'), smoke.id('A'), 'room', smoke.id('LA2'), 'Süd-Lager'),
    (smoke.id('PB'), smoke.id('B'), 'room', smoke.id('LB'), 'Lager'),
    (smoke.id('PB2'), smoke.id('B'), 'room', smoke.id('LB'), 'Keller'),
    (smoke.id('PBN'), smoke.id('B'), 'room', smoke.id('LBN'), 'Nordlager');

  insert into public.inventory_items (id, organization_id, kind, inventory_number, name, place_id, unit, quantity,
                                      manufacturer, serial_number, photo_path, receipt_path,
                                      supplier, invoice_number, unit_cost_net) values
    (smoke.id('IP1'), smoke.id('A'), 'piece', 'AL-100', 'Monitor', smoke.id('PA'), 'pcs', 1, 'Dell', 'SN-1',
     smoke.inv_path('A', 'IP1', 'foto.jpg'), smoke.inv_path('A', 'IP1', 'beleg.pdf'),
     'Händler A', 'RE-A-1', 199);
  insert into public.inventory_items (id, organization_id, kind, inventory_number, name, place_id, unit, quantity) values
    (smoke.id('IP2'), smoke.id('A'), 'piece', '', 'Laptop', smoke.id('PA'), 'pcs', 1),
    (smoke.id('IP3'), smoke.id('A'), 'piece', 'AL-103', 'Drucker', smoke.id('PA'), 'pcs', 1),
    (smoke.id('IPX'), smoke.id('A'), 'piece', 'DUP-1', 'Beamer', smoke.id('PA'), 'pcs', 1),
    (smoke.id('IPM'), smoke.id('A'), 'piece', 'AL-109', 'Kamera', smoke.id('PA'), 'pcs', 1),
    (smoke.id('IPR'), smoke.id('A'), 'piece', 'RACE-1', 'Scanner', smoke.id('PA'), 'pcs', 1),
    (smoke.id('IS1'), smoke.id('A'), 'stock', 'PAP-1', 'Papier A4', smoke.id('PA'), 'ream', 10),
    (smoke.id('IPS'), smoke.id('A'), 'piece', 'AL-130', 'Leiter', smoke.id('PAS'), 'pcs', 1),
    (smoke.id('IBX'), smoke.id('B'), 'piece', 'DUP-1', 'Fremder Beamer', smoke.id('PB'), 'pcs', 1),
    (smoke.id('IBS'), smoke.id('B'), 'stock', 'PAP-B', 'Papier Beta', smoke.id('PB'), 'pack', 2),
    ('d3000000-0000-4000-8000-000000000013', smoke.id('B'), 'piece', '', 'Stuhl Beta', smoke.id('PB'), 'pcs', 1);

  insert into public.inventory_items (id, organization_id, kind, inventory_number, name, place_id, unit, quantity,
                                      photo_path) values
    (smoke.id('IPD'), smoke.id('A'), 'piece', 'AL-120', 'Bohrer', smoke.id('PA'), 'pcs', 1,
     smoke.inv_path('A', 'IPD', 'bohrer.jpg'));

  perform smoke.put_text('QR1', (select qr_code from public.inventory_items where id = smoke.id('IP1')));
end $$;

set local role authenticated;

-- ═══ Вещь: превью и отказы ══════════════════════════════════════════════════
do $$
declare v jsonb;
begin
  perform smoke.as_user('IA');
  v := public.inventory_transfer_preview(smoke.id('IP1'), smoke.id('B'), smoke.id('PB'), null);
  perform smoke.ok('W1 превью штучной: отказов нет, не возврат',
    v -> 'blockers' = '[]'::jsonb and (v ->> 'is_return')::boolean = false
    and (v ->> 'target_org')::uuid = smoke.id('B') and v -> 'target_item_id' = 'null'::jsonb
    and v ->> 'kind' = 'piece');
  perform smoke.ok('W1a превью: что уедет, что останется, что изменится',
    v #>> '{goes,name}' = 'Monitor' and v #>> '{goes,serial_number}' = 'SN-1'
    and (v #>> '{goes,has_photo}')::boolean and (v #>> '{goes,has_receipt}')::boolean
    and (v #>> '{stays,events}')::int = 1
    and v #>> '{changes,inventory_number_before}' = 'AL-100'
    and v #>> '{changes,inventory_number_after}' = 'AL-100'
    and (v #>> '{changes,new_qr}')::boolean and v #>> '{changes,place_after}' = 'Beta GmbH · Lager');
  perform smoke.ok('W1b превью: копировать фото и чек',
    (select array_agg(f ->> 'slot' order by f ->> 'slot') from jsonb_array_elements(v -> 'files_to_copy') f)
      = array['photo', 'receipt']
    and (select f ->> 'storage_path' from jsonb_array_elements(v -> 'files_to_copy') f where f ->> 'slot' = 'photo')
      = smoke.inv_path('A', 'IP1', 'foto.jpg'));

  v := public.inventory_transfer_preview(smoke.id('IP2'), smoke.id('B'), smoke.id('PB'), null);
  -- INV-00001 есть и в Alpha (у IP2), и в Beta (Stuhl Beta): номер из счётчика А не
  -- едет — у Beta вещь получает следующий номер своего счётчика, а не отказ.
  perform smoke.ok('W1c номер из счётчика Alpha — по правилам Beta (счётчик Beta)',
    v -> 'blockers' = '[]'::jsonb and v #>> '{changes,inventory_number_before}' = 'INV-00001'
    and v #>> '{changes,inventory_number_after}' = 'INV-00002');

  v := public.inventory_transfer_preview(smoke.id('IPX'), smoke.id('B'), smoke.id('PB'), null);
  perform smoke.ok('W2 свой номер занят в Beta — с номером в коде',
    v -> 'blockers' = '["inventory_number_taken:DUP-1"]'::jsonb);
  perform smoke.expect('W2a передача с занятым номером', 'inventory_number_taken:DUP-1',
    $q$select public.transfer_inventory_item_to_company(smoke.id('IPX'), smoke.id('B'), smoke.id('PB'), null)$q$);
  v := public.inventory_transfer_preview(smoke.id('IP1'), smoke.id('B'), smoke.id('PA'), null);
  perform smoke.ok('W2b место не той фирмы', v -> 'blockers' = '["place_other_org"]'::jsonb);
  v := public.inventory_transfer_preview(smoke.id('IP1'), smoke.id('B'), null, null);
  perform smoke.ok('W2c место не выбрано', v -> 'blockers' = '["place_required"]'::jsonb);

  v := public.inventory_transfer_preview(smoke.id('IS1'), smoke.id('B'), smoke.id('PB'), 11);
  perform smoke.ok('W3 больше остатка — qty_invalid, остатков в превью нет',
    v -> 'blockers' = '["qty_invalid"]'::jsonb
    and v #> '{changes,quantity_after_source}' = 'null'::jsonb
    and v #> '{changes,quantity_after_target}' = 'null'::jsonb);
  v := public.inventory_transfer_preview(smoke.id('IS1'), smoke.id('B'), smoke.id('PB'), 0);
  perform smoke.ok('W3a ноль — qty_invalid', v -> 'blockers' = '["qty_invalid"]'::jsonb);
  perform smoke.expect('W3b передать 11 из 10', 'qty_invalid',
    $q$select public.transfer_inventory_item_to_company(smoke.id('IS1'), smoke.id('B'), smoke.id('PB'), 11)$q$);
  v := public.inventory_transfer_preview(smoke.id('IS1'), smoke.id('B'), null, 2, smoke.id('IBS'));
  perform smoke.ok('W3c позиция Beta в другой единице', v -> 'blockers' = '["target_item_invalid"]'::jsonb);

  perform public.inventory_set_missing(smoke.id('IPM'), true, null, null);
  v := public.inventory_transfer_preview(smoke.id('IPM'), smoke.id('B'), smoke.id('PB'), null);
  perform smoke.ok('W3d пропавшую не передают — item_missing', v -> 'blockers' = '["item_missing"]'::jsonb);
  perform smoke.expect('W3e передача пропавшей', 'item_missing',
    $q$select public.transfer_inventory_item_to_company(smoke.id('IPM'), smoke.id('B'), smoke.id('PB'), null)$q$);

  perform smoke.expect('W5 фото и чек не скопированы — отказ', 'invalid_argument',
    $q$select public.transfer_inventory_item_to_company(smoke.id('IP1'), smoke.id('B'), smoke.id('PB'), null,
         null, '[]', smoke.id('NI1'))$q$);
  perform smoke.expect('W5a копия под префиксом отправителя', 'invalid_argument',
    format($q$select public.transfer_inventory_item_to_company(smoke.id('IP1'), smoke.id('B'), smoke.id('PB'), null,
         null, %L, smoke.id('NI1'))$q$,
      jsonb_build_array(
        jsonb_build_object('slot', 'photo', 'storage_path', smoke.inv_path('A', 'NI1', 'foto.jpg')),
        jsonb_build_object('slot', 'receipt', 'storage_path', smoke.inv_path('B', 'NI1', 'beleg.pdf')))));
  perform smoke.expect('W5b копия во вложенной папке', 'invalid_argument',
    format($q$select public.transfer_inventory_item_to_company(smoke.id('IP1'), smoke.id('B'), smoke.id('PB'), null,
         null, %L, smoke.id('NI1'))$q$,
      jsonb_build_array(
        jsonb_build_object('slot', 'photo', 'storage_path', smoke.inv_path('B', 'NI1', 'x/foto.jpg')),
        jsonb_build_object('slot', 'receipt', 'storage_path', smoke.inv_path('B', 'NI1', 'beleg.pdf')))));
  perform smoke.expect('W5c фото и чек в один путь', 'invalid_argument',
    format($q$select public.transfer_inventory_item_to_company(smoke.id('IP1'), smoke.id('B'), smoke.id('PB'), null,
         null, %L, smoke.id('NI1'))$q$,
      jsonb_build_array(
        jsonb_build_object('slot', 'photo', 'storage_path', smoke.inv_path('B', 'NI1', 'f')),
        jsonb_build_object('slot', 'receipt', 'storage_path', smoke.inv_path('B', 'NI1', 'f')))));

  -- IC: право только в Alpha — отказ, ничего не создано и не списано.
  perform smoke.as_user('IC');
  v := public.inventory_transfer_preview(smoke.id('IP1'), smoke.id('B'), smoke.id('PB'), null);
  perform smoke.ok('W4 превью для IC — forbidden, без данных Beta',
    v -> 'blockers' = '["forbidden"]'::jsonb and v -> 'is_return' = 'null'::jsonb
    and v -> 'target_org' = 'null'::jsonb and v #> '{changes,inventory_number_after}' = 'null'::jsonb
    and v #> '{changes,place_after}' = 'null'::jsonb and v -> 'files_to_copy' = '[]'::jsonb);
  perform smoke.expect('W4a IC не передаёт', 'forbidden',
    $q$select public.transfer_inventory_item_to_company(smoke.id('IP1'), smoke.id('B'), smoke.id('PB'), null)$q$);
  perform smoke.ok('W4b вещь в Alpha на месте',
    (select status = 'active' from public.inventory_items where id = smoke.id('IP1')));

  -- Вещь источника видна, но не правится (просмотр в Alpha), у получателя правка есть:
  -- передача — по праву правки места, видимости мало.
  perform smoke.as_user('IV');
  perform smoke.ok('W4d IV видит вещь Alpha',
    exists (select 1 from public.inventory_items where id = smoke.id('IP1')));
  v := public.inventory_transfer_preview(smoke.id('IP1'), smoke.id('B'), smoke.id('PB'), null);
  perform smoke.ok('W4e превью для IV (только просмотр у источника) — forbidden',
    v -> 'blockers' = '["forbidden"]'::jsonb and v -> 'target_org' = 'null'::jsonb);
  perform smoke.expect('W4f IV не передаёт', 'forbidden',
    $q$select public.transfer_inventory_item_to_company(smoke.id('IP1'), smoke.id('B'), smoke.id('PB'), null)$q$);
  perform smoke.ok('W4g вещь в Alpha на месте после отказа IV',
    (select status = 'active' and place_id = smoke.id('PA') from public.inventory_items where id = smoke.id('IP1')));

  perform smoke.as_user('OF');
  perform smoke.expect('W4c чужой не видит превью', 'not_found',
    $q$select public.inventory_transfer_preview(smoke.id('IP1'), smoke.id('B'), smoke.id('PB'), null)$q$);
end $$;

-- ═══ Вещь: штучная Alpha → Beta ═════════════════════════════════════════════
do $$
declare v jsonb;
begin
  perform smoke.as_user('IA');
  v := public.transfer_inventory_item_to_company(smoke.id('IP1'), smoke.id('B'), smoke.id('PB'), null, null,
    jsonb_build_array(
      jsonb_build_object('slot', 'photo', 'storage_path', smoke.inv_path('B', 'NI1', 'foto.jpg')),
      jsonb_build_object('slot', 'receipt', 'storage_path', smoke.inv_path('B', 'NI1', 'beleg.pdf'))),
    smoke.id('NI1'));
  perform smoke.put('TRI1', (v ->> 'transfer_id')::uuid);
  perform smoke.ok('W6 ответ передачи',
    (v ->> 'target_id')::uuid = smoke.id('NI1') and (v ->> 'is_return')::boolean = false
    and (v ->> 'target_org')::uuid = smoke.id('B') and v ->> 'inventory_number' = 'AL-100'
    and v ->> 'qr_code' <> smoke.text('QR1') and v -> 'manifest' ? 'stays'
    and not (v -> 'manifest') ? 'files_to_copy');
  perform smoke.ok('W6a у Beta новая вещь: свой номер, новый QR, копии файлов',
    (select organization_id = smoke.id('B') and inventory_number = 'AL-100' and number_source = 'own'
            and qr_code <> smoke.text('QR1') and status = 'active' and place_id = smoke.id('PB')
            and name = 'Monitor' and serial_number = 'SN-1' and manufacturer = 'Dell'
            and photo_path = smoke.inv_path('B', 'NI1', 'foto.jpg')
            and receipt_path = smoke.inv_path('B', 'NI1', 'beleg.pdf') and label_applied_at is null
            and legacy_label is null
       from public.inventory_items where id = smoke.id('NI1')));
  -- Номер из счётчика: у Beta другой номер — старая наклейка = номер Alpha.
  v := public.transfer_inventory_item_to_company(smoke.id('IP2'), smoke.id('B'), smoke.id('PB'), null, null, '[]',
    smoke.id('NI2'));
  perform smoke.ok('W6f номер по счётчику Beta, на наклейке — номер Alpha',
    v ->> 'inventory_number' = 'INV-00002'
    and (select inventory_number = 'INV-00002' and number_source = 'generated' and legacy_label = 'INV-00001'
           from public.inventory_items where id = smoke.id('NI2')));
  perform smoke.ok('W6b у Beta события created и transferred_in',
    (select array_agg(kind order by created_at, kind) from public.inventory_events where item_id = smoke.id('NI1'))
      = array['created', 'transferred_in']);
  -- 243: снимок места — полная подпись «Локация · Комната» (у Beta две локации).
  perform smoke.ok('W6g приход: снимок места полной подписью, событие на голове Beta',
    (select to_place_id = smoke.id('PB') and to_place_name = 'Beta GmbH · Lager' and organization_id = smoke.id('B')
       from public.inventory_events where item_id = smoke.id('NI1') and kind = 'transferred_in'));
  perform smoke.as_user('IC');
  perform smoke.ok('W6c у Alpha вещь списана как переданная, код прежний',
    (select status = 'disposed' and disposal_reason = 'transferred' and disposed_on is not null
            and qr_code = smoke.text('QR1') and photo_path = smoke.inv_path('A', 'IP1', 'foto.jpg')
       from public.inventory_items where id = smoke.id('IP1')));
  perform smoke.ok('W6d событие transferred_out без ссылок на Beta',
    (select count(*) from public.inventory_events
      where item_id = smoke.id('IP1') and kind = 'transferred_out'
        and to_org_id is null and to_place_id is null and to_org_name = 'Beta GmbH'
        and from_place_id = smoke.id('PA') and from_place_name = 'Alpha GmbH · Büro'
        and organization_id = smoke.id('A')) = 1);
  perform smoke.ok('W6e строка журнала',
    (select t.kind = 'inventory_item' and t.link_id = smoke.id('LI') and t.source_org = smoke.id('A')
            and t.target_org = smoke.id('B') and t.source_name = 'Alpha GmbH' and t.target_name = 'Beta GmbH'
            and t.transferred_by = smoke.id('IA') and t.returns_transfer_id is null
            and (t.manifest #>> '{files_copied}')::int = 2
       from public.company_transfers t where t.source_id = smoke.id('IP1') and t.target_id = smoke.id('NI1')));

  -- Человек «переданной» не списывает и не оживляет.
  perform smoke.as_user('IA');
  perform smoke.expect('W7 списать с причиной transferred', 'forbidden',
    $q$select public.inventory_dispose_item(smoke.id('IP3'), 'transferred', null, null, null)$q$);
  perform smoke.expect('W7a восстановить переданную — с фирмой, где вещь сейчас', 'transferred_record_locked:Beta GmbH',
    $q$select public.inventory_restore_item(smoke.id('IP1'), 'zurück', null)$q$);
  perform smoke.expect('W7b второй раз ту же вещь не передать', 'not_found',
    $q$select public.transfer_inventory_item_to_company(smoke.id('IP1'), smoke.id('B'), smoke.id('PB'), null)$q$);

  -- Старая наклейка: по журналу к живой записи.
  v := public.inventory_resolve_code(smoke.text('QR1'));
  perform smoke.ok('W8 старый код ведёт к вещи Beta (член обеих)',
    (v ->> 'switch')::boolean and (v ->> 'item_id')::uuid = smoke.id('NI1')
    and (v ->> 'organization_id')::uuid = smoke.id('B') and (v ->> 'can_open')::boolean
    and v ->> 'company_name' = 'Beta GmbH');
  v := public.inventory_resolve_item(smoke.id('IP1'));
  perform smoke.ok('W8a старая uuid-наклейка — туда же',
    (v ->> 'switch')::boolean and (v ->> 'item_id')::uuid = smoke.id('NI1'));
  perform smoke.as_user('IC');
  v := public.inventory_resolve_code(smoke.text('QR1'));
  perform smoke.ok('W8b без доступа к Beta — «передана в фирму»',
    v = jsonb_build_object('transferred', true, 'company_name', 'Beta GmbH'));
  perform smoke.as_user('OF');
  perform smoke.ok('W8c чужому — ничего', public.inventory_resolve_code(smoke.text('QR1')) is null);
end $$;

-- ═══ Вещь: возврат Beta → Alpha («как мяч») ═════════════════════════════════
do $$
declare v jsonb;
begin
  perform smoke.as_user('IA');
  -- У Beta вещь переименовали и записали свой учёт — при возврате учёт Alpha не меняется.
  update public.inventory_items set name = 'Monitor 27', supplier = 'Händler B', invoice_number = 'RE-B-9',
         unit_cost_net = 50
   where id = smoke.id('NI1');
  v := public.inventory_transfer_preview(smoke.id('NI1'), smoke.id('A'), null, null);
  perform smoke.ok('W10 превью возврата: прежняя карточка, место прежнее, файлы уже есть',
    v -> 'blockers' = '[]'::jsonb and (v ->> 'is_return')::boolean
    and (v ->> 'target_item_id')::uuid = smoke.id('IP1') and (v ->> 'target_org')::uuid = smoke.id('A')
    and v #>> '{changes,inventory_number_after}' = 'AL-100' and not (v #>> '{changes,new_qr}')::boolean
    and v #>> '{changes,place_after}' = 'Alpha GmbH · Büro' and v -> 'files_to_copy' = '[]'::jsonb);
  v := public.transfer_inventory_item_to_company(smoke.id('NI1'), smoke.id('A'), null, null);
  perform smoke.ok('W10a ответ: возврат в прежнюю вещь',
    (v ->> 'is_return')::boolean and (v ->> 'target_id')::uuid = smoke.id('IP1')
    and v ->> 'qr_code' = smoke.text('QR1'));
  perform smoke.ok('W10b вещь Alpha ожила со старым номером и кодом',
    (select status = 'active' and disposed_on is null and disposal_reason is null
            and inventory_number = 'AL-100' and qr_code = smoke.text('QR1') and place_id = smoke.id('PA')
            and photo_path = smoke.inv_path('A', 'IP1', 'foto.jpg')
            and name = 'Monitor 27' and supplier = 'Händler A' and invoice_number = 'RE-A-1'
            and unit_cost_net = 199 and receipt_path = smoke.inv_path('A', 'IP1', 'beleg.pdf')
       from public.inventory_items where id = smoke.id('IP1'))
    and (select count(*) from public.inventory_items
          where company_id = smoke.id('A') and lower(inventory_number) = 'al-100') = 1);
  perform smoke.ok('W10c вещь Beta списана как переданная',
    (select status = 'disposed' and disposal_reason = 'transferred'
       from public.inventory_items where id = smoke.id('NI1')));
  perform smoke.ok('W10d журнал: возврат ссылается на передачу из Alpha, ключ один',
    (select t.returns_transfer_id = smoke.id('TRI1') from public.company_transfers t
      where t.source_id = smoke.id('NI1') and t.target_id = smoke.id('IP1'))
    and (select count(distinct object_key) = 1 and count(*) = 2 from public.company_transfers
          where kind = 'inventory_item' and smoke.id('IP1') in (source_id, target_id)));
  perform smoke.ok('W10e у Alpha событие transferred_in',
    exists (select 1 from public.inventory_events where item_id = smoke.id('IP1') and kind = 'transferred_in'));
  v := public.inventory_resolve_code(smoke.text('QR1'));
  perform smoke.ok('W10f старая наклейка снова открывает вещь Alpha',
    (v ->> 'can_open')::boolean and (v ->> 'item_id')::uuid = smoke.id('IP1')
    and (v ->> 'organization_id')::uuid = smoke.id('A') and not v ? 'switch');
  -- «Как мяч» (решение Z): теперь заперта карточка Beta — объект снова в Alpha.
  perform smoke.expect('W10g восстановить вещь Beta после возврата', 'transferred_record_locked:Alpha GmbH',
    $q$select public.inventory_restore_item(smoke.id('NI1'), 'zurück', smoke.id('PB'))$q$);
  perform smoke.ok('W10h ожившая вещь Alpha активна',
    (select status = 'active' from public.inventory_items where id = smoke.id('IP1')));
end $$;

-- ═══ Вещь: по количеству ════════════════════════════════════════════════════
do $$
declare v jsonb;
begin
  perform smoke.as_user('IA');
  v := public.inventory_transfer_preview(smoke.id('IS1'), smoke.id('B'), smoke.id('PB'), 4);
  perform smoke.ok('W11 превью: 4 из 10, новая позиция',
    v -> 'blockers' = '[]'::jsonb and v ->> 'kind' = 'stock' and (v ->> 'is_return')::boolean = false
    and (v #>> '{goes,quantity}')::numeric = 4 and (v #>> '{changes,quantity_after_source}')::numeric = 6
    and (v #>> '{changes,quantity_after_target}')::numeric = 4 and (v #>> '{changes,new_qr}')::boolean);
  v := public.transfer_inventory_item_to_company(smoke.id('IS1'), smoke.id('B'), smoke.id('PB'), 4, null, '[]',
    smoke.id('NS1'));
  perform smoke.ok('W11a у Alpha 6, у Beta новая позиция с 4',
    (select quantity = 6 and status = 'active' from public.inventory_items where id = smoke.id('IS1'))
    and (select quantity = 4 and kind = 'stock' and unit = 'ream' and organization_id = smoke.id('B')
                and inventory_number = 'PAP-1'
           from public.inventory_items where id = smoke.id('NS1')));
  perform smoke.ok('W11b события расхода и прихода',
    (select count(*) from public.inventory_events
      where item_id = smoke.id('IS1') and kind = 'transferred_out' and qty_delta = -4 and qty_after = 6) = 1
    and (select count(*) from public.inventory_events
      where item_id = smoke.id('NS1') and kind = 'transferred_in' and qty_delta = 4 and qty_after = 4) = 1);

  v := public.transfer_inventory_item_to_company(smoke.id('IS1'), smoke.id('B'), null, 2, smoke.id('NS1'));
  perform smoke.ok('W11c приход в позицию Beta: у Alpha 4, у Beta 6, новой позиции нет',
    (v ->> 'target_id')::uuid = smoke.id('NS1')
    and (select quantity from public.inventory_items where id = smoke.id('IS1')) = 4
    and (select quantity from public.inventory_items where id = smoke.id('NS1')) = 6
    and (select count(*) from public.inventory_items
          where company_id = smoke.id('B') and kind = 'stock' and unit = 'ream') = 1);
  -- У количества «как мяч» нет (финальное ревью 08.10): каждая передача — свой ключ
  -- цепочки, одна строка в нём. Иначе «Прошлая история» живой позиции Alpha склеила бы
  -- обе передачи и дорисовала хвост «сейчас в Beta».
  perform smoke.ok('W11d две передачи одной позиции — два разных ключа, по строке в каждом',
    (select count(distinct object_key) = 2 and count(*) = 2
       from public.company_transfers where source_id = smoke.id('IS1'))
    and not exists (
      select 1 from public.company_transfers t
       where t.object_key in (select object_key from public.company_transfers where source_id = smoke.id('IS1'))
       group by t.object_key having count(*) > 1));
  perform smoke.ok('W11e позиция Alpha после передач жива и не заперта',
    (select status = 'active' from public.inventory_items where id = smoke.id('IS1')));
end $$;

-- ═══ Вещь: свой номер заняли у Beta между превью и вставкой ══════════════════
do $$
begin
  perform smoke.as_user('IA');
  perform smoke.ok('W15 превью гонки не видит', public.inventory_transfer_preview(
    smoke.id('IPR'), smoke.id('B'), smoke.id('PB'), null) -> 'blockers' = '[]'::jsonb);
  perform set_config('smoke.race', 'aaa', true);
  perform smoke.expect('W15a номер занят до проверки триггером — свой код', 'inventory_number_taken:RACE-1',
    $q$select public.transfer_inventory_item_to_company(smoke.id('IPR'), smoke.id('B'), smoke.id('PB'), null)$q$);
  perform set_config('smoke.race', 'zzz', true);
  perform smoke.expect('W15b номер занят после проверки (уникальный индекс) — свой код', 'inventory_number_taken:RACE-1',
    $q$select public.transfer_inventory_item_to_company(smoke.id('IPR'), smoke.id('B'), smoke.id('PB'), null)$q$);
  perform set_config('smoke.race', '', true);
  perform smoke.ok('W15c после отказа вещь Alpha жива, у Beta RACE-1 нет',
    (select status = 'active' from public.inventory_items where id = smoke.id('IPR'))
    and not exists (select 1 from public.company_transfers where source_id = smoke.id('IPR')));
end $$;

-- ═══ Вещь (243): получатель — локация без членства в головной ═════════════
-- ID — член Alpha и Beta Nord (не головной Beta). p_target — любая организация фирмы:
-- вещь ложится на ГОЛОВУ Beta (240), место — из тех, что ID правит (комната Nordlager);
-- комната головной Beta (Lager) ему не дана — place_no_right; файлы — под головой Beta.
do $$
declare v jsonb;
begin
  perform smoke.as_user('ID');
  v := public.inventory_transfer_preview(smoke.id('IPD'), smoke.id('B2'), smoke.id('PBN'), null);
  perform smoke.ok('W16 превью ID: локация получателя → голова Beta, место Beta Nord · Nordlager',
    v -> 'blockers' = '[]'::jsonb and (v ->> 'target_org')::uuid = smoke.id('B')
    and v #>> '{changes,place_after}' = 'Beta Nord · Nordlager'
    and (v ->> 'target_place_id')::uuid = smoke.id('PBN')
    and (select f ->> 'storage_path' from jsonb_array_elements(v -> 'files_to_copy') f where f ->> 'slot' = 'photo')
      = smoke.inv_path('A', 'IPD', 'bohrer.jpg'));
  v := public.inventory_transfer_preview(smoke.id('IPD'), smoke.id('B'), smoke.id('PB'), null);
  perform smoke.ok('W16a место головной Beta, где ID не член, — place_no_right, без подписи места',
    v -> 'blockers' = '["place_no_right"]'::jsonb and v #> '{changes,place_after}' = 'null'::jsonb);
  perform smoke.expect('W16b передача в место без правки', 'place_no_right',
    $q$select public.transfer_inventory_item_to_company(smoke.id('IPD'), smoke.id('B'), smoke.id('PB'), null)$q$);
  perform smoke.expect('W16c копия под папкой локации, а не головы Beta', 'invalid_argument',
    format($q$select public.transfer_inventory_item_to_company(smoke.id('IPD'), smoke.id('B2'), smoke.id('PBN'), null,
         null, %L, smoke.id('NI3'))$q$,
      jsonb_build_array(jsonb_build_object('slot', 'photo', 'storage_path', smoke.inv_path('B2', 'NI3', 'bohrer.jpg')))));
  -- Позиция Beta по количеству в месте без правки — не годится.
  v := public.inventory_transfer_preview(smoke.id('IS1'), smoke.id('B2'), null, 1, smoke.id('NS1'));
  perform smoke.ok('W16h позиция Beta в месте без правки — target_item_invalid',
    v -> 'blockers' = '["target_item_invalid"]'::jsonb);
  perform smoke.expect('W16i своя фирма — переезд, а не передача', 'same_company',
    $q$select public.inventory_transfer_preview(smoke.id('IP3'), smoke.id('A2'), smoke.id('PA'), null)$q$);

  v := public.transfer_inventory_item_to_company(smoke.id('IPD'), smoke.id('B2'), smoke.id('PBN'), null, null,
    jsonb_build_array(jsonb_build_object('slot', 'photo', 'storage_path', smoke.inv_path('B', 'NI3', 'bohrer.jpg'))),
    smoke.id('NI3'));
  perform smoke.ok('W16d ответ: голова Beta, новая вещь в Nordlager с копией фото',
    (v ->> 'target_org')::uuid = smoke.id('B') and (v ->> 'target_id')::uuid = smoke.id('NI3')
    and (select organization_id = smoke.id('B') and company_id = smoke.id('B') and place_id = smoke.id('PBN')
                and status = 'active' and photo_path = smoke.inv_path('B', 'NI3', 'bohrer.jpg')
           from public.inventory_items where id = smoke.id('NI3')));
  perform smoke.ok('W16e события: приход «Beta Nord · Nordlager», расход «Alpha GmbH · Büro»',
    (select to_place_name = 'Beta Nord · Nordlager' and organization_id = smoke.id('B')
       from public.inventory_events where item_id = smoke.id('NI3') and kind = 'transferred_in')
    and (select from_place_name = 'Alpha GmbH · Büro' and organization_id = smoke.id('A')
           from public.inventory_events where item_id = smoke.id('IPD') and kind = 'transferred_out'));
  perform smoke.ok('W16f строка журнала: головы обеих фирм',
    (select t.source_org = smoke.id('A') and t.target_org = smoke.id('B') and t.target_name = 'Beta GmbH'
       from public.company_transfers t where t.source_id = smoke.id('IPD') and t.target_id = smoke.id('NI3')));
end $$;

-- ═══ Вещь (243): история передач — по видимости вещи ══════════════════════
-- Журнал передач и цепочка видны тому, кто видит вещь (её место), а не членам головной:
-- IBN (только Beta Nord) видит приход в Nordlager, но не передачу в Lager головной Beta.
-- Id стороны, чью вещь человек не видит, цепочка не отдаёт.
do $$
declare v_key uuid;
begin
  perform smoke.as_user('IBN');
  perform smoke.ok('W17 член одной локации видит строку прихода в свою комнату',
    (select count(*) from public.company_transfers where target_id = smoke.id('NI3')) = 1);
  perform smoke.ok('W17a передачу в комнату головной Beta он не видит',
    (select count(*) from public.company_transfers
      where smoke.id('IP1') in (source_id, target_id) or smoke.id('NI1') in (source_id, target_id)) = 0);
  select object_key into v_key from public.company_transfers where target_id = smoke.id('NI3');
  perform smoke.ok('W17b цепочка: своя сторона с id, сторона Alpha — только название',
    (select count(*) = 1 and bool_and(c.target_id = smoke.id('NI3') and c.target_org = smoke.id('B')
                                      and c.source_id is null and c.source_org is null and c.source_name = 'Alpha GmbH')
       from public.transfer_chain(v_key) c));
  perform smoke.as_user('IC');
  perform smoke.ok('W17c отправитель (видит Büro) видит строку и свою сторону цепочки, сторону Beta — без id',
    (select count(*) from public.company_transfers where source_id = smoke.id('IPD')) = 1
    and (select bool_and(c.source_id = smoke.id('IPD') and c.target_id is null)
           from public.transfer_chain(v_key) c));
  perform smoke.as_user('IE');
  perform smoke.ok('W17d член Alpha Süd и Beta Nord: видит приход в Nordlager, Büro — нет',
    (select bool_and(c.target_id = smoke.id('NI3') and c.source_id is null) from public.transfer_chain(v_key) c));
  perform smoke.as_user('OF');
  perform smoke.ok('W17e чужому — ни строки, ни цепочки',
    (select count(*) from public.company_transfers where target_id = smoke.id('NI3')) = 0
    and not exists (select 1 from public.transfer_chain(v_key)));
end $$;

-- ═══ Вещь (243): возврат, когда прежнее место человеку не правится ═════════
-- IE (Alpha Süd + Beta Nord) отдаёт лестницу из Süd-Lager в Nordlager. Обратно её
-- передаёт ID (Alpha + Beta Nord): прежнее место Süd-Lager ему не правится —
-- превью просит место (place_required), выбранное Büro годится.
do $$
declare v jsonb;
begin
  perform smoke.as_user('IE');
  v := public.transfer_inventory_item_to_company(smoke.id('IPS'), smoke.id('B2'), smoke.id('PBN'), null, null, '[]',
    smoke.id('NI4'));
  perform smoke.ok('W18 IE передал лестницу в Beta Nord', (v ->> 'target_id')::uuid = smoke.id('NI4'));
  perform smoke.as_user('ID');
  v := public.inventory_transfer_preview(smoke.id('NI4'), smoke.id('A'), null, null);
  perform smoke.ok('W18a возврат в место без правки — place_required, карточка прежняя',
    v -> 'blockers' = '["place_required"]'::jsonb and (v ->> 'is_return')::boolean
    and (v ->> 'target_item_id')::uuid = smoke.id('IPS') and (v ->> 'target_org')::uuid = smoke.id('A')
    and v #> '{changes,place_after}' = 'null'::jsonb);
  v := public.transfer_inventory_item_to_company(smoke.id('NI4'), smoke.id('A'), smoke.id('PA'), null);
  perform smoke.ok('W18b лестница ожила в выбранном Büro со своим номером',
    (v ->> 'is_return')::boolean and (v ->> 'target_id')::uuid = smoke.id('IPS')
    and (select status = 'active' and place_id = smoke.id('PA') and inventory_number = 'AL-130'
           from public.inventory_items where id = smoke.id('IPS')));
end $$;

-- ═══ Вещь: открытая Inventur ════════════════════════════════════════════════
do $$
declare v jsonb;
begin
  perform smoke.as_user('IA');
  perform public.inventory_start_count(smoke.id('B'), 'Keller', 'stichtag', null, array[smoke.id('PB2')], true, '');
  v := public.inventory_transfer_preview(smoke.id('IP3'), smoke.id('B'), smoke.id('PB2'), null);
  perform smoke.ok('W12 Inventur в месте получателя — count_open', v -> 'blockers' = '["count_open"]'::jsonb);
  perform smoke.expect('W12a передача в считаемое место', 'count_open',
    $q$select public.transfer_inventory_item_to_company(smoke.id('IP3'), smoke.id('B'), smoke.id('PB2'), null)$q$);
  v := public.inventory_transfer_preview(smoke.id('IP3'), smoke.id('B'), smoke.id('PB'), null);
  perform smoke.ok('W12b место вне рамки пересчёта — можно', v -> 'blockers' = '[]'::jsonb);

  perform public.inventory_start_count(smoke.id('A'), 'Büro', 'stichtag', null, array[smoke.id('PA')], true, '');
  v := public.inventory_transfer_preview(smoke.id('IP3'), smoke.id('B'), smoke.id('PB'), null);
  perform smoke.ok('W12c Inventur в месте отправителя — count_open', v -> 'blockers' = '["count_open"]'::jsonb);
  -- Слепой счёт: у вещи по количеству в открытой Inventur остатков в превью нет.
  v := public.inventory_transfer_preview(smoke.id('IS1'), smoke.id('B'), smoke.id('PB'), 2);
  perform smoke.ok('W12f количественная в Inventur — count_open, остатков в превью нет',
    v -> 'blockers' ? 'count_open'
    and v #> '{changes,quantity_after_source}' = 'null'::jsonb
    and v #> '{changes,quantity_after_target}' = 'null'::jsonb);

  -- Связка разорвана: превью называет причину, данных Beta не отдаёт, передача отказывает.
  perform smoke.as_user('OA');
  perform public.dissolve_company_link(smoke.id('LI'));
  perform smoke.as_user('IA');
  v := public.inventory_transfer_preview(smoke.id('IP3'), smoke.id('B'), smoke.id('PB'), null);
  perform smoke.ok('W12d связка разорвана — link_inactive, без данных Beta',
    v -> 'blockers' = '["link_inactive","count_open"]'::jsonb and v -> 'target_org' = 'null'::jsonb
    and v #> '{changes,place_after}' = 'null'::jsonb);
  perform smoke.expect('W12e передача при разорванной связке', 'link_inactive',
    $q$select public.transfer_inventory_item_to_company(smoke.id('IP3'), smoke.id('B'), smoke.id('PB'), null)$q$);
end $$;

-- ═══ Пометка origin = 'transfer' — только функции передачи (238) ════════════
do $$
declare v_insp uuid; v_draft uuid;
begin
  perform smoke.as_user('FA');
  perform smoke.expect('W13 обход с пометкой transfer руками', 'transfer_origin_forbidden',
    $q$insert into public.vehicle_inspections (organization_id, vehicle_id, inspected_on, equipment, inspected_by, origin)
       values (smoke.id('A'), smoke.id('V4'), current_date, '{}', smoke.id('FA'), 'transfer')$q$);
  insert into public.vehicle_inspections (organization_id, vehicle_id, inspected_on, equipment, inspected_by)
  values (smoke.id('A'), smoke.id('V4'), current_date, '{}', smoke.id('FA'))
  returning id into v_insp;
  perform smoke.put('INSP', v_insp);
  perform smoke.expect('W13a обход: пометку transfer не поставить правкой', 'transfer_origin_forbidden',
    $q$update public.vehicle_inspections set origin = 'transfer' where id = smoke.id('INSP')$q$);
  perform smoke.expect('W13b осмотр повреждений с пометкой transfer руками', 'transfer_origin_forbidden',
    $q$insert into public.vehicle_damage_inspections (organization_id, vehicle_id, created_by, status, origin)
       values (smoke.id('A'), smoke.id('V4'), smoke.id('FA'), 'draft', 'transfer')$q$);
  select id into v_draft from public.vehicle_damage_inspections
   where vehicle_id = smoke.id('V6') and status = 'draft' limit 1;
  perform smoke.put('DRAFT', v_draft);
  perform smoke.expect('W13c черновик осмотра: пометку transfer не поставить правкой', 'transfer_origin_forbidden',
    $q$update public.vehicle_damage_inspections set origin = 'transfer' where id = smoke.id('DRAFT')$q$);
end $$;

reset role;

-- Служебная роль (сервер) тоже не ставит пометку: только definer-функции передачи.
grant usage on schema smoke to service_role;
grant execute on all functions in schema smoke to service_role;
set local role service_role;
do $$
begin
  perform smoke.expect('W13d служебная роль: обход с пометкой transfer', 'transfer_origin_forbidden',
    $q$insert into public.vehicle_inspections (organization_id, vehicle_id, inspected_on, equipment, origin)
       values (smoke.id('A'), smoke.id('V4'), current_date, '{}', 'transfer')$q$);
  -- «Как мяч» (решение Z) держит и служебный ключ: машина и вещь.
  perform smoke.expect('W13e служебная роль: «вернуть в парк» переданную машину', 'transferred_record_locked:Beta GmbH',
    $q$update public.vehicles set is_archived = false where id = smoke.id('V1')$q$);
  perform set_config('kepwise.inventory_rpc', 'on', true);
  perform smoke.expect('W13f служебная роль: оживить переданную вещь мимо функции', 'transferred_record_locked:Alpha GmbH',
    $q$update public.inventory_items set status = 'active', disposal_reason = null, disposed_on = null
        where id = smoke.id('NI1')$q$);
  perform set_config('kepwise.inventory_rpc', '', true);
  perform smoke.expect('W13g служебная роль: удалить переданную вещь', 'transferred_record_locked:Alpha GmbH',
    $q$delete from public.inventory_items where id = smoke.id('NI1')$q$);
end $$;
reset role;

-- Удаление фирмы целиком (платформа, delete_organization_cascade) уносит и запертые
-- записи: страж пускает флаг kepwise.org_delete. Проверка — в подтранзакции, Fremd
-- возвращается откатом.
do $$
begin
  begin
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    perform public.delete_organization_cascade(smoke.id('F'));
    perform smoke.ok('W13h удаление фирмы уносит запертую машину Fremd',
      not exists (select 1 from public.vehicles where id = smoke.id('NF')));
    raise exception 'smoke_rollback';
  exception when others then
    if sqlerrm <> 'smoke_rollback' then
      raise;
    end if;
  end;
  perform smoke.ok('W13i после отката Fremd и её машина на месте',
    exists (select 1 from public.vehicles where id = smoke.id('NF')));
end $$;

-- Витрина ассистента: перенесённая строка видна с пометкой — у машины, только что
-- пришедшей в Beta, это единственный срок огнетушителя; обычный обход — 'inspection'.
do $$
begin
  perform smoke.as_user('OB');
  perform set_config('kepwise.ai_org', smoke.id('B')::text, true);
  perform smoke.ok('W14 в Beta есть перенесённая строка обхода',
    (select count(*) from public.vehicle_inspections
      where vehicle_id = smoke.id('NB') and origin = 'transfer') >= 1);
  perform smoke.ok('W14a ai.inspections показывает её с пометкой и сроком огнетушителя',
    (select count(*) from ai.inspections
      where plate_number = 'B-AL 101' and origin = 'transfer' and fire_extinguisher_due = '2027-05-31') >= 1
    and (select count(*) from ai.inspections where plate_number = 'B-AL 101' and origin <> 'transfer') = 0);
  -- Положительный контроль: обычный обход Alpha (W13) — с пометкой 'inspection'.
  perform smoke.as_user('OA');
  perform set_config('kepwise.ai_org', smoke.id('A')::text, true);
  perform smoke.ok('W14b обычный обход в витрине — origin = inspection',
    (select count(*) from ai.inspections where plate_number = 'B-AL 104' and origin = 'inspection') >= 1
    and (select count(*) from ai.inspections where plate_number = 'B-AL 104' and origin = 'transfer') = 0);
end $$;

rollback;

\pset tuples_only on
\pset format unaligned
select 'LINKED SMOKE OK';
