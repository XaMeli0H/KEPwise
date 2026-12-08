-- 291 · Сводка старых актов по фирмам (только чтение). Одна строка на фирму —
-- SQL Editor обрезает длинный список на 100 строках, сводка помещается целиком.
with acts as (
  select h.id as act_id, h.organization_id, h.vehicle_id,
         coalesce(h.assignment_applied_at, h.submitted_at) as act_at,
         case when h.to_employee_id is not null then 'active' else 'at_base' end as expected_status
    from public.vehicle_handovers h
   where h.status = 'submitted'
     and h.assignment_reverted_at is null
     and coalesce(h.assignment_applied_at, h.submitted_at) is not null
),
missing as (
  select a.*
    from acts a
   where not exists (select 1 from public.vehicle_status_events e
                      where e.vehicle_id = a.vehicle_id
                        and e.new_status::text = a.expected_status
                        and e.created_at between a.act_at - interval '5 minutes' and a.act_at + interval '5 minutes')
),
last_act as (
  select distinct on (a.vehicle_id) a.vehicle_id, a.expected_status
    from acts a
   order by a.vehicle_id, a.act_at desc, a.expected_status   -- 'active' раньше 'at_base': при паре «сдал+выдал» берём выдачу
)
select coalesce(o2.name, o.name)                                        as firma,
       o.name                                                           as lokation,
       count(distinct m.act_id)                                         as acts_without_status,
       count(distinct m.vehicle_id)                                     as vehicles,
       count(distinct m.vehicle_id) filter (where l.expected_status <> v.status::text) as vehicles_status_contradicts
  from missing m
  join public.vehicles v on v.id = m.vehicle_id
  join public.organizations o on o.id = m.organization_id
  left join public.organizations o2 on o2.id = o.parent_id
  left join last_act l on l.vehicle_id = m.vehicle_id
 group by 1, 2
 order by 1, 2;
