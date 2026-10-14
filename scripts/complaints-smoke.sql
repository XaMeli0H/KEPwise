-- Смоук жалоб GLS (миграция 257): бэкфилл старых записей, синхронизация старых колонок
-- (type / gls_status / internal_status) с новыми (kind / status) триггером, ключ задачи GLS,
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
-- legacy_status_update_keeps_kind, gls_only_update_keeps_status, new_writes_old,
-- legacy_type_update, task_key_unique_ignores_spaces, parcel_base, photo_path_own_org,
-- comments_append_only, org_change_guard, children_follow_complaint, waiting_gls_answered,
-- comments_only_cancel.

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
-- Бэкфилл миграции вынесен в public.complaints_gls_backfill(ids): здесь он гоняется на
-- строках «как до 257» — без kind/status, триггер синхронизации выключен.
do $$
begin
  alter table public.complaints disable trigger complaints_sync_legacy;
  alter table public.complaints alter column kind drop not null, alter column status drop not null;

  insert into public.complaints
    (id, organization_id, occurred_on, type, description, gls_status, internal_status, tour_id, recorded_by, updated_at)
  values
    (smoke.id('L1'), smoke.id('HN'), '2026-07-01', 'damage', 'L1', 'accepted',  'resolved',    smoke.id('T1'), smoke.id('C'), '2026-07-05 10:00+00'),
    (smoke.id('L2'), smoke.id('HN'), '2026-07-01', 'loss',   'L2', 'submitted', 'open',        null,           smoke.id('C'), '2026-07-05 10:00+00'),
    (smoke.id('L3'), smoke.id('HN'), '2026-07-01', 'delay',  'L3', 'accepted',  'open',        null,           smoke.id('C'), '2026-07-05 10:00+00'),
    (smoke.id('L4'), smoke.id('HN'), '2026-07-01', 'other',  'L4', 'rejected',  'in_progress', null,           smoke.id('C'), '2026-07-05 10:00+00'),
    (smoke.id('L5'), smoke.id('HN'), '2026-07-01', 'loss',   'L5', 'open',      'open',        null,           smoke.id('C'), '2026-07-05 10:00+00');

  perform public.complaints_gls_backfill(array[smoke.id('L1'), smoke.id('L2'), smoke.id('L3'), smoke.id('L4'), smoke.id('L5')]);

  alter table public.complaints alter column kind set not null, alter column status set not null;
  alter table public.complaints enable trigger complaints_sync_legacy;

  perform smoke.ok('backfill_status: resolved → resolved, closed_at = updated_at, без итога',
    (select status = 'resolved' and closed_at = '2026-07-05 10:00+00' and resolution is null
       from public.complaints where id = smoke.id('L1')));
  perform smoke.ok('backfill_status: submitted / accepted+open / rejected+in_progress → waiting_gls',
    (select count(*) = 3 from public.complaints
      where id in (smoke.id('L2'), smoke.id('L3'), smoke.id('L4')) and status = 'waiting_gls' and closed_at is null
        and resolution = 'answered'));
  perform smoke.ok('backfill_status: open — без итога',
    (select resolution is null from public.complaints where id = smoke.id('L5')));
  perform smoke.ok('backfill_status: open+open → open',
    (select status = 'open' from public.complaints where id = smoke.id('L5')));
  perform smoke.ok('backfill_status: gls_status исходных строк не изменился',
    (select array_agg(gls_status::text order by description) = array['accepted', 'submitted', 'accepted', 'rejected', 'open']
       from public.complaints where id in (smoke.id('L1'), smoke.id('L2'), smoke.id('L3'), smoke.id('L4'), smoke.id('L5'))));
  perform smoke.ok('backfill_status: kind из type (damage/loss/delay/other)',
    (select array_agg(kind order by description) = array['damage', 'not_received', 'not_delivered', 'other', 'not_received']
       from public.complaints where id in (smoke.id('L1'), smoke.id('L2'), smoke.id('L3'), smoke.id('L4'), smoke.id('L5'))));
  perform smoke.ok('backfill_status: gls_tour_no — снимок номера тура',
    (select gls_tour_no = '207' from public.complaints where id = smoke.id('L1'))
    and (select gls_tour_no = '' from public.complaints where id = smoke.id('L2')));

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
    (select type = 'loss' and internal_status = 'open' and gls_status = 'open' and closed_at is null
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

-- ═══ gls_only_update_keeps_status ═══════════════════════════════════════════
do $$
begin
  perform smoke.as_user('C');
  insert into public.complaints (id, organization_id, occurred_on, kind, status, resolution, description, recorded_by)
  values (smoke.id('K3'), smoke.id('HN'), current_date, 'not_received', 'lost', 'lost', 'K3', smoke.id('C'));
  update public.complaints set gls_status = 'accepted' where id = smoke.id('K3');
  perform smoke.ok('gls_only_update_keeps_status: status остался lost',
    (select status = 'lost' and resolution = 'lost' and gls_status = 'accepted' and internal_status = 'resolved'
       from public.complaints where id = smoke.id('K3')));
end $$;

-- ═══ new_writes_old ═════════════════════════════════════════════════════════
do $$
begin
  perform smoke.as_user('C');
  -- lost → waiting_gls: итог lost сменяется на answered («ответ дан в GLS»).
  update public.complaints set status = 'waiting_gls' where id = smoke.id('K3');
  perform smoke.ok('new_writes_old: waiting_gls → internal in_progress, gls submitted, итог answered, closed_at пуст',
    (select internal_status = 'in_progress' and gls_status = 'submitted'
       and resolution = 'answered' and closed_at is null
       from public.complaints where id = smoke.id('K3')));

  update public.complaints set status = 'resolved', resolution = 'signature' where id = smoke.id('K3');
  perform smoke.ok('new_writes_old: resolved → internal resolved, closed_at есть',
    (select internal_status = 'resolved' and closed_at is not null and resolution = 'signature'
       from public.complaints where id = smoke.id('K3')));

  -- resolved → waiting_gls (с явным answered): closed_at сброшен, итог answered.
  update public.complaints set status = 'waiting_gls', resolution = 'answered' where id = smoke.id('K3');
  perform smoke.ok('waiting_gls_answered: resolved → waiting_gls: closed_at пуст, итог answered',
    (select status = 'waiting_gls' and resolution = 'answered' and closed_at is null
       from public.complaints where id = smoke.id('K3')));
  update public.complaints set resolution = null, comment = 'y' where id = smoke.id('K3');
  perform smoke.ok('waiting_gls_answered: у waiting_gls итог answered держится и при правке других полей',
    (select resolution = 'answered' from public.complaints where id = smoke.id('K3')));
  update public.complaints set status = 'resolved', resolution = 'answered' where id = smoke.id('K3');

  update public.complaints set status = 'open' where id = smoke.id('K3');
  perform smoke.ok('new_writes_old: open → closed_at и resolution сброшены, internal open',
    (select closed_at is null and resolution is null and internal_status = 'open'
       from public.complaints where id = smoke.id('K3')));

  insert into public.complaints (id, organization_id, occurred_on, kind, status, description, recorded_by)
  values (smoke.id('K5'), smoke.id('HN'), current_date, 'damage', 'waiting_gls', 'K5', smoke.id('C'));
  perform smoke.ok('waiting_gls_answered: вставка со status = waiting_gls → итог answered',
    (select resolution = 'answered' and closed_at is null and gls_status = 'submitted'
       from public.complaints where id = smoke.id('K5')));
  insert into public.complaints (organization_id, occurred_on, type, description, gls_status, recorded_by)
  values (smoke.id('HN'), current_date, 'loss', 'K6 legacy', 'submitted', smoke.id('C'));
  perform smoke.ok('waiting_gls_answered: старый код gls_status = submitted → waiting_gls, итог answered',
    (select status = 'waiting_gls' and resolution = 'answered' and closed_at is null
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
  insert into public.complaints (id, organization_id, occurred_on, kind, status, description, recorded_by, gls_task_no)
  values (smoke.id('K4'), smoke.id('HN'), current_date, 'information', 'open', 'K4', smoke.id('C'), 'TSK DE2000 0204344');
  perform smoke.ok('task_key_unique_ignores_spaces: ключ без пробелов, в верхнем регистре',
    (select gls_task_key = 'TSKDE20000204344' from public.complaints where id = smoke.id('K4')));
  perform smoke.expect('task_key_unique_ignores_spaces: тот же номер с другими пробелами — 23505', '23505',
    $q$insert into public.complaints (organization_id, occurred_on, kind, status, description, recorded_by, gls_task_no)
       values (smoke.id('HN'), current_date, 'information', 'open', 'dup', smoke.id('C'), 'tskde2000  0204344')$q$);
  -- В соседнем депо той же компании — своя жалоба, отказа нет.
  insert into public.complaints (organization_id, occurred_on, kind, status, description, recorded_by, gls_task_no)
  values (smoke.id('HS'), current_date, 'information', 'open', 'other org', smoke.id('C'), 'tskde2000  0204344');
  -- Пустая строка ключом не считается.
  insert into public.complaints (organization_id, occurred_on, kind, status, description, recorded_by, gls_task_no)
  values (smoke.id('HN'), current_date, 'information', 'open', 'e1', smoke.id('C'), ''),
         (smoke.id('HN'), current_date, 'information', 'open', 'e2', smoke.id('C'), ' ');
  perform smoke.ok('task_key_unique_ignores_spaces: в другой организации — ок; пустой номер — без ключа',
    (select count(*) = 1 from public.complaints where organization_id = smoke.id('HS') and gls_task_key = 'TSKDE20000204344')
    and (select count(*) = 2 from public.complaints where description in ('e1', 'e2') and gls_task_key is null));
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
  update public.complaints set organization_id = smoke.id('HS'), gls_task_no = null where id = smoke.id('K4');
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
    and not has_function_privilege('authenticated', 'public.complaints_gls_backfill(uuid[])', 'execute'));
end $$;

rollback;

\pset tuples_only on
\pset format unaligned
select 'COMPLAINTS SMOKE OK';
