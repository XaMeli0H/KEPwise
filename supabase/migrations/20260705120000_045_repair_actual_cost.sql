-- Фактическая стоимость кузовного ремонта (оценка живёт на осмотре,
-- факт — на ремонте).

alter table public.vehicle_damage_repairs
  add column if not exists actual_cost numeric(10,2) check (actual_cost >= 0);
