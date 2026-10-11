-- supabase/migrations/20261011103000_249_repair_dependents.sql
-- 249. Мастерская: зависимые объекты после 246–248 (модуль 'maintenance').
--
-- Зачем: 246 перенесла склад и оборудование на фирму (company_id), 247 пересобрала
-- ремонты (этапы new | in_progress | done | cancelled, запчасти с мягким удалением,
-- журнал этапов, сбросы пунктов), 248 дала функции этапов. Всё остальное в базе,
-- что читало прежнюю форму, осталось как было. Последняя из четырёх миграций спека
-- docs/superpowers/specs/2026-10-11-workshop-company-repairs-design.md (§ 4.7, шаг 3).
--
-- Что сломано до этой миграции:
--   • передача машины в связанную фирму (237) не работает вовсе:
--     vehicle_transfer_preview сравнивает repairs.status с 'open', такого значения в
--     repair_stage нет — «invalid input value for enum», а через неё идёт и
--     transfer_vehicle_to_company;
--   • фирму, где хоть раз списали запчасть со склада в ремонт, нельзя удалить: каскад
--     от организации упирается в workshop_movements.repair_part_id (247, restrict) —
--     и депо, и компанию целиком, сырой ошибкой внешнего ключа;
--   • витрин ассистента ai.repairs, ai.stock, ai.equipment нет (246/247 их сняли вместе
--     с правами), каталог src/lib/assistant/datasets.ts называет их — модель пишет
--     запрос и получает ошибку базы.
--
-- Переопределено (каждое тело — от последней редакции):
--   1. public.move_vehicle_to_location(uuid, uuid) — тело 187. Логика НЕ менялась:
--      машина переносится первой, за ней repairs и repair_parts по organization_id;
--      company_id обеих держит триггер 247 (фирма при переезде та же). Обновлены
--      комментарии: движения склада, журнал этапов и сбросы пунктов ключуются
--      company_id и переезда не замечают. Машина с открытым ремонтом переезжает,
--      ремонт едет за ней. Права (132) не повторяются — как в 150/174/187.
--   2. public.vehicle_transfer_preview(uuid, uuid) — тело 237. Одно условие:
--      отказ open_repairs — repairs.status in ('new', 'in_progress'). Отменённый и
--      завершённый ремонт, как и «записанная работа», передачу не держат.
--   3. public.delete_organization_cascade(uuid) — тело 240. Два блока:
--      депо, у ремонтов которого есть движения склада, — отказ 'depot_has_repairs'
--      (2BP01, DETAIL 'stock_history'; демо-площадка уходит вместе со списаниями);
--      компания целиком — сначала движения склада и запчасти ремонтов, потом депо и
--      каскад головы.
--   4. вью ai.repairs, ai.stock, ai.equipment — заново (прежние редакции: 111 для
--      ai.repairs, 105 для ai.stock и ai.equipment), с правом select для ai_reader.
--   5. ai.run_query(text, uuid, int) — тело 248; см. «Решения». ai.qualified_names_ok
--      (111) НЕ переопределяется: у неё та же слепота к кавычкам (`from"public"."x"` →
--      `frompublic.x`), но запрос с любой двойной кавычкой до неё теперь не доходит —
--      run_query отклоняет его раньше. Переопределять её ради недостижимого пути не стал.
--
-- Прочитано и оставлено как есть:
--   • public.transfer_vehicle_to_company (237) — ремонтов не читает, отказы берёт из
--     превью. Ремонты переданной машины остаются у прежней организации вместе с её
--     архивной карточкой (решение 237, строка stays.repairs манифеста): vehicle_id и
--     organization_id ремонта не меняются, правило 247 «ремонт — в организации своей
--     машины» выполняется само. У получателя машина — новая строка без ремонтов.
--     Функции 248 на переданной (архивной) машине: новый ремонт, записанная работа и
--     возврат из отмены — 'repair_vehicle_archived'; правка и отмена завершённого,
--     запчасти — работают, статус архивной машины не трогают. При возврате машины
--     (та же карточка оживает) её прежние ремонты снова при ней.
--   • ai.vehicles (173) — ремонтов не читает; km_to_service считается по счётчику
--     последнего ТО (vehicles.last_service_odometer, service_interval_km), который
--     остаётся (решение 13).
--   • других функций и вью, читающих repairs, repair_parts, workshop_* или снятые
--     колонки (is_service, service_item_id, service_point_before, severity,
--     workshop_movements.vehicle_id, workshop_items.organization_id), в базе нет:
--     сверено по pg_proc и pg_views на копии «общая база + 247 + 248».
--
-- Решения:
--   • Витрины мастерской — на фирму, а не на организацию запроса: право «Мастерская»
--     в любой организации фирмы даёт всю мастерскую фирмы (спек § 4), склад и
--     оборудование лежат на голове, список ремонтов на экране — по фирме. Граница та
--     же, что у всех витрин: ОДИН вызов ai.require_org('maintenance') (105/111), от
--     него берётся головная. Вызов стоит в materialized CTE (образец 160): ровно один
--     раз на запрос, и ни одна строка не выходит без него.
--   • Госномер, марка и модель в ai.repairs не маскируются через ai.can('fleet'):
--     мастеру без «Автопарка» их намеренно отдаёт workshop_repair_vehicles (248,
--     спек § 4.5). Витрина показывает подмножество того же (прецедент — 216, штрафы и
--     ДТП); маска оставила бы мастера с ремонтами «неизвестной машины».
--   • Перечисления в витринах отданы текстом (stage, category, unit, status,
--     last_check_result): каталог ассистента обещает text, и `stage like …` или
--     string_agg(stage, …) по enum падали бы. Прежняя мысль — оставить repair_stage,
--     чтобы запрос по старому значению ('open') падал, а не молчал, — снята на ревью:
--     каталог обязан говорить правду о типе.
--   • Все три вью — with (security_barrier = true). Без него условие из запроса
--     человека планировщик вправе опустить под фильтр фирмы и вычислить на чужих
--     строках, а упавшее выражение (`description::int`) выносит чужой текст в сообщении
--     об ошибке. Фильтр фирмы стоит ВНУТРИ вью (materialized CTE + соединение по
--     company_id), барьер закрывает его от условий снаружи. Остальные витрины ai.*
--     получат барьер отдельной миграцией.
--   • Даты из отметок времени (started_on, finished_on, cancelled_on) и «сегодня» для
--     days_to_uvv считаются по часам организации запроса (у депо может быть свой пояс), как на
--     экранах; у локаций одной фирмы пояс обычно общий.
--   • ai.equipment считает срок UVV как экран (src/lib/workshop/logic.ts, uvvState):
--     от последней ПРОЙДЕННОЙ проверки; пройденной нет — от самой ранней записи
--     журнала; записей нет — от дня заведения единицы. Проверка с замечаниями срок не
--     двигает и видна как defect_open.
--   • ai.stock: below_minimum — только при заданном минимуме (isLowStock), минус —
--     отдельным флагом negative_stock (isStockMismatch); последняя цена — последний
--     приход с ценой, как на экране склада.
--   • Код отказа 'depot_has_repairs' — в стиле 'depot_has_inventory' (2BP01 + DETAIL).
--     Экран платформы переводит его ключом errDepotHasRepairs (тем же коммитом, что
--     правка этой миграции по ревью). Следствие, которое стоит знать: депо, где осталась
--     архивная карточка машины (в том числе переданной в связанную фирму) с ремонтом, по
--     которому списывали со склада, не удалить, пока эту карточку не перенесут в другую
--     локацию — ремонты переданной машины остаются при ней (237).
--   • ai.run_query (тело 248 = 239 + флаг kepwise.repair_rpc) пересоздана с одной
--     правкой — как исполняется запрос. Функция выдана authenticated и зовётся и мимо
--     ассистента, напрямую через API; сырая ошибка базы выносила содержимое строк чужой
--     фирмы из любой вью ai.* без security_barrier («invalid input syntax …:
--     "<значение>"», «relation "<значение>" does not exist» и т. п.). Теперь:
--     фаза 1 — разбор без строк (PREPARE; не EXPLAIN — планировщик применяет операторы
--     к образцам значений из статистики), её ошибки идут дословно: это текст самого
--     запроса и имена каталога; фаза 2 — исполнение, ошибка ЛЮБОГО класса уходит с тем
--     же SQLSTATE и постоянным текстом ('ai_data_error' для класса 22, иначе
--     'ai_query_failed'); дословно проходят только отказы гейта (42501: not_a_member,
--     ai_org_not_set, module_forbidden:<модуль из закрытого списка>) и тайм-аут (57014).
--     Запрос человека не вызывает функций схем ai и public: ни по имени, ни со схемой, ни
--     склеив имя в кавычках с соседним токеном — любая двойная кавычка (и доллар) в тексте
--     запроса сама по себе отказ (раунд 5), а правила границы слова идут по тексту и с
--     кавычками-как-пробелами. Иначе ai.require_org, вписывающая в отказ свой аргумент,
--     вынесла бы закодированное значение чужой строки дословно.
--     Что остаётся — и это шире одного бита. (а) SQLSTATE исходной ошибки сохраняется, и
--     запрос разводит значение строки по разным кодам (22012, 22003, 22P02, 22007, 2201B,
--     42P01, 42704, 54000 …) — несколько бит. (б) «Ленивая вью»: `case when <условие на
--     строку> then exists (select 1 from ai.<вью модуля, которого у вызывающего нет>) end`
--     поднимает настоящий module_forbidden:<ключ> по условию — около бита на запрос, тот же
--     класс, что и код ошибки. Сверх того — время ответа и число строк. Коды не схлопнуты
--     намеренно: по подклассу 22 ассистент подсказывает модели, что исправить. Канал
--     убирает только security_barrier на КАЖДОЙ вью ai.* — отдельной миграцией; до неё это
--     осознанный компромисс.
--   • delete_organization_cascade больше не зависит от порядка системных триггеров
--     ключей: инвентарь головы без депо уходит явно, как у головы с депо (см. тело).
--
-- Повторный запуск безопасен: create or replace, drop view if exists + create.
-- Данные не трогает. Модуль доступа: 'maintenance'.

