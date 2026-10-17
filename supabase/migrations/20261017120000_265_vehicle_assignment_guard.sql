-- 265. Закрепление машины за водителем — только актом, и на уровне базы (автопарк, 17.10).
--
-- Зачем: с v0.83.0 машина уходит от водителя только актом «Возврат машины» / «Замена
-- машины» — но это держал лишь слой server actions. Любой с «Автопарк: изменять»
-- менял vehicles.assigned_employee_id (и открытую строку vehicle_assignments) прямым
-- запросом PostgREST со своим JWT: без пробега, фото и подписей, мимо акта.
--
-- Решение (владелец, 17.10):
--   1. Страж vehicles_assignment_guard на public.vehicles (BEFORE INSERT / UPDATE OF
--      assigned_employee_id). Сессия `authenticated` меняет водителя только:
--        • новой машиной (INSERT с водителем — форма «Новая машина»);
--        • снятием водителя с архивной машины (в архив / из архива / замена архивной) —
--          OLD или NEW is_archived и NEW водитель пуст;
--      Всё остальное — отказ 'vehicle_assignment_act_required' (42501).
--   2. Страж vehicle_assignments_act_guard на public.vehicle_assignments (BEFORE INSERT /
--      UPDATE): сессия `authenticated` историю напрямую не пишет вовсе. Историю ведут
--      функции ниже — она следует за машиной, а не за переданным значением.
--   3. Акт помнит своё назначение: vehicle_handovers.assignment_applied_at /
--      assignment_previous_employee_id / assignment_reverted_at — пишут только функции
--      ниже. Страж vehicle_handovers_act_guard (BEFORE INSERT / UPDATE / DELETE, только
--      для сессии `authenticated`):
--        • INSERT — автор = verified_uid(), момент = now(), статус = draft, assignment_*
--          пусты: подделать автора, «будущее» created_at или «уже назначен» нельзя;
--        • UPDATE — автора, момент и assignment_* не трогает никто; у акта, по которому
--          машина уже назначена, неизменны машина, «от кого», «кому» и организация
--          (меняется только то, что пишет проведение акта: статус и submitted_at);
--        • DELETE — акт с действующим назначением (не откаченным) не удаляется.
--      Иначе черновик с выдуманными «от кого/кому» назначал бы машину, а потом
--      удалялся или правился и назначал снова (находка ревью безопасности 17.10).
--   4. Функции SECURITY DEFINER (ставят флаг kepwise.vehicle_assign транзакционно):
--        • vehicle_assign_by_handover(акт, статус) — назначение по СВОЕМУ черновику, один
--          раз (assignment_applied_at пуст): водитель машины сейчас = «от кого» акта,
--          «кому» — сотрудник этой же организации, на акте есть подпись фирмы, и её файл
--          лежит в Storage (signatures/<org>/handover/<акт>/company.png). Пишет
--          фактического прежнего водителя (прочитан под FOR UPDATE) и момент назначения;
--          машина + история одной транзакцией;
--        • vehicle_revert_handover(акт) — откат СВОЕГО назначения в первые 15 минут после
--          него (часы базы, не created_at), один раз и только если машина всё ещё за
--          «кому»: возвращает ЗАПИСАННОГО прежнего водителя, а не «от кого» из строки
--          акта; иначе ничего не делает;
--        • vehicle_assignment_follow(машина) — история догоняет машину: открытая строка
--          = водитель неархивной машины (архивная — без открытой строки). Подменить
--          водителя ею нельзя — она лишь записывает то, что уже стоит в машине.
--      Права внутри: verified_uid() (2FA, 197), member_org_ids() ∩ edit_org_ids('fleet').
--   5. ai.run_query пересоздан с 'kepwise.vehicle_assign' в списке сверяемых настроек (239).
--   6. Импорт (решение владельца: водитель из файла ставится и меняется) пишет
--      водителя и историю сервисным ключом после гарда экшена — как release-server.
--      Отдельной импортной функции, доступной через PostgREST, нет намеренно: она была
--      бы той же дырой под другим именем.
--   Мимо стражей идёт всё, что выполняется НЕ ролью authenticated: тело SECURITY
--   DEFINER (переезды 249/258 под kepwise.move — им нужна лишь смена organization_id у
--   актов, передача между фирмами 237, удаление организации 249), сервисный ключ (сид,
--   демо, импорт, ночные задачи), миграции, ссылочные действия FK. Флаг
--   kepwise.vehicle_assign — та же договорённость, что kepwise.move / kepwise.repair_rpc:
--   его ставят только функции этой миграции. Append-only истории не трогаем: закрытие
--   строки по-прежнему проверяет страж 150 (released_at = «сейчас»), удаление отозвано с 150.
--
-- Что остаётся сознательно (названо честно):
--   • «В архив» → «Вернуть в парк» снимает водителя без акта (архивная машина водителя
--     только отпускает) — решение владельца: вывод из парка — тоже событие учёта;
--   • откат СВОЕГО проведённого акта в первые 15 минут (так возвращает водителя сорванная
--     замена) оставляет в журнале передачу A→B, хотя машина снова у A — акт append-only;
--   • акт целиком, с подписью-картинкой, может завести сам редактор автопарка через API —
--     но тогда это и есть акт: он остаётся в журнале и не удаляется;
--   • vehicle_assignment_follow_core недоступна authenticated/anon, но service_role
--     получает execute по умолчательным правам схемы public (Supabase) — сервисный ключ и
--     так пишет таблицы напрямую.
--
-- Проверка в облаке (после применения):
--   select tgname from pg_trigger
--    where tgname in ('vehicles_assignment_guard', 'vehicle_assignments_act_guard', 'vehicle_handovers_act_guard')
--      and not tgisinternal;
--   -- ожидается 3 строки
--   select column_name from information_schema.columns
--    where table_schema = 'public' and table_name = 'vehicle_handovers'
--      and column_name in ('assignment_applied_at', 'assignment_previous_employee_id', 'assignment_reverted_at');
--   -- ожидается 3 строки
--   select proname, prosecdef from pg_proc
--    where proname in ('vehicle_assign_by_handover', 'vehicle_revert_handover', 'vehicle_assignment_follow',
--                      'vehicle_assignment_follow_core', 'vehicles_assignment_guard', 'vehicle_assignments_act_guard',
--                      'vehicle_handovers_act_guard')
--    order by proname;
--   -- ожидается 7 строк; prosecdef = true у vehicle_assign_by_handover, vehicle_revert_handover,
--   -- vehicle_assignment_follow и vehicle_assignment_follow_core
--   select has_function_privilege('anon', 'public.vehicle_assign_by_handover(uuid, text)', 'execute') as anon_exec,
--          has_function_privilege('authenticated', 'public.vehicle_assign_by_handover(uuid, text)', 'execute') as auth_exec,
--          has_function_privilege('authenticated', 'public.vehicle_assignment_follow_core(uuid)', 'execute') as core_exec;
--   -- ожидается false / true / false
--   select pg_get_functiondef('ai.run_query(text, uuid, int)'::regprocedure) like '%kepwise.vehicle_assign%' as ai_watch;
--   -- ожидается true
begin;
set local lock_timeout = '5s';

