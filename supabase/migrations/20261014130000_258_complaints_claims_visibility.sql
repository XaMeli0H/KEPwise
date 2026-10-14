-- supabase/migrations/20261014130000_258_complaints_claims_visibility.sql
-- 258. Reklamationen GLS: водители и туры для модуля 'claims' через узкие определители,
-- история жалобы, перевод водителя с жалобами, витрина ai.complaints.
--
-- Спек: docs/superpowers/specs/2026-10-14-gls-reklamationen-core-design.md —
-- «Видимость водителей и туров для claims (М1)», «Перевод водителя в другое депо (М7)»,
-- «Журнал», «Определение водителя».
--
-- Зачем: RLS не даёт 'claims' читать employees, tours, tour_plan_entries,
-- courier_day_entries, leaves/sick_leaves и audit_log. У сотрудника «только Claims»
-- уже сегодня пустые имена водителей в списке жалоб, а определить водителя по туру и
-- дате ему нечем. Открывать эти таблицы целиком 'claims' нельзя (кадровые данные,
-- больничные — ст. 9 DSGVO).
--
-- Решения:
-- • Четыре функции-определителя отдают минимум и ничего сверх:
--     complaint_people(org, дата)          — водители (включая уволенных) для ручного выбора;
--     complaint_people_names(org, ids)     — имена: водители этой организации ИЛИ те, на кого
--                                            ссылается её жалоба, — не любой сотрудник по uuid;
--     complaint_tours(org)                 — туры, включая архивные (подсказки поля тура);
--     complaint_driver_evidence(org, дата, номера) — доводы о водителе без оценки
--                                            (оценивает src/lib/complaints/driver-resolve.ts).
--   Право — public.current_user_is_active_member(org) и public.current_user_has_module(org,
--   'claims') (владелец и админ проходят; хелперы на verified_uid(), правило 197/2FA;
--   провайдер — только с сессией поддержки, S8). Без права — пустой ответ, не исключение:
--   экран жалоб не падает, а показывает «не определён».
-- • worked_on_date: true/false по employment_periods; у кого периодов нет (импорт без
--   документов) — null, «без пометки». Порядок: работавшие → без периодов → остальные.
-- • Доводы о водителе (complaint_driver_evidence):
--   – окно дат — p_on от «сегодня − 180» до «сегодня» по поясу организации (ТЗ: история
--     туров ≥ 6 месяцев); вне окна — пусто. Пояс, а не current_date: ночью по Берлину
--     current_date (UTC) — это вчера;
--   – тур — по номеру НА ДАТУ: номер на p_on = from.tour_number первого переименования
--     (audit_log tour/updated) после p_on, а без переименований — текущий. Так «6400»,
--     переименованный в «6500» после даты доставки, находится по «6400», а «6500» на эту
--     дату — нет;
--   – plan — tour_plan_entries на p_on, не отменённые, replacement/flex (intern тура не
--     имеет); flex_help — живые courier_day_entries tour_help на p_on;
--   – regular_logged — ВСЕ события assigned/unassigned тура, без фильтра по дате (оценка —
--     в коде: событие в сам день, события только после даты), колонка event;
--     logged_at = created_at события;
--   – regular_current — текущий assigned_employee_id, только если по туру нет НИ ОДНОГО
--     события assigned/unassigned;
--   – absent — только признак: отпуск (leaves, любой статус — как доска Tourenplanung)
--     или больничный на p_on. Причина, даты и тип не отдаются (ст. 9);
--   – журнал ищется по всем локациям компании: тур переезжает с водителем, а его события
--     остаются в журнале прежнего депо. Сами туры — только p_org.
-- • audit_entity_events (197) переопределён целиком, отличий два, оба помечены «258»:
--   ветка 'complaint' (право claims, жалоба лежит в p_org) и поиск её событий по компании.
-- • move_employee_to_location (245) переопределён целиком, отличий три, помечены «258»:
--   жалоба, чей gls_task_key уже есть в целевом депо (или повторяется среди его же
--   жалоб — тогда едет самая ранняя), остаётся в старом; ключ ответа complaints_kept.
--   Посылки и лента едут каскадом составного FK (257) — функция их не трогает.
-- • ai.complaints пересоздана: имя водителя — по ai.can('claims') (решение владельца 14.10:
--   claims видит имена водителей; решение 111 пересмотрено, см. qa/decisions.md), плюс
--   kind, status, due_at, gls_task_no, gls_tour_no. Прежние колонки на месте. Водитель и
--   машина присоединяются только из организаций компании жалобы.
-- • Страж ссылок complaints_refs_same_company (ревью 14.10): driver_id / tour_id — простые
--   FK, и claims: edit мог вписать uuid сотрудника чужой фирмы, а затем прочитать его имя.
--   Теперь водитель и тур жалобы — только своей компании; человек соседнего депо — только
--   водитель (так бывает после перевода водителя; офис соседа не раскрываем). complaint_people_names и ai.complaints дополнительно
--   ограничены компанией на чтении — на случай строк, записанных до стража.
-- • Туры, заведённые после даты доставки, НЕ отсекаются: при подключении фирмы туры
--   заводят/импортируют сегодня, а жалобы приходят за прошлые недели — фильтр по
--   tours.created_at оставил бы их без доводов. Номер не переиспользуется (unique с
--   архивом), переименования учтены; тур «новее даты» даёт в худшем случае
--   regular_current — а это и так «предполагает, проверить».
--
-- Откат: drop function public.complaint_people(uuid, date),
--   public.complaint_people_names(uuid, uuid[]), public.complaint_tours(uuid),
--   public.complaint_driver_evidence(uuid, date, text[]);
--   drop trigger complaints_refs_same_company on public.complaints;
--   drop function public.complaints_refs_same_company(); audit_entity_events — тело из 197,
--   move_employee_to_location — тело из 245, ai.complaints — из 112.