begin;

-- ── 0. Страж запуска ─────────────────────────────────────────────────────────
do $$
begin
  if not exists (
    select 1 from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname = 'repair_sync_vehicle_status'
  ) or not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'repair_parts' and column_name = 'removed_at'
  ) or not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'workshop_items' and column_name = 'company_id'
  ) then
    raise exception 'migration_249_needs_248'
      using detail = 'Сначала 246, 247 и 248: нет функций этапов ремонта или новой схемы мастерской.';
  end if;
end $$;

-- ═══ 1. Переезд машины между локациями ══════════════════════════════════════
-- Тело — из 187 дословно; логика не менялась (она и после 247 верна), обновлены
-- комментарии о складе и добавлены пояснения про новые таблицы. Права на функцию
-- (132) create or replace сохраняет — как в 150, 174, 187, здесь они не повторяются.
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

-- ═══ 2. Передача в связанную фирму: открытый ремонт — это new | in_progress ══
-- Тело — из 237 дословно, изменено одно условие. revoke/grant повторены как в 237.
create or replace function public.vehicle_transfer_preview(p_vehicle uuid, p_target uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me uuid := public.verified_uid();
  v public.vehicles%rowtype;
  v_src_company uuid;
  v_tgt_company uuid;
  v_tz text;
  v_today date;
  v_unsigned_on text;
  v_key uuid;
  v_ret public.vehicles%rowtype;
  v_is_return boolean := false;
  v_landing uuid;
  v_blockers text[] := '{}';
  v_linked boolean;
  v_allowed boolean;
  v_open boolean;
  v_ret_open boolean;
  v_fleet_after text;
  v_seq integer;
  v_guard integer := 0;
  v_fx record;
  v_goes jsonb;
  v_stays jsonb;
  v_changes jsonb;
  v_docs_to_copy jsonb;
  v_points_matched integer := 0;
  v_points_unmatched integer := 0;
  v_marks_go integer := 0;
  v_marks_left integer := 0;
begin
  if p_vehicle is null or p_target is null then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;

  select * into v from public.vehicles where id = p_vehicle;
  if not found or v.is_archived or v_me is null
     or not public.current_user_has_module(v.organization_id, 'fleet') then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  select coalesce(o.parent_id, o.id), coalesce(o.timezone, 'Europe/Berlin')
    into v_src_company, v_tz
    from public.organizations o where o.id = v.organization_id;
  v_today := (now() at time zone v_tz)::date;
  select coalesce(o.parent_id, o.id) into v_tgt_company
    from public.organizations o where o.id = p_target;
  if v_tgt_company is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_tgt_company = v_src_company then
    raise exception 'same_company' using errcode = '22023';
  end if;

  -- Связка: только активная (linked_company_ids смотрит status = 'active').
  v_linked := v_tgt_company in (select public.linked_company_ids(v.organization_id));
  if not v_linked then
    v_blockers := v_blockers || 'link_inactive'::text;
  end if;

  -- Возврат: архивная машина фирмы-получателя с тем же ключом объекта. Ищем
  -- только в связанной фирме: без активной связки её автопарк не наше дело.
  v_key := public.transfer_object_key('vehicle', p_vehicle);
  if v_linked and v_key is not null then
    select r.* into v_ret
      from public.vehicles r
     where r.organization_id in (select public.company_org_ids(v_tgt_company))
       and r.is_archived
       and r.id in (select t.source_id from public.company_transfers t
                     where t.kind = 'vehicle' and t.object_key = v_key
                    union
                    select t.target_id from public.company_transfers t
                     where t.kind = 'vehicle' and t.object_key = v_key)
     order by r.archived_at desc nulls last
     limit 1;
    v_is_return := found;
  end if;
  v_landing := case when v_is_return then v_ret.organization_id else p_target end;

  v_allowed := public.transfer_can_edit(v.organization_id, 'fleet')
               and public.transfer_can_edit(v_landing, 'fleet');
  if not v_allowed then
    v_blockers := v_blockers || 'forbidden'::text;
  end if;
  -- Данные фирмы-получателя считаем и отдаём только при активной связке и праве
  -- в обеих организациях: иначе превью стало бы окном в автопарк чужой фирмы.
  v_open := v_linked and v_allowed;
  v_ret_open := v_open and v_is_return;

  -- Незакрытые дела у А.
  if v.assigned_employee_id is not null then
    v_blockers := v_blockers || 'handed_out'::text;
  end if;
  -- 249: этапы 247 — открыт ремонт «новый» или «в работе»; завершённый и отменённый
  -- не держат (значения 'open' в repair_stage нет: прежнее условие роняло превью).
  if exists (select 1 from public.repairs r
              where r.vehicle_id = p_vehicle and r.status in ('new', 'in_progress')) then
    v_blockers := v_blockers || 'open_repairs'::text;
  end if;
  -- Со значением — день самого раннего такого акта (решение AA): у импортированного
  -- акта напоминания нет, и без даты человек не нашёл бы, что дозаполнять.
  select to_char(min((i.created_at at time zone v_tz)::date), 'YYYY-MM-DD') into v_unsigned_on
    from public.vehicle_damage_inspections i
   where i.vehicle_id = p_vehicle
     and (i.status = 'draft'
          or (i.origin = 'inspection'
              and not exists (select 1 from public.vehicle_damage_signatures s
                               where s.inspection_id = i.id and s.role = 'inspector')));
  if v_unsigned_on is not null then
    v_blockers := v_blockers || ('unsigned_damage:' || v_unsigned_on);
  end if;
  if exists (select 1 from public.vehicle_tasks k where k.vehicle_id = p_vehicle and k.status = 'open') then
    v_blockers := v_blockers || 'open_tasks'::text;
  end if;

  if v_open then
    if exists (select 1 from public.vehicles t
                where t.organization_id in (select public.company_org_ids(v_tgt_company))
                  and not t.is_archived
                  and public.transfer_plate_key(t.plate_number) = public.transfer_plate_key(v.plate_number)) then
      v_blockers := v_blockers || ('plate_taken:' || v.plate_number);
    end if;
    if nullif(btrim(coalesce(v.vin, '')), '') is not null
       and exists (select 1 from public.vehicles t
                    where t.organization_id in (select public.company_org_ids(v_tgt_company))
                      and not t.is_archived
                      and upper(btrim(t.vin)) = upper(btrim(v.vin))) then
      v_blockers := v_blockers || ('vin_taken:' || v.vin);
    end if;

    if v_is_return then
      v_fleet_after := v_ret.fleet_number;
    else
      -- Тот же счёт, что у next_free_fleet_number (174), без сдвига счётчика.
      select vehicle_seq into v_seq from public.organizations where id = p_target;
      loop
        v_seq := coalesce(v_seq, 0) + 1;
        exit when not exists (select 1 from public.vehicles
                               where organization_id = p_target and fleet_number = v_seq::text);
        v_guard := v_guard + 1;
        exit when v_guard > 100000;
      end loop;
      v_fleet_after := v_seq::text;
    end if;

    -- Регламент: пункт Б с той же маркой/моделью/названием, годы — как itemAppliesTo.
    select count(*) filter (where ti.id is not null), count(*) filter (where ti.id is null)
      into v_points_matched, v_points_unmatched
      from public.vehicle_service_points p
      join public.service_plan_items si on si.id = p.item_id
      left join lateral (
        select x.id from public.service_plan_items x
         where x.company_id = v_tgt_company and x.archived_at is null
           and x.make_key = si.make_key and x.model_key = si.model_key and x.title_key = si.title_key
           and ((x.year_from is null and x.year_to is null)
                or (v.year is not null
                    and (x.year_from is null or v.year >= x.year_from)
                    and (x.year_to is null or v.year <= x.year_to)))
         order by x.year_from desc nulls last, x.id
         limit 1
      ) ti on true
     where p.vehicle_id = p_vehicle;
  end if;

  -- Повреждения: при возврате — без отметок, которые там уже открыты.
  select count(*) into v_marks_go
    from public.transfer_open_damage_marks(p_vehicle) m
   where not v_ret_open or not exists (
     select 1 from public.transfer_open_damage_marks(v_ret.id) o
      where o.view = m.view and o.zone_id = m.zone_id and o.label = m.label
        and o.damage_type is not distinct from m.damage_type
        and o.mark_kind is not distinct from m.mark_kind
        and o.points is not distinct from m.points);
  if v_ret_open then
    select count(*) into v_marks_left
      from public.transfer_open_damage_marks(v_ret.id) o
     where not exists (
       select 1 from public.transfer_open_damage_marks(p_vehicle) m
        where o.view = m.view and o.zone_id = m.zone_id and o.label = m.label
          and o.damage_type is not distinct from m.damage_type
          and o.mark_kind is not distinct from m.mark_kind
          and o.points is not distinct from m.points);
  end if;

  select * into v_fx from public.transfer_fx_state(p_vehicle);

  -- Документы закрытого списка; при возврате — без тех, что уже есть.
  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'storage_path', d.file_path, 'doc_type', d.doc_type)
                            order by d.doc_type, d.id)
                    filter (where d.file_path is not null), '[]'::jsonb)
    into v_docs_to_copy
    from public.vehicle_documents d
   where v_open and d.vehicle_id = p_vehicle and d.doc_type in ('tuv_hu', 'warranty')
     and (not v_ret_open or not exists (
       select 1 from public.vehicle_documents e
        where e.vehicle_id = v_ret.id and e.doc_type = d.doc_type
          and e.expires_on is not distinct from d.expires_on));

  v_goes := jsonb_build_object(
    'plate_number', v.plate_number,
    'vin', v.vin,
    'make', v.make,
    'model', v.model,
    'year', v.year,
    'odometer', v.current_odometer,
    'documents', (
      select coalesce(jsonb_agg(jsonb_build_object('doc_type', d.doc_type, 'expires_on', d.expires_on,
                                                   'has_file', d.file_path is not null)
                                order by d.doc_type, d.id), '[]'::jsonb)
        from public.vehicle_documents d
       where d.vehicle_id = p_vehicle and d.doc_type in ('tuv_hu', 'warranty')
         and (not v_ret_open or not exists (
           select 1 from public.vehicle_documents e
            where e.vehicle_id = v_ret.id and e.doc_type = d.doc_type
              and e.expires_on is not distinct from d.expires_on))),
    'service_points', case when v_open then v_points_matched end,
    'fire_extinguisher_due', v_fx.due,
    'damage_marks', v_marks_go
  );

  v_stays := jsonb_build_object(
    'fuel_entries', (select count(*) from public.fuel_entries where vehicle_id = p_vehicle),
    'repairs', (select count(*) from public.repairs where vehicle_id = p_vehicle),
    -- Строки «перенесённый срок огнетушителя» (origin = 'transfer') — не обходы.
    'inspections', (select count(*) from public.vehicle_inspections
                     where vehicle_id = p_vehicle and voided_at is null and origin = 'inspection'),
    -- Снимок, перенесённый при прошлой передаче, — не акт; считаем только акты.
    'damage_reports', (select count(*) from public.vehicle_damage_inspections
                        where vehicle_id = p_vehicle and status = 'submitted' and origin = 'inspection'),
    'handovers', (select count(*) from public.vehicle_handovers where vehicle_id = p_vehicle and status = 'submitted'),
    'accidents', (select count(*) from public.accidents where vehicle_id = p_vehicle),
    'fines', (select count(*) from public.fines where vehicle_id = p_vehicle),
    'insurance_policies', (select count(*) from public.insurance_policies where vehicle_id = p_vehicle),
    'documents_staying', (select count(*) from public.vehicle_documents
                           where vehicle_id = p_vehicle and doc_type not in ('tuv_hu', 'warranty')),
    'tasks', (select count(*) from public.vehicle_tasks where vehicle_id = p_vehicle)
  );

  v_changes := jsonb_build_object(
    'fleet_number_before', v.fleet_number,
    'fleet_number_after', v_fleet_after,
    'tour_cleared', v.tour_id is not null or nullif(btrim(coalesce(v.gls_tour_number, '')), '') is not null,
    'day_marks_removed', (
      select coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'code', d.code) order by d.day), '[]'::jsonb)
        from (select distinct on (m.day) m.day, m.code
                from public.vehicle_day_marks m
               where m.vehicle_id = p_vehicle and m.day > v_today
               order by m.day, m.created_at desc, m.id desc) d
       where d.code is not null),
    'service_points_unmatched', case when v_open then v_points_unmatched end,
    'tracker_stays', exists (select 1 from public.vehicle_telematics_map t where t.vehicle_id = p_vehicle),
    'marks_left_open', case when v_ret_open then v_marks_left when v_open then 0 end
  );

  return jsonb_build_object(
    'goes', v_goes,
    'stays', v_stays,
    'changes', v_changes,
    'blockers', to_jsonb(v_blockers),
    'is_return', case when v_open then v_is_return end,
    'target_org', case when v_open then v_landing end,
    'target_vehicle_id', case when v_ret_open then v_ret.id end,
    'documents_to_copy', v_docs_to_copy
  );
