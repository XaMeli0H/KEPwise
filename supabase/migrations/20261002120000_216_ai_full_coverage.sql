-- 216. Ассистент: полное покрытие витринами и границы по немецкому праву (02.10).
--
-- Спек: docs/superpowers/specs/2026-10-02-assistant-data-safety-design.md.
-- Принцип прежний (104/105/111): ассистент читает только витрины `ai`, каждая —
-- одна фирма (`ai.require_org`) и право спрашивающего; реквизиты, подписи, пути
-- файлов, номера документов и третьи лица в витрины не попадают никогда.
--
-- Что меняется:
-- 1. Больничные (ст. 9 DSGVO): только текущие и будущие — для планирования.
--    Прошлых у ассистента нет физически: оценка людей по болезням — профилирование.
-- 2. Новые витрины: документы сотрудников, инструктажи, штрафы, ДТП, план туров.
-- 3. Срок огнетушителя в обходах, гражданство в сотрудниках.
-- 4. Выключатель всех ИИ-функций на всю фирму (BetrVG §87: фирме с Betriebsrat).

begin;

-- ── 1. Больничные: только сегодня и вперёд ──────────────────────────────────

/*
 * «Сегодня» — в поясе фирмы, как на экранах (`todayIn`): ночью по Берлину UTC
 * ещё вчера, и больничный, закончившийся вчера, висел бы до двух ночи.
 */
create or replace function ai.org_today()
returns date
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select (now() at time zone coalesce(
    (select o.timezone from public.organizations o
      where o.id = nullif(current_setting('kepwise.ai_org', true), '')::uuid),
    'Europe/Berlin'))::date;
$$;
grant execute on function ai.org_today() to ai_reader, authenticated;

create or replace view ai.absences as
select
  e.full_name as employee,
  e.job_role,
  a.kind,
  a.starts_on,
  a.ends_on,
  a.days,
  a.status,
  a.year
from public.employees e
left join lateral (
  -- Отпуск и отсутствия — будни (12.09); больничный — календарные дни.
  select 'vacation'::text as kind, l.starts_on, l.ends_on,
         public.workdays_between(l.starts_on, l.ends_on) as days, l.status::text,
         extract(year from l.starts_on)::int as year
  from public.leaves l
  where l.employee_id = e.id and l.leave_type = 'vacation'
  union all
  select 'unpaid'::text, l.starts_on, l.ends_on,
         public.workdays_between(l.starts_on, l.ends_on), l.status::text,
         extract(year from l.starts_on)::int
  from public.leaves l
  where l.employee_id = e.id and l.leave_type = 'unpaid'
  union all
  select 'other'::text, l.starts_on, l.ends_on,
         public.workdays_between(l.starts_on, l.ends_on), l.status::text,
         extract(year from l.starts_on)::int
  from public.leaves l
  where l.employee_id = e.id and l.leave_type not in ('vacation', 'unpaid')
  union all
  -- Больничный: только идущий и будущий (216). Число дней — до сегодня или до
  -- конца, а не «за год»: истории болезней у ассистента нет.
  -- Будущий бессрочный больничный — дней ещё нет (иначе вышло бы отрицательное).
  select 'sick'::text, s.starts_on, s.ends_on,
         case when s.starts_on > ai.org_today() and s.ends_on is null then null
              else coalesce(s.ends_on, ai.org_today()) - s.starts_on + 1 end, 'approved'::text,
         extract(year from s.starts_on)::int
  from public.sick_leaves s
  where s.employee_id = e.id
    and coalesce(s.ends_on, ai.org_today()) >= ai.org_today()
    -- Ст. 9 DSGVO (111): больничные закрыты от платформенного админа и здесь.
    and not public.is_platform_admin()
) a on true
where e.organization_id = ai.require_org('scheduling')
  and e.archived_at is null;

-- ── 2. Новые витрины ────────────────────────────────────────────────────────

/*
 * Документы сотрудников: что есть и до какого числа действует. Ни номера, ни
 * выдавшего (у типа insurance это больничная касса), ни файла.
 */
create view ai.employee_documents as
select
  e.full_name as employee,
  e.job_role,
  d.doc_type::text as doc_type,
  d.issued_on,
  d.expires_on
from public.employee_documents d
join public.employees e on e.id = d.employee_id
where d.organization_id = ai.require_org('hr')
  and e.archived_at is null;

/*
 * Инструктажи: строка = участник. Аннулированные инструктажи и снятые
 * участники не идут; подписи, причины отсутствия и материалы — тоже.
 * Срок — как в приложении (src/lib/briefings/rules.ts, presets.ts): засчитан
 * только подписанный участник закрытого инструктажа; следующий срок — от даты
 * инструктажа плюс цикл; темы «при приёме» (Datenschutz, Gleichbehandlung,
 * Ausweispflicht) не повторяются и срока не имеют.
 */
