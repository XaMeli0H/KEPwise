-- supabase/migrations/20261019120000_270_auftraggeber_neutral.sql
-- 270. Auftraggeber вместо GLS: нейтральные имена в базе (gls_* → client_*). Модули: 'claims',
-- 'fleet', Marktzugang.
--
-- Зачем: продукт продаётся любой KEP-фирме (DPD, Hermes, DHL, Amazon …), а схема говорила
-- «GLS» — в колонках, статусе жалобы, источнике водителя, списке Marktzugang и витринах
-- ассистента. Спек docs/superpowers/specs/2026-10-18-auftraggeber-neutral-design.md.
--
-- Решения:
-- • Тела функций взяты из локальной базы, равной облаку по 269 (pg_get_functiondef), а не
--   из старых файлов миграций (спек Р.1). Замена только имён: gls_* → client_*,
--   waiting_gls → waiting_client, p_gls → p_client, тип complaint_gls_status →
--   complaint_client_status, «GLS» в комментариях тел → «заказчик». Логика не меняется.
--   Права: create or replace их сохраняет; complaint_status_from_legacy пересоздаётся
--   (имя параметра нельзя сменить по месту) — права выданы заново, как были.
-- • Витрины ai.complaints / ai.warenschaden не пересоздаются, а переименовываются колонки
--   (alter view … rename column): тела уже следуют за колонками таблиц, а security_barrier,
--   ai.can('claims') для имени водителя, граница компании и grant ai_reader остаются
--   теми же объектами, без окна, где их можно потерять.
-- • Статус waiting_gls → waiting_client и источник водителя gls_name → client_name
--   переносятся при session_replication_role = replica (спек Р.3): иначе
--   complaints_sync_legacy переписал бы client_status и resolution, а set_updated_at
--   сдвинул бы updated_at. Число жалоб по (status, client_status, resolution) до и после
--   одинаково — scripts/qa-gls-catalog.sql.
-- • Marktzugang (спек Р.2): список GLS → AUFTRAGGEBER (code — первичный ключ, дети без
--   каскада): вставка копии, перенос детей и ma_rules.lists, удаление GLS.
--   ma_company_profiles.clients — правда о фирме («GLS» её заказчик), не трогаем.
-- • История не переписывается (спек Р.5): ma_export_submissions.recipient допускает
--   и 'AUFTRAGGEBER', и старое 'GLS'; ma_export_snapshots.kind — новые client_package /
--   client_file рядом со старыми gls_package / gls_file. audit_log не трогаем.
-- • complaints.carrier по умолчанию '' (перевозчика задаёт фирма); строки не трогаем.
-- • organizations.carrier и имена фирм в данных не трогаем; в seed_pilot_organization
--   (служебная, клиенту не выдана) — 'KEP Pilot', как в сиде.
-- • В конце — самопроверка: поиск «gls» по каталогу схем public и ai пуст (кроме двух
--   разрешённых check-ограничений истории) и в данных Marktzugang нет кода GLS — иначе
--   миграция откатывается целиком.
-- Обратный скрипт: supabase/rollback/270_auftraggeber_neutral_down.sql.

begin;

-- 1. Тип и колонки -------------------------------------------------------------------
alter type public.complaint_gls_status rename to complaint_client_status;

alter table public.vehicles rename column gls_tour_number to client_tour_number;

alter table public.complaints rename column gls_status to client_status;
alter table public.complaints rename column gls_tour_no to client_tour_no;
alter table public.complaints rename column gls_vehicle_no to client_vehicle_no;
alter table public.complaints rename column gls_task_no to client_task_no;
alter table public.complaints rename column gls_task_key to client_task_key;
alter table public.complaints rename column gls_task_status to client_task_status;
alter table public.complaints rename column gls_driver_name to client_driver_name;
alter table public.complaints rename column gls_flags to client_flags;

alter table public.warenschaden_claims rename column gls_claim_no to client_claim_no;
alter table public.warenschaden_claims rename column gls_claim_key to client_claim_key;
alter table public.warenschaden_claims rename column gls_tour_no to client_tour_no;

alter table public.complaints rename constraint complaints_gls_flags_object to complaints_client_flags_object;

-- Уникальные индексы по ключам пересобираются: Postgres не переименовывает колонки индекса
-- вслед за таблицей (во внутреннем каталоге осталось бы gls_task_key / gls_claim_key).
-- Определения и имена — те же; таблицы малы, блокировка на время транзакции.
drop index public.complaints_org_task_key_uniq;
create unique index complaints_org_task_key_uniq on public.complaints
  using btree (organization_id, client_task_key) where (client_task_key is not null);
drop index public.warenschaden_claims_org_claim_key_uniq;
create unique index warenschaden_claims_org_claim_key_uniq on public.warenschaden_claims
  using btree (organization_id, client_claim_key) where (client_claim_key is not null);

-- 2. Витрины ассистента: колонки следуют за таблицами --------------------------------
alter view ai.complaints rename column gls_status to client_status;
alter view ai.complaints rename column gls_task_no to client_task_no;
alter view ai.complaints rename column gls_tour_no to client_tour_no;
alter view ai.warenschaden rename column gls_claim_no to client_claim_no;
alter view ai.warenschaden rename column gls_tour_no to client_tour_no;

-- 3. Функции: тела из базы (pg_get_functiondef), имена заменены ----------------------
alter function public.complaints_gls_backfill(uuid[]) rename to complaints_client_backfill;
drop function public.complaint_status_from_legacy(public.complaint_client_status, public.complaint_internal_status);

