-- 291: после пересчёта — сколько находок A7 «заправка у акта передачи» с 01.11 осталось и ушло.
-- Только чтение. Одна строка на фирму.
select
  o.name                                                                     as firma,
  count(*) filter (where not f.resolved_gone)                                as a7_akt_aktivnye,
  count(*) filter (where f.resolved_gone)                                    as a7_akt_ushli,
  count(*) filter (where not f.resolved_gone and upper(replace(v.plate_number, '-', ' ')) = 'KW BL 87') as a7_akt_kw_bl_87,
  max(f.last_seen_at)                                                        as poslednii_pereschet
from public.fuel_audit_findings f
join public.organizations o on o.id = f.organization_id
left join public.vehicles v on v.id = f.vehicle_id
where f.rule = 'A7'
  and f.details ->> 'reason' = 'handover'
  and f.first_seen_at >= timestamptz '2026-10-01 00:00 Europe/Berlin'
group by o.name
order by o.name;
