-- Sigma: непривязанные заправки с 01.09.2026 — почему именно. Только чтение.
--   no_holder: заправка ДО первой записи в журнале карты (журнал начали вести позже, чем
--              картой пользовались) или ПОСЛЕ (дыра: карту сдали и ей снова заправлялись);
--   no_vehicle: держатель FLEX, у держателя вообще не было машины, или была, но не в тот день.
with tx as (
  select t.*, (t.occurred_at at time zone 'Europe/Berlin')::date as d
  from public.fuel_transactions t
  join public.organizations o on o.id = t.organization_id
  where o.name ilike '%sigma%'
    and t.resolution in ('no_holder', 'no_vehicle')
    and t.occurred_at >= timestamptz '2026-09-01 00:00 Europe/Berlin'
)
select
  tx.resolution as prichina,
  case
    when tx.resolution = 'no_holder' and tx.d < (select min(h.occurred_on) from public.fuel_card_handovers h where h.card_id = tx.card_id)
      then 'до первой записи журнала карты'
    when tx.resolution = 'no_holder' then 'дыра в журнале карты'
    when e.is_flex then 'держатель FLEX'
    when not exists (select 1 from public.vehicle_assignments a where a.employee_id = tx.employee_id)
      then 'у держателя никогда не было машины'
    when tx.d < (select min(a.assigned_at at time zone 'Europe/Berlin')::date from public.vehicle_assignments a where a.employee_id = tx.employee_id)
      then 'до первого закрепления машины'
    else 'дыра в закреплениях машины'
  end as vid,
  count(*) as zapravok,
  count(distinct tx.card_id) as kart,
  to_char(min(tx.d), 'DD.MM') as s,
  to_char(max(tx.d), 'DD.MM') as po
from tx
left join public.employees e on e.id = tx.employee_id
group by 1, 2
order by 1, zapravok desc;
