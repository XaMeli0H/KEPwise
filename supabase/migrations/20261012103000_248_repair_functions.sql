-- supabase/migrations/20261012103000_248_repair_functions.sql
-- 248. Мастерская: функции этапов ремонта и удержание статуса машины (модуль 'maintenance').
--
-- Зачем: 247 оставила клиенту на repairs, repair_parts, repair_stage_events и
-- repair_service_resets только чтение. Шаг ремонта трогает разом ремонт, статус машины,
-- журнал этапов, склад, пробег и регламент, а половину этих таблиц человек с одной
-- «Мастерской» (тем более мастер из другого депо) писать не может. Поэтому все переходы —
-- функции security definer с проверкой права внутри; они единственные писатели. Третья из
-- четырёх миграций (246–249) спека docs/superpowers/specs/2026-10-11-workshop-company-repairs-design.md.
--
-- Правила, общие для всех функций:
--   • «кто я» — public.verified_uid() (197): сессия aal1 при включённом факторе прав не
--     имеет. Нет пользователя — 'repair_no_access';
--   • строка ремонта берётся под замок (for update), затем право:
--     company_id in edit_company_ids('maintenance') — право в любой организации фирмы даёт
--     всю мастерскую фирмы. Режим поддержки платформы проходит так же, как в «Инвентаре»
--     (224/241): его пускают сами хелперы 116/143;
--   • несуществующий, невидимый и чужой ремонт, запчасть, машина — один отказ
--     'repair_no_access' (существование не раскрывается); позиция склада и пункт
--     регламента не своей фирмы или несуществующие — 'repair_cross_company';
--   • исключения: repair_create — ещё и fleet: edit в организации машины (решение 15);
--     repair_delete — ещё и автор своего пустого нового ремонта;
--   • отказы — raise exception '<код>' using errcode = 'P0001'; код и есть сообщение.
--
-- Статус машины (спек §3.7, решение 16) ведёт база: новый ремонт → «Сломана»
-- (out_of_service), в работе → «В ремонте» (in_maintenance), закрыт последний → статус
-- «до ремонта» (vehicle_status_before), а если он сам был «Сломана» / «В ремонте» — «На
-- базе». Пересчёт — одна служебная функция repair_sync_vehicle_status. Пока у машины есть
-- открытый ремонт вида 'repair', любой другой UPDATE vehicles.status (акт возврата, ручная
-- смена, форма, импорт, ассистент, служебный ключ) молча приводится к статусу по ремонтам
-- триггером vehicles_repair_status_hold; строка при этом обновляется, экраны объясняют
-- причину. Свою смену функция проводит под флагом транзакции kepwise.repair_rpc = 'on' и
-- возвращает прежнее значение сразу после UPDATE (образец 241: флаг, оставшийся до конца
-- транзакции, пропустил бы прямой UPDATE после вызова). Архивную машину (переданная в
-- связанную фирму — тоже архивная, 237) не трогают ни функция, ни триггер; завести или
-- вернуть из отмены ремонт на ней нельзя, этапы существующего меняются.
--
-- Решения сверх спека (нужны, чтобы спек исполнялся):
--   1. repairs.odometer_before / finished_odometer_before — «пол» пробега: значение, которое
--      на момент записи точки ремонта не держала ни одна живая точка журнала (импорт,
--      карточка). Страж 157 при аннулировании точки опускает пробег до максимума живых
--      точек — даже ниже значения из импорта (состояние «пробег выше журнала» 221 бережёт
--      намеренно), а если точка была единственной — не трогает вовсе. И то и другое при
--      «не та машина, пробег 250 000» оставляло бы машину с чужим числом. Поэтому после
--      аннулирования точки ремонта пробег = max(живые точки, пол), если его держала именно
--      она, и не меняется, если не она.
--   1а. Завершение пишет итоговый пробег в журнал (D1): finished_odometer выше текущего —
--      отдельная точка (repairs.finished_odometer_entry_id); шаг назад её аннулирует.
--   2. Точку пробега ремонта опознаём только по repairs.odometer_entry_id: источник
--      'repair' клиент с fleet/fuel: edit может вписать и сам.
--   3. Ремонт, по которому хоть раз прошло движение склада, не удаляется физически
--      ('repair_has_stock_history') — его отменяют. Так требует и внешний ключ 247.
--   4. Отмена доступна и записанной работе (kind = 'recorded', этап done): запчасти
--      возвращаются, пункты и счётчик откатываются, статус машины не трогается. Вернуть
--      из отмены можно только настоящий ремонт.
--   5. repair_update, repair_cancel и repair_delete возвращают тот же jsonb, что и
--      repair_set_stage: {"not_reverted": [...]}. Снятая галочка, отмена и удаление
--      записанной работы откатывают пункты так же, как шаг назад, и «пункт не откатился»
--      не должен пропадать молча.
--   6. Плохой ввод (пустая или слишком длинная суть / причина, неизвестная причина поломки,
--      число вне numeric(10,2) или отрицательное, битый uuid или дата, дата работы в
--      будущем, итоговый пробег ниже пробега ремонта, незнакомый ключ payload) —
--      'repair_invalid_payload'. Server actions проверяют это раньше; код — на случай
--      прямого вызова. Значения проверяются явно, общего перехвата ошибок нет.
--   7. Правка завершённого ремонта (repair_update) пишет в журнал этапов строку
--      done → done с reason = 'edited'.
--
-- Отвергнуто: писать статус машины из server action (право «Автопарка» у мастера из
-- другого депо отсутствует — UPDATE давал ноль строк без ошибки, F-R1 27.09). Отвергнуто:
-- запрещать смену статуса исключением — акт возврата обязан проводиться.
--
-- Повторный запуск безопасен: create or replace, drop trigger if exists, add column if not
-- exists. Данные не трогает.
-- Модуль доступа: 'maintenance' (создание и удаление своего пустого — ещё и 'fleet').

begin;

-- ── 0. Страж запуска ─────────────────────────────────────────────────────────
do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'repairs' and column_name = 'odometer_entry_id'
  ) then
    raise exception 'migration_248_needs_247'
      using detail = 'Сначала 247: у repairs ещё нет колонок этапов.';
  end if;
end $$;

-- ── 1. Пробег машины до точки ремонта ────────────────────────────────────────
alter table public.repairs
  add column if not exists odometer_before integer
    constraint repairs_odometer_before_check check (odometer_before is null or odometer_before >= 0);

comment on column public.repairs.odometer_before is
  'Пробег машины, который НЕ держала ни одна живая точка журнала, на момент записи точки ремонта (248): значение из импорта или с карточки. null — пробег тогда держал журнал. К нему (или к максимуму живых точек, что больше) пробег возвращается, когда точку ремонта аннулируют: страж 157 сам опустил бы его до максимума живых точек или не тронул бы вовсе.';

-- Точка пробега на завершении (решение контролёра D1): итоговый пробег выше текущего
-- пишется в журнал отдельной точкой; шаг назад из «Завершён» её аннулирует.
alter table public.repairs
  add column if not exists finished_odometer_entry_id uuid
    references public.vehicle_odometer_entries (id) on delete set null,
  add column if not exists finished_odometer_before integer
    constraint repairs_finished_odometer_before_check
    check (finished_odometer_before is null or finished_odometer_before >= 0);

-- Итоговый пробег прошлого завершения: шаг назад «Завершён → В работе» обнуляет
-- finished_odometer (ремонт снова открыт), а число нужно форме повторного завершения —
-- иначе она предлагала бы пробег НАЧАЛА ремонта, и он молча становился итоговым.
alter table public.repairs
  add column if not exists last_finished_odometer integer
    constraint repairs_last_finished_odometer_check
    check (last_finished_odometer is null or last_finished_odometer >= 0);

comment on column public.repairs.last_finished_odometer is
  'Итоговый пробег на момент последнего шага назад из «Завершён»: подсказка форме повторного завершения. На расчёты не влияет.';

comment on column public.repairs.finished_odometer_entry_id is
  'Точка пробега, записанная завершением ремонта (248): только когда итоговый пробег выше текущего пробега машины. Шаг назад из «Завершён» её аннулирует.';
comment on column public.repairs.finished_odometer_before is
  'То же, что odometer_before, но для точки завершения (finished_odometer_entry_id).';

create index if not exists repairs_finished_odometer_entry_idx
  on public.repairs (finished_odometer_entry_id) where finished_odometer_entry_id is not null;

-- ═══ 2. Служебные функции (клиенту не выданы) ════════════════════════════════
-- ПОРЯДОК ЗАМКОВ — один во всех функциях: машина → ремонт → запчасть → точки регламента.
-- Строку машины берут под замок первой (repair_lock / repair_create / repair_record_done),
-- до чтения её статуса и пробега и до точек регламента: два шага по разным ремонтам одной
-- машины идут строго по очереди и не встречаются на полпути.

-- ── 2.0. Разбор ввода ────────────────────────────────────────────────────────
-- Плохой ввод — код 'repair_invalid_payload', а не сырая ошибка базы. Каждое значение
-- проверяется явно (тип JSON, диапазон numeric(10,2), длина текста, вид даты и uuid);
-- общего «поймать всё» нет — настоящая ошибка базы должна остаться видна.
create or replace function public.repair_in_amount(p_value numeric)
returns numeric
language plpgsql
immutable
security definer
set search_path = public
as $$
begin
  if p_value is null then
    return null;
  end if;
  -- numeric(10,2): до 99 999 999,99. NaN больше любого числа — тоже сюда.
  if p_value < 0 or round(p_value, 2) >= 100000000 then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  return round(p_value, 2);
end;
$$;

create or replace function public.repair_in_text(p_value text, p_max integer)
returns text
language plpgsql
immutable
security definer
set search_path = public
as $$
declare
  v text := btrim(coalesce(p_value, ''));
