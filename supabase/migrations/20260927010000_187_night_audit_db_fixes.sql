-- 187. Ночной аудит 26–27.09: шесть правок на уровне базы (топливо, машины, доступ).
--
-- Зачем. Аудит нашёл функции security definer, которые доверяли вызывающему
-- больше, чем следует, и одну функцию переезда, переносившую чужие данные:
--
--   1. `recalc_fuel_invoice` (176) — исполнялась любым вошедшим, без проверки
--      организации и права. При нуле слагаемых она удаляла строку итога
--      периода — и так удаляла РУЧНОЙ итог (source = 'manual', слагаемых у него
--      не бывает по устройству). Воспроизведено через фирму: пользователь Demo
--      Nord удалил ручной итог GLS Pilot (в откатываемой транзакции).
--      Решение: организация итога читается внутри; нет строки — выходим; нет
--      права `fuel: edit` в этой организации — 42501; удаляем при пустых
--      слагаемых только итог из счёта (source = 'invoice_pdf'). Право у
--      authenticated оставляем: его зовёт импорт счёта из кода пользователя
--      (fuel-invoices.ts), а изнутри `delete_fuel_invoice` auth.uid() остаётся
--      вызывающим, и та же проверка проходит — её `delete_fuel_invoice` уже
--      требует сама.
--   1б. `fuel_invoice_parts` — прямую запись у пользователя снимаем; итог и
--      слагаемое счёта пишет одна функция `apply_fuel_invoice_totals` (подробно
--      — у неё). Откат счёта больше не удаляет итог, у которого остались
--      слагаемые другого счёта.
--   2. `delete_fuel_invoice` (176) — откат счёта сносил строки, которые счёт
--      привёз, даже если по ним уже закрыты находки. Выписка (158) в этом случае
--      отказывает — счёт теперь отказывает так же и тем же кодом
--      `statement_has_reviewed_findings:<n>`. Считаем только построчные находки
--      по строкам самого счёта (t.statement_id = p_statement): чужие строки
--      откат не удаляет, он снимает с них деньги документа, и находки сверки
--      пересчитываются после отката сами.
--   3. `delete_fuel_statement` (158) — удаляла выписку, строки которой уже
--      подтвердил счёт (doc_statement_id), и принимала сам счёт (source_kind =
--      'invoice_pdf'), минуя откат 168/176 со снятием подтверждений и слагаемых.
--      Теперь: счёт — `statement_is_invoice` (у него свой путь — откат счёта),
--      подтверждённые строки — `fuel_statement_confirmed_by_invoice` (сначала
--      откатить счёт). Тело — из 158 дословно плюс две проверки.
--   4. `suggest_replacement_vehicle` (005/085) — по чужому uuid машины отдавала
--      uuid машины другой фирмы. Теперь не член организации машины получает null
--      (как «замены нет»), без ошибки: вызывающий код (архивация машины) пишет
--      результат в подсказку и отказ не обрабатывает.
--   5. `account_confined_to_company` (177) — отвечала любому вошедшему, есть ли
--      у чужого аккаунта членство вне компании. Зовёт её только
--      `company_set_member_access` (security definer, владелец postgres) —
--      приложение через rpc не зовёт. Право у authenticated снимаем.
--   6. `move_vehicle_to_location` (185) — вместе с машиной переносила
--      `workshop_movements` с её vehicle_id. Движение склада принадлежит складу
--      локации (позиция `workshop_items` остаётся в старом депо): расход уезжал,
--      и остаток старого склада «вырастал обратно», а в новом депо висело
--      движение позиции, которой там нет. Функция переписана из 185 целиком,
--      убрана одна строка. Уже перенесённые движения возвращаем в организацию
--      их позиции.
--   Попутно: перегрузке `company_set_member_access` (177) закрыт вызов anon
--      (ловушка default ACL, см. у revoke).
--
-- Модули: 'fuel' (1–3), 'fleet' (4, 6), доступ (5). Новых таблиц нет.
begin;
set local lock_timeout = '5s';

