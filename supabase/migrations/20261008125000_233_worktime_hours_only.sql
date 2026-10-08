-- 233. «Рабочее время»: строка дня — только дата, часы, код.
--
-- Зачем: решение владельца 08.10 (спек
-- docs/superpowers/specs/2026-10-08-worktime-hours-only-design.md, § 2, § 4).
-- Beginn, Pause, Ende, Dauer, «aufgezeichnet am» и Summe с листа убираются из
-- экрана, выгрузки и базы; анализ листов по фото отменён (источник 'scan' и
-- scan_id уходят). Больничный и отпуск становятся «виртуальными» днями — их
-- считает TS из «Отпусков/Больничных», в базе они не хранятся.
--
-- Решения и что из них следует здесь:
--   • данные дней стираются целиком (на 08.10 — демо 221 день и 13 проб BRO
--     LOGISTIK, выгруженных месяцев 0, владелец подтвердил). Ставки
--     (employee_pay_terms) и их события журнала (pay_terms_added / pay_terms_voided)
--     остаются. Журнал неизменяем — стирание идёт под тем же флагом, что сброс
--     по сроку хранения (kepwise.worktime_purge, 232), с записью в audit_log
--     по каждой организации (число строк);
--   • net_minutes → minutes: часы дня теперь ввод, а не расчёт.
--     worktime_net_minutes удалена;
--   • code_without_times → code_with_hours: у K, U, UU, WE, FREI часов работы нет
--     (0 допустим). Больничный — целый день без работы, оплата по договору
--     (EFZG; решение владельца 08.10). F с часами можно — вышел в праздник;
--   • worktime_save_days: элемент {date, minutes, code, absent_minutes, clear};
--     любой другой ключ (старая вкладка шлёт starts_at…) — 'bad_input', чтобы не
--     записать полдня молча. 'X' у провайдера принимается и при сохранённом K,
--     и при больничном на эту дату (виртуальный K), сохраняется 'K'; 'X' с
--     часами — 'code_with_hours', как у K;
--   • worktime_confirm_days сначала стирает неподтверждённые дни шаблона на
--     датах отсутствия (одобренный отпуск любого вида, больничный; без
--     ends_on — только starts_on) событием day_cleared с source 'absence' (по
--     нему журнал называет уборку «из-за отсутствия») и причиной человека;
--   • worktime_mark_exported(p_org, p_month, p_snapshot): отпечаток месяца
--     {employee_id: {worked, absence, paid}} считает TS (§ 3.8) — правку
--     отпуска или договора событие журнала не ловит. Провайдеру отказ
--     ('support_session_forbidden'): его отпечаток без больничных разошёлся бы
--     с бухгалтерским;
--   • worktime_payload: без prev_days и written_total_minutes; больничные
--     провайдеру — kind 'hidden' (даты без вида), отпечаток выгрузки — только
--     worked (absence включает больничные); история M-AVG6 — 6 прошлых месяцев
--     (окно первого числа — 6 завершённых) без неподтверждённых дней шаблона на
--     датах отсутствия (их сотрёт confirm, экран их не считает);
--     member_ids_without_hours пропускает тех, у кого каждый прошедший рабочий
--     день месяца в пределах занятости закрыт отсутствием.
--
-- Без изменений (тела не читают удаляемых колонок, plpgsql/sql связываются
-- при вызове): worktime_day_now, worktime_undo_batch, worktime_void_pay_terms,
-- worktime_purge_expired, worktime_month_changed (снимок month_exported он не
-- читает). Права, RLS, гранты, срок хранения — как в 232.
--
-- Коды отказа (raise exception '<код>' using errcode = 'P0001'): новые —
-- code_with_hours; ушли — code_with_times, negative_time; duration_too_long —
-- только часы дня > 24 ч. Остальные как в 232.
--
-- Проверка перед применением (владелец, SQL Editor):
--   select o.name, count(*) filter (where m.gross_cents is not null) as gross,
--          count(*) filter (where m.paid_on is not null) as paid
--   from worktime_employee_months m join organizations o on o.id = m.organization_id
--   group by o.name;
--
-- Проверка после применения (облако):
--   select
--    (select count(*) from information_schema.columns where table_schema = 'public'
--       and table_name = 'worktime_days'
--       and column_name in ('starts_at','ends_at','pause_minutes','written_minutes',
--                           'recorded_on','scan_id','net_minutes')) as old_cols,          -- 0
--    (select count(*) from information_schema.columns where table_schema = 'public'
--       and table_name = 'worktime_days' and column_name = 'minutes') as minutes_col,     -- 1
--    (select count(*) from pg_constraint where conname = 'worktime_days_code_with_hours') as code_hours, -- 1
--    (select count(*) from pg_proc where proname = 'worktime_net_minutes') as net_fn,      -- 0
--    has_function_privilege('authenticated',
--      'public.worktime_mark_exported(uuid,date,jsonb)', 'EXECUTE') as mark_new,          -- true
--    (select count(*) from pg_proc where proname = 'worktime_mark_exported') as mark_fns,  -- 1
--    (select count(*) from public.worktime_days) as days,                                  -- 0
--    (select count(*) from public.worktime_events
--       where kind not in ('pay_terms_added','pay_terms_voided')) as events,               -- 0
--    (select count(*) from public.audit_log where action = 'worktime_hours_only_wiped') as wiped; -- справочно

begin;
set local lock_timeout = '5s';

-- ═══ 1. Стирание данных дней (§ 4.1) ═══════════════════════════════════════
-- Тот же обход неизменности журнала, что у worktime_purge_expired (232).
select set_config('kepwise.worktime_purge', 'on', true);
with dd as (
  delete from public.worktime_days returning organization_id
), ev as (
  delete from public.worktime_events
   where kind not in ('pay_terms_added', 'pay_terms_voided')
  returning organization_id
), em as (
  delete from public.worktime_employee_months returning organization_id
), mo as (
  delete from public.worktime_months returning organization_id
), counts as (
  select organization_id, 'days' as what from dd
  union all select organization_id, 'events' from ev
  union all select organization_id, 'employee_months' from em
  union all select organization_id, 'months' from mo
), per_org as (
  select c.organization_id,
         count(*) as records,
         count(*) filter (where c.what = 'days') as days,
         count(*) filter (where c.what = 'events') as events,
         count(*) filter (where c.what = 'employee_months') as employee_months,
         count(*) filter (where c.what = 'months') as months
    from counts c
   group by c.organization_id
)
insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
select p.organization_id, 'worktime', null, 'worktime_hours_only_wiped', null,
       jsonb_build_object('migration', '233', 'records', p.records, 'days', p.days,
                          'events', p.events, 'employee_months', p.employee_months,
                          'months', p.months)
  from per_org p;