-- ── 1. Страж водителя машины ─────────────────────────────────────────────────
create or replace function public.vehicles_assignment_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- Не сессия пользователя: тело SECURITY DEFINER, сервисный ключ, миграции, FK.
  if current_user <> 'authenticated'
     or coalesce(current_setting('kepwise.vehicle_assign', true), '') = 'on' then
    return new;
  end if;
  -- Новая машина может прийти сразу с водителем (форма «Новая машина»): истории ещё
  -- нет, отнимать машину не у кого.
  if tg_op = 'INSERT' then
    return new;
  end if;
  if new.assigned_employee_id is not distinct from old.assigned_employee_id then
    return new;
  end if;
  -- Архивная машина водителя только отпускает: в архив без замены, возврат из архива
  -- занятого водителя, замена архивной (replaceDriverVehicle).
  if new.assigned_employee_id is null and (old.is_archived or new.is_archived) then
    return new;
  end if;
  raise exception 'vehicle_assignment_act_required' using errcode = '42501';
end;
$$;
revoke all on function public.vehicles_assignment_guard() from public, anon, authenticated;

drop trigger if exists vehicles_assignment_guard on public.vehicles;
create trigger vehicles_assignment_guard
  before insert or update of assigned_employee_id on public.vehicles
  for each row execute function public.vehicles_assignment_guard();

