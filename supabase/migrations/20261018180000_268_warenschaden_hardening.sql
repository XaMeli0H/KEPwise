-- supabase/migrations/20261018180000_268_warenschaden_hardening.sql
-- 268. Warenschaden / UHB — усиление 267 по итогам ревью безопасности и стыков: база сама
-- держит то, что до сих пор держали только server actions. Модуль доступа: 'claims'.
--
-- Зачем: у authenticated есть прямой доступ к PostgREST, и всё, что проверяет только
-- action (переход статуса, доли = Forderung, кто решил доли, удаление), прямым запросом
-- обходилось: «Найдено» без подписи клиента, доли водителя без водителя, чужое имя в
-- «решил», удалённое требование без события warenschaden_deleted. Аудит (HGB 10 лет)
-- верит только тому, что база не даст переписать.
--
-- Решения:
-- • Неизменяемые колонки требования (триггер warenschaden_claims_immutable, только для
--   клиентских ролей authenticated / anon): id, created_at, created_by при UPDATE не
--   меняются. created_by → null разрешён (удаление аккаунта, on delete set null). Смену
--   organization_id уже держит страж 194 (zzz_org_change_guard): переезд — только
--   definer-функцией (postgres), здесь не дублируется, чтобы отказ звучал одним кодом
--   org_change_forbidden. Служебный ключ и крон под этот триггер не попадают.
-- • split_decided_by («кто решил доли»): если сессия есть (auth.uid() не null) и значение
--   меняется — только на себя или в null («Вернуть в поиск»). Касается любой роли с
--   сессией, на INSERT — тоже: definer-функции с сессией колонку не трогают.
-- • id и created_by при INSERT клиентом ставит база (замена тела
--   warenschaden_claims_stamp_created из 267): id — gen_random_uuid() (actions его не
--   задают, PostgREST отдаёт новый в returning), created_by — auth.uid(). Иначе клиент мог
--   выбрать id заранее (подбор под чужую ссылку) и вписать автором другого человека.
-- • Статусы — по таблице спека «Статусы и переходы» (триггер warenschaden_claims_status_rules,
--   только клиентские роли): expected → open; open → found | lost | rejected; закрытые
--   (found, lost, rejected, no_consequence) → open. expected → no_consequence — только крон
--   служебным ключом (сторож миграций 18.10: прямой запрос закрывал ожидаемое без срока и
--   без события); open → lost — только с долями (company_eur и driver_eur заданы). INSERT клиентом —
--   только expected или open (закрытое рождается переходом, а не вставкой; неизвестный
--   статус по-прежнему ловит CHECK — триггер его пропускает). Инварианты итога проверяются,
--   когда меняются статус или колонки инварианта (а не на каждой правке бумаги — строки,
--   заведённые сидом служебным ключом, не должны блокировать правку адреса):
--     lost с долями — company_eur + driver_eur = amount_eur (numeric(10,2) — точно, в
--     центах), driver_eur > 0 ⇒ driver_id задан; found — proof_file_paths не пуст;
--     rejected — closing_note не пуст.
--   Тексты исключений совпадают с кодами ActionError (warenschaden_bad_transition,
--   warenschaden_split_mismatch, warenschaden_no_driver_share, warenschaden_proof_required,
--   warenschaden_reason_required): dbError в actions переводит их человеку.
-- • Удаление требований и итогов месяца — только action служебным ключом после гарда и
--   чтения строки своей организации (как cancelComplaintComment): revoke delete у
--   authenticated, политики delete сняты. Причина — событие warenschaden_deleted со снимком
--   и уборка файлов: прямой delete не оставлял ни того, ни другого. Посылки
--   (warenschaden_parcels) удаляются как раньше: набор доп. посылок заменяется целиком.
-- • «Оплачено за месяц»: entered_by / entered_at при insert и update клиентом ставит база
--   (триггер warenschaden_months_stamp_entered) — автор итога из сессии, не из формы.
-- • move_employee_to_location (267) переопределён целиком; отличие одно, помечено «268»:
--   требование с жалобой едет, только если его жалоба после переноса лежит в целевом депо
--   (требование живёт там же, где жалоба, п. 3 спека). В 267 условие было «жалоба не из
--   оставшихся»: требование, чья жалоба записана на ДРУГОГО водителя (тот не переводится),
--   уезжало от своей жалобы. Ожидаемое без жалобы — по водителю, как раньше. Счёт
--   warenschaden_kept прежний: все его незакрытые требования, оставшиеся в старом депо.
--
-- Откат (до записи новых данных):
--   drop trigger warenschaden_claims_immutable on public.warenschaden_claims;
--   drop trigger warenschaden_claims_status_rules on public.warenschaden_claims;
--   drop trigger warenschaden_months_stamp_entered on public.warenschaden_months;
--   drop function public.warenschaden_claims_immutable(), public.warenschaden_claims_status_rules(),
--     public.warenschaden_months_stamp_entered();
--   warenschaden_claims_stamp_created и move_employee_to_location — тела из 267;
--   grant delete on public.warenschaden_claims, public.warenschaden_months to authenticated;
--   политики "warenschaden_claims delete" / "warenschaden_months delete" — тексты из 267.