end;
$$;
revoke all on function public.vehicle_transfer_preview(uuid, uuid) from public, anon;
grant execute on function public.vehicle_transfer_preview(uuid, uuid) to authenticated;

-- ═══ 3. Удаление организации: ремонты и склад мастерской ════════════════════
-- Тело — из 240 дословно плюс два блока «249». revoke/grant повторены как в 230/232/240
-- (только service_role).
create or replace function public.delete_organization_cascade(p_org uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  v_parent uuid;
  v_demo boolean;
  v_places uuid[];
begin
  -- Второй рубеж к отозванным правам: служебный ключ (роль service_role, JWT
  -- без субъекта) или вошедший платформенный админ.
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role')
       <> 'service_role'
     and not public.is_platform_admin() then
    raise exception 'not_platform_admin' using errcode = '42501';
  end if;

  -- 230: заправки фирмы лежат в голове и ссылаются на карты и машины депо. Удалить депо —
  -- погасить эти привязки (on delete set null) и потерять след для HGB. Сначала переносят
  -- машины и карты в другую локацию; удаление компании целиком этой проверки не касается.
  select parent_id into v_parent from public.organizations where id = p_org;
  if v_parent is not null and exists (
       select 1 from public.fuel_transactions t
        where t.organization_id in (select o.id from public.organizations o where o.id = v_parent or o.parent_id = v_parent)
          and (t.card_id in (select c.id from public.fuel_cards c where c.organization_id = p_org)
            or t.vehicle_id in (select v.id from public.vehicles v where v.organization_id = p_org)
            or t.vehicle_override_id in (select v.id from public.vehicles v where v.organization_id = p_org)
            -- Сотрудники депо уходят вместе с ним, а «кто заправлял» — тот же след HGB.
            or t.employee_id in (select e.id from public.employees e where e.organization_id = p_org))) then
    raise exception 'depot_has_fuel' using errcode = '2BP01';
  end if;

  -- 232: учёт рабочего времени депо (дни, журнал) — § 17 MiLoG, хранить 2 года. Каскад
  -- от организации стёр бы его молча, вместе с журналом «кто исправил». Сначала
  -- переводят людей в другую локацию (учёт едет за сотрудником, move_employee_to_location);
  -- удаление компании целиком этой проверки не касается, как и `depot_has_fuel`.
  if v_parent is not null and (
       exists (select 1 from public.worktime_days d where d.organization_id = p_org)
       or exists (select 1 from public.worktime_events e where e.organization_id = p_org)) then
    raise exception 'depot_has_worktime' using errcode = '2BP01';
  end if;

  -- 240: места депо (место-локация и комнаты) лежат на голове и держат вещи, строки и
  -- отметки пересчётов фирмы. Протоколы, списанные вещи и файлы — след на 10 лет
  -- (§ 257 HGB, § 147 AO): удалить такое депо нельзя вовсе — DETAIL 'records'. Живые
  -- вещи переносят в другое место — DETAIL 'items'. Демо-площадка (is_demo) уходит
  -- вместе с вещами своих комнат: данные выдуманы, ночной сброс удаляет её раньше головы.
  if v_parent is not null then
    select coalesce(o.is_demo, false) into v_demo from public.organizations o where o.id = p_org;
    select coalesce(array_agg(p.id), '{}'::uuid[]) into v_places
      from public.inventory_places p where p.location_org_id = p_org;
    if not v_demo then
      if exists (select 1 from public.inventory_counts c where c.organization_id = p_org)
         or exists (select 1 from public.inventory_count_lines l where l.organization_id = p_org)
         or exists (select 1 from public.inventory_count_entries e where e.organization_id = p_org)
         or exists (select 1 from public.inventory_count_signatures s where s.organization_id = p_org)
         or exists (select 1 from public.inventory_count_report_hashes h where h.organization_id = p_org)
         or exists (select 1 from public.inventory_count_lines l
                     where l.organization_id in (select o.id from public.organizations o where o.id = v_parent or o.parent_id = v_parent)
                       and l.place_id = any (v_places))
         or exists (select 1 from public.inventory_count_entries e
                     where e.organization_id in (select o.id from public.organizations o where o.id = v_parent or o.parent_id = v_parent)
                       and e.found_place_id = any (v_places))
         or exists (select 1 from public.inventory_items i
                     where i.place_id = any (v_places) and i.status = 'disposed')
         or exists (select 1 from public.inventory_items i
                     where i.company_id = v_parent
                       and (i.photo_path like p_org::text || '/%' or i.receipt_path like p_org::text || '/%')) then
        raise exception 'depot_has_inventory' using errcode = '2BP01', detail = 'records';
      end if;
      if exists (select 1 from public.inventory_items i where i.place_id = any (v_places)) then
        raise exception 'depot_has_inventory' using errcode = '2BP01', detail = 'items';
      end if;
    end if;
  end if;

  -- 249: ремонты депо едут каскадом за его машинами, а движения склада лежат на голове
  -- и держат запчасть внешним ключом (247, on delete restrict): списание со склада —
  -- след, который не стирают. Раньше такое удаление падало сырой ошибкой ключа.
  -- Машины сначала переносят в другую локацию (move_vehicle_to_location — ремонты едут
  -- за ними). Демо-площадка уходит вместе со своими списаниями (данные выдуманы, ночной
  -- сброс удаляет площадки раньше головы); удаление компании целиком проверки не касается.
  if v_parent is not null then
    if coalesce(v_demo, false) then
      delete from public.workshop_movements m
       where m.repair_part_id in (
         select p.id from public.repair_parts p
          where p.organization_id = p_org
             or p.repair_id in (select r.id from public.repairs r
                                 where r.organization_id = p_org
                                    or r.vehicle_id in (select v.id from public.vehicles v
                                                         where v.organization_id = p_org)));
    elsif exists (
      select 1
        from public.workshop_movements m
        join public.repair_parts p on p.id = m.repair_part_id
       where p.organization_id = p_org
          or p.repair_id in (select r.id from public.repairs r
                              where r.organization_id = p_org
                                 or r.vehicle_id in (select v.id from public.vehicles v
                                                      where v.organization_id = p_org))) then
      raise exception 'depot_has_repairs' using errcode = '2BP01', detail = 'stock_history';
    end if;
  end if;

  perform set_config('kepwise.org_delete', 'on', true);

  -- 249: мастерская фирмы — на голове. Каскад от организации идёт по таблицам в
  -- произвольном порядке, а два ключа 247 — restrict: движение склада держит запчасть
  -- (workshop_movements.repair_part_id), запчасть держит позицию (repair_parts.item_id).
  -- Поэтому при удалении компании (с депо или без) сначала уходят движения, потом
  -- запчасти — до удаления депо (их машины тянут ремонты) и до каскада головы.
  if v_parent is null then
    delete from public.workshop_movements m where m.company_id = p_org;
    delete from public.repair_parts p where p.company_id = p_org;
  end if;

  -- Удаление компании целиком (голова с депо): parent_id on delete restrict требует
  -- убрать депо раньше головы — здесь же, в одной операции, без проверок депо выше
  -- (топливо, рабочее время, инвентарь держат след, пока фирма живёт; удаляется фирма
  -- целиком). Инвентарь фирмы лежит на голове и ссылается на места депо (FK вещей,
  -- строк, отметок и журнала) — он уходит первым, затем депо, затем голова.
  -- 249: ветка идёт и для головы БЕЗ депо. Раньше такая голова уходила одним каскадом,
  -- и проходил ли он, зависело от порядка системных триггеров ключей: место-локация
  -- головы держит её ключом inventory_places.location_org_id (NO ACTION), а удаляет это
  -- место каскад по organization_id. В базе, собранной миграциями, каскад идёт раньше
  -- проверки; после восстановления из дампа — позже, и компанию без депо удалить было
  -- нельзя. Теперь инвентарь головы уходит явно, в том же порядке, что у головы с депо
  -- (отметки → строки → подписи → хэши → журнал → вещи → пересчёты → места). Правила не
  -- меняются: удаление компании целиком и раньше не проверяло следы инвентаря, отказ
  -- depot_has_inventory касается только депо и стоит выше.
  if v_parent is null then
    delete from public.inventory_count_entries e
     where e.organization_id in (select o.id from public.organizations o where o.id = p_org or o.parent_id = p_org);
    delete from public.inventory_count_lines l
     where l.organization_id in (select o.id from public.organizations o where o.id = p_org or o.parent_id = p_org);
    delete from public.inventory_count_signatures s
     where s.organization_id in (select o.id from public.organizations o where o.id = p_org or o.parent_id = p_org);
    delete from public.inventory_count_report_hashes h
     where h.organization_id in (select o.id from public.organizations o where o.id = p_org or o.parent_id = p_org);
    delete from public.inventory_events e
     where e.organization_id in (select o.id from public.organizations o where o.id = p_org or o.parent_id = p_org);
    delete from public.inventory_items i
     where i.organization_id in (select o.id from public.organizations o where o.id = p_org or o.parent_id = p_org);
    delete from public.inventory_counts c
     where c.organization_id in (select o.id from public.organizations o where o.id = p_org or o.parent_id = p_org);
    delete from public.inventory_places p
     where p.organization_id in (select o.id from public.organizations o where o.id = p_org or o.parent_id = p_org)
        or p.location_org_id in (select o.id from public.organizations o where o.parent_id = p_org);
    delete from public.organizations o where o.parent_id = p_org;
  end if;

  if v_parent is not null and cardinality(v_places) > 0 then
    if v_demo then
      delete from public.inventory_count_entries e
       where e.found_place_id = any (v_places)
          or e.line_id in (select l.id from public.inventory_count_lines l where l.place_id = any (v_places));
      delete from public.inventory_count_lines l where l.place_id = any (v_places);
      delete from public.inventory_items i where i.place_id = any (v_places);
    end if;
    delete from public.inventory_places p where p.kind = 'room' and p.location_org_id = p_org;
    delete from public.inventory_places p where p.kind = 'location' and p.location_org_id = p_org;
  end if;
  delete from public.organizations where id = p_org;
  perform set_config('kepwise.org_delete', 'off', true);
end;
$fn$;
revoke all on function public.delete_organization_cascade(uuid) from public, anon, authenticated;
grant execute on function public.delete_organization_cascade(uuid) to service_role;

-- ═══ 4. Витрины ассистента ══════════════════════════════════════════════════
-- Владелец — postgres (RLS нижних таблиц не работает), поэтому фильтр внутри —
-- граница безопасности. Читает их только ai_reader — через ai.run_query.

/*
 * Ремонты фирмы. Строка = ремонт или «записанная работа» (kind). Суммы считает
 * база: детали — только живые строки (removed_at is null), количество × цена.
 * Машина присоединяется С ПРИВЯЗКОЙ К ОРГАНИЗАЦИИ ремонта (как 160): ремонт,
 * указывающий на машину другой организации, не отдаёт её номер.
 * started_on / finished_on / cancelled_on — дата отметки времени по часам организации
 * запроса, не по UTC и не по поясу локации машины; occurred_on — дата как введена.
 * security_barrier: условия из запроса человека не опускаются под фильтр фирмы.
 */
drop view if exists ai.repairs;
create view ai.repairs with (security_barrier = true) as
with org as materialized (
  select coalesce(o.parent_id, o.id) as company_id,
         coalesce(nullif(o.timezone, ''), 'Europe/Berlin') as tz
    from public.organizations o
   where o.id = ai.require_org('maintenance')
)
select
  v.plate_number,
  v.make,
  v.model,
  coalesce(nullif(lo.location_name, ''), lo.name) as location,
  v.is_archived as vehicle_archived,
  r.kind,
  r.cause,
  r.status::text as stage,
  r.description,
  r.occurred_on,
  (r.started_at at time zone org.tz)::date as started_on,
  (r.finished_at at time zone org.tz)::date as finished_on,
  (r.cancelled_at at time zone org.tz)::date as cancelled_on,
  r.cancel_reason,
  r.odometer,
  r.finished_odometer,
  r.is_external,
  r.service_name,
  r.under_warranty,
  r.work_warranty_until,
  r.labor_cost,
  coalesce(p.parts_cost, 0) as parts_cost,
  coalesce(p.parts_without_price, 0) as parts_without_price,
  -- Полная стоимость: работа плюс живые детали. Деталь с неизвестной ценой входит нулём.
  r.labor_cost + coalesce(p.parts_cost, 0) as total_cost
from org
join public.repairs r on r.company_id = org.company_id
join public.vehicles v on v.id = r.vehicle_id and v.organization_id = r.organization_id
join public.organizations lo on lo.id = r.organization_id
left join lateral (
  select round(sum(rp.quantity * rp.unit_price), 2) as parts_cost,
         (count(*) filter (where not rp.price_known))::int as parts_without_price
    from public.repair_parts rp
   where rp.repair_id = r.id and rp.removed_at is null
) p on true;

/*
 * Склад фирмы. Остаток не хранится — считается из журнала движений, как на экране
 * (src/lib/workshop/logic.ts: stockBalance, isLowStock, isStockMismatch, stockValue).
 */
drop view if exists ai.stock;
create view ai.stock with (security_barrier = true) as
with org as materialized (
  select coalesce(o.parent_id, o.id) as company_id
    from public.organizations o
   where o.id = ai.require_org('maintenance')
)
select
  i.name,
  i.category::text as category,
  i.unit::text as unit,
  i.part_number,
  i.min_quantity,
  coalesce(mv.stock, 0) as stock,
  (i.min_quantity > 0 and coalesce(mv.stock, 0) < i.min_quantity) as below_minimum,
  coalesce(mv.stock, 0) < 0 as negative_stock,
  lp.last_price,
  -- Оценка остатка: только положительный остаток и только при известной цене.
  case when coalesce(mv.stock, 0) > 0 and lp.last_price is not null
       then round(mv.stock * lp.last_price, 2) else 0 end as stock_value
from org
join public.workshop_items i on i.company_id = org.company_id
left join lateral (
  select sum(case when m.kind = 'in' then m.quantity else -m.quantity end) as stock
    from public.workshop_movements m
   where m.item_id = i.id and m.company_id = i.company_id
) mv on true
left join lateral (
  select m.unit_price as last_price
    from public.workshop_movements m
   where m.item_id = i.id and m.company_id = i.company_id
     and m.kind = 'in' and m.unit_price is not null
   order by m.occurred_on desc, m.created_at desc, m.id
   limit 1
) lp on true
where i.archived_at is null;

/*
 * Оборудование фирмы. Срок следующей UVV — от последней ПРОЙДЕННОЙ проверки (M4,
 * 27.09): проверка с замечаниями срок не двигает. Пройденной нет — от самой ранней
 * записи журнала, записей нет — от дня заведения единицы (T4). «Сегодня» для days_to_uvv — в поясе
 * фирмы (ai.org_today, 216).
 */
drop view if exists ai.equipment;
create view ai.equipment with (security_barrier = true) as
with org as materialized (
  select coalesce(o.parent_id, o.id) as company_id,
         coalesce(nullif(o.timezone, ''), 'Europe/Berlin') as tz
    from public.organizations o
   where o.id = ai.require_org('maintenance')
)
select
  q.name,
  q.description,
  q.purchased_on,
  q.purchase_cost,
  q.supplier,
  q.serial_number,
  q.status::text as status,
  q.warranty_until,
  q.uvv_interval_months,
  ch.last_check,
  ch.last_check_result::text as last_check_result,
  ch.last_passed_check,
  coalesce(ch.last_check_result <> 'passed', false) as defect_open,
  nx.next_uvv,
  nx.next_uvv - ai.org_today() as days_to_uvv
from org
join public.workshop_equipment q on q.company_id = org.company_id
left join lateral (
  select
    (array_agg(c.checked_on order by c.checked_on desc, c.created_at desc, c.id))[1] as last_check,
    (array_agg(c.result order by c.checked_on desc, c.created_at desc, c.id))[1] as last_check_result,
    max(c.checked_on) filter (where c.result = 'passed') as last_passed_check,
    min(c.checked_on) as first_check
    from public.workshop_equipment_checks c
   where c.equipment_id = q.id and c.company_id = q.company_id
) ch on true
left join lateral (
  select case when q.uvv_interval_months is not null
              then (coalesce(ch.last_passed_check, ch.first_check, (q.created_at at time zone org.tz)::date)
                    + make_interval(months => q.uvv_interval_months))::date
         end as next_uvv
) nx on true;

-- Права: читать витрины может только исполнитель (105). authenticated намеренно НЕ
-- получает select: единственный путь к данным — ai.run_query.
revoke all on ai.repairs, ai.stock, ai.equipment from public, anon, authenticated;
grant select on ai.repairs, ai.stock, ai.equipment to ai_reader;

-- ═══ 5. ai.run_query: ошибки исполнения без значений строк ══════════════════
-- Тело — из 248 дословно (то есть 239 + 'kepwise.repair_rpc' в v_watch), изменено одно
-- место — исполнение запроса: сначала разбор без строк (PREPARE), ошибки которого идут
-- дословно, затем исполнение, любая ошибка которого уходит наружу с тем же SQLSTATE и
-- постоянным текстом. Все проверки текста, тайм-аут, список настроек, владелец и права —
-- прежние; alter owner / revoke / grant повторены как в 248.
create or replace function ai.run_query(p_sql text, p_org uuid, p_limit int default 200)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ai, public, pg_temp
as $$
declare
  v_sql text;
  v_probe text;
  v_out jsonb;
  v_before text;
  v_after text;
  v_state text;
  v_msg text;
  v_exec text;
  v_words text;
  v_fn_re text;
  -- 249: помощники слоя ai — в запросе человека их имён с вызовом быть не должно.
  v_helpers constant text[] := array[
    'require_org', 'member_of', 'member_has_module', 'can', 'can_see_employee', 'can_see_vehicle',
    'org_today', 'qualified_names_ok', 'run_query'
  ];
  -- 249: модули, на которые вью ai.* зовут ai.require_org, — только их отказ уходит дословно.
  v_modules constant text[] := array[
    'claims', 'compliance', 'fleet', 'fuel', 'hr', 'incidents', 'inspection', 'insurance',
    'maintenance', 'marktzugang', 'scheduling'
  ];
  -- 239: настройки, на которых держатся права и стражи. Новый флаг — сюда.
  v_watch constant text[] := array[
    'request.jwt.claims', 'request.jwt.claim', 'request.jwt.claim.sub', 'request.jwt.claim.role',
    'request.jwt.claim.aal', 'role',
    'kepwise.ai_org', 'kepwise.chat_erase', 'kepwise.chat_events_purge', 'kepwise.company_transfer',
    'kepwise.fuel_station_merge', 'kepwise.inventory_count_id', 'kepwise.inventory_move_into_count',
    'kepwise.inventory_restore', 'kepwise.inventory_rpc', 'kepwise.invoice_rollback', 'kepwise.move',
    'kepwise.org_delete', 'kepwise.pay_erase', 'kepwise.renumber', 'kepwise.repair_rpc', 'kepwise.sick_leave_delete',
    'kepwise.worktime_purge'
  ];
begin
  if not ai.member_of(p_org) then
    raise exception 'not_a_member' using errcode = '42501';
  end if;

  -- Хвостовая точка с запятой у модели допустима, но ломает обёртку подзапросом.
  v_sql := regexp_replace(coalesce(p_sql, ''), '\s*;\s*$', '');
  -- Текст для проверок: без кавычек, иначе `"net".wake()` проходит мимо всего.
  v_probe := replace(v_sql, '"', '');

  -- 249 (раунд 5). Правила ниже с `\m` считают по тексту БЕЗ кавычек, а лексер видит
  -- `where"require_org"(…)` двумя токенами: склеенное с ключевым словом имя в кавычках
  -- (`where"require_org"` → `whererequire_org`) теряло границу слова и проходило мимо
  -- запрета. Двойные кавычки в запросе к вью ai.* не нужны вовсе: все колонки каталога
  -- (src/lib/assistant/datasets.ts) — строчные snake_case, псевдонимы тоже. Поэтому любая
  -- двойная кавычка — отказ: это снимает склейку как класс и делает второй проход (v_words)
  -- вторым слоем, а не единственным. Доллар тоже запрещаем: `$tag$…$tag$` прячет строку от
  -- фильтра, а `$1` исполнению всё равно не с чем связать.
  if position('"' in v_sql) > 0 or position('$' in v_sql) > 0 then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;
  -- Второй слой: все правила с границей слова — и по v_probe, и по v_words (кавычки →
  -- пробел). После запрета кавычек выше они совпадают, но страхуют на случай, если запрет
  -- однажды ослабят.
  v_words := replace(v_sql, '"', ' ');

  if v_probe !~* '^\s*(select|with)\s' then
    raise exception 'not_select' using errcode = '42501';
  end if;
  if v_probe ~ ';' then
    raise exception 'multiple_statements' using errcode = '42501';
  end if;
  if length(v_sql) > 4000 then
    raise exception 'too_long' using errcode = '42501';
  end if;

  if v_probe ~* '(set_config|\mset\M|\minto\M|\mcopy\M|\mcall\M|\mdo\M|\mtable\M|\mmerge\M|\mtruncate\M|\mgrant\M|\mrevoke\M|\minsert\M|\mupdate\M|\mdelete\M|\mdrop\M|\malter\M|\mcreate\M|pg_|information_schema|dblink|net\.|http_|\\)'
     or v_words ~* '(set_config|\mset\M|\minto\M|\mcopy\M|\mcall\M|\mdo\M|\mtable\M|\mmerge\M|\mtruncate\M|\mgrant\M|\mrevoke\M|\minsert\M|\mupdate\M|\mdelete\M|\mdrop\M|\malter\M|\mcreate\M|pg_|information_schema|dblink|net\.|http_|\\)' then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;

  -- 239: шаблоны `\*\/` и `-{2}` записаны так нарочно: SQL Editor Supabase режет
  -- строку по двойному дефису и концу блочного комментария даже внутри кавычек, и
  -- функция приходила в облако битой.
  -- 239: юникод-экранирование имён и строк (`U&"…"`, `U&'…'`, `UESCAPE`) прячет
  -- от фильтра любое слово; функции, исполняющие SQL из строки, прячут его в
  -- конкатенации; большие объекты читают файлы сервера.
  if v_probe ~* '(\mu&|uescape|_to_xml|to_xmlschema|\mts_stat\M|\mts_rewrite\M|\mlo_|current_setting|/\*|\*\/|-{2})'
     or v_words ~* '(\mu&|uescape|_to_xml|to_xmlschema|\mts_stat\M|\mts_rewrite\M|\mlo_|current_setting|/\*|\*\/|-{2})' then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;

  -- 249: запрос человека не вызывает НАШИХ функций — ни слоя ai, ни public. Из схемы ai
  -- ему положено одно: вью в FROM. Иначе функция с отказом, в текст которого попадает её
  -- аргумент, становится каналом: `ai.require_org(<закодированное значение строки>)` даёт
  -- 'module_forbidden:<значение>', а этот отказ уходит наружу дословно. Вызывать их можно и
  -- без схемы (search_path этой функции — ai, public), и через CTE с именем схемы
  -- (`with public as (…) select public.f()` проходит ai.qualified_names_ok), поэтому
  -- правил три, все по тексту без учёта регистра и пробелов и по ОБОИМ текстам (v_probe —
  -- кавычки вырезаны; v_words — кавычки заменены пробелом), а любая двойная кавычка уже
  -- отклонена выше; комментарии и юникод-экранирование — тоже:
  --   1) вызов с префиксом ai: `ai . имя (`;
  --   2) имена помощников слоя — списком в v_helpers (его сверяет сторож
  --      src/lib/qa/ai-run-query-escape.test.ts: пересоздание функции их не потеряет);
  --   3) имя ЛЮБОЙ функции схем ai и public по каталогу — новая функция закрыта сразу,
  --      без правки списка. Встроенные функции (count, sum, lower, to_char …) живут в
  --      другой схеме каталога и под правило не попадают.
  if v_probe ~* '\mai\s*\.\s*[a-z_0-9]+\s*\(' or v_words ~* '\mai\s*\.\s*[a-z_0-9]+\s*\(' then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;
  if v_probe ~* ('\m(' || array_to_string(v_helpers, '|') || ')\s*\(')
     or v_words ~* ('\m(' || array_to_string(v_helpers, '|') || ')\s*\(') then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;
  -- Имя любой функции схем ai и public — одной альтернацией из каталога (дешевле, чем
  -- regexp на имя; ~426 имён в один проход вместо 426 проходов), по обоим текстам.
  v_fn_re := (
    select '\m(' || string_agg(p.proname, '|') || ')\s*\('
      from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('ai', 'public') and p.proname ~ '^[a-z_0-9]+$'
  );
  if v_fn_re is not null and (v_probe ~* v_fn_re or v_words ~* v_fn_re) then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;

  if not ai.qualified_names_ok(v_sql) then
    raise exception 'unknown_relation' using errcode = '42501';
  end if;

  perform set_config('kepwise.ai_org', p_org::text, true);
  -- Тяжёлый разрез не должен занимать общую базу дольше, чем человек готов ждать.
  perform set_config('statement_timeout', '4s', true);

  -- 239: снимок настроек, которыми держатся права (кто я, фирма запроса, флаги
  -- стражей), — до выполнения; сверка — после. `current_setting(…, true)` не
  -- создаёт незаданную переменную, ложных срабатываний нет.
  select current_user || '|' || session_user || '|' ||
         string_agg(w || '=' || coalesce(current_setting(w, true), '<unset>'), ';' order by w)
    into v_before
    from unnest(v_watch) as w;

  -- 249. Две фазы. Ошибка, поднятая ПОКА ЧИТАЮТСЯ СТРОКИ, может нести значение строки в
  -- своём тексте — и не только класс 22: `plate::regclass` даёт 42P01 «relation "<значение>"
  -- does not exist», так же regtype / regproc / regrole (42704), домены (23514), переполнение
  -- (54000). У вью без security_barrier условие из запроса доходит и до строк чужой фирмы,
  -- а функция выдана каждому вошедшему и зовётся напрямую через API.
  v_exec := format(
    'select coalesce(jsonb_agg(t), ''[]''::jsonb) from (select * from (%s) q limit %s) t',
    v_sql,
    greatest(1, least(coalesce(p_limit, 200), 1000))
  );

  -- Фаза 1 — только разбор. PREPARE проводит запрос через разбор, анализ и переписывание
  -- вью и НЕ планирует и не исполняет его: строк не читает, функций не вызывает. Ошибки
  -- отсюда — синтаксис, неизвестная колонка или вью, несовпадение типов, плохой ЛИТЕРАЛ
  -- (`'abc'::int`: входная функция типа вызывается на тексте самого запроса) — называют
  -- только текст запроса и имена из каталога. Они нужны модели дословно, чтобы поправить
  -- запрос, и уходят наружу как есть.
  -- Почему не EXPLAIN: планировщик исполняет код. Он вычисляет stable-функции ради оценки
  -- (ai.require_org сработал бы уже там) и, главное, применяет оператор условия к образцам
  -- значений из pg_statistic — то есть к настоящим значениям строк, в том числе чужой
  -- фирмы; оператор, упавший на таком значении, вынес бы его в ошибке «фазы без строк»
  -- (проверено на копии: `explain … where t === 'x'` с оператором, который падает на
  -- значении, называет значение из статистики; PREPARE того же запроса проходит молча).
  -- Запрос сюда доходит одним оператором select | with (проверки выше), так что PREPARE
  -- не исполняет ничего чужого; имя постоянное, оператор снимается сразу же. Подготовленный
  -- оператор живёт вне транзакции, поэтому остаток от оборванного вызова убираем заранее.
  if exists (select 1 from pg_catalog.pg_prepared_statements s where s.name = 'kepwise_ai_probe') then
    execute 'deallocate kepwise_ai_probe';
  end if;
  execute 'prepare kepwise_ai_probe as ' || v_exec;
  execute 'deallocate kepwise_ai_probe';

  -- Фаза 2 — исполнение. Любая ошибка отсюда (планирование и чтение строк) уходит наружу
  -- с тем же SQLSTATE и постоянным текстом без значения: 'ai_data_error' для класса 22
  -- (приведение типа, переполнение, дата, деление на ноль), 'ai_query_failed' для
  -- остального. DETAIL, HINT и CONTEXT исходной ошибки не переносятся. Дословно проходят
  -- только отказы нашего же гейта — ai.require_org внутри вью: SQLSTATE 42501 и ровно
  -- 'ai_org_not_set', 'not_a_member' или 'module_forbidden:<ключ>' с ключом из ЗАКРЫТОГО
  -- списка v_modules. Шаблон «любые буквы после двоеточия» был бы каналом: require_org
  -- вписывает в отказ свой аргумент. Запрос человека вызвать её не может (правила выше),
  -- но список держит границу и без них. Определения ключей модулей в базе нет (они живут
  -- в jsonb organization_members.module_access и в src/types/database.ts), поэтому список
  -- здесь — единственное место: это модули, на которые вью ai.* зовут require_org. Новая
  -- вью на новом модуле — добавить ключ сюда, иначе её отказ выйдет как 'ai_query_failed'
  -- (закрыто по умолчанию).
  -- SQLSTATE исходной ошибки сохраняется намеренно: по подклассу 22 ассистент подсказывает
  -- модели, что не так (плохая дата, деление на ноль, переполнение). Цена названа в шапке.
  -- `when others` не ловит отмену запроса: тайм-аут (57014, «canceling statement due to
  -- statement timeout») выходит как был. Блок — подтранзакция: настройки выше
  -- (kepwise.ai_org, statement_timeout) поставлены до неё и остаются; что запрос успел
  -- изменить, откатывается вместе с ней, и функция выходит ошибкой, как и раньше.
  begin
    execute v_exec into v_out;
  exception
    when others then
      get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
      if v_state = '42501'
         and (v_msg in ('ai_org_not_set', 'not_a_member')
              or (left(v_msg, 17) = 'module_forbidden:' and substr(v_msg, 18) = any (v_modules))) then
        raise exception '%', v_msg using errcode = '42501';
      end if;
      if left(v_state, 2) = '22' then
        raise exception 'ai_data_error' using errcode = v_state;
      end if;
      raise exception 'ai_query_failed' using errcode = v_state;
  end;

  select current_user || '|' || session_user || '|' ||
         string_agg(w || '=' || coalesce(current_setting(w, true), '<unset>'), ';' order by w)
    into v_after
    from unnest(v_watch) as w;

  if v_after is distinct from v_before then
    raise exception 'query_changed_settings' using errcode = '42501';
  end if;

  return v_out;
