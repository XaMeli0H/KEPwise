-- 291 · ПРОСМОТР дописки статуса по старым актам (только чтение). Решения владельца №550
-- (неспорные у всех фирм) и от 08.12 (только то, что в аудите ноября и дальше: акты с 01.11).
with acts as (
  select h.id as act_id, h.vehicle_id, h.created_by,
         coalesce(h.assignment_applied_at, h.submitted_at) as act_at,
         case when h.to_employee_id is not null then 'active' else 'at_base' end as expected_status
    from public.vehicle_handovers h
   where h.status = 'submitted'
     and h.assignment_reverted_at is null
     and coalesce(h.assignment_applied_at, h.submitted_at) is not null
),
-- Акты одной машины с разрывом меньше 5 минут — одна передача («сдал + выдал»): итог — последний акт,
-- при равном времени выдача (active) считается позже возврата.
marked as (
  select a.*,
         case when a.act_at - lag(a.act_at) over w < interval '5 minutes' then 0 else 1 end as new_group
    from acts a
  window w as (partition by a.vehicle_id order by a.act_at, (a.expected_status = 'active'))
),
numbered as (
  select m.*, sum(m.new_group) over (partition by m.vehicle_id order by m.act_at, (m.expected_status = 'active')
                                     rows unbounded preceding) as grp
    from marked m
),
groups as (
  select distinct on (n.vehicle_id, n.grp)
         n.vehicle_id, n.grp, n.act_at as at, n.expected_status as status, n.created_by as actor, n.act_id
    from numbered n
   order by n.vehicle_id, n.grp, n.act_at desc, (n.expected_status = 'active') desc
),
-- Общая лента машины: записанные смены статуса и передачи.
timeline as (
  select e.vehicle_id, e.created_at as at, 'event' as kind, e.new_status::text as status,
         e.previous_status::text as prev_status, null::uuid as actor, null::uuid as act_id
    from public.vehicle_status_events e
   where e.vehicle_id in (select vehicle_id from acts)
  union all
  select g.vehicle_id, g.at, 'act', g.status, null, g.actor, g.act_id from groups g
),
ordered as (
  select t.*,
         lag(t.status)      over w as status_before,
         lead(t.kind)        over w as next_kind,
         lead(t.prev_status) over w as next_prev_status,
         last_value(t.kind)   over (partition by t.vehicle_id order by t.at, t.kind rows between unbounded preceding and unbounded following) as last_kind,
         last_value(t.status) over (partition by t.vehicle_id order by t.at, t.kind rows between unbounded preceding and unbounded following) as last_status
    from timeline t
  window w as (partition by t.vehicle_id order by t.at, t.kind)
),
candidates as (
  select o.vehicle_id, o.at, o.status_before, o.status, o.actor, o.act_id
    from ordered o
    join public.vehicles v on v.id = o.vehicle_id
   where o.kind = 'act'
     and o.actor is not null
     and o.status_before is not null                       -- статус до акта известен
     and o.status_before <> o.status                       -- акт его менял
     and not exists (select 1 from public.vehicle_status_events e      -- запись уже есть
                      where e.vehicle_id = o.vehicle_id and e.new_status::text = o.status
                        and e.created_at between o.at - interval '5 minutes' and o.at + interval '5 minutes')
     -- следующая запись статуса подтверждает акт («было» = статус акта)
     and not (o.next_kind = 'event' and o.next_prev_status is not null and o.next_prev_status <> o.status)
     -- машины с противоречием не трогаем: последняя передача не сходится с сегодняшним статусом
     and not (o.last_kind = 'act' and o.last_status <> v.status::text)
)
select coalesce(o2.name, o.name)                                         as firma,
       o.name                                                            as lokation,
       v.plate_number                                                    as kennzeichen,
       to_char(c.at at time zone 'Europe/Berlin', 'YYYY-MM-DD HH24:MI') as akt_zeit,
       c.status_before                                                   as war,
       c.status                                                          as wird
  from candidates c
  join public.vehicles v on v.id = c.vehicle_id
  join public.organizations o on o.id = v.organization_id
  left join public.organizations o2 on o2.id = o.parent_id
 where c.at >= timestamptz '2026-11-01 00:00 Europe/Berlin'
 order by 1, 2, 3, c.at;
