-- 217. «Использование машин» (Fahrzeugeinsatz): ручные отметки дня E/W/S.
--
-- Зачем: бумажный лист клиента «Schlüsselübergabeprotokoll für Dienstfahrzeuge»
-- (заказ владельца 03.10) — по каждой машине на каждый рабочий день код
-- E (Einsatz), W (Werkstatt), S (Standby). Код дня приложение считает само:
-- KEPgeo-пробег ≥ 5 км → статус «в ремонте/не на ходу» → план туров → S
-- (спек docs/superpowers/specs/2026-10-03-headcount-fleet-use-reports-design.md,
-- раздел B и «Решения после прогулки» 4–9). Диспетчер знает больше машины:
-- «стояла, но была в резерве на замену», «уехала в мастерскую без смены статуса» —
-- поэтому ручная отметка перекрывает автоматику.
--
-- Решение:
--   • журнал append-only: новая строка перекрывает старую, «вернуть автоматику» —
--     строка с code = null. Правок и удалений нет ни у кого (права отозваны,
--     политик нет): лист уходит заказчику и в бухгалтерию, и кто когда поменял
--     день — часть документа (HGB 10 лет, как vehicle_status_events);
--   • действующая отметка дня — последняя по (created_at, id); читается по
--     vehicle_id, а не по организации: при переезде машины в другое депо
--     (move_vehicle_to_location) строки остаются в прежней локации, и экран
--     читает их сервисным ключом после гарда fleet/scheduling/«Отчёты» —
--     история дня не пропадает и move_vehicle_to_location не переписываем;
--   • организация строки — локация той же КОМПАНИИ, что и машина (триггер):
--     иначе член двух фирм мог бы записать отметку чужой машине своей фирмы;
--   • день — не дальше сегодняшнего + 31 (в поясе фирмы): отметить завтрашний
--     ремонт можно, «весь следующий год» — опечатка;
--   • запись — право «изменять» fleet ИЛИ scheduling: диспетчер планирования
--     туров ведёт этот лист так же, как начальник автопарка.
-- Модули: 'fleet', 'scheduling'.
--
-- Проверка после применения (облако):
--   select
--    to_regclass('public.vehicle_day_marks') is not null as marks_table,                          -- true
--    (select count(*) from pg_policies where tablename = 'vehicle_day_marks') as policies,          -- 2
--    has_table_privilege('authenticated', 'public.vehicle_day_marks', 'UPDATE') as upd_open,         -- false
--    has_table_privilege('authenticated', 'public.vehicle_day_marks', 'DELETE') as del_open,         -- false
--    has_table_privilege('authenticated', 'public.vehicle_day_marks', 'INSERT') as ins_open,         -- true
--    has_table_privilege('anon', 'public.vehicle_day_marks', 'SELECT') as anon_read,                 -- false
--    (select count(*) from pg_trigger where tgrelid = 'public.vehicle_day_marks'::regclass
--       and tgname in ('vehicle_day_marks_check', 'zzz_org_change_guard')) as triggers;              -- 2

begin;
set local lock_timeout = '5s';

create table if not exists public.vehicle_day_marks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  day date not null,
  -- E (Einsatz) / W (Werkstatt) / S (Standby); null — «авто»: снять ручную отметку.
  code text check (code in ('E', 'W', 'S')),
  -- Кто поставил. set null, а не restrict: удаление учётной записи не должно
  -- падать из-за журнала (как voided_by в 198, авторы ДТП в 185).
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);

comment on table public.vehicle_day_marks is
  '217: ручные отметки дня машины E/W/S для листа «Использование машин». Append-only: действует последняя строка по (created_at, id); code = null — вернуть автоматический код.';
comment on column public.vehicle_day_marks.code is
  'E — Einsatz, W — Werkstatt, S — Standby; null — «авто» (отметка снята).';

create index if not exists vehicle_day_marks_org_day_idx
  on public.vehicle_day_marks (organization_id, day);
create index if not exists vehicle_day_marks_vehicle_day_idx
  on public.vehicle_day_marks (vehicle_id, day, created_at desc);

