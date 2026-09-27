-- 196. Точки пробега месячных строк топлива и здоровье НОЧНОГО крона отдельно от минутного.
--
-- Финальная волна правок релиза 0.46.0 (qa/night-2026-09-27-findings.md, FINAL QA).
--
-- 1) Починка данных (T2). С 20.09 (6520c6db) месячная строка топлива («сентябрь: пробег
--    143 644») писала точку журнала пробега на КОНЕЦ месяца, 23:59 по поясу фирмы, — даже
--    для текущего месяца. Строка от 10.09 давала точку 30.09 23:59: позже обходов и
--    телематики 11–29.09, и журнал показывал «пробег упал» на 30.09. Код 0.46.0 ставит момент
--    ввода (monthPointMoment) и при правке — момент прежней точки (editPointMoment). Здесь
--    чиним уже записанное. Старый код оставил три вида точек (все: source = 'manual', живые):
--
--    а) ПЕРЕНОС. Точка живой строки, внесённой ДО конца своего месяца: пустой комментарий,
--       ровно конец месяца строки 23:59, то же показание, что в строке. Новая точка — на
--       момент ввода строки (fuel_entries.recorded_at) с меткой 'fuel-entry:<id>', старая
--       аннулируется. Строки, внесённые после конца месяца (август в сентябре), не трогаем:
--       для прошедшего месяца конец месяца — верный момент и по новому правилу.
--    б) СТАРЫЙ ДУБЛЬ ПРАВКИ. Старая правка строки не аннулировала прежнюю точку, а писала
--       вторую на тот же момент. Точка на конце месяца строки с ДРУГИМ показанием, чем
--       сейчас в строке, — прежнее (ошибочное) число: аннулируем без замены.
--    в) СИРОТА. Удаление строки оставляло её точку. Точка ровно на конце месяца 23:59
--       (с 01.08.2026), а строки этой машины за этот месяц нет, — аннулируем без замены.
--
--    Правило не зависит от даты применения: точки б) и в) и точки а) за прошедший сентябрь
--    находятся и после 30.09. Журнал append-only (страж 157): момент на месте не правим,
--    пишем новую точку и аннулируем старую с причиной.
--
--    Пробег машины: триггер 157 при аннулировании ставит current_odometer = максимум живых
--    точек и может ОПУСТИТЬ его, если пробег пришёл мимо журнала (форма, импорт). Поэтому
--    запоминаем пробег затронутых машин и возвращаем его, если он упал, — кроме случая,
--    когда он и был ошибочным числом из аннулированной точки б)/в).
--
--    Идемпотентно: после первого прогона точки а) — в прошлом и с меткой, б) и в) аннулированы.
--
--    Запрос-проверка ДО и ПОСЛЕ применения (после — три нуля):
--      with r as (
--        select fe.id, fe.organization_id, fe.vehicle_id, fe.odometer, fe.recorded_at,
--               (((date_trunc('month', fe.period_month)::date + interval '1 month' - interval '1 day')::date
--                 + time '23:59') at time zone org.timezone) as legacy_at
--          from public.fuel_entries fe join public.organizations org on org.id = fe.organization_id)
--      select
--        (select count(*) from public.vehicle_odometer_entries o join r
--            on r.vehicle_id = o.vehicle_id and r.organization_id = o.organization_id
--          where o.source = 'manual' and o.voided_at is null and o.comment = ''
--            and r.recorded_at < r.legacy_at and o.recorded_at = r.legacy_at and o.odometer = r.odometer) as move_a,
--        (select count(*) from public.vehicle_odometer_entries o join r
--            on r.vehicle_id = o.vehicle_id and r.organization_id = o.organization_id
--          where o.source = 'manual' and o.voided_at is null and o.comment = ''
--            and o.recorded_at = r.legacy_at and o.odometer is distinct from r.odometer) as stale_b,
--        (select count(*) from public.vehicle_odometer_entries o join public.organizations org on org.id = o.organization_id
--          where o.source = 'manual' and o.voided_at is null and o.comment = ''
--            and o.recorded_at >= timestamptz '2026-08-01'
--            and o.recorded_at = ((date_trunc('month', o.recorded_at at time zone org.timezone)::date
--                                  + interval '1 month' - interval '1 day')::date + time '23:59') at time zone org.timezone
--            and not exists (select 1 from public.fuel_entries fe
--                             where fe.vehicle_id = o.vehicle_id and fe.organization_id = o.organization_id
--                               and fe.period_month = date_trunc('month', o.recorded_at at time zone org.timezone)::date)) as orphan_c;
--
-- 2) Здоровье крона (T3). `health_summary` отдавал ПОСЛЕДНЮЮ строку kind = 'cron' любого
--    задания. С 25.09 минутный крон карты KEPgeo тоже пишет туда свои сбои (detail.job =
--    'kepgeo-positions'): его сбой в 03:14 закрывал ночной прогон 03:00, и экран «Нагрузка»
--    судил о ночном кроне по минутному. Теперь:
--      'cron'        — последняя строка НОЧНОГО задания: detail.job = 'nightly' (роут пишет
--                      его с 0.46.0) или без job (строки до 0.46.0 — ночные: других не было);
--      'other_crons' — прочие задания за окно p_hours: число сбоев и время последнего,
--                      отдельной строкой на экране — не прячем и не смешиваем.
--    Права функции прежние (131): create or replace их сохраняет.
--
-- Модуль: 'fuel' (1), платформа (2). Новых таблиц, политик и прав нет.

begin;
set local lock_timeout = '5s';