select set_config('kepwise.worktime_purge', 'off', true);

-- ═══ 2. Схема (§ 4.2–4.4) ══════════════════════════════════════════════════
drop function if exists public.worktime_net_minutes(time, time, integer);

alter table public.worktime_days
  drop constraint worktime_days_code_without_times,
  drop constraint worktime_days_absent_only_sa_su,
  drop constraint worktime_days_not_empty,
  drop constraint worktime_days_source_check,
  drop column starts_at,
  drop column ends_at,
  drop column pause_minutes,
  drop column written_minutes,
  drop column recorded_on,
  drop column scan_id;

alter table public.worktime_days rename column net_minutes to minutes;

alter table public.worktime_days
  drop constraint worktime_days_net_minutes_check,
  add constraint worktime_days_minutes_range check (minutes between 0 and 1440),
  -- У полного дня без работы (K, U, UU, WE, FREI) часов нет; 0 допустим.
  add constraint worktime_days_code_with_hours
    check (code not in ('K', 'U', 'UU', 'WE', 'FREI') or coalesce(minutes, 0) = 0),
  -- Часы отсутствия — только у SA / SU (как в 232).
  add constraint worktime_days_absent_only_sa_su
    check (absent_minutes is null or code in ('SA', 'SU')),
  -- Пустой день хранится отсутствием ряда.
  add constraint worktime_days_not_empty
    check (num_nonnulls(minutes, code, absent_minutes) > 0),
  add constraint worktime_days_source_check check (source in ('manual', 'template'));

comment on table public.worktime_days is
  '233: день сотрудника (часы и код). Пишут только функции worktime_*; клиенту — SELECT.';

alter table public.worktime_employee_months drop column written_total_minutes;

alter table public.worktime_events
  drop constraint worktime_events_source_check,
  drop column scan_id,
  -- 'absence' — день шаблона стёрт подтверждением месяца из-за отсутствия (не человеком).
  add constraint worktime_events_source_check check (source in ('manual', 'template', 'absence'));

-- ═══ 3. Снимки ═════════════════════════════════════════════════════════════

-- Снимок дня для журнала (before / after). null — дня нет.
create or replace function public.worktime_day_snapshot(w public.worktime_days)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select case when w.work_date is null then null else jsonb_build_object(
    'date', w.work_date,
    'minutes', w.minutes,
    'code', w.code,
    'absent_minutes', w.absent_minutes,
    'source', w.source,
    'confirmed', w.confirmed) end;
$$;

revoke all on function public.worktime_day_snapshot(public.worktime_days) from public, anon, authenticated;

-- Снимок сотрудника за месяц.
create or replace function public.worktime_employee_month_snapshot(m public.worktime_employee_months)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select case when m.month is null then null else jsonb_build_object(
    'gross_cents', m.gross_cents,
    'paid_on', m.paid_on,
    'note', m.note,
    'added_manually', m.added_manually) end;
$$;

revoke all on function public.worktime_employee_month_snapshot(public.worktime_employee_months) from public, anon, authenticated;