-- ── Проверка строки: машина той же компании, день не дальше месяца вперёд ─────
create or replace function public.vehicle_day_marks_check()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_vehicle_org uuid;
  v_vehicle_company uuid;
  v_row_parent uuid;
  v_row_company uuid;
  v_tz text;
begin
  select v.organization_id, coalesce(o.parent_id, o.id) into v_vehicle_org, v_vehicle_company
    from public.vehicles v join public.organizations o on o.id = v.organization_id
   where v.id = new.vehicle_id;
  select o.parent_id, coalesce(o.parent_id, o.id), coalesce(o.timezone, 'Europe/Berlin')
    into v_row_parent, v_row_company, v_tz
    from public.organizations o where o.id = new.organization_id;
  -- Головная компания отмечает машины всей фирмы, депо — только свои (то же
  -- правило, что в действии; ревью 03.10: иначе депо A писало бы в лист депо B).
  if v_vehicle_company is null or v_row_company is null or v_vehicle_company <> v_row_company
     or (v_row_parent is not null and v_vehicle_org <> new.organization_id) then
    raise exception 'vehicle_other_company' using errcode = '42501';
  end if;
  if new.day < date '2000-01-01' then
    raise exception 'day_too_far' using errcode = '22023';
  end if;
  if new.day > (now() at time zone v_tz)::date + 31 then
    raise exception 'day_too_far' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function public.vehicle_day_marks_check() from public, anon, authenticated;

drop trigger if exists vehicle_day_marks_check on public.vehicle_day_marks;
create trigger vehicle_day_marks_check
  before insert on public.vehicle_day_marks
  for each row execute function public.vehicle_day_marks_check();

-- ── RLS ──────────────────────────────────────────────────────────────────────
alter table public.vehicle_day_marks enable row level security;

drop policy if exists "fleet usage can read day marks" on public.vehicle_day_marks;
create policy "fleet usage can read day marks"
  on public.vehicle_day_marks for select to authenticated
  using (
    organization_id in (select public.member_org_ids())
    and (organization_id in (select public.module_org_ids('fleet'))
      or organization_id in (select public.module_org_ids('scheduling')))
  );

drop policy if exists "fleet usage can insert day marks" on public.vehicle_day_marks;
create policy "fleet usage can insert day marks"
  on public.vehicle_day_marks for insert to authenticated
  with check (
    organization_id in (select public.member_org_ids())
    and (organization_id in (select public.edit_org_ids('fleet'))
      or organization_id in (select public.edit_org_ids('scheduling')))
    and created_by = (select auth.uid())
  );

-- update/delete — политик нет, и права отозваны: журнал только дописывается.
revoke all on public.vehicle_day_marks from anon, authenticated;
grant select, insert on public.vehicle_day_marks to authenticated;

/*
 * Append-only и для сервисного ключа (как 198): правка и удаление строк
 * запрещены. Единственное исключение — обнуление created_by каскадом при
 * удалении аккаунта (FK on delete set null). Машину удаляют насовсем — её
 * отметки уходят каскадом, как vehicle_status_events (003): осознанно.
 */
create or replace function public.vehicle_day_marks_append_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE'
     and new.created_by is null
     and (to_jsonb(new) - 'created_by') = (to_jsonb(old) - 'created_by') then
    return new;
  end if;
  -- Каскад от удалённой машины или фирмы (ночной сброс демо удаляет фирмы):
  -- родителя к этому моменту уже нет — строку отпускаем.
  if tg_op = 'DELETE'
     and (not exists (select 1 from public.vehicles v where v.id = old.vehicle_id)
          or not exists (select 1 from public.organizations o where o.id = old.organization_id)) then
    return old;
  end if;
  raise exception 'vehicle_day_marks_append_only' using errcode = '42501';
end;
$$;
revoke all on function public.vehicle_day_marks_append_only() from public, anon, authenticated;

drop trigger if exists vehicle_day_marks_append_only on public.vehicle_day_marks;
create trigger vehicle_day_marks_append_only
  before update or delete on public.vehicle_day_marks
  for each row execute function public.vehicle_day_marks_append_only();

-- Страж 194: новая таблица с organization_id — под общий триггер.
drop trigger if exists zzz_org_change_guard on public.vehicle_day_marks;
create trigger zzz_org_change_guard before update on public.vehicle_day_marks
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

commit;
