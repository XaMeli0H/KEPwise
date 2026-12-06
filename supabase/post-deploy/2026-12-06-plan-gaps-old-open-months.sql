-- Проверка перед выпуском «„—“ у курьера = рабочий день» (спек
-- docs/superpowers/specs/2026-12-06-courier-dash-day-worked-design.md). ТОЛЬКО ЧТЕНИЕ.
--
-- Новое правило применяется при пересчёте, а пересчитываются лишь текущий и прошлый месяц.
-- Этот запрос считает живые находки «Пробег: план неполный» (K, reason = plan_gaps) в более
-- старых НЕЗАКРЫТЫХ месяцах — их новое правило само не тронет. ok = true — таких нет.
-- Не ноль — отдельное решение владельца (часть из них может быть законной: отпуск без подмены).
--
-- Закрыт ли месяц — по последнему событию closed/reopened журнала месяца; событие «итог
-- собран» (details.collected = true) закрытием не считается. Два события с одинаковым временем
-- на деле не встречаются; на этот случай порядок задаёт id — чтобы ответ не менялся от запуска
-- к запуску.
with last_close as (
  select distinct on (e.organization_id, e.month)
    e.organization_id, e.month, e.kind
  from public.fuel_audit_month_events e
  where e.kind in ('closed', 'reopened')
    and coalesce(e.details->>'collected', 'false') <> 'true'
  order by e.organization_id, e.month, e.created_at desc, e.id desc
),
old_gaps as (
  select f.organization_id, date_trunc('month', f.period_from)::date as month, f.status
  from public.fuel_audit_findings f
  left join last_close c
    on c.organization_id = f.organization_id
   and c.month = date_trunc('month', f.period_from)::date
  where f.rule = 'K'
    and f.resolved_gone = false
    and f.details->>'reason' = 'plan_gaps'
    and f.period_from < (date_trunc('month', (now() at time zone 'Europe/Berlin')::date) - interval '1 month')::date
    and coalesce(c.kind, 'reopened') <> 'closed'
)
select
  count(*) as plan_gaps_in_old_open_months,
  count(*) filter (where status = 'open') as without_decision,
  count(*) filter (where status <> 'open') as with_decision,
  coalesce(string_agg(distinct to_char(month, 'YYYY-MM'), ', '), '') as months,
  count(*) = 0 as ok
from old_gaps;
