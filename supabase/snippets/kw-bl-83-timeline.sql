-- KW BL 83 (и любая машина — поменять номер): 01.11–15.11 по времени — заправки, этапы
-- ремонта, смены статуса, акты передачи, показания. Чтобы сравнить заправку с забором из сервиса. Только чтение.
with v as (select id from public.vehicles where plate_number = 'KW BL 83')
select * from (
  select t.occurred_at as moment, 'заправка' as chto, coalesce(e.full_name, '—') || ', ' || t.liters || ' л' as podrobno
    from public.fuel_transactions t left join public.employees e on e.id = t.employee_id
   where t.vehicle_id in (select id from v)
  union all
  select r.created_at, 'ремонт', coalesce(r.from_stage::text, '—') || ' → ' || r.to_stage || ' ' || r.reason
    from public.repair_stage_events r where r.vehicle_id in (select id from v)
  union all
  select s.created_at, 'статус', s.previous_status || ' → ' || s.new_status
    from public.vehicle_status_events s where s.vehicle_id in (select id from v)
  union all
  select h.submitted_at, 'акт', coalesce(ef.full_name, 'площадка') || ' → ' || coalesce(et.full_name, 'площадка')
    from public.vehicle_handovers h
    left join public.employees ef on ef.id = h.from_employee_id
    left join public.employees et on et.id = h.to_employee_id
   where h.vehicle_id in (select id from v) and h.status = 'submitted'
  union all
  select o.recorded_at, 'показание', o.odometer || ' км, ' || o.source
    from public.vehicle_odometer_entries o where o.vehicle_id in (select id from v) and o.voided_at is null
) x
where moment between timestamptz '2026-11-01 00:00 Europe/Berlin' and timestamptz '2026-11-15 00:00 Europe/Berlin'
order by moment;