-- ── 1. Точки месячных строк ─────────────────────────────────────────────────────────
create temp table _m196_rows on commit drop as
select fe.id as entry_id, fe.organization_id, fe.vehicle_id, fe.odometer, fe.recorded_at, fe.recorded_by,
       (((date_trunc('month', fe.period_month)::date + interval '1 month' - interval '1 day')::date
         + time '23:59') at time zone org.timezone) as legacy_at
  from public.fuel_entries fe
  join public.organizations org on org.id = fe.organization_id;

-- а) перенос
create temp table _m196_move on commit drop as
select distinct on (o.id)
       o.id as point_id, o.organization_id, o.vehicle_id, o.odometer,
       coalesce(o.recorded_by, r.recorded_by) as author, r.entry_id,
       least(r.recorded_at, now()) as moment
  from public.vehicle_odometer_entries o
  join _m196_rows r on r.vehicle_id = o.vehicle_id and r.organization_id = o.organization_id
 where o.source = 'manual' and o.voided_at is null and o.comment = ''
   and r.recorded_at < r.legacy_at
   and o.recorded_at = r.legacy_at
   and o.odometer = r.odometer
 order by o.id;

-- б) старые дубли правки и в) сироты удалённых строк
create temp table _m196_void on commit drop as
select o.id as point_id, o.vehicle_id, o.odometer
  from public.vehicle_odometer_entries o
  join _m196_rows r on r.vehicle_id = o.vehicle_id and r.organization_id = o.organization_id
 where o.source = 'manual' and o.voided_at is null and o.comment = ''
   and o.recorded_at = r.legacy_at
   and o.odometer is distinct from r.odometer
union
select o.id, o.vehicle_id, o.odometer
  from public.vehicle_odometer_entries o
  join public.organizations org on org.id = o.organization_id
 where o.source = 'manual' and o.voided_at is null and o.comment = ''
   and o.recorded_at >= timestamptz '2026-08-01'
   and o.recorded_at = ((date_trunc('month', o.recorded_at at time zone org.timezone)::date
                         + interval '1 month' - interval '1 day')::date + time '23:59') at time zone org.timezone
   and not exists (select 1 from public.fuel_entries fe
                    where fe.vehicle_id = o.vehicle_id and fe.organization_id = o.organization_id
                      and fe.period_month = date_trunc('month', o.recorded_at at time zone org.timezone)::date);

-- Пробег затронутых машин до правки — чтобы триггер 157 не опустил его молча.
create temp table _m196_before on commit drop as
select v.id, v.current_odometer
  from public.vehicles v
 where v.id in (select vehicle_id from _m196_move union select vehicle_id from _m196_void);

-- Сначала новая точка, потом аннулирование: иначе при сбое месяц остался бы без показания.
insert into public.vehicle_odometer_entries
  (organization_id, vehicle_id, odometer, recorded_at, recorded_by, comment, source)
select p.organization_id, p.vehicle_id, p.odometer, p.moment, p.author,
       'fuel-entry:' || p.entry_id::text, 'manual'
  from _m196_move p;

update public.vehicle_odometer_entries o
   set voided_at = now(), voided_by = null,
       void_reason = 'перенос точки месячной строки (0.46.0)'
 where o.id in (select point_id from _m196_move) and o.voided_at is null;

update public.vehicle_odometer_entries o
   set voided_at = now(), voided_by = null,
       void_reason = 'устаревшая точка месячной строки: правка или удаление строки (0.46.0)'
 where o.id in (select point_id from _m196_void) and o.voided_at is null;

-- Вернуть пробег, если он упал не из-за аннулированного ошибочного числа.
update public.vehicles v
   set current_odometer = b.current_odometer
  from _m196_before b
 where v.id = b.id
   and b.current_odometer is not null
   and v.current_odometer < b.current_odometer
   and not exists (select 1 from _m196_void s
                    where s.vehicle_id = b.id and s.odometer = b.current_odometer);

-- ── 2. Здоровье: ночной крон отдельно от минутного ──────────────────────────────────
create or replace function public.health_summary(p_hours integer)
returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.is_platform_admin() then jsonb_build_object(
    'db', (select jsonb_build_object(
             'samples', count(*),
             'p50_ms', (percentile_cont(0.5) within group (order by duration_ms))::int,
             'p95_ms', (percentile_cont(0.95) within group (order by duration_ms))::int,
             'failures', count(*) filter (where not ok))
             from public.health_samples
            where kind = 'db_roundtrip' and created_at >= now() - make_interval(hours => greatest(p_hours, 1))),
    -- 196: только ночное задание. Строки без job — ночные (до 0.46.0 других не было).
    'cron', (select to_jsonb(h) from (
               select ok, duration_ms, detail, created_at from public.health_samples
                where kind = 'cron' and coalesce(detail ->> 'job', 'nightly') = 'nightly'
                order by created_at desc limit 1) h),
    -- 196: прочие задания (минутный крон карты) — сбои за окно, своей строкой.
    'other_crons', (select coalesce(jsonb_agg(jsonb_build_object(
                      'job', j.job, 'failures', j.failures, 'last_failure_at', j.last_failure_at) order by j.job), '[]'::jsonb)
                      from (select detail ->> 'job' as job,
                                   count(*) filter (where not ok) as failures,
                                   max(created_at) filter (where not ok) as last_failure_at
                              from public.health_samples
                             where kind = 'cron'
                               and coalesce(detail ->> 'job', 'nightly') <> 'nightly'
                               and created_at >= now() - make_interval(hours => greatest(p_hours, 1))
                             group by 1) j)
  ) else '{}'::jsonb end;
$$;

commit;