-- ── 2. Страж истории закреплений ─────────────────────────────────────────────
create or replace function public.vehicle_assignments_act_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user <> 'authenticated'
     or coalesce(current_setting('kepwise.vehicle_assign', true), '') = 'on' then
    return new;
  end if;
  raise exception 'vehicle_assignment_act_required' using errcode = '42501';
end;
$$;
revoke all on function public.vehicle_assignments_act_guard() from public, anon, authenticated;

drop trigger if exists vehicle_assignments_act_guard on public.vehicle_assignments;
create trigger vehicle_assignments_act_guard
  before insert or update on public.vehicle_assignments
  for each row execute function public.vehicle_assignments_act_guard();

-- ── 3. История догоняет машину (ядро, без проверки прав) ─────────────────────
-- Открытая строка = водитель неархивной машины. Возвращает {changed, previous, current}.
-- Только для функций этой миграции: права проверяет вызывающая.
create or replace function public.vehicle_assignment_follow_core(p_vehicle uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid;
  v_target uuid;
  v_open record;
  v_prev_flag text := coalesce(current_setting('kepwise.vehicle_assign', true), '');
begin
  select organization_id, case when is_archived then null else assigned_employee_id end
    into v_org, v_target
    from public.vehicles where id = p_vehicle;
  if v_org is null then
    raise exception 'vehicle_not_found' using errcode = 'P0002';
  end if;
  select id, employee_id, assigned_at into v_open
    from public.vehicle_assignments
   where vehicle_id = p_vehicle and released_at is null
   order by assigned_at desc
   limit 1
   for update;
  if v_open.employee_id is not distinct from v_target then
    return jsonb_build_object('changed', false, 'previous', v_open.employee_id, 'current', v_target);
  end if;
  perform set_config('kepwise.vehicle_assign', 'on', true);
  if v_open.id is not null then
    update public.vehicle_assignments
       set released_at = greatest(now(), v_open.assigned_at)
     where id = v_open.id;
  end if;
  if v_target is not null then
    insert into public.vehicle_assignments (organization_id, vehicle_id, employee_id, assigned_by, comment)
    values (v_org, p_vehicle, v_target, public.verified_uid(), '');
  end if;
  perform set_config('kepwise.vehicle_assign', v_prev_flag, true);
  return jsonb_build_object('changed', true, 'previous', v_open.employee_id, 'current', v_target);
end;
$$;
revoke all on function public.vehicle_assignment_follow_core(uuid) from public, anon, authenticated;

-- ── 4. История догоняет машину (для server actions) ──────────────────────────
create or replace function public.vehicle_assignment_follow(p_vehicle uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid;
begin
  if public.verified_uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select organization_id into v_org from public.vehicles where id = p_vehicle;
  if v_org is null
     or v_org not in (select public.member_org_ids())
     or v_org not in (select public.edit_org_ids('fleet')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return public.vehicle_assignment_follow_core(p_vehicle);
end;
$$;
revoke all on function public.vehicle_assignment_follow(uuid) from public, anon;
grant execute on function public.vehicle_assignment_follow(uuid) to authenticated;

-- ── 5. Акт помнит своё назначение ────────────────────────────────────────────
alter table public.vehicle_handovers add column if not exists assignment_applied_at timestamptz;
alter table public.vehicle_handovers add column if not exists assignment_previous_employee_id uuid;
alter table public.vehicle_handovers add column if not exists assignment_reverted_at timestamptz;
comment on column public.vehicle_handovers.assignment_applied_at is
  'Момент, когда по акту назначили водителя машины (vehicle_assign_by_handover, 265). Пишет только функция; по акту назначают один раз.';
comment on column public.vehicle_handovers.assignment_previous_employee_id is
  'Фактический водитель машины до назначения по акту (прочитан под блокировкой, 265) — его возвращает откат, а не from_employee_id строки.';
comment on column public.vehicle_handovers.assignment_reverted_at is
  'Назначение по акту откачено (vehicle_revert_handover, 265): сорванная нога или сорванная замена. Откат — один раз.';

create or replace function public.vehicle_handovers_act_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user <> 'authenticated'
     or coalesce(current_setting('kepwise.vehicle_assign', true), '') = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'INSERT' then
    -- Автор, момент и судьба назначения — факт записи, а не переданное значение.
    new.created_by := public.verified_uid();
    new.created_at := now();
    new.status := 'draft';
    new.submitted_at := null;
    new.assignment_applied_at := null;
    new.assignment_previous_employee_id := null;
    new.assignment_reverted_at := null;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.assignment_applied_at is not null and old.assignment_reverted_at is null then
      raise exception 'vehicle_assignment_act_required' using errcode = '42501';
    end if;
    return old;
  end if;
  -- UPDATE
  if new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at
     or new.assignment_applied_at is distinct from old.assignment_applied_at
     or new.assignment_previous_employee_id is distinct from old.assignment_previous_employee_id
     or new.assignment_reverted_at is distinct from old.assignment_reverted_at then
    raise exception 'vehicle_assignment_act_required' using errcode = '42501';
  end if;
  if old.assignment_applied_at is not null
     and (new.vehicle_id is distinct from old.vehicle_id
          or new.from_employee_id is distinct from old.from_employee_id
          or new.to_employee_id is distinct from old.to_employee_id
          or new.organization_id is distinct from old.organization_id) then
    raise exception 'vehicle_assignment_act_required' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.vehicle_handovers_act_guard() from public, anon, authenticated;

drop trigger if exists vehicle_handovers_act_guard on public.vehicle_handovers;
create trigger vehicle_handovers_act_guard
  before insert or update or delete on public.vehicle_handovers
  for each row execute function public.vehicle_handovers_act_guard();

-- ── 6. Назначение по акту ────────────────────────────────────────────────────
-- Свой черновик, ещё не назначавший; водитель машины сейчас = «от кого» в акте; «кому» —
-- сотрудник той же организации; подпись фирмы на акте и её файл в Storage. Ставит «кому»,
-- при p_status — и статус ('active' | 'at_base'; ремонт его удержит, 248), ведёт историю
-- той же транзакцией и запоминает в акте фактического прежнего водителя и момент.
-- Возвращает {status, previous}.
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
  select id, organization_id, assigned_employee_id, is_archived into v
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
  perform set_config('kepwise.vehicle_assign', v_prev_flag, true);
  return jsonb_build_object('status', v_status, 'previous', v.assigned_employee_id);
end;
$$;
revoke all on function public.vehicle_assign_by_handover(uuid, text) from public, anon;
grant execute on function public.vehicle_assign_by_handover(uuid, text) to authenticated;

-- ── 7. Откат своего назначения ───────────────────────────────────────────────
-- Сорванная нога (откат createHandoverLeg) и возврат водителя после сорванной замены.
-- Только своё назначение, один раз, в первые 15 минут после него (часы базы) и только
-- если машина всё ещё за «кому» — тогда возвращается ЗАПИСАННЫЙ прежний водитель.
-- Иначе ничего не делает (false): кто-то уже поменял, перетирать нельзя.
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
  return true;
end;
$$;
revoke all on function public.vehicle_revert_handover(uuid) from public, anon;
grant execute on function public.vehicle_revert_handover(uuid) to authenticated;

-- ── 8. ai.run_query: новый флаг в списке сверяемых настроек (239) ─────────────
-- Тело — из 249 дословно, изменено одно место: 'kepwise.vehicle_assign' в v_watch
-- (запрос ассистента не должен уметь поставить флаг этой миграции). alter owner /
-- revoke / grant повторены как в 249.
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
    'kepwise.vehicle_assign', 'kepwise.worktime_purge'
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
