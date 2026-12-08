-- 291: открытые находки A7 у акта — кто заправлял и кто стоит в акте. Только чтение.
select
  v.plate_number                                                    as kennzeichen,
  to_char(t.occurred_at at time zone 'Europe/Berlin', 'DD.MM HH24:MI') as zapravka,
  to_char(h.submitted_at at time zone 'Europe/Berlin', 'DD.MM HH24:MI') as akt,
  coalesce(et.full_name, '— нет человека —')                         as zapravlyal,
  coalesce(ef.full_name, '—')                                       as akt_ot_kogo,
  coalesce(eto.full_name, '—')                                      as akt_komu,
  t.card_number_raw                                                 as karta,
  case when t.occurred_at <= h.submitted_at then 'до акта' else 'после акта' end as kogda
from public.fuel_audit_findings f
join public.fuel_transactions t on t.id = f.transaction_id
join public.vehicles v on v.id = f.vehicle_id
join public.vehicle_handovers h
  on h.vehicle_id = f.vehicle_id
 and h.submitted_at between t.occurred_at - interval '2 hours' and t.occurred_at + interval '2 hours'
left join public.employees et on et.id = t.employee_id
left join public.employees ef on ef.id = h.from_employee_id
left join public.employees eto on eto.id = h.to_employee_id
where f.rule = 'A7'
  and f.details ->> 'reason' = 'handover'
  and not f.resolved_gone
  and f.status = 'open'
order by v.plate_number, t.occurred_at, h.submitted_at;
