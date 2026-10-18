-- Смоук жалоб заказчика (миграции 257–259): бэкфилл старых записей, синхронизация старых колонок
-- (type / client_status / internal_status) с новыми (kind / status) триггером, ключ задачи заказчика,
-- номер посылки, пути файлов своей организации, лента комментариев append-only, страж
-- смены организации у новых таблиц.
--
-- Запуск (локальный стек):
--   docker exec -i supabase_db_kepwise psql -U postgres -d postgres -v ON_ERROR_STOP=1 < scripts/complaints-smoke.sql
-- Последняя строка вывода — `COMPLAINTS SMOKE OK`. Любая неудача — исключение
-- `SMOKE FAIL [метка]: …` и остановка.
--
-- Скрипт самодостаточен: всё внутри begin … rollback, база после прогона прежняя.
-- Пользователь имитируется как в scripts/workshop-smoke.sql:
-- `set local role authenticated` + `request.jwt.claims`.
--
-- Сцена:
--   CS Smoke (головная) + депо CS Nord и CS Süd; чужая фирма CS Fremd.
--   C — Clara Claims: «Рекламации: изменять» в Nord и Süd (две организации одной компании);
--   X — Xaver Fremd: «Рекламации: изменять» в CS Fremd.
--
-- Секции: backfill_status, backfill_legacy, legacy_insert_keeps_values,
-- legacy_status_update_keeps_kind, client_only_update_keeps_status, new_writes_old,
-- legacy_type_update, task_key_unique_ignores_spaces, parcel_base, photo_path_own_org,
-- comments_append_only, org_change_guard, children_follow_complaint, waiting_client_answered,
-- comments_only_cancel.
-- Миграция 258: claims_only_sees_drivers, names_only_drivers_or_referenced, evidence_window,
-- evidence_renamed_tour, evidence_plan_and_current, evidence_absent, audit_complaint_branch,
-- no_claims_sees_nothing, schema_258, move_keeps_conflicting_task, ai_complaints_258,
-- foreign_driver_rejected, names_no_foreign_leak, ai_view_no_foreign_leak.
-- Миграция 259: complaint_files_claims_only, legacy_insert_fills_tour_no.

\set QUIET on
\set ON_ERROR_STOP on

begin;

-- ═══ Помощники смоука (схема живёт только в этой транзакции) ════════════════
create schema smoke;
grant usage on schema smoke to authenticated, service_role;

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

grant execute on all functions in schema smoke to authenticated, service_role;

-- ═══ Сцена (postgres) ═══════════════════════════════════════════════════════
select smoke.put('C',  'a2570000-0000-4000-8000-000000000001'),
       smoke.put('X',  'a2570000-0000-4000-8000-000000000002'),
       smoke.put('H',  'b2570000-0000-4000-8000-000000000001'),
       smoke.put('HN', 'b2570000-0000-4000-8000-000000000002'),
       smoke.put('HS', 'b2570000-0000-4000-8000-000000000003'),
       smoke.put('FR', 'b2570000-0000-4000-8000-000000000004'),
       smoke.put('T1', 'c2570000-0000-4000-8000-000000000001'),
       -- старые строки 017-вида
       smoke.put('L1', 'd2570000-0000-4000-8000-000000000001'),
       smoke.put('L2', 'd2570000-0000-4000-8000-000000000002'),
       smoke.put('L3', 'd2570000-0000-4000-8000-000000000003'),
       smoke.put('L4', 'd2570000-0000-4000-8000-000000000004'),
       smoke.put('L5', 'd2570000-0000-4000-8000-000000000005'),
       -- жалобы после миграции
       smoke.put('K1', 'e2570000-0000-4000-8000-000000000001'),
       smoke.put('K2', 'e2570000-0000-4000-8000-000000000002'),
       smoke.put('K3', 'e2570000-0000-4000-8000-000000000003'),
       smoke.put('K4', 'e2570000-0000-4000-8000-000000000004'),
       smoke.put('K5', 'e2570000-0000-4000-8000-000000000005'),
       smoke.put('KX', 'e2570000-0000-4000-8000-000000000006'),
       smoke.put('P1', 'f2570000-0000-4000-8000-000000000001'),
       smoke.put('M1', 'f2570000-0000-4000-8000-000000000002') \g /dev/null

