-- Смоук Warenschaden / UHB (миграция 267): бэкфилл ожидаемых требований из жалоб «потеряна»,
-- одно ожидаемое на жалобу, ключ Schaden-Nr., пути файлов своей организации, лента
-- append-only с отменой, страж смены организации, посылки и лента за требованием, история
-- (audit_entity_events), перевод водителя с требованиями, витрина ассистента, файлы в бакете.
--
-- Запуск (локальный стек):
--   docker exec -i supabase_db_kepwise psql -U postgres -d postgres -v ON_ERROR_STOP=1 < scripts/warenschaden-smoke.sql
-- Последняя строка вывода — `WARENSCHADEN SMOKE OK`. Любая неудача — исключение
-- `SMOKE FAIL [метка]: …` и остановка.
--
-- Скрипт самодостаточен: всё внутри begin … rollback, база после прогона прежняя.
-- Пользователь имитируется как в scripts/complaints-smoke.sql:
-- `set local role authenticated` + `request.jwt.claims`.
--
-- Сцена:
--   WS Smoke (головная) + депо WS Nord и WS Süd; чужая фирма WS Fremd.
--   C — Clara Claims: «Рекламации: изменять» в Nord и Süd;
--   X — Xaver Fremd: «Рекламации: изменять» в WS Fremd;
--   O — Otto Ohne: участник Nord без claims («Автопарк: смотреть»);
--   A — Anna Admin: владелец головной (перевод сотрудника — админ компании).
--   D1 — Dora Driver, водитель Nord; FE — Fiona Fremd, сотрудница чужой фирмы.
--
-- Секции: backfill_expected_from_lost, expected_unique_per_complaint,
-- claim_key_unique_ignores_spaces, paths_own_org, comments_append_only,
-- refs_same_company, created_at_stamped, comments_only_cancel, org_change_guard,
-- children_follow_claim, audit_warenschaden_branch,
-- move_keeps_conflicting_key, ai_warenschaden_claims_only, storage_claims_only, schema_267;
-- 268: client_id_ignored, immutable_columns, split_actor, client_insert_stamped, status_rules,
-- delete_via_action_only, month_entered_stamped, move_follows_complaint, schema_268;
-- 269: split_guard (решение о долях, вставка без решения, водитель у lost, вина, created_by, срок поиска, законные пути).

\set QUIET on
\set ON_ERROR_STOP on

begin;

-- ═══ Помощники смоука (схема живёт только в этой транзакции) ════════════════
create schema smoke;
grant usage on schema smoke to authenticated, service_role, ai_reader;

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

-- Ожидаемый отказ: SQLSTATE (5 символов) или точный текст SQLERRM.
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

-- Путь файла под организацией по ключу.
create function smoke.path(p_org text, p_rest text) returns text language sql stable as $$
  select smoke.id(p_org)::text || '/' || p_rest;
$$;

grant execute on all functions in schema smoke to authenticated, service_role, ai_reader;

-- ═══ Сцена (postgres) ═══════════════════════════════════════════════════════
select smoke.put('C',  'a2670000-0000-4000-8000-000000000001'),
       smoke.put('X',  'a2670000-0000-4000-8000-000000000002'),
       smoke.put('O',  'a2670000-0000-4000-8000-000000000003'),
       smoke.put('A',  'a2670000-0000-4000-8000-000000000004'),
       smoke.put('H',  'b2670000-0000-4000-8000-000000000001'),
       smoke.put('HN', 'b2670000-0000-4000-8000-000000000002'),
       smoke.put('HS', 'b2670000-0000-4000-8000-000000000003'),
       smoke.put('FR', 'b2670000-0000-4000-8000-000000000004'),
       smoke.put('D1', 'c2670000-0000-4000-8000-000000000001'),
       smoke.put('FE', 'c2670000-0000-4000-8000-000000000002'),
       -- жалобы
       smoke.put('KL', 'd2670000-0000-4000-8000-000000000001'),
       smoke.put('KO', 'd2670000-0000-4000-8000-000000000002'),
       smoke.put('KF', 'd2670000-0000-4000-8000-000000000003'),
       smoke.put('KK', 'd2670000-0000-4000-8000-000000000004'),
       smoke.put('KH', 'd2670000-0000-4000-8000-000000000005'),
       smoke.put('WK', 'e2670000-0000-4000-8000-000000000006'),
       -- требования
       smoke.put('W1', 'e2670000-0000-4000-8000-000000000001'),
       smoke.put('WM1', 'e2670000-0000-4000-8000-000000000002'),
       smoke.put('WM2', 'e2670000-0000-4000-8000-000000000003'),
       smoke.put('WH', 'e2670000-0000-4000-8000-000000000004'),
       smoke.put('WC', 'e2670000-0000-4000-8000-000000000005'),
       smoke.put('PM2', 'f2670000-0000-4000-8000-000000000001'),
       smoke.put('P1', 'f2670000-0000-4000-8000-000000000002'),
       smoke.put('M1', 'f2670000-0000-4000-8000-000000000003') \g /dev/null

