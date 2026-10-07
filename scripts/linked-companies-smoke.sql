-- Смоук «Связанных фирм» (миграции 236–238) на живой базе.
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
    (smoke.id('A'), smoke.id('DI1'), 'driver', 'Dieter Fahrer', 'sig/d.png'),
    (smoke.id('A'), smoke.id('DI1'), 'inspector', 'Olga Alpha', 'sig/i.png');
  insert into public.vehicle_damage_marks (id, organization_id, inspection_id, view, zone_id, label, damage_type, mark_kind, points, photo_url) values
    (smoke.id('MK1'), smoke.id('A'), smoke.id('DI1'), 'left', 'door_front', 'Delle Fahrertür', 'dent', 'point', '[{"x":0.4,"y":0.5}]', 'A/photo1.jpg'),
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
  perform smoke.ok('V2 превью: незакрытые дела — каждое своим кодом',
    v -> 'blockers' = '["open_repairs","unsigned_damage","open_tasks"]'::jsonb);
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
    not (public.vehicle_transfer_preview(smoke.id('NB'), smoke.id('F')) -> 'blockers') ? 'unsigned_damage');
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

reset role;

-- ═══ Машина: журнал append-only и для служебной роли ════════════════════════
do $$
begin
  perform smoke.expect('V12 служебная роль журнал не правит', 'company_transfers_append_only',
    $q$update public.company_transfers set target_name = 'X' where source_id = smoke.id('V1')$q$);
  perform smoke.expect('V12a служебная роль журнал не удаляет', 'company_transfers_append_only',
    $q$delete from public.company_transfers where source_id = smoke.id('V1')$q$);
end $$;

rollback;

\pset tuples_only on
\pset format unaligned
select 'LINKED SMOKE OK';