do $$
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values
    (smoke.id('C'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-c@complaints.test', '{"full_name":"Clara Claims"}', now(), now()),
    (smoke.id('X'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-x@complaints.test', '{"full_name":"Xaver Fremd"}', now(), now());

  insert into public.organizations (id, name, location_name) values
    (smoke.id('H'),  'CS Smoke', 'Zentrale'),
    (smoke.id('FR'), 'CS Fremd', null);
  insert into public.organizations (id, name, parent_id) values
    (smoke.id('HN'), 'CS Nord', smoke.id('H')),
    (smoke.id('HS'), 'CS Süd',  smoke.id('H'));

  insert into public.organization_members (organization_id, user_id, is_owner, module_access) values
    (smoke.id('HN'), smoke.id('C'), false, '{"claims":"edit"}'),
    (smoke.id('HS'), smoke.id('C'), false, '{"claims":"edit"}'),
    (smoke.id('FR'), smoke.id('X'), false, '{"claims":"edit"}');

  insert into public.tours (id, organization_id, tour_number) values (smoke.id('T1'), smoke.id('HN'), '207');
end $$;

-- ═══ backfill_status / backfill_legacy ══════════════════════════════════════
-- Бэкфилл миграции вынесен в public.complaints_client_backfill(ids): здесь он гоняется на
-- строках «как до 257» — без kind/status, триггер синхронизации выключен.
do $$
begin
  alter table public.complaints disable trigger complaints_sync_legacy;
  alter table public.complaints alter column kind drop not null, alter column status drop not null;

  insert into public.complaints
    (id, organization_id, occurred_on, type, description, client_status, internal_status, tour_id, recorded_by, updated_at)
  values
    (smoke.id('L1'), smoke.id('HN'), '2026-07-01', 'damage', 'L1', 'accepted',  'resolved',    smoke.id('T1'), smoke.id('C'), '2026-07-05 10:00+00'),
    (smoke.id('L2'), smoke.id('HN'), '2026-07-01', 'loss',   'L2', 'submitted', 'open',        null,           smoke.id('C'), '2026-07-05 10:00+00'),
    (smoke.id('L3'), smoke.id('HN'), '2026-07-01', 'delay',  'L3', 'accepted',  'open',        null,           smoke.id('C'), '2026-07-05 10:00+00'),
    (smoke.id('L4'), smoke.id('HN'), '2026-07-01', 'other',  'L4', 'rejected',  'in_progress', null,           smoke.id('C'), '2026-07-05 10:00+00'),
    (smoke.id('L5'), smoke.id('HN'), '2026-07-01', 'loss',   'L5', 'open',      'open',        null,           smoke.id('C'), '2026-07-05 10:00+00');

  perform public.complaints_client_backfill(array[smoke.id('L1'), smoke.id('L2'), smoke.id('L3'), smoke.id('L4'), smoke.id('L5')]);

  alter table public.complaints alter column kind set not null, alter column status set not null;
  alter table public.complaints enable trigger complaints_sync_legacy;

  perform smoke.ok('backfill_status: resolved → resolved, closed_at = updated_at, без итога',
    (select status = 'resolved' and closed_at = '2026-07-05 10:00+00' and resolution is null
       from public.complaints where id = smoke.id('L1')));
  perform smoke.ok('backfill_status: submitted / accepted+open / rejected+in_progress → waiting_client',
    (select count(*) = 3 from public.complaints
      where id in (smoke.id('L2'), smoke.id('L3'), smoke.id('L4')) and status = 'waiting_client' and closed_at is null
        and resolution = 'answered'));
  perform smoke.ok('backfill_status: open — без итога',
    (select resolution is null from public.complaints where id = smoke.id('L5')));
  perform smoke.ok('backfill_status: open+open → open',
    (select status = 'open' from public.complaints where id = smoke.id('L5')));
  perform smoke.ok('backfill_status: client_status исходных строк не изменился',
    (select array_agg(client_status::text order by description) = array['accepted', 'submitted', 'accepted', 'rejected', 'open']
       from public.complaints where id in (smoke.id('L1'), smoke.id('L2'), smoke.id('L3'), smoke.id('L4'), smoke.id('L5'))));
  perform smoke.ok('backfill_status: kind из type (damage/loss/delay/other)',
    (select array_agg(kind order by description) = array['damage', 'not_received', 'not_delivered', 'other', 'not_received']
       from public.complaints where id in (smoke.id('L1'), smoke.id('L2'), smoke.id('L3'), smoke.id('L4'), smoke.id('L5'))));
  perform smoke.ok('backfill_status: client_tour_no — снимок номера тура',
    (select client_tour_no = '207' from public.complaints where id = smoke.id('L1'))
    and (select client_tour_no = '' from public.complaints where id = smoke.id('L2')));

  perform smoke.ok('backfill_legacy: незакрытые не-information → due_legacy, срока нет',
    (select count(*) = 4 from public.complaints
      where id in (smoke.id('L2'), smoke.id('L3'), smoke.id('L4'), smoke.id('L5')) and due_legacy and due_at is null));
  perform smoke.ok('backfill_legacy: закрытая — без пометки',
    (select not due_legacy from public.complaints where id = smoke.id('L1')));
end $$;

-- ═══ Синхронизация (под обычным сотрудником с claims) ═══════════════════════
set local role authenticated;

-- ═══ legacy_insert_keeps_values ═════════════════════════════════════════════
do $$
begin
  perform smoke.as_user('C');
  insert into public.complaints (id, organization_id, occurred_on, type, description, internal_status, recorded_by)
  values (smoke.id('K1'), smoke.id('HN'), current_date, 'damage', 'K1', 'resolved', smoke.id('C'));
  perform smoke.ok('legacy_insert_keeps_values: kind = damage, status = resolved, closed_at есть, type остался',
    (select kind = 'damage' and status = 'resolved' and closed_at is not null and type = 'damage'
       and internal_status = 'resolved' and not due_legacy
       from public.complaints where id = smoke.id('K1')));
end $$;

-- ═══ legacy_status_update_keeps_kind ════════════════════════════════════════
do $$
begin
  perform smoke.as_user('C');
  insert into public.complaints (id, organization_id, occurred_on, kind, status, description, recorded_by)
  values (smoke.id('K2'), smoke.id('HN'), current_date, 'wrong_delivery', 'open', 'K2', smoke.id('C'));
  perform smoke.ok('legacy_status_update_keeps_kind: новая вставка пишет старые колонки (type = loss, internal = open)',
    (select type = 'loss' and internal_status = 'open' and client_status = 'open' and closed_at is null
       from public.complaints where id = smoke.id('K2')));

  update public.complaints set internal_status = 'resolved' where id = smoke.id('K2');
  perform smoke.ok('legacy_status_update_keeps_kind: kind = wrong_delivery, status = resolved, closed_at есть',
    (select kind = 'wrong_delivery' and status = 'resolved' and closed_at is not null
       from public.complaints where id = smoke.id('K2')));
end $$;

-- ═══ legacy_type_update ═════════════════════════════════════════════════════
-- type, равный образу kind, kind не трогает; другой type выводит kind заново.
do $$
begin
  perform smoke.as_user('C');
  update public.complaints set type = 'loss', comment = 'x' where id = smoke.id('K2');
  perform smoke.ok('legacy_type_update: type = образ kind → kind не тронут',
    (select kind = 'wrong_delivery' from public.complaints where id = smoke.id('K2')));
  update public.complaints set type = 'delay' where id = smoke.id('K2');
  perform smoke.ok('legacy_type_update: type delay → kind not_delivered',
    (select kind = 'not_delivered' and type = 'delay' from public.complaints where id = smoke.id('K2')));
  update public.complaints set kind = 'pickup' where id = smoke.id('K2');
  perform smoke.ok('legacy_type_update: kind pickup → type other',
    (select type = 'other' from public.complaints where id = smoke.id('K2')));
end $$;

-- ═══ client_only_update_keeps_status ═══════════════════════════════════════════
do $$
begin
  perform smoke.as_user('C');
  insert into public.complaints (id, organization_id, occurred_on, kind, status, resolution, description, recorded_by)
  values (smoke.id('K3'), smoke.id('HN'), current_date, 'not_received', 'lost', 'lost', 'K3', smoke.id('C'));
  update public.complaints set client_status = 'accepted' where id = smoke.id('K3');
  perform smoke.ok('client_only_update_keeps_status: status остался lost',
    (select status = 'lost' and resolution = 'lost' and client_status = 'accepted' and internal_status = 'resolved'
       from public.complaints where id = smoke.id('K3')));
end $$;

-- ═══ new_writes_old ═════════════════════════════════════════════════════════
do $$
begin
  perform smoke.as_user('C');
  -- lost → waiting_client: итог lost сменяется на answered («ответ дан заказчику»).
  update public.complaints set status = 'waiting_client' where id = smoke.id('K3');
  perform smoke.ok('new_writes_old: waiting_client → internal in_progress, client submitted, итог answered, closed_at пуст',
    (select internal_status = 'in_progress' and client_status = 'submitted'
       and resolution = 'answered' and closed_at is null
       from public.complaints where id = smoke.id('K3')));

  update public.complaints set status = 'resolved', resolution = 'signature' where id = smoke.id('K3');
  perform smoke.ok('new_writes_old: resolved → internal resolved, closed_at есть',
    (select internal_status = 'resolved' and closed_at is not null and resolution = 'signature'
       from public.complaints where id = smoke.id('K3')));

  -- resolved → waiting_client (с явным answered): closed_at сброшен, итог answered.
  update public.complaints set status = 'waiting_client', resolution = 'answered' where id = smoke.id('K3');
  perform smoke.ok('waiting_client_answered: resolved → waiting_client: closed_at пуст, итог answered',
    (select status = 'waiting_client' and resolution = 'answered' and closed_at is null
       from public.complaints where id = smoke.id('K3')));
  update public.complaints set resolution = null, comment = 'y' where id = smoke.id('K3');
  perform smoke.ok('waiting_client_answered: у waiting_client итог answered держится и при правке других полей',
    (select resolution = 'answered' from public.complaints where id = smoke.id('K3')));
  update public.complaints set status = 'resolved', resolution = 'answered' where id = smoke.id('K3');

  update public.complaints set status = 'open' where id = smoke.id('K3');
  perform smoke.ok('new_writes_old: open → closed_at и resolution сброшены, internal open',
    (select closed_at is null and resolution is null and internal_status = 'open'
       from public.complaints where id = smoke.id('K3')));

  insert into public.complaints (id, organization_id, occurred_on, kind, status, description, recorded_by)
  values (smoke.id('K5'), smoke.id('HN'), current_date, 'damage', 'waiting_client', 'K5', smoke.id('C'));
  perform smoke.ok('waiting_client_answered: вставка со status = waiting_client → итог answered',
    (select resolution = 'answered' and closed_at is null and client_status = 'submitted'
       from public.complaints where id = smoke.id('K5')));
  insert into public.complaints (organization_id, occurred_on, type, description, client_status, recorded_by)
  values (smoke.id('HN'), current_date, 'loss', 'K6 legacy', 'submitted', smoke.id('C'));
  perform smoke.ok('waiting_client_answered: старый код client_status = submitted → waiting_client, итог answered',
    (select status = 'waiting_client' and resolution = 'answered' and closed_at is null
       from public.complaints where description = 'K6 legacy'));

  perform smoke.expect('new_writes_old: неизвестный status — отказ CHECK', '23514',
    $q$update public.complaints set status = 'bogus' where id = smoke.id('K3')$q$);
  perform smoke.expect('new_writes_old: неизвестный kind — отказ CHECK', '23514',
    $q$update public.complaints set kind = 'bogus' where id = smoke.id('K3')$q$);
end $$;

-- ═══ task_key_unique_ignores_spaces ═════════════════════════════════════════
do $$
begin
  perform smoke.as_user('C');
  insert into public.complaints (id, organization_id, occurred_on, kind, status, description, recorded_by, client_task_no)
  values (smoke.id('K4'), smoke.id('HN'), current_date, 'information', 'open', 'K4', smoke.id('C'), 'TSK DE2000 0204344');
  perform smoke.ok('task_key_unique_ignores_spaces: ключ без пробелов, в верхнем регистре',
    (select client_task_key = 'TSKDE20000204344' from public.complaints where id = smoke.id('K4')));
  perform smoke.expect('task_key_unique_ignores_spaces: тот же номер с другими пробелами — 23505', '23505',
    $q$insert into public.complaints (organization_id, occurred_on, kind, status, description, recorded_by, client_task_no)
       values (smoke.id('HN'), current_date, 'information', 'open', 'dup', smoke.id('C'), 'tskde2000  0204344')$q$);
  -- В соседнем депо той же компании — своя жалоба, отказа нет.
  insert into public.complaints (organization_id, occurred_on, kind, status, description, recorded_by, client_task_no)
  values (smoke.id('HS'), current_date, 'information', 'open', 'other org', smoke.id('C'), 'tskde2000  0204344');
  -- Пустая строка ключом не считается.
  insert into public.complaints (organization_id, occurred_on, kind, status, description, recorded_by, client_task_no)
  values (smoke.id('HN'), current_date, 'information', 'open', 'e1', smoke.id('C'), ''),
         (smoke.id('HN'), current_date, 'information', 'open', 'e2', smoke.id('C'), ' ');
  perform smoke.ok('task_key_unique_ignores_spaces: в другой организации — ок; пустой номер — без ключа',
    (select count(*) = 1 from public.complaints where organization_id = smoke.id('HS') and client_task_key = 'TSKDE20000204344')
    and (select count(*) = 2 from public.complaints where description in ('e1', 'e2') and client_task_key is null));
end $$;

-- ═══ parcel_base ════════════════════════════════════════════════════════════
do $$
begin
  perform smoke.as_user('C');
  update public.complaints set parcel_number = '481529158714' where id = smoke.id('K4');
  perform smoke.ok('parcel_base: 12 цифр → первые 11',
    (select parcel_base = '48152915871' from public.complaints where id = smoke.id('K4')));
  update public.complaints set parcel_number = '48152915871' where id = smoke.id('K4');
  perform smoke.ok('parcel_base: 11 цифр — как есть',
    (select parcel_base = '48152915871' from public.complaints where id = smoke.id('K4')));
  update public.complaints set parcel_number = '48 1529 158714' where id = smoke.id('K4');
  perform smoke.ok('parcel_base: пробелы убраны, затем 12 → 11',
    (select parcel_base = '48152915871' from public.complaints where id = smoke.id('K4')));

  insert into public.complaint_parcels (id, organization_id, complaint_id, parcel_number)
  values (smoke.id('P1'), smoke.id('HN'), smoke.id('K4'), '48 1529 158722');
  perform smoke.ok('parcel_base: complaint_parcels считает так же',
    (select parcel_base = '48152915872' from public.complaint_parcels where id = smoke.id('P1')));
  perform smoke.expect('parcel_base: та же посылка дважды в одной жалобе — 23505', '23505',
    $q$insert into public.complaint_parcels (organization_id, complaint_id, parcel_number)
       values (smoke.id('HN'), smoke.id('K4'), '481529158722')$q$);
  perform smoke.expect('parcel_base: посылка с организацией не своей жалобы — отказ FK', '23503',
    $q$insert into public.complaint_parcels (organization_id, complaint_id, parcel_number)
       values (smoke.id('HS'), smoke.id('K4'), '11111111111')$q$);
end $$;

-- ═══ photo_path_own_org ═════════════════════════════════════════════════════
do $$
begin
  perform smoke.as_user('C');
  perform smoke.expect('photo_path_own_org: комментарий с файлом чужой организации', 'complaint_path_foreign',
    format($q$insert into public.complaint_comments (organization_id, complaint_id, author_id, body, file_paths)
              values (%L, %L, %L, 'x', array[%L])$q$,
           smoke.id('HN'), smoke.id('K4'), smoke.id('C'), smoke.id('FR') || '/complaints/x.jpg'));
  perform smoke.expect('photo_path_own_org: комментарий с путём через ..', 'complaint_path_foreign',
    format($q$insert into public.complaint_comments (organization_id, complaint_id, author_id, body, file_paths)
              values (%L, %L, %L, 'x', array[%L])$q$,
           smoke.id('HN'), smoke.id('K4'), smoke.id('C'), smoke.id('HN') || '/complaints/../../' || smoke.id('FR') || '/x.jpg'));
  perform smoke.expect('photo_path_own_org: фото жалобы из чужой организации', 'complaint_path_foreign',
    format($q$update public.complaints set source_photo_paths = array[%L] where id = %L$q$,
           smoke.id('FR') || '/complaints/x.jpg', smoke.id('K4')));
  perform smoke.expect('photo_path_own_org: новая жалоба с чужим фото', 'complaint_path_foreign',
    format($q$insert into public.complaints (organization_id, occurred_on, kind, status, description, recorded_by, source_photo_paths)
              values (%L, current_date, 'damage', 'open', 'x', %L, array[%L])$q$,
           smoke.id('HN'), smoke.id('C'), smoke.id('HS') || '/complaints/x.jpg'));

  insert into public.complaint_comments (organization_id, complaint_id, author_id, body, file_paths)
  values (smoke.id('HN'), smoke.id('K4'), smoke.id('C'), 'Fahrer befragt', array[smoke.id('HN') || '/complaints/x.jpg']);
  update public.complaints set source_photo_paths = array[smoke.id('HN') || '/complaints/x.jpg'] where id = smoke.id('K4');
  perform smoke.ok('photo_path_own_org: свой путь — ок',
    (select count(*) = 1 from public.complaint_comments where complaint_id = smoke.id('K4'))
    and (select cardinality(source_photo_paths) = 1 from public.complaints where id = smoke.id('K4')));
end $$;

-- ═══ comments_append_only ═══════════════════════════════════════════════════
do $$
begin
  perform smoke.as_user('C');
  perform smoke.expect('comments_append_only: update под authenticated', '42501',
    $q$update public.complaint_comments set body = 'y' where complaint_id = smoke.id('K4')$q$);
  perform smoke.expect('comments_append_only: delete под authenticated', '42501',
    $q$delete from public.complaint_comments where complaint_id = smoke.id('K4')$q$);
  perform smoke.expect('comments_append_only: комментарий от чужого имени — отказ RLS',
    'new row violates row-level security policy for table "complaint_comments"',
    $q$insert into public.complaint_comments (organization_id, complaint_id, author_id, body)
       values (smoke.id('HN'), smoke.id('K4'), smoke.id('X'), 'x')$q$);
  perform smoke.expect('comments_append_only: сразу отменённый комментарий — отказ RLS',
    'new row violates row-level security policy for table "complaint_comments"',
    $q$insert into public.complaint_comments (organization_id, complaint_id, author_id, body, removed_at)
       values (smoke.id('HN'), smoke.id('K4'), smoke.id('C'), 'x', now())$q$);
  perform smoke.expect('comments_append_only: пустой комментарий — отказ CHECK', '23514',
    $q$insert into public.complaint_comments (organization_id, complaint_id, author_id, body)
       values (smoke.id('HN'), smoke.id('K4'), smoke.id('C'), '')$q$);

  perform smoke.as_user('X');
  perform smoke.ok('comments_append_only: чужая фирма не видит ни ленты, ни посылок',
    (select count(*) = 0 from public.complaint_comments)
    and (select count(*) = 0 from public.complaint_parcels));
  perform smoke.expect('comments_append_only: чужая фирма не пишет в ленту',
    'new row violates row-level security policy for table "complaint_comments"',
    $q$insert into public.complaint_comments (organization_id, complaint_id, author_id, body)
       values (smoke.id('HN'), smoke.id('K4'), smoke.id('X'), 'x')$q$);
end $$;

-- ═══ org_change_guard ═══════════════════════════════════════════════════════
-- C состоит в Nord и Süd: политики UPDATE пустили бы, страж 194 — нет.
do $$
begin
  perform smoke.as_user('C');
  perform smoke.expect('org_change_guard: complaint_parcels в другое депо', 'org_change_forbidden',
    $q$update public.complaint_parcels set organization_id = smoke.id('HS') where id = smoke.id('P1')$q$);
  perform smoke.expect('org_change_guard: complaint_comments в другое депо', '42501',
    $q$update public.complaint_comments set organization_id = smoke.id('HS') where complaint_id = smoke.id('K4')$q$);
end $$;

reset role;

-- ═══ children_follow_complaint ══════════════════════════════════════════════
-- Переезд жалобы definer-функцией (postgres) тянет посылки и ленту составным FK.
do $$
begin
  perform smoke.ok('org_change_guard: страж висит на обеих новых таблицах',
    (select count(*) = 2 from pg_trigger
      where tgname = 'zzz_org_change_guard' and not tgisinternal
        and tgrelid in ('public.complaint_parcels'::regclass, 'public.complaint_comments'::regclass)));
  update public.complaints set organization_id = smoke.id('HS'), client_task_no = null where id = smoke.id('K4');
  perform smoke.ok('children_follow_complaint: посылки и лента переехали вместе с жалобой',
    (select organization_id = smoke.id('HS') from public.complaint_parcels where id = smoke.id('P1'))
    and (select bool_and(organization_id = smoke.id('HS')) from public.complaint_comments where complaint_id = smoke.id('K4')));
  -- Фото переехавшей жалобы лежит под прежним депо: добавить своё и убрать старое можно,
  -- внести ещё один путь прежнего депо — нет.
  update public.complaints
     set source_photo_paths = source_photo_paths || (smoke.id('HS') || '/complaints/y.jpg')
   where id = smoke.id('K4');
  perform smoke.expect('photo_path_own_org: у переехавшей жалобы новый путь прежнего депо — отказ', 'complaint_path_foreign',
    format($q$update public.complaints set source_photo_paths = source_photo_paths || %L::text where id = %L$q$,
           smoke.id('HN') || '/complaints/z.jpg', smoke.id('K4')));
  update public.complaints set source_photo_paths = array[smoke.id('HS') || '/complaints/y.jpg'] where id = smoke.id('K4');
  perform smoke.ok('photo_path_own_org: у переехавшей жалобы старое фото убирается, своё добавляется',
    (select source_photo_paths = array[smoke.id('HS') || '/complaints/y.jpg'] from public.complaints where id = smoke.id('K4')));
  -- ═══ comments_only_cancel (postgres и service_role) ═══
  -- Отзыв прав не держит владельца и служебный ключ — переход проверяет триггер.
  perform smoke.expect('comments_only_cancel: postgres правит текст живого комментария', 'complaint_comment_append_only',
    $q$update public.complaint_comments set body = 'переписано' where complaint_id = smoke.id('K4')$q$);
  perform smoke.expect('comments_only_cancel: отмена без очистки текста', 'complaint_comment_append_only',
    $q$update public.complaint_comments set removed_at = now(), removed_by = smoke.id('C') where complaint_id = smoke.id('K4')$q$);
  perform smoke.expect('comments_only_cancel: отмена без removed_by', 'complaint_comment_append_only',
    $q$update public.complaint_comments set removed_at = now(), body = '', file_paths = '{}' where complaint_id = smoke.id('K4')$q$);
  set local role service_role;
  perform smoke.expect('comments_only_cancel: service_role правит текст живого комментария', 'complaint_comment_append_only',
    $q$update public.complaint_comments set body = 'переписано' where complaint_id = smoke.id('K4')$q$);
  update public.complaint_comments
     set removed_at = now(), removed_by = smoke.id('C'), body = '', file_paths = '{}'
   where complaint_id = smoke.id('K4');
  perform smoke.ok('comments_only_cancel: отмена служебным ключом проходит',
    (select bool_and(removed_at is not null and body = '' and file_paths = '{}')
       from public.complaint_comments where complaint_id = smoke.id('K4')));
  perform smoke.expect('comments_only_cancel: снять отмену нельзя', 'complaint_comment_append_only',
    $q$update public.complaint_comments set removed_at = null, removed_by = null where complaint_id = smoke.id('K4')$q$);
  perform smoke.expect('comments_only_cancel: отменённому вернуть текст нельзя', 'complaint_comment_append_only',
    $q$update public.complaint_comments set body = 'снова' where complaint_id = smoke.id('K4')$q$);
  reset role;
  -- Удаление аккаунта автора (on delete set null) обнуляет ссылки — триггер это пропускает.
  update public.complaint_comments set author_id = null, removed_by = null where complaint_id = smoke.id('K4');
  perform smoke.ok('comments_only_cancel: ссылки на удалённый аккаунт обнуляются',
    (select bool_and(author_id is null and removed_by is null) from public.complaint_comments where complaint_id = smoke.id('K4')));

  perform smoke.ok('schema_257: anon ничего не пишет в новые таблицы; update/delete ленты у authenticated отозваны',
    not has_table_privilege('anon', 'public.complaint_comments', 'insert')
    and not has_table_privilege('anon', 'public.complaint_parcels', 'insert')
    and not has_table_privilege('authenticated', 'public.complaint_comments', 'update')
    and not has_table_privilege('authenticated', 'public.complaint_comments', 'delete')
    and has_table_privilege('authenticated', 'public.complaint_parcels', 'delete')
    and not has_function_privilege('authenticated', 'public.complaints_client_backfill(uuid[])', 'execute'));
end $$;

-- ═══ 258: сцена видимости водителей и туров для claims (postgres) ═══════════
-- O — Otto Ohne: участник Nord без claims (только «Автопарк: смотреть»).
-- A — Anna Admin: владелец головной CS Smoke (перевод сотрудника — админ компании).
-- В Nord: водители Dora (D1, период занятости на дату), Emil (D2, без периодов), уволенный
-- Fritz (D3) и офисная Olga (OF). Туры: 6500 (T2, был 6400 до переименования после даты,
-- закреплён за Dora, событие assigned до даты), 7100 (T3, событий нет, закреплён за Emil),
-- 8800 (T4, в архиве). Дата доставки — 10 дней назад по Берлину.
select set_config('request.jwt.claims', '', true) \g /dev/null
select smoke.put('O',  'a2580000-0000-4000-8000-000000000001'),
       smoke.put('A',  'a2580000-0000-4000-8000-000000000002'),
       smoke.put('D1', 'c2580000-0000-4000-8000-000000000001'),
       smoke.put('D2', 'c2580000-0000-4000-8000-000000000002'),
       smoke.put('D3', 'c2580000-0000-4000-8000-000000000003'),
       smoke.put('OF', 'c2580000-0000-4000-8000-000000000004'),
       smoke.put('T2', 'c2580000-0000-4000-8000-000000000011'),
       smoke.put('T3', 'c2580000-0000-4000-8000-000000000012'),
       smoke.put('T4', 'c2580000-0000-4000-8000-000000000013'),
       smoke.put('K6', 'e2580000-0000-4000-8000-000000000001'),
       smoke.put('K7', 'e2580000-0000-4000-8000-000000000002'),
       smoke.put('KM1', 'e2580000-0000-4000-8000-000000000003'),
       smoke.put('KM2', 'e2580000-0000-4000-8000-000000000004'),
       smoke.put('KH', 'e2580000-0000-4000-8000-000000000005'),
       smoke.put('PM2', 'f2580000-0000-4000-8000-000000000001') \g /dev/null

create function smoke.on_date() returns date language sql stable as $$
  select (now() at time zone 'Europe/Berlin')::date - 10;
$$;
create function smoke.berlin_today() returns date language sql stable as $$
  select (now() at time zone 'Europe/Berlin')::date;
$$;
grant execute on function smoke.on_date(), smoke.berlin_today() to authenticated;

do $$
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values
    (smoke.id('O'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-o@complaints.test', '{"full_name":"Otto Ohne"}', now(), now()),
    (smoke.id('A'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-a@complaints.test', '{"full_name":"Anna Admin"}', now(), now());
  insert into public.organization_members (organization_id, user_id, is_owner, module_access) values
    (smoke.id('HN'), smoke.id('O'), false, '{"fleet":"view"}'),
    (smoke.id('H'),  smoke.id('A'), true,  '{}');

  insert into public.employees (id, organization_id, full_name, job_role, is_active) values
    (smoke.id('D1'), smoke.id('HN'), 'Dora Driver',  'driver', true),
    (smoke.id('D2'), smoke.id('HN'), 'Emil Ersatz',  'driver', true),
    (smoke.id('D3'), smoke.id('HN'), 'Fritz Früher', 'driver', false),
    (smoke.id('OF'), smoke.id('HN'), 'Olga Office',  'office', true);
  insert into public.employment_periods (organization_id, employee_id, kind, starts_on)
    values (smoke.id('HN'), smoke.id('D1'), 'contract', smoke.on_date() - 400);

  insert into public.tours (id, organization_id, tour_number, assigned_employee_id, is_active) values
    (smoke.id('T2'), smoke.id('HN'), '6500', smoke.id('D1'), true),
    (smoke.id('T3'), smoke.id('HN'), '7100', smoke.id('D2'), true),
    (smoke.id('T4'), smoke.id('HN'), '8800', null, false);

  insert into public.audit_log (organization_id, entity_type, entity_id, action, payload, created_at) values
    (smoke.id('HN'), 'tour', smoke.id('T2'), 'assigned',
       jsonb_build_object('employee_id', smoke.id('D1')), (smoke.on_date() - 30)::timestamp at time zone 'Europe/Berlin' + interval '12 hours'),
    (smoke.id('HN'), 'tour', smoke.id('T2'), 'updated',
       '{"from":{"tour_number":"6400","zone":null},"to":{"tour_number":"6500","zone":null}}',
       (smoke.on_date() + 5)::timestamp at time zone 'Europe/Berlin' + interval '12 hours');

  -- План: Dora — замена на 7100 в день доставки; FLEX-помощь: Emil на 6400/6500.
  insert into public.tour_plan_entries (organization_id, plan_date, tour_id, employee_id, kind)
    values (smoke.id('HN'), smoke.on_date(), smoke.id('T3'), smoke.id('D1'), 'replacement');
  insert into public.courier_day_entries (organization_id, plan_date, employee_id, kind, tour_id, label)
    values (smoke.id('HN'), smoke.on_date(), smoke.id('D2'), 'tour_help', smoke.id('T2'), '6400');
  -- Dora в день доставки в отпуске.
  insert into public.leaves (organization_id, employee_id, leave_type, starts_on, ends_on)
    values (smoke.id('HN'), smoke.id('D1'), 'vacation', smoke.on_date(), smoke.on_date());

  -- Жалобы: K6 — для истории; K7 ссылается на офисную Olga (имя должно отдаваться).
  insert into public.complaints (id, organization_id, occurred_on, kind, status, description, recorded_by, driver_id) values
    (smoke.id('K6'), smoke.id('HN'), smoke.on_date(), 'damage', 'open', 'K6', smoke.id('C'), smoke.id('D2')),
    (smoke.id('K7'), smoke.id('HN'), smoke.on_date(), 'damage', 'open', 'K7', smoke.id('C'), smoke.id('OF'));
  -- История K6: одно событие в Nord, одно — в Süd (жалоба там была до переезда).
  insert into public.audit_log (organization_id, entity_type, entity_id, action, payload) values
    (smoke.id('HN'), 'complaint', smoke.id('K6'), 'complaint_status_changed', '{"from":"open","to":"waiting_client"}'),
    (smoke.id('HS'), 'complaint', smoke.id('K6'), 'complaint_driver_changed', '{"from":null,"to":null,"source":"manual"}');
end $$;

-- ═══ claims_only_sees_drivers ═══════════════════════════════════════════════
set local role authenticated;
do $$
begin
  perform smoke.as_user('C');
  perform smoke.ok('claims_only_sees_drivers: прямой select employees / tours — 0 строк',
    (select count(*) = 0 from public.employees where organization_id = smoke.id('HN'))
    and (select count(*) = 0 from public.tours where organization_id = smoke.id('HN')));
  perform smoke.ok('claims_only_sees_drivers: complaint_people — водители, включая уволенного, без офиса',
    (select array_agg(full_name order by full_name) = array['Dora Driver', 'Emil Ersatz', 'Fritz Früher']
       from public.complaint_people(smoke.id('HN'), smoke.on_date())));
  perform smoke.ok('claims_only_sees_drivers: worked_on_date — по периодам; без периодов — без пометки',
    (select worked_on_date from public.complaint_people(smoke.id('HN'), smoke.on_date()) where id = smoke.id('D1'))
    and (select worked_on_date is null from public.complaint_people(smoke.id('HN'), smoke.on_date()) where id = smoke.id('D2'))
    and (select not is_active from public.complaint_people(smoke.id('HN'), smoke.on_date()) where id = smoke.id('D3')));
  perform smoke.ok('claims_only_sees_drivers: сверху работавшие на дату',
    (select id = smoke.id('D1') from public.complaint_people(smoke.id('HN'), smoke.on_date()) limit 1));
  perform smoke.ok('claims_only_sees_drivers: complaint_tours — включая архивный',
    (select count(*) = 4 from public.complaint_tours(smoke.id('HN')))  -- 207 (T1), 6500, 7100, 8800
    and (select is_archived from public.complaint_tours(smoke.id('HN')) where id = smoke.id('T4'))
    and (select not is_archived from public.complaint_tours(smoke.id('HN')) where id = smoke.id('T2')));

  -- ═══ names_only_drivers_or_referenced ═══
  perform smoke.ok('names_only_drivers_or_referenced: водитель отдаётся, в том числе уволенный',
    (select array_agg(full_name order by full_name) = array['Dora Driver', 'Fritz Früher']
       from public.complaint_people_names(smoke.id('HN'), array[smoke.id('D1'), smoke.id('D3')])));
end $$;
reset role;
-- Olga без жалобы: убираем ссылку K7 и проверяем, что без неё имени нет; затем возвращаем.
update public.complaints set driver_id = null where id = smoke.id('K7');
set local role authenticated;
do $$
begin
  perform smoke.as_user('C');
  perform smoke.ok('names_only_drivers_or_referenced: офисный без жалобы не отдаётся',
    (select count(*) = 0 from public.complaint_people_names(smoke.id('HN'), array[smoke.id('OF')])));
end $$;
reset role;
update public.complaints set driver_id = smoke.id('OF') where id = smoke.id('K7');
set local role authenticated;
do $$
begin
  perform smoke.as_user('C');
  perform smoke.ok('names_only_drivers_or_referenced: офисный, на которого ссылается жалоба, — отдаётся',
    (select full_name = 'Olga Office' from public.complaint_people_names(smoke.id('HN'), array[smoke.id('OF')])));
  perform smoke.ok('names_only_drivers_or_referenced: id чужой фирмы не отдаётся',
    (select count(*) = 0 from public.complaint_people_names(smoke.id('FR'), array[smoke.id('D1')])));

  -- ═══ evidence_window ═══
  perform smoke.ok('evidence_window: 181 день назад — пусто',
    (select count(*) = 0 from public.complaint_driver_evidence(smoke.id('HN'), smoke.berlin_today() - 181, array['6400', '7100'])));
  perform smoke.ok('evidence_window: завтра — пусто',
    (select count(*) = 0 from public.complaint_driver_evidence(smoke.id('HN'), smoke.berlin_today() + 1, array['6400', '7100'])));
  perform smoke.ok('evidence_window: 180 дней назад — тур находится',
    (select count(*) > 0 from public.complaint_driver_evidence(smoke.id('HN'), smoke.berlin_today() - 180, array['6400'])));

  -- ═══ evidence_renamed_tour ═══
  perform smoke.ok('evidence_renamed_tour: «6400» на дату — это тур 6500 (журнал assigned Dora + помощь Emil)',
    (select count(*) = 1 from public.complaint_driver_evidence(smoke.id('HN'), smoke.on_date(), array['6400'])
      where source = 'regular_logged' and employee_id = smoke.id('D1') and event = 'assigned'
        and tour_number = '6400' and logged_at is not null and full_name = 'Dora Driver')
    and (select count(*) = 1 from public.complaint_driver_evidence(smoke.id('HN'), smoke.on_date(), array['6400'])
      where source = 'flex_help' and employee_id = smoke.id('D2') and event is null and logged_at is null));
  perform smoke.ok('evidence_renamed_tour: «6500» на дату ещё не существовал',
    (select count(*) = 0 from public.complaint_driver_evidence(smoke.id('HN'), smoke.on_date(), array['6500'])));
  perform smoke.ok('evidence_renamed_tour: «6500» после переименования — тот же тур',
    (select count(*) > 0 from public.complaint_driver_evidence(smoke.id('HN'), smoke.on_date() + 6, array['6500'])
      where source = 'regular_logged'));
  perform smoke.ok('evidence_plan_and_current: 7100 — замена Dora по плану и текущий Emil (событий нет)',
    (select array_agg(source || ':' || full_name order by source) = array['plan:Dora Driver', 'regular_current:Emil Ersatz']
       from public.complaint_driver_evidence(smoke.id('HN'), smoke.on_date(), array['7100'])));

  -- ═══ evidence_absent ═══
  perform smoke.ok('evidence_absent: Dora в день доставки отсутствовала, Emil — нет',
    (select bool_and(absent) from public.complaint_driver_evidence(smoke.id('HN'), smoke.on_date(), array['6400', '7100'])
      where employee_id = smoke.id('D1'))
    and (select bool_and(not absent) from public.complaint_driver_evidence(smoke.id('HN'), smoke.on_date(), array['6400', '7100'])
      where employee_id = smoke.id('D2')));
  perform smoke.ok('evidence_absent: соседний день — не отсутствовала',
    (select bool_and(not absent) from public.complaint_driver_evidence(smoke.id('HN'), smoke.on_date() - 1, array['6400'])
      where employee_id = smoke.id('D1')));

  -- ═══ audit_complaint_branch ═══
  perform smoke.ok('audit_complaint_branch: claims без админа читает историю жалобы, в том числе из другого депо',
    (select count(*) = 2 from public.audit_entity_events(smoke.id('HN'), 'complaint', smoke.id('K6'))));
  perform smoke.expect('audit_complaint_branch: жалоба не этой организации — forbidden', 'forbidden',
    $q$select * from public.audit_entity_events(smoke.id('HS'), 'complaint', smoke.id('K6'))$q$);

  -- ═══ no_claims_sees_nothing (чужая фирма с claims) ═══
  perform smoke.as_user('X');
  perform smoke.ok('no_claims_sees_nothing: claims чужой фирмы — 0 строк во всех четырёх',
    (select count(*) = 0 from public.complaint_people(smoke.id('HN'), smoke.on_date()))
    and (select count(*) = 0 from public.complaint_people_names(smoke.id('HN'), array[smoke.id('D1')]))
    and (select count(*) = 0 from public.complaint_tours(smoke.id('HN')))
    and (select count(*) = 0 from public.complaint_driver_evidence(smoke.id('HN'), smoke.on_date(), array['6400', '7100'])));

  -- ═══ no_claims_sees_nothing ═══
  perform smoke.as_user('O');
  perform smoke.ok('no_claims_sees_nothing: участник без claims — 0 строк во всех четырёх',
    (select count(*) = 0 from public.complaint_people(smoke.id('HN'), smoke.on_date()))
    and (select count(*) = 0 from public.complaint_people_names(smoke.id('HN'), array[smoke.id('D1')]))
    and (select count(*) = 0 from public.complaint_tours(smoke.id('HN')))
    and (select count(*) = 0 from public.complaint_driver_evidence(smoke.id('HN'), smoke.on_date(), array['6400', '7100'])));
  perform smoke.expect('audit_complaint_branch: без claims — forbidden', 'forbidden',
    $q$select * from public.audit_entity_events(smoke.id('HN'), 'complaint', smoke.id('K6'))$q$);
end $$;
reset role;

do $$
begin
  perform smoke.ok('schema_258: четыре функции — definer, anon без execute, authenticated с execute',
    (select count(*) = 4 from pg_proc
      where pronamespace = 'public'::regnamespace and prosecdef
        and proname in ('complaint_people', 'complaint_people_names', 'complaint_tours', 'complaint_driver_evidence')
        and not has_function_privilege('anon', oid, 'execute')
        and has_function_privilege('authenticated', oid, 'execute')
        and proconfig @> array['search_path=public']));
end $$;

-- ═══ move_keeps_conflicting_task ════════════════════════════════════════════
-- Dora переводится Nord → Süd. KM1 (задача «TSK 100») в Süd уже есть как «tsk100» —
-- остаётся в Nord; KM2 едет с посылкой и лентой.
select set_config('request.jwt.claims', '', true) \g /dev/null
do $$
begin
  insert into public.complaints (id, organization_id, occurred_on, kind, status, description, recorded_by, driver_id, client_task_no) values
    (smoke.id('KM1'), smoke.id('HN'), smoke.on_date(), 'damage', 'open', 'KM1', smoke.id('C'), smoke.id('D1'), 'TSK 100'),
    (smoke.id('KM2'), smoke.id('HN'), smoke.on_date(), 'damage', 'open', 'KM2', smoke.id('C'), smoke.id('D1'), 'TSK200'),
    (smoke.id('KH'),  smoke.id('HS'), smoke.on_date(), 'damage', 'open', 'KH',  smoke.id('C'), null,           'tsk100');
  insert into public.complaint_parcels (id, organization_id, complaint_id, parcel_number)
    values (smoke.id('PM2'), smoke.id('HN'), smoke.id('KM2'), '123456789012');
  insert into public.complaint_comments (organization_id, complaint_id, author_id, body)
    values (smoke.id('HN'), smoke.id('KM2'), smoke.id('C'), 'Ход разбирательства');
end $$;
set local role authenticated;
do $$
declare v jsonb;
begin
  perform smoke.as_user('A');
  v := public.move_employee_to_location(smoke.id('D1'), smoke.id('HS'));
  perform smoke.ok('move_keeps_conflicting_task: complaints_kept = 1, complaints_moved = 1',
    (v ->> 'complaints_kept')::int = 1 and (v ->> 'complaints_moved')::int = 1);
end $$;
reset role;
do $$
begin
  perform smoke.ok('move_keeps_conflicting_task: конфликтная жалоба осталась в Nord, вторая переехала',
    (select organization_id = smoke.id('HN') from public.complaints where id = smoke.id('KM1'))
    and (select organization_id = smoke.id('HS') from public.complaints where id = smoke.id('KM2')));
  perform smoke.ok('move_keeps_conflicting_task: посылка и лента переехавшей — в Süd',
    (select organization_id = smoke.id('HS') from public.complaint_parcels where id = smoke.id('PM2'))
    and (select bool_and(organization_id = smoke.id('HS')) from public.complaint_comments where complaint_id = smoke.id('KM2')));
  perform smoke.ok('move_keeps_conflicting_task: сотрудник переехал',
    (select organization_id = smoke.id('HS') from public.employees where id = smoke.id('D1')));
end $$;

-- ═══ ai_complaints_258 ══════════════════════════════════════════════════════
do $$
begin
  perform smoke.ok('ai_complaints_258: витрина отдаёт kind, status, due_at, client_task_no, client_tour_no',
    (select count(*) = 5 from information_schema.columns
      where table_schema = 'ai' and table_name = 'complaints'
        and column_name in ('kind', 'status', 'due_at', 'client_task_no', 'client_tour_no')));
end $$;

-- ═══ foreign_driver_rejected ════════════════════════════════════════════════
-- Fiona (FE), тур 9900 (FT) и машина FV — чужой фирмы CS Fremd; Sven (SE) — соседнего депо Süd.
select smoke.put('FE', 'c2580000-0000-4000-8000-000000000021'),
       smoke.put('FT', 'c2580000-0000-4000-8000-000000000022'),
       smoke.put('FV', 'c2580000-0000-4000-8000-000000000023'),
       smoke.put('SE', 'c2580000-0000-4000-8000-000000000024'),
       smoke.put('SO', 'c2580000-0000-4000-8000-000000000025') \g /dev/null
do $$
begin
  insert into public.employees (id, organization_id, full_name, job_role) values
    (smoke.id('FE'), smoke.id('FR'), 'Fiona Fremd', 'driver'),
    (smoke.id('SE'), smoke.id('HS'), 'Sven Süd',    'driver'),
    (smoke.id('SO'), smoke.id('HS'), 'Sabine Büro', 'office');
  insert into public.tours (id, organization_id, tour_number, assigned_employee_id)
    values (smoke.id('FT'), smoke.id('FR'), '9900', smoke.id('FE'));
  insert into public.vehicles (id, organization_id, plate_number, assigned_employee_id)
    values (smoke.id('FV'), smoke.id('FR'), 'FR-EM 1', smoke.id('FE'));
  update public.complaints set parcel_number = 'AI-LEAK-1' where id = smoke.id('K7');
end $$;

set local role authenticated;
do $$
begin
  perform smoke.as_user('C');
  perform smoke.expect('foreign_driver_rejected: новая жалоба с водителем чужой фирмы', 'complaint_driver_foreign',
    $q$insert into public.complaints (organization_id, occurred_on, kind, status, description, recorded_by, driver_id)
       values (smoke.id('HN'), current_date, 'damage', 'open', 'leak', smoke.id('C'), smoke.id('FE'))$q$);
  perform smoke.expect('foreign_driver_rejected: новая жалоба с туром чужой фирмы', 'complaint_tour_foreign',
    $q$insert into public.complaints (organization_id, occurred_on, kind, status, description, recorded_by, tour_id)
       values (smoke.id('HN'), current_date, 'damage', 'open', 'leak', smoke.id('C'), smoke.id('FT'))$q$);
  perform smoke.expect('foreign_driver_rejected: смена водителя на чужого', 'complaint_driver_foreign',
    $q$update public.complaints set driver_id = smoke.id('FE') where id = smoke.id('K7')$q$);
  perform smoke.expect('foreign_driver_rejected: смена тура на чужой', 'complaint_tour_foreign',
    $q$update public.complaints set tour_id = smoke.id('FT') where id = smoke.id('K7')$q$);
  perform smoke.expect('foreign_driver_rejected: офисный сотрудник соседнего депо — нельзя', 'complaint_driver_foreign',
    $q$update public.complaints set driver_id = smoke.id('SO') where id = smoke.id('K7')$q$);
  update public.complaints set driver_id = smoke.id('SE') where id = smoke.id('K7');
  perform smoke.ok('foreign_driver_rejected: водитель соседнего депо — можно (после перевода так и бывает)',
    (select driver_id = smoke.id('SE') from public.complaints where id = smoke.id('K7')));

  -- ═══ names_no_foreign_leak (часть 1: сосед по компании) ═══
  perform smoke.ok('names_no_foreign_leak: человек соседнего депо, на которого ссылается жалоба, — отдаётся',
    (select full_name = 'Sven Süd' from public.complaint_people_names(smoke.id('HN'), array[smoke.id('SE')])));
end $$;
reset role;

do $$
begin
  perform smoke.expect('foreign_driver_rejected: страж держит и владельца (postgres)', 'complaint_driver_foreign',
    $q$update public.complaints set driver_id = smoke.id('FE') where id = smoke.id('K7')$q$);
  -- Строки «до стража»: ссылки на чужую фирму и на офис соседнего депо — в обход триггеров.
  set local session_replication_role = replica;
  update public.complaints set driver_id = smoke.id('FE') where id = smoke.id('K7');
  update public.complaints set driver_id = smoke.id('SO') where id = smoke.id('K6');
  set local session_replication_role = origin;
end $$;

-- ═══ names_no_foreign_leak ══════════════════════════════════════════════════
set local role authenticated;
do $$
begin
  perform smoke.as_user('C');
  perform smoke.ok('names_no_foreign_leak: сотрудник чужой фирмы по ссылке жалобы — не отдаётся',
    (select count(*) = 0 from public.complaint_people_names(smoke.id('HN'), array[smoke.id('FE')])));
  perform smoke.ok('names_no_foreign_leak: офисный сотрудник соседнего депо по ссылке жалобы — не отдаётся',
    (select count(*) = 0 from public.complaint_people_names(smoke.id('HN'), array[smoke.id('SO')])));
end $$;
reset role;

-- ═══ ai_view_no_foreign_leak ════════════════════════════════════════════════
-- Clara получает «Автопарк: смотреть» в Nord: иначе номер машины скрыт правом, и
-- проверка номера чужой фирмы была бы пустой.
grant usage on schema smoke to ai_reader;
grant execute on all functions in schema smoke to ai_reader;
update public.organization_members set module_access = '{"claims":"edit","fleet":"view"}'
 where organization_id = smoke.id('HN') and user_id = smoke.id('C');
set local role ai_reader;
do $$
begin
  perform smoke.as_user('C');
  perform set_config('kepwise.ai_org', smoke.id('HN')::text, true);
  perform smoke.ok('ai_view_no_foreign_leak: строка жалобы видна',
    (select count(*) = 1 from ai.complaints where parcel_number = 'AI-LEAK-1'));
  perform smoke.ok('ai_view_no_foreign_leak: имя и машина чужой фирмы не отдаются',
    (select driver is null and plate_number is null from ai.complaints where parcel_number = 'AI-LEAK-1'));
end $$;
reset role;
do $$
begin
  -- Контроль: свой водитель с машиной своей фирмы — имя и номер есть.
  update public.complaints set driver_id = smoke.id('SE') where id = smoke.id('K7');
  insert into public.vehicles (organization_id, plate_number, assigned_employee_id)
    values (smoke.id('HS'), 'HS-UD 1', smoke.id('SE'));
end $$;
set local role ai_reader;
do $$
begin
  perform smoke.as_user('C');
  perform set_config('kepwise.ai_org', smoke.id('HN')::text, true);
  perform smoke.ok('ai_view_no_foreign_leak: контроль — водитель и машина соседнего депо отдаются',
    (select driver = 'Sven Süd' and plate_number = 'HS-UD 1' from ai.complaints where parcel_number = 'AI-LEAK-1'));
end $$;
reset role;

-- ═══ 259: complaint_files_claims_only ═══════════════════════════════════════
-- Файл жалобы в Nord и, для контроля, обычный документ Nord вне закрытых папок.
reset role;
select set_config('request.jwt.claims', '', true) \g /dev/null
insert into storage.objects (bucket_id, name) values
  ('documents', smoke.id('HN') || '/complaints/smoke-259.jpg'),
  ('documents', smoke.id('HN') || '/vehicle-docs/smoke-259.pdf');
set local role authenticated;
do $$
begin
  perform smoke.as_user('O');
  perform smoke.ok('complaint_files_claims_only: участник без claims файл жалобы не видит',
    (select count(*) = 0 from storage.objects
      where bucket_id = 'documents' and name = smoke.id('HN') || '/complaints/smoke-259.jpg'));
  perform smoke.ok('complaint_files_claims_only: контроль — обычный документ организации ему виден',
    (select count(*) = 1 from storage.objects
      where bucket_id = 'documents' and name = smoke.id('HN') || '/vehicle-docs/smoke-259.pdf'));
  perform smoke.as_user('C');
  perform smoke.ok('complaint_files_claims_only: участник с claims файл жалобы видит',
    (select count(*) = 1 from storage.objects
      where bucket_id = 'documents' and name = smoke.id('HN') || '/complaints/smoke-259.jpg'));
  perform smoke.as_user('X');
  perform smoke.ok('complaint_files_claims_only: claims чужой фирмы файл не видит',
    (select count(*) = 0 from storage.objects
      where bucket_id = 'documents' and name = smoke.id('HN') || '/complaints/smoke-259.jpg'));
end $$;

-- ═══ 259: legacy_insert_fills_tour_no ═══════════════════════════════════════
-- Старый код (до 257) вставляет tour_id без снимка номера — номер подставляет триггер,
-- хотя сам claims таблицу tours не читает.
do $$
declare v_id uuid := 'e2590000-0000-4000-8000-000000000001';
begin
  perform smoke.as_user('C');
  insert into public.complaints (id, organization_id, occurred_on, type, description, recorded_by, tour_id)
  values (v_id, smoke.id('HN'), current_date, 'damage', 'K259', smoke.id('C'), smoke.id('T1'));
  perform smoke.ok('legacy_insert_fills_tour_no: client_tour_no = номер тура',
    (select client_tour_no = '207' from public.complaints where id = v_id));
  insert into public.complaints (id, organization_id, occurred_on, kind, status, description, recorded_by, tour_id, client_tour_no)
  values ('e2590000-0000-4000-8000-000000000002', smoke.id('HN'), current_date, 'damage', 'open', 'K259b',
          smoke.id('C'), smoke.id('T1'), '207-B');
  perform smoke.ok('legacy_insert_fills_tour_no: номер с бумаги не перетирается',
    (select client_tour_no = '207-B' from public.complaints where id = 'e2590000-0000-4000-8000-000000000002'));
end $$;
reset role;

rollback;

\pset tuples_only on
\pset format unaligned
select 'COMPLAINTS SMOKE OK';