begin;
set local lock_timeout = '5s';

-- ═══ 1. Водители для ручного выбора ═════════════════════════════════════════

create or replace function public.complaint_people(p_org uuid, p_on date)
returns table (id uuid, full_name text, is_active boolean, worked_on_date boolean)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if p_org is null
     or not (public.current_user_is_active_member(p_org)
             and public.current_user_has_module(p_org, 'claims')) then
    return;
  end if;

  return query
    select x.id, x.full_name, x.is_active, x.worked_on_date
      from (
        select e.id, e.full_name,
               (e.is_active and e.archived_at is null) as is_active,
               case
                 when p_on is null
                      or not exists (select 1 from public.employment_periods ep where ep.employee_id = e.id)
                   then null
                 else exists (
                   select 1 from public.employment_periods ep
                    where ep.employee_id = e.id and ep.starts_on <= p_on
                      and (ep.ends_on is null or ep.ends_on >= p_on))
               end as worked_on_date
          from public.employees e
         where e.organization_id = p_org and e.is_driver
      ) x
     order by case when x.worked_on_date then 0 when x.worked_on_date is null then 1 else 2 end,
              x.full_name, x.id;
end;
$$;

comment on function public.complaint_people(uuid, date) is
  'Жалобы (258): водители организации, включая уволенных, для ручного выбора. worked_on_date — по employment_periods (null — периодов нет). Право claims.';

-- ═══ 2. Имена по id ═════════════════════════════════════════════════════════

create or replace function public.complaint_people_names(p_org uuid, p_ids uuid[])
returns table (id uuid, full_name text)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if p_org is null or p_ids is null
     or not (public.current_user_is_active_member(p_org)
             and public.current_user_has_module(p_org, 'claims')) then
    return;
  end if;

  -- Ветка «ссылается жалоба» — только в пределах компании p_org: жалоба, оставшаяся в
  -- старом депо после перевода водителя, ссылается на человека соседнего депо, и это
  -- законно; сотрудник чужой фирмы — никогда (страж ссылок ниже держит запись, это —
  -- чтение, на случай строк, записанных до него).
  return query
    select e.id, e.full_name
      from public.employees e
     where e.id = any (p_ids)
       and ((e.organization_id = p_org and e.is_driver)
            or (e.organization_id in (
                  select public.company_org_ids(coalesce(o.parent_id, o.id))
                    from public.organizations o where o.id = p_org)
                -- человек соседнего депо — только водитель (офис соседа не раскрываем)
                and (e.organization_id = p_org or e.is_driver)
                and exists (select 1 from public.complaints c
                             where c.organization_id = p_org and c.driver_id = e.id)))
     order by e.full_name, e.id;
