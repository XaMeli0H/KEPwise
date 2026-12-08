-- 291 — перевод сотрудника вместе с машиной и картой; запрет перевода машины с водителем;
--       акт передачи пишет смену статуса в историю машины.
--
-- Решения владельца 08.12.2026 (спек docs/superpowers/specs/2026-12-08-move-with-vehicle-and-cards.md):
--   №521 — человек переезжает вместе с машиной и картой (раньше 150 молча снимал машину
--          без акта возврата, и история водителей рвалась: Sigma D37, Oleg Petras, KW BL 901,
--          перевод 27.09 — «Выдана 14.09» и «Выдана 01.12» без возврата между ними);
--   №522 — машину, за которой закреплён водитель из другой локации, отдельно не переводим:
--          водитель якорь, переводят его;
--   №532 — карта, номер которой уже есть в целевой локации, не едет: держатель снимается,
--          возврат в журнал пишет сервер, как раньше;
--   №533 — машина из третьей локации едет с водителем (окно перевода называет её заранее);
--   №534 — пока по машине оформляется акт (черновик моложе 15 минут), перевод отклоняется:
--          подпись лежит по пути старой локации, и акт после переезда не завершится.
--          Черновик живёт одно действие сервера; старые брошенные черновики не мешают;
--   №524 — vehicle_assign_by_handover пишет vehicle_status_events, когда статус машины
--          реально сменился (BRO LOGISTIK, KW BL 87: карточка «В работе», история и аудит —
--          «На ремонте», три ложные критические A7).
--
-- Как устроено:
--   • move_employee_to_location сначала переносит строку сотрудника, затем зовёт
--     move_vehicle_to_location для его неархивных машин: водитель уже в цели, поэтому
--     закрепление не закрывается. Карты — move_fuel_card_to_location под флагом
--     kepwise.move (флаг уже в списке сверки ai.run_query; ставят его только функции
--     переезда внутри своей транзакции): при нём перенос пропускает проверку держателя и
--     права «Топливо» — права проверил company_admin_or_raise вызывающей функции.
--   • Ответ функции перевода: vehicles_moved, cards_moved, cards_left — по ним сервер
--     пишет журнал карт (cards_left) и след переезда каждой машины.
--   • Прошлые переводы и прошлые акты не трогаем: дозапись событий статуса — отдельным
--     запросом после согласования списка с владельцем (№525).
--
-- Тела функций — копии последних редакций (150, 198, 265, 283) с правками, отмеченными «291».
-- Права на функции не меняются (create or replace сохраняет grant).
--
-- Откат: применить заново тела из 150 (move_employee_to_location), 198
-- (move_fuel_card_to_location), 265 (vehicle_assign_by_handover), 283 (move_vehicle_to_location).

begin;
set local lock_timeout = '5s';

