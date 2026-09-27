-- 191. Ночной аудит 27.09 (автопарк, ДТП): аннулирование обхода и страж момента ДТП.
--
-- Зачем.
--
--   1. Обход машины (`vehicle_inspections`, 028) нельзя было исправить вовсе:
--      в интерфейсе не было ни удаления, ни пометки. Обход, внесённый не той
--      машине или с опечаткой в годе («2062»), навсегда сдвигал срок «нужен
--      обход» (срок считается от последнего обхода) и печатался в досье.
--      Решение — как у точек одометра (157): не удаление, а АННУЛИРОВАНИЕ с
--      причиной, кто и когда. Строка остаётся в истории с пометкой, но выпадает
--      из сроков, ленты машины, досье и витрины ассистента. Снять аннулирование
--      нельзя (иначе срок «воскресает» задним числом).
--      Политика update пускает тех же, кто вносит обходы (inspection | fleet);
--      что именно можно менять, стережёт триггер: только три поля аннулирования
--      и только один раз, плюс «чистая» смена организации для переезда машины
--      (move_vehicle_to_location, 187). Переезд — security definer: внутри него
--      current_user = postgres, а request.jwt.claims всё ещё говорят
--      'authenticated'. Поэтому смену организации триггер пускает только НЕ
--      под ролью клиента: прямой UPDATE organization_id от человека из двух фирм
--      унёс бы обход в чужую фирму (общий страж всех таблиц — 194).
--      Удаление отзываем: ошибку закрывает аннулирование, а право без политики —
--      тихая мина (107 → 113). Экшен `deleteInspection` из кода убран.
--
--   2. Момент ДТП (`accidents.occurred_at`, 164) теперь правится из карточки —
--      но только пока по ДТП ничего не ушло наружу: бланк не собран и нет ни
--      одной подписи. Приложение проверяет это само (setAccidentOccurredAt);
--      триггер — второй слой: подпись ставят под конкретным моментом, собранный
--      Unfallbericht мог уйти страховой, и правка задним числом рассинхронила бы
--      переписку с записью. Служебная роль (сборка бланка, переезд) не
--      ограничивается: она момент не меняет.
--
-- Откат: колонки можно оставить; политику update и триггеры — drop; delete
-- вернуть `grant delete ... to authenticated` и политикой из 116.

begin;
set local lock_timeout = '5s';

-- ── 1. Аннулирование обхода ────────────────────────────────────────────────

alter table public.vehicle_inspections
  add column if not exists voided_at timestamptz,
  add column if not exists voided_by uuid references auth.users (id) on delete set null,
  add column if not exists void_reason text not null default '';

drop policy if exists "inspections update" on public.vehicle_inspections;
create policy "inspections update" on public.vehicle_inspections for update to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.edit_org_ids('inspection'))
      or organization_id in (select public.edit_org_ids('fleet'))))
  with check (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.edit_org_ids('inspection'))
      or organization_id in (select public.edit_org_ids('fleet'))));

drop policy if exists "inspections delete" on public.vehicle_inspections;
revoke delete on public.vehicle_inspections from authenticated, anon;

create or replace function public.vehicle_inspections_guard_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role' then
    return new;
  end if;
  -- Смена организации — только переезд машины (move_vehicle_to_location,
  -- security definer: current_user там postgres, а claims — 'authenticated').
  -- Под ролью клиента — отказ, и переезд тоже только «чистый»: всё прочее прежнее.
  if new.organization_id is distinct from old.organization_id then
    if current_user in ('authenticated', 'anon') then
      raise exception 'org_change_forbidden' using errcode = '42501';
    end if;
    if row(new.id, new.vehicle_id, new.inspected_on, new.odometer, new.condition, new.equipment,
           new.notes, new.inspected_by, new.created_at, new.voided_at, new.voided_by, new.void_reason)
       is distinct from
       row(old.id, old.vehicle_id, old.inspected_on, old.odometer, old.condition, old.equipment,
           old.notes, old.inspected_by, old.created_at, old.voided_at, old.voided_by, old.void_reason) then
      raise exception 'inspection_immutable' using errcode = '42501';
    end if;
    return new;
  end if;
  -- Сам обход не правится: он — запись того, что увидели в тот день.
  if row(new.id, new.vehicle_id, new.inspected_on, new.odometer, new.condition, new.equipment,
         new.notes, new.inspected_by, new.created_at)
     is distinct from
     row(old.id, old.vehicle_id, old.inspected_on, old.odometer, old.condition, old.equipment,
         old.notes, old.inspected_by, old.created_at) then
    raise exception 'inspection_immutable' using errcode = '42501';
  end if;
  -- Снять аннулирование нельзя: срок «нужен обход» воскрес бы задним числом.
  if old.voided_at is not null and (new.voided_at is distinct from old.voided_at
     or new.voided_by is distinct from old.voided_by or new.void_reason is distinct from old.void_reason) then
    raise exception 'inspection_void_cannot_be_undone' using errcode = '42501';
  end if;
  -- Причина без самого аннулирования — свободно правимый текст в журнале.
  if new.voided_at is null and (new.voided_by is distinct from old.voided_by
     or new.void_reason is distinct from old.void_reason) then
    raise exception 'inspection_void_fields_need_void' using errcode = '42501';
  end if;
  -- Аннулирует тот, кто вошёл, и с причиной.
  if new.voided_at is not null and old.voided_at is null
     and (new.voided_by is distinct from auth.uid() or btrim(new.void_reason) = '') then
    raise exception 'inspection_void_fields_need_void' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.vehicle_inspections_guard_update() from public, anon, authenticated;
drop trigger if exists vehicle_inspections_guard_update on public.vehicle_inspections;
create trigger vehicle_inspections_guard_update before update on public.vehicle_inspections
  for each row execute function public.vehicle_inspections_guard_update();

-- Витрина ассистента (105): аннулированный обход — не обход. Колонки те же.
create or replace view ai.inspections as
select
  v.plate_number,
  i.inspected_on,
  i.odometer,
  i.condition,
  p.full_name as inspected_by
from public.vehicle_inspections i
join public.vehicles v on v.id = i.vehicle_id
left join public.profiles p on p.id = i.inspected_by
where i.organization_id = ai.require_org('inspection')
  and i.voided_at is null;

-- ── 2. Момент ДТП: правка только до подписей и бланка ──────────────────────

create or replace function public.accidents_guard_moment()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.occurred_at is not distinct from old.occurred_at then
    return new;
  end if;
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role' then
    return new;
  end if;
  if old.report_built_at is not null
     or exists (select 1 from public.accident_signatures s where s.accident_id = old.id) then
    raise exception 'accident_moment_locked' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.accidents_guard_moment() from public, anon, authenticated;
drop trigger if exists accidents_guard_moment on public.accidents;
create trigger accidents_guard_moment before update of occurred_at on public.accidents
  for each row execute function public.accidents_guard_moment();

commit;