create view ai.briefings as
select
  b.category,
  b.title,
  b.briefing_date,
  b.status as briefing_status,
  e.full_name as employee,
  p.job_role,
  p.status as participant_status,
  -- Дата подписи — в поясе фирмы: подпись в 00:30 по Берлину не «вчера».
  (p.signed_at at time zone coalesce(o.timezone, 'Europe/Berlin'))::date as signed_on,
  p.cycle_months,
  (b.status = 'closed' and p.status in ('signed', 'paper')) as counted,
  case when b.status = 'closed' and p.status in ('signed', 'paper')
        and b.category not in ('datenschutz', 'gleichbehandlung', 'ausweispflicht')
       then (b.briefing_date + make_interval(months => p.cycle_months))::date
  end as next_due
from public.staff_briefings b
join public.staff_briefing_participants p on p.briefing_id = b.id
left join public.employees e on e.id = p.employee_id
join public.organizations o on o.id = b.organization_id
where b.organization_id = ai.require_org('compliance')
  and b.status <> 'annulled'
  and p.status <> 'voided';

/*
 * Имена водителей и госномера в штрафах и ДТП НЕ маскируются через ai.can():
 * RLS employees/vehicles право incidents не пускает, но экран раздела отдаёт их
 * держателю incidents намеренно (src/lib/incidents/lookup-server.ts, сервисный
 * клиент). Витрина показывает подмножество того же — маска обнулила бы водителя.
 *
 * Штрафы. Без номера дела у ведомства и заметок; аннулированные не идут.
 * Водитель часто подставлен по плану или закреплению, а не установлен: без
 * `driver_confirmed` модель сказала бы «Иван превысил скорость» как факт
 * (прогулка 02.10). Подтверждён — только вписанный вручную.
 */
create view ai.fines as
select
  f.kind,
  f.amount,
  f.occurred_at,
  v.plate_number,
  e.full_name as driver,
  (f.driver_id is not null and f.driver_source = 'manual') as driver_confirmed,
  f.received_on,
  f.hearing_due_on,
  f.payment_due_on,
  f.forwarded_on,
  f.paid_on,
  f.appealed_on,
  f.charged_to_driver,
  f.charged_amount
from public.fines f
left join public.vehicles v on v.id = f.vehicle_id
left join public.employees e on e.id = f.driver_id
where f.organization_id = ai.require_org('incidents')
  and f.voided_at is null;

/*
 * ДТП. Без места и координат, описания, номера дела полиции и всего о второй
 * стороне и свидетелях: это данные третьих лиц, им в модели делать нечего.
 */
create view ai.accidents as
select
  a.occurred_at,
  v.plate_number,
  e.full_name as driver,
  a.fault,
  a.police_called,
  a.deductible,
  a.insurer_amount,
  a.company_amount,
  a.insurer_reported_on,
  a.settled_on
from public.accidents a
left join public.vehicles v on v.id = a.vehicle_id
left join public.employees e on e.id = a.driver_id
where a.organization_id = ai.require_org('incidents')
  and a.voided_at is null;

/*
 * План туров по дням (Tourenplanung): замены, FLEX, стажёры. Строка здесь
 * ЗАМЕНЯЕТ закреплённого водителя тура из `ai.tours` на этот день; нет строки —
 * едет закреплённый. Снятые записи не идут.
 *
 * Только неделя назад и вперёд (прогулка 02.10): за месяцы «кого чаще заменяли»
 * читается как история болезней, а её у ассистента нет намеренно.
 */
create view ai.tour_plan as
select
  pe.plan_date,
  t.tour_number,
  e.full_name as employee,
  pe.kind,
  w.full_name as with_employee
from public.tour_plan_entries pe
left join public.tours t on t.id = pe.tour_id
left join public.employees e on e.id = pe.employee_id
left join public.employees w on w.id = pe.with_employee_id
where pe.organization_id = ai.require_org('scheduling')
  and pe.removed_at is null
  and pe.plan_date between ai.org_today() - 7 and ai.org_today() + 7;

-- ── 3. Дополнения существующих витрин (новые колонки — только в конец) ──────

create or replace view ai.inspections as
select
  v.plate_number,
  i.inspected_on,
  i.odometer,
  i.condition,
  p.full_name as inspected_by,
  i.fire_extinguisher_due
from public.vehicle_inspections i
join public.vehicles v on v.id = i.vehicle_id
left join public.profiles p on p.id = i.inspected_by
where i.organization_id = ai.require_org('inspection')
  and i.voided_at is null;