begin;
set local lock_timeout = '5s';

-- ═══ 1. Неизменяемые колонки и «кто решил доли» ═════════════════════════════

create function public.warenschaden_claims_immutable()
returns trigger
language plpgsql
set search_path = public
as $$
declare v_uid uuid := auth.uid();
begin
  if tg_op = 'UPDATE' and current_user in ('authenticated', 'anon') then
    if new.id is distinct from old.id
       or new.created_at is distinct from old.created_at
       or (new.created_by is distinct from old.created_by and new.created_by is not null) then
      raise exception 'warenschaden_immutable'
        using errcode = '42501',
              detail = 'warenschaden_claims: id, created_at, created_by не меняются';
    end if;
  end if;

  if v_uid is not null
     and new.split_decided_by is not null
     and new.split_decided_by is distinct from v_uid
     and (tg_op = 'INSERT' or new.split_decided_by is distinct from old.split_decided_by) then
    raise exception 'warenschaden_split_actor'
      using errcode = '42501',
            detail = 'split_decided_by: только автор сессии (auth.uid()) или null';
  end if;
  return new;
end;
$$;

revoke all on function public.warenschaden_claims_immutable() from public, anon, authenticated;

create trigger warenschaden_claims_immutable
before insert or update on public.warenschaden_claims
for each row execute function public.warenschaden_claims_immutable();

-- ═══ 2. id и created_by при вставке клиентом (тело 267 + две строки «268») ═══

create or replace function public.warenschaden_claims_stamp_created()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon') then
    -- 268: id и автор — от базы, а не из запроса.
    new.id := gen_random_uuid();
    new.created_by := auth.uid();
    new.created_at := now();
    new.status_changed_at := now();
  end if;
  return new;
end;
$$;

revoke all on function public.warenschaden_claims_stamp_created() from public, anon, authenticated;

-- ═══ 3. Статусы и инварианты итога ══════════════════════════════════════════

