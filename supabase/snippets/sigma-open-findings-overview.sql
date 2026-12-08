-- Все ОТКРЫТЫЕ находки аудита топлива в Sigma — сводка по правилу и причине: сколько,
-- у скольких машин и карт, за какие даты. Чтобы увидеть, какой вид даёт больше всего
-- ложных, и чинить его первым. Только чтение.
select
  f.rule                                                    as pravilo,
  coalesce(f.details ->> 'reason', '—')                     as prichina,
  f.severity                                                as vazhnost,
  count(*)                                                  as otkryto,
  count(distinct f.vehicle_id)                              as mashin,
  count(distinct coalesce(f.card_id, t.card_id))            as kart,
  to_char(min(coalesce(t.occurred_at::date, f.period_from)), 'DD.MM.YY') as s,
  to_char(max(coalesce(t.occurred_at::date, f.period_to)), 'DD.MM.YY')   as po
from public.fuel_audit_findings f
join public.organizations o on o.id = f.organization_id
left join public.fuel_transactions t on t.id = f.transaction_id
where o.name ilike '%sigma%'
  and f.status = 'open'
  and not f.resolved_gone
group by f.rule, f.details ->> 'reason', f.severity
order by otkryto desc;