-- ── 1. recalc_fuel_invoice: организация, право, удаление только итога из счёта ──
create or replace function public.recalc_fuel_invoice(p_invoice uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  v_org uuid;
  v_source text;
  v_count integer;
begin
  -- 187: чей это итог — читаем сами, а не верим аргументу.
  select organization_id, source into v_org, v_source
    from public.fuel_invoices where id = p_invoice;
  if v_org is null then
    return;
  end if;
  if not public.current_user_can_edit_module(v_org, 'fuel') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select count(*) into v_count from public.fuel_invoice_parts where invoice_id = p_invoice;
  if v_count = 0 then
    -- Слагаемых не осталось: итог из счёта больше ничем не подтверждён.
    -- 187: ручной итог слагаемых не имеет по устройству — его не трогаем.
    if v_source = 'invoice_pdf' then
      delete from public.fuel_invoices where id = p_invoice;
    end if;
    return;
  end if;
  update public.fuel_invoices i
     set net_total = s.net,
         gross_total = s.gross,
         fee_total = s.fee,
         liters_by_product = s.liters,
         invoice_no = s.numbers,
         statement_id = s.last_statement
    from (
      select
        coalesce(sum(p.net_total), 0) as net,
        coalesce(sum(p.gross_total), 0) as gross,
        coalesce(sum(p.fee_total), 0) as fee,
        coalesce(
          (select jsonb_object_agg(k, v)
             from (
               select key as k, sum((value)::numeric) as v
                 from public.fuel_invoice_parts pp,
                      lateral jsonb_each_text(pp.liters_by_product)
                where pp.invoice_id = p_invoice
                group by key
             ) as t),
          '{}'::jsonb
        ) as liters,
        -- Номера всех счетов периода через запятую, по порядку загрузки.
        string_agg(nullif(p.invoice_no, ''), ', ' order by p.created_at) as numbers,
        (select p2.statement_id from public.fuel_invoice_parts p2
          where p2.invoice_id = p_invoice order by p2.created_at desc limit 1) as last_statement
        from public.fuel_invoice_parts p
       where p.invoice_id = p_invoice
    ) s
   where i.id = p_invoice;
end;
$fn$;

revoke all on function public.recalc_fuel_invoice(uuid) from public, anon;
grant execute on function public.recalc_fuel_invoice(uuid) to authenticated;

-- ── 1б. Слагаемые счёта пишет только база, одним шагом ───────────────────────
-- Зачем: у `fuel_invoice_parts` (176) был grant insert/update/delete для
-- authenticated и политика записи по `fuel: edit`. Человек с правом правки
-- топлива мог через PostgREST переписать «документные» суммы слагаемого и
-- вызвать пересчёт — итог «из PDF» становился любым, без записи в журнале денег.
-- Вторая беда — в коде импорта итог и слагаемое писались двумя запросами: если
-- второй падал, откат (delete_fuel_invoice, ветка «слагаемых нет») удалял строку
-- итога по statement_id только что загруженного счёта — а upsert уже перевесил
-- её на него — и каскадом уносил слагаемое ПЕРВОГО счёта периода.
-- Решение: `apply_fuel_invoice_totals` — одна транзакция «итог + слагаемое +
-- пересчёт» внутри базы. Реквизиты (организация, провайдер, период, номер)
-- берутся из строки счёта в fuel_statements, а не из аргументов; слагаемое
-- пишется один раз (повтор — 23505). Прямую запись в слагаемые у пользователя
-- снимаем; чтение остаётся. Заметку и автора ручного итога on conflict не
-- трогает — их раньше переносил код.
create or replace function public.apply_fuel_invoice_totals(
  p_statement uuid,
  p_net numeric,
  p_gross numeric,
  p_fee numeric,
  p_liters jsonb
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  v_org uuid;
  v_provider text;
  v_from date;
  v_to date;
  v_no text;
  v_kind text;
  v_invoice uuid;
begin
  select organization_id, provider, period_from, period_to, coalesce(invoice_no, ''), source_kind
    into v_org, v_provider, v_from, v_to, v_no, v_kind
    from public.fuel_statements where id = p_statement;
  if v_org is null then
    raise exception 'statement_not_found' using errcode = '22023';
  end if;
  if v_kind <> 'invoice_pdf' then
    raise exception 'not_an_invoice' using errcode = '22023';
  end if;
  if not public.current_user_can_edit_module(v_org, 'fuel') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_net is null or p_fee is null or p_liters is null or jsonb_typeof(p_liters) <> 'object' then
    raise exception 'invalid_totals' using errcode = '22023';
  end if;
  if exists (select 1 from public.fuel_invoice_parts where statement_id = p_statement) then
    raise exception 'invoice_part_exists' using errcode = '23505';
  end if;

  insert into public.fuel_invoices as i
    (organization_id, provider, period_from, period_to, invoice_no, net_total, gross_total,
     fee_total, liters_by_product, statement_id, source, created_by)
  values
    (v_org, v_provider, v_from, v_to, v_no, p_net, p_gross,
     p_fee, p_liters, p_statement, 'invoice_pdf', auth.uid())
  on conflict (organization_id, provider, period_from, period_to) do update
     set source = 'invoice_pdf',
         statement_id = excluded.statement_id
  returning i.id into v_invoice;

  insert into public.fuel_invoice_parts
    (organization_id, invoice_id, statement_id, invoice_no, net_total, gross_total, fee_total, liters_by_product)
  values
    (v_org, v_invoice, p_statement, v_no, p_net, coalesce(p_gross, 0), p_fee, p_liters);

  perform public.recalc_fuel_invoice(v_invoice);
  return v_invoice;
end;
$fn$;

revoke all on function public.apply_fuel_invoice_totals(uuid, numeric, numeric, numeric, jsonb) from public, anon;
grant execute on function public.apply_fuel_invoice_totals(uuid, numeric, numeric, numeric, jsonb) to authenticated;

revoke insert, update, delete on public.fuel_invoice_parts from authenticated, anon;
drop policy if exists "fuel_invoice_parts write" on public.fuel_invoice_parts;

-- ── 2. delete_fuel_invoice: разобранные находки держат счёт, как выписку ──────
-- Тело — из 176 дословно, добавлена проверка, помеченная «187».
create or replace function public.delete_fuel_invoice(p_statement uuid)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_org uuid;
  v_uploaded timestamptz;
  v_kind text;
  v_deadline date;
  v_deleted integer;
  v_invoice uuid;
  v_reviewed integer;
begin
  select organization_id, uploaded_at, source_kind
    into v_org, v_uploaded, v_kind
    from public.fuel_statements where id = p_statement;
  if v_org is null then
    raise exception 'statement_not_found' using errcode = '22023';
  end if;
  if v_kind <> 'invoice_pdf' then
    raise exception 'not_an_invoice' using errcode = '22023';
  end if;
  if not public.current_user_can_edit_module(v_org, 'fuel') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- Конец следующего квартала от загрузки.
  v_deadline := (date_trunc('quarter', v_uploaded)::date + interval '6 months' - interval '1 day')::date;
  if current_date > v_deadline then
    raise exception 'statement_too_old' using errcode = '22023';
  end if;

  -- 187: строки, которые привёз сам счёт, уходят delete'ом — и вместе с ними
  -- улики уже разобранных находок. Отказ тем же кодом, что у выписки (158):
  -- число уходит в текст, экран называет его человеку.
  select count(*) into v_reviewed
    from public.fuel_audit_findings f
   where f.organization_id = v_org
     and f.status in ('checked', 'explained')
     and exists (select 1 from public.fuel_transactions t
                  where t.id = f.transaction_id and t.statement_id = p_statement);
  if v_reviewed > 0 then
    raise exception 'statement_has_reviewed_findings:%', v_reviewed using errcode = '2BP01';
  end if;

  -- Флаг держим и на удалении: строки самого счёта уходят delete'ом, а
  -- doc_statement_id у возможной «забытой» строки обнулит FK (on delete set null)
  -- тем же UPDATE, и страж должен пропустить и его.
  perform set_config('kepwise.invoice_rollback', 'on', true);

  update public.fuel_transactions
     set doc_statement_id = null, doc_net_price = null, doc_net_amount = null,
         doc_gross_amount = null, doc_vat_rate = null
   where organization_id = v_org and doc_statement_id = p_statement and statement_id <> p_statement;

  delete from public.fuel_transactions where statement_id = p_statement;
  get diagnostics v_deleted = row_count;

  -- 176: у периода может быть НЕСКОЛЬКО счетов. Убираем слагаемое этого
  -- документа и пересчитываем итог; ушло последнее — `recalc_fuel_invoice` сам
  -- удалит строку итога. Раньше здесь стоял delete всей строки, и откат второго
  -- счёта унёс бы вместе с ним первый.
  select invoice_id into v_invoice from public.fuel_invoice_parts where statement_id = p_statement;
  if v_invoice is not null then
    delete from public.fuel_invoice_parts where statement_id = p_statement;
    perform public.recalc_fuel_invoice(v_invoice);
  else
    -- Слагаемых нет: счёт, загруженный до 176, или импорт упал до записи итога.
    -- 187: итог, у которого есть чужие слагаемые, не трогаем — каскад унёс бы
    -- слагаемое другого счёта периода (с apply_fuel_invoice_totals такой
    -- итог сюда не попадает, но старые данные и ручной обход — могут).
    delete from public.fuel_invoices i
     where i.statement_id = p_statement
       and not exists (select 1 from public.fuel_invoice_parts p where p.invoice_id = i.id);
  end if;
  delete from public.fuel_statements where id = p_statement;

  perform set_config('kepwise.invoice_rollback', 'off', true);
  return v_deleted;
end $function$;

revoke all on function public.delete_fuel_invoice(uuid) from public, anon;
grant execute on function public.delete_fuel_invoice(uuid) to authenticated;

-- ── 3. delete_fuel_statement: не счёт и не подтверждённые счётом строки ──────
-- Тело — из 158 дословно, добавлены две проверки, помеченные «187».
create or replace function public.delete_fuel_statement(p_statement uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_org uuid; v_uploaded timestamptz; v_deleted integer; v_reviewed integer;
  v_from date; v_to date; v_kind text;
begin
  select organization_id, uploaded_at, period_from, period_to, source_kind
    into v_org, v_uploaded, v_from, v_to, v_kind
    from public.fuel_statements where id = p_statement;
  if v_org is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if not public.current_user_can_edit_module(v_org, 'fuel') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- 187: счёт убирают откатом (168/176) — он снимает подтверждения с чужих строк
  -- и своё слагаемое итога. Здесь бы остались висящие деньги документа.
  if v_kind = 'invoice_pdf' then
    raise exception 'statement_is_invoice' using errcode = '22023';
  end if;
  if v_uploaded < now() - interval '30 days' then
    raise exception 'statement_too_old' using errcode = '22023';
  end if;
  -- 187: строки, которые уже подтвердил счёт, несут деньги документа. Удалить их
  -- — значит молча разобрать сверку счёта. Сначала откатывают счёт.
  if exists (select 1 from public.fuel_transactions
              where statement_id = p_statement and doc_statement_id is not null) then
    raise exception 'fuel_statement_confirmed_by_invoice' using errcode = '2BP01';
  end if;
  -- Считаем и построчные находки, и ПЕРИОДНЫЕ. Соединение по номеру заправки отсекает
  -- всё, где его нет, — а это ровно правила по расходу за половину счёта (N, P): у них
  -- `transaction_id` пуст по устройству. Числа в них посчитаны по строкам этой самой
  -- выписки, и без второй ветки разобранный перерасход снесло бы молча.
  select count(*) into v_reviewed
    from public.fuel_audit_findings f
   where f.organization_id = v_org
     and f.status in ('checked', 'explained')
     and (exists (select 1 from public.fuel_transactions t
                   where t.id = f.transaction_id and t.statement_id = p_statement)
       or (f.transaction_id is null and f.period_from is not null and f.period_to is not null
           and f.period_from <= v_to and f.period_to >= v_from));
  if v_reviewed > 0 then
    raise exception 'statement_has_reviewed_findings:%', v_reviewed using errcode = '2BP01';
  end if;
  delete from public.fuel_transactions where statement_id = p_statement;
  get diagnostics v_deleted = row_count;
  delete from public.fuel_statements where id = p_statement;
  return v_deleted;
end $$;
revoke all on function public.delete_fuel_statement(uuid) from public, anon;
grant execute on function public.delete_fuel_statement(uuid) to authenticated;

-- ── 4. suggest_replacement_vehicle: только своим ─────────────────────────────
create or replace function public.suggest_replacement_vehicle(p_vehicle_id uuid)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_org uuid;
  v_type public.vehicle_type;
  v_zone text;
  v_candidate uuid;
begin
  select organization_id, vehicle_type, geo_zone
  into v_org, v_type, v_zone
  from public.vehicles
  where id = p_vehicle_id;

  -- 187: чужая машина (или несуществующая) — «замены нет», без утечки uuid.
  if v_org is null or not public.current_user_is_active_member(v_org) then
    return null;
  end if;

  select v.id
  into v_candidate
  from public.vehicles v
  where v.organization_id = v_org
    and not v.is_archived
    and v.id <> p_vehicle_id
    and v.assigned_employee_id is null
    and v.status in ('active', 'at_base', 'reserved')
    and v.vehicle_type = v_type
    and (v_zone is null or v.geo_zone = v_zone or v.geo_zone is null)
  order by v.fleet_number
  limit 1;

  return v_candidate;
end;
$function$;

revoke all on function public.suggest_replacement_vehicle(uuid) from public, anon;
grant execute on function public.suggest_replacement_vehicle(uuid) to authenticated;

-- ── 5. account_confined_to_company: только изнутри company_set_member_access ──
-- Функция-владелец (postgres) исполняет её своими правами, поэтому снятие права
-- у authenticated вызов из company_set_member_access не задевает.
revoke all on function public.account_confined_to_company(uuid, uuid) from public, anon, authenticated;

-- Попутно (самопроверка 187, ловушка default ACL): перегрузка
-- company_set_member_access с p_attached (177) — новая сигнатура, и `revoke …
-- from public, anon` из 127 на неё не распространился: исполнять её мог anon.
-- Внутри первым идёт company_right_or_raise, так что вреда не было, но право
-- приводим к общему правилу: только authenticated (зовёт team.ts через rpc).
revoke all on function public.company_set_member_access(uuid, uuid, jsonb, uuid[], boolean) from public, anon;
grant execute on function public.company_set_member_access(uuid, uuid, jsonb, uuid[], boolean) to authenticated;

-- ── 6. Переезд машины: движения склада остаются у склада ─────────────────────
-- Функция переписана целиком из 185 (create or replace требует всего тела);
-- убрана одна строка — перенос workshop_movements (см. шапку). Права на функцию
-- (132) create or replace сохраняет.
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
  update public.repairs set organization_id = p_target where vehicle_id = p_vehicle;
  update public.insurance_policies set organization_id = p_target where vehicle_id = p_vehicle;
  update public.notifications set organization_id = p_target where vehicle_id = p_vehicle;
  -- 187: workshop_movements НЕ переносим. Движение — строка журнала склада
  -- локации: позиция (workshop_items) остаётся в старом депо, и остаток там
  -- считается суммой её движений. Перенос расхода «возвращал» списанное на
  -- старый склад. vehicle_id в движении остаётся ссылкой «на какую машину».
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

-- Починка данных: движения, уже уехавшие с машиной, возвращаем складу их позиции.
update public.workshop_movements m
   set organization_id = i.organization_id
  from public.workshop_items i
 where i.id = m.item_id
   and m.organization_id <> i.organization_id;

commit;
