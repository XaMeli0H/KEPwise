-- 255 — Мастерская: хвосты выпуска v0.69.0. Отмена ошибочной проверки UVV, номер парка
-- для «Регламента», security_barrier на всех витринах ассистента.
--
-- Спек — docs/superpowers/specs/2026-10-12-workshop-tails-design.md (прогулка пройдена 12.10,
-- её находки лежат в этой схеме).
--
-- Решения:
--  1. ОТМЕНА ПРОВЕРКИ UVV — строка-отмена, а не правка: журнал проверок только дописывается
--     (079), и до этой миграции ошибку исправить было нечем — «пройдена» не на тот подъёмник
--     сдвигала срок на интервал вперёд, напоминание молчало. Приём тот же, что у прихода на
--     склад (252, `reverses_id`): новая строка со ссылкой `voids_id` на ошибочную проверку.
--     Причина обязательна и лежит в `note` строки-отмены; `checked_on` у неё — день отмены
--     (как у сторно 252), `result` страж копирует с цели (колонка not null, своего смысла у
--     отмены нет).
--  2. НИ ОТМЕНА, НИ ОТМЕНЁННАЯ В РАСЧЁТ НЕ ИДУТ: срок следующей проверки, «дефект открыт»,
--     напоминания, витрина `ai.equipment`. В коде одно правило — `liveChecks`
--     (src/lib/workshop/logic.ts), сторож src/lib/qa/equipment-checks-live.test.ts не даёт
--     читать журнал мимо него; здесь то же условие стоит в `ai.equipment`.
--  3. Саму отмену не снимают (страж: цель отмены — не отмена): верную проверку записывают
--     заново, история показывает обе. Так же устроен приход (решение владельца 11.10).
--  4. `workshop_repair_vehicles` отдаёт ещё `fleet_number`. Номер парка уникален в депо, а не
--     в фирме (063), поэтому «Регламент» по-прежнему подписывает строку госномером, а номер
--     парка и депо показывает рядом — мастер узнаёт машину так же, как её зовут в «Автопарке».
--     Тип возврата меняется — drop + create, права выдаются заново.
--  5. `security_barrier = true` на КАЖДОЙ витрине схемы `ai` — циклом, а не списком имён. До
--     сих пор барьер стоял на четырёх из 25: на остальных условие из запроса ассистента могло
--     выполниться раньше отбора по фирме и выдать чужую строку кодом ошибки. Замер на
--     локальном сиде (select * через ai.run_query, лучший из трёх): строк столько же, время
--     1,5–6 мс до и после. Новая витрина без барьера — сторож src/lib/qa/ai-views-barrier.test.ts.
--
-- Политики и табличные права не меняются: вставку проверки (и строки-отмены) уже держит
-- политика 246 — `edit_company_ids('maintenance')`, `recorded_by = verified_uid()`; UPDATE и
-- DELETE у журнала отозваны (247). Отзывов прав в этой миграции нет.
-- Модуль доступа: 'maintenance'.

begin;

-- ── 1. Строка-отмена проверки ────────────────────────────────────────────────
alter table public.workshop_equipment_checks
  add column if not exists voids_id uuid references public.workshop_equipment_checks (id);

comment on column public.workshop_equipment_checks.voids_id is
  'Строка-отмена (255): id ошибочной проверки, которую эта строка отменяет. Причина — в note. Ни отмена, ни отменённая проверка в срок UVV не идут.';

alter table public.workshop_equipment_checks
  drop constraint if exists workshop_equipment_checks_void_check;
alter table public.workshop_equipment_checks
  add constraint workshop_equipment_checks_void_check
  check (voids_id is null or (voids_id <> id and btrim(note) <> '' and char_length(note) <= 200));

-- Одну проверку отменяют один раз.
create unique index if not exists workshop_equipment_checks_voids_key
  on public.workshop_equipment_checks (voids_id)
  where voids_id is not null;

