-- 291 · Список старых актов передачи, после которых статус машины не записан в историю.
-- ТОЛЬКО ЧТЕНИЕ: ничего не меняет (решение владельца №525 — сначала список, дозапись после «да»).
--
-- Как читать строки:
--   statusexpected — что акт должен был поставить: выдача водителю → active, возврат на базу → at_base;
--   statusbefore   — последний записанный статус машины до акта;
--   ambiguous      — true, если до следующей записи статуса у машины был ещё один акт
--                       (тогда нельзя сказать, какой из актов на самом деле сменил статус).
-- Акты, отменённые позже (assignment_reverted_at), и акты, где статус не менялся, не показываются.
with acts as (
  select h.id as act_id,
         h.organization_id,
         h.vehicle_id,
         coalesce(h.assignment_applied_at, h.submitted_at) as act_at,
         case when h.to_employee_id is not null then 'active' else 'at_base' end as expected_status
    from public.vehicle_handovers h
   where h.status = 'submitted'
     and h.assignment_reverted_at is null
     and coalesce(h.assignment_applied_at, h.submitted_at) is not null
),
checked as (
  select a.*,
         (select e.new_status::text
            from public.vehicle_status_events e
           where e.vehicle_id = a.vehicle_id and e.created_at < a.act_at - interval '5 minutes'
           order by e.created_at desc limit 1) as status_before,
         exists (select 1
                   from public.vehicle_status_events e
                  where e.vehicle_id = a.vehicle_id
                    and e.new_status::text = a.expected_status
                    and e.created_at between a.act_at - interval '5 minutes'
                                         and a.act_at + interval '5 minutes') as has_event,
         (select min(e.created_at)
            from public.vehicle_status_events e
           where e.vehicle_id = a.vehicle_id and e.created_at > a.act_at + interval '5 minutes') as next_event_at
    from acts a
)
select o.name                                   as firma,
       v.plate_number                           as kennzeichen,
       to_char(c.act_at at time zone 'Europe/Berlin', 'YYYY-MM-DD HH24:MI') as akt_zeit,
       c.status_before                          as statusbefore,
       c.expected_status                        as statusexpected,
       v.status::text                           as statusnow,
       exists (select 1 from acts b
                where b.vehicle_id = c.vehicle_id
                  and b.act_id <> c.act_id
                  and b.act_at > c.act_at
                  and b.act_at < coalesce(c.next_event_at, 'infinity'::timestamptz)) as ambiguous,
       c.act_id                                 as actid
  from checked c
  join public.vehicles v on v.id = c.vehicle_id
  join public.organizations o on o.id = c.organization_id
 where not c.has_event
   and c.status_before is distinct from c.expected_status
 order by o.name, v.plate_number, c.act_at;
