-- Sigma, открытые A6 «заправка вне рабочего времени»: в какие часы. Если почти все — сразу
-- после конца окна (по умолчанию 05:00–19:00), окно просто уже реальной смены. Только чтение.
select
  left(f.details ->> 'time', 2) || ':00'                        as chas,
  f.details ->> 'from' || '–' || (f.details ->> 'to')            as okno,
  count(*)                                                      as zapravok,
  count(distinct f.vehicle_id)                                  as mashin
from public.fuel_audit_findings f
join public.organizations o on o.id = f.organization_id
where o.name ilike '%sigma%'
  and f.rule = 'A6' and f.status = 'open' and not f.resolved_gone
group by 1, 2
order by 1;