begin
  if length(v) > p_max then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  return v;
end;
$$;

-- Ключи payload: объект и только знакомые ключи.
create or replace function public.repair_json_keys(p jsonb, p_allowed text[])
returns void
language plpgsql
immutable
security definer
set search_path = public
as $$
declare
  v_key text;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  for v_key in select jsonb_object_keys(p) loop
    if not (v_key = any (p_allowed)) then
      raise exception 'repair_invalid_payload' using errcode = 'P0001';
    end if;
  end loop;
end;
$$;

-- Число из payload: ключа нет или null — null.
create or replace function public.repair_json_number(p jsonb, p_key text)
returns numeric
language plpgsql
immutable
security definer
set search_path = public
as $$
begin
  if not (p ? p_key) or jsonb_typeof(p -> p_key) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p -> p_key) <> 'number' then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  return (p ->> p_key)::numeric;
end;
$$;

-- Пробег из payload: целое от 0 до предела integer.
create or replace function public.repair_json_odometer(p jsonb, p_key text)
returns integer
language plpgsql
immutable
security definer
set search_path = public
as $$
declare
  v numeric := public.repair_json_number(p, p_key);
begin
  if v is null then
    return null;
  end if;
  if v < 0 or v > 2147483647 or v <> trunc(v) then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  return v::integer;
end;
$$;

create or replace function public.repair_json_bool(p jsonb, p_key text)
returns boolean
language plpgsql
immutable
security definer
set search_path = public
as $$
begin
  if not (p ? p_key) or jsonb_typeof(p -> p_key) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p -> p_key) <> 'boolean' then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  return (p ->> p_key)::boolean;
end;
$$;

-- Текст из payload: ключа нет — null («не трогать»), null — пустая строка.
create or replace function public.repair_json_text(p jsonb, p_key text, p_max integer)
returns text
language plpgsql
immutable
security definer
set search_path = public
as $$
begin
  if not (p ? p_key) then
    return null;
  end if;
  if jsonb_typeof(p -> p_key) not in ('string', 'null') then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  return public.repair_in_text(p ->> p_key, p_max);
end;
$$;

-- Дата из payload: 'ГГГГ-ММ-ДД'; ключа нет, null или пустая строка — null.
create or replace function public.repair_json_date(p jsonb, p_key text)
returns date
language plpgsql
immutable
security definer
set search_path = public
as $$
declare
  v text;
begin
  if not (p ? p_key) or jsonb_typeof(p -> p_key) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p -> p_key) <> 'string' then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  v := p ->> p_key;
  if v = '' then
    return null;
  end if;
  if v !~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$' then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  -- Вид проверен выше; остаётся только «31 февраля» — ровно эта ошибка и ловится.
  begin
    return v::date;
  exception when datetime_field_overflow then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end;
end;
$$;

create or replace function public.repair_in_uuid(p_value text)
returns uuid
language plpgsql
immutable
security definer
set search_path = public
as $$
begin
  if p_value is null
     or p_value !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  return p_value::uuid;
end;
$$;

-- Сегодня в поясе организации (не UTC: в 00:30 по Берлину это уже сегодня).
create or replace function public.repair_today(p_org uuid)
returns date
language sql
stable
security definer
set search_path = public
as $$
  select (now() at time zone coalesce(
            (select nullif(o.timezone, '') from public.organizations o where o.id = p_org),
            'Europe/Berlin'))::date;
$$;

-- Статус машины по её открытым ремонтам вида 'repair'; null — открытых нет.
-- Не stable намеренно: вызывается сразу после смены этапа в той же транзакции.
create or replace function public.repair_open_status(p_vehicle uuid)
returns public.vehicle_status
language sql
security definer
set search_path = public
as $$
  select case when bool_or(r.status = 'in_progress')
              then 'in_maintenance'::public.vehicle_status
              else 'out_of_service'::public.vehicle_status end
    from public.repairs r
   where r.vehicle_id = p_vehicle
     and r.kind = 'repair'
     and r.status in ('new', 'in_progress')
  having count(*) > 0;
$$;

-- Статус «до ремонта» для ремонта, который (снова) становится открытым: у машины уже
-- есть другой открытый ремонт — берём его значение (иначе запомнили бы «Сломана»),
-- нет — нынешний статус машины.
create or replace function public.repair_status_before(p_vehicle uuid, p_except uuid)
returns public.vehicle_status
language sql
security definer
set search_path = public
as $$
  select coalesce(
    (select r.vehicle_status_before
       from public.repairs r
      where r.vehicle_id = p_vehicle
        and r.kind = 'repair'
        and r.status in ('new', 'in_progress')
        and r.vehicle_status_before is not null
        and (p_except is null or r.id <> p_except)
      order by r.recorded_at, r.id
      limit 1),
    (select v.status from public.vehicles v where v.id = p_vehicle));
$$;

