-- 222. Показания пробега на концы месяцев — функция чтения для графика «Пробег по месяцам».
--
-- Зачем: график пробега по месяцам на дашборде автопарка считает разность показаний на
-- границах месяцев. Читать для этого весь журнал `vehicle_odometer_entries` (на пилоте
-- ~47 тысяч строк, растёт) в приложение — значит гонять десятки страниц PostgREST ради
-- нескольких чисел. Функция отдаёт одну строку на пару «машина × граница».
--
-- Решения:
--   * `security invoker`: функция работает с правами вызывающего, поэтому RLS таблиц
--     `vehicles` и `vehicle_odometer_entries` (157) действует как обычно — чужая фирма и
--     человек без права на автопарк/топливо получают ноль строк. Определитель прав
--     (`security definer`) не нужен и был бы дырой: параметр p_org задаёт вызывающий;
--   * аннулированные точки (`voided_at is not null`, 157/221) не учитываются: опечатка
--     вроде 1 111 395 вместо 111 395 не должна определять «последнее показание»;
--   * архивные машины включены: их история принадлежит тем месяцам, когда они были в парке;
--   * для каждой границы берётся последнее показание строго раньше неё (`recorded_at < bound`)
--     и его момент — по нему график отличает пропуск в показаниях от стоянки;
--   * идёт по индексу `vehicle_odometer_entries_org_vehicle_time_idx` (157): на каждую пару
--     «машина × граница» — одно чтение с конца по (organization_id, vehicle_id, recorded_at);
--   * только чтение, схему и данные не меняет. Машина без показаний до границы в ответ не
--     попадает (inner lateral).

create or replace function public.fleet_month_end_odometers(
  p_org uuid,
  p_bounds timestamptz[]
)
returns table (bound timestamptz, vehicle_id uuid, odometer integer, recorded_at timestamptz)
language sql
stable
security invoker
set search_path = public
as $$
  select b.bound, v.id, e.odometer, e.recorded_at
  from unnest(p_bounds) as b(bound)
  cross join public.vehicles v
  cross join lateral (
    select o.odometer, o.recorded_at from public.vehicle_odometer_entries o
    where o.organization_id = p_org and o.vehicle_id = v.id
      and o.voided_at is null and o.recorded_at < b.bound
    order by o.recorded_at desc limit 1
  ) e
  where v.organization_id = p_org;
$$;

comment on function public.fleet_month_end_odometers(uuid, timestamptz[]) is
  'Последнее неаннулированное показание пробега каждой машины фирмы (с архивными) на каждую границу: строго раньше границы, с моментом записи. Права вызывающего, RLS действует (222).';

revoke all on function public.fleet_month_end_odometers(uuid, timestamptz[]) from public, anon;
grant execute on function public.fleet_month_end_odometers(uuid, timestamptz[]) to authenticated;
