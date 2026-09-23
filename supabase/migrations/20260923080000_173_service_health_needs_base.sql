-- 173. Нет первого ТО — нет ни сигнала, ни уведомления, ни слов ассистента.
--
-- Зачем: прод, 23.09. У фирмы весь парк стоял «Просрочен сервис». Машины пришли
-- импортом пробега, ТО им ни разу не вносили, и `last_service_odometer` у них
-- нулевой. `calc_health_status` (005) считает `last_service_odometer + interval
-- − current_odometer`: для 0 + 15 000 − 149 441 это минус сто тридцать четыре
-- тысячи, то есть 'red'. Функция не врала — ей дали ноль как «пробег последнего
-- ТО», хотя ноль здесь значит «ТО не было».
--
-- Решение владельца 23.09: нет данных по ТО — нет ни статуса, ни уведомления.
-- Просрочки не бывает у машины, про сервис которой мы ничего не знаем.
--
-- ЧТО МЕНЯЕТСЯ — три места, все по одному правилу «база ТО не внесена»:
--   1. `calc_health_status` отдаёт 'green' («действий не требуется»), пока базы
--      нет. Триггер 012 `sync_service_notifications` пишет «Service due» только
--      на 'yellow'/'red' — значит он замолкает сам, правки не требует.
--   2. Витрина `ai.vehicles`: `km_to_service` становится null вместо большого
--      минуса. Условие `last_service_odometer is not null` не срабатывало
--      никогда — колонка объявлена `not null default 0` (003), поэтому на вопрос
--      «какие машины просрочили ТО» ассистент называл весь импортный парк, а
--      описание витрины прямо учит модель: «минус — ТО просрочено».
--   3. ДАННЫЕ: накопленные непрочитанные «Service due» по таким машинам гасим
--      как прочитанные (не удаляем). Ожидаемо десятки строк на фирму; точное
--      число даст запрос-проверка ниже. Идёт ОТДЕЛЬНО, после commit: это
--      гигиена, и падение на блокировке строки не должно уносить главный фикс.
--
-- Ноль трактуем как «не было», а не как «ТО сделали на нулевом пробеге»: то же
-- решение, что у `hasServiceBase` в коде (22.09). Машина, обслуженная ровно на
-- нулевом пробеге, — случай теоретический, парк из импорта — ежедневный.
-- Отрицательное и null в условии — защита от прямых вызовов функции: через
-- колонку они недостижимы (`check (last_service_odometer >= 0)`).
--
-- ЦЕНА, которую называем вслух:
--   * `vehicle_health.km_until_service` остаётся отрицательным при 'green' —
--     строка представления самопротиворечива. Трогать число не стали: оно уходит
--     в арифметику потребителей (`service-counter-server.ts`, синк телематики),
--     и null дал бы там пустоту вместо числа. Правду «данных нет» по-прежнему
--     несёт `last_service_odometer`, и новый потребитель обязан её спросить.
--   * Удаление единственной записи ТО ставит базу в 0 (`service-counter-server`),
--     то есть теперь оно гасит и красный статус. Это то же решение владельца,
--     но применённое к машине с историей — знать об этом надо.
--
-- Схема не меняется: тело `immutable`-функции и тело представления. Таблиц,
-- политик, прав и типов не трогаем; `create or replace view` сохраняет грант
-- `ai_reader`. Представление `vehicle_health` подхватывает функцию само.
begin;
set local lock_timeout = '5s';

create or replace function public.calc_health_status(
  p_current_odometer integer,
  p_last_service_odometer integer,
  p_service_interval_km integer
)
returns public.health_status
language sql
immutable
as $$
  select case
    -- Базы нет — про сервис сказать нечего. Раньше этот случай проваливался
    -- в расчёт ниже и давал 'red' всему парку из импорта.
    when coalesce(p_last_service_odometer, 0) <= 0
      then 'green'::public.health_status
    when public.calc_km_until_service(p_current_odometer, p_last_service_odometer, p_service_interval_km) <= 500
      then 'red'::public.health_status
    when public.calc_km_until_service(p_current_odometer, p_last_service_odometer, p_service_interval_km) <= 2000
      then 'yellow'::public.health_status
    else 'green'::public.health_status
  end;
$$;

comment on function public.calc_health_status(integer, integer, integer) is
  'Сигнал по ТО: red/yellow/green. Пока `last_service_odometer` не внесён (null или 0) — green: про сервис машины, которой ТО ни разу не делали, сказать нечего (173, решение владельца 23.09).';

-- Витрина ассистента: столбцы и порядок в точности как были (с `trim` из 123),
-- меняется только `km_to_service`.
create or replace view ai.vehicles as
select
  v.id,
  v.fleet_number,
  v.plate_number,
  v.make,
  v.model,
  v.year,
  v.vehicle_class,
  v.fuel_type,
  v.status,
  v.current_odometer,
  v.tank_liters,
  v.avg_fuel_consumption,
  v.service_interval_km,
  v.last_service_odometer,
  -- Сколько километров осталось до планового обслуживания; отрицательное —
  -- просрочено. Считаем здесь, потому что модель на вычитании ошибается.
  -- Без внесённого первого ТО — null: «не знаем», а не «просрочено на сто тысяч».
  case
    when coalesce(v.last_service_odometer, 0) > 0 and v.service_interval_km is not null
    then v.last_service_odometer + v.service_interval_km - v.current_odometer
  end as km_to_service,
  e.full_name as driver,
  v.is_archived,
  v."trim"
from public.vehicles v
left join public.employees e on e.id = v.assigned_employee_id
where v.organization_id = ai.require_org('fleet');

commit;

-- Шум, накопленный до фикса. Не удаляем: строку с пометкой «прочитано» можно
-- посмотреть, удалённую — нет, а нулевая база бывает не только от импорта
-- (удаление записи ТО тоже её обнуляет), и под раздачу попали бы настоящие
-- предупреждения по машине с историей.
update public.notifications n
   set is_read = true
  from public.vehicles v
 where n.vehicle_id = v.id
   and n.kind = 'service_due'
   and not n.is_read
   and coalesce(v.last_service_odometer, 0) <= 0;