-- Поставить день в состояние снимка (null — стереть). Для отмены пакета.
create or replace function public.worktime_put_day(p_org uuid, p_employee uuid, p_date date, p_snap jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_snap is null or jsonb_typeof(p_snap) <> 'object' then
    delete from public.worktime_days where employee_id = p_employee and work_date = p_date;
    return;
  end if;
  insert into public.worktime_days
    (organization_id, employee_id, work_date, minutes, code, absent_minutes, source, confirmed, updated_by)
  values
    (p_org, p_employee, p_date,
     (p_snap ->> 'minutes')::integer, p_snap ->> 'code', (p_snap ->> 'absent_minutes')::integer,
     coalesce(p_snap ->> 'source', 'manual'), coalesce((p_snap ->> 'confirmed')::boolean, true),
     public.verified_uid())
  on conflict (employee_id, work_date) do update
     set minutes = excluded.minutes,
         code = excluded.code,
         absent_minutes = excluded.absent_minutes,
         source = excluded.source,
         confirmed = excluded.confirmed,
         updated_by = excluded.updated_by;
end;
$$;

revoke all on function public.worktime_put_day(uuid, uuid, date, jsonb) from public, anon, authenticated;

-- ═══ 4. Запись: дни ═════════════════════════════════════════════════════════

-- Пакет дней: один день, шаблон, «как вчера». Элемент:
-- {date, minutes, code, absent_minutes, clear} — любой другой ключ 'bad_input'.
-- Пустой день или clear = стереть. source ставит сервер: 'manual' | 'template';
-- дни шаблона — confirmed = false и существующих записей шаблон не трогает.
-- Возвращает batch_id или null, если ничего не изменилось.
--
-- Провайдер (маска): шаблон не запускает ('support_session_forbidden'). Код 'X'
-- во входе значит «больничный, скрытый от меня»: провайдер видит K (сохранённый
-- или виртуальный из больничного) как 'X' и, вводя часы, присылает 'X' обратно.
-- Принимается ТОЛЬКО у маскированного вызывающего и ТОЛЬКО если у дня сохранён
-- 'K' или на дату есть больничный — тогда сохраняется 'K'. Иначе 'bad_input'.
-- Часов у больничного нет (как у K): 'X' с часами — 'code_with_hours'.
create or replace function public.worktime_save_days(
  p_org uuid, p_employee uuid, p_days jsonb, p_source text, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_batch uuid := gen_random_uuid();
  v_uid uuid := public.verified_uid();
  v_el jsonb;
  v_date date;
  v_clear boolean;
  v_minutes integer;
  v_code text;
  v_absent integer;
  v_old public.worktime_days;
  v_new public.worktime_days;
  v_before jsonb;
  v_after jsonb;
  v_dates date[] := '{}';
  v_changed integer := 0;
  v_masked boolean;
begin
  perform public.worktime_require(p_org, 'edit');
  perform public.worktime_assert_employee(p_org, p_employee);
  if p_source is null or p_source not in ('manual', 'template') then
    raise exception 'bad_input' using errcode = 'P0001';
  end if;
  v_masked := public.worktime_is_masked(p_org);
  if p_source = 'template' and v_masked then
    raise exception 'support_session_forbidden' using errcode = 'P0001';
  end if;
  if p_days is null or jsonb_typeof(p_days) <> 'array' or jsonb_array_length(p_days) > 400 then
    raise exception 'bad_input' using errcode = 'P0001';
  end if;

  for v_el in select value from jsonb_array_elements(p_days) loop
    if jsonb_typeof(v_el) <> 'object' then
      raise exception 'bad_input' using errcode = 'P0001';
    end if;
    -- Старая вкладка (starts_at, ends_at…) не должна записать полдня молча.
    if exists (select 1 from jsonb_object_keys(v_el) k
                where k not in ('date', 'minutes', 'code', 'absent_minutes', 'clear')) then
      raise exception 'bad_input' using errcode = 'P0001';
    end if;
    begin
      v_date := (v_el ->> 'date')::date;
      v_minutes := nullif(btrim(coalesce(v_el ->> 'minutes', '')), '')::integer;
      v_code := upper(nullif(btrim(coalesce(v_el ->> 'code', '')), ''));
      v_absent := nullif(btrim(coalesce(v_el ->> 'absent_minutes', '')), '')::integer;
      v_clear := coalesce((v_el ->> 'clear')::boolean, false);
    exception
      when invalid_datetime_format or datetime_field_overflow or invalid_text_representation
           or numeric_value_out_of_range or invalid_parameter_value then
        raise exception 'bad_input' using errcode = 'P0001';
    end;

    if v_date is null or v_date = any (v_dates)
       or (v_minutes is not null and v_minutes < 0)
       or (v_absent is not null and v_absent not between 0 and 1440)
       or (v_code is not null and v_code not in ('K', 'U', 'UU', 'F', 'SA', 'SU', 'WE', 'FREI', 'X')) then
      raise exception 'bad_input' using errcode = 'P0001';
    end if;
    -- Часов больше суток — отдельный ответ: человек ошибся в записи, а не в формате.
    if v_minutes > 1440 then
      raise exception 'duration_too_long' using errcode = 'P0001';
    end if;
    v_dates := v_dates || v_date;

    if num_nonnulls(v_minutes, v_code, v_absent) = 0 then
      v_clear := true;
    end if;

    select * into v_old from public.worktime_days
     where employee_id = p_employee and work_date = v_date
     for update;

    -- 'X' = «скрытый больничный» (см. шапку функции). Часов у него нет, как у K.
    if v_code = 'X' and coalesce(v_minutes, 0) > 0 then
      raise exception 'code_with_hours' using errcode = 'P0001';
    end if;
    if v_code = 'X' then
      if v_masked and (v_old.code = 'K' or exists (
            select 1 from public.sick_leaves s
             where s.employee_id = p_employee and s.organization_id = p_org
               and s.starts_on <= v_date
               and (s.ends_on >= v_date or (s.ends_on is null and s.starts_on = v_date)))) then
        v_code := 'K';
      else
        raise exception 'bad_input' using errcode = 'P0001';
      end if;
    end if;

    -- Шаблон заполняет только пустые дни и ничего не стирает.
    if p_source = 'template' and (v_old.id is not null or v_clear) then
      continue;
    end if;

    if v_clear then
      if v_old.id is null then
        continue;
      end if;
      perform public.worktime_assert_reason(p_org, v_date, p_reason);
      v_before := public.worktime_day_snapshot(v_old);
      delete from public.worktime_days where id = v_old.id;
      perform public.worktime_log(p_org, 'day_cleared', v_batch, p_employee, v_date, null,
                                  v_before, null, p_source, p_reason);
      v_changed := v_changed + 1;
      continue;
    end if;

    -- У полного дня без работы часов нет.
    if v_code in ('K', 'U', 'UU', 'WE', 'FREI') and coalesce(v_minutes, 0) > 0 then
      raise exception 'code_with_hours' using errcode = 'P0001';
    end if;
    -- Часы отсутствия — только у SA / SU (поле есть лишь рядом с ними).
    if v_absent is not null and (v_code is null or v_code not in ('SA', 'SU')) then
      raise exception 'bad_input' using errcode = 'P0001';
    end if;

    v_new := null;
    v_new.organization_id := p_org;
    v_new.employee_id := p_employee;
    v_new.work_date := v_date;
    v_new.minutes := v_minutes;
    v_new.code := v_code;
    v_new.absent_minutes := v_absent;
    v_new.source := p_source;
    v_new.confirmed := p_source <> 'template';
    v_after := public.worktime_day_snapshot(v_new);
    v_before := public.worktime_day_snapshot(v_old);

    if v_before is not distinct from v_after then
      continue;
    end if;
    perform public.worktime_assert_reason(p_org, v_date, p_reason);

    if v_old.id is null then
      insert into public.worktime_days
        (organization_id, employee_id, work_date, minutes, code, absent_minutes, source, confirmed, updated_by)
      values
        (p_org, p_employee, v_date, v_minutes, v_code, v_absent, p_source, v_new.confirmed, v_uid);
    else
      update public.worktime_days
         set minutes = v_minutes, code = v_code, absent_minutes = v_absent,
             source = p_source, confirmed = v_new.confirmed, updated_by = v_uid
       where id = v_old.id;
    end if;
    perform public.worktime_log(p_org, 'day_set', v_batch, p_employee, v_date, null,
                                v_before, v_after, p_source, p_reason);
    v_changed := v_changed + 1;
  end loop;

  return case when v_changed > 0 then v_batch end;
end;
$$;

revoke all on function public.worktime_save_days(uuid, uuid, jsonb, text, text) from public, anon;
grant execute on function public.worktime_save_days(uuid, uuid, jsonb, text, text) to authenticated;

-- «Подтвердить месяц»: сначала неподтверждённые дни шаблона на датах отсутствия
-- (одобренный отпуск любого вида или больничный; без ends_on — только
-- starts_on) стираются событием day_cleared с source 'absence' и причиной
-- человека — там показывается виртуальный день (§ 3.2). Остальные дни шаблона становятся
-- подтверждёнными. Всё — одним пакетом. У выгруженного месяца нужна причина
-- (решение 22), спрашивается один раз перед первой правкой. Возвращает число
-- подтверждённых дней.
create or replace function public.worktime_confirm_days(p_org uuid, p_employee uuid, p_month date, p_reason text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_batch uuid := gen_random_uuid();
  v_month date := date_trunc('month', p_month)::date;
  v_row public.worktime_days;
  v_before jsonb;
  v_touched boolean := false;
  v_count integer := 0;
begin
  perform public.worktime_require(p_org, 'edit');
  perform public.worktime_assert_employee(p_org, p_employee);
  if v_month is null then
    raise exception 'bad_input' using errcode = 'P0001';
  end if;

  for v_row in
    select * from public.worktime_days d
     where d.employee_id = p_employee and d.organization_id = p_org and not d.confirmed
       and d.work_date >= v_month and d.work_date < (v_month + interval '1 month')::date
     order by d.work_date
     for update
  loop
    if not v_touched then
      perform public.worktime_assert_reason(p_org, v_month, p_reason);
      v_touched := true;
    end if;
    v_before := public.worktime_day_snapshot(v_row);
    if exists (select 1 from public.leaves l
                where l.employee_id = p_employee and l.organization_id = p_org
                  and l.status = 'approved'
                  and l.starts_on <= v_row.work_date and l.ends_on >= v_row.work_date)
       or exists (select 1 from public.sick_leaves s
                   where s.employee_id = p_employee and s.organization_id = p_org
                     and s.starts_on <= v_row.work_date
                     and (s.ends_on >= v_row.work_date
                          or (s.ends_on is null and s.starts_on = v_row.work_date))) then
      delete from public.worktime_days where id = v_row.id;
      perform public.worktime_log(p_org, 'day_cleared', v_batch, p_employee, v_row.work_date, null,
                                  v_before, null, 'absence', p_reason);
      continue;
    end if;
    update public.worktime_days
       set confirmed = true, updated_by = public.verified_uid()
     where id = v_row.id;
    perform public.worktime_log(p_org, 'days_confirmed', v_batch, p_employee, v_row.work_date, null,
                                v_before, v_before || jsonb_build_object('confirmed', true), 'manual', p_reason);
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.worktime_confirm_days(uuid, uuid, date, text) from public, anon;
grant execute on function public.worktime_confirm_days(uuid, uuid, date, text) to authenticated;

-- Перенос дней [p_from, p_to] к другому сотруднику и/или сдвиг на p_shift_days.
-- Тело 232; меняется лишь список колонок дня.
create or replace function public.worktime_move_days(
  p_org uuid, p_from_employee uuid, p_to_employee uuid, p_from date, p_to date,
  p_shift_days integer, p_replace boolean, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_batch uuid := gen_random_uuid();
  v_uid uuid := public.verified_uid();
  v_shift integer := coalesce(p_shift_days, 0);
  v_src public.worktime_days[];
  v_conflicts date[];
  v_before jsonb;
  v_kemp uuid[];
  v_kd date[];
  v_key record;
  v_b jsonb;
  v_a jsonb;
  v_changed integer := 0;
begin
  perform public.worktime_require(p_org, 'edit');
  perform public.worktime_assert_employee(p_org, p_from_employee);
  perform public.worktime_assert_employee(p_org, p_to_employee);
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366
     or abs(v_shift) > 366 or (p_from_employee = p_to_employee and v_shift = 0) then
    raise exception 'bad_input' using errcode = 'P0001';
  end if;

  perform 1 from public.worktime_days
   where employee_id = p_from_employee and organization_id = p_org
     and work_date between p_from and p_to
   for update;
  select array_agg(d order by d.work_date) into v_src
    from public.worktime_days d
   where d.employee_id = p_from_employee and d.organization_id = p_org
     and d.work_date between p_from and p_to;
  if v_src is null then
    return null;
  end if;

  -- Цель занята рядом, который сам не уезжает.
  perform 1 from public.worktime_days t
   where t.employee_id = p_to_employee
     and t.work_date in (select s.work_date + v_shift from unnest(v_src) s)
   for update;
  select array_agg(t.work_date order by t.work_date) into v_conflicts
    from public.worktime_days t
   where t.employee_id = p_to_employee
     and t.work_date in (select s.work_date + v_shift from unnest(v_src) s)
     and not (p_to_employee = p_from_employee and t.work_date between p_from and p_to);
  if v_conflicts is not null and not coalesce(p_replace, false) then
    raise exception 'target_has_days' using errcode = 'P0001',
      detail = array_to_string(v_conflicts, ',');
  end if;

  -- Затронутые пары и их состояние до переноса.
  select array_agg(k.emp order by k.emp, k.d), array_agg(k.d order by k.emp, k.d)
    into v_kemp, v_kd
    from (
      select p_from_employee as emp, s.work_date as d from unnest(v_src) s
      union
      select p_to_employee, s.work_date + v_shift from unnest(v_src) s
    ) k;

  for v_key in select distinct date_trunc('month', k.d)::date as m from unnest(v_kd) as k(d) loop
    perform public.worktime_assert_reason(p_org, v_key.m, p_reason);
  end loop;

  select coalesce(jsonb_object_agg(k.emp::text || '|' || k.d::text, public.worktime_day_snapshot(w)), '{}'::jsonb)
    into v_before
    from unnest(v_kemp, v_kd) as k(emp, d)
    left join public.worktime_days w on w.employee_id = k.emp and w.work_date = k.d;

  delete from public.worktime_days
   where employee_id = p_from_employee and organization_id = p_org
     and work_date between p_from and p_to;
  if v_conflicts is not null then
    delete from public.worktime_days
     where employee_id = p_to_employee and work_date = any (v_conflicts);
  end if;
  insert into public.worktime_days
    (organization_id, employee_id, work_date, minutes, code, absent_minutes, source, confirmed, updated_by)
  select p_org, p_to_employee, s.work_date + v_shift, s.minutes, s.code, s.absent_minutes,
         s.source, s.confirmed, v_uid
    from unnest(v_src) s;

  for i in 1 .. coalesce(array_length(v_kemp, 1), 0) loop
    v_b := nullif(v_before -> (v_kemp[i]::text || '|' || v_kd[i]::text), 'null'::jsonb);
    v_a := public.worktime_day_now(v_kemp[i], v_kd[i]);
    if v_b is distinct from v_a then
      perform public.worktime_log(p_org, 'days_moved', v_batch, v_kemp[i], v_kd[i], null,
                                  v_b, v_a, 'manual', p_reason);
      v_changed := v_changed + 1;
    end if;
  end loop;

  return case when v_changed > 0 then v_batch end;
end;
$$;

revoke all on function public.worktime_move_days(uuid, uuid, uuid, date, date, integer, boolean, text) from public, anon;
grant execute on function public.worktime_move_days(uuid, uuid, uuid, date, date, integer, boolean, text) to authenticated;

-- ═══ 5. Запись: месяц сотрудника ═══════════════════════════════════════════

-- Поля месяца сотрудника: gross_cents, paid_on, note (и added_manually = false —
-- убрать добавленного по ошибке). Меняются только переданные ключи; null —
-- очистить. written_total_minutes больше нет — такой ключ 'bad_input'.
create or replace function public.worktime_save_employee_month(
  p_org uuid, p_employee uuid, p_month date, p_fields jsonb, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_old public.worktime_employee_months;
  v_new public.worktime_employee_months;
  v_before jsonb;
  v_after jsonb;
  v_key text;
begin
  perform public.worktime_require(p_org, 'edit');
  perform public.worktime_assert_employee(p_org, p_employee);
  if v_month is null or p_fields is null or jsonb_typeof(p_fields) <> 'object' then
    raise exception 'bad_input' using errcode = 'P0001';
  end if;
  for v_key in select jsonb_object_keys(p_fields) loop
    if v_key not in ('gross_cents', 'paid_on', 'note', 'added_manually') then
      raise exception 'bad_input' using errcode = 'P0001';
    end if;
  end loop;
  if p_fields ? 'gross_cents' and public.worktime_is_masked(p_org) then
    raise exception 'support_session_forbidden' using errcode = 'P0001';
  end if;

  select * into v_old from public.worktime_employee_months
   where employee_id = p_employee and month = v_month
   for update;

  v_new := v_old;
  v_new.organization_id := p_org;
  v_new.employee_id := p_employee;
  v_new.month := v_month;
  v_new.added_manually := coalesce(v_old.added_manually, false);
  begin
    if p_fields ? 'gross_cents' then
      v_new.gross_cents := nullif(btrim(coalesce(p_fields ->> 'gross_cents', '')), '')::integer;
    end if;
    if p_fields ? 'paid_on' then
      v_new.paid_on := nullif(btrim(coalesce(p_fields ->> 'paid_on', '')), '')::date;
    end if;
    if p_fields ? 'note' then
      v_new.note := nullif(btrim(coalesce(p_fields ->> 'note', '')), '');
    end if;
    if p_fields ? 'added_manually' then
      v_new.added_manually := coalesce((p_fields ->> 'added_manually')::boolean, false);
    end if;
  exception
    when invalid_datetime_format or datetime_field_overflow or invalid_text_representation
         or numeric_value_out_of_range or invalid_parameter_value then
      raise exception 'bad_input' using errcode = 'P0001';
  end;
  if v_new.gross_cents is not null and v_new.gross_cents < 0 then
    raise exception 'bad_input' using errcode = 'P0001';
  end if;

  v_before := public.worktime_employee_month_snapshot(v_old);
  v_after := public.worktime_employee_month_snapshot(v_new);
  if v_before is not distinct from v_after then
    return;
  end if;
  perform public.worktime_assert_reason(p_org, v_month, p_reason);

  insert into public.worktime_employee_months
    (organization_id, employee_id, month, gross_cents, paid_on, note, added_manually)
  values
    (p_org, p_employee, v_month, v_new.gross_cents, v_new.paid_on, v_new.note, v_new.added_manually)
  on conflict (employee_id, month) do update
     set gross_cents = excluded.gross_cents,
         paid_on = excluded.paid_on,
         note = excluded.note,
         added_manually = excluded.added_manually;

  perform public.worktime_log(p_org, 'employee_month_set', gen_random_uuid(), p_employee, null, v_month,
                              v_before, v_after, null, p_reason);
end;
$$;

revoke all on function public.worktime_save_employee_month(uuid, uuid, date, jsonb, text) from public, anon;
grant execute on function public.worktime_save_employee_month(uuid, uuid, date, jsonb, text) to authenticated;

-- «Добавить сотрудника в месяц» (§ 6.1 спека 232). Тело 232; снимок без
-- written_total_minutes.
create or replace function public.worktime_add_to_month(p_org uuid, p_employee uuid, p_month date, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_old public.worktime_employee_months;
  v_before jsonb;
begin
  perform public.worktime_require(p_org, 'edit');
  perform public.worktime_assert_employee(p_org, p_employee);
  if v_month is null then
    raise exception 'bad_input' using errcode = 'P0001';
  end if;

  select * into v_old from public.worktime_employee_months
   where employee_id = p_employee and month = v_month
   for update;
  if v_old.added_manually then
    return;
  end if;
  perform public.worktime_assert_reason(p_org, v_month, p_reason);
  v_before := public.worktime_employee_month_snapshot(v_old);

  insert into public.worktime_employee_months (organization_id, employee_id, month, added_manually)
  values (p_org, p_employee, v_month, true)
  on conflict (employee_id, month) do update set added_manually = true;

  perform public.worktime_log(p_org, 'employee_month_set', gen_random_uuid(), p_employee, null, v_month,
    v_before,
    coalesce(v_before, jsonb_build_object('gross_cents', null, 'paid_on', null, 'note', null))
      || jsonb_build_object('added_manually', true),
    null, p_reason);
end;
$$;

revoke all on function public.worktime_add_to_month(uuid, uuid, date, text) from public, anon;
grant execute on function public.worktime_add_to_month(uuid, uuid, date, text) to authenticated;

-- ═══ 6. Выгрузка: отпечаток месяца (§ 3.8) ═════════════════════════════════
-- Пометка «выгружен»: exported_at и событие month_exported, в after — отпечаток,
-- посчитанный TS: {employee_id: {worked, absence, paid}} (минуты; absence и
-- paid — null, если «не посчитать»). Ключи — сотрудники состава месяца.
-- Провайдеру отказ: его отпечаток без больничных разошёлся бы с бухгалтерским.
drop function if exists public.worktime_mark_exported(uuid, date);
create or replace function public.worktime_mark_exported(p_org uuid, p_month date, p_snapshot jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_key text;
  v_val jsonb;
  v_emp uuid;
  v_members uuid[];
begin
  perform public.worktime_require(p_org, 'edit');
  if public.worktime_is_masked(p_org) then
    raise exception 'support_session_forbidden' using errcode = 'P0001';
  end if;
  if v_month is null or p_snapshot is null or jsonb_typeof(p_snapshot) <> 'object' then
    raise exception 'bad_input' using errcode = 'P0001';
  end if;

  v_members := array(select public.worktime_month_member_ids(p_org, v_month));
  for v_key, v_val in select key, value from jsonb_each(p_snapshot) loop
    begin
      v_emp := v_key::uuid;
    exception when invalid_text_representation then
      raise exception 'bad_input' using errcode = 'P0001';
    end;
    if not (v_emp = any (v_members))
       or jsonb_typeof(v_val) <> 'object'
       or exists (select 1 from jsonb_object_keys(v_val) k where k not in ('worked', 'absence', 'paid'))
       or coalesce(jsonb_typeof(v_val -> 'worked'), '') <> 'number'
       or coalesce(jsonb_typeof(v_val -> 'absence'), 'null') not in ('number', 'null')
       or coalesce(jsonb_typeof(v_val -> 'paid'), 'null') not in ('number', 'null') then
      raise exception 'bad_input' using errcode = 'P0001';
    end if;
  end loop;

  insert into public.worktime_months (organization_id, month, exported_at, exported_by)
  values (p_org, v_month, now(), public.verified_uid())
  on conflict (organization_id, month) do update
     set exported_at = excluded.exported_at, exported_by = excluded.exported_by;

  perform public.worktime_log(p_org, 'month_exported', gen_random_uuid(), null, null, v_month,
                              null, p_snapshot, null, null);
end;
$$;

revoke all on function public.worktime_mark_exported(uuid, date, jsonb) from public, anon;
grant execute on function public.worktime_mark_exported(uuid, date, jsonb) to authenticated;

-- ═══ 7. Чтение ═════════════════════════════════════════════════════════════

-- Общая сборка ответа. p_employee null — весь месяц, иначе один сотрудник.
-- Тело 232; дни — часы и код, без prev_days и written_total_minutes;
-- больничные провайдеру — kind 'hidden' (те же даты, без вида).
create or replace function public.worktime_payload(p_org uuid, p_month date, p_employee uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_end date := (date_trunc('month', p_month) + interval '1 month')::date;
  -- 6 прошлых месяцев: первого числа в идущем ещё нет записей, и окно M-AVG6 — 6 завершённых.
  v_hist_from date := (date_trunc('month', p_month) - interval '6 months')::date;
  v_masked boolean := public.worktime_is_masked(p_org);
  v_tz text;
  v_ids uuid[];
  v_m public.worktime_months;
  v_snapshot jsonb;
  v_changed boolean := false;
  v_changed_by_rate boolean := false;
  v_changed_ids jsonb := '[]'::jsonb;
  v_changed_months jsonb;
  v_employees jsonb;
  v_days jsonb;
  v_emonths jsonb;
  v_absences jsonb;
  v_history jsonb;
  v_terms jsonb;
  v_company uuid;
  v_foreign jsonb;
begin
  select coalesce(o.timezone, 'Europe/Berlin'), coalesce(o.parent_id, o.id)
    into v_tz, v_company
    from public.organizations o where o.id = p_org;
  if p_employee is null then
    v_ids := array(select public.worktime_month_member_ids(p_org, v_month));
  else
    v_ids := array[p_employee];
  end if;

  select * into v_m from public.worktime_months m where m.organization_id = p_org and m.month = v_month;
  if v_m.exported_at is not null then
    select e.after into v_snapshot
      from public.worktime_events e
     where e.organization_id = p_org and e.month = v_month and e.kind = 'month_exported'
     order by e.created_at desc, e.id desc
     limit 1;
    if p_employee is not null then
      select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) into v_snapshot
        from jsonb_each(coalesce(v_snapshot, '{}'::jsonb)) as x(k, v)
       where k = p_employee::text;
    end if;
    v_changed := public.worktime_month_changed(p_org, v_month, v_m.exported_at, p_employee);
    v_changed_by_rate := public.worktime_rate_changed(v_month, v_m.exported_at);
    select coalesce(jsonb_agg(distinct x.id), '[]'::jsonb) into v_changed_ids
      from (
        select e.employee_id as id
          from public.worktime_events e
         where e.organization_id = p_org and e.month = v_month
           and e.created_at > v_m.exported_at
           and e.kind not in ('month_exported', 'pay_terms_added', 'pay_terms_voided')
           and e.employee_id is not null
           and (p_employee is null or e.employee_id = p_employee)
        union
        select t from public.worktime_pay_terms_changed_ids(p_org, v_month, v_m.exported_at, p_employee) t
      ) x;
  end if;

  -- § 7.3 (232): переезд между локациями одной компании — отпечаток сотрудника
  -- из последней выгрузки месяца в любой локации компании.
  with last_per_emp as (
    select distinct on (k.key) k.key as emp_key, e.organization_id, k.value as print
      from public.worktime_events e
     cross join lateral jsonb_each(
       case when jsonb_typeof(e.after) = 'object' then e.after else '{}'::jsonb end) as k(key, value)
     where e.organization_id in (select public.company_org_ids(v_company))
       and e.month = v_month and e.kind = 'month_exported'
       and k.key = any (array(select x::text from unnest(v_ids) as x))
     order by k.key, e.created_at desc, e.id desc
  )
  select jsonb_object_agg(l.emp_key, l.print) into v_foreign
    from last_per_emp l
   where l.organization_id <> p_org;
  if v_foreign is not null then
    v_snapshot := coalesce(v_snapshot, '{}'::jsonb) || v_foreign;
    v_changed := true;
    select coalesce(jsonb_agg(distinct x.id), '[]'::jsonb) into v_changed_ids
      from (
        select value as id from jsonb_array_elements(v_changed_ids)
        union
        select to_jsonb(k) from jsonb_object_keys(v_foreign) as k
      ) x;
  end if;

  -- Провайдеру отпечаток только с отработанным: absence включает больничные, и по
  -- absence/paid время болезни вычислялось бы (решение 038).
  if v_masked and jsonb_typeof(v_snapshot) = 'object' then
    select coalesce(jsonb_object_agg(k, case when jsonb_typeof(v) = 'object'
                                             then jsonb_build_object('worked', v -> 'worked')
                                             else v end), '{}'::jsonb)
      into v_snapshot
      from jsonb_each(v_snapshot) as x(k, v);
  end if;

  select coalesce(jsonb_agg(m.month order by m.month), '[]'::jsonb) into v_changed_months
    from public.worktime_months m
   where m.organization_id = p_org and m.exported_at is not null
     and public.worktime_month_changed(p_org, m.month, m.exported_at, p_employee);

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', e.id,
           'full_name', e.full_name,
           'employee_code', e.employee_code,
           'employment_type', e.employment_type,
           'weekly_hours', e.weekly_hours,
           'start', coalesce(e.internship_started_on, e.employed_since),
           'end', coalesce(e.employed_until, (e.archived_at at time zone v_tz)::date),
           'tracking', coalesce(s.tracking, true),
           'tracking_reason', s.reason,
           'archived_at', e.archived_at,
           'added_manually', coalesce(em.added_manually, false))
         order by e.full_name, e.id), '[]'::jsonb)
    into v_employees
    from public.employees e
    left join public.worktime_employee_settings s on s.employee_id = e.id and s.organization_id = p_org
    left join public.worktime_employee_months em
      on em.employee_id = e.id and em.month = v_month and em.organization_id = p_org
   where e.id = any (v_ids) and e.organization_id = p_org;

  select coalesce(jsonb_agg(jsonb_build_object(
           'employee_id', d.employee_id,
           'work_date', d.work_date,
           'minutes', d.minutes,
           'code', case when v_masked and d.code = 'K' then 'X' else d.code end,
           'absent_minutes', d.absent_minutes,
           'source', d.source,
           'confirmed', d.confirmed,
           'edited', (select count(*) from public.worktime_events ev
                       where ev.organization_id = p_org and ev.month = v_month
                         and ev.employee_id = d.employee_id and ev.work_date = d.work_date
                         and ev.kind = 'day_set') > 1)
         order by d.employee_id, d.work_date), '[]'::jsonb)
    into v_days
    from public.worktime_days d
   where d.organization_id = p_org and d.employee_id = any (v_ids)
     and d.work_date >= v_month and d.work_date < v_end;

  select coalesce(jsonb_agg(jsonb_build_object(
           'employee_id', m.employee_id,
           'month', m.month,
           'gross_cents', case when v_masked then null else m.gross_cents end,
           'paid_on', m.paid_on,
           'note', m.note,
           'added_manually', m.added_manually)
         order by m.employee_id), '[]'::jsonb)
    into v_emonths
    from public.worktime_employee_months m
   where m.organization_id = p_org and m.employee_id = any (v_ids) and m.month = v_month;

  -- Отсутствия: одобренные отпуска и все больничные, только даты и вид — без
  -- диагноза и сканов. Провайдеру больничный приходит видом 'hidden': день
  -- закрыт («X»), а что это больничный — не сказано (решение 038).
  select coalesce(jsonb_agg(jsonb_build_object(
           'employee_id', x.employee_id, 'starts_on', x.starts_on, 'ends_on', x.ends_on, 'kind', x.kind)
         order by x.employee_id, x.starts_on), '[]'::jsonb)
    into v_absences
    from (
      select l.employee_id, l.starts_on, l.ends_on, l.leave_type::text as kind
        from public.leaves l
       where l.organization_id = p_org and l.employee_id = any (v_ids)
         and l.status = 'approved' and l.starts_on < v_end and l.ends_on >= v_month
      union all
      select s.employee_id, s.starts_on, s.ends_on,
             case when v_masked then 'hidden' else 'sick' end
        from public.sick_leaves s
       where s.organization_id = p_org and s.employee_id = any (v_ids)
         and s.starts_on < v_end and (s.ends_on is null or s.ends_on >= v_month)
    ) x;

  -- История для скользящего среднего (M-AVG6): 6 прошлых месяцев + текущий.
  -- Месяцы без записей и без отсутствий не отдаются. Неподтверждённый день
  -- шаблона на дате отсутствия не считается — как у worktime_confirm_days
  -- (он его сотрёт) и у экрана (виртуальный день поверх него).
  with agg as (
    select d.employee_id, date_trunc('month', d.work_date)::date as m,
           coalesce(sum(d.minutes), 0)::integer as worked, count(*)::integer as cnt
      from public.worktime_days d
     where d.organization_id = p_org and d.employee_id = any (v_ids)
       and d.work_date >= v_hist_from and d.work_date < v_end
       and not (not d.confirmed
                and (exists (select 1 from public.leaves l
                              where l.employee_id = d.employee_id and l.organization_id = p_org
                                and l.status = 'approved'
                                and l.starts_on <= d.work_date and l.ends_on >= d.work_date)
                     or exists (select 1 from public.sick_leaves s
                                 where s.employee_id = d.employee_id and s.organization_id = p_org
                                   and s.starts_on <= d.work_date
                                   and (s.ends_on >= d.work_date
                                        or (s.ends_on is null and s.starts_on = d.work_date)))))
     group by 1, 2
  ), abs_days as (
    select l.employee_id, g::date as dt
      from public.leaves l,
           generate_series(greatest(l.starts_on, v_hist_from), least(l.ends_on, v_end - 1), interval '1 day') g
     where l.organization_id = p_org and l.employee_id = any (v_ids)
       and l.status = 'approved' and l.starts_on < v_end and l.ends_on >= v_hist_from
    union
    select s.employee_id, g::date
      from public.sick_leaves s,
           -- Открытый больничный (без даты конца) — только его первый день (§ 2.5).
           generate_series(greatest(s.starts_on, v_hist_from), least(coalesce(s.ends_on, s.starts_on), v_end - 1),
                           interval '1 day') g
     where not v_masked and s.organization_id = p_org and s.employee_id = any (v_ids)
       and s.starts_on < v_end and coalesce(s.ends_on, s.starts_on) >= v_hist_from
    union
    select d.employee_id, d.work_date
      from public.worktime_days d
     where d.organization_id = p_org and d.employee_id = any (v_ids)
       and d.work_date >= v_hist_from and d.work_date < v_end
       and (d.code in ('U', 'UU') or (d.code = 'K' and not v_masked))
  ), abs as (
    select a.employee_id, date_trunc('month', a.dt)::date as m, array_agg(a.dt order by a.dt) as dates
      from abs_days a
     group by 1, 2
  ), keys as (
    select employee_id, m from agg
    union
    select employee_id, m from abs
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'employee_id', k.employee_id,
           'month', k.m,
           'worked_minutes', coalesce(a.worked, 0),
           'record_count', coalesce(a.cnt, 0),
           'absence_dates', coalesce(to_jsonb(b.dates), '[]'::jsonb))
         order by k.employee_id, k.m), '[]'::jsonb)
    into v_history
    from keys k
    left join agg a on a.employee_id = k.employee_id and a.m = k.m
    left join abs b on b.employee_id = k.employee_id and b.m = k.m;

  if not v_masked then
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', t.id, 'employee_id', t.employee_id, 'valid_from', t.valid_from, 'kind', t.kind,
             'amount_cents', t.amount_cents, 'created_at', t.created_at, 'voided_at', t.voided_at,
             'void_reason', t.void_reason)
           order by t.employee_id, t.valid_from, t.created_at), '[]'::jsonb)
      into v_terms
      from public.employee_pay_terms t
     where t.organization_id = p_org and t.employee_id = any (v_ids)
       and t.voided_at is null and t.valid_from < v_end;
  end if;

  return jsonb_build_object(
    'masked', v_masked,
    'exported_at', v_m.exported_at,
    'paid_on', v_m.paid_on,
    'export_snapshot', v_snapshot,
    'changed_after_export', v_changed,
    'changed_by_rate', v_changed_by_rate,
    'changed_employee_ids', v_changed_ids,
    'changed_months', v_changed_months,
    'employees', v_employees,
    'days', v_days,
    'employee_months', v_emonths,
    'absences', v_absences,
    'history', v_history,
    'pay_terms', v_terms);