end;
$$;

alter function ai.run_query(text, uuid, int) owner to ai_reader;
revoke all on function ai.run_query(text, uuid, int) from public, anon, authenticated;
grant execute on function ai.run_query(text, uuid, int) to authenticated;

commit;

-- Проверка после применения (SQL Editor) — одна строка, все значения true:
-- select
--   (select count(*) = 3 from pg_views where schemaname = 'ai'
--      and viewname in ('repairs', 'stock', 'equipment')) as views_back,
--   has_table_privilege('ai_reader', 'ai.repairs', 'select')
--     and has_table_privilege('ai_reader', 'ai.stock', 'select')
--     and has_table_privilege('ai_reader', 'ai.equipment', 'select') as reader_reads,
--   not has_table_privilege('authenticated', 'ai.repairs', 'select') as client_closed,
--   (select count(*) = 3 from pg_class c
--     where c.relnamespace = 'ai'::regnamespace and c.relname in ('repairs', 'stock', 'equipment')
--       and c.reloptions @> array['security_barrier=true']) as barrier_on,
--   (select prosrc like '%depot_has_repairs%' from pg_proc
--     where proname = 'delete_organization_cascade') as depot_guard,
--   (select prosrc like '%(''new'', ''in_progress'')%' from pg_proc
--     where proname = 'vehicle_transfer_preview') as transfer_stages,
--   (select prosrc like '%ai_query_failed%' and prosrc like '%v_helpers%' and prosrc like '%kepwise.repair_rpc%' from pg_proc
--     where proname = 'run_query' and pronamespace = 'ai'::regnamespace) as run_query_quiet;
