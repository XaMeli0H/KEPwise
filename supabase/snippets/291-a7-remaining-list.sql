-- 291: какие находки A7 «заправка у акта передачи» остались после пересчёта. Только чтение.
-- Остаются честные случаи: заправлял не тот, у кого машина была в этот момент,
-- или находка в закрытом месяце (пересчёт закрытые не трогает).
select
  o.name                                   as firma,
  v.plate_number                           as kennzeichen,
  f.period_from                            as data,
  f.details ->> 'time'                     as vremya,
  f.details ->> 'liters'                   as litry,
  f.details ->> 'actSubmittedAt'           as akt_podpisan,
  f.status                                 as status_nakhodki,
  f.last_seen_at                           as posledniy_pereschet
from public.fuel_audit_findings f
join public.organizations o on o.id = f.organization_id
left join public.vehicles v on v.id = f.vehicle_id
where f.rule = 'A7'
  and f.details ->> 'reason' = 'handover'
  and not f.resolved_gone
  and f.first_seen_at >= timestamptz '2026-10-01 00:00 Europe/Berlin'
order by o.name, f.period_from;