create or replace view ai.employees as
select
  e.id,
  e.employee_code,
  e.full_name,
  e.job_role,
  e.is_driver,
  e.is_flex,
  e.employment_type,
  e.employed_since,
  e.employed_until,
  e.birth_date,
  e.licence_categories,
  e.licence_country,
  e.phone,
  e.is_active,
  (e.archived_at is not null) as is_archived,
  v.plate_number as assigned_vehicle,
  e.internship_started_on,
  -- Стажёр — по дню фирмы (216), а не по UTC.
  (e.internship_started_on is not null
   and e.internship_started_on <= ai.org_today()
   and e.archived_at is null
   and (e.employed_until is null or e.employed_until >= ai.org_today())
   and (e.employed_since is null or e.employed_since > ai.org_today())) as is_intern,
  e.nationality
from public.employees e
left join public.vehicles v on v.assigned_employee_id = e.id and not v.is_archived
where e.organization_id = ai.require_org('hr');

-- Витрины зовутся правами ai_reader: без select новая витрина отвечает отказом.
grant select on ai.employee_documents, ai.briefings, ai.fines, ai.accidents, ai.tour_plan to ai_reader;
grant select on ai.absences, ai.inspections, ai.employees to ai_reader;

-- ── 4. Выключатель ИИ на всю фирму ──────────────────────────────────────────

alter table public.organizations
  add column if not exists ai_enabled boolean not null default true;
comment on column public.organizations.ai_enabled is
  'Все ИИ-функции фирмы (ассистент, фото, импорт, распознавание). false — выключены админом фирмы (216; BetrVG §87).';

-- Пишет только админ фирмы своим аккаунтом (как согласия): колоночный grant +
-- строка в триггере 183. Без grant правка молча отказывала бы отказом PostgREST.
grant update (ai_enabled) on public.organizations to authenticated;

create or replace function public.organizations_column_rights()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_is_head boolean := old.parent_id is null;
begin
  -- Миграции (без JWT) и сервисный ключ платформы. PostgREST выставляет
  -- claims и сервисному ключу — с ролью service_role; пустая строка в jsonb не
  -- приводится, отсюда nullif.
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role' then
    return new;
  end if;
  -- Согласия подписывает клиент своим аккаунтом: не сессия поддержки, не право.
  -- Выключатель ИИ (216) — туда же: решение фирмы и её Betriebsrat, провайдер
  -- его не включает обратно ни в какой сессии.
  if (new.support_access_enabled is distinct from old.support_access_enabled
      or new.support_consent_at is distinct from old.support_consent_at
      or new.avv_accepted_at is distinct from old.avv_accepted_at
      or new.avv_accepted_by is distinct from old.avv_accepted_by
      or new.avv_accepted_ip is distinct from old.avv_accepted_ip
      or new.ai_enabled is distinct from old.ai_enabled)
     and new.id not in (select public.admin_org_ids_direct()) then
    raise exception 'forbidden_consent' using errcode = '42501';
  end if;
  -- Флаг KEPgeo (180) и комната KEPgeo (183) — только платформа: у фирмы права
  -- на них нет ни у кого. Колоночный grant их и так не выдаёт; здесь — чтобы
  -- защита не держалась на одном списке, который однажды расширят.
  if (new.kepgeo_enabled is distinct from old.kepgeo_enabled
      or new.kepgeo_room_id is distinct from old.kepgeo_room_id)
     and not public.is_platform_admin() then
    raise exception 'forbidden_platform_flag' using errcode = '42501';
  end if;
  if public.is_platform_admin() then
    return new;
  end if;
  -- Право одно на всю компанию: держатель, состоящий только в дочерней
  -- локации, правит и строку головной (неделя отпуска, имя фирмы) —
  -- поэтому для головной проверяем по компании (edit_company_ids).
  if ((v_is_head and new.name is distinct from old.name)
      or new.timezone is distinct from old.timezone
      or new.inspection_interval_months is distinct from old.inspection_interval_months
      or new.damage_report_email is distinct from old.damage_report_email
      or new.vacation_week is distinct from old.vacation_week)
     and new.id not in (select public.admin_or_edit_org_ids('org'))
     and not (v_is_head and new.id in (select public.edit_company_ids('org'))) then
    raise exception 'forbidden_org_settings' using errcode = '42501';
  end if;
  if ((not v_is_head and new.name is distinct from old.name)
      or new.location_name is distinct from old.location_name
      or new.federal_state is distinct from old.federal_state)
     and new.id not in (select public.admin_or_edit_org_ids('depots'))
     and not (v_is_head and new.id in (select public.edit_company_ids('depots'))) then
    raise exception 'forbidden_depot_settings' using errcode = '42501';
  end if;
  return new;
end;
$function$;

commit;