-- ── 1. Перевод машины: отказ при водителе из другой локации и при акте в работе ──
create or replace function public.move_vehicle_to_location(p_vehicle uuid, p_target uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_source uuid;
  v_company uuid;
  v_target_company uuid;
  v_fleet text;
  v_new_fleet text;
  v_driver uuid;
  v_driver_org uuid;
  v_unassigned boolean := false;
  v_driver_name text;
  v_driver_loc text;
begin
  select organization_id, fleet_number, assigned_employee_id into v_source, v_fleet, v_driver
    from public.vehicles where id = p_vehicle for update;
  if v_source is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v_source = p_target then raise exception 'same_location' using errcode = '22023'; end if;
  select coalesce(parent_id, id) into v_company from public.organizations where id = v_source;
  select coalesce(parent_id, id) into v_target_company from public.organizations where id = p_target;
  if v_target_company is null or v_target_company <> v_company then
    raise exception 'other_company' using errcode = '42501';
  end if;
  perform public.company_admin_or_raise(v_company);

  -- Номер парка: занят в целевой — берём СВОБОДНЫЙ из её счётчика (174).
  -- Раньше здесь стоял `vehicle_seq + 1` без проверки: если это значение уже
  -- занимала машина, переехавшая прошлой пачкой, весь переезд падал на 23505.
  -- 291 (решения владельца №522, №534): машина с водителем из другой локации отдельно
  -- не едет — водитель якорь, его и переводят (машина едет с ним). Отказ называет
  -- водителя и его локацию: в окне активной локации его может не быть.
  if v_driver is not null then
    select e.organization_id, e.full_name,
           case when o.parent_id is null then coalesce(o.location_name, o.name) else o.name end
      into v_driver_org, v_driver_name, v_driver_loc
      from public.employees e join public.organizations o on o.id = e.organization_id
     where e.id = v_driver;
    -- Ссылка на несуществующего сотрудника (v_driver_org null) — не повод держать машину:
    -- ниже прежняя ветка просто снимет такое закрепление.
    if v_driver_org is not null and v_driver_org <> p_target then
      -- Деталь — в тексте ошибки (как tour_number_taken:<номер>, 174): PostgREST отдаёт
      -- приложению message, а экран переводит код и подставляет деталь.
      raise exception 'vehicle_has_driver:% · %', coalesce(v_driver_name, '—'), coalesce(v_driver_loc, '—')
        using errcode = 'P0001';
    end if;
  end if;
  -- Акт передачи, который прямо сейчас оформляется (черновик живёт одно действие сервера,
  -- подпись лежит по пути старой локации): после переезда его не завершить.
  if exists (
    select 1 from public.vehicle_handovers h
     where h.vehicle_id = p_vehicle and h.status = 'draft' and h.created_at > now() - interval '15 minutes'
  ) then
    raise exception 'vehicle_handover_in_progress' using errcode = 'P0001';
  end if;

  v_new_fleet := v_fleet;
  if exists (select 1 from public.vehicles where organization_id = p_target and fleet_number = v_fleet) then
    v_new_fleet := public.next_free_fleet_number(p_target);
  end if;

  -- Водитель из другой локации — закрепление снимаем.
  if v_driver is not null then
    select organization_id into v_driver_org from public.employees where id = v_driver;
    if v_driver_org is distinct from p_target then v_unassigned := true; end if;
  end if;

  -- keep_fleet_number (063) не даёт менять номер через UPDATE; переезд — единственное
  -- законное исключение, и триггер пропускает его по локальному флагу транзакции.
  perform set_config('kepwise.renumber', 'on', true);
  update public.vehicles
     set organization_id = p_target,
         fleet_number = v_new_fleet,
         assigned_employee_id = case when v_unassigned then null else assigned_employee_id end
   where id = p_vehicle;
  perform set_config('kepwise.renumber', 'off', true);

  update public.vehicle_documents set organization_id = p_target where vehicle_id = p_vehicle;
  -- 283: Digitaler Fahrzeugschein едет за машиной — состояние и журнал. employee_id
  -- держателя копии из старой локации остаётся: это и есть напоминание «dfz-stray».
  update public.vehicle_dfz set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_dfz_events set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_tasks set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_odometer_entries set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_status_events set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_inspections set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_damage_inspections set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_damage_repairs set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_handovers set organization_id = p_target where vehicle_id = p_vehicle;
  -- 150: снятый водитель больше не ездит на машине — открытое закрепление закрываем
  -- моментом переезда, иначе история («кто ездил») показывала бы его по сей день.
  -- Машина без водителя с открытой строкой (висящая запись) закрывается тем же.
  if v_unassigned or v_driver is null then
    update public.vehicle_assignments
       set released_at = now()
     where vehicle_id = p_vehicle and released_at is null;
  end if;
  -- 150: смену organization_id истории страж пропускает только под флагом переезда.
  perform set_config('kepwise.move', 'on', true);
  update public.vehicle_assignments set organization_id = p_target where vehicle_id = p_vehicle;
  perform set_config('kepwise.move', 'off', true);
  update public.vehicle_telematics_map set organization_id = p_target where vehicle_id = p_vehicle;
  update public.fuel_entries set organization_id = p_target where vehicle_id = p_vehicle;
  -- 249: ремонт принадлежит машине и едет за ней — и открытый тоже (этап и статус
  -- машины переезд не трогает). Машина к этой строке уже в целевой локации: страж 247
  -- (repair_company_sync) сверяет организацию ремонта с машиной только на вставке и
  -- смене vehicle_id, а company_id пересчитывает сам — фирма та же, значение прежнее.
  update public.repairs set organization_id = p_target where vehicle_id = p_vehicle;
  update public.insurance_policies set organization_id = p_target where vehicle_id = p_vehicle;
  update public.notifications set organization_id = p_target where vehicle_id = p_vehicle;
  -- 249: склад мастерской — на фирме (246): workshop_items и workshop_movements
  -- ключуются company_id и при переезде не меняются; движение знает свой ремонт
  -- через repair_part_id. Журнал этапов (repair_stage_events) и сбросы пунктов
  -- (repair_service_resets) тоже на company_id — колонки organization_id у них нет,
  -- переносить нечего.
  -- 162: штраф едет за машиной.
  update public.fines set organization_id = p_target where vehicle_id = p_vehicle;
  -- 164: ДТП едет за машиной. При переезде ЧЕЛОВЕКА ДТП остаётся с машиной, а
  -- driver_id продолжает указывать на него — как и у штрафа.
  update public.accidents set organization_id = p_target where vehicle_id = p_vehicle;

  -- Дочерние таблицы без vehicle_id — через родителя.
  update public.vehicle_damage_marks m set organization_id = p_target
    from public.vehicle_damage_inspections i
   where i.id = m.inspection_id and i.vehicle_id = p_vehicle;
  update public.vehicle_damage_signatures s set organization_id = p_target
    from public.vehicle_damage_inspections i
   where i.id = s.inspection_id and i.vehicle_id = p_vehicle;
  update public.vehicle_damage_inspection_completions c set organization_id = p_target
    from public.vehicle_damage_inspections i
   where i.id = c.inspection_id and i.vehicle_id = p_vehicle;
  update public.vehicle_damage_report_hashes h set organization_id = p_target
   where h.inspection_id in (select id from public.vehicle_damage_inspections where vehicle_id = p_vehicle)
      or h.repair_id in (select id from public.vehicle_damage_repairs where vehicle_id = p_vehicle);
  update public.vehicle_damage_repair_items it set organization_id = p_target
    from public.vehicle_damage_repairs r
   where r.id = it.repair_id and r.vehicle_id = p_vehicle;
  update public.vehicle_handover_signatures s set organization_id = p_target
    from public.vehicle_handovers h
   where h.id = s.handover_id and h.vehicle_id = p_vehicle;
  update public.vehicle_handover_photos p set organization_id = p_target
    from public.vehicle_handovers h
   where h.id = p.handover_id and h.vehicle_id = p_vehicle;
  update public.vehicle_handover_report_hashes rh set organization_id = p_target
    from public.vehicle_handovers h
   where h.id = rh.handover_id and h.vehicle_id = p_vehicle;
  update public.insurance_premiums pr set organization_id = p_target
    from public.insurance_policies pol
   where pol.id = pr.policy_id and pol.vehicle_id = p_vehicle;
  update public.insurance_files f set organization_id = p_target
    from public.insurance_policies pol
   where pol.id = f.policy_id and pol.vehicle_id = p_vehicle;
  -- 249: запчасти ремонта — и живые, и убранные (removed_at): строка не удаляется.
  update public.repair_parts rp set organization_id = p_target
    from public.repairs r
   where r.id = rp.repair_id and r.vehicle_id = p_vehicle;
  -- 162: файлы штрафа — через родителя.
  update public.fine_files ff set organization_id = p_target
    from public.fines fn
   where fn.id = ff.fine_id and fn.vehicle_id = p_vehicle;
  -- 164: подписи и связи с актами — через родителя.
  update public.accident_signatures s set organization_id = p_target
    from public.accidents a
   where a.id = s.accident_id and a.vehicle_id = p_vehicle;
  update public.accident_damage_inspections l set organization_id = p_target
    from public.accidents a
   where a.id = l.accident_id and a.vehicle_id = p_vehicle;
  -- 185: снимки ДТП — через родителя. Файлы остаются под префиксом старого
  -- депо (путь в check не зависит от organization_id); бланк и миниатюры
  -- проверяют путь по списку локаций компании.
  update public.accident_photos ph set organization_id = p_target
    from public.accidents a
   where a.id = ph.accident_id and a.vehicle_id = p_vehicle;

  return jsonb_build_object(
    'from', v_source, 'to', p_target,
    'fleet_number', v_new_fleet, 'fleet_number_before', v_fleet,
    'fleet_number_changed', v_new_fleet <> v_fleet,
    'driver_unassigned', v_unassigned
  );
end;
$function$;

-- ── 2. Перенос карты: с держателем — только из перевода сотрудника ─────────────
create or replace function public.move_fuel_card_to_location(p_card uuid, p_target uuid, p_restore_label boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_card record;
  v_company uuid;
  v_target_company uuid;
  v_from_name text;
  v_to_name text;
  v_label_before text := '';
  v_label_restored text := '';
  v_last_move record;
  v_with_holder boolean;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select id, organization_id, provider, card_number, label, status, current_holder_id into v_card
    from public.fuel_cards where id = p_card for update;
  if v_card.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  -- Чужая карта для вызывающего — «не найдена», а не «нет прав»: не подсказываем, что она есть.
  if not (v_card.organization_id in (select public.member_org_ids())) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_card.organization_id = p_target then raise exception 'same_location' using errcode = '22023'; end if;
  select coalesce(parent_id, id) into v_company from public.organizations where id = v_card.organization_id;
  select coalesce(parent_id, id) into v_target_company from public.organizations where id = p_target;
  if v_target_company is null or v_target_company <> v_company then
    raise exception 'other_company' using errcode = '42501';
  end if;
  -- Право записи «Топливо» в ОБЕИХ локациях (см. шапку).
  v_with_holder := coalesce(current_setting('kepwise.move', true), '') = 'on';
  -- 291: при переезде держателя права проверила move_employee_to_location
  -- (company_admin_or_raise); флаг kepwise.move ставят только функции переезда, на время своей транзакции.
  if not v_with_holder and (
       not (v_card.organization_id in (select public.edit_org_ids('fuel'))
            or v_card.organization_id in (select public.admin_org_ids()))
       or not (p_target in (select public.edit_org_ids('fuel'))
            or p_target in (select public.admin_org_ids()))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_card.current_holder_id is not null and not v_with_holder then
    raise exception 'card_held' using errcode = 'P0001';
  end if;
  if v_card.status <> 'archived' and exists (
    select 1 from public.fuel_cards c
     where c.organization_id = p_target and c.provider = v_card.provider
       and c.card_number = v_card.card_number and c.status <> 'archived'
  ) then
    raise exception 'card_number_taken' using errcode = 'P0001';
  end if;
  if v_card.label <> '' and v_card.status <> 'archived' and exists (
    select 1 from public.fuel_cards c
     where c.organization_id = p_target and c.label = v_card.label and c.status <> 'archived'
  ) then
    v_label_before := v_card.label;
  end if;
  -- Вернуть метку: последний перенос карты привёз её СЮДА из целевой локации и снял там
  -- метку; у карты сейчас метки нет, а в целевой эту метку никто не занял.
  if p_restore_label and v_card.label = '' and v_card.status <> 'archived' then
    select m.from_org_id, m.label_before into v_last_move
      from public.fuel_card_moves m
     where m.organization_id = v_card.organization_id and m.card_id = p_card
     order by m.created_at desc, m.id desc
     limit 1;
    if v_last_move.from_org_id = p_target and coalesce(v_last_move.label_before, '') <> ''
       and not exists (
         select 1 from public.fuel_cards c
          where c.organization_id = p_target and c.label = v_last_move.label_before
            and c.status <> 'archived'
       ) then
      v_label_restored := v_last_move.label_before;
    end if;
  end if;

  select case when parent_id is null then coalesce(location_name, '') else name end
    into v_from_name from public.organizations where id = v_card.organization_id;
  select case when parent_id is null then coalesce(location_name, '') else name end
    into v_to_name from public.organizations where id = p_target;

  update public.fuel_cards
     set organization_id = p_target,
         label = case when v_label_before <> '' then ''
                      when v_label_restored <> '' then v_label_restored
                      else label end
   where id = p_card;
  update public.fuel_card_handovers set organization_id = p_target where card_id = p_card;
  update public.fuel_card_pins set organization_id = p_target where card_id = p_card;
  update public.fuel_card_pin_access set organization_id = p_target where card_id = p_card;
  update public.fuel_card_moves set organization_id = p_target where card_id = p_card;

  insert into public.fuel_card_moves
    (organization_id, card_id, from_org_id, to_org_id, from_name, to_name, label_before, label_restored, moved_by)
  values
    (p_target, p_card, v_card.organization_id, p_target, v_from_name, v_to_name, v_label_before, v_label_restored, v_uid);

  return jsonb_build_object(
    'from', v_card.organization_id, 'to', p_target,
    'from_name', v_from_name, 'to_name', v_to_name,
    'label_before', v_label_before,
    'label_restored', v_label_restored
  );
end;
$$;

-- ── 3. Перевод сотрудника: вместе с машинами и картами ─────────────────────────
create or replace function public.move_employee_to_location(p_employee uuid, p_target uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_source uuid;
  v_company uuid;
  v_target_company uuid;
  v_code text;
  v_code_cleared boolean := false;
  v_vehicles integer := 0;
  v_cards integer := 0;
  v_plan_removed integer := 0;
  v_complaints integer := 0;
  v_plate text;
  r record;
  v_vehicles_moved jsonb := '[]'::jsonb;
  v_cards_moved jsonb := '[]'::jsonb;
  v_cards_left jsonb := '[]'::jsonb;
begin
  select organization_id, employee_code into v_source, v_code
    from public.employees where id = p_employee for update;
  if v_source is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v_source = p_target then raise exception 'same_location' using errcode = '22023'; end if;
  select coalesce(parent_id, id) into v_company from public.organizations where id = v_source;
  select coalesce(parent_id, id) into v_target_company from public.organizations where id = p_target;
  if v_target_company is null or v_target_company <> v_company then
    raise exception 'other_company' using errcode = '42501';
  end if;
  perform public.company_admin_or_raise(v_company);

  if v_code is not null and exists (
    select 1 from public.employees where organization_id = p_target and employee_code = v_code
  ) then
    v_code_cleared := true;
  end if;

  -- 291 (№534): машину, по которой прямо сейчас оформляется акт, не увезти — подпись
  -- лежит по пути старой локации, и акт после переезда не завершится.
  select v.plate_number into v_plate
    from public.vehicles v
    join public.vehicle_handovers h on h.vehicle_id = v.id
   where v.assigned_employee_id = p_employee and v.organization_id <> p_target and not v.is_archived
     and h.status = 'draft' and h.created_at > now() - interval '15 minutes'
   limit 1;
  if v_plate is not null then
    raise exception 'vehicle_handover_in_progress:%', v_plate using errcode = 'P0001';
  end if;

  -- Архивная машина водителя не держит (follow_core): снимаем, как в 150.
  with u as (
    update public.vehicles set assigned_employee_id = null
     where assigned_employee_id = p_employee and organization_id <> p_target and is_archived
    returning id
  ), closed as (
    update public.vehicle_assignments a
       set released_at = now()
      from u
     where a.vehicle_id = u.id and a.employee_id = p_employee and a.released_at is null
    returning 1
  )
  select count(*) into v_vehicles from u;

  update public.employees
     set organization_id = p_target,
         employee_code = case when v_code_cleared then null else employee_code end
   where id = p_employee;
  update public.employee_documents set organization_id = p_target where employee_id = p_employee;

  -- 291 (решения владельца №521, №533): машины и карты едут вместе с ним. Строка
  -- сотрудника уже в целевой локации, поэтому перенос машины видит водителя «там же»
  -- и закрепление не закрывает: история водителей машины непрерывна. Машина из третьей
  -- локации едет тоже — окно перевода называет её заранее.
  for r in
    select v.id, v.plate_number, v.organization_id,
           case when o.parent_id is null then coalesce(o.location_name, o.name) else o.name end as loc
      from public.vehicles v join public.organizations o on o.id = v.organization_id
     where v.assigned_employee_id = p_employee and v.organization_id <> p_target and not v.is_archived
       and coalesce(o.parent_id, o.id) = v_company
     order by v.plate_number
  loop
    perform public.move_vehicle_to_location(r.id, p_target);
    v_vehicles_moved := v_vehicles_moved || jsonb_build_object(
      'id', r.id, 'plate', r.plate_number, 'from', r.organization_id, 'from_name', r.loc);
  end loop;

  -- Карты: переезжают с держателем (журнал карты едет с ней, держатель не меняется).
  -- Номер уже занят в целевой локации (№532) или карта в архиве — карта остаётся, держатель
  -- снимается, возврат в журнал пишет сервер (journalMovedCards) по списку cards_left.
  for r in
    select c.id, c.organization_id, c.provider, c.card_number, c.status
      from public.fuel_cards c
      join public.organizations o on o.id = c.organization_id
     where c.current_holder_id = p_employee and c.organization_id <> p_target
       and coalesce(o.parent_id, o.id) = v_company
     order by c.id
  loop
    if r.status = 'archived' or exists (
      select 1 from public.fuel_cards t
       where t.organization_id = p_target and t.provider = r.provider
         and t.card_number = r.card_number and t.status <> 'archived'
    ) then
      update public.fuel_cards set current_holder_id = null where id = r.id;
      v_cards := v_cards + 1;
      v_cards_left := v_cards_left || jsonb_build_object(
        'id', r.id, 'organization_id', r.organization_id, 'last4', right(r.card_number, 4),
        'reason', case when r.status = 'archived' then 'archived' else 'number_taken' end);
    else
      perform set_config('kepwise.move', 'on', true);
      perform public.move_fuel_card_to_location(r.id, p_target, false);
      perform set_config('kepwise.move', 'off', true);
      v_cards_moved := v_cards_moved || jsonb_build_object(
        'id', r.id, 'from', r.organization_id, 'last4', right(r.card_number, 4));
    end if;
  end loop;

  update public.employment_periods set organization_id = p_target where employee_id = p_employee;
  update public.leaves set organization_id = p_target where employee_id = p_employee;
  update public.sick_leaves set organization_id = p_target where employee_id = p_employee;
  update public.employee_ausweis_notices set organization_id = p_target where employee_id = p_employee;
  with cm as (
    update public.complaints set organization_id = p_target
     where driver_id = p_employee and organization_id <> p_target
    returning 1
  ) select count(*) into v_complaints from cm;
  -- Туры человека и план по ним (135); переезд записей — только под флагом.
  perform set_config('kepwise.move', 'on', true);
  update public.tour_plan_entries set organization_id = p_target
   where tour_id in (select id from public.tours where assigned_employee_id = p_employee);
  update public.tours set organization_id = p_target where assigned_employee_id = p_employee;
  update public.tour_plan_entries set organization_id = p_target
   where kind = 'intern' and employee_id = p_employee;
  -- Что осталось живым в старой локации с ним в роли замены/flex — на чужих
  -- турах: отменяем. removed_by триггер сам берёт из сессии, если она есть.
  with r as (
    update public.tour_plan_entries
       set removed_at = now(), removed_by = auth.uid()
     where employee_id = p_employee and removed_at is null and kind <> 'intern'
       and organization_id <> p_target
    returning 1
  ) select count(*) into v_plan_removed from r;
  perform set_config('kepwise.move', 'off', true);

  return jsonb_build_object(
    'from', v_source, 'to', p_target,
    'code_cleared', v_code_cleared,
    'vehicles_unassigned', v_vehicles,
    'cards_released', v_cards,
    'plan_entries_removed', v_plan_removed,
    'complaints_moved', v_complaints,
    'vehicles_moved', v_vehicles_moved,
    'cards_moved', v_cards_moved,
    'cards_left', v_cards_left
  );
end;
$$;

-- ── 4. Акт передачи: смена статуса — в историю машины ───────────────────────────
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
  v_prev_flag text := coalesce(current_setting('kepwise.vehicle_assign', true), '');
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_status is not null and p_status not in ('active', 'at_base') then
    raise exception 'invalid_payload' using errcode = '22023';
  end if;
  select id, organization_id, vehicle_id, from_employee_id, to_employee_id, status, created_by,
         assignment_applied_at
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
  perform set_config('kepwise.vehicle_assign', 'on', true);
  update public.vehicle_handovers
     set assignment_applied_at = now(),
         assignment_previous_employee_id = v.assigned_employee_id
   where id = h.id;
  update public.vehicles
     set assigned_employee_id = h.to_employee_id,
         status = coalesce(p_status::public.vehicle_status, status)
   where id = v.id
  returning status::text into v_status;
  perform public.vehicle_assignment_follow_core(v.id);
  -- 291 (решение владельца №524): смена статуса актом — в историю машины. Сравниваем
  -- статус ДО (строка под FOR UPDATE) и ПОСЛЕ UPDATE, а не параметр: открытый ремонт
  -- (248) удерживает статус триггером, и тогда события нет. Без этой строки аудит и
  -- история читали «На ремонте» у машины, которую акт уже выдал (KW BL 87, 12.11).
  if v_status is distinct from v.status then
    insert into public.vehicle_status_events
      (organization_id, vehicle_id, previous_status, new_status, event_type, actor_id, comment)
    values
      (h.organization_id, v.id, v.status::public.vehicle_status, v_status::public.vehicle_status,
       'handover', v_uid, '');
  end if;
  perform set_config('kepwise.vehicle_assign', v_prev_flag, true);
  return jsonb_build_object('status', v_status, 'previous', v.assigned_employee_id);
end;
$$;
revoke all on function public.vehicle_assign_by_handover(uuid, text) from public, anon;
grant execute on function public.vehicle_assign_by_handover(uuid, text) to authenticated;

commit;
