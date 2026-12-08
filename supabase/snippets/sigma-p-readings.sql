-- Sigma, открытые P «пробег не вырос»: два показания на концах отрезка — откуда каждое
-- (акт, вручную, телематика, импорт) и что в нём записано. Если у конца отрезка почти
-- всегда один и тот же источник с тем же числом, что и в начале, ложный вид — в нём. Только чтение.
select
  v.plate_number                                                            as kennzeichen,
  to_char((f.details ->> 'from')::timestamptz at time zone 'Europe/Berlin', 'DD.MM HH24:MI') as nachalo,
  r1.odometer                                                               as km_nachalo,
  coalesce(r1.source, '?') || case when r1.handover_id is not null then ' (акт)' else '' end as ist_nachalo,
  to_char((f.details ->> 'to')::timestamptz at time zone 'Europe/Berlin', 'DD.MM HH24:MI')   as konec,
  r2.odometer                                                               as km_konec,
  coalesce(r2.source, '?') || case when r2.handover_id is not null then ' (акт)' else '' end as ist_konec,
  left(r2.comment, 40)                                                      as kommentariy_konec
from public.fuel_audit_findings f
join public.organizations o on o.id = f.organization_id
join public.vehicles v on v.id = f.vehicle_id
left join lateral (select e.* from public.vehicle_odometer_entries e
                    where e.vehicle_id = f.vehicle_id and e.voided_at is null
                      and e.recorded_at between (f.details ->> 'from')::timestamptz - interval '1 minute'
                                            and (f.details ->> 'from')::timestamptz + interval '1 minute'
                    order by e.recorded_at limit 1) r1 on true
left join lateral (select e.* from public.vehicle_odometer_entries e
                    where e.vehicle_id = f.vehicle_id and e.voided_at is null
                      and e.recorded_at between (f.details ->> 'to')::timestamptz - interval '1 minute'
                                            and (f.details ->> 'to')::timestamptz + interval '1 minute'
                    order by e.recorded_at limit 1) r2 on true
where o.name ilike '%sigma%'
  and f.rule = 'P' and f.details ->> 'reason' = 'not_growing'
  and f.status = 'open' and not f.resolved_gone
order by v.plate_number, nachalo;
