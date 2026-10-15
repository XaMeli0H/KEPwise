-- supabase/migrations/20261015120000_261_km_tolerance_7.sql
-- 261. Аудит топлива: допуск пробега к норме (правило K) по умолчанию 7 % вместо 15 %.
--
-- Зачем: решение владельца 15.10. Норма месяца — дни тура × (норма тура + «Sammelpunkt →
-- Depot → Sammelpunkt»), и 15 % сверху прятали перепробег в сотни километров за месяц.
-- Решение: новое умолчание 7 % в трёх местах, которые обязаны совпадать:
--   1) умолчание колонки `km_tolerance_percent` (было 15, миграция 158);
--   2) литерал умолчаний в триггере отметки порогов (250): при ПЕРВОЙ вставке строки он
--      сравнивает пороги с умолчаниями схемы, и без правки фирма, сохранившая форму с 7 %,
--      получила бы отметку «пороги менялись», хотя ничего не меняла;
--   3) `DEFAULT_AUDIT_SETTINGS.kmTolerancePercent` в коде (тот же коммит).
-- Существующим строкам с 15 ставим 7: 15 там почти везде не выбор человека, а умолчание —
-- строки фирмам с заправками завела сама миграция 250. Своё число (не 15) не трогаем.
-- Отметку `thresholds_changed_at` у этих строк триггер сдвинет сам, и это честно: пороги
-- изменились. Закрытые месяцы остаются при находках по прежним 15 % (заморозка, решение 11),
-- открытые пересчитаются по 7 % при ближайшем пересчёте.
-- Модуль доступа: 'fuel'. RLS и права таблицы не меняются.

begin;
set local lock_timeout = '5s';

alter table public.fuel_audit_settings
  alter column km_tolerance_percent set default 7;

-- Тело как в 250, изменён только литерал km_tolerance_percent в ветке INSERT (15 → 7).
create or replace function public.fuel_audit_settings_stamp_thresholds()
returns trigger language plpgsql set search_path = public as $fn$
declare
  v_new_days integer[] := (select array_agg(d order by d) from unnest(new.work_days) as d);
  v_old_days integer[];
begin
  if tg_op = 'INSERT' then
    new.thresholds_changed_at := case when
      row(new.a1_hours, new.a2_tank_percent, new.a3_min_liters, new.a6_from, new.a6_to, v_new_days,
          new.plausible_min, new.plausible_max, new.norm_tolerance_percent, new.p_min_days, new.p_min_km,
          new.km_tolerance_percent, new.group_min_size)
      is distinct from
      row(6, 100, 15::numeric, time '05:00', time '19:00', '{1,2,3,4,5,6}'::integer[],
          5::numeric, 35::numeric, 15, 7, 200,
          7, 6)
      then clock_timestamp() else null end;
    return new;
  end if;
  v_old_days := (select array_agg(d order by d) from unnest(old.work_days) as d);
  if row(new.a1_hours, new.a2_tank_percent, new.a3_min_liters, new.a6_from, new.a6_to, v_new_days,
         new.plausible_min, new.plausible_max, new.norm_tolerance_percent, new.p_min_days, new.p_min_km,
         new.km_tolerance_percent, new.group_min_size)
     is distinct from
     row(old.a1_hours, old.a2_tank_percent, old.a3_min_liters, old.a6_from, old.a6_to, v_old_days,
         old.plausible_min, old.plausible_max, old.norm_tolerance_percent, old.p_min_days, old.p_min_km,
         old.km_tolerance_percent, old.group_min_size) then
    new.thresholds_changed_at := clock_timestamp();
  else
    new.thresholds_changed_at := old.thresholds_changed_at;
  end if;
  return new;
end;
$fn$;
revoke all on function public.fuel_audit_settings_stamp_thresholds() from public, anon, authenticated;

update public.fuel_audit_settings
   set km_tolerance_percent = 7
 where km_tolerance_percent = 15;

commit;

-- Проверка (после применения): km_default = 7, left_15 = 0, trg = 1, fn_for_user = false;
-- литерал умолчания в ветке INSERT — глазами в pg_get_functiondef (там «200,» и «7, 6)»).
-- select
--   (select column_default from information_schema.columns
--     where table_schema = 'public' and table_name = 'fuel_audit_settings'
--       and column_name = 'km_tolerance_percent') as km_default,
--   (select count(*) from public.fuel_audit_settings where km_tolerance_percent = 15) as left_15,
--   (select count(*) from pg_trigger where tgname = 'fuel_audit_settings_stamp_thresholds'
--     and tgrelid = 'public.fuel_audit_settings'::regclass and not tgisinternal) as trg,
--   has_function_privilege('authenticated', 'public.fuel_audit_settings_stamp_thresholds()', 'EXECUTE') as fn_for_user,
--   pg_get_functiondef('public.fuel_audit_settings_stamp_thresholds'::regproc) as fn_def;
