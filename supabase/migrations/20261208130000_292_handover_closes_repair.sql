-- 292 — Акт выдачи закрывает открытый ремонт машины.
--
-- Решения владельца 08.12 (задача №4, решение №573): машину, которую подписанным актом
-- выдали водителю, мастерская на деле уже отпустила. До этого ремонт висел открытым
-- («Новый» или «В работе») неделями после выдачи: триггер удержания 248 держал машину
-- «На ремонте», аудит топлива ругал «машина не на ходу» каждую заправку (KW BL 83, KW BL 62).
-- Теперь акт с получателем (to_employee_id) сам закрывает ВСЕ открытые ремонты вида
-- 'repair' этой машины — и «новые», и «в работе» (№573) — и машина выходит на ход.
--
-- Что значит «закрыт актом»:
--   • этап 'done', дата завершения — день акта, итоговый пробег — показание акта (не ниже
--     пробега самого ремонта);
--   • журнал этапов: строка «→ Завершён» с причиной 'handover' (экран переводит код);
--   • маркер `closed_by_handover_id` — по нему карточка ремонта пишет «закрыт актом выдачи»,
--     а не выглядит работой за 0 € без счёта. Деньги и бумаги после этого дописывают как у
--     любого завершённого ремонта (repair_update, 253);
--   • НЕ делается то, что мастер решает сам: пункты регламента и «Общее ТО» не отмечаются
--     (resets/counter), отдельной точки пробега ремонта нет — точку пишет сам акт.
--
-- Права: закрытие идёт внутри vehicle_assign_by_handover, то есть под правом fleet: edit
-- того, кто подписал акт. Это осознанно: решение владельца — акт выдачи и есть факт
-- «мастерская отпустила машину». Отдельно функцию закрытия вызвать нельзя (revoke).
--
-- Обратный путь:
--   • откат акта (vehicle_revert_handover, первые 15 минут, сорванная нога мастера) открывает
--     закрытые им ремонты обратно в прежний этап с прежней датой и пересчитывает статус машины;
--   • мастер переоткрывает такой ремонт обычным «Шаг назад» (Завершён → В работе); маркер при
--     уходе из 'done' стирается триггером, и аудит после события repair_reopened снова видит
--     машину не на ходу — это верно.
--
-- Статус машины: параметр акта (p_status) по-прежнему главный; не задан, а ремонт закрыт —
-- 'active' (машина у водителя). Если ничего не закрыто — как в 291.
--
-- Старые висящие ремонты этой миграцией НЕ закрываются: список — отдельным запросом,
-- решает владелец.

begin;

do $$
begin
  -- Тело vehicle_assign_by_handover ниже — из 291 (событие статуса актом).
  if not exists (
    select 1 from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname = 'vehicle_assign_by_handover'
       and p.prosrc like '%vehicle_status_events%'
  ) then
    raise exception 'migration_292_needs_291';
  end if;
  if not exists (
    select 1 from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname = 'repair_sync_vehicle_status'
  ) then
    raise exception 'migration_292_needs_248';
  end if;
end;
$$;

-- ── 1. Маркер «закрыт актом выдачи» ──────────────────────────────────────────────
alter table public.repairs
  add column if not exists closed_by_handover_id uuid
    references public.vehicle_handovers (id) on delete set null,
  add column if not exists handover_closed_from public.repair_stage,
  add column if not exists handover_closed_occurred_on date;

comment on column public.repairs.closed_by_handover_id is
  'Акт выдачи, который закрыл ремонт (292). Стирается, когда ремонт уходит из done.';
comment on column public.repairs.handover_closed_from is
  'Этап ремонта до закрытия актом (new / in_progress) — для отката акта (292).';
comment on column public.repairs.handover_closed_occurred_on is
  'Дата ремонта до закрытия актом — для отката акта (292).';

create index if not exists repairs_closed_by_handover_idx
  on public.repairs (closed_by_handover_id)
  where closed_by_handover_id is not null;

-- Ремонт ушёл из 'done' (шаг назад мастера, отмена, откат акта) — маркер больше не правда.
create or replace function public.repairs_handover_marker_clear()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status is distinct from 'done' then
    new.closed_by_handover_id := null;
    new.handover_closed_from := null;
    new.handover_closed_occurred_on := null;
  end if;
  return new;
end;
$$;

revoke all on function public.repairs_handover_marker_clear() from public, anon, authenticated;

drop trigger if exists repairs_handover_marker_clear on public.repairs;
create trigger repairs_handover_marker_clear
before update of status on public.repairs
for each row execute function public.repairs_handover_marker_clear();