-- Пересчёт статуса машины. p_before — статус «до» ремонта, закрытого этим вызовом
-- (завершение, отмена, удаление); null — вызов ничего не закрывал.
create or replace function public.repair_sync_vehicle_status(
  p_vehicle uuid, p_event_type text, p_before public.vehicle_status default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prev text := coalesce(current_setting('kepwise.repair_rpc', true), '');
  v_uid uuid := public.verified_uid();
  v public.vehicles;
  v_target public.vehicle_status;
begin
  if v_uid is null then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  select * into v from public.vehicles where id = p_vehicle for update;
  -- Архивная и переданная в связанную фирму: этапы меняются, статус — нет (спек §3.7).
  if v.id is null or v.is_archived then
    return;
  end if;
  v_target := public.repair_open_status(p_vehicle);
  if v_target is null then
    if p_before is null then
      return;
    end if;
    v_target := case when p_before in ('out_of_service', 'in_maintenance')
                     then 'at_base'::public.vehicle_status else p_before end;
  end if;
  if v_target = v.status then
    return;
  end if;
  perform set_config('kepwise.repair_rpc', 'on', true);
  update public.vehicles set status = v_target where id = p_vehicle;
  perform set_config('kepwise.repair_rpc', v_prev, true);
  insert into public.vehicle_status_events
    (organization_id, vehicle_id, previous_status, new_status, event_type, actor_id)
  values (v.organization_id, p_vehicle, v.status, v_target, p_event_type, v_uid);
end;
$$;

-- Замки ремонта в общем порядке: сначала машина, потом сам ремонт. Права не проверяет;
-- ремонта нет — возвращает пустую строку (id is null).
create or replace function public.repair_lock(p_repair uuid)
returns public.repairs
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.repairs;
  v_vehicle uuid;
begin
  if public.verified_uid() is null then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  select x.vehicle_id into v_vehicle from public.repairs x where x.id = p_repair;
  if v_vehicle is null then
    return r;
  end if;
  perform 1 from public.vehicles v where v.id = v_vehicle for update;
  -- Пока ждали машину, ремонт могли удалить — тогда строка придёт пустой.
  select * into r from public.repairs where id = p_repair for update;
  return r;
end;
$$;

-- Ремонт под запись: пользователь есть, машина и строка под замком, право мастерской по
-- фирме, машина ремонта — той же фирмы.
create or replace function public.repair_for_write(p_repair uuid)
returns public.repairs
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.repairs;
begin
  r := public.repair_lock(p_repair);
  if r.id is null
     or not (r.company_id in (select public.edit_company_ids('maintenance'))) then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  if not exists (
    select 1
      from public.vehicles v
      join public.organizations o on o.id = v.organization_id
     where v.id = r.vehicle_id and coalesce(o.parent_id, o.id) = r.company_id
  ) then
    raise exception 'repair_cross_company' using errcode = 'P0001';
  end if;
  return r;
end;
$$;

-- Строка журнала этапов.
create or replace function public.repair_log_stage(
  p_repair public.repairs, p_to text, p_reason text)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.repair_stage_events
    (company_id, vehicle_id, repair_id, from_stage, to_stage, reason, actor_id)
  values (p_repair.company_id, p_repair.vehicle_id, p_repair.id, p_repair.status, p_to,
          coalesce(p_reason, ''), public.verified_uid());
$$;

-- Точка пробега ремонта. Пишется только при пробеге строго выше текущего пробега машины
-- (см. repair_odometer_write); равный текущему и нулевой пробег точки не дают.
--
-- «Пол» пробега — значение, которое не держит ни одна живая точка журнала (импорт,
-- карточка; 221 такое состояние бережёт намеренно). Запоминается рядом с точкой ремонта:
-- нынешний пробег, если он выше максимума живых точек, либо пол, уже запомненный другой
-- живой точкой ремонта этой машины (иначе второй ремонт подряд его потерял бы).
create or replace function public.repair_odometer_floor(p_vehicle uuid, p_current integer)
returns integer
language sql
security definer
set search_path = public
as $$
  -- Живых точек нет вовсе — пол это сам пробег с карточки, даже 0 (машина без пробега и
  -- без журнала: после удаления ремонта она к нулю и возвращается). Живые точки есть и
  -- держат пробег — пола нет (null).
  select case
    when not exists (select 1 from public.vehicle_odometer_entries o
                      where o.vehicle_id = p_vehicle and o.voided_at is null)
      then coalesce(p_current, 0)
    else nullif(greatest(
      case when p_current > coalesce((select max(o.odometer) from public.vehicle_odometer_entries o
                                       where o.vehicle_id = p_vehicle and o.voided_at is null), 0)
           then p_current else 0 end,
      coalesce((select max(r.odometer_before)
                  from public.repairs r
                  join public.vehicle_odometer_entries e on e.id = r.odometer_entry_id
                 where r.vehicle_id = p_vehicle and e.voided_at is null), 0),
      coalesce((select max(r.finished_odometer_before)
                  from public.repairs r
                  join public.vehicle_odometer_entries e on e.id = r.finished_odometer_entry_id
                 where r.vehicle_id = p_vehicle and e.voided_at is null), 0)), 0)
  end;
$$;

-- p_final = false — точка создания (odometer_entry_id), true — точка завершения
-- (finished_odometer_entry_id). Машина к этому моменту уже под замком.
create or replace function public.repair_odometer_write(p_repair uuid, p_odometer integer, p_final boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_vehicle uuid;
  v_org uuid;
  v_current integer;
  v_floor integer;
  v_entry uuid;
begin
  select r.vehicle_id into v_vehicle from public.repairs r where r.id = p_repair;
  select v.organization_id, v.current_odometer into v_org, v_current
    from public.vehicles v where v.id = v_vehicle for update;
  -- Точка пишется, ТОЛЬКО когда ремонт приносит новое, более высокое показание. Пробег,
  -- равный текущему, — это число с карточки, а не снятое с прибора (диспетчер сообщил о
  -- поломке, кузовной ремонт записал работу): точка «сегодня, тот же пробег» утверждала
  -- бы, что машина стояла, и сдвигала бы километры и расход между периодами. Пробег
  -- остаётся в самом ремонте; odometer_entry_id — null, аннулировать потом нечего.
  if p_odometer is null or p_odometer <= v_current then
    return;
  end if;
  v_floor := public.repair_odometer_floor(v_vehicle, v_current);
  insert into public.vehicle_odometer_entries (organization_id, vehicle_id, odometer, recorded_by, source)
  values (v_org, v_vehicle, p_odometer, public.verified_uid(), 'repair')
  returning id into v_entry;
  if p_final then
    update public.repairs
       set finished_odometer_entry_id = v_entry, finished_odometer_before = v_floor where id = p_repair;
  else
    update public.repairs set odometer_entry_id = v_entry, odometer_before = v_floor where id = p_repair;
  end if;
end;
$$;

-- Аннулирование точки пробега ремонта. Точка — только та, на которую ссылается ремонт.
-- Пробег машины после этого: если его держала именно эта точка — максимум из живых точек
-- и запомненного «пола» (страж 157 опустил бы его до максимума живых точек, даже ниже
-- значения из импорта, а при единственной точке не тронул бы вовсе); если не она — пробег
-- остаётся каким был.
create or replace function public.repair_odometer_void(p_repair uuid, p_reason text, p_final boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_vehicle uuid;
  v_entry uuid;
  v_floor integer;
  v_current integer;
  v_live integer;
  v_target integer;
  e public.vehicle_odometer_entries;
begin
  select r.vehicle_id,
         case when p_final then r.finished_odometer_entry_id else r.odometer_entry_id end,
         case when p_final then r.finished_odometer_before else r.odometer_before end
    into v_vehicle, v_entry, v_floor
    from public.repairs r where r.id = p_repair;
  if v_entry is null then
    return;
  end if;
  select v.current_odometer into v_current from public.vehicles v where v.id = v_vehicle for update;
  select * into e from public.vehicle_odometer_entries where id = v_entry for update;
  if e.id is null or e.voided_at is not null then
    return;
  end if;
  update public.vehicle_odometer_entries
     set voided_at = now(), voided_by = public.verified_uid(), void_reason = p_reason
   where id = e.id;
  select max(o.odometer) into v_live
    from public.vehicle_odometer_entries o
   where o.vehicle_id = v_vehicle and o.voided_at is null;
  -- Ни живых точек, ни пола (журнал держал пробег, когда ремонт писал точку, а потом те
  -- точки аннулировали руками): вернуть нечем — пробег не трогаем, как и страж 157 при
  -- аннулировании единственной точки. Ноль сюда не пишется никогда; пол 0 бывает только
  -- у машины, у которой до ремонта не было ни пробега, ни журнала.
  v_target := case when v_current <> e.odometer or (v_live is null and v_floor is null)
                   then v_current
                   else greatest(coalesce(v_live, 0), coalesce(v_floor, 0)) end;
  update public.vehicles
     set current_odometer = v_target
   where id = v_vehicle and current_odometer is distinct from v_target;
end;
$$;

-- Запчасть со склада: строка + расход со ссылкой на неё. Минус не запрещён (решение 7).
-- Цена — последний приход позиции с ценой (возвраты из ремонтов приходом не считаются).
create or replace function public.repair_part_put_stock(p_repair uuid, p_item uuid, p_quantity numeric)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.repairs;
  i public.workshop_items;
  v_qty numeric := public.repair_in_amount(p_quantity);
  v_price numeric;
  v_part uuid;
begin
  select * into r from public.repairs where id = p_repair;
  if v_qty is null or v_qty <= 0 then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  select * into i from public.workshop_items where id = p_item and company_id = r.company_id;
  if i.id is null then
    raise exception 'repair_cross_company' using errcode = 'P0001';
  end if;
  select m.unit_price into v_price
    from public.workshop_movements m
   where m.company_id = r.company_id and m.item_id = i.id
     and m.kind = 'in' and m.unit_price is not null and m.repair_part_id is null
   order by m.occurred_on desc, m.created_at desc, m.id
   limit 1;
  insert into public.repair_parts
    (organization_id, repair_id, source, item_id, name, part_number, quantity, unit,
     unit_price, price_known, created_by)
  values (r.organization_id, r.id, 'stock', i.id, i.name, i.part_number, v_qty, i.unit,
          coalesce(v_price, 0), v_price is not null, public.verified_uid())
  returning id into v_part;
  insert into public.workshop_movements
    (company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by, repair_part_id)
  values (r.company_id, i.id, 'out', v_qty, v_price,
          case when r.status = 'done' then r.occurred_on else public.repair_today(r.organization_id) end,
          public.verified_uid(), v_part);
  return v_part;
end;
$$;

-- Разовая покупка: склад не трогает. Цена не названа — «цена неизвестна».
create or replace function public.repair_part_put_one_off(
  p_repair uuid, p_name text, p_quantity numeric, p_unit public.workshop_item_unit,
  p_unit_price numeric, p_supplier text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.repairs;
  v_qty numeric := public.repair_in_amount(p_quantity);
  v_price numeric := public.repair_in_amount(p_unit_price);
  v_name text := public.repair_in_text(p_name, 200);
  v_supplier text := public.repair_in_text(p_supplier, 200);
  v_part uuid;
begin
  select * into r from public.repairs where id = p_repair;
  if v_qty is null or v_qty <= 0 or v_name = '' then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  insert into public.repair_parts
    (organization_id, repair_id, source, name, supplier, quantity, unit, unit_price, price_known, created_by)
  values (r.organization_id, r.id, 'one_off', v_name, v_supplier, v_qty,
          coalesce(p_unit, 'pcs'), coalesce(v_price, 0), v_price is not null,
          public.verified_uid())
  returning id into v_part;
  return v_part;
end;
$$;

-- Убрать запчасть: складская возвращается встречным приходом; строка остаётся с отметкой.
create or replace function public.repair_part_take_back(p_part uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.repair_parts;
begin
  select * into p from public.repair_parts where id = p_part for update;
  if p.id is null or p.removed_at is not null then
    return;
  end if;
  if p.source = 'stock' then
    insert into public.workshop_movements
      (company_id, item_id, kind, quantity, unit_price, occurred_on, recorded_by, repair_part_id)
    values (p.company_id, p.item_id, 'in', p.quantity,
            case when p.price_known then p.unit_price end,
            public.repair_today(p.organization_id), public.verified_uid(), p.id);
  end if;
  update public.repair_parts set removed_at = now(), removed_by = public.verified_uid() where id = p.id;
end;
$$;

-- Список uuid из payload: ключа нет — null («не трогать»), [] — пустой набор.
create or replace function public.repair_payload_ids(p jsonb, p_key text)
returns uuid[]
language plpgsql
immutable
security definer
set search_path = public
as $$
declare
  v uuid[];
begin
  if not (p ? p_key) then
    return null;
  end if;
  if jsonb_typeof(p -> p_key) = 'null' then
    return '{}'::uuid[];
  end if;
  if jsonb_typeof(p -> p_key) <> 'array'
     or exists (select 1 from jsonb_array_elements(p -> p_key) x where jsonb_typeof(x) <> 'string') then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  select coalesce(array_agg(distinct public.repair_in_uuid(x)), '{}'::uuid[]) into v
    from jsonb_array_elements_text(p -> p_key) x;
  return v;
end;
$$;

-- Поля завершённого ремонта из payload: пишется только то, что в payload есть. Дата работы
-- в будущем (по поясу организации машины) не принимается.
create or replace function public.repair_done_fields_apply(p_repair uuid, p jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid;
  v_on date := public.repair_json_date(p, 'occurred_on');
  v_labor numeric := public.repair_in_amount(public.repair_json_number(p, 'labor_cost'));
  v_external boolean := public.repair_json_bool(p, 'is_external');
  v_service text := public.repair_json_text(p, 'service_name', 200);
  v_invoice text := public.repair_json_text(p, 'invoice_number', 100);
  v_warranty boolean := public.repair_json_bool(p, 'under_warranty');
  v_until date := public.repair_json_date(p, 'work_warranty_until');
  v_comment text := public.repair_json_text(p, 'comment', 2000);
begin
  select r.organization_id into v_org from public.repairs r where r.id = p_repair;
  if v_on > public.repair_today(v_org) then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  update public.repairs set
    occurred_on = coalesce(v_on, occurred_on),
    labor_cost = case when p ? 'labor_cost' then coalesce(v_labor, 0) else labor_cost end,
    is_external = case when p ? 'is_external' then coalesce(v_external, false) else is_external end,
    service_name = coalesce(v_service, service_name),
    invoice_number = coalesce(v_invoice, invoice_number),
    under_warranty = case when p ? 'under_warranty' then coalesce(v_warranty, false) else under_warranty end,
    work_warranty_until = case when p ? 'work_warranty_until' then v_until else work_warranty_until end,
    comment = coalesce(v_comment, comment)
  where id = p_repair;
end;
$$;

-- Сброс пунктов регламента: снимок точки «до» + точка = (пробег, дата, этот ремонт).
-- Пункт, уже сброшенный этим ремонтом, пропускается (снимок остаётся первым).
create or replace function public.repair_resets_apply(p_repair uuid, p_items uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.repairs;
  v_item uuid;
  pt public.vehicle_service_points;
  v_snapshot jsonb;
begin
  if p_items is null then
    return;
  end if;
  select * into r from public.repairs where id = p_repair;
  foreach v_item in array p_items loop
    if not exists (select 1 from public.service_plan_items i
                    where i.id = v_item and i.company_id = r.company_id) then
      raise exception 'repair_cross_company' using errcode = 'P0001';
    end if;
    continue when exists (
      select 1 from public.repair_service_resets s
       where s.repair_id = r.id and s.item_id = v_item and s.reverted_at is null);
    select * into pt from public.vehicle_service_points
     where vehicle_id = r.vehicle_id and item_id = v_item for update;
    if found then
      v_snapshot := jsonb_build_object(
        'existed', true, 'last_done_odometer', pt.last_done_odometer, 'last_done_on', pt.last_done_on,
        'set_by_repair_id', pt.set_by_repair_id, 'skipped_at', pt.skipped_at, 'skip_reason', pt.skip_reason);
    else
      v_snapshot := jsonb_build_object(
        'existed', false, 'last_done_odometer', null, 'last_done_on', null,
        'set_by_repair_id', null, 'skipped_at', null, 'skip_reason', '');
    end if;
    insert into public.repair_service_resets (company_id, repair_id, item_id, vehicle_id, point_before)
    values (r.company_id, r.id, v_item, r.vehicle_id, v_snapshot);
    insert into public.vehicle_service_points
      (company_id, vehicle_id, item_id, last_done_odometer, last_done_on, set_by_repair_id, skipped_at, skip_reason)
    values (r.company_id, r.vehicle_id, v_item, r.finished_odometer, r.occurred_on, r.id, null, '')
    on conflict (vehicle_id, item_id) do update
      set last_done_odometer = excluded.last_done_odometer,
          last_done_on = excluded.last_done_on,
          set_by_repair_id = excluded.set_by_repair_id,
          skipped_at = null,
          skip_reason = '';
  end loop;
end;
$$;

-- Дата работы завершённого ремонта изменилась: точки, которые всё ещё стоят от него,
-- едут за ней.
create or replace function public.repair_resets_refresh(p_repair uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.vehicle_service_points pt
     set last_done_odometer = r.finished_odometer, last_done_on = r.occurred_on
    from public.repairs r
   where r.id = p_repair
     and pt.vehicle_id = r.vehicle_id
     and pt.set_by_repair_id = r.id
     and (pt.last_done_odometer is distinct from r.finished_odometer
          or pt.last_done_on is distinct from r.occurred_on)
     and exists (select 1 from public.repair_service_resets s
                  where s.repair_id = r.id and s.item_id = pt.item_id and s.reverted_at is null);
$$;

-- Откат сбросов (p_items null — все живые). Точка возвращается к снимку, только если она
-- всё ещё стоит от этого ремонта; иначе пункт уходит в ответ: [{item_id, title, why}],
-- why = 'moved_by_other' (сдвинул другой ремонт или ручная правка) | 'point_missing'.
-- Строка сброса закрывается (reverted_at) в любом случае: ремонт на пункт больше не претендует.
create or replace function public.repair_resets_revert(p_repair uuid, p_items uuid[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.repairs;
  s record;
  pt public.vehicle_service_points;
  v_prev uuid;
  v_out jsonb := '[]'::jsonb;
begin
  select * into r from public.repairs where id = p_repair;
  for s in
    select x.id, x.item_id, x.point_before, i.title
      from public.repair_service_resets x
      join public.service_plan_items i on i.id = x.item_id
     where x.repair_id = r.id and x.reverted_at is null
       and (p_items is null or x.item_id = any (p_items))
     order by x.applied_at, x.id
  loop
    select * into pt from public.vehicle_service_points
     where vehicle_id = r.vehicle_id and item_id = s.item_id for update;
    if not found then
      v_out := v_out || jsonb_build_object('item_id', s.item_id, 'title', s.title, 'why', 'point_missing');
    elsif pt.set_by_repair_id is distinct from r.id then
      v_out := v_out || jsonb_build_object('item_id', s.item_id, 'title', s.title, 'why', 'moved_by_other');
    elsif not coalesce((s.point_before ->> 'existed')::boolean, false) then
      delete from public.vehicle_service_points
       where vehicle_id = r.vehicle_id and item_id = s.item_id;
    else
      -- Ссылка снимка на прежний ремонт возвращается, только если тот всё ещё держит
      -- этот пункт живым сбросом; иначе точка остаётся «ничьей».
      v_prev := nullif(s.point_before ->> 'set_by_repair_id', '')::uuid;
      if v_prev is not null and (v_prev = r.id or not exists (
           select 1 from public.repair_service_resets o
            where o.repair_id = v_prev and o.item_id = s.item_id and o.reverted_at is null)) then
        v_prev := null;
      end if;
      update public.vehicle_service_points
         set last_done_odometer = (s.point_before ->> 'last_done_odometer')::integer,
             last_done_on = (s.point_before ->> 'last_done_on')::date,
             set_by_repair_id = v_prev,
             skipped_at = (s.point_before ->> 'skipped_at')::timestamptz,
             skip_reason = coalesce(s.point_before ->> 'skip_reason', '')
       where vehicle_id = r.vehicle_id and item_id = s.item_id;
    end if;
    update public.repair_service_resets set reverted_at = now() where id = s.id;
  end loop;
  return v_out;
end;
$$;

-- «Общее ТО»: счётчик последнего ТО машины = пробег ремонта; прежнее значение — в ремонте.
create or replace function public.repair_counter_apply(p_repair uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.repairs;
  v_last integer;
begin
  select * into r from public.repairs where id = p_repair;
  if r.counter_before is not null or r.finished_odometer is null then
    return;
  end if;
  select v.last_service_odometer into v_last from public.vehicles v where v.id = r.vehicle_id for update;
  update public.repairs set counter_before = v_last where id = r.id;
  update public.vehicles set last_service_odometer = r.finished_odometer where id = r.vehicle_id;
end;
$$;

-- Откат «Общего ТО»: только если счётчик с тех пор не меняли; иначе — в ответ
-- [{item_id: null, title: '', why: 'counter_changed'}].
create or replace function public.repair_counter_revert(p_repair uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.repairs;
  v_last integer;
  v_out jsonb := '[]'::jsonb;
begin
  select * into r from public.repairs where id = p_repair;
  if r.counter_before is null then
    return v_out;
  end if;
  select v.last_service_odometer into v_last from public.vehicles v where v.id = r.vehicle_id for update;
  if v_last is not distinct from r.finished_odometer then
    update public.vehicles set last_service_odometer = r.counter_before where id = r.vehicle_id;
  else
    v_out := v_out || jsonb_build_object('item_id', null, 'title', '', 'why', 'counter_changed');
  end if;
  update public.repairs set counter_before = null where id = r.id;
  return v_out;
end;
$$;

-- ═══ 3. Удержание статуса машины ═════════════════════════════════════════════
-- security definer: диспетчер с одним «Автопарком» таблицу repairs не читает, а триггер
-- обязан видеть открытые ремонты.
create or replace function public.vehicles_repair_status_hold()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_target public.vehicle_status;
begin
  if coalesce(current_setting('kepwise.repair_rpc', true), '') = 'on' then
    return new;
  end if;
  if new.is_archived then
    return new;
  end if;
  v_target := public.repair_open_status(new.id);
  if v_target is not null then
    new.status := v_target;
  end if;
  return new;
end;
$$;

comment on function public.vehicles_repair_status_hold() is
  'Удержание статуса (248, спек §3.7): пока у неархивной машины есть открытый ремонт вида repair, любой UPDATE vehicles.status молча приводится к статусу по ремонтам; свою смену функции ремонта проводят под флагом kepwise.repair_rpc.';

drop trigger if exists vehicles_repair_status_hold on public.vehicles;
create trigger vehicles_repair_status_hold
before update of status on public.vehicles
for each row execute function public.vehicles_repair_status_hold();

-- ═══ 4. Создание ═════════════════════════════════════════════════════════════
-- Новый ремонт: maintenance: edit по фирме ИЛИ fleet: edit в организации машины.
create or replace function public.repair_create(
  p_vehicle uuid, p_odometer integer, p_description text, p_cause text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.verified_uid();
  v public.vehicles;
  v_company uuid;
  v_description text;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  select * into v from public.vehicles where id = p_vehicle for update;
  select coalesce(o.parent_id, o.id) into v_company from public.organizations o where o.id = v.organization_id;
  if v.id is null or not (
       v_company in (select public.edit_company_ids('maintenance'))
       or v.organization_id in (select public.edit_org_ids('fleet'))) then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  if v.is_archived then
    raise exception 'repair_vehicle_archived' using errcode = 'P0001';
  end if;
  v_description := public.repair_in_text(p_description, 2000);
  if v_description = '' or p_cause is null or p_cause not in ('breakdown', 'accident')
     or p_odometer is null or p_odometer < 0 then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  if p_odometer < v.current_odometer then
    raise exception 'repair_odometer_below_current' using errcode = 'P0001';
  end if;

  insert into public.repairs
    (organization_id, vehicle_id, occurred_on, description, odometer, recorded_by,
     status, kind, cause, vehicle_status_before)
  values (v.organization_id, v.id, public.repair_today(v.organization_id), v_description, p_odometer, v_uid,
          'new', 'repair', p_cause, public.repair_status_before(v.id, null))
  returning id into v_id;
  perform public.repair_odometer_write(v_id, p_odometer, false);
  insert into public.repair_stage_events (company_id, vehicle_id, repair_id, from_stage, to_stage, actor_id)
  values (v_company, v.id, v_id, null, 'new', v_uid);
  perform public.repair_sync_vehicle_status(v.id, p_cause, null);
  return v_id;
end;
$$;

-- «Записать выполненную работу»: запись сразу завершена; статус машины и события статуса
-- не трогает; точку пробега пишет, только если пробег строго выше текущего.
-- payload: occurred_on, odometer, description, labor_cost, is_external, service_name,
-- invoice_number, under_warranty, work_warranty_until, reset_counter, reset_item_ids,
-- parts [{source: 'stock', item_id, quantity} | {source: 'one_off', name, quantity,
-- unit?, unit_price?, supplier?}], comment.
create or replace function public.repair_record_done(p_vehicle uuid, p_payload jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.verified_uid();
  p jsonb := coalesce(p_payload, '{}'::jsonb);
  v public.vehicles;
  v_company uuid;
  v_description text;
  v_odometer integer;
  v_on date;
  v_reset boolean;
  v_unit text;
  v_part jsonb;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  select * into v from public.vehicles where id = p_vehicle for update;
  select coalesce(o.parent_id, o.id) into v_company from public.organizations o where o.id = v.organization_id;
  if v.id is null or not (v_company in (select public.edit_company_ids('maintenance'))) then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  if v.is_archived then
    raise exception 'repair_vehicle_archived' using errcode = 'P0001';
  end if;
  perform public.repair_json_keys(p, array['occurred_on', 'odometer', 'description', 'labor_cost', 'is_external',
    'service_name', 'invoice_number', 'under_warranty', 'work_warranty_until', 'reset_counter',
    'reset_item_ids', 'parts', 'comment']);
  if p ? 'parts' and jsonb_typeof(p -> 'parts') not in ('array', 'null') then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  v_description := coalesce(public.repair_json_text(p, 'description', 2000), '');
  v_odometer := public.repair_json_odometer(p, 'odometer');
  v_on := coalesce(public.repair_json_date(p, 'occurred_on'), public.repair_today(v.organization_id));
  v_reset := coalesce(public.repair_json_bool(p, 'reset_counter'), false);
  if v_description = '' or v_odometer is null or v_on > public.repair_today(v.organization_id) then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;

  insert into public.repairs
    (organization_id, vehicle_id, occurred_on, description, odometer, recorded_by,
     status, kind, finished_at, finished_odometer)
  values (v.organization_id, v.id, v_on, v_description, v_odometer, v_uid,
          'done', 'recorded', now(), v_odometer)
  returning id into v_id;
  perform public.repair_done_fields_apply(v_id, p - 'occurred_on');
  -- Точка — только при пробеге строго выше текущего (правило в repair_odometer_write).
  perform public.repair_odometer_write(v_id, v_odometer, false);

  if jsonb_typeof(p -> 'parts') = 'array' then
    for v_part in select * from jsonb_array_elements(p -> 'parts') loop
      perform public.repair_json_keys(
        v_part, array['source', 'item_id', 'name', 'quantity', 'unit', 'unit_price', 'supplier']);
      if v_part ->> 'source' = 'stock' then
        perform public.repair_part_put_stock(
          v_id, public.repair_in_uuid(v_part ->> 'item_id'), public.repair_json_number(v_part, 'quantity'));
      elsif v_part ->> 'source' = 'one_off' then
        v_unit := coalesce(public.repair_json_text(v_part, 'unit', 20), '');
        if v_unit = '' then
          v_unit := 'pcs';
        end if;
        if not (v_unit = any (enum_range(null::public.workshop_item_unit)::text[])) then
          raise exception 'repair_invalid_payload' using errcode = 'P0001';
        end if;
        -- Цена не названа — «цена неизвестна» (как в repair_add_one_off_part), а не «0 €».
        perform public.repair_part_put_one_off(
          v_id, public.repair_json_text(v_part, 'name', 200), public.repair_json_number(v_part, 'quantity'),
          v_unit::public.workshop_item_unit, public.repair_json_number(v_part, 'unit_price'),
          public.repair_json_text(v_part, 'supplier', 200));
      else
        raise exception 'repair_invalid_payload' using errcode = 'P0001';
      end if;
    end loop;
  end if;

  perform public.repair_resets_apply(v_id, public.repair_payload_ids(p, 'reset_item_ids'));
  if v_reset then
    perform public.repair_counter_apply(v_id);
  end if;
  insert into public.repair_stage_events (company_id, vehicle_id, repair_id, from_stage, to_stage, actor_id)
  values (v_company, v.id, v_id, null, 'done', v_uid);
  return v_id;
end;
$$;

-- ═══ 5. Правка ═══════════════════════════════════════════════════════════════
-- Новый ремонт (kind = 'repair'): description, odometer, cause. Смена пробега: старая точка
-- аннулируется, пишется новая; «не ниже текущего» считается уже без собственной точки.
-- Завершённый (оба вида): description, occurred_on, labor_cost, is_external, service_name,
-- invoice_number, under_warranty, work_warranty_until, reset_counter, reset_item_ids
-- (полный желаемый набор: добавленные сбрасываются, снятые откатываются), comment.
-- Ключ другого этапа — 'repair_wrong_stage', незнакомый — 'repair_invalid_payload'.
create or replace function public.repair_update(p_repair uuid, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.repairs;
  p jsonb := coalesce(p_payload, '{}'::jsonb);
  v_new_keys constant text[] := array['description', 'odometer', 'cause'];
  v_done_keys constant text[] := array['description', 'occurred_on', 'labor_cost', 'is_external', 'service_name',
    'invoice_number', 'under_warranty', 'work_warranty_until', 'reset_counter', 'reset_item_ids', 'comment'];
  v_key text;
  v_description text;
  v_cause text;
  v_odometer integer;
  v_current integer;
  v_ids uuid[];
  v_drop uuid[];
  v_reset boolean;
  v_not jsonb := '[]'::jsonb;
begin
  r := public.repair_for_write(p_repair);
  if jsonb_typeof(p) <> 'object' then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  if not (r.status = 'done' or (r.status = 'new' and r.kind = 'repair')) then
    raise exception 'repair_wrong_stage' using errcode = 'P0001';
  end if;
  for v_key in select jsonb_object_keys(p) loop
    if not (v_key = any (v_new_keys) or v_key = any (v_done_keys)) then
      raise exception 'repair_invalid_payload' using errcode = 'P0001';
    end if;
    if (r.status = 'new' and not v_key = any (v_new_keys))
       or (r.status = 'done' and not v_key = any (v_done_keys)) then
      raise exception 'repair_wrong_stage' using errcode = 'P0001';
    end if;
  end loop;

  if p ? 'description' then
    v_description := coalesce(public.repair_json_text(p, 'description', 2000), '');
    if v_description = '' then
      raise exception 'repair_invalid_payload' using errcode = 'P0001';
    end if;
    update public.repairs set description = v_description where id = r.id;
  end if;

  if r.status = 'new' then
    if p ? 'cause' then
      v_cause := public.repair_json_text(p, 'cause', 20);
      if v_cause not in ('breakdown', 'accident') then
        raise exception 'repair_invalid_payload' using errcode = 'P0001';
      end if;
      update public.repairs set cause = v_cause where id = r.id;
    end if;
    if p ? 'odometer' then
      v_odometer := public.repair_json_odometer(p, 'odometer');
      if v_odometer is null then
        raise exception 'repair_invalid_payload' using errcode = 'P0001';
      end if;
      if v_odometer is distinct from r.odometer then
        -- Аннулирование возвращает пробег машины к значению «без этого ремонта» (журнал
        -- или «пол»), и «не ниже текущего» сверяется уже с ним.
        perform public.repair_odometer_void(r.id, 'repair corrected', false);
        select v.current_odometer into v_current from public.vehicles v where v.id = r.vehicle_id;
        if v_odometer < v_current then
          raise exception 'repair_odometer_below_current' using errcode = 'P0001';
        end if;
        update public.repairs
           set odometer = v_odometer, odometer_entry_id = null, odometer_before = null
         where id = r.id;
        perform public.repair_odometer_write(r.id, v_odometer, false);
      end if;
    end if;
  else
    v_reset := public.repair_json_bool(p, 'reset_counter');
    v_ids := public.repair_payload_ids(p, 'reset_item_ids');
    perform public.repair_done_fields_apply(r.id, p);
    if v_ids is not null then
      select coalesce(array_agg(s.item_id), '{}'::uuid[]) into v_drop
        from public.repair_service_resets s
       where s.repair_id = r.id and s.reverted_at is null and not (s.item_id = any (v_ids));
      if cardinality(v_drop) > 0 then
        v_not := v_not || public.repair_resets_revert(r.id, v_drop);
      end if;
    end if;
    -- Дата могла измениться: сначала подтянуть уже стоящие точки, потом ставить новые.
    perform public.repair_resets_refresh(r.id);
    perform public.repair_resets_apply(r.id, v_ids);
    if p ? 'reset_counter' then
      if coalesce(v_reset, false) then
        perform public.repair_counter_apply(r.id);
      else
        v_not := v_not || public.repair_counter_revert(r.id);
      end if;
    end if;
    -- Правка завершённого ремонта оставляет след в журнале этапов.
    if p <> '{}'::jsonb then
      perform public.repair_log_stage(r, 'done', 'edited');
    end if;
  end if;
  return jsonb_build_object('not_reverted', v_not);
end;
$$;

-- ═══ 6. Этапы ════════════════════════════════════════════════════════════════
-- new ⇄ in_progress ⇄ done, по одному шагу. payload читается только на завершении:
-- поля завершённого ремонта (как в repair_update, кроме description) + finished_odometer.
-- Ответ: {"not_reverted": [{"item_id", "title", "why"}]} — пункты, которые шаг назад из
-- «Завершён» не откатил.
create or replace function public.repair_set_stage(
  p_repair uuid, p_stage public.repair_stage, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.repairs;
  p jsonb := coalesce(p_payload, '{}'::jsonb);
  v_finished integer;
  v_reset boolean;
  v_not jsonb := '[]'::jsonb;
begin
  r := public.repair_for_write(p_repair);
  if r.kind = 'recorded' then
    raise exception 'repair_recorded_no_step_back' using errcode = 'P0001';
  end if;
  -- Сначала переход, потом ввод: форма завершения всегда шлёт payload, и повторный клик
  -- или ремонт, который коллега уже завершил / вернул назад, обязан получить «не тот
  -- этап», а не «плохой ввод».
  if p_stage is null or not (
       (r.status = 'new' and p_stage = 'in_progress')
       or (r.status = 'in_progress' and p_stage in ('new', 'done'))
       or (r.status = 'done' and p_stage = 'in_progress')) then
    raise exception 'repair_wrong_stage' using errcode = 'P0001';
  end if;
  -- На архивной (и переданной в связанную фирму) машине ремонт движется только к
  -- закрытию: вперёд, отмена, удаление. Шаг назад снова открыл бы ремонт, статус машины
  -- при этом не меняется (архив), а после разархивации или возврата из связанной фирмы
  -- триггер удержания молча оживил бы карточку как «в ремонте».
  if (p_stage = 'new' or (r.status = 'done' and p_stage = 'in_progress'))
     and exists (select 1 from public.vehicles v where v.id = r.vehicle_id and v.is_archived) then
    raise exception 'repair_vehicle_archived' using errcode = 'P0001';
  end if;
  -- Незнакомый ключ — отказ, как в repair_update; вне завершения payload обязан быть пуст.
  if r.status = 'in_progress' and p_stage = 'done' then
    perform public.repair_json_keys(p, array['occurred_on', 'labor_cost', 'is_external', 'service_name',
      'invoice_number', 'under_warranty', 'work_warranty_until', 'reset_counter', 'reset_item_ids',
      'comment', 'finished_odometer']);
  else
    perform public.repair_json_keys(p, array[]::text[]);
  end if;

  if r.status = 'new' and p_stage = 'in_progress' then
    update public.repairs set status = 'in_progress', started_at = now() where id = r.id;
    perform public.repair_log_stage(r, 'in_progress', '');
    perform public.repair_sync_vehicle_status(r.vehicle_id, 'repair_started', null);

  elsif r.status = 'in_progress' and p_stage = 'new' then
    update public.repairs set status = 'new', started_at = null where id = r.id;
    perform public.repair_log_stage(r, 'new', '');
    perform public.repair_sync_vehicle_status(r.vehicle_id, 'repair_stage_back', null);

  elsif r.status = 'in_progress' and p_stage = 'done' then
    v_finished := coalesce(public.repair_json_odometer(p, 'finished_odometer'), r.odometer, 0);
    v_reset := coalesce(public.repair_json_bool(p, 'reset_counter'), false);
    -- Итоговый пробег ниже пробега самого ремонта — ошибка ввода.
    if v_finished < coalesce(r.odometer, 0) then
      raise exception 'repair_invalid_payload' using errcode = 'P0001';
    end if;
    update public.repairs
       set status = 'done', finished_at = now(), finished_odometer = v_finished,
           occurred_on = public.repair_today(r.organization_id)
     where id = r.id;
    perform public.repair_done_fields_apply(r.id, p);
    -- Итоговый пробег выше текущего — в журнал пробега (D1); машина уже под замком.
    if v_finished > (select v.current_odometer from public.vehicles v where v.id = r.vehicle_id) then
      perform public.repair_odometer_write(r.id, v_finished, true);
    end if;
    perform public.repair_resets_apply(r.id, public.repair_payload_ids(p, 'reset_item_ids'));
    if v_reset then
      perform public.repair_counter_apply(r.id);
    end if;
    perform public.repair_log_stage(r, 'done', '');
    perform public.repair_sync_vehicle_status(
      r.vehicle_id, 'repaired', coalesce(r.vehicle_status_before, 'at_base'));

  elsif r.status = 'done' and p_stage = 'in_progress' then
    v_not := public.repair_resets_revert(r.id, null) || public.repair_counter_revert(r.id);
    perform public.repair_odometer_void(r.id, 'repair reopened', true);
    update public.repairs
       set status = 'in_progress', finished_at = null,
           last_finished_odometer = coalesce(finished_odometer, last_finished_odometer),
           finished_odometer = null,
           finished_odometer_entry_id = null, finished_odometer_before = null,
           vehicle_status_before = public.repair_status_before(r.vehicle_id, r.id)
     where id = r.id;
    perform public.repair_log_stage(r, 'in_progress', '');
    perform public.repair_sync_vehicle_status(r.vehicle_id, 'repair_reopened', null);

  else
    raise exception 'repair_wrong_stage' using errcode = 'P0001';
  end if;
  return jsonb_build_object('not_reverted', v_not);
end;
$$;

-- Отмена с причиной: настоящий ремонт — новый или в работе; записанная работа — завершённая.
-- Складские запчасти возвращаются встречными приходами и помечаются убранными (разовые
-- остаются: покупка состоялась), пункты и счётчик записанной работы откатываются, точка
-- пробега аннулируется, статус машины пересчитывается (только у настоящего ремонта).
create or replace function public.repair_cancel(p_repair uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.repairs;
  v_reason text;
  v_part uuid;
  v_not jsonb := '[]'::jsonb;
begin
  r := public.repair_for_write(p_repair);
  v_reason := public.repair_in_text(p_reason, 500);
  if not ((r.kind = 'repair' and r.status in ('new', 'in_progress'))
          or (r.kind = 'recorded' and r.status = 'done')) then
    raise exception 'repair_wrong_stage' using errcode = 'P0001';
  end if;
  if v_reason = '' then
    raise exception 'repair_reason_required' using errcode = 'P0001';
  end if;
  for v_part in
    select rp.id from public.repair_parts rp
     where rp.repair_id = r.id and rp.source = 'stock' and rp.removed_at is null
     order by rp.created_at, rp.id
  loop
    perform public.repair_part_take_back(v_part);
  end loop;
  if r.status = 'done' then
    v_not := public.repair_resets_revert(r.id, null) || public.repair_counter_revert(r.id);
  end if;
  -- Сначала точка завершения (она позже и выше), потом точка создания.
  perform public.repair_odometer_void(r.id, 'repair cancelled', true);
  perform public.repair_odometer_void(r.id, 'repair cancelled', false);
  update public.repairs
     set status = 'cancelled', cancelled_at = now(), cancel_reason = v_reason
   where id = r.id;
  perform public.repair_log_stage(r, 'cancelled', v_reason);
  if r.kind = 'repair' then
    perform public.repair_sync_vehicle_status(
      r.vehicle_id, 'repair_cancelled', coalesce(r.vehicle_status_before, 'at_base'));
  end if;
  return jsonb_build_object('not_reverted', v_not);
end;
$$;

-- Вернуть из отмены: только настоящий ремонт; он снова новый, машина снова «Сломана».
-- Запчасти не восстанавливаются. Точка пробега пишется заново, если пробег ремонта строго
-- выше нынешнего пробега машины (иначе пробег остаётся только в самом ремонте).
create or replace function public.repair_restore(p_repair uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.repairs;
  v public.vehicles;
begin
  r := public.repair_for_write(p_repair);
  if r.kind <> 'repair' or r.status <> 'cancelled' then
    raise exception 'repair_wrong_stage' using errcode = 'P0001';
  end if;
  select * into v from public.vehicles where id = r.vehicle_id for update;
  if v.is_archived then
    raise exception 'repair_vehicle_archived' using errcode = 'P0001';
  end if;
  update public.repairs
     set status = 'new', cancelled_at = null, cancel_reason = '', started_at = null,
         odometer_entry_id = null, odometer_before = null,
         vehicle_status_before = public.repair_status_before(r.vehicle_id, r.id)
   where id = r.id;
  perform public.repair_odometer_write(r.id, r.odometer, false);
  perform public.repair_log_stage(r, 'new', '');
  perform public.repair_sync_vehicle_status(r.vehicle_id, r.cause, null);
end;
$$;

-- Удаление: новый ремонт без живых запчастей (мастерская или автор — даже без права на
-- мастерскую, но с fleet: edit в организации машины) или записанная работа (мастерская).
-- Ремонт с историей движений склада не удаляется никогда — его отменяют.
create or replace function public.repair_delete(p_repair uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.verified_uid();
  r public.repairs;
  v_org uuid;
  v_maintenance boolean;
  v_not jsonb := '[]'::jsonb;
begin
  r := public.repair_lock(p_repair);
  select v.organization_id into v_org from public.vehicles v where v.id = r.vehicle_id;
  v_maintenance := r.id is not null
    and r.company_id in (select public.edit_company_ids('maintenance'));
  -- Не мастерская: ремонт виден только тому, у кого есть «Автопарк» в организации машины.
  if r.id is null or v_org is null or not (
       v_maintenance
       or (v_org in (select public.member_org_ids()) and v_org in (select public.module_org_ids('fleet')))) then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  if not v_maintenance
     and not (r.recorded_by = v_uid and r.kind = 'repair'
              and v_org in (select public.edit_org_ids('fleet'))) then
    raise exception 'repair_not_author' using errcode = 'P0001';
  end if;
  if r.kind = 'repair' and r.status <> 'new' then
    raise exception 'repair_wrong_stage' using errcode = 'P0001';
  end if;
  if r.kind = 'repair' and exists (
       select 1 from public.repair_parts rp where rp.repair_id = r.id and rp.removed_at is null) then
    raise exception 'repair_not_empty' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.repair_parts rp where rp.repair_id = r.id and rp.source = 'stock') then
    raise exception 'repair_has_stock_history' using errcode = 'P0001';
  end if;

  if r.status = 'done' then
    v_not := public.repair_resets_revert(r.id, null) || public.repair_counter_revert(r.id);
  end if;
  perform public.repair_odometer_void(r.id, 'repair deleted', true);
  perform public.repair_odometer_void(r.id, 'repair deleted', false);
  perform public.repair_log_stage(r, 'deleted', '');
  delete from public.repairs where id = r.id;
  if r.kind = 'repair' then
    perform public.repair_sync_vehicle_status(
      r.vehicle_id, 'repair_deleted', coalesce(r.vehicle_status_before, 'at_base'));
  end if;
  return jsonb_build_object('not_reverted', v_not);
end;
$$;

-- ═══ 7. Запчасти ═════════════════════════════════════════════════════════════
-- Добавлять можно в ремонт в работе и в завершённый (в т.ч. записанную работу).
create or replace function public.repair_add_stock_part(p_repair uuid, p_item uuid, p_quantity numeric)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.repairs;
begin
  r := public.repair_for_write(p_repair);
  if r.status not in ('in_progress', 'done') then
    raise exception 'repair_wrong_stage' using errcode = 'P0001';
  end if;
  return public.repair_part_put_stock(r.id, p_item, p_quantity);
end;
$$;

create or replace function public.repair_add_one_off_part(
  p_repair uuid, p_name text, p_quantity numeric, p_unit public.workshop_item_unit,
  p_unit_price numeric, p_supplier text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.repairs;
begin
  r := public.repair_for_write(p_repair);
  if r.status not in ('in_progress', 'done') then
    raise exception 'repair_wrong_stage' using errcode = 'P0001';
  end if;
  return public.repair_part_put_one_off(r.id, p_name, p_quantity, p_unit, p_unit_price, p_supplier);
end;
$$;

-- Убрать запчасть — на любом этапе, кроме отменённого (у нового ремонта, вернувшегося из
-- работы, запчасти надо уметь убрать, иначе его не удалить).
create or replace function public.repair_remove_part(p_part uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.repairs;
  v_repair uuid;
  v_removed timestamptz;
begin
  select rp.repair_id into v_repair from public.repair_parts rp where rp.id = p_part;
  -- Замок — сначала на ремонт, потом на запчасть (порядок один во всех функциях).
  r := public.repair_for_write(v_repair);
  select rp.removed_at into v_removed
    from public.repair_parts rp where rp.id = p_part and rp.repair_id = r.id for update;
  if not found then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  if v_removed is not null then
    raise exception 'repair_part_removed' using errcode = 'P0001';
  end if;
  if r.status = 'cancelled' then
    raise exception 'repair_wrong_stage' using errcode = 'P0001';
  end if;
  perform public.repair_part_take_back(p_part);
end;
$$;

-- Цена запчасти, чья цена была неизвестна, — один раз.
create or replace function public.repair_set_part_price(p_part uuid, p_unit_price numeric)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.repairs;
  v_repair uuid;
  p public.repair_parts;
begin
  select rp.repair_id into v_repair from public.repair_parts rp where rp.id = p_part;
  r := public.repair_for_write(v_repair);
  select * into p from public.repair_parts rp where rp.id = p_part and rp.repair_id = r.id for update;
  if p.id is null then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  if p.removed_at is not null then
    raise exception 'repair_part_removed' using errcode = 'P0001';
  end if;
  if p.price_known then
    raise exception 'repair_price_already_known' using errcode = 'P0001';
  end if;
  if r.status = 'cancelled' then
    raise exception 'repair_wrong_stage' using errcode = 'P0001';
  end if;
  if p_unit_price is null then
    raise exception 'repair_invalid_payload' using errcode = 'P0001';
  end if;
  update public.repair_parts
     set unit_price = public.repair_in_amount(p_unit_price), price_known = true
   where id = p.id;
end;
$$;

-- ═══ 8. Чтение для тех, кому таблицы не читаются ═════════════════════════════
-- Нет права — пустой ответ, а не отказ: карточку машины открывает и человек с одним
-- «Топливом», ему блок просто не показывается.
--
-- Открытые ремонты машины (блок «Открытый ремонт»): «Автопарк» в организации машины или
-- «Мастерская» фирмы. can_delete повторяет правило repair_delete.
create or replace function public.vehicle_open_repairs(p_vehicle uuid)
returns table (
  id uuid, description text, status public.repair_stage, created_by_name text,
  recorded_at timestamptz, is_mine boolean, can_delete boolean)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_uid uuid := public.verified_uid();
  v_org uuid;
  v_company uuid;
  v_fleet boolean;
  v_maintenance boolean;
  v_can_edit boolean;
  v_author_can boolean;
begin
  if v_uid is null then
    return;
  end if;
  select v.organization_id, coalesce(o.parent_id, o.id) into v_org, v_company
    from public.vehicles v
    join public.organizations o on o.id = v.organization_id
   where v.id = p_vehicle;
  if v_org is null then
    return;
  end if;
  v_fleet := v_org in (select public.member_org_ids()) and v_org in (select public.module_org_ids('fleet'));
  v_maintenance := v_company in (select public.module_company_ids('maintenance'));
  if not (v_fleet or v_maintenance) then
    return;
  end if;
  v_can_edit := v_company in (select public.edit_company_ids('maintenance'));
  v_author_can := v_org in (select public.edit_org_ids('fleet'));
  return query
    select r.id, r.description, r.status,
           coalesce((select nullif(btrim(pr.full_name), '') from public.profiles pr where pr.id = r.recorded_by), ''),
           r.recorded_at,
           r.recorded_by = v_uid,
           (r.status = 'new'
            and not exists (select 1 from public.repair_parts rp
                             where rp.repair_id = r.id and (rp.removed_at is null or rp.source = 'stock'))
            and (v_can_edit or (r.recorded_by = v_uid and v_author_can)))
      from public.repairs r
     where r.vehicle_id = p_vehicle
       and r.company_id = v_company
       and r.kind = 'repair'
       and r.status in ('new', 'in_progress')
     order by r.recorded_at, r.id;
end;
$$;

-- Ремонты машины строками истории: дата работы, суть, этап, вид. Доступ тот же.
create or replace function public.vehicle_repair_history(p_vehicle uuid)
returns table (id uuid, occurred_on date, description text, status public.repair_stage, kind text)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_org uuid;
  v_company uuid;
begin
  if public.verified_uid() is null then
    return;
  end if;
  select v.organization_id, coalesce(o.parent_id, o.id) into v_org, v_company
    from public.vehicles v
    join public.organizations o on o.id = v.organization_id
   where v.id = p_vehicle;
  if v_org is null or not (
       (v_org in (select public.member_org_ids()) and v_org in (select public.module_org_ids('fleet')))
       or v_company in (select public.module_company_ids('maintenance'))) then
    return;
  end if;
  return query
    select r.id, r.occurred_on, r.description, r.status, r.kind
      from public.repairs r
     where r.vehicle_id = p_vehicle and r.company_id = v_company
     order by r.occurred_on desc, r.recorded_at desc, r.id;
end;
$$;

-- Машины фирмы для мастерской: мастер из другого депо таблицу vehicles не читает (политика
-- 116 требует членства в организации машины), а форма нового ремонта выбирает машину
-- именно отсюда. Отдаёт все машины фирмы, на которые ремонт завести можно (не архивные;
-- переданная в связанную фирму — тоже архивная, 237), плюс архивные, у которых есть хотя
-- бы один ремонт: список ремонтов обязан их подписать (is_archived = true, в выборе машины
-- их прячет экран). Только «Мастерская» фирмы (чтение).
drop function if exists public.workshop_repair_vehicles(uuid);
create function public.workshop_repair_vehicles(p_company uuid)
returns table (
  vehicle_id uuid, plate text, make text, model text, year integer, organization_id uuid,
  location_label text, current_odometer integer, status public.vehicle_status,
  is_archived boolean)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if public.verified_uid() is null
     or p_company is null
     or not (p_company in (select public.module_company_ids('maintenance'))) then
    return;
  end if;
  return query
    select v.id, v.plate_number, v.make, v.model, v.year, v.organization_id,
           coalesce(nullif(btrim(o.location_name), ''), o.name),
           v.current_odometer, v.status, v.is_archived
      from public.vehicles v
      join public.organizations o on o.id = v.organization_id
     where coalesce(o.parent_id, o.id) = p_company
       and (not v.is_archived
            or exists (select 1 from public.repairs r
                        where r.vehicle_id = v.id and r.company_id = p_company))
     order by v.plate_number, v.id;
end;
$$;

-- ═══ 9. Права ════════════════════════════════════════════════════════════════
-- Служебные — никому из клиентских ролей.
revoke all on function public.repair_today(uuid) from public, anon, authenticated;
revoke all on function public.repair_open_status(uuid) from public, anon, authenticated;
revoke all on function public.repair_status_before(uuid, uuid) from public, anon, authenticated;
revoke all on function public.repair_sync_vehicle_status(uuid, text, public.vehicle_status) from public, anon, authenticated;
revoke all on function public.repair_for_write(uuid) from public, anon, authenticated;
revoke all on function public.repair_log_stage(public.repairs, text, text) from public, anon, authenticated;
revoke all on function public.repair_odometer_write(uuid, integer, boolean) from public, anon, authenticated;
revoke all on function public.repair_odometer_void(uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.repair_odometer_floor(uuid, integer) from public, anon, authenticated;
revoke all on function public.repair_lock(uuid) from public, anon, authenticated;
revoke all on function public.repair_in_amount(numeric) from public, anon, authenticated;
revoke all on function public.repair_in_text(text, integer) from public, anon, authenticated;
revoke all on function public.repair_in_uuid(text) from public, anon, authenticated;
revoke all on function public.repair_json_keys(jsonb, text[]) from public, anon, authenticated;
revoke all on function public.repair_json_number(jsonb, text) from public, anon, authenticated;
revoke all on function public.repair_json_odometer(jsonb, text) from public, anon, authenticated;
revoke all on function public.repair_json_bool(jsonb, text) from public, anon, authenticated;
revoke all on function public.repair_json_text(jsonb, text, integer) from public, anon, authenticated;
revoke all on function public.repair_json_date(jsonb, text) from public, anon, authenticated;
revoke all on function public.repair_part_put_stock(uuid, uuid, numeric) from public, anon, authenticated;
revoke all on function public.repair_part_put_one_off(uuid, text, numeric, public.workshop_item_unit, numeric, text) from public, anon, authenticated;
revoke all on function public.repair_part_take_back(uuid) from public, anon, authenticated;
revoke all on function public.repair_payload_ids(jsonb, text) from public, anon, authenticated;
revoke all on function public.repair_done_fields_apply(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.repair_resets_apply(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.repair_resets_refresh(uuid) from public, anon, authenticated;
revoke all on function public.repair_resets_revert(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.repair_counter_apply(uuid) from public, anon, authenticated;
revoke all on function public.repair_counter_revert(uuid) from public, anon, authenticated;
revoke all on function public.vehicles_repair_status_hold() from public, anon, authenticated;

-- Клиентские — только вошедшему пользователю.
revoke all on function public.repair_create(uuid, integer, text, text) from public, anon, authenticated;
grant execute on function public.repair_create(uuid, integer, text, text) to authenticated;
revoke all on function public.repair_record_done(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.repair_record_done(uuid, jsonb) to authenticated;
revoke all on function public.repair_update(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.repair_update(uuid, jsonb) to authenticated;
revoke all on function public.repair_set_stage(uuid, public.repair_stage, jsonb) from public, anon, authenticated;
grant execute on function public.repair_set_stage(uuid, public.repair_stage, jsonb) to authenticated;
revoke all on function public.repair_cancel(uuid, text) from public, anon, authenticated;
grant execute on function public.repair_cancel(uuid, text) to authenticated;
revoke all on function public.repair_restore(uuid) from public, anon, authenticated;
grant execute on function public.repair_restore(uuid) to authenticated;
revoke all on function public.repair_delete(uuid) from public, anon, authenticated;
grant execute on function public.repair_delete(uuid) to authenticated;
revoke all on function public.repair_add_stock_part(uuid, uuid, numeric) from public, anon, authenticated;
grant execute on function public.repair_add_stock_part(uuid, uuid, numeric) to authenticated;
revoke all on function public.repair_add_one_off_part(uuid, text, numeric, public.workshop_item_unit, numeric, text) from public, anon, authenticated;
grant execute on function public.repair_add_one_off_part(uuid, text, numeric, public.workshop_item_unit, numeric, text) to authenticated;
revoke all on function public.repair_remove_part(uuid) from public, anon, authenticated;
grant execute on function public.repair_remove_part(uuid) to authenticated;
revoke all on function public.repair_set_part_price(uuid, numeric) from public, anon, authenticated;
grant execute on function public.repair_set_part_price(uuid, numeric) to authenticated;
revoke all on function public.vehicle_open_repairs(uuid) from public, anon, authenticated;
grant execute on function public.vehicle_open_repairs(uuid) to authenticated;
revoke all on function public.vehicle_repair_history(uuid) from public, anon, authenticated;
grant execute on function public.vehicle_repair_history(uuid) to authenticated;
revoke all on function public.workshop_repair_vehicles(uuid) from public, anon, authenticated;
grant execute on function public.workshop_repair_vehicles(uuid) to authenticated;

-- ═══ 10. Новый флаг — в список ассистента ════════════════════════════════════
-- ai.run_query (239) сверяет до и после запроса явный список настроек, на которых
-- держатся права и стражи; правило 239: «новый флаг kepwise.* в базе — добавь его в
-- v_watch» (сторож src/lib/qa/ai-run-query-escape.test.ts). Тело — из 239 дословно,
-- в v_watch добавлен 'kepwise.repair_rpc'. Сигнатура, владелец и права прежние.
create or replace function ai.run_query(p_sql text, p_org uuid, p_limit int default 200)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ai, public, pg_temp
as $$
declare
  v_sql text;
  v_probe text;
  v_out jsonb;
  v_before text;
  v_after text;
  -- 239: настройки, на которых держатся права и стражи. Новый флаг — сюда.
  v_watch constant text[] := array[
    'request.jwt.claims', 'request.jwt.claim', 'request.jwt.claim.sub', 'request.jwt.claim.role',
    'request.jwt.claim.aal', 'role',
    'kepwise.ai_org', 'kepwise.chat_erase', 'kepwise.chat_events_purge', 'kepwise.company_transfer',
    'kepwise.fuel_station_merge', 'kepwise.inventory_count_id', 'kepwise.inventory_move_into_count',
    'kepwise.inventory_restore', 'kepwise.inventory_rpc', 'kepwise.invoice_rollback', 'kepwise.move',
    'kepwise.org_delete', 'kepwise.pay_erase', 'kepwise.renumber', 'kepwise.repair_rpc', 'kepwise.sick_leave_delete',
    'kepwise.worktime_purge'
  ];
begin
  if not ai.member_of(p_org) then
    raise exception 'not_a_member' using errcode = '42501';
  end if;

  -- Хвостовая точка с запятой у модели допустима, но ломает обёртку подзапросом.
  v_sql := regexp_replace(coalesce(p_sql, ''), '\s*;\s*$', '');
  -- Текст для проверок: без кавычек, иначе `"net".wake()` проходит мимо всего.
  v_probe := replace(v_sql, '"', '');

  if v_probe !~* '^\s*(select|with)\s' then
    raise exception 'not_select' using errcode = '42501';
  end if;
  if v_probe ~ ';' then
    raise exception 'multiple_statements' using errcode = '42501';
  end if;
  if length(v_sql) > 4000 then
    raise exception 'too_long' using errcode = '42501';
  end if;

  if v_probe ~* '(set_config|\mset\M|\minto\M|\mcopy\M|\mcall\M|\mdo\M|\mtable\M|\mmerge\M|\mtruncate\M|\mgrant\M|\mrevoke\M|\minsert\M|\mupdate\M|\mdelete\M|\mdrop\M|\malter\M|\mcreate\M|pg_|information_schema|dblink|net\.|http_|\\)' then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;

  -- 239: шаблоны `\*\/` и `-{2}` записаны так нарочно: SQL Editor Supabase режет
  -- строку по двойному дефису и концу блочного комментария даже внутри кавычек, и
  -- функция приходила в облако битой.
  -- 239: юникод-экранирование имён и строк (`U&"…"`, `U&'…'`, `UESCAPE`) прячет
  -- от фильтра любое слово; функции, исполняющие SQL из строки, прячут его в
  -- конкатенации; большие объекты читают файлы сервера.
  if v_probe ~* '(\mu&|uescape|_to_xml|to_xmlschema|\mts_stat\M|\mts_rewrite\M|\mlo_|current_setting|/\*|\*\/|-{2})' then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;

  if not ai.qualified_names_ok(v_sql) then
    raise exception 'unknown_relation' using errcode = '42501';
  end if;

  perform set_config('kepwise.ai_org', p_org::text, true);
  -- Тяжёлый разрез не должен занимать общую базу дольше, чем человек готов ждать.
  perform set_config('statement_timeout', '4s', true);

  -- 239: снимок настроек, которыми держатся права (кто я, фирма запроса, флаги
  -- стражей), — до выполнения; сверка — после. `current_setting(…, true)` не
  -- создаёт незаданную переменную, ложных срабатываний нет.
  select current_user || '|' || session_user || '|' ||
         string_agg(w || '=' || coalesce(current_setting(w, true), '<unset>'), ';' order by w)
    into v_before
    from unnest(v_watch) as w;

  execute format(
    'select coalesce(jsonb_agg(t), ''[]''::jsonb) from (select * from (%s) q limit %s) t',
    v_sql,
    greatest(1, least(coalesce(p_limit, 200), 1000))
  ) into v_out;

  select current_user || '|' || session_user || '|' ||
         string_agg(w || '=' || coalesce(current_setting(w, true), '<unset>'), ';' order by w)
    into v_after
    from unnest(v_watch) as w;

  if v_after is distinct from v_before then
    raise exception 'query_changed_settings' using errcode = '42501';
  end if;

  return v_out;
end;
$$;

alter function ai.run_query(text, uuid, int) owner to ai_reader;
revoke all on function ai.run_query(text, uuid, int) from public, anon, authenticated;
grant execute on function ai.run_query(text, uuid, int) to authenticated;

commit;