create function public.warenschaden_claims_status_rules()
returns trigger
language plpgsql
set search_path = public
as $$
declare v_status_changed boolean;
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    v_status_changed := true;
    -- Закрытое рождается переходом из open, а не вставкой. Неизвестный статус — дело CHECK.
    if new.status in ('found', 'lost', 'rejected', 'no_consequence') then
      raise exception 'warenschaden_bad_transition'
        using errcode = '23514', detail = format('insert: статус %s только переходом', new.status);
    end if;
  else
    v_status_changed := new.status is distinct from old.status;
    if v_status_changed and not (
         -- «ohne Folgen» из ожидаемого ставит только крон (служебный ключ): без бумаги
         -- и до срока клиент его не закрывает.
         (old.status = 'expected' and new.status = 'open')
      or (old.status = 'open' and new.status in ('found', 'lost', 'rejected'))
      or (old.status in ('found', 'lost', 'rejected', 'no_consequence') and new.status = 'open')
    ) then
      raise exception 'warenschaden_bad_transition'
        using errcode = '23514', detail = format('%s → %s не по таблице переходов', old.status, new.status);
    end if;
  end if;

  -- «Потеряно» клиентом — только с долями: Forderung обязана быть на кого-то разнесена.
  if new.status = 'lost' and v_status_changed and (new.company_eur is null or new.driver_eur is null) then
    raise exception 'warenschaden_split_mismatch'
      using errcode = '23514', detail = 'lost: нужны доли company_eur и driver_eur';
  end if;
  if new.status = 'lost'
     and (new.company_eur is not null or new.driver_eur is not null)
     and (v_status_changed
          or new.company_eur is distinct from old.company_eur
          or new.driver_eur is distinct from old.driver_eur
          or new.amount_eur is distinct from old.amount_eur
          or new.driver_id is distinct from old.driver_id) then
    if new.amount_eur is null
       or coalesce(new.company_eur, 0) + coalesce(new.driver_eur, 0) <> new.amount_eur then
      raise exception 'warenschaden_split_mismatch'
        using errcode = '23514', detail = 'lost: company_eur + driver_eur обязаны равняться amount_eur';
    end if;
    if coalesce(new.driver_eur, 0) > 0 and new.driver_id is null then
      raise exception 'warenschaden_no_driver_share'
        using errcode = '23514', detail = 'lost: доля водителя без водителя';
    end if;
  end if;

  if new.status = 'found'
     and (v_status_changed or new.proof_file_paths is distinct from old.proof_file_paths)
     and cardinality(coalesce(new.proof_file_paths, '{}')) = 0 then
    raise exception 'warenschaden_proof_required'
      using errcode = '23514', detail = 'found: нужен файл подписи клиента (proof_file_paths)';
  end if;

  if new.status = 'rejected'
     and (v_status_changed or new.closing_note is distinct from old.closing_note)
     and btrim(coalesce(new.closing_note, '')) = '' then
    raise exception 'warenschaden_reason_required'
      using errcode = '23514', detail = 'rejected: нужна причина (closing_note)';
  end if;

  return new;
end;
$$;

revoke all on function public.warenschaden_claims_status_rules() from public, anon, authenticated;

create trigger warenschaden_claims_status_rules
before insert or update on public.warenschaden_claims
for each row execute function public.warenschaden_claims_status_rules();

-- ═══ 4. Удаление — только action служебным ключом; автор итога месяца ════════

drop policy if exists "warenschaden_claims delete" on public.warenschaden_claims;
drop policy if exists "warenschaden_months delete" on public.warenschaden_months;
revoke delete on public.warenschaden_claims, public.warenschaden_months from authenticated;

create function public.warenschaden_months_stamp_entered()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.entered_by := auth.uid();
    new.entered_at := now();
  end if;
  return new;
end;
$$;

revoke all on function public.warenschaden_months_stamp_entered() from public, anon, authenticated;

create trigger warenschaden_months_stamp_entered
before insert or update on public.warenschaden_months
for each row execute function public.warenschaden_months_stamp_entered();

