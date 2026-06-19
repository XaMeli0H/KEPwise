-- supabase/migrations/20260619120000_018_vehicle_class.sql
-- T7 PQ-KEP: German Fahrzeugklassen for the ≤/>3.5t head-count.
-- N1 (≤3.5t) / N2 (3.5–12t) / N3 (>12t) / M1 (passenger) / other.
-- Default N1 — typical GLS delivery vans (Sprinter/Transit/Crafter) are ≤3.5t.
create type public.vehicle_class as enum ('N1', 'N2', 'N3', 'M1', 'other');

alter table public.vehicles
  add column vehicle_class public.vehicle_class not null default 'N1';
