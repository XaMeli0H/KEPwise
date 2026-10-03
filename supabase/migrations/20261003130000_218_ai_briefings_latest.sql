-- 218. Витрина ассистента ai.briefings: пометка «последнее засчитанное участие» (/qa 03.10).
--
-- Строка витрины — каждое участие. Через год у прошедшего повторный инструктаж две
-- строки, и запрос «next_due < сегодня» называл его просроченным, хотя экран
-- «Инструктажи» (src/lib/briefings/rules.ts, lastCoverage) смотрит только последнюю
-- засчитанную подпись. is_latest — та же последняя подпись по человеку и теме.
-- Колонка в конце: create or replace view не переставляет колонки (216).

begin;

create or replace view ai.briefings as
select
  b.category,
  b.title,
  b.briefing_date,
  b.status as briefing_status,
  e.full_name as employee,
  p.job_role,
  p.status as participant_status,
  (p.signed_at at time zone coalesce(o.timezone, 'Europe/Berlin'))::date as signed_on,
  p.cycle_months,
  (b.status = 'closed' and p.status in ('signed', 'paper')) as counted,
  case when b.status = 'closed' and p.status in ('signed', 'paper')
        and b.category not in ('datenschutz', 'gleichbehandlung', 'ausweispflicht')
       then (b.briefing_date + make_interval(months => p.cycle_months))::date
  end as next_due,
  -- Последняя засчитанная подпись человека по теме — по ней и только по ней срок.
  (b.status = 'closed' and p.status in ('signed', 'paper')
   and row_number() over (
     partition by p.employee_id, b.category, (b.status = 'closed' and p.status in ('signed', 'paper'))
     order by b.briefing_date desc, p.signed_at desc nulls last, p.id desc
   ) = 1) as is_latest
from public.staff_briefings b
join public.staff_briefing_participants p on p.briefing_id = b.id
left join public.employees e on e.id = p.employee_id
join public.organizations o on o.id = b.organization_id
where b.organization_id = ai.require_org('compliance')
  and b.status <> 'annulled'
  and p.status <> 'voided';

grant select on ai.briefings to ai_reader;

commit;
