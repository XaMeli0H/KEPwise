-- «Пробег не вырос» (правило P) и отпуск/больничный водителя: не стояла ли машина просто
-- потому, что её водитель отдыхал или болел. Находки с 01.09.2026, кроме ушедших. Только чтение.
-- otsutstvoval_dney — сколько дней отрезка у закреплённого водителя был отпуск или больничный.
select
  v.plate_number                                         as kennzeichen,
  f.status                                               as status_nahodki,
  (f.details ->> 'from')::date                           as s,
  (f.details ->> 'to')::date                             as po,
  (f.details ->> 'days')::numeric                        as dney_v_otrezke,
  e.full_name                                            as voditel,
  (select count(distinct d)
     from generate_series((f.details ->> 'from')::date, (f.details ->> 'to')::date, interval '1 day') d
    where exists (select 1 from public.leaves l
                   where l.employee_id = a.employee_id and d::date between l.starts_on and l.ends_on)
       or exists (select 1 from public.sick_leaves s
                   where s.employee_id = a.employee_id
                     and d::date between s.starts_on and coalesce(s.ends_on, current_date))
  )                                                      as otsutstvoval_dney
from public.fuel_audit_findings f
join public.vehicles v on v.id = f.vehicle_id
left join public.vehicle_assignments a
  on a.vehicle_id = f.vehicle_id
 and a.assigned_at < ((f.details ->> 'to')::date + 1)
 and coalesce(a.released_at, 'infinity') > (f.details ->> 'from')::date
left join public.employees e on e.id = a.employee_id
where f.rule = 'P'
  and f.details ->> 'reason' = 'not_growing'
  and not f.resolved_gone
  and (f.details ->> 'to')::date >= date '2026-09-01'
order by v.plate_number, s;
