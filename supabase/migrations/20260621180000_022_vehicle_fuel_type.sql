-- supabase/migrations/20260621180000_022_vehicle_fuel_type.sql
-- Fuel type per vehicle (for filtering and for kWh-vs-litre consumption later).
-- Vans in our pilot are mostly diesel → default 'diesel'.
create type public.vehicle_fuel_type as enum ('diesel', 'petrol', 'electric');

alter table public.vehicles
  add column fuel_type public.vehicle_fuel_type not null default 'diesel';
