-- supabase/migrations/20260926020000_184_vehicle_positions_can.sql
-- 184. Данные шины CAN в точке машины (FMC150 + ECAN02): топливо в литрах,
--      пробег со щитка, обороты, израсходованное с установки, VIN, моточасы,
--      температура, нагрузка, AdBlue, скорость по шине, педаль, двери, флаги.
--
-- Зачем: `/v1/positions` Telematic с 26.09 отдаёт вложенный объект `can`
-- (docs/v1-api.md в Telematic, таблица AVL там же). Владелец хочет видеть его
-- в листе машины на карте.
--
-- Одна колонка `can jsonb null`, а не пятнадцать: набор параметров шины растёт
-- с каждой новой машиной и прошивкой (AutoScan открывает новые AVL), и каждая
-- новая величина иначе тянула бы миграцию и сверку облака. Схема стабильна,
-- состав проверяет драйвер (`src/lib/telematics/kepgeo.ts`): числа в своих
-- диапазонах, VIN — 17 знаков без I/O/Q, неизвестные ключи отбрасываются.
-- null — шина молчит (ECAN02 не подключён или AVL не включены в FOTA), не
-- «нули». Плоские колонки 183 (`fuel_percent`, `odometer_km`) остаются.
--
-- Это то же «последнее состояние машины», что и остальная строка: колонка
-- перезаписывается тем же кроном, истории нет (как у 183). RLS не меняется —
-- та же строка, та же политика «kepgeo can read vehicle_positions» (180);
-- табличные права у vehicle_positions без колоночных списков, новая колонка
-- выдаётся ими же.

begin;
set local lock_timeout = '5s';

alter table public.vehicle_positions
  add column if not exists can jsonb;

comment on column public.vehicle_positions.can is
  'Данные шины CAN из /v1/positions Telematic (184): fuelLiters, fuelPercent, odometerKm+odometerSource, rpm, fuelUsedLiters, fuelRateLph, engineHours, coolantC, engineLoadPct, adbluePercent, adblueLiters, canSpeedKmh, acceleratorPct, vin, doors, securityFlags. Только ключи со значениями; null — шина молчит.';

-- Страховка формы: в колонку попадает только объект (драйвер кладёт объект
-- или null). Массив или скаляр здесь — ошибка кода, а не данные.
-- drop if exists — чтобы повторный запуск файла в SQL Editor не падал.
alter table public.vehicle_positions
  drop constraint if exists vehicle_positions_can_object;
alter table public.vehicle_positions
  add constraint vehicle_positions_can_object
  check (can is null or jsonb_typeof(can) = 'object');

commit;