end;
$$;

revoke all on function public.worktime_payload(uuid, date, uuid) from public, anon, authenticated;

-- Сотрудник за месяц: те же ключи по одному сотруднику плюс журнал месяца,
-- вся история ставок (с отменёнными), состав месяца для «следующий сотрудник»
-- и «следующий без часов». Тело 232; «без часов» (§ 3.3): нет сохранённых дней
-- в месяце И не так, что каждый рабочий день недели фирмы (без воскресений; без
-- суббот при неделе пн–пт; праздники не исключаются) в пределах занятости
-- [coalesce(internship_started_on, employed_since), coalesce(employed_until, дата
-- архива)] с 1-го числа по min(вчера в поясе фирмы, конец месяца) закрыт отсутствием (одобренный отпуск любого вида, больничный;
-- без ends_on — только starts_on). Месяц ещё не начался — только «нет дней».
create or replace function public.worktime_employee_month(p_org uuid, p_employee uuid, p_month date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_upto date;
  v_week text;
  v_tz text;
  v_masked boolean;
  v_journal jsonb;
  v_terms jsonb;
  v_members jsonb;
  v_without jsonb;
begin
  perform public.worktime_require(p_org, 'view');
  if v_month is null then
    raise exception 'bad_input' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.employees e where e.id = p_employee and e.organization_id = p_org) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  v_masked := public.worktime_is_masked(p_org);
  -- Неделя фирмы — как worktimeCalendar (load-server.ts): настройка компании
  -- (головной организации), иначе своя, иначе пн–пт.
  select least((now() at time zone coalesce(o.timezone, 'Europe/Berlin'))::date - 1,
               (v_month + interval '1 month')::date - 1),
         coalesce(h.vacation_week, o.vacation_week, 'mon_fri'),
         coalesce(o.timezone, 'Europe/Berlin')
    into v_upto, v_week, v_tz
    from public.organizations o
    left join public.organizations h on h.id = coalesce(o.parent_id, o.id)
   where o.id = p_org;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', ev.id,
           'kind', ev.kind,
           'work_date', ev.work_date,
           'before', case when v_masked then public.worktime_mask_json(ev.kind, ev.before) else ev.before end,
           'after', case when v_masked then public.worktime_mask_json(ev.kind, ev.after) else ev.after end,
           'source', ev.source,
           -- Провайдеру причина правки ставки, брутто или настройки учёта не
           -- отдаётся: в ней бывают суммы.
           'reason', case
             when v_masked and (ev.kind in ('pay_terms_added', 'pay_terms_voided', 'settings_set')
                                or (ev.kind = 'employee_month_set'
                                    and coalesce(ev.before -> 'gross_cents', 'null'::jsonb)
                                        is distinct from coalesce(ev.after -> 'gross_cents', 'null'::jsonb)))
               then null
             else ev.reason end,
           'actor_name', ev.actor_name,
           'batch_id', ev.batch_id,
           'created_at', ev.created_at)
         order by ev.created_at, ev.work_date nulls first, ev.id), '[]'::jsonb)
    into v_journal
    from public.worktime_events ev
   where ev.organization_id = p_org and ev.employee_id = p_employee and ev.month = v_month;

  if not v_masked then
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', t.id, 'employee_id', t.employee_id, 'valid_from', t.valid_from, 'kind', t.kind,
             'amount_cents', t.amount_cents, 'created_at', t.created_at, 'voided_at', t.voided_at,
             'void_reason', t.void_reason)
           order by t.valid_from, t.created_at), '[]'::jsonb)
      into v_terms
      from public.employee_pay_terms t
     where t.organization_id = p_org and t.employee_id = p_employee;
  end if;

  select coalesce(jsonb_agg(e.id order by e.full_name, e.id), '[]'::jsonb),
         coalesce(jsonb_agg(e.id order by e.full_name, e.id) filter (
           where not exists (select 1 from public.worktime_days d
                              where d.employee_id = e.id and d.organization_id = p_org
                                and d.work_date >= v_month
                                and d.work_date < (v_month + interval '1 month')::date)
             and not (v_upto >= v_month and not exists (
               -- Только дни занятости: принят после вчера — «без часов» он не бывает.
               select 1 from generate_series(
                               greatest(v_month, coalesce(e.internship_started_on, e.employed_since, v_month)),
                               least(v_upto, coalesce(e.employed_until, (e.archived_at at time zone v_tz)::date, v_upto)),
                               interval '1 day') g(dt)
                where extract(isodow from g.dt) <> 7
                  and (v_week = 'mon_sat' or extract(isodow from g.dt) <> 6)
                  and not exists (select 1 from public.leaves l
                                   where l.employee_id = e.id and l.organization_id = p_org
                                     and l.status = 'approved'
                                     and l.starts_on <= g.dt::date and l.ends_on >= g.dt::date)
                  and not exists (select 1 from public.sick_leaves s
                                   where s.employee_id = e.id and s.organization_id = p_org
                                     and s.starts_on <= g.dt::date
                                     and (s.ends_on >= g.dt::date
                                          or (s.ends_on is null and s.starts_on = g.dt::date)))))),
           '[]'::jsonb)
    into v_members, v_without
    from public.employees e
    left join public.worktime_employee_settings s on s.employee_id = e.id
   where e.id in (select public.worktime_month_member_ids(p_org, v_month))
     and coalesce(s.tracking, true);

  return public.worktime_payload(p_org, v_month, p_employee)
    || jsonb_build_object(
         'journal', v_journal,
         'pay_terms', v_terms,
         'member_ids', v_members,
         'member_ids_without_hours', v_without);
end;
$$;

revoke all on function public.worktime_employee_month(uuid, uuid, date) from public, anon;
grant execute on function public.worktime_employee_month(uuid, uuid, date) to authenticated;

commit;