end;
$$;

comment on function public.complaint_people_names(uuid, uuid[]) is
  'Жалобы (258): имена — только водители организации или люди её компании, на которых ссылается её жалоба. Право claims.';

-- ═══ 3. Туры ════════════════════════════════════════════════════════════════

create or replace function public.complaint_tours(p_org uuid)
returns table (id uuid, tour_number text, is_archived boolean)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if p_org is null
     or not (public.current_user_is_active_member(p_org)
             and public.current_user_has_module(p_org, 'claims')) then
    return;
  end if;

  return query
    select t.id, t.tour_number, not t.is_active
      from public.tours t
     where t.organization_id = p_org
     order by t.tour_number, t.id;
end;
$$;

comment on function public.complaint_tours(uuid) is
  'Жалобы (258): туры организации, включая архивные (is_archived = not is_active). Право claims.';

-- ═══ 4. Доводы о водителе ═══════════════════════════════════════════════════

create or replace function public.complaint_driver_evidence(p_org uuid, p_on date, p_tour_numbers text[])
returns table (
  employee_id uuid,
  full_name text,
  is_active boolean,
  source text,
  tour_number text,
  logged_at timestamptz,
  absent boolean,
  event text
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_tz text;
  v_today date;
  v_scope uuid[];
begin
  if p_org is null or p_on is null or p_tour_numbers is null
     or not (public.current_user_is_active_member(p_org)
             and public.current_user_has_module(p_org, 'claims')) then
    return;
  end if;

  -- «Сегодня» — по поясу организации; пояс с опечаткой не роняет запрос (как 245).
  select coalesce(o.timezone, 'Europe/Berlin') into v_tz from public.organizations o where o.id = p_org;
  begin
    v_today := (now() at time zone v_tz)::date;
  exception when others then
    v_tz := 'Europe/Berlin';
    v_today := (now() at time zone v_tz)::date;
  end;
  if p_on > v_today or p_on < v_today - 180 then
    return;
  end if;

  v_scope := array(
    select public.company_org_ids(coalesce(o.parent_id, o.id))
      from public.organizations o where o.id = p_org
  );

  return query
    with wanted as (
      select distinct btrim(w) as n
        from unnest(p_tour_numbers) as w
       where btrim(coalesce(w, '')) <> ''
    ),
    -- Номер тура на p_on: «из» первого переименования после даты, иначе текущий.
    tours_on as (
      select t.id, t.assigned_employee_id,
             btrim(coalesce((
               select a.payload -> 'from' ->> 'tour_number'
                 from public.audit_log a
                where a.organization_id = any (v_scope)
                  and a.entity_type = 'tour' and a.entity_id = t.id and a.action = 'updated'
                  and (a.created_at at time zone v_tz)::date > p_on
                  and a.payload -> 'from' ->> 'tour_number' is not null
                  and a.payload -> 'from' ->> 'tour_number'
                      is distinct from a.payload -> 'to' ->> 'tour_number'
                order by a.created_at, a.id
                limit 1
             ), t.tour_number)) as number_on
        from public.tours t
       where t.organization_id = p_org
    ),
    matched as (
      select t.id, t.assigned_employee_id, w.n
        from tours_on t
        join wanted w on w.n = t.number_on
    ),
    logged as (
      select a.id, a.entity_id, a.action, a.created_at,
             case when a.payload ->> 'employee_id'
                       ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                  then (a.payload ->> 'employee_id')::uuid end as emp
        from public.audit_log a
       where a.organization_id = any (v_scope)
         and a.entity_type = 'tour'
         and a.action in ('assigned', 'unassigned')
         and a.entity_id in (select m.id from matched m)
    ),
    hits as (
      select p.employee_id as emp, 'plan'::text as src, m.n, null::timestamptz as at, null::text as ev
        from matched m
        join public.tour_plan_entries p on p.tour_id = m.id
       where p.plan_date = p_on and p.removed_at is null and p.kind in ('replacement', 'flex')
      union all
      select c.employee_id, 'flex_help', m.n, null, null
        from matched m
        join public.courier_day_entries c on c.tour_id = m.id
       where c.plan_date = p_on and c.removed_at is null and c.kind = 'tour_help'
      union all
      select l.emp, 'regular_logged', m.n, l.created_at, l.action
        from matched m
        join logged l on l.entity_id = m.id
      union all
      select m.assigned_employee_id, 'regular_current', m.n, null, null
        from matched m
       where m.assigned_employee_id is not null
         and not exists (select 1 from logged l where l.entity_id = m.id)
    )
    select f.emp, e.full_name, (e.is_active and e.archived_at is null), f.src, f.n, f.at,
           (f.emp is not null and (
              exists (select 1 from public.leaves lv
                       where lv.employee_id = f.emp and lv.starts_on <= p_on and lv.ends_on >= p_on)
              or exists (select 1 from public.sick_leaves s
                          where s.employee_id = f.emp and s.starts_on <= p_on
                            and (s.ends_on is null or s.ends_on >= p_on)))),
           f.ev
      from hits f
      left join public.employees e on e.id = f.emp and e.organization_id = any (v_scope)
     -- Сотрудник вне компании не отдаётся; null — у «снять закрепление» (unassigned).
     where f.emp is null or e.id is not null
     order by f.n, f.src, f.at nulls last;
end;
$$;

comment on function public.complaint_driver_evidence(uuid, date, text[]) is
  'Жалобы (258): доводы о водителе тура GLS на дату — plan, flex_help, regular_logged (все события assigned/unassigned, event), regular_current; absent — только признак. Окно: сегодня − 180 … сегодня. Право claims.';

revoke all on function public.complaint_people(uuid, date) from public, anon;
revoke all on function public.complaint_people_names(uuid, uuid[]) from public, anon;
revoke all on function public.complaint_tours(uuid) from public, anon;
revoke all on function public.complaint_driver_evidence(uuid, date, text[]) from public, anon;
grant execute on function public.complaint_people(uuid, date) to authenticated, service_role;
grant execute on function public.complaint_people_names(uuid, uuid[]) to authenticated, service_role;
grant execute on function public.complaint_tours(uuid) to authenticated, service_role;
grant execute on function public.complaint_driver_evidence(uuid, date, text[]) to authenticated, service_role;

-- ═══ 4а. Страж ссылок жалобы: водитель и тур — только своей компании ════════
-- complaints.driver_id / tour_id — простые FK: до 258 пользователь с claims: edit мог
-- вписать uuid сотрудника чужой фирмы и прочитать его имя через complaint_people_names
-- или ai.complaints. Проверка — по компании, а не по организации: после перевода
-- водителя жалоба с занятой задачей GLS остаётся в старом депо и ссылается на человека
-- соседнего (move_employee_to_location меняет только organization_id, страж не будит).
-- Definer: под claims RLS не показал бы employees/tours, и страж отверг бы всё.
-- На UPDATE проверяется только изменённая ссылка: старые строки не должны падать на
-- посторонней правке.
create or replace function public.complaints_refs_same_company()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare v_company uuid;
begin
  select coalesce(o.parent_id, o.id) into v_company
    from public.organizations o where o.id = new.organization_id;

  if new.driver_id is not null
     and (tg_op = 'INSERT' or new.driver_id is distinct from old.driver_id)
     and not exists (
       select 1 from public.employees e
        where e.id = new.driver_id
          and e.organization_id in (select public.company_org_ids(v_company))
          -- соседнее депо — только водитель; своя организация — как раньше, любой
          and (e.organization_id = new.organization_id or e.is_driver)) then
    raise exception 'complaint_driver_foreign'
      using errcode = '42501', detail = 'driver_id: сотрудник другой компании';
  end if;

  if new.tour_id is not null
     and (tg_op = 'INSERT' or new.tour_id is distinct from old.tour_id)
     and not exists (
       select 1 from public.tours t
        where t.id = new.tour_id
          and t.organization_id in (select public.company_org_ids(v_company))) then
    raise exception 'complaint_tour_foreign'
      using errcode = '42501', detail = 'tour_id: тур другой компании';
  end if;

  return new;
end;
$$;

revoke all on function public.complaints_refs_same_company() from public, anon, authenticated;

drop trigger if exists complaints_refs_same_company on public.complaints;
create trigger complaints_refs_same_company
before insert or update of driver_id, tour_id on public.complaints
for each row execute function public.complaints_refs_same_company();

-- ═══ 5. История: ветка 'complaint' в audit_entity_events (от 197) ═══════════
-- Узкое чтение событий ОДНОГО объекта для экранов не-админов (197). С 258 —
-- и жалоба: право claims, жалоба лежит в p_org, события — по всей компании.
create or replace function public.audit_entity_events(
  p_org uuid,
  p_entity_type text,
  p_entity_id uuid,
  p_action text default null,
  p_limit integer default 50
)
returns table (id uuid, action text, created_at timestamptz, payload jsonb)
language plpgsql
stable
security definer
set search_path = public
as $$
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
  if p_entity_type in ('fine', 'accident', 'complaint') then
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
$$;

revoke all on function public.audit_entity_events(uuid, text, uuid, text, integer) from public, anon;
grant execute on function public.audit_entity_events(uuid, text, uuid, text, integer) to authenticated, service_role;

-- ═══ 6. Перевод сотрудника: жалобы с конфликтом задачи остаются (от 245) ════
-- Версия 245 целиком; отличий от её тела три — все вставки, помечены «258»:
--   1. две переменные в declare (id остающихся жалоб и их счёт);
--   2. перед переносом жалоб — отбор тех, чей gls_task_key уже есть в целевом депо или
--      повторяется среди его же жалоб из разных депо (едет самая ранняя); перенос их
--      исключает. Посылки и лента едут каскадом составного FK (257);
--   3. ключ ответа complaints_kept (последний прежний ключ получил запятую).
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
    'complaints_kept', v_complaints_kept
  );