-- ── 2. Страж отмены ──────────────────────────────────────────────────────────
-- security definer: проверка не должна зависеть от того, видит ли вставляющий строку-цель,
-- и обязана работать одинаково для служебной роли.
create or replace function public.workshop_equipment_check_void_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  t record;
begin
  if tg_op = 'UPDATE' then
    if new.voids_id is distinct from old.voids_id then
      raise exception 'workshop_check_void_invalid' using errcode = '23514',
        detail = 'workshop_equipment_checks.voids_id не меняется: журнал только дописывается';
    end if;
    -- Отмена и её цель — пара. Клиенту UPDATE и так закрыт (247); это для служебной роли.
    if (old.voids_id is not null
        or exists (select 1 from public.workshop_equipment_checks r where r.voids_id = old.id))
       and (new.company_id, new.equipment_id, new.checked_on, new.result)
           is distinct from (old.company_id, old.equipment_id, old.checked_on, old.result) then
      raise exception 'workshop_check_void_invalid' using errcode = '23514',
        detail = 'строка участвует в отмене: предмет, дата и результат не меняются';
    end if;
    return new;
  end if;
  if new.voids_id is null then
    return new;
  end if;
  select c.company_id, c.equipment_id, c.result, c.voids_id
    into t
    from public.workshop_equipment_checks c
   where c.id = new.voids_id
     for update;
  if not found
     or t.company_id is distinct from new.company_id
     or t.equipment_id is distinct from new.equipment_id
     or t.voids_id is not null then
    raise exception 'workshop_check_void_invalid' using errcode = '23514',
      detail = 'отменяют проверку той же фирмы и того же предмета; саму отмену не отменяют';
  end if;
  if exists (select 1 from public.workshop_equipment_checks r where r.voids_id = new.voids_id) then
    raise exception 'workshop_check_already_voided' using errcode = '23505';
  end if;
  new.result := t.result;
  return new;
end;
$$;

comment on function public.workshop_equipment_check_void_integrity() is
  'Страж отмены проверки UVV (255): цель — проверка той же фирмы и предмета, не отмена и ещё не отменена; результат строки-отмены копируется с цели; voids_id неизменяем.';

revoke all on function public.workshop_equipment_check_void_integrity() from public, anon, authenticated;

drop trigger if exists workshop_equipment_check_void_integrity on public.workshop_equipment_checks;
create trigger workshop_equipment_check_void_integrity
before insert or update on public.workshop_equipment_checks
for each row execute function public.workshop_equipment_check_void_integrity();

-- ── 3. ai.equipment: срок UVV без отменённых проверок ────────────────────────
-- Тело — из 249 дословно, добавлено одно условие в отборе журнала. Колонки те же, поэтому
-- create or replace: права и барьер названы заново явно.
create or replace view ai.equipment with (security_barrier = true) as
with org as materialized (
  select coalesce(o.parent_id, o.id) as company_id,
         coalesce(nullif(o.timezone, ''), 'Europe/Berlin') as tz
    from public.organizations o
   where o.id = ai.require_org('maintenance')
)
select
  q.name,
  q.description,
  q.purchased_on,
  q.purchase_cost,
  q.supplier,
  q.serial_number,
  q.status::text as status,
  q.warranty_until,
  q.uvv_interval_months,
  ch.last_check,
  ch.last_check_result::text as last_check_result,
  ch.last_passed_check,
  coalesce(ch.last_check_result <> 'passed', false) as defect_open,
  nx.next_uvv,
  nx.next_uvv - ai.org_today() as days_to_uvv
