-- A7 «машина не на ходу»: заправка, когда машина числилась в ремонте или вне эксплуатации.
-- Рядом — когда статус поставили и когда сняли: если сняли сильно позже заправки, машину,
-- скорее всего, просто забыли вернуть «в работу». Находки с 01.09.2026, кроме ушедших. Только чтение.
select
  v.plate_number                                                        as kennzeichen,
  f.status                                                              as status_nahodki,
  to_char(t.occurred_at at time zone 'Europe/Berlin', 'DD.MM HH24:MI')  as zapravka,
  coalesce(e.full_name, '— нет человека —')                             as zapravlyal,
  f.details ->> 'status'                                                as status_mashiny,
  (select to_char(se.created_at at time zone 'Europe/Berlin', 'DD.MM HH24:MI')
     from public.vehicle_status_events se
    where se.vehicle_id = f.vehicle_id and se.created_at <= t.occurred_at
    order by se.created_at desc limit 1)                                as status_postavlen,
  (select to_char(se.created_at at time zone 'Europe/Berlin', 'DD.MM HH24:MI') || ' → ' || se.new_status
     from public.vehicle_status_events se
    where se.vehicle_id = f.vehicle_id and se.created_at > t.occurred_at
    order by se.created_at limit 1)                                     as sleduyushaya_smena
from public.fuel_audit_findings f
join public.fuel_transactions t on t.id = f.transaction_id
join public.vehicles v on v.id = f.vehicle_id
left join public.employees e on e.id = t.employee_id
where f.rule = 'A7'
  and f.details ->> 'reason' = 'status'
  and not f.resolved_gone
  and t.occurred_at >= timestamptz '2026-09-01 00:00 Europe/Berlin'
order by v.plate_number, t.occurred_at;