-- ── 2. Закрытие ремонтов актом ───────────────────────────────────────────────────
-- Вызывается только из vehicle_assign_by_handover: машина уже под замком FOR UPDATE.
-- Статус машины НЕ трогает — его ставит сам акт следующим шагом. Возвращает число
-- закрытых ремонтов.
create or replace function public.repair_close_by_handover(
  p_handover uuid, p_vehicle uuid, p_odometer integer, p_org uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.repairs;
  v_n integer := 0;
  v_today date := public.repair_today(p_org);
begin
  for r in
    select * from public.repairs x
     where x.vehicle_id = p_vehicle
       and x.organization_id = p_org
       and x.kind = 'repair'
       and x.status in ('new', 'in_progress')
     order by x.recorded_at, x.id
     for update
  loop
    -- Журнал до update: from_stage берётся из r (248).
    perform public.repair_log_stage(r, 'done', 'handover');
    update public.repairs
       set status = 'done',
           finished_at = now(),
           finished_odometer = greatest(coalesce(r.odometer, 0), coalesce(p_odometer, 0)),
           occurred_on = v_today,
           closed_by_handover_id = p_handover,
           handover_closed_from = r.status,
           handover_closed_occurred_on = r.occurred_on
     where id = r.id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke all on function public.repair_close_by_handover(uuid, uuid, integer, uuid) from public, anon, authenticated;

-- Маркер ставит только repair_close_by_handover: триггер выше стирает его при уходе из
-- done, а ставится он в том же UPDATE, где status = 'done' — триггер его не трогает.

-- ── 3. Акт передачи: выдача водителю закрывает ремонт ────────────────────────────
-- Тело — из 291, добавлены: odometer_km в выборке акта, закрытие ремонтов перед UPDATE
-- машины, статус 'active' по умолчанию при закрытом ремонте, repairs_closed в ответе.
create or replace function public.vehicle_assign_by_handover(p_handover uuid, p_status text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.verified_uid();
  h record;
  v record;
  v_status text;
  v_closed integer := 0;
  v_prev_flag text := coalesce(current_setting('kepwise.vehicle_assign', true), '');
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_status is not null and p_status not in ('active', 'at_base') then
    raise exception 'invalid_payload' using errcode = '22023';
  end if;
  select id, organization_id, vehicle_id, from_employee_id, to_employee_id, status, created_by,
         assignment_applied_at, odometer_km
    into h
    from public.vehicle_handovers where id = p_handover
    for update;
  if h.id is null
     or h.organization_id not in (select public.member_org_ids())
     or h.organization_id not in (select public.edit_org_ids('fleet'))
     or h.created_by is distinct from v_uid
     or h.status <> 'draft'
     or h.assignment_applied_at is not null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if h.to_employee_id is not null and not exists (
       select 1 from public.employees e
        where e.id = h.to_employee_id and e.organization_id = h.organization_id) then
    raise exception 'employee_not_found' using errcode = '42501';
  end if;
  -- Подпись фирмы обязательна у каждой ноги (и у сдачи донора без подписи водителя);
  -- строка подписи без файла — не подпись.
  if not exists (
       select 1
         from public.vehicle_handover_signatures s
         join storage.objects o on o.bucket_id = 'signatures' and o.name = s.signature_path
        where s.handover_id = h.id
          and s.role = 'company'
          and s.signature_path = h.organization_id::text || '/handover/' || h.id::text || '/company.png') then
    raise exception 'handover_signatures_required' using errcode = '42501';
  end if;
  select id, organization_id, assigned_employee_id, is_archived, status::text as status into v
    from public.vehicles where id = h.vehicle_id
    for update;
  if v.id is null or v.organization_id <> h.organization_id then
    raise exception 'vehicle_not_found' using errcode = 'P0002';
  end if;
  if v.assigned_employee_id is distinct from h.from_employee_id then
    raise exception 'vehicle_driver_changed' using errcode = '40001';
  end if;
  if h.to_employee_id is not null and v.is_archived then
    raise exception 'vehicle_archived' using errcode = '42501';
  end if;
  -- 292 (решения владельца 08.12, №573): выдача водителю закрывает открытые ремонты.
  -- До UPDATE машины: тогда триггер удержания 248 открытых ремонтов уже не видит и статус
  -- акта проходит.
  if h.to_employee_id is not null then
    v_closed := public.repair_close_by_handover(h.id, v.id, h.odometer_km, h.organization_id);
  end if;
  perform set_config('kepwise.vehicle_assign', 'on', true);
  update public.vehicle_handovers
     set assignment_applied_at = now(),
         assignment_previous_employee_id = v.assigned_employee_id
   where id = h.id;
  update public.vehicles
     set assigned_employee_id = h.to_employee_id,
         status = coalesce(
           p_status::public.vehicle_status,
           case when v_closed > 0 then 'active'::public.vehicle_status end,
           status)
   where id = v.id
  returning status::text into v_status;
  perform public.vehicle_assignment_follow_core(v.id);
  -- 291 (решение владельца №524): смена статуса актом — в историю машины. Сравниваем
  -- статус ДО (строка под FOR UPDATE) и ПОСЛЕ UPDATE, а не параметр: открытый ремонт
  -- (248) удерживает статус триггером, и тогда события нет.
  if v_status is distinct from v.status then
    insert into public.vehicle_status_events
      (organization_id, vehicle_id, previous_status, new_status, event_type, actor_id, comment)
    values
      (h.organization_id, v.id, v.status::public.vehicle_status, v_status::public.vehicle_status,
       'handover', v_uid, '');
  end if;
  perform set_config('kepwise.vehicle_assign', v_prev_flag, true);
  return jsonb_build_object('status', v_status, 'previous', v.assigned_employee_id,
                            'repairs_closed', v_closed);
end;
$$;
revoke all on function public.vehicle_assign_by_handover(uuid, text) from public, anon;
grant execute on function public.vehicle_assign_by_handover(uuid, text) to authenticated;

-- ── 4. Откат своего назначения: ремонты, закрытые актом, открываются обратно ─────
-- Тело — из 265, добавлено: после возврата водителя ремонты с closed_by_handover_id =
-- этот акт возвращаются в прежний этап и прежнюю дату, статус машины пересчитывается по
-- ремонтам (repair_sync_vehicle_status). Ремонт, который мастер уже тронул (ушёл из done —
-- маркер стёрт), не трогаем.
create or replace function public.vehicle_revert_handover(p_handover uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.verified_uid();
  h record;
  v record;
  r public.repairs;
  v_reopened integer := 0;
  v_prev_flag text := coalesce(current_setting('kepwise.vehicle_assign', true), '');
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select id, organization_id, vehicle_id, to_employee_id, created_by,
         assignment_applied_at, assignment_previous_employee_id, assignment_reverted_at
    into h
    from public.vehicle_handovers where id = p_handover
    for update;
  if h.id is null
     or h.organization_id not in (select public.member_org_ids())
     or h.organization_id not in (select public.edit_org_ids('fleet'))
     or h.created_by is distinct from v_uid
     or h.assignment_applied_at is null
     or h.assignment_reverted_at is not null
     or h.assignment_applied_at < now() - interval '15 minutes' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select id, organization_id, assigned_employee_id into v
    from public.vehicles where id = h.vehicle_id
    for update;
  if v.id is null or v.organization_id <> h.organization_id
     or v.assigned_employee_id is distinct from h.to_employee_id then
    return false;
  end if;
  perform set_config('kepwise.vehicle_assign', 'on', true);
  update public.vehicle_handovers set assignment_reverted_at = now() where id = h.id;
  update public.vehicles set assigned_employee_id = h.assignment_previous_employee_id where id = v.id;
  perform public.vehicle_assignment_follow_core(v.id);
  perform set_config('kepwise.vehicle_assign', v_prev_flag, true);
  -- 292: ремонты, закрытые этим актом, — обратно.
  for r in
    select * from public.repairs x
     where x.closed_by_handover_id = h.id
       and x.status = 'done'
     order by x.recorded_at, x.id
     for update
  loop
    -- За 15 минут мастер мог отметить на завершённом ремонте пункты регламента или
    -- «Общее ТО» (repair_update) — снимаем, как обычный «Шаг назад» 248. Точки пробега
    -- у такого ремонта нет (finished_odometer_entry_id null), аннулировать нечего.
    perform public.repair_resets_revert(r.id, null);
    perform public.repair_counter_revert(r.id);
    perform public.repair_log_stage(r, r.handover_closed_from::text, 'handover_reverted');
    update public.repairs
       set status = r.handover_closed_from,
           finished_at = null,
           finished_odometer = null,
           -- Дату возвращаем, только если её после закрытия не правили.
           occurred_on = case when r.occurred_on = public.repair_today(r.organization_id)
                              then coalesce(r.handover_closed_occurred_on, r.occurred_on)
                              else r.occurred_on end
     where id = r.id;
    v_reopened := v_reopened + 1;
  end loop;
  if v_reopened > 0 then
    perform public.repair_sync_vehicle_status(v.id, 'handover_reverted', null);
  end if;
  return true;
end;
$$;
revoke all on function public.vehicle_revert_handover(uuid) from public, anon;
grant execute on function public.vehicle_revert_handover(uuid) to authenticated;

commit;