CREATE OR REPLACE FUNCTION public.audit_entity_events(p_org uuid, p_entity_type text, p_entity_id uuid, p_action text DEFAULT NULL::text, p_limit integer DEFAULT 50)
 RETURNS TABLE(id uuid, action text, created_at timestamp with time zone, payload jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ok boolean;
  v_scope uuid[];
begin
  if p_org is null or p_entity_type is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  -- Право проверяется в ТЕКУЩЕЙ локации (p_org). Провайдер проходит
  -- `current_user_has_module` только с активной сессией поддержки (ниже, S8).
  v_ok := case
    -- Штраф и ДТП: объект обязан лежать в p_org сейчас — иначе правом своей
    -- локации читалась бы история чужой.
    when p_entity_type = 'fine' and p_entity_id is not null
      then public.current_user_has_module(p_org, 'incidents')
       and exists (select 1 from public.fines f where f.id = p_entity_id and f.organization_id = p_org)
    when p_entity_type = 'accident' and p_entity_id is not null
      then public.current_user_has_module(p_org, 'incidents')
       and exists (select 1 from public.accidents x where x.id = p_entity_id and x.organization_id = p_org)
    -- 258: жалоба — право claims; жалоба обязана лежать в p_org сейчас (как штраф и ДТП).
    when p_entity_type = 'complaint' and p_entity_id is not null
      then public.current_user_has_module(p_org, 'claims')
       and exists (select 1 from public.complaints c where c.id = p_entity_id and c.organization_id = p_org)
    -- 267: требование заказчика — право claims; требование обязано лежать в p_org сейчас.
    when p_entity_type = 'warenschaden' and p_entity_id is not null
      then public.current_user_has_module(p_org, 'claims')
       and exists (select 1 from public.warenschaden_claims w where w.id = p_entity_id and w.organization_id = p_org)
    -- Карточку машины открывают автопарк ИЛИ мастерская (R1/S4, 28.09).
    when p_entity_type = 'vehicle' and p_entity_id is not null and p_action = 'moved_location'
      then public.current_user_has_module(p_org, 'fleet') or public.current_user_has_module(p_org, 'maintenance')
    when p_entity_type = 'employee' and p_entity_id is not null and p_action = 'moved_location'
      then public.current_user_has_module(p_org, 'hr') or public.current_user_has_module(p_org, 'fleet')
    when p_entity_type = 'employee' and p_entity_id is not null and p_action = 'dismissal_scheduled'
      then public.current_user_has_module(p_org, 'hr')
    when p_entity_type = 'fuel' and p_action = 'fuel_reset'
      then public.current_user_has_module(p_org, 'fuel')
    else public.current_user_is_org_admin(p_org)
  end;
  if not coalesce(v_ok, false) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  -- Где искать события (S9, 28.09). Штраф и ДТП переезжают вместе с машиной
  -- (`move_vehicle_to_location`), а их события остаются в журнале СТАРОЙ
  -- локации — история после переезда была пустой. Поэтому для них — по всей
  -- компании, по id объекта (объект уже проверен: он в p_org). Переезды
  -- машины и сотрудника пишутся в журнал обеих локаций — им хватает p_org, а
  -- поиск по компании задвоил бы их. Всё прочее — только p_org.
  -- 258: жалоба переезжает с водителем (move_employee_to_location), её события остаются
  -- в журнале прежнего депо — ищем по компании, как у штрафа и ДТП.
  -- 267: требование заказчика переезжает с водителем так же.
  if p_entity_type in ('fine', 'accident', 'complaint', 'warenschaden') then
    v_scope := array(
      select public.company_org_ids(coalesce(o.parent_id, o.id))
        from public.organizations o where o.id = p_org
    );
  else
    v_scope := array[p_org];
  end if;

  return query
    select a.id, a.action, a.created_at, a.payload
      from public.audit_log a
     where a.organization_id = any (v_scope)
       and a.entity_type = p_entity_type
       and (p_entity_id is null or a.entity_id = p_entity_id)
       and (p_action is null or a.action = p_action)
     order by a.created_at desc, a.id desc
     limit greatest(1, least(coalesce(p_limit, 50), 200));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.complaint_img_internal(p_status text)
 RETURNS complaint_internal_status
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select case
    when p_status = 'open' then 'open'
    when p_status = 'waiting_client' then 'in_progress'
    else 'resolved'
  end::public.complaint_internal_status;
$function$
;

CREATE OR REPLACE FUNCTION public.complaint_status_from_legacy(p_client complaint_client_status, p_internal complaint_internal_status)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select case
    when p_internal = 'resolved' then 'resolved'
    when p_client in ('submitted', 'accepted', 'rejected') then 'waiting_client'
    else 'open'
  end;
$function$
;

CREATE OR REPLACE FUNCTION public.complaints_fill_tour_no()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.tour_id is not null and coalesce(new.client_tour_no, '') = '' then
    new.client_tour_no := coalesce(
      (select t.tour_number from public.tours t
        where t.id = new.tour_id and t.organization_id = new.organization_id),
      '');
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.complaints_client_backfill(p_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare v_count integer;
begin
  update public.complaints c
     set kind = coalesce(c.kind, public.complaint_kind_from_type(c.type)),
         status = coalesce(c.status, public.complaint_status_from_legacy(c.client_status, c.internal_status)),
         closed_at = case
           when c.status is null and c.internal_status = 'resolved' then coalesce(c.closed_at, c.updated_at)
           else c.closed_at end,
         -- waiting_client = «ответ дан заказчику»: итог answered (как ставит триггер ниже).
         resolution = case
           when c.status is null
                and public.complaint_status_from_legacy(c.client_status, c.internal_status) = 'waiting_client'
           then 'answered' else c.resolution end,
         due_legacy = case
           when c.status is null
                and public.complaint_status_from_legacy(c.client_status, c.internal_status) in ('open', 'waiting_client')
                and coalesce(c.kind, public.complaint_kind_from_type(c.type)) <> 'information'
           then true else c.due_legacy end,
         client_tour_no = case
           when c.client_tour_no = '' and c.tour_id is not null
           then coalesce((select t.tour_number from public.tours t where t.id = c.tour_id), '')
           else c.client_tour_no end
   where (c.kind is null or c.status is null)
     and (p_ids is null or c.id = any (p_ids));
  get diagnostics v_count = row_count;
  return v_count;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.complaints_sync_legacy()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if tg_op = 'INSERT' then
    -- Пара типа.
    if new.kind is null then
      new.kind := public.complaint_kind_from_type(coalesce(new.type, 'other'));
    else
      new.type := public.complaint_img_type(new.kind);
    end if;
    -- Пара статуса.
    if new.status is null then
      new.status := public.complaint_status_from_legacy(new.client_status, new.internal_status);
    else
      new.internal_status := public.complaint_img_internal(new.status);
      if new.status = 'waiting_client' then
        new.client_status := 'submitted';
      end if;
    end if;
  else
    -- Пара типа: kind ведёт; изменённый только type выводит kind, если он не образ kind
    -- (уточнённый wrong_delivery не превращается в not_received).
    if new.kind is distinct from old.kind then
      new.type := public.complaint_img_type(new.kind);
    elsif new.type is distinct from old.type
          and new.type is distinct from public.complaint_img_type(new.kind) then
      new.kind := public.complaint_kind_from_type(new.type);
    end if;
    -- Пара статуса: status ведёт; изменённый internal_status выводит status, если он не
    -- образ status. Изменённый только client_status статус не трогает (lost ≠ resolved
    -- от accepted).
    if new.status is distinct from old.status then
      new.internal_status := public.complaint_img_internal(new.status);
      if new.status = 'waiting_client' then
        new.client_status := 'submitted';
      end if;
    elsif new.internal_status is distinct from old.internal_status
          and new.internal_status is distinct from public.complaint_img_internal(new.status) then
      new.status := public.complaint_status_from_legacy(new.client_status, new.internal_status);
    end if;
  end if;

  -- Дата закрытия и итог следуют за статусом: закрытая получает closed_at (в том числе
  -- закрытая ассистентом через старые колонки). «Ответ дан заказчику» — это waiting_client с
  -- итогом answered и без closed_at (каждая waiting_client, в том числе выведенная из старых
  -- колонок); open теряет и closed_at, и итог.
  if new.status in ('resolved', 'lost', 'no_consequence', 'archived') then
    if new.closed_at is null then
      new.closed_at := now();
    end if;
  elsif new.status = 'waiting_client' then
    new.closed_at := null;
    new.resolution := 'answered';
  elsif new.status = 'open' then
    new.closed_at := null;
    new.resolution := null;
  end if;

  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.move_employee_to_location(p_employee uuid, p_target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  v_tour_taken text;
  -- 245: «сегодня» старой локации и счёт отменённых дней курьеров.
  v_today date;
  v_days_removed integer := 0;
  v_help_removed integer := 0;
  -- 258: жалобы, которые остаются в старом депо (их задача заказчика уже есть в целевом).
  v_kept_ids uuid[] := '{}';
  v_complaints_kept integer := 0;
  -- 267: требования заказчика, которые остаются (их Schaden-Nr. уже есть в целевом), и счёт.
  v_ws_kept_ids uuid[] := '{}';
  v_ws_moved integer := 0;
  v_ws_kept integer := 0;
begin
  -- 245: тот же ключ, что у set_courier_days, — замена дней ждёт переезда и наоборот.
  perform pg_advisory_xact_lock(hashtextextended('courier_day:' || p_employee::text, 0));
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

  -- 150: машины старой локации остаются без него — закрываем и открытые закрепления,
  -- чтобы история водителей машины не держала висящую строку.
  with u as (
    update public.vehicles set assigned_employee_id = null
     where assigned_employee_id = p_employee and organization_id <> p_target
    returning id
  ), closed as (
    update public.vehicle_assignments a
       set released_at = now()
      from u
     where a.vehicle_id = u.id and a.employee_id = p_employee and a.released_at is null
    returning 1
  )
  select count(*) into v_vehicles from u;
  with c as (
    update public.fuel_cards set current_holder_id = null
     where current_holder_id = p_employee and organization_id <> p_target
    returning 1
  ) select count(*) into v_cards from c;

  update public.employees
     set organization_id = p_target,
         employee_code = case when v_code_cleared then null else employee_code end
   where id = p_employee;
  update public.employee_documents set organization_id = p_target where employee_id = p_employee;
  update public.employment_periods set organization_id = p_target where employee_id = p_employee;
  update public.leaves set organization_id = p_target where employee_id = p_employee;
  update public.sick_leaves set organization_id = p_target where employee_id = p_employee;
  update public.employee_ausweis_notices set organization_id = p_target where employee_id = p_employee;
  -- 215: отпуск по годам (214) и здоровье — после employees, same-org-триггеры
  -- сверяют с уже новой организацией сотрудника.
  update public.employee_vacation_years set organization_id = p_target where employee_id = p_employee;
  update public.employee_hr_health set organization_id = p_target where employee_id = p_employee;
  -- 232: учёт рабочего времени едет за сотрудником (закон считает по работодателю,
  -- депо — одна фирма). Журнал и ставки неизменяемы — переезд только под флагом.
  perform set_config('kepwise.move', 'on', true);
  update public.worktime_days set organization_id = p_target where employee_id = p_employee;
  update public.worktime_employee_months set organization_id = p_target where employee_id = p_employee;
  update public.worktime_employee_settings set organization_id = p_target where employee_id = p_employee;
  update public.employee_pay_terms set organization_id = p_target where employee_id = p_employee;
  update public.worktime_events set organization_id = p_target where employee_id = p_employee;
  -- 245: дни курьера FLEX едут с ним, живые и отменённые, — как отпуска.
  update public.courier_day_entries set organization_id = p_target
   where employee_id = p_employee and organization_id <> p_target;
  perform set_config('kepwise.move', 'off', true);
  -- 245: его будущие назначения не переезжают — новая локация планирует заново.
  -- День — по поясу старой локации; frei и заметка без назначения остаются.
  -- Пояс с опечаткой (колонка без check) не должен ронять весь переезд.
  begin
    v_today := (now() at time zone coalesce(
          (select o.timezone from public.organizations o where o.id = v_source), 'Europe/Berlin'))::date;
  exception when others then
    v_today := (now() at time zone 'Europe/Berlin')::date;
  end;
  with own as (
    update public.courier_day_entries
       set removed_at = now(), removed_by = auth.uid()
     where employee_id = p_employee and removed_at is null
       and kind in ('tour_help', 'own_depot', 'other_place')
       and plan_date >= v_today
    returning 1
  ) select count(*) into v_days_removed from own;
  -- 258: жалоба, чей ключ задачи заказчика уже есть в целевом депо, не переезжает — иначе
  -- unique (organization_id, client_task_key) уронил бы весь перевод на 23505. Из
  -- нескольких его жалоб с одним ключом (из разных депо) едет одна, самая ранняя.
  -- Решение — ДО переноса: после него сравнивать уже не с чем.
  select coalesce(array_agg(k.id), '{}') into v_kept_ids
    from (
      select c.id, c.client_task_key,
             row_number() over (partition by c.client_task_key order by c.recorded_at, c.id) as rn
        from public.complaints c
       where c.driver_id = p_employee and c.organization_id <> p_target
         and c.client_task_key is not null
    ) k
   where k.rn > 1
      or exists (select 1 from public.complaints x
                  where x.organization_id = p_target and x.client_task_key = k.client_task_key);
  v_complaints_kept := cardinality(v_kept_ids);
  -- Посылки и лента (257) едут сами: составной FK (complaint_id, organization_id)
  -- с ON UPDATE CASCADE. Сами их не трогаем — иначе 23503 до переезда жалобы.
  with cm as (
    update public.complaints set organization_id = p_target
     where driver_id = p_employee and organization_id <> p_target
       and not (id = any (v_kept_ids))
    returning 1
  ) select count(*) into v_complaints from cm;
  -- 267: требования заказчика водителя — только ещё не закрытые (expected / open, п. 8):
  -- закрытые остаются в депо, где считался их месяц. Требование, чей Schaden-Nr. уже есть
  -- в целевом депо, остаётся — иначе unique (organization_id, client_claim_key) уронил бы
  -- перевод; из нескольких его с одним ключом едет самое раннее. Решение — до переноса.
  select coalesce(array_agg(k.id), '{}') into v_ws_kept_ids
    from (
      select w.id, w.client_claim_key,
             row_number() over (partition by w.client_claim_key order by w.created_at, w.id) as rn
        from public.warenschaden_claims w
       where w.driver_id = p_employee and w.organization_id <> p_target
         and w.organization_id in (select public.company_org_ids(v_company))
         and w.status in ('expected', 'open')
         and w.client_claim_key is not null
    ) k
   where k.rn > 1
      or exists (select 1 from public.warenschaden_claims x
                  where x.organization_id = p_target and x.client_claim_key = k.client_claim_key);
  -- Посылки и лента едут каскадом составного FK (claim_id, organization_id). Только
  -- требования своей компании (вторая линия к стражу ссылок).
  with wm as (
    update public.warenschaden_claims w set organization_id = p_target
     where w.driver_id = p_employee and w.organization_id <> p_target
       and w.organization_id in (select public.company_org_ids(v_company))
       and w.status in ('expected', 'open')
       and not (w.id = any (v_ws_kept_ids))
       -- 268: требование живёт там же, где жалоба (п. 3): с жалобой — едет, только если
       -- жалоба уже в целевом депо (жалобы перенесены выше); без жалобы — по водителю.
       and (w.complaint_id is null
            or exists (select 1 from public.complaints c
                        where c.id = w.complaint_id and c.organization_id = p_target))
    returning 1
  ) select count(*) into v_ws_moved from wm;
  -- Осталось в старом депо: по Schaden-Nr. и за жалобой, оставшейся не в целевом депо.
  select count(*) into v_ws_kept
    from public.warenschaden_claims w
   where w.driver_id = p_employee and w.organization_id <> p_target
     and w.organization_id in (select public.company_org_ids(v_company))
     and w.status in ('expected', 'open');
  -- Занятый номер тура в целевой локации (174). Проверяем ДО переноса: иначе
  -- `unique (organization_id, tour_number)` уронит весь переезд человека на 23505,
  -- и он прочитает «Такая запись уже есть» без единого намёка, что именно занято.
  -- Архивные туры тоже считаются: ограничение на них распространяется.
  select t.tour_number into v_tour_taken
    from public.tours t
   where t.assigned_employee_id = p_employee
     and t.organization_id <> p_target
     and exists (
       select 1 from public.tours x
        where x.organization_id = p_target
          and x.tour_number = t.tour_number
          and x.assigned_employee_id is distinct from p_employee
     )
   order by t.tour_number
   limit 1;
  if v_tour_taken is not null then
    raise exception 'tour_number_taken:%', v_tour_taken using errcode = '23505';
  end if;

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
  -- 245: чужая «помощь на туре» в старой локации на его турах — тур уехал с ним.
  -- Отменяем сегодня и вперёд (день — по поясу старой локации), прошлое остаётся.
  with helpers as (
    update public.courier_day_entries
       set removed_at = now(), removed_by = auth.uid()
     where kind = 'tour_help' and removed_at is null
       and employee_id <> p_employee and organization_id = v_source
       and tour_id in (select id from public.tours where assigned_employee_id = p_employee)
       and plan_date >= v_today
    returning 1
  ) select count(*) into v_help_removed from helpers;
  perform set_config('kepwise.move', 'off', true);

  return jsonb_build_object(
    'from', v_source, 'to', p_target,
    'code_cleared', v_code_cleared,
    -- Прежний табельный номер (174): стирая его, обязаны сказать, что стёрли.
    -- Приложение кладёт весь ответ в audit_log обеих локаций.
    'employee_code_before', v_code,
    'vehicles_unassigned', v_vehicles,
    'cards_released', v_cards,
    'plan_entries_removed', v_plan_removed,
    'complaints_moved', v_complaints,
    -- 245: сколько будущих дней курьеров отменил переезд — его собственных и
    -- чужой помощи на его турах.
    'courier_days_removed', v_days_removed,
    'courier_help_removed', v_help_removed,
    -- 258: сколько его жалоб осталось в старом депо (задача заказчика уже есть в целевом).
    'complaints_kept', v_complaints_kept,
    -- 267: сколько его незакрытых требований заказчика переехало и сколько осталось
    -- (Schaden-Nr. уже есть в целевом депо или жалоба не в целевом).
    'warenschaden_moved', v_ws_moved,
    'warenschaden_kept', v_ws_kept
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.seed_pilot_organization()
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_org_id uuid;
begin
  select id into v_org_id from public.organizations where name = 'KEP Pilot' limit 1;

  if v_org_id is null then
    insert into public.organizations (name, vehicle_limit)
    values ('KEP Pilot', 60)
    returning id into v_org_id;
  end if;

  return v_org_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.transfer_vehicle_to_company(p_vehicle uuid, p_target uuid, p_copied_docs jsonb DEFAULT '[]'::jsonb, p_new_vehicle uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_me uuid := public.verified_uid();
  v public.vehicles%rowtype;
  v_preview jsonb;
  v_code text;
  v_is_return boolean;
  v_landing uuid;
  v_dest uuid;
  v_dest_status public.vehicle_status;
  v_src_company uuid;
  v_tgt_company uuid;
  v_src_name text;
  v_tgt_name text;
  v_today date;
  v_link uuid;
  v_key uuid;
  v_returns uuid;
  v_docs jsonb := coalesce(p_copied_docs, '[]'::jsonb);
  v_prefix text;
  v_fx record;
  v_dest_fx record;
  v_snapshot uuid;
  v_fleet text;
  v_transfer uuid;
  v_manifest jsonb;
  v_prev_flag text := coalesce(current_setting('kepwise.company_transfer', true), '');
begin
  if v_me is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  -- Замок на источник: вторая вкладка ждёт и потом видит архив (not_found).
  perform 1 from public.vehicles where id = p_vehicle for update;

  v_preview := public.vehicle_transfer_preview(p_vehicle, p_target);
  if jsonb_array_length(v_preview -> 'blockers') > 0 then
    v_code := v_preview -> 'blockers' ->> 0;
    raise exception '%', v_code
      using errcode = case split_part(v_code, ':', 1)
                        when 'forbidden' then '42501'
                        when 'plate_taken' then '23505'
                        when 'vin_taken' then '23505'
                        else 'P0001' end;
  end if;

  select * into v from public.vehicles where id = p_vehicle;
  v_is_return := (v_preview ->> 'is_return')::boolean;
  v_landing := (v_preview ->> 'target_org')::uuid;

  -- Куда кладём: при возврате — прежняя карточка; иначе — новая с id из вызова.
  if v_is_return then
    v_dest := (v_preview ->> 'target_vehicle_id')::uuid;
    if p_new_vehicle is not null and p_new_vehicle <> v_dest then
      raise exception 'invalid_argument' using errcode = '22023';
    end if;
    perform 1 from public.vehicles where id = v_dest for update;
  else
    v_dest := coalesce(p_new_vehicle, gen_random_uuid());
    if exists (select 1 from public.vehicles where id = v_dest) then
      raise exception 'invalid_argument' using errcode = '22023';
    end if;
  end if;

  -- Копии файлов: ровно набор превью, каждая — под папкой получателя.
  if jsonb_typeof(v_docs) <> 'array' then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;
  v_prefix := v_landing::text || '/' || v_dest::text || '/';
  if (select coalesce(array_agg(x ->> 'id' order by x ->> 'id'), '{}') from jsonb_array_elements(v_docs) x)
     is distinct from
     (select coalesce(array_agg(d ->> 'id' order by d ->> 'id'), '{}')
        from jsonb_array_elements(v_preview -> 'documents_to_copy') d)
     or exists (
       select 1 from jsonb_array_elements(v_docs) x
        where jsonb_typeof(x) <> 'object'
           or coalesce(x ->> 'storage_path', '') not like v_prefix || '_%'
           or position('..' in x ->> 'storage_path') > 0
           or position('//' in x ->> 'storage_path') > 0)
     or (select count(distinct x ->> 'storage_path') <> count(*) from jsonb_array_elements(v_docs) x) then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;

  select coalesce(o.parent_id, o.id), (now() at time zone coalesce(o.timezone, 'Europe/Berlin'))::date
    into v_src_company, v_today
    from public.organizations o where o.id = v.organization_id;
  select coalesce(o.parent_id, o.id) into v_tgt_company from public.organizations o where o.id = v_landing;
  select name into v_src_name from public.organizations where id = v_src_company;
  select name into v_tgt_name from public.organizations where id = v_tgt_company;
  select l.id into v_link
    from public.company_links l
   where l.status = 'active'
     and l.company_a = least(v_src_company, v_tgt_company)
     and l.company_b = greatest(v_src_company, v_tgt_company);

  -- Состояние у получателя: поломка остаётся поломкой, остальное — «на базе»
  -- (водителя и тура у него там нет).
  v_dest_status := case when v.status in ('in_maintenance', 'out_of_service') then v.status
                        else 'at_base'::public.vehicle_status end;

  -- Страж «как мяч» (238, company_transfer_lock) держит архивную карточку переданной
  -- машины от «Вернуть в парк» и удаления; оживить её может только эта функция —
  -- флаг транзакции, снимается до выхода.
  perform set_config('kepwise.company_transfer', 'on', true);

  -- ── Запись у получателя: новая или прежняя карточка ────────────────────────
  if v_is_return then
    update public.vehicles d
       set plate_number = v.plate_number, vehicle_type = v.vehicle_type, make = v.make, model = v.model,
           year = v.year, vin = v.vin, last_service_odometer = v.last_service_odometer,
           service_interval_km = v.service_interval_km, status = v_dest_status,
           avg_fuel_consumption = v.avg_fuel_consumption, postal_code = v.postal_code, geo_zone = v.geo_zone,
           warranty_expires_at = v.warranty_expires_at, warranty_dealer_name = v.warranty_dealer_name,
           has_scanner = v.has_scanner, has_fire_extinguisher = v.has_fire_extinguisher,
           has_cargo_net = v.has_cargo_net, has_blaue_mappe = v.has_blaue_mappe,
           equipment_custom = v.equipment_custom, vehicle_class = v.vehicle_class, fuel_type = v.fuel_type,
           tank_liters = v.tank_liters, trim = v.trim, has_warning_triangle = v.has_warning_triangle,
           has_first_aid_kit = v.has_first_aid_kit, has_hand_truck = v.has_hand_truck,
           has_safety_shoes = v.has_safety_shoes, has_safety_vest = v.has_safety_vest,
           adblue_tank_liters = v.adblue_tank_liters, battery_kwh = v.battery_kwh,
           avg_kwh_consumption = v.avg_kwh_consumption, avg_adblue_consumption = v.avg_adblue_consumption,
           gross_weight_kg = v.gross_weight_kg, ownership = v.ownership, in_fleet_since = v.in_fleet_since,
           used_for_kep = v.used_for_kep,
           is_archived = false, archived_at = null, replacement_suggested_vehicle_id = null,
           assigned_employee_id = null, tour_id = null, client_tour_number = null
     where d.id = v_dest;
  else
    -- Колонки перечислены явно (см. шапку): новая колонка vehicles не уезжает сама.
    insert into public.vehicles (
      id, organization_id, plate_number, vehicle_type, make, model, year, vin, current_odometer,
      last_service_odometer, service_interval_km, status, avg_fuel_consumption, postal_code, geo_zone,
      warranty_expires_at, warranty_dealer_name, has_scanner, has_fire_extinguisher, has_cargo_net,
      has_blaue_mappe, equipment_custom, vehicle_class, fuel_type, tank_liters, trim,
      has_warning_triangle, has_first_aid_kit, has_hand_truck, has_safety_shoes, has_safety_vest,
      adblue_tank_liters, battery_kwh, avg_kwh_consumption, avg_adblue_consumption, gross_weight_kg,
      ownership, in_fleet_since, used_for_kep)
    values (
      v_dest, v_landing, v.plate_number, v.vehicle_type, v.make, v.model, v.year, v.vin, v.current_odometer,
      v.last_service_odometer, v.service_interval_km, v_dest_status, v.avg_fuel_consumption, v.postal_code,
      v.geo_zone, v.warranty_expires_at, v.warranty_dealer_name, v.has_scanner, v.has_fire_extinguisher,
      v.has_cargo_net, v.has_blaue_mappe, v.equipment_custom, v.vehicle_class, v.fuel_type, v.tank_liters,
      v.trim, v.has_warning_triangle, v.has_first_aid_kit, v.has_hand_truck, v.has_safety_shoes,
      v.has_safety_vest, v.adblue_tank_liters, v.battery_kwh, v.avg_kwh_consumption,
      v.avg_adblue_consumption, v.gross_weight_kg, v.ownership, v.in_fleet_since, v.used_for_kep);
  end if;
  select fleet_number into v_fleet from public.vehicles where id = v_dest;

  -- ── Пробег: закрывающая точка у А, стартовая у Б ───────────────────────────
  if v.current_odometer > 0 then
    insert into public.vehicle_odometer_entries (organization_id, vehicle_id, odometer, source, recorded_by, comment)
    values (v.organization_id, p_vehicle, v.current_odometer, 'transfer', v_me, coalesce(v_tgt_name, '')),
           (v_landing, v_dest, v.current_odometer, 'transfer', v_me, coalesce(v_src_name, ''));
  end if;

  -- ── Документы закрытого списка (при возврате — без уже имеющихся) ──────────
  insert into public.vehicle_documents (organization_id, vehicle_id, doc_type, provider, number,
                                        issued_on, expires_on, file_path, retention_until)
  select v_landing, v_dest, d.doc_type, d.provider, d.number, d.issued_on, d.expires_on,
         case when d.file_path is null then null
              else (select x ->> 'storage_path' from jsonb_array_elements(v_docs) x
                     where x ->> 'id' = d.id::text) end,
         d.retention_until
    from public.vehicle_documents d
   where d.vehicle_id = p_vehicle and d.doc_type in ('tuv_hu', 'warranty')
     and (not v_is_return or not exists (
       select 1 from public.vehicle_documents e
        where e.vehicle_id = v_dest and e.doc_type = d.doc_type
          and e.expires_on is not distinct from d.expires_on));

  -- ── Регламент: точки по совпавшим пунктам Б ────────────────────────────────
  insert into public.vehicle_service_points (company_id, vehicle_id, item_id, last_done_odometer,
                                             last_done_on, skipped_at, skip_reason)
  select distinct on (ti.id)
         v_tgt_company, v_dest, ti.id, p.last_done_odometer, p.last_done_on, p.skipped_at, p.skip_reason
    from public.vehicle_service_points p
    join public.service_plan_items si on si.id = p.item_id
    join lateral (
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
   where p.vehicle_id = p_vehicle
   order by ti.id, p.updated_at desc
  on conflict (vehicle_id, item_id) do update
     set last_done_odometer = excluded.last_done_odometer,
         last_done_on = excluded.last_done_on,
         skipped_at = excluded.skipped_at,
         skip_reason = excluded.skip_reason,
         set_by_repair_id = null;

  -- ── Огнетушитель: стартовая отметка, если срок у получателя другой ─────────
  select * into v_fx from public.transfer_fx_state(p_vehicle);
  select * into v_dest_fx from public.transfer_fx_state(v_dest);
  if v_fx.due is not null and v_fx.due is distinct from v_dest_fx.due then
    -- Дата — последнего живого обхода у А, а не сегодняшняя: строка переносит
    -- срок наклейки и не выдаёт себя за свежий обход у Б.
    insert into public.vehicle_inspections (organization_id, vehicle_id, inspected_on, equipment,
                                            fire_extinguisher_due, notes, inspected_by, origin)
    values (v_landing, v_dest, v_fx.last_inspected_on, coalesce(v_fx.last_equipment, '{}'::jsonb),
            v_fx.due, '', null, 'transfer');
  end if;

  -- ── Повреждения: снимок открытых отметок (при возврате — без уже открытых) ─
  if (v_preview #>> '{goes,damage_marks}')::int > 0 then
    insert into public.vehicle_damage_inspections (organization_id, vehicle_id, created_by, status,
                                                   submitted_at, origin)
    values (v_landing, v_dest, v_me, 'submitted', now(), 'transfer')
    returning id into v_snapshot;
    insert into public.vehicle_damage_marks (organization_id, inspection_id, view, zone_id, label, severity,
                                             comment, photo_url, damage_type, mark_kind, points, source)
    select v_landing, v_snapshot, m.view, m.zone_id, m.label, m.severity, m.comment, null,
           m.damage_type, m.mark_kind, m.points, m.source
      from public.transfer_open_damage_marks(p_vehicle) m
     where not v_is_return or not exists (
       select 1 from public.transfer_open_damage_marks(v_dest) o
        where o.inspection_id <> v_snapshot
          and o.view = m.view and o.zone_id = m.zone_id and o.label = m.label
          and o.damage_type is not distinct from m.damage_type
          and o.mark_kind is not distinct from m.mark_kind
          and o.points is not distinct from m.points);
  end if;

  -- ── Источник: будущие отметки дня — «авто», висящее закрепление — закрыть ──
  -- created_at = clock_timestamp(): действует последняя строка по (created_at, id),
  -- и снятие обязано быть позже отметки, даже если та поставлена этой же транзакцией.
  insert into public.vehicle_day_marks (organization_id, vehicle_id, day, code, created_by, created_at)
  select v.organization_id, p_vehicle, d.day, null, v_me, clock_timestamp()
    from (select distinct on (m.day) m.day, m.code
            from public.vehicle_day_marks m
           where m.vehicle_id = p_vehicle and m.day > v_today
           order by m.day, m.created_at desc, m.id desc) d
   where d.code is not null;

  update public.vehicle_assignments
     set released_at = now()
   where vehicle_id = p_vehicle and released_at is null;

  -- ── Источник — в архив ─────────────────────────────────────────────────────
  update public.vehicles
     set is_archived = true, archived_at = now(), status = 'out_of_service',
         tour_id = null, client_tour_number = null
   where id = p_vehicle;
  perform set_config('kepwise.company_transfer', v_prev_flag, true);

  insert into public.vehicle_status_events (organization_id, vehicle_id, previous_status, new_status,
                                            event_type, actor_id, comment)
  values (v.organization_id, p_vehicle, v.status, 'out_of_service', 'transferred_out', v_me,
          coalesce(v_tgt_name, '')),
         (v_landing, v_dest, case when v_is_return then 'out_of_service'::public.vehicle_status end,
          v_dest_status, case when v_is_return then 'returned_in' else 'transferred_in' end, v_me,
          coalesce(v_src_name, ''));

  -- ── Журнал ─────────────────────────────────────────────────────────────────
  v_key := coalesce(public.transfer_object_key('vehicle', p_vehicle), gen_random_uuid());
  if v_is_return then
    select t.id into v_returns
      from public.company_transfers t
     where t.kind = 'vehicle' and t.object_key = v_key
       and t.source_org in (select public.company_org_ids(v_tgt_company))
     order by t.transferred_at desc
     limit 1;
  end if;

  -- Манифест — превью на момент передачи, без путей файлов А и с фактическим
  -- номером парка.
  v_manifest := (v_preview - 'documents_to_copy')
    || jsonb_build_object(
         'changes', (v_preview -> 'changes') || jsonb_build_object('fleet_number_after', v_fleet),
         'target_vehicle_id', v_dest,
         'documents_copied', jsonb_array_length(v_docs));

  insert into public.company_transfers (link_id, kind, object_key, source_org, source_id, target_org,
                                        target_id, source_name, target_name, transferred_by,
                                        transferred_at, manifest, returns_transfer_id)
  values (v_link, 'vehicle', v_key, v.organization_id, p_vehicle, v_landing, v_dest,
          coalesce(v_src_name, ''), coalesce(v_tgt_name, ''), v_me,
          -- clock_timestamp: несколько передач одной транзакцией (смоук) остаются упорядоченными.
          clock_timestamp(), v_manifest, v_returns)
  returning id into v_transfer;

  return jsonb_build_object(
    'transfer_id', v_transfer,
    'target_id', v_dest,
    'target_org', v_landing,
    'is_return', v_is_return,
    'fleet_number', v_fleet,
    'manifest', v_manifest
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.vehicle_transfer_preview(p_vehicle uuid, p_target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    'tour_cleared', v.tour_id is not null or nullif(btrim(coalesce(v.client_tour_number, '')), '') is not null,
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
$function$
;

CREATE OR REPLACE FUNCTION public.warenschaden_backfill(p_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare v_count integer;
begin
  with ins as (
    insert into public.warenschaden_claims
      (organization_id, complaint_id, parcel_number, status, kind, client_tour_no,
       driver_id, driver_source, created_at, status_changed_at)
    select c.organization_id, c.id, c.parcel_number, 'expected', 'lost', c.client_tour_no,
           c.driver_id, case when c.driver_id is null then null else 'complaint' end,
           now(), now()
      from public.complaints c
     where c.status = 'lost'
       and (p_ids is null or c.id = any (p_ids))
       and not exists (select 1 from public.warenschaden_claims w where w.complaint_id = c.id)
    returning id, organization_id, complaint_id
  ), parcels as (
    insert into public.warenschaden_parcels (organization_id, claim_id, parcel_number)
    select i.organization_id, i.id, p.parcel_number
      from ins i
      join public.complaint_parcels p on p.complaint_id = i.complaint_id
    returning 1
  )
  select count(*) into v_count from ins;
  return v_count;
end;
$function$
;


revoke all on function public.complaint_status_from_legacy(public.complaint_client_status, public.complaint_internal_status) from public, anon;
grant execute on function public.complaint_status_from_legacy(public.complaint_client_status, public.complaint_internal_status) to authenticated, service_role;

comment on function public.complaints_client_backfill(uuid[]) is
  'Бэкфилл 257: kind/status/closed_at/due_legacy/client_tour_no для жалоб без kind/status. Вызывается миграцией и смоуком; клиенту не выдан.';
comment on function public.complaints_fill_tour_no() is
  'Жалобы (259): при вставке с tour_id и пустым client_tour_no подставляет номер тура той же организации (старый код в окне миграции → деплой).';
comment on function public.complaint_driver_evidence(uuid, date, text[]) is
  'Жалобы (258): доводы о водителе тура заказчика на дату — plan, flex_help, regular_logged (все события assigned/unassigned, event), regular_current; absent — только признак. Окно: сегодня − 180 … сегодня. Право claims.';
comment on column public.organizations.carrier is
  'Перевозчик (заказчик), которого обслуживает компания. Свободный текст с пресетами в UI.';

-- 4. Статус жалобы и источник водителя — без триггеров (спек Р.3) --------------------
alter table public.complaints drop constraint complaints_status_check;
alter table public.complaints drop constraint complaints_driver_source_check;

set local session_replication_role = replica;
update public.complaints set status = 'waiting_client' where status = 'waiting_gls';
update public.complaints set driver_source = 'client_name' where driver_source = 'gls_name';
set local session_replication_role = origin;

alter table public.complaints add constraint complaints_status_check
  check (status = any (array['open', 'waiting_client', 'resolved', 'lost', 'no_consequence', 'archived']));
alter table public.complaints add constraint complaints_driver_source_check
  check (driver_source = any (array['client_name', 'plan', 'flex_help', 'regular_logged', 'regular_current', 'manual']));

-- 5. Marktzugang: история выгрузок остаётся правдой о прошлом (спек Р.5) -------------
alter table public.ma_export_submissions drop constraint ma_export_submissions_recipient_check;
alter table public.ma_export_submissions add constraint ma_export_submissions_recipient_check
  check (recipient = any (array['BNETZA', 'PQKEP', 'AUFTRAGGEBER', 'GLS', 'OTHER']));

alter table public.ma_export_snapshots drop constraint ma_export_snapshots_kind_check;
alter table public.ma_export_snapshots add constraint ma_export_snapshots_kind_check
  check (kind = any (array['bnetza_checklist', 'bnetza_file', 'pq_ausfuellhilfe', 'pq_package', 'pq_file',
                           'client_package', 'client_file', 'gls_package', 'gls_file']));

-- 6. Marktzugang: список GLS → AUFTRAGGEBER (спек Р.2) ----------------------------------
insert into public.ma_lists (code, name_de, name_key, version, source_url, is_statutory, client_code, sort_order, valid_from, valid_to)
select 'AUFTRAGGEBER', 'Unterlagen Auftraggeber', 'maList_AUFTRAGGEBER', l.version, l.source_url, l.is_statutory,
       'AUFTRAGGEBER', l.sort_order, l.valid_from, l.valid_to
  from public.ma_lists l
 where l.code = 'GLS';

update public.ma_list_items set list_code = 'AUFTRAGGEBER' where list_code = 'GLS';
update public.ma_item_marks set list_code = 'AUFTRAGGEBER' where list_code = 'GLS';
update public.ma_finding_dismissals set list_code = 'AUFTRAGGEBER' where list_code = 'GLS';
update public.ma_rules set lists = array_replace(lists, 'GLS', 'AUFTRAGGEBER') where 'GLS' = any (lists);
delete from public.ma_lists where code = 'GLS';

-- 6a. Базовая линия напоминаний (спек Р.7): фирмам, у которых список уже был (заказчик
-- GLS в профиле — прежнее условие client_code 'GLS', тем же словом, что hasClient),
-- отметка «базовая линия списка записана» ставится сразу: для них «Unterlagen
-- Auftraggeber» не новый, письма идут как прежде. Остальным крон запишет её сам —
-- первым прогоном без писем. Пометка channels.source — чтобы откат убрал ровно эти строки.
insert into public.ma_reminder_sends (organization_id, key, status, sent_on, channels)
select p.organization_id, 'baseline:list:AUFTRAGGEBER', 'suppressed',
       (now() at time zone 'Europe/Berlin')::date, '{"source": "migration_270"}'::jsonb
  from public.ma_company_profiles p
 where exists (select 1 from unnest(p.clients) c where upper(c) ~ '(^|[^A-Z0-9])GLS([^A-Z0-9]|$)')
on conflict (organization_id, key) do nothing;

-- 7. Перевозчик жалобы по умолчанию не GLS ---------------------------------------------
alter table public.complaints alter column carrier set default '';

-- 8. Самопроверка: в каталоге схем public и ai «gls» не осталось ------------------------
do $$
declare
  v_hits text;
begin
  select string_agg(hit, E'\n' order by hit) into v_hits from (
    select 'function ' || p.oid::regprocedure::text as hit
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'ai') and p.prokind in ('f', 'p')
       and (p.proname ilike '%gls%' or pg_get_functiondef(p.oid) ilike '%gls%')
    union all
    select 'view ' || schemaname || '.' || viewname from pg_views
     where schemaname in ('public', 'ai') and (viewname ilike '%gls%' or definition ilike '%gls%')
    union all
    select 'matview ' || schemaname || '.' || matviewname from pg_matviews
     where schemaname in ('public', 'ai') and (matviewname ilike '%gls%' or definition ilike '%gls%')
    union all
    select 'policy ' || schemaname || '.' || tablename || ' ' || policyname from pg_policies
     where schemaname in ('public', 'ai')
       and (policyname ilike '%gls%' or qual ilike '%gls%' or with_check ilike '%gls%')
    union all
    select 'constraint ' || c.conrelid::regclass::text || ' ' || c.conname
      from pg_constraint c join pg_namespace n on n.oid = c.connamespace
     where n.nspname in ('public', 'ai')
       and (c.conname ilike '%gls%'
            or (case when c.conname in ('ma_export_submissions_recipient_check', 'ma_export_snapshots_kind_check')
                     then replace(replace(replace(pg_get_constraintdef(c.oid),
                            '''GLS''::text', ''), '''gls_package''::text', ''), '''gls_file''::text', '')
                     else pg_get_constraintdef(c.oid) end) ilike '%gls%')
    union all
    select 'index ' || schemaname || '.' || indexname from pg_indexes
     where schemaname in ('public', 'ai') and (indexname ilike '%gls%' or indexdef ilike '%gls%')
    union all
    select 'trigger ' || t.tgrelid::regclass::text || ' ' || t.tgname
      from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
     where n.nspname in ('public', 'ai') and not t.tgisinternal and t.tgname ilike '%gls%'
    union all
    select 'relation ' || n.nspname || '.' || c.relname
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname in ('public', 'ai') and c.relname ilike '%gls%'
    union all
    select 'column ' || c.relname || '.' || a.attname
      from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
     where n.nspname in ('public', 'ai')
       and a.attnum > 0 and not a.attisdropped and a.attname ilike '%gls%'
    union all
    select 'default ' || d.adrelid::regclass::text
      from pg_attrdef d join pg_class c on c.oid = d.adrelid join pg_namespace n on n.oid = c.relnamespace
     where n.nspname in ('public', 'ai') and pg_get_expr(d.adbin, d.adrelid) ilike '%gls%'
    union all
    select 'type ' || n.nspname || '.' || t.typname
      from pg_type t join pg_namespace n on n.oid = t.typnamespace
     where n.nspname in ('public', 'ai') and t.typname ilike '%gls%'
    union all
    select 'enum ' || t.typname || '.' || e.enumlabel
      from pg_enum e join pg_type t on t.oid = e.enumtypid join pg_namespace n on n.oid = t.typnamespace
     where n.nspname in ('public', 'ai') and e.enumlabel ilike '%gls%'
    union all
    select 'comment ' || d.classoid::regclass::text || ' ' || d.objoid::text || '/' || d.objsubid::text
      from pg_description d
     where d.description ilike '%gls%'
       and (d.classoid <> 'pg_proc'::regclass
            or d.objoid in (select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                             where n.nspname in ('public', 'ai')))
       and (d.classoid <> 'pg_class'::regclass
            or d.objoid in (select c.oid from pg_class c join pg_namespace n on n.oid = c.relnamespace
                             where n.nspname in ('public', 'ai')))
    union all
    select 'data ma_lists' where exists (select 1 from public.ma_lists where code = 'GLS' or client_code = 'GLS')
    union all
    select 'data ma_list_items' where exists (select 1 from public.ma_list_items where list_code = 'GLS')
    union all
    select 'data ma_item_marks' where exists (select 1 from public.ma_item_marks where list_code = 'GLS')
    union all
    select 'data ma_finding_dismissals' where exists (select 1 from public.ma_finding_dismissals where list_code = 'GLS')
    union all
    select 'data ma_rules' where exists (select 1 from public.ma_rules where 'GLS' = any (lists))
    union all
    select 'data complaints' where exists (select 1 from public.complaints
                                            where status = 'waiting_gls' or driver_source = 'gls_name')
  ) s;

  if v_hits is not null then
    raise exception '270: в каталоге осталось «gls»:%', E'\n' || v_hits;
  end if;
end $$;

commit;