end;
$function$;


-- ═══ 7. Витрина ассистента ai.complaints (от 112) ═══════════════════════════
-- Имя водителя — по праву claims (решение владельца 14.10); прочие колонки 112 на месте,
-- новые — в конце. drop + create, как в 111/112: права витрины выдаются заново ниже;
-- security_barrier — правило 255 (условие модели не выполняется раньше отбора по фирме).
drop view if exists ai.complaints;
create view ai.complaints with (security_barrier = true) as
select
  c.parcel_number,
  case when ai.can('claims') then e.full_name end as driver,
  c.occurred_on,
  c.type,
  c.gls_status,
  c.internal_status,
  c.value,
  case when ai.can_see_vehicle() then v.plate_number end as plate_number,
  c.kind,
  c.status,
  c.due_at,
  c.gls_task_no,
  c.gls_tour_no
from public.complaints c
-- Водитель и машина — только организаций компании жалобы: driver_id — простой FK, и
-- строка, записанная до стража ссылок, не должна показать имя или номер чужой фирмы.
-- Набор организаций — соединением с organizations, без вызова company_org_ids: функцию
-- в витрине проверяют правом вызывающего (ai_reader), а таблицу — правом владельца.
join public.organizations co on co.id = c.organization_id
left join public.employees e
  on e.id = c.driver_id
 and e.organization_id in (
       select o.id from public.organizations o
        where o.id = coalesce(co.parent_id, co.id) or o.parent_id = coalesce(co.parent_id, co.id))
left join public.vehicles v
  on v.assigned_employee_id = c.driver_id and not v.is_archived
 and v.organization_id in (
       select o.id from public.organizations o
        where o.id = coalesce(co.parent_id, co.id) or o.parent_id = coalesce(co.parent_id, co.id))
where c.organization_id = ai.require_org('claims');

grant select on ai.complaints to ai_reader;

commit;