from org
join public.workshop_equipment q on q.company_id = org.company_id
left join lateral (
  select
    (array_agg(c.checked_on order by c.checked_on desc, c.created_at desc, c.id))[1] as last_check,
    (array_agg(c.result order by c.checked_on desc, c.created_at desc, c.id))[1] as last_check_result,
    max(c.checked_on) filter (where c.result = 'passed') as last_passed_check,
    min(c.checked_on) as first_check
    from public.workshop_equipment_checks c
   where c.equipment_id = q.id and c.company_id = q.company_id
     -- 255: ни строка-отмена, ни отменённая ею проверка в расчёт не идут.
     and c.voids_id is null
     and not exists (select 1 from public.workshop_equipment_checks x where x.voids_id = c.id)
) ch on true
left join lateral (
  select case when q.uvv_interval_months is not null
              then (coalesce(ch.last_passed_check, ch.first_check, (q.created_at at time zone org.tz)::date)
                    + make_interval(months => q.uvv_interval_months))::date
         end as next_uvv
) nx on true;

revoke all on ai.equipment from public, anon, authenticated;
grant select on ai.equipment to ai_reader;

-- ── 4. Машины для мастерской: ещё и номер парка ──────────────────────────────
-- Тело — из 248 дословно, добавлена колонка fleet_number в конец ответа.
drop function if exists public.workshop_repair_vehicles(uuid);
create function public.workshop_repair_vehicles(p_company uuid)
returns table (
  vehicle_id uuid, plate text, make text, model text, year integer, organization_id uuid,
  location_label text, current_odometer integer, status public.vehicle_status,
  is_archived boolean, fleet_number text)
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
           v.current_odometer, v.status, v.is_archived, v.fleet_number
      from public.vehicles v
      join public.organizations o on o.id = v.organization_id
     where coalesce(o.parent_id, o.id) = p_company
       and (not v.is_archived
            or exists (select 1 from public.repairs r
                        where r.vehicle_id = v.id and r.company_id = p_company))
     order by v.plate_number, v.id;
end;
$$;

revoke all on function public.workshop_repair_vehicles(uuid) from public, anon, authenticated;
grant execute on function public.workshop_repair_vehicles(uuid) to authenticated;

-- ── 5. Барьер на каждой витрине ассистента ───────────────────────────────────
do $$
declare
  r record;
begin
  for r in
    select c.relname from pg_class c
     where c.relnamespace = 'ai'::regnamespace and c.relkind = 'v'
  loop
    execute format('alter view ai.%I set (security_barrier = true)', r.relname);
  end loop;
end;
$$;

commit;

-- Проверка после применения (одна строка, все значения true):
-- select
--   exists (select 1 from information_schema.columns
--            where table_schema = 'public' and table_name = 'workshop_equipment_checks'
--              and column_name = 'voids_id')                                         as column_added,
--   exists (select 1 from pg_constraint where conname = 'workshop_equipment_checks_void_check') as check_added,
--   exists (select 1 from pg_indexes where indexname = 'workshop_equipment_checks_voids_key')   as one_void,
--   exists (select 1 from pg_trigger where tgname = 'workshop_equipment_check_void_integrity'
--            and not tgisinternal)                                                   as void_guard,
--   not has_function_privilege('authenticated', 'public.workshop_equipment_check_void_integrity()', 'EXECUTE')
--                                                                                    as guard_closed,
--   pg_get_viewdef('ai.equipment'::regclass) like '%voids_id%'                         as ai_equipment_skips_voided,
--   has_table_privilege('ai_reader', 'ai.equipment', 'select')
--     and not has_table_privilege('authenticated', 'ai.equipment', 'select')         as ai_equipment_rights,
--   pg_get_function_result('public.workshop_repair_vehicles(uuid)'::regprocedure) like '%fleet_number text%'
--                                                                                    as vehicles_fleet_number,
--   has_function_privilege('authenticated', 'public.workshop_repair_vehicles(uuid)', 'EXECUTE')
--     and not has_function_privilege('anon', 'public.workshop_repair_vehicles(uuid)', 'EXECUTE')
--                                                                                    as vehicles_rights,
--   (select count(*) = 0 from pg_class c
--     where c.relnamespace = 'ai'::regnamespace and c.relkind = 'v'
--       and not coalesce(c.reloptions, '{}') @> array['security_barrier=true'])      as all_ai_views_barrier;