-- ═══ 5. Перевод сотрудника: требование едет только за своей жалобой (от 267) ═
-- Версия 267 целиком; отличие одно — условие переноса требований, помечено «268».
-- Сигнатура и права прежние (132: execute — authenticated; проверка — company_admin_or_raise).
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
  -- 258: жалобы, которые остаются в старом депо (их задача GLS уже есть в целевом).
  v_kept_ids uuid[] := '{}';
  v_complaints_kept integer := 0;
  -- 267: требования GLS, которые остаются (их Schaden-Nr. уже есть в целевом), и счёт.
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
  -- 258: жалоба, чей ключ задачи GLS уже есть в целевом депо, не переезжает — иначе
  -- unique (organization_id, gls_task_key) уронил бы весь перевод на 23505. Из
  -- нескольких его жалоб с одним ключом (из разных депо) едет одна, самая ранняя.
  -- Решение — ДО переноса: после него сравнивать уже не с чем.
  select coalesce(array_agg(k.id), '{}') into v_kept_ids
    from (
      select c.id, c.gls_task_key,
             row_number() over (partition by c.gls_task_key order by c.recorded_at, c.id) as rn
        from public.complaints c
       where c.driver_id = p_employee and c.organization_id <> p_target
         and c.gls_task_key is not null
    ) k
   where k.rn > 1
      or exists (select 1 from public.complaints x
                  where x.organization_id = p_target and x.gls_task_key = k.gls_task_key);
  v_complaints_kept := cardinality(v_kept_ids);
  -- Посылки и лента (257) едут сами: составной FK (complaint_id, organization_id)
  -- с ON UPDATE CASCADE. Сами их не трогаем — иначе 23503 до переезда жалобы.
  with cm as (
    update public.complaints set organization_id = p_target
     where driver_id = p_employee and organization_id <> p_target
       and not (id = any (v_kept_ids))
    returning 1
  ) select count(*) into v_complaints from cm;
  -- 267: требования GLS водителя — только ещё не закрытые (expected / open, п. 8):
  -- закрытые остаются в депо, где считался их месяц. Требование, чей Schaden-Nr. уже есть
  -- в целевом депо, остаётся — иначе unique (organization_id, gls_claim_key) уронил бы
  -- перевод; из нескольких его с одним ключом едет самое раннее. Решение — до переноса.
  select coalesce(array_agg(k.id), '{}') into v_ws_kept_ids
    from (
      select w.id, w.gls_claim_key,
             row_number() over (partition by w.gls_claim_key order by w.created_at, w.id) as rn
        from public.warenschaden_claims w
       where w.driver_id = p_employee and w.organization_id <> p_target
         and w.organization_id in (select public.company_org_ids(v_company))
         and w.status in ('expected', 'open')
         and w.gls_claim_key is not null
    ) k
   where k.rn > 1
      or exists (select 1 from public.warenschaden_claims x
                  where x.organization_id = p_target and x.gls_claim_key = k.gls_claim_key);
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
    -- 258: сколько его жалоб осталось в старом депо (задача GLS уже есть в целевом).
    'complaints_kept', v_complaints_kept,
    -- 267: сколько его незакрытых требований GLS переехало и сколько осталось
    -- (Schaden-Nr. уже есть в целевом депо или жалоба не в целевом).
    'warenschaden_moved', v_ws_moved,
    'warenschaden_kept', v_ws_kept
  );
end;
$function$;

commit;

-- Проверка ДО (в облаке, перед применением; 267 уже применена) — ожидается true:
-- select to_regclass('public.warenschaden_claims') is not null
--    and to_regprocedure('public.warenschaden_claims_status_rules()') is null as ready_for_268;

-- Проверка ПОСЛЕ — в каждой колонке ожидаемое значение справа:
-- select
--   (select count(*) from pg_trigger where not tgisinternal and tgname in
--     ('warenschaden_claims_immutable', 'warenschaden_claims_status_rules',
--      'warenschaden_months_stamp_entered')) as hardening_triggers,                                   -- 3
--   has_table_privilege('authenticated', 'public.warenschaden_claims', 'delete') as claims_delete,     -- false
--   has_table_privilege('authenticated', 'public.warenschaden_months', 'delete') as months_delete,     -- false
--   has_table_privilege('authenticated', 'public.warenschaden_parcels', 'delete') as parcels_delete,   -- true
--   (select count(*) from pg_policies where schemaname = 'public'
--     and policyname in ('warenschaden_claims delete', 'warenschaden_months delete')) as delete_policies, -- 0
--   (select prosrc like '%gen_random_uuid()%' from pg_proc
--     where oid = 'public.warenschaden_claims_stamp_created()'::regprocedure) as stamp_sets_id,         -- true
--   (select prosrc like '%268: требование живёт там же, где жалоба%' from pg_proc
--     where oid = 'public.move_employee_to_location(uuid,uuid)'::regprocedure) as move_268;            -- true
