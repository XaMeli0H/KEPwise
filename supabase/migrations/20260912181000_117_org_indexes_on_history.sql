-- 117. Индексы с organization_id первым на таблицах истории.
--
-- После 116 каждая политика фильтрует `organization_id in (select …)`; у
-- четырёх append-only таблиц индекс был только по vehicle_id/repair_id, и
-- выборка по организации (движок напоминаний, выгрузки, витрины ассистента)
-- шла полным сканом, растущим с годами хранения (HGB — 10 лет).
-- fuel_card_pins (pk card_id), feedback_messages и platform_* малы — без индекса.

begin;
create index if not exists vehicle_odometer_entries_org_idx
  on public.vehicle_odometer_entries (organization_id, recorded_at desc);
create index if not exists vehicle_status_events_org_idx
  on public.vehicle_status_events (organization_id, created_at desc);
create index if not exists vehicle_assignments_org_idx
  on public.vehicle_assignments (organization_id, assigned_at desc);
create index if not exists repair_parts_org_idx
  on public.repair_parts (organization_id);
commit;