do $$
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values
    (smoke.id('C'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-c@warenschaden.test', '{"full_name":"Clara Claims"}', now(), now()),
    (smoke.id('X'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-x@warenschaden.test', '{"full_name":"Xaver Fremd"}', now(), now()),
    (smoke.id('O'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-o@warenschaden.test', '{"full_name":"Otto Ohne"}', now(), now()),
    (smoke.id('A'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-a@warenschaden.test', '{"full_name":"Anna Admin"}', now(), now());

  insert into public.organizations (id, name, location_name) values
    (smoke.id('H'),  'WS Smoke', 'Zentrale'),
    (smoke.id('FR'), 'WS Fremd', null);
  insert into public.organizations (id, name, parent_id) values
    (smoke.id('HN'), 'WS Nord', smoke.id('H')),
    (smoke.id('HS'), 'WS Süd',  smoke.id('H'));

  insert into public.organization_members (organization_id, user_id, is_owner, module_access) values
    (smoke.id('HN'), smoke.id('C'), false, '{"claims":"edit"}'),
    (smoke.id('HS'), smoke.id('C'), false, '{"claims":"edit"}'),
    (smoke.id('FR'), smoke.id('X'), false, '{"claims":"edit"}'),
    (smoke.id('HN'), smoke.id('O'), false, '{"fleet":"view"}'),
    (smoke.id('H'),  smoke.id('A'), true,  '{}');

  insert into public.employees (id, organization_id, full_name, job_role, is_active) values
    (smoke.id('D1'), smoke.id('HN'), 'Dora Driver', 'driver', true),
    (smoke.id('FE'), smoke.id('FR'), 'Fiona Fremd', 'driver', true);
  -- KF — жалоба чужой фирмы (для стража ссылок).
  insert into public.complaints (id, organization_id, occurred_on, kind, status, description, recorded_by)
    values (smoke.id('KF'), smoke.id('FR'), current_date - 5, 'damage', 'lost', 'KF', smoke.id('X'));
end $$;

-- ═══ backfill_expected_from_lost ════════════════════════════════════════════
-- KL — жалоба «потеряна» с дополнительной посылкой; KO — открытая (ей требование не нужно).
do $$
declare v_n integer;
begin
  insert into public.complaints
    (id, organization_id, occurred_on, kind, status, description, recorded_by, driver_id, parcel_number, client_tour_no)
  values
    (smoke.id('KL'), smoke.id('HN'), current_date - 20, 'not_received', 'lost', 'KL', smoke.id('C'), smoke.id('D1'), '1234 5678 9012', '207'),
    (smoke.id('KO'), smoke.id('HN'), current_date - 20, 'not_received', 'open', 'KO', smoke.id('C'), null,           '55566677788', '');
  insert into public.complaint_parcels (organization_id, complaint_id, parcel_number)
    values (smoke.id('HN'), smoke.id('KL'), '99988877766');

  v_n := public.warenschaden_backfill(array[smoke.id('KL'), smoke.id('KO')]);
  perform smoke.ok('backfill_expected_from_lost: одна запись — только у жалобы «потеряна»', v_n = 1);
  perform smoke.ok('backfill_expected_from_lost: expected / lost, снимок тура, водитель из жалобы',
    (select count(*) = 1 from public.warenschaden_claims w
      where w.complaint_id = smoke.id('KL') and w.organization_id = smoke.id('HN')
        and w.status = 'expected' and w.kind = 'lost'
        and w.client_tour_no = '207' and w.driver_id = smoke.id('D1') and w.driver_source = 'complaint'
        and w.parcel_base = '12345678901'
        and w.received_on is null and w.amount_eur is null));
  perform smoke.ok('backfill_expected_from_lost: часы срока идут с запуска (created_at = status_changed_at = now())',
    (select created_at = now() and status_changed_at = now()
       from public.warenschaden_claims where complaint_id = smoke.id('KL')));
  perform smoke.ok('backfill_expected_from_lost: дополнительная посылка жалобы скопирована',
    (select count(*) = 1 from public.warenschaden_parcels p
       join public.warenschaden_claims w on w.id = p.claim_id
      where w.complaint_id = smoke.id('KL') and p.parcel_base = '99988877766'
        and p.organization_id = smoke.id('HN')));
  perform smoke.ok('backfill_expected_from_lost: открытой жалобе требования нет',
    (select count(*) = 0 from public.warenschaden_claims where complaint_id = smoke.id('KO')));
  v_n := public.warenschaden_backfill(array[smoke.id('KL'), smoke.id('KO')]);
  perform smoke.ok('backfill_expected_from_lost: повторный запуск ничего не дублирует', v_n = 0);
end $$;

-- ═══ expected_unique_per_complaint ══════════════════════════════════════════
set local role authenticated;
do $$
declare v_w1 uuid;
begin
  perform smoke.as_user('C');
  perform smoke.ok('expected_unique_per_complaint: claims видит ожидаемое требование',
    (select count(*) = 1 from public.warenschaden_claims where complaint_id = smoke.id('KL')));
  perform smoke.expect('expected_unique_per_complaint: второе expected той же жалобы', '23505',
    $q$insert into public.warenschaden_claims (organization_id, complaint_id, parcel_number, status, kind)
       values (smoke.id('HN'), smoke.id('KL'), '12345678901', 'expected', 'lost')$q$);
  -- Пришедшая бумага (Mahnung) к той же жалобе — не expected, unique не мешает.
  -- id из запроса база заменяет своим (268) — берём выданный из returning.
  insert into public.warenschaden_claims (id, organization_id, complaint_id, parcel_number, status, kind, received_on)
  values (smoke.id('W1'), smoke.id('HN'), smoke.id('KL'), '12345678901', 'open', 'lost', current_date)
  returning id into v_w1;
  perform smoke.ok('client_id_ignored: id из запроса клиента заменён базой', v_w1 <> smoke.id('W1'));
  perform smoke.put('W1', v_w1);
  perform smoke.ok('expected_unique_per_complaint: open к той же жалобе — можно; created_by = автор',
    (select created_by = smoke.id('C') from public.warenschaden_claims where id = smoke.id('W1')));

  -- ═══ claim_key_unique_ignores_spaces ═══
  insert into public.warenschaden_claims (organization_id, parcel_number, status, client_claim_no)
    values (smoke.id('HN'), '11122233344', 'open', 'DE 160 4711');
  perform smoke.expect('claim_key_unique_ignores_spaces: тот же номер без пробелов и в нижнем регистре', '23505',
    $q$insert into public.warenschaden_claims (organization_id, parcel_number, status, client_claim_no)
       values (smoke.id('HN'), '11122233355', 'open', 'de1604711')$q$);
  insert into public.warenschaden_claims (organization_id, parcel_number, status, client_claim_no)
    values (smoke.id('HS'), '11122233344', 'open', 'de1604711');
  insert into public.warenschaden_claims (organization_id, parcel_number, status, client_claim_no)
    values (smoke.id('HN'), '11122233366', 'open', ''),
           (smoke.id('HN'), '11122233377', 'open', '   ');
  perform smoke.ok('claim_key_unique_ignores_spaces: другое депо — можно; пустые номера не сталкиваются (ключ NULL)',
    (select count(*) = 1 from public.warenschaden_claims where organization_id = smoke.id('HS') and client_claim_key = 'DE1604711')
    and (select count(*) = 2 from public.warenschaden_claims
          where organization_id = smoke.id('HN') and client_claim_no is not null and client_claim_key is null));
  perform smoke.expect('claim_key_unique_ignores_spaces: неизвестный статус — отказ CHECK', '23514',
    $q$insert into public.warenschaden_claims (organization_id, parcel_number, status) values (smoke.id('HN'), '1', 'closed')$q$);
  perform smoke.expect('claim_key_unique_ignores_spaces: отрицательная сумма — отказ CHECK', '23514',
    $q$insert into public.warenschaden_claims (organization_id, parcel_number, status, amount_eur) values (smoke.id('HN'), '1', 'open', -1)$q$);
  perform smoke.expect('claim_key_unique_ignores_spaces: метки файлов не объектом — отказ CHECK', '23514',
    $q$insert into public.warenschaden_claims (organization_id, parcel_number, status, source_file_kinds) values (smoke.id('HN'), '1', 'open', '[]')$q$);
  perform smoke.expect('claim_key_unique_ignores_spaces: месяц не с первого числа — отказ CHECK', '23514',
    $q$insert into public.warenschaden_months (organization_id, month, company_paid_eur) values (smoke.id('HN'), '2026-09-15', 10)$q$);
end $$;

-- ═══ paths_own_org ══════════════════════════════════════════════════════════
do $$
begin
  perform smoke.as_user('C');
  perform smoke.expect('paths_own_org: бумага под чужой организацией', 'warenschaden_path_foreign',
    format($q$insert into public.warenschaden_claims (organization_id, parcel_number, status, source_file_paths)
              values (%L, '1', 'open', array[%L])$q$, smoke.id('HN'), smoke.path('FR', 'warenschaden/x.pdf')));
  perform smoke.expect('paths_own_org: бумага в папке жалоб', 'warenschaden_path_foreign',
    format($q$insert into public.warenschaden_claims (organization_id, parcel_number, status, source_file_paths)
              values (%L, '1', 'open', array[%L])$q$, smoke.id('HN'), smoke.path('HN', 'complaints/x.pdf')));
  perform smoke.expect('paths_own_org: сегмент «..»', 'warenschaden_path_foreign',
    format($q$insert into public.warenschaden_claims (organization_id, parcel_number, status, source_file_paths)
              values (%L, '1', 'open', array[%L])$q$, smoke.id('HN'), smoke.path('HN', 'warenschaden/../employee-docs/x.pdf')));
  update public.warenschaden_claims
     set source_file_paths = array[smoke.path('HN', 'warenschaden/uhb.pdf')],
         source_file_kinds = jsonb_build_object(smoke.path('HN', 'warenschaden/uhb.pdf'), 'uhb')
   where id = smoke.id('W1');
  perform smoke.expect('paths_own_org: подпись клиента (proof) чужой организации', 'warenschaden_path_foreign',
    format($q$update public.warenschaden_claims set proof_file_paths = array[%L] where id = %L$q$,
           smoke.path('HS', 'warenschaden/proof.jpg'), smoke.id('W1')));
  perform smoke.expect('paths_own_org: лист «кто погасил» (split) чужой организации', 'warenschaden_path_foreign',
    format($q$update public.warenschaden_claims set split_file_paths = array[%L] where id = %L$q$,
           smoke.path('FR', 'warenschaden/split.pdf'), smoke.id('W1')));
  update public.warenschaden_claims
     -- 269: лист долей бывает только у «Потеряно» — свой путь листа проверяет секция 269.
     set proof_file_paths = array[smoke.path('HN', 'warenschaden/proof.jpg')]
   where id = smoke.id('W1');
  perform smoke.ok('paths_own_org: свои пути бумаги и подписи проходят',
    (select cardinality(source_file_paths) = 1 and cardinality(proof_file_paths) = 1
       from public.warenschaden_claims where id = smoke.id('W1')));

  perform smoke.expect('paths_own_org: скан месяца чужой организации', 'warenschaden_path_foreign',
    format($q$insert into public.warenschaden_months (organization_id, month, company_paid_eur, file_paths)
              values (%L, '2026-09-01', 74.99, array[%L])$q$, smoke.id('HN'), smoke.path('HS', 'warenschaden/m.pdf')));
  insert into public.warenschaden_months (id, organization_id, month, company_paid_eur, file_paths)
    values (smoke.id('M1'), smoke.id('HN'), '2026-09-01', 74.99, array[smoke.path('HN', 'warenschaden/m.pdf')]);
  perform smoke.expect('paths_own_org: месяц — добавить чужой путь при правке', 'warenschaden_path_foreign',
    format($q$update public.warenschaden_months set file_paths = file_paths || %L::text where id = %L$q$,
           smoke.path('FR', 'warenschaden/m2.pdf'), smoke.id('M1')));
  perform smoke.expect('paths_own_org: второй итог того же месяца', '23505',
    $q$insert into public.warenschaden_months (organization_id, month, company_paid_eur) values (smoke.id('HN'), '2026-09-01', 1)$q$);
  perform smoke.ok('paths_own_org: entered_by = автор итога месяца',
    (select entered_by = smoke.id('C') from public.warenschaden_months where id = smoke.id('M1')));

  perform smoke.expect('paths_own_org: файл ленты чужой организации', 'warenschaden_path_foreign',
    format($q$insert into public.warenschaden_comments (organization_id, claim_id, body, file_paths)
              values (%L, %L, 'x', array[%L])$q$, smoke.id('HN'), smoke.id('W1'), smoke.path('HS', 'warenschaden/c.jpg')));
  insert into public.warenschaden_comments (organization_id, claim_id, body, file_paths)
    values (smoke.id('HN'), smoke.id('W1'), 'Kunde angerufen', array[smoke.path('HN', 'warenschaden/c.jpg')]);
  insert into public.warenschaden_parcels (id, organization_id, claim_id, parcel_number)
    values (smoke.id('P1'), smoke.id('HN'), smoke.id('W1'), '22233344455');
  perform smoke.ok('paths_own_org: комментарий и посылка записаны, автор — из сессии',
    (select count(*) = 1 from public.warenschaden_comments where claim_id = smoke.id('W1') and author_id = smoke.id('C'))
    and (select count(*) = 1 from public.warenschaden_parcels where claim_id = smoke.id('W1')));
end $$;

-- ═══ refs_same_company / created_at_stamped ═════════════════════════════════
do $$
begin
  perform smoke.as_user('C');
  perform smoke.expect('refs_same_company: водитель чужой фирмы в новом требовании', 'warenschaden_driver_foreign',
    $q$insert into public.warenschaden_claims (organization_id, parcel_number, status, driver_id)
       values (smoke.id('HN'), '1', 'open', smoke.id('FE'))$q$);
  perform smoke.expect('refs_same_company: жалоба чужой фирмы в новом требовании', 'warenschaden_complaint_foreign',
    $q$insert into public.warenschaden_claims (organization_id, parcel_number, status, complaint_id)
       values (smoke.id('HN'), '1', 'open', smoke.id('KF'))$q$);
  perform smoke.expect('refs_same_company: смена водителя на чужого', 'warenschaden_driver_foreign',
    $q$update public.warenschaden_claims set driver_id = smoke.id('FE') where id = smoke.id('W1')$q$);
  perform smoke.expect('refs_same_company: смена жалобы на чужую', 'warenschaden_complaint_foreign',
    $q$update public.warenschaden_claims set complaint_id = smoke.id('KF') where id = smoke.id('W1')$q$);
  update public.warenschaden_claims set driver_id = smoke.id('D1') where id = smoke.id('W1');
  perform smoke.ok('refs_same_company: свой водитель — можно',
    (select driver_id = smoke.id('D1') from public.warenschaden_claims where id = smoke.id('W1')));
  update public.warenschaden_claims set driver_id = null where id = smoke.id('W1');

  insert into public.warenschaden_claims (organization_id, parcel_number, status, created_at, status_changed_at)
    values (smoke.id('HN'), '40000000001', 'expected', now() - interval '400 days', now() - interval '400 days');
  perform smoke.ok('created_at_stamped: клиент не задаёт created_at задним числом (часы крона)',
    (select created_at = now() and status_changed_at = now()
       from public.warenschaden_claims where parcel_number = '40000000001'));
end $$;

-- ═══ comments_append_only ═══════════════════════════════════════════════════
do $$
begin
  perform smoke.as_user('C');
  perform smoke.expect('comments_append_only: update под authenticated', '42501',
    $q$update public.warenschaden_comments set body = 'y' where claim_id = smoke.id('W1')$q$);
  perform smoke.expect('comments_append_only: delete под authenticated', '42501',
    $q$delete from public.warenschaden_comments where claim_id = smoke.id('W1')$q$);
  perform smoke.expect('comments_append_only: комментарий от чужого имени — отказ RLS',
    'new row violates row-level security policy for table "warenschaden_comments"',
    $q$insert into public.warenschaden_comments (organization_id, claim_id, author_id, body)
       values (smoke.id('HN'), smoke.id('W1'), smoke.id('X'), 'x')$q$);
  perform smoke.expect('comments_append_only: сразу отменённый комментарий — отказ RLS',
    'new row violates row-level security policy for table "warenschaden_comments"',
    $q$insert into public.warenschaden_comments (organization_id, claim_id, author_id, body, removed_at)
       values (smoke.id('HN'), smoke.id('W1'), smoke.id('C'), 'x', now())$q$);
  perform smoke.expect('comments_append_only: пустой комментарий — отказ CHECK', '23514',
    $q$insert into public.warenschaden_comments (organization_id, claim_id, author_id, body)
       values (smoke.id('HN'), smoke.id('W1'), smoke.id('C'), '')$q$);

  perform smoke.as_user('X');
  perform smoke.ok('comments_append_only: чужая фирма не видит ни требований, ни посылок, ни ленты, ни месяцев',
    (select count(*) = 0 from public.warenschaden_claims)
    and (select count(*) = 0 from public.warenschaden_parcels)
    and (select count(*) = 0 from public.warenschaden_comments)
    and (select count(*) = 0 from public.warenschaden_months));
  perform smoke.expect('comments_append_only: чужая фирма не пишет в ленту',
    'new row violates row-level security policy for table "warenschaden_comments"',
    $q$insert into public.warenschaden_comments (organization_id, claim_id, author_id, body)
       values (smoke.id('HN'), smoke.id('W1'), smoke.id('X'), 'x')$q$);
  perform smoke.expect('comments_append_only: чужая фирма не заводит требование в Nord',
    'new row violates row-level security policy for table "warenschaden_claims"',
    $q$insert into public.warenschaden_claims (organization_id, parcel_number, status) values (smoke.id('HN'), '1', 'open')$q$);

  perform smoke.as_user('O');
  perform smoke.ok('comments_append_only: участник без claims не видит ничего',
    (select count(*) = 0 from public.warenschaden_claims)
    and (select count(*) = 0 from public.warenschaden_parcels)
    and (select count(*) = 0 from public.warenschaden_comments)
    and (select count(*) = 0 from public.warenschaden_months));
end $$;

-- ═══ org_change_guard ═══════════════════════════════════════════════════════
-- C состоит в Nord и Süd: политики UPDATE пустили бы, страж 194 — нет.
do $$
begin
  perform smoke.as_user('C');
  perform smoke.expect('org_change_guard: warenschaden_claims в другое депо', 'org_change_forbidden',
    $q$update public.warenschaden_claims set organization_id = smoke.id('HS') where id = smoke.id('W1')$q$);
  perform smoke.expect('org_change_guard: warenschaden_parcels в другое депо', 'org_change_forbidden',
    $q$update public.warenschaden_parcels set organization_id = smoke.id('HS') where id = smoke.id('P1')$q$);
  perform smoke.expect('org_change_guard: warenschaden_months в другое депо', 'org_change_forbidden',
    $q$update public.warenschaden_months set organization_id = smoke.id('HS') where id = smoke.id('M1')$q$);
  perform smoke.expect('grants: UPDATE warenschaden_comments отозван у authenticated (до стража не доходит)', '42501',
    $q$update public.warenschaden_comments set organization_id = smoke.id('HS') where claim_id = smoke.id('W1')$q$);
end $$;

reset role;

-- ═══ children_follow_claim / comments_only_cancel (postgres и service_role) ══
do $$
begin
  perform smoke.ok('org_change_guard: страж висит на всех четырёх таблицах',
    (select count(*) = 4 from pg_trigger
      where tgname = 'zzz_org_change_guard' and not tgisinternal
        and tgrelid in ('public.warenschaden_claims'::regclass, 'public.warenschaden_parcels'::regclass,
                        'public.warenschaden_comments'::regclass, 'public.warenschaden_months'::regclass)));
  -- Переезд требования definer-функцией (postgres) тянет посылки и ленту составным FK.
  update public.warenschaden_claims set organization_id = smoke.id('HS') where id = smoke.id('W1');
  perform smoke.ok('children_follow_claim: посылки и лента переехали вместе с требованием',
    (select organization_id = smoke.id('HS') from public.warenschaden_parcels where id = smoke.id('P1'))
    and (select bool_and(organization_id = smoke.id('HS')) from public.warenschaden_comments where claim_id = smoke.id('W1')));
  -- Бумаги переехавшего требования лежат под прежним депо: убрать старую и добавить свою
  -- можно, внести ещё один путь прежнего депо — нет.
  perform smoke.expect('children_follow_claim: у переехавшего новый путь прежнего депо — отказ', 'warenschaden_path_foreign',
    format($q$update public.warenschaden_claims set source_file_paths = source_file_paths || %L::text where id = %L$q$,
           smoke.path('HN', 'warenschaden/z.pdf'), smoke.id('W1')));
  update public.warenschaden_claims
     set source_file_paths = array[smoke.path('HS', 'warenschaden/y.pdf')], proof_file_paths = '{}'
   where id = smoke.id('W1');
  perform smoke.ok('children_follow_claim: старая бумага убирается, своя добавляется',
    (select source_file_paths = array[smoke.path('HS', 'warenschaden/y.pdf')] and proof_file_paths = '{}'
       from public.warenschaden_claims where id = smoke.id('W1')));

  -- ═══ comments_only_cancel ═══
  perform smoke.expect('comments_only_cancel: postgres правит текст живого комментария', 'warenschaden_comment_append_only',
    $q$update public.warenschaden_comments set body = 'переписано' where claim_id = smoke.id('W1')$q$);
  perform smoke.expect('comments_only_cancel: отмена без очистки текста', 'warenschaden_comment_append_only',
    $q$update public.warenschaden_comments set removed_at = now(), removed_by = smoke.id('C') where claim_id = smoke.id('W1')$q$);
  perform smoke.expect('comments_only_cancel: отмена без removed_by', 'warenschaden_comment_append_only',
    $q$update public.warenschaden_comments set removed_at = now(), body = '', file_paths = '{}' where claim_id = smoke.id('W1')$q$);
  set local role service_role;
  perform smoke.expect('comments_only_cancel: service_role правит текст живого комментария', 'warenschaden_comment_append_only',
    $q$update public.warenschaden_comments set body = 'переписано' where claim_id = smoke.id('W1')$q$);
  update public.warenschaden_comments
     set removed_at = now(), removed_by = smoke.id('C'), body = '', file_paths = '{}'
   where claim_id = smoke.id('W1');
  perform smoke.ok('comments_only_cancel: отмена служебным ключом проходит',
    (select bool_and(removed_at is not null and body = '' and file_paths = '{}')
       from public.warenschaden_comments where claim_id = smoke.id('W1')));
  perform smoke.expect('comments_only_cancel: снять отмену нельзя', 'warenschaden_comment_append_only',
    $q$update public.warenschaden_comments set removed_at = null, removed_by = null where claim_id = smoke.id('W1')$q$);
  perform smoke.expect('comments_only_cancel: отменённому вернуть текст нельзя', 'warenschaden_comment_append_only',
    $q$update public.warenschaden_comments set body = 'снова' where claim_id = smoke.id('W1')$q$);
  reset role;
  update public.warenschaden_comments set author_id = null, removed_by = null where claim_id = smoke.id('W1');
  perform smoke.ok('comments_only_cancel: ссылки на удалённый аккаунт обнуляются',
    (select bool_and(author_id is null and removed_by is null) from public.warenschaden_comments where claim_id = smoke.id('W1')));
end $$;

-- Удаление требования уносит посылки и ленту (on delete cascade составного FK).
do $$
declare v_id uuid := 'e2670000-0000-4000-8000-0000000000aa';
begin
  insert into public.warenschaden_claims (id, organization_id, parcel_number, status) values (v_id, smoke.id('HN'), '1', 'open');
  insert into public.warenschaden_parcels (organization_id, claim_id, parcel_number) values (smoke.id('HN'), v_id, '2');
  insert into public.warenschaden_comments (organization_id, claim_id, author_id, body) values (smoke.id('HN'), v_id, smoke.id('C'), 'x');
  delete from public.warenschaden_claims where id = v_id;
  perform smoke.ok('children_follow_claim: удалённое требование не оставляет посылок и ленты',
    (select count(*) = 0 from public.warenschaden_parcels where claim_id = v_id)
    and (select count(*) = 0 from public.warenschaden_comments where claim_id = v_id));
  -- Удалённая жалоба: требование остаётся, ссылка пустеет (бумага — факт).
  delete from public.complaints where id = smoke.id('KO');
  insert into public.warenschaden_claims (id, organization_id, complaint_id, parcel_number, status)
    values (v_id, smoke.id('HN'), smoke.id('KL'), '1', 'found');
  delete from public.complaints where id = smoke.id('KL');
  perform smoke.ok('children_follow_claim: удаление жалобы не удаляет требований, complaint_id → null',
    (select count(*) = 3 from public.warenschaden_claims
      where id in (v_id, smoke.id('W1')) or (organization_id = smoke.id('HN') and status = 'expected' and parcel_base = '12345678901'))
    and (select count(*) = 0 from public.warenschaden_claims where complaint_id = smoke.id('KL')));
  delete from public.warenschaden_claims where id = v_id;
end $$;

-- ═══ audit_warenschaden_branch ══════════════════════════════════════════════
-- WM1 лежит в Nord; одно событие в Nord, одно — в Süd (требование там было до переезда).
do $$
begin
  insert into public.warenschaden_claims (id, organization_id, parcel_number, status, driver_id, client_claim_no, received_on) values
    (smoke.id('WM1'), smoke.id('HN'), '30000000001', 'open', smoke.id('D1'), 'KEP K1', current_date),
    (smoke.id('WM2'), smoke.id('HN'), '30000000002', 'open', smoke.id('D1'), 'KEP K2', current_date),
    (smoke.id('WC'),  smoke.id('HN'), '30000000003', 'lost', smoke.id('D1'), 'KEP K3', current_date),
    (smoke.id('WH'),  smoke.id('HS'), '30000000004', 'open', null,           'kep k1', current_date);
  -- KK остаётся в Nord при переводе (задача заказчика уже есть в Süd) — его требование WK тоже.
  insert into public.complaints (id, organization_id, occurred_on, kind, status, description, recorded_by, driver_id, client_task_no) values
    (smoke.id('KK'), smoke.id('HN'), current_date - 5, 'damage', 'lost', 'KK', smoke.id('C'), smoke.id('D1'), 'T 267'),
    (smoke.id('KH'), smoke.id('HS'), current_date - 5, 'damage', 'open', 'KH', smoke.id('C'), null,           't267');
  insert into public.warenschaden_claims (id, organization_id, parcel_number, status, driver_id, complaint_id, received_on)
    values (smoke.id('WK'), smoke.id('HN'), '30000000005', 'open', smoke.id('D1'), smoke.id('KK'), current_date);
  insert into public.warenschaden_parcels (id, organization_id, claim_id, parcel_number)
    values (smoke.id('PM2'), smoke.id('HN'), smoke.id('WM2'), '30000000022');
  insert into public.warenschaden_comments (organization_id, claim_id, author_id, body)
    values (smoke.id('HN'), smoke.id('WM2'), smoke.id('C'), 'Ход поиска');
  insert into public.audit_log (organization_id, entity_type, entity_id, action, payload) values
    (smoke.id('HN'), 'warenschaden', smoke.id('WM1'), 'warenschaden_status_changed', '{"from":"expected","to":"open"}'),
    (smoke.id('HS'), 'warenschaden', smoke.id('WM1'), 'warenschaden_created', '{}');
end $$;

set local role authenticated;
do $$
begin
  perform smoke.as_user('C');
  perform smoke.ok('audit_warenschaden_branch: claims без админа читает историю требования, в том числе из другого депо',
    (select count(*) = 2 from public.audit_entity_events(smoke.id('HN'), 'warenschaden', smoke.id('WM1'))));
  perform smoke.expect('audit_warenschaden_branch: требование не этой организации — forbidden', 'forbidden',
    $q$select * from public.audit_entity_events(smoke.id('HS'), 'warenschaden', smoke.id('WM1'))$q$);
  perform smoke.as_user('O');
  perform smoke.expect('audit_warenschaden_branch: без claims — forbidden', 'forbidden',
    $q$select * from public.audit_entity_events(smoke.id('HN'), 'warenschaden', smoke.id('WM1'))$q$);
  perform smoke.as_user('X');
  perform smoke.expect('audit_warenschaden_branch: claims чужой фирмы — forbidden', 'forbidden',
    $q$select * from public.audit_entity_events(smoke.id('HN'), 'warenschaden', smoke.id('WM1'))$q$);
end $$;

-- ═══ move_keeps_conflicting_key ═════════════════════════════════════════════
-- Dora переводится Nord → Süd. Её требования в Nord: ожидаемое из бэкфилла (едет),
-- WM1 «KEP K1» (в Süd уже есть «kep k1» — остаётся), WM2 (едет с посылкой и лентой),
-- WC — закрытое «потеряно» (остаётся там, где считался месяц, п. 8); WK — за жалобой KK,
-- которая остаётся в Nord (задача заказчика уже есть в Süd).
do $$
declare v jsonb;
begin
  perform smoke.as_user('A');
  v := public.move_employee_to_location(smoke.id('D1'), smoke.id('HS'));
  perform smoke.ok('move_keeps_conflicting_key: warenschaden_moved = 2, warenschaden_kept = 2, complaints_kept = 1',
    (v ->> 'warenschaden_moved')::int = 2 and (v ->> 'warenschaden_kept')::int = 2
    and (v ->> 'complaints_kept')::int = 1);
  perform smoke.ok('move_keeps_conflicting_key: прежние ключи ответа на месте',
    v ? 'complaints_moved' and v ? 'complaints_kept' and v ? 'courier_days_removed');
end $$;
reset role;
do $$
begin
  perform smoke.ok('move_keeps_conflicting_key: конфликтное и закрытое остались в Nord, WM2 и ожидаемое переехали',
    (select organization_id = smoke.id('HN') from public.warenschaden_claims where id = smoke.id('WM1'))
    and (select organization_id = smoke.id('HN') from public.warenschaden_claims where id = smoke.id('WC'))
    and (select organization_id = smoke.id('HN') from public.warenschaden_claims where id = smoke.id('WK'))
    and (select organization_id = smoke.id('HS') from public.warenschaden_claims where id = smoke.id('WM2'))
    and (select count(*) = 1 from public.warenschaden_claims
          where organization_id = smoke.id('HS') and status = 'expected' and driver_id = smoke.id('D1')));
  perform smoke.ok('move_keeps_conflicting_key: посылки ожидаемого, посылка и лента WM2 — в Süd',
    (select organization_id = smoke.id('HS') from public.warenschaden_parcels where id = smoke.id('PM2'))
    and (select bool_and(organization_id = smoke.id('HS')) from public.warenschaden_comments where claim_id = smoke.id('WM2'))
    and (select bool_and(p.organization_id = smoke.id('HS')) from public.warenschaden_parcels p
           join public.warenschaden_claims w on w.id = p.claim_id
          where w.status = 'expected' and w.driver_id = smoke.id('D1')));
  perform smoke.ok('move_keeps_conflicting_key: сотрудник переехал',
    (select organization_id = smoke.id('HS') from public.employees where id = smoke.id('D1')));
end $$;

-- ═══ ai_warenschaden_claims_only ════════════════════════════════════════════
-- WC остался в Nord, водитель — уже в Süd (той же компании): имя отдаётся.
-- Без claims витрина закрыта целиком (ai.require_org), а не только имя.
set local role ai_reader;
do $$
begin
  perform smoke.as_user('C');
  perform set_config('kepwise.ai_org', smoke.id('HN')::text, true);
  perform smoke.ok('ai_warenschaden_claims_only: claims видит требование и имя водителя соседнего депо',
    (select driver = 'Dora Driver' and status = 'lost' and client_claim_no = 'KEP K3'
       from ai.warenschaden where parcel_number = '30000000003'));
  perform smoke.ok('ai_warenschaden_claims_only: только своя организация',
    (select count(*) = 0 from ai.warenschaden where parcel_number = '30000000002'));
  perform smoke.as_user('O');
  perform smoke.expect('ai_warenschaden_claims_only: без claims витрина закрыта', 'module_forbidden:claims',
    $q$select * from ai.warenschaden$q$);
end $$;
reset role;
do $$
begin
  -- Строка «до стража»: водитель чужой фирмы (в обход триггеров).
  set local session_replication_role = replica;
  update public.warenschaden_claims set driver_id = smoke.id('FE') where id = smoke.id('WC');
  set local session_replication_role = origin;
end $$;
set local role ai_reader;
do $$
begin
  perform smoke.as_user('C');
  perform set_config('kepwise.ai_org', smoke.id('HN')::text, true);
  perform smoke.ok('ai_warenschaden_claims_only: имя сотрудника чужой фирмы не отдаётся',
    (select driver is null from ai.warenschaden where parcel_number = '30000000003'));
end $$;
reset role;

-- ═══ storage_claims_only ════════════════════════════════════════════════════
select set_config('request.jwt.claims', '', true) \g /dev/null
insert into storage.objects (bucket_id, name) values
  ('documents', smoke.id('HN') || '/warenschaden/smoke-267.pdf'),
  ('documents', smoke.id('HN') || '/vehicle-docs/smoke-267.pdf');
set local role authenticated;
do $$
begin
  perform smoke.as_user('O');
  perform smoke.ok('storage_claims_only: участник без claims бумагу UHB не видит',
    (select count(*) = 0 from storage.objects
      where bucket_id = 'documents' and name = smoke.id('HN') || '/warenschaden/smoke-267.pdf'));
  perform smoke.ok('storage_claims_only: контроль — обычный документ организации ему виден',
    (select count(*) = 1 from storage.objects
      where bucket_id = 'documents' and name = smoke.id('HN') || '/vehicle-docs/smoke-267.pdf'));
  perform smoke.as_user('C');
  perform smoke.ok('storage_claims_only: участник с claims бумагу видит',
    (select count(*) = 1 from storage.objects
      where bucket_id = 'documents' and name = smoke.id('HN') || '/warenschaden/smoke-267.pdf'));
  perform smoke.as_user('X');
  perform smoke.ok('storage_claims_only: claims чужой фирмы бумагу не видит',
    (select count(*) = 0 from storage.objects
      where bucket_id = 'documents' and name = smoke.id('HN') || '/warenschaden/smoke-267.pdf'));
end $$;
reset role;

-- ═══ schema_267 ═════════════════════════════════════════════════════════════
do $$
begin
  perform smoke.ok('schema_267: RLS на всех четырёх таблицах',
    (select count(*) = 4 from pg_class
      where oid in ('public.warenschaden_claims'::regclass, 'public.warenschaden_parcels'::regclass,
                    'public.warenschaden_comments'::regclass, 'public.warenschaden_months'::regclass)
        and relrowsecurity));
  perform smoke.ok('schema_267: anon ничего не пишет; update/delete ленты у authenticated отозваны',
    not has_table_privilege('anon', 'public.warenschaden_claims', 'select')
    and not has_table_privilege('anon', 'public.warenschaden_comments', 'insert')
    and not has_table_privilege('anon', 'public.warenschaden_months', 'insert')
    and not has_table_privilege('authenticated', 'public.warenschaden_comments', 'update')
    and not has_table_privilege('authenticated', 'public.warenschaden_comments', 'delete')
    -- 268: удаление требования — только action служебным ключом.
    and not has_table_privilege('authenticated', 'public.warenschaden_claims', 'delete')
    and has_table_privilege('authenticated', 'public.warenschaden_parcels', 'delete'));
  perform smoke.ok('schema_267: проверка путей и бэкфилл клиенту не выданы',
    not has_function_privilege('authenticated', 'public.warenschaden_paths_ok(uuid,text[])', 'execute')
    and not has_function_privilege('anon', 'public.warenschaden_paths_ok(uuid,text[])', 'execute')
    and not has_function_privilege('authenticated', 'public.warenschaden_backfill(uuid[])', 'execute'));
  perform smoke.ok('schema_267: правила фирмы — колонки с умолчанием и column-grant на UPDATE',
    (select warenschaden_fault_required and warenschaden_expect_days = 60 from public.organizations where id = smoke.id('H'))
    and has_column_privilege('authenticated', 'public.organizations', 'warenschaden_expect_days', 'update')
    and has_column_privilege('authenticated', 'public.organizations', 'warenschaden_fault_required', 'update'));
  perform smoke.expect('schema_267: срок ожидания вне 7…365 — отказ CHECK', '23514',
    $q$update public.organizations set warenschaden_expect_days = 6 where id = smoke.id('H')$q$);
  perform smoke.ok('schema_267: витрина ai.warenschaden — security_barrier',
    (select 'security_barrier=true' = any (reloptions) from pg_class where oid = 'ai.warenschaden'::regclass));
end $$;

-- ═══ 268: усиление — сцена (postgres) ══════════════════════════════════════
-- D2, D3 — водители Nord. R1 — открытое требование D2 на 100,00 €; R2 — ожидаемое.
-- Перевод D3: R3 — за жалобой KD чужого водителя (KD остаётся в Nord), R4 — ожидаемое
-- без жалобы, R5 — за его собственной жалобой KE (KE едет с ним).
select smoke.put('D2', 'c2680000-0000-4000-8000-000000000001'),
       smoke.put('D3', 'c2680000-0000-4000-8000-000000000002'),
       smoke.put('KD', 'd2680000-0000-4000-8000-000000000001'),
       smoke.put('KE', 'd2680000-0000-4000-8000-000000000002'),
       smoke.put('R1', 'e2680000-0000-4000-8000-000000000001'),
       smoke.put('R2', 'e2680000-0000-4000-8000-000000000002'),
       smoke.put('R3', 'e2680000-0000-4000-8000-000000000003'),
       smoke.put('R4', 'e2680000-0000-4000-8000-000000000004'),
       smoke.put('R5', 'e2680000-0000-4000-8000-000000000005'),
       smoke.put('M2', 'f2680000-0000-4000-8000-000000000001') \g /dev/null

do $$
begin
  insert into public.employees (id, organization_id, full_name, job_role, is_active) values
    (smoke.id('D2'), smoke.id('HN'), 'Dieter Zwei', 'driver', true),
    (smoke.id('D3'), smoke.id('HN'), 'Daria Drei', 'driver', true);
  insert into public.complaints (id, organization_id, occurred_on, kind, status, description, recorded_by, driver_id) values
    (smoke.id('KD'), smoke.id('HN'), current_date - 5, 'damage', 'lost', 'KD', smoke.id('C'), smoke.id('D2')),
    (smoke.id('KE'), smoke.id('HN'), current_date - 5, 'damage', 'lost', 'KE', smoke.id('C'), smoke.id('D3'));
  insert into public.warenschaden_claims
    (id, organization_id, parcel_number, status, driver_id, complaint_id, received_on, amount_eur, created_by) values
    (smoke.id('R1'), smoke.id('HN'), '50000000001', 'open',     smoke.id('D2'), null,           current_date, 100, smoke.id('C')),
    (smoke.id('R2'), smoke.id('HN'), '50000000002', 'expected', smoke.id('D2'), null,           null,         null, smoke.id('C')),
    (smoke.id('R3'), smoke.id('HN'), '50000000003', 'open',     smoke.id('D3'), smoke.id('KD'), current_date, 10,   smoke.id('C')),
    (smoke.id('R4'), smoke.id('HN'), '50000000004', 'expected', smoke.id('D3'), null,           null,         null, smoke.id('C')),
    (smoke.id('R5'), smoke.id('HN'), '50000000005', 'open',     smoke.id('D3'), smoke.id('KE'), current_date, 20,   smoke.id('C'));
  insert into public.warenschaden_months (id, organization_id, month, company_paid_eur, entered_by, entered_at)
    values (smoke.id('M2'), smoke.id('HN'), '2026-08-01', 10, smoke.id('X'), now() - interval '30 days');
end $$;

set local role authenticated;

-- ═══ 268: immutable_columns / split_actor / client_insert_stamped ══════════
do $$
declare v_id uuid; v_by uuid;
begin
  perform smoke.as_user('C');
  perform smoke.expect('immutable_columns: id', 'warenschaden_immutable',
    $q$update public.warenschaden_claims set id = gen_random_uuid() where id = smoke.id('R1')$q$);
  perform smoke.expect('immutable_columns: created_at задним числом', 'warenschaden_immutable',
    $q$update public.warenschaden_claims set created_at = now() - interval '1 day' where id = smoke.id('R1')$q$);
  perform smoke.expect('immutable_columns: created_by на другого', 'warenschaden_immutable',
    $q$update public.warenschaden_claims set created_by = smoke.id('A') where id = smoke.id('R1')$q$);
  perform smoke.expect('immutable_columns: смену организации держит страж 194', 'org_change_forbidden',
    $q$update public.warenschaden_claims set organization_id = smoke.id('HS') where id = smoke.id('R1')$q$);
  perform smoke.expect('split_actor: «решил доли» — другой человек', 'warenschaden_split_actor',
    $q$update public.warenschaden_claims set split_decided_by = smoke.id('A') where id = smoke.id('R1')$q$);
  -- 269: своя подпись решения у открытого — тоже нет: решение о долях бывает только у «Потеряно».
  perform smoke.expect('split_actor: подпись решения у открытого требования (269)', 'warenschaden_split_mismatch',
    $q$update public.warenschaden_claims set split_decided_by = smoke.id('C') where id = smoke.id('R1')$q$);

  insert into public.warenschaden_claims (organization_id, parcel_number, status, created_by)
    values (smoke.id('HN'), '50000000009', 'open', smoke.id('A'))
    returning id, created_by into v_id, v_by;
  perform smoke.ok('client_insert_stamped: автор — из сессии, не из запроса', v_by = smoke.id('C'));
  perform smoke.expect('client_insert_stamped: «решил доли» чужим именем при вставке', 'warenschaden_split_actor',
    $q$insert into public.warenschaden_claims (organization_id, parcel_number, status, split_decided_by)
       values (smoke.id('HN'), '50000000010', 'open', smoke.id('A'))$q$);
end $$;

-- ═══ 268: status_rules ══════════════════════════════════════════════════════
do $$
begin
  perform smoke.as_user('C');
  perform smoke.expect('status_rules: вставка сразу закрытым', 'warenschaden_bad_transition',
    $q$insert into public.warenschaden_claims (organization_id, parcel_number, status) values (smoke.id('HN'), '1', 'lost')$q$);
  perform smoke.expect('status_rules: open → expected', 'warenschaden_bad_transition',
    $q$update public.warenschaden_claims set status = 'expected' where id = smoke.id('R1')$q$);
  perform smoke.expect('status_rules: expected → found', 'warenschaden_bad_transition',
    $q$update public.warenschaden_claims set status = 'found', proof_file_paths = array[smoke.path('HN', 'warenschaden/p.jpg')]
       where id = smoke.id('R2')$q$);
  perform smoke.expect('status_rules: «Найдено» без подписи клиента', 'warenschaden_proof_required',
    $q$update public.warenschaden_claims set status = 'found' where id = smoke.id('R1')$q$);
  perform smoke.expect('status_rules: «Отклонено» без причины', 'warenschaden_reason_required',
    $q$update public.warenschaden_claims set status = 'rejected', closing_note = '  ' where id = smoke.id('R1')$q$);
  perform smoke.expect('status_rules: «Потеряно» без долей', 'warenschaden_split_mismatch',
    $q$update public.warenschaden_claims set status = 'lost' where id = smoke.id('R1')$q$);
  perform smoke.expect('status_rules: доли не равны Forderung', 'warenschaden_split_mismatch',
    $q$update public.warenschaden_claims set status = 'lost', company_eur = 50, driver_eur = 40, fault_level = 'light',
       split_decided_by = smoke.id('C') where id = smoke.id('R1')$q$);
  perform smoke.expect('status_rules: доля водителя без водителя', 'warenschaden_no_driver_share',
    $q$update public.warenschaden_claims set status = 'lost', company_eur = 0, driver_eur = 100, driver_id = null,
       fault_level = 'light', split_decided_by = smoke.id('C')
       where id = smoke.id('R1')$q$);
  update public.warenschaden_claims set status = 'lost', company_eur = 60, driver_eur = 40, fault_level = 'light',
         split_decided_by = smoke.id('C'), split_decided_at = now() where id = smoke.id('R1');
  perform smoke.ok('status_rules: open → lost с долями = Forderung — можно',
    (select status = 'lost' from public.warenschaden_claims where id = smoke.id('R1')));
  perform smoke.expect('status_rules: у «Потеряно» сумма без пересчёта долей', 'warenschaden_split_mismatch',
    $q$update public.warenschaden_claims set amount_eur = 120 where id = smoke.id('R1')$q$);
  -- С долями отказ даёт страж 269 (идёт раньше по имени): решение о долях — только у lost.
  perform smoke.expect('status_rules: lost → found напрямую', 'warenschaden_split_mismatch',
    $q$update public.warenschaden_claims set status = 'found', proof_file_paths = array[smoke.path('HN', 'warenschaden/p.jpg')]
       where id = smoke.id('R1')$q$);
  update public.warenschaden_claims set status = 'open', company_eur = null, driver_eur = null, fault_level = null,
         split_decided_by = null, split_decided_at = null where id = smoke.id('R1');
  update public.warenschaden_claims set status = 'found', proof_file_paths = array[smoke.path('HN', 'warenschaden/p.jpg')]
   where id = smoke.id('R1');
  update public.warenschaden_claims set status = 'open', proof_file_paths = '{}' where id = smoke.id('R1');
  perform smoke.expect('status_rules: expected → no_consequence клиентом (это делает крон)', 'warenschaden_bad_transition',
    $q$update public.warenschaden_claims set status = 'no_consequence' where id = smoke.id('R2')$q$);
  set local role service_role;
  update public.warenschaden_claims set status = 'no_consequence' where id = smoke.id('R2');
  set local role authenticated;
  update public.warenschaden_claims set status = 'open', received_on = current_date where id = smoke.id('R2');
  perform smoke.ok('status_rules: lost → open → found → open; (крон) no_consequence → open — по таблице',
    (select status = 'open' from public.warenschaden_claims where id = smoke.id('R1'))
    and (select status = 'open' from public.warenschaden_claims where id = smoke.id('R2')));
end $$;

-- ═══ 268: delete_via_action_only / month_entered_stamped ═══════════════════
do $$
begin
  perform smoke.as_user('C');
  perform smoke.expect('delete_via_action_only: delete требования под authenticated', '42501',
    $q$delete from public.warenschaden_claims where id = smoke.id('R2')$q$);
  perform smoke.expect('delete_via_action_only: delete итога месяца под authenticated', '42501',
    $q$delete from public.warenschaden_months where id = smoke.id('M2')$q$);
  update public.warenschaden_months set note = 'Kontoauszug', entered_by = smoke.id('A'), entered_at = now() - interval '9 days'
   where id = smoke.id('M2');
  perform smoke.ok('month_entered_stamped: автор и время итога месяца — из сессии',
    (select entered_by = smoke.id('C') and entered_at = now() from public.warenschaden_months where id = smoke.id('M2')));
end $$;
reset role;

do $$
begin
  set local role service_role;
  delete from public.warenschaden_claims where id = smoke.id('R2');
  delete from public.warenschaden_months where id = smoke.id('M2');
  reset role;
  perform smoke.ok('delete_via_action_only: служебный ключ удаляет',
    (select count(*) = 0 from public.warenschaden_claims where id = smoke.id('R2'))
    and (select count(*) = 0 from public.warenschaden_months where id = smoke.id('M2')));
end $$;

-- ═══ 268: move_follows_complaint ════════════════════════════════════════════
set local role authenticated;
do $$
declare v jsonb;
begin
  perform smoke.as_user('A');
  v := public.move_employee_to_location(smoke.id('D3'), smoke.id('HS'));
  perform smoke.ok('move_follows_complaint: warenschaden_moved = 2, warenschaden_kept = 1',
    (v ->> 'warenschaden_moved')::int = 2 and (v ->> 'warenschaden_kept')::int = 1);
end $$;
reset role;
do $$
begin
  perform smoke.ok('move_follows_complaint: за чужой жалобой — остаётся; без жалобы и за своей — едут',
    (select organization_id = smoke.id('HN') from public.warenschaden_claims where id = smoke.id('R3'))
    and (select organization_id = smoke.id('HS') from public.warenschaden_claims where id = smoke.id('R4'))
    and (select organization_id = smoke.id('HS') from public.warenschaden_claims where id = smoke.id('R5'))
    and (select organization_id = smoke.id('HS') from public.complaints where id = smoke.id('KE'))
    and (select organization_id = smoke.id('HN') from public.complaints where id = smoke.id('KD')));
  perform smoke.ok('schema_268: триггеры усиления и отзыв delete',
    (select count(*) = 3 from pg_trigger where not tgisinternal and tgname in
      ('warenschaden_claims_immutable', 'warenschaden_claims_status_rules', 'warenschaden_months_stamp_entered'))
    and not has_table_privilege('authenticated', 'public.warenschaden_months', 'delete')
    and (select count(*) = 0 from pg_policies where schemaname = 'public'
          and policyname in ('warenschaden_claims delete', 'warenschaden_months delete')));
end $$;

-- ═══ 269: решение о долях — сцена (postgres) ═══════════════════════════════
-- L1 — «Потеряно» 100 € целиком на фирме, решила Anna (A). L2 — открытое 50 € с водителем D2.
select smoke.put('L1', 'e2690000-0000-4000-8000-000000000001'),
       smoke.put('L2', 'e2690000-0000-4000-8000-000000000002') \g /dev/null
do $$
begin
  insert into public.warenschaden_claims
    (id, organization_id, parcel_number, status, driver_id, received_on, search_due_at, amount_eur,
     company_eur, driver_eur, split_decided_by, split_decided_at, created_by, closed_at) values
    (smoke.id('L1'), smoke.id('HN'), '60000000001', 'lost', smoke.id('D2'), current_date, now(), 100,
     100, 0, smoke.id('A'), now(), smoke.id('A'), now()),
    (smoke.id('L2'), smoke.id('HN'), '60000000002', 'open', smoke.id('D2'), current_date, now(), 50,
     null, null, null, null, smoke.id('A'), null);
end $$;

set local role authenticated;
do $$
begin
  perform smoke.as_user('C');
  -- Правило 1: решение меняет только тот, кто его подписывает.
  perform smoke.expect('split_guard: доли переписаны с чужой подписью', 'warenschaden_split_actor',
    $q$update public.warenschaden_claims set company_eur = 50, driver_eur = 50, fault_level = 'light' where id = smoke.id('L1')$q$);
  perform smoke.expect('split_guard: комментарий решения с чужой подписью', 'warenschaden_split_actor',
    $q$update public.warenschaden_claims set split_comment = 'x' where id = smoke.id('L1')$q$);
  perform smoke.expect('split_guard: очистка решения без «Вернуть в поиск»', 'warenschaden_split_actor',
    $q$update public.warenschaden_claims set company_eur = null, driver_eur = null, split_decided_by = null,
       split_decided_at = null where id = smoke.id('L1')$q$);
  -- Правило 2: у «Потеряно» обе доли всегда.
  perform smoke.expect('split_guard: «Потеряно» с обнулёнными долями от своего имени', 'warenschaden_split_mismatch',
    $q$update public.warenschaden_claims set company_eur = null, driver_eur = null, split_decided_by = smoke.id('C')
       where id = smoke.id('L1')$q$);
  -- Правило 3: вина.
  perform smoke.expect('split_guard: вина без доли водителя', 'warenschaden_split_mismatch',
    $q$update public.warenschaden_claims set fault_level = 'light', split_decided_by = smoke.id('C') where id = smoke.id('L1')$q$);
  perform smoke.expect('split_guard: доля водителя без вины при правиле «обязательна»', 'warenschaden_fault_required',
    $q$update public.warenschaden_claims set company_eur = 50, driver_eur = 50, split_decided_by = smoke.id('C')
       where id = smoke.id('L1')$q$);
  -- Вставка клиентом с готовым решением — отказ (269, before insert).
  perform smoke.expect('split_guard: вставка с долями и подписью', 'warenschaden_split_mismatch',
    $q$insert into public.warenschaden_claims (organization_id, parcel_number, status, amount_eur, company_eur, driver_eur,
       split_decided_by, split_decided_at) values (smoke.id('HN'), '60000000009', 'open', 10, 10, 0, smoke.id('C'), now())$q$);
  perform smoke.expect('split_guard: вставка только с виной', 'warenschaden_split_mismatch',
    $q$insert into public.warenschaden_claims (organization_id, parcel_number, status, fault_level)
       values (smoke.id('HN'), '60000000010', 'open', 'light')$q$);
  -- Водитель у «Потеряно» не меняется (L1: lost, решение Anna).
  perform smoke.expect('split_guard: смена водителя у «Потеряно»', 'warenschaden_split_locked',
    $q$update public.warenschaden_claims set driver_id = null where id = smoke.id('L1')$q$);
  perform smoke.expect('split_guard: смена водителя у «Потеряно» вместе со своей подписью', 'warenschaden_split_locked',
    $q$update public.warenschaden_claims set driver_id = smoke.id('D3'), split_decided_by = smoke.id('C') where id = smoke.id('L1')$q$);
  -- Правило 4: created_by не сбрасывается.
  perform smoke.expect('split_guard: created_by в null клиентом', 'warenschaden_immutable',
    $q$update public.warenschaden_claims set created_by = null where id = smoke.id('L2')$q$);
  -- Правило 5: срок — только с датой поступления или при переходе в open.
  perform smoke.expect('split_guard: срок поиска сдвинут без даты поступления', 'warenschaden_immutable',
    $q$update public.warenschaden_claims set search_due_at = now() + interval '30 days' where id = smoke.id('L2')$q$);

  -- Законные пути.
  -- setWarenschadenSplit: новые доли со своей подписью и виной.
  update public.warenschaden_claims
     set company_eur = 40, driver_eur = 60, fault_level = 'gross', split_comment = 'Gespräch',
         split_file_paths = array[smoke.path('HN', 'warenschaden/split.pdf')],
         split_decided_by = smoke.id('C'), split_decided_at = '2020-01-01'
   where id = smoke.id('L1');
  perform smoke.ok('split_guard: дата решения — от базы, не из запроса; лист долей своей организации проходит',
    (select split_decided_at = now() and cardinality(split_file_paths) = 1
       from public.warenschaden_claims where id = smoke.id('L1')));
  perform smoke.expect('split_guard: доли у открытого требования', 'warenschaden_split_mismatch',
    $q$update public.warenschaden_claims set company_eur = 50, driver_eur = 0, split_decided_by = smoke.id('C')
       where id = smoke.id('L2')$q$);
  -- reopenWarenschaden: решение очищено вместе с переходом в open, новый срок.
  update public.warenschaden_claims
     set status = 'open', closed_at = null, closing_note = '', search_due_at = now() + interval '3 days',
         company_eur = null, driver_eur = null, fault_level = null, split_comment = '', split_file_paths = '{}',
         split_decided_by = null, split_decided_at = null
   where id = smoke.id('L1');
  -- updateWarenschaden у open: дата поступления и срок вместе.
  update public.warenschaden_claims set received_on = current_date - 1, search_due_at = now() + interval '2 days'
   where id = smoke.id('L2');
  -- closeWarenschaden «Потеряно»: доли, вина, своя подпись.
  update public.warenschaden_claims
     set status = 'lost', closed_at = now(), company_eur = 20, driver_eur = 30, fault_level = 'medium',
         split_decided_by = smoke.id('C'), split_decided_at = now()
   where id = smoke.id('L2');
  -- addWarenschaden: вставка без решения проходит.
  insert into public.warenschaden_claims (organization_id, parcel_number, status, received_on, kind, driver_id)
    values (smoke.id('HN'), '60000000011', 'open', current_date, 'lost', smoke.id('D2'));
  -- Правка бумаги у «Потеряно» решение не трогает — проходит.
  update public.warenschaden_claims set depot_code = 'DE 160' where id = smoke.id('L2');
  perform smoke.ok('split_guard: законные пути — доли своим именем, «Вернуть в поиск», дата+срок, итог «Потеряно», правка бумаги',
    (select status = 'open' and split_decided_by is null and company_eur is null
       from public.warenschaden_claims where id = smoke.id('L1'))
    and (select status = 'lost' and split_decided_by = smoke.id('C') and driver_eur = 30 and depot_code = 'DE 160'
       from public.warenschaden_claims where id = smoke.id('L2')));
end $$;
reset role;

do $$
begin
  -- Правило головной «вина не обязательна» — доля водителя без вины проходит.
  update public.organizations set warenschaden_fault_required = false where id = smoke.id('H');
  set local role authenticated;
  perform smoke.as_user('C');
  update public.warenschaden_claims set company_eur = 0, driver_eur = 50, fault_level = null,
         split_decided_by = smoke.id('C'), split_decided_at = now()
   where id = smoke.id('L2');
  perform smoke.ok('split_guard: без правила головной вина не нужна',
    (select driver_eur = 50 and fault_level is null from public.warenschaden_claims where id = smoke.id('L2')));
  -- Служебный ключ (крон, сид) идёт мимо стража.
  set local role service_role;
  update public.warenschaden_claims set split_comment = 'service', search_due_at = now() where id = smoke.id('L2');
  reset role;
  perform smoke.ok('split_guard: служебный ключ мимо стража; хелпер правила anon не выдан',
    (select split_comment = 'service' from public.warenschaden_claims where id = smoke.id('L2'))
    and not has_function_privilege('anon', 'public.warenschaden_fault_required_for(uuid)', 'execute')
    and (select count(*) = 1 from pg_trigger where not tgisinternal and tgname = 'warenschaden_claims_split_guard'));
end $$;

rollback;

\pset tuples_only on
\pset format unaligned
select 'WARENSCHADEN SMOKE OK';
