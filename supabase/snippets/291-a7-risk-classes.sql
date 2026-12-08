-- 291: какие ещё виды A7 бывают — чтобы найти следующий класс ложных до того, как он
-- повторится. Все находки A7 с 01.09.2026 (кроме ушедших при пересчёте), по видам. Только чтение.
--   нет человека у карты       — карта без водителя: акт рядом заправку не объяснит никогда;
--   принимающий ДО своего акта — водитель заправился, а акт выдачи оформили позже (запоздалый акт?);
--   сдающий ПОСЛЕ своего акта  — водитель сдал машину по акту и потом заправил её;
--   посторонний у акта         — заправлял тот, кого в актах рядом нет (похоже на настоящую);
--   машина не на ходу          — статус «в ремонте» / «вне эксплуатации» на момент заправки.
with a7 as (
  select f.id, f.status, f.details ->> 'reason' as reason, t.employee_id, t.occurred_at, f.vehicle_id
  from public.fuel_audit_findings f
  join public.fuel_transactions t on t.id = f.transaction_id
  where f.rule = 'A7'
    and not f.resolved_gone
    and t.occurred_at >= timestamptz '2026-09-01 00:00 Europe/Berlin'
),
kinds as (
  select a7.status,
    case
      when a7.reason = 'status' then 'машина не на ходу'
      when a7.employee_id is null then 'нет человека у карты'
      when exists (select 1 from public.vehicle_handovers h
                   where h.vehicle_id = a7.vehicle_id and h.status = 'submitted'
                     and h.to_employee_id = a7.employee_id
                     and h.submitted_at between a7.occurred_at and a7.occurred_at + interval '2 hours')
        then 'принимающий ДО своего акта'
      when exists (select 1 from public.vehicle_handovers h
                   where h.vehicle_id = a7.vehicle_id and h.status = 'submitted'
                     and h.from_employee_id = a7.employee_id
                     and h.submitted_at between a7.occurred_at - interval '2 hours' and a7.occurred_at)
        then 'сдающий ПОСЛЕ своего акта'
      else 'посторонний у акта'
    end as vid
  from a7
)
select vid as vid_nahodki,
       count(*) filter (where status = 'open') as otkryto,
       count(*) filter (where status <> 'open') as razobrano_lyudmi,
       count(*) as vsego
from kinds
group by vid
order by vsego desc;
