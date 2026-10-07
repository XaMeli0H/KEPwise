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
-- scripts/inventory-smoke.sql. Разделы передачи машины и вещи (237/238)
-- дописываются ниже раздела «связка».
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

rollback;

\pset tuples_only on
\pset format unaligned
select 'LINKED SMOKE OK';
