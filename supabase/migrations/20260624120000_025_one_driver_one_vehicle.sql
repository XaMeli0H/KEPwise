-- supabase/migrations/20260624120000_025_one_driver_one_vehicle.sql
-- Правило: один сотрудник не может быть закреплён за двумя активными авто.
-- БД-гарантия (defense-in-depth) — частичный уникальный индекс по водителю
-- среди неархивных авто. Архивные не учитываются (там назначение historic).

create unique index vehicles_unique_active_driver
  on public.vehicles (assigned_employee_id)
  where assigned_employee_id is not null and is_archived = false;
