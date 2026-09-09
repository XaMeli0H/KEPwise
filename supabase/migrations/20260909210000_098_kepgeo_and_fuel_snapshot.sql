-- 098: провайдер KEPgeo, объём бака и снимок топлива в акте передачи.
--
-- Цель — аудит топлива без ручного счёта. Между двумя передачами известно:
-- сколько было в баке при выдаче, сколько при возврате и сколько залито по
-- чекам. Отсюда фактический расход считается сам. Но только если уровень бака
-- вообще где-то записан, а до сих пор он нигде не хранился.
--
-- Показание берётся с трекера, а человек его подтверждает или правит. Храним
-- ОБА значения: расхождение само по себе сигнал — либо датчик врёт, либо
-- топливо ушло мимо бака.

begin;

-- 1. Третий провайдер: собственная телематика на Traccar с трекерами Teltonika.
alter table public.telematics_connections
  drop constraint if exists telematics_connections_provider_check;
alter table public.telematics_connections
  add constraint telematics_connections_provider_check
  check (provider in ('none', 'reveal', 'geotab', 'kepgeo'));

-- 2. Объём бака: баки у машин разные, без него проценты в литры не перевести.
alter table public.vehicles
  add column if not exists tank_liters integer
  check (tank_liters is null or (tank_liters > 0 and tank_liters <= 2000));

comment on column public.vehicles.tank_liters is
  'Объём бака в литрах; нужен для перевода процентов с датчика в литры';

-- 3. Снимок в акте передачи.
alter table public.vehicle_handovers
  -- Итоговые значения: что человек подтвердил и что уходит в аудит.
  add column if not exists fuel_percent numeric(5, 2)
    check (fuel_percent is null or (fuel_percent >= 0 and fuel_percent <= 100)),
  add column if not exists fuel_liters numeric(7, 2)
    check (fuel_liters is null or fuel_liters >= 0),
  -- Откуда взялись пробег и топливо: подставила телематика или вписал человек.
  add column if not exists reading_source text
    check (reading_source is null or reading_source in ('telematics', 'manual', 'mixed')),
  -- Что сказал трекер — сохраняем отдельно и не перетираем правкой человека.
  add column if not exists telematics_odometer_km integer
    check (telematics_odometer_km is null or telematics_odometer_km >= 0),
  add column if not exists telematics_fuel_percent numeric(5, 2)
    check (telematics_fuel_percent is null or (telematics_fuel_percent >= 0 and telematics_fuel_percent <= 100)),
  add column if not exists telematics_fuel_liters numeric(7, 2)
    check (telematics_fuel_liters is null or telematics_fuel_liters >= 0),
  -- На какой момент показание. Без него цифра ничего не доказывает.
  add column if not exists telematics_at timestamptz;

comment on column public.vehicle_handovers.reading_source is
  'telematics — подставлено трекером и подтверждено; manual — вписано руками; mixed — часть оттуда, часть руками';
comment on column public.vehicle_handovers.telematics_at is
  'Время показания трекера: подставленное значение может быть старше самой передачи';

commit;
