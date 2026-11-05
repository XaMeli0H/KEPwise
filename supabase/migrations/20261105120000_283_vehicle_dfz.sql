-- 283. Digitaler Fahrzeugschein (i-Kfz-App): состояние цифрового оригинала на машину
--      и append-only журнал оригинала и копий у водителей.
--
-- Спек: docs/superpowers/specs/2026-11-05-ikfz-dfz-design.md (§5, §13), 05.11.
--
-- Зачем. С i-Kfz-App Fahrzeugschein живёт в телефоне: оригинал активируют по QR-коду на
-- одном (офисном) телефоне фирмы, а водителям раздают копии ссылкой. KEPwise не создаёт
-- ссылку и не отзывает копию — это делается в приложении; мы ведём учёт: у какой машины
-- есть цифровой оригинал, на каком телефоне, у кого из водителей копия и когда её отозвали.
-- Без учёта уволенный водитель годами носит действующую копию, а после смены офисного
-- телефона никто не помнит, что все копии фирмы погасли.
--
-- Решение.
--   • `vehicle_dfz` — одна строка на машину (строки нет = цифрового оригинала нет):
--     состояние none / qr_issued / active / invalid и даты. Это производное от журнала:
--     после любой отмены пересчитывается из неотменённых событий (dfz_recompute_state),
--     иначе состояние и журнал разъедутся.
--   • `vehicle_dfz_events` — журнал (HGB, 10 лет): события оригинала (qr_issued,
--     qr_discarded, activated, invalidated, holder_phone_changed) и копий по сотрудникам
--     (copy_issued, copy_confirmed, copy_revoked, copy_waived). Ошибка — пометка voided_*,
--     не delete. «Текущие копии» вычисляются: последнее неотменённое copy_* по паре
--     (машина, сотрудник). Денормализации нет — строк на машину единицы.
--   • Клиент только вставляет «человеческие» строки (source='human', recorded_by = он сам,
--     без отмены, машина той же организации). update/delete у authenticated отозваны (как
--     161); всё остальное — security definer RPC с проверкой права «Автопарк: изменять»
--     (или админа) внутри:
--       void_vehicle_dfz_event   — отмена с каскадом на системных детей и пересчётом;
--       dfz_mark_link_sent       — «ссылка ушла через WhatsApp» (false → true);
--       dfz_invalidate_original  — оригинал удалён: родитель + системные copy_revoked по
--                                  каждому держателю копии (в приложении удаление
--                                  оригинала отзывает копии само);
--       dfz_holder_phone_changed — смена офисного телефона: по KBA выпуск на новом
--                                  телефоне гасит старый DFZ и копии — то же по каждой
--                                  машине фирмы в active / qr_issued;
--       dfz_recompute_state      — внутренняя, вызывается отменой; authenticated не дана.
--   • Триггер `vehicle_dfz_events_append_only` (образец 198) пропускает только: отмену
--     (voided_* из пусто в значение один раз), link_sent false → true, смену
--     organization_id (переезд) и обнуление ссылок каскадом `on delete set null` при
--     удалении аккаунта / акта / родителя (только из каскада, pg_trigger_depth() > 1).
--   • Триггер `vehicle_dfz_events_tenant_refs` (before insert, ревью 283): сотрудник —
--     той же компании, акт и родитель — той же машины и организации. Клиентская вставка
--     родителя не несёт вовсе (политика: parent_event_id is null).
--   • `employee_id … on delete restrict`: сотрудников архивируют, не удаляют, а строка
--     журнала без человека бессмысленна. `recorded_by`, `voided_by`, `updated_by` —
--     `on delete set null` (как 198): удаление аккаунта не блокируем.
--   • Переезд машины между локациями (move_vehicle_to_location, 132 → 249) тянет обе
--     таблицы за машиной — тело 249 повторено дословно плюс две строки. Перенос в
--     связанную фирму (237) не трогаем: DFZ остаётся у архивной машины отправителя.
--     Сторож: src/lib/qa/vehicle-move-tables.test.ts.
--   • Правила дат и переходов состояния (copy_issued только при active и т.п.) — в server
--     action, не в БД (§5 спека).
--
-- Модуль доступа: fleet (чтение — module fleet, запись — edit fleet, или админ).
--
-- Проверка после применения (облако):
--   select
--    (to_regclass('public.vehicle_dfz') is not null
--       and to_regclass('public.vehicle_dfz_events') is not null) as tables,                -- true
--    (select count(*) from pg_type where typname in ('dfz_state','dfz_event_kind')) as enums, -- 2
--    (select count(*) from pg_trigger where not tgisinternal
--       and tgrelid in ('public.vehicle_dfz'::regclass, 'public.vehicle_dfz_events'::regclass)) as triggers, -- 5
--    (select count(*) from pg_proc where proname in ('dfz_recompute_state','void_vehicle_dfz_event',
--       'dfz_mark_link_sent','dfz_invalidate_original','dfz_holder_phone_changed')) as fns,    -- 5
--    (select count(*) from pg_trigger where tgname = 'vehicle_dfz_events_tenant_refs'
--       and tgrelid = 'public.vehicle_dfz_events'::regclass) as tenant_refs_trigger,          -- 1
--    position('parent_event_id IS NULL' in (select with_check from pg_policies
--       where policyname = 'fleet can insert vehicle dfz events')) > 0 as insert_no_parent,    -- true
--    (select count(*) from pg_policies where tablename in ('vehicle_dfz','vehicle_dfz_events')) as policies, -- 5
--    has_table_privilege('authenticated', 'public.vehicle_dfz_events', 'UPDATE') as events_update, -- false
--    has_table_privilege('authenticated', 'public.vehicle_dfz_events', 'DELETE') as events_delete, -- false
--    has_function_privilege('authenticated', 'public.dfz_recompute_state(uuid)', 'EXECUTE') as recompute_open, -- false
--    has_function_privilege('anon', 'public.void_vehicle_dfz_event(uuid,text)', 'EXECUTE') as anon_void,      -- false
--    has_function_privilege('authenticated', 'public.void_vehicle_dfz_event(uuid,text)', 'EXECUTE') as auth_void, -- true
--    position('vehicle_dfz_events' in (select prosrc from pg_proc
--       where proname = 'move_vehicle_to_location')) > 0 as move_takes_dfz,                   -- true
--    (select count(*) from pg_proc where proname in ('dfz_invalidate_original','dfz_holder_phone_changed')
--       and position('before_last' in prosrc) > 0) as before_last_checks,                    -- 2
--    (select position('copies_exist' in prosrc) > 0 and position('copy_confirmed' in prosrc) > 0
--       from pg_proc where proname = 'void_vehicle_dfz_event') as void_guards;               -- true
--
-- Дымовая проверка отмены (локально, после db:reset + seed; в облаке не нужна):
--   отмена copy_issued гасит и его copy_confirmed той же пары (счёт = 2), а отмена
--   activated / qr_issued при копиях на руках — отказ copies_exist (в транзакции с rollback,
--   под role authenticated и request.jwt.claims админа).
begin;
set local lock_timeout = '5s';

-- ── Типы ──────────────────────────────────────────────────────────────────────
do $$
begin
  if not exists (select 1 from pg_type where typname = 'dfz_state' and typnamespace = 'public'::regnamespace) then
    create type public.dfz_state as enum ('none', 'qr_issued', 'active', 'invalid');
  end if;
  if not exists (select 1 from pg_type where typname = 'dfz_event_kind' and typnamespace = 'public'::regnamespace) then
    create type public.dfz_event_kind as enum
      ('qr_issued', 'qr_discarded', 'activated', 'invalidated', 'holder_phone_changed',
       'copy_issued', 'copy_confirmed', 'copy_revoked', 'copy_waived');
  end if;
end;
$$;

-- ── Состояние цифрового оригинала ─────────────────────────────────────────────
-- Строки нет = цифрового Fahrzeugschein нет.
create table if not exists public.vehicle_dfz (
  vehicle_id uuid primary key references public.vehicles (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  state public.dfz_state not null,
  qr_issued_on date,          -- когда получен QR-код (живёт 10 дней)
  activated_on date,          -- когда отсканирован, оригинал в приложении
  invalidated_on date,        -- когда оригинал удалён / стал недействителен
  holder_note text not null default '',  -- на каком телефоне: «офисный телефон, Диспетчер»
  note text not null default '',
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null
);

comment on table public.vehicle_dfz is
  '283: состояние Digitaler Fahrzeugschein машины. Производное от vehicle_dfz_events: после отмены события пересчитывается (dfz_recompute_state).';

create index if not exists vehicle_dfz_org_state_idx
  on public.vehicle_dfz (organization_id, state);

drop trigger if exists vehicle_dfz_set_updated_at on public.vehicle_dfz;
create trigger vehicle_dfz_set_updated_at
  before update on public.vehicle_dfz
  for each row execute function public.set_updated_at();

drop trigger if exists zzz_org_change_guard on public.vehicle_dfz;
create trigger zzz_org_change_guard before update on public.vehicle_dfz
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

alter table public.vehicle_dfz enable row level security;

drop policy if exists "fleet can read vehicle dfz" on public.vehicle_dfz;
create policy "fleet can read vehicle dfz"
  on public.vehicle_dfz for select to authenticated
  using (
    organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.module_org_ids('fleet')))
  );

drop policy if exists "fleet can insert vehicle dfz" on public.vehicle_dfz;
create policy "fleet can insert vehicle dfz"
  on public.vehicle_dfz for insert to authenticated
  with check (
    organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.edit_org_ids('fleet')))
    -- vehicle_id — простой внешний ключ: без этой проверки строку можно было бы завести
    -- на uuid машины чужой фирмы (урок 201).
    and exists (select 1 from public.vehicles v
                 where v.id = vehicle_id and v.organization_id = vehicle_dfz.organization_id)
  );

drop policy if exists "fleet can update vehicle dfz" on public.vehicle_dfz;
create policy "fleet can update vehicle dfz"
  on public.vehicle_dfz for update to authenticated
  using (
    organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.edit_org_ids('fleet')))
  )
  with check (
    organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.edit_org_ids('fleet')))
    and exists (select 1 from public.vehicles v
                 where v.id = vehicle_id and v.organization_id = vehicle_dfz.organization_id)
  );

-- Удаления нет: строка — состояние учёта, «оригинала больше нет» — это state = invalid.
revoke all on public.vehicle_dfz from anon, authenticated;
grant select, insert, update on public.vehicle_dfz to authenticated;

-- ── Журнал (append-only) ──────────────────────────────────────────────────────
create table if not exists public.vehicle_dfz_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  kind public.dfz_event_kind not null,
  -- Для copy_*: держатель копии. Сотрудников архивируют, не удаляют.
  employee_id uuid references public.employees (id) on delete restrict,
  occurred_on date not null,
  link_sent boolean not null default false,   -- ссылка ушла через кнопку WhatsApp
  relief_until date,                          -- только copy_issued: подмена до (срок напоминания, не копии)
  handover_id uuid references public.vehicle_handovers (id) on delete set null, -- из акта
  parent_event_id uuid references public.vehicle_dfz_events (id) on delete set null, -- системный ребёнок → родитель
  note text not null default '',
  source text not null default 'human' check (source in ('human', 'system')),
  recorded_by uuid references auth.users (id) on delete set null, -- как 198: удаление аккаунта не блокируем
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid references auth.users (id) on delete set null,
  void_reason text,
  constraint vehicle_dfz_events_copy_employee check (
    kind not in ('copy_issued', 'copy_confirmed', 'copy_revoked', 'copy_waived')
    or employee_id is not null
  ),
  constraint vehicle_dfz_events_relief_copy_only check (
    relief_until is null or kind = 'copy_issued'
  ),
  constraint vehicle_dfz_events_void_consistent check (
    (voided_at is null and voided_by is null and void_reason is null)
    or (voided_at is not null and void_reason is not null
        and length(btrim(void_reason)) between 1 and 500)
  )
);

comment on table public.vehicle_dfz_events is
  '283: журнал Digitaler Fahrzeugschein (append-only, HGB 10 лет). Ошибка — voided_* через void_vehicle_dfz_event, не delete. Системные строки (source=system) пишут только RPC.';

create index if not exists vehicle_dfz_events_org_vehicle_idx
  on public.vehicle_dfz_events (organization_id, vehicle_id, occurred_on desc);
create index if not exists vehicle_dfz_events_org_employee_copy_idx
  on public.vehicle_dfz_events (organization_id, employee_id)
  where kind in ('copy_issued', 'copy_confirmed', 'copy_revoked', 'copy_waived');
create index if not exists vehicle_dfz_events_parent_idx
  on public.vehicle_dfz_events (parent_event_id);

-- Append-only не только отзывом UPDATE: триггер пропускает ровно законные правки, для
-- любой роли, включая служебный ключ и definer-функции.
create or replace function public.vehicle_dfz_events_append_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- Неизменное: всё, кроме organization_id (переезд), voided_*, link_sent и ссылок,
  -- которые обнуляет каскад `on delete set null`.
  if row(new.id, new.vehicle_id, new.kind, new.employee_id, new.occurred_on, new.relief_until,
         new.note, new.source, new.created_at)
     is distinct from
     row(old.id, old.vehicle_id, old.kind, old.employee_id, old.occurred_on, old.relief_until,
         old.note, old.source, old.created_at) then
    raise exception 'vehicle_dfz_event_immutable' using errcode = '42501';
  end if;

  -- Ссылки: только «значение → пусто» и только из каскада внешнего ключа
  -- (удаление аккаунта, акта, родителя). Прямым UPDATE автора не стереть и не подменить.
  if new.recorded_by is distinct from old.recorded_by
     and not (pg_trigger_depth() > 1 and old.recorded_by is not null and new.recorded_by is null) then
    raise exception 'vehicle_dfz_event_immutable' using errcode = '42501';
  end if;
  if new.handover_id is distinct from old.handover_id
     and not (pg_trigger_depth() > 1 and old.handover_id is not null and new.handover_id is null) then
    raise exception 'vehicle_dfz_event_immutable' using errcode = '42501';
  end if;
  if new.parent_event_id is distinct from old.parent_event_id
     and not (pg_trigger_depth() > 1 and old.parent_event_id is not null and new.parent_event_id is null) then
    raise exception 'vehicle_dfz_event_immutable' using errcode = '42501';
  end if;

  -- link_sent: только false → true.
  if new.link_sent is distinct from old.link_sent
     and not (old.link_sent = false and new.link_sent = true) then
    raise exception 'vehicle_dfz_event_immutable' using errcode = '42501';
  end if;

  -- Отмена: все поля из пусто в значение, один раз. Плюс обнуление автора отмены
  -- каскадом при удалении его аккаунта (как 198) — при прежних времени и причине.
  if row(new.voided_at, new.voided_by, new.void_reason)
     is distinct from row(old.voided_at, old.voided_by, old.void_reason) then
    if pg_trigger_depth() > 1
       and old.voided_by is not null and new.voided_by is null
       and new.voided_at is not distinct from old.voided_at
       and new.void_reason is not distinct from old.void_reason then
      return new;
    end if;
    if old.voided_at is not null or old.voided_by is not null or old.void_reason is not null
       or new.voided_at is null or new.void_reason is null then
      raise exception 'vehicle_dfz_event_immutable' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.vehicle_dfz_events_append_only() from public, anon, authenticated;

drop trigger if exists vehicle_dfz_events_append_only on public.vehicle_dfz_events;
create trigger vehicle_dfz_events_append_only
  before update on public.vehicle_dfz_events
  for each row execute function public.vehicle_dfz_events_append_only();

drop trigger if exists zzz_org_change_guard on public.vehicle_dfz_events;
create trigger zzz_org_change_guard before update on public.vehicle_dfz_events
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

alter table public.vehicle_dfz_events enable row level security;

drop policy if exists "fleet can read vehicle dfz events" on public.vehicle_dfz_events;
create policy "fleet can read vehicle dfz events"
  on public.vehicle_dfz_events for select to authenticated
  using (
    organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.module_org_ids('fleet')))
  );

-- Вставка — только «человеческая» строка от своего имени, без отмены и на машину своей
-- организации. Системные строки (source='system') и отмена — только через RPC ниже.
drop policy if exists "fleet can insert vehicle dfz events" on public.vehicle_dfz_events;
create policy "fleet can insert vehicle dfz events"
  on public.vehicle_dfz_events for insert to authenticated
  with check (
    organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.edit_org_ids('fleet')))
    and source = 'human'
    and recorded_by = (select auth.uid())
    and voided_at is null and voided_by is null and void_reason is null
    -- Родитель — только у системных детей из RPC: иначе клиент привязал бы свою строку
    -- к чужому событию, и отмена того каскадом отменила бы её (ревью 283).
    and parent_event_id is null
    and exists (select 1 from public.vehicles v
                 where v.id = vehicle_id and v.organization_id = vehicle_dfz_events.organization_id)
  );

-- Принадлежность ссылок — на ВСТАВКЕ, для любой роли, включая definer-RPC (ревью 283):
-- employee_id, handover_id, parent_event_id — простые внешние ключи, и без проверки
-- строку можно было связать с сотрудником, актом или событием чужой фирмы.
--   • сотрудник — той же КОМПАНИИ, не той же локации: подменный водитель из соседнего
--     депо законен, а держатель, оставшийся в старой локации после переезда машины,
--     должен оставаться представимым (напоминание dfz-stray);
--   • акт — этой машины и этой организации;
--   • родитель — событие этой машины и этой организации.
-- Только insert: переезд (move_vehicle_to_location) меняет organization_id готовых строк.
create or replace function public.vehicle_dfz_events_tenant_refs()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.employee_id is not null and not exists (
    select 1 from public.employees e
      join public.organizations o on o.id = e.organization_id
      join public.organizations me on me.id = new.organization_id
     where e.id = new.employee_id
       and coalesce(o.parent_id, o.id) = coalesce(me.parent_id, me.id)
  ) then
    raise exception 'employee_other_company' using errcode = '42501';
  end if;
  if new.handover_id is not null and not exists (
    select 1 from public.vehicle_handovers h
     where h.id = new.handover_id and h.vehicle_id = new.vehicle_id
       and h.organization_id = new.organization_id
  ) then
    raise exception 'handover_other_vehicle' using errcode = '42501';
  end if;
  if new.parent_event_id is not null and not exists (
    select 1 from public.vehicle_dfz_events p
     where p.id = new.parent_event_id and p.vehicle_id = new.vehicle_id
       and p.organization_id = new.organization_id
  ) then
    raise exception 'parent_other_vehicle' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.vehicle_dfz_events_tenant_refs() from public, anon, authenticated;

drop trigger if exists vehicle_dfz_events_tenant_refs on public.vehicle_dfz_events;
create trigger vehicle_dfz_events_tenant_refs
  before insert on public.vehicle_dfz_events
  for each row execute function public.vehicle_dfz_events_tenant_refs();

-- update/delete — политик нет, права отозваны (как 161): правки идут через RPC.
revoke all on public.vehicle_dfz_events from anon, authenticated;
grant select, insert on public.vehicle_dfz_events to authenticated;
revoke update, delete, truncate on public.vehicle_dfz_events from authenticated, anon;

-- ── RPC ───────────────────────────────────────────────────────────────────────

-- Пересчёт состояния из неотменённых событий оригинала по порядку
-- (occurred_on, created_at, id). Внутренняя: вызывается отменой; authenticated не дана.
-- Даты — последнего события своего вида; строка без событий оригинала → none без дат.
create or replace function public.dfz_recompute_state(p_vehicle uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid;
  v_state public.dfz_state := 'none';
  v_qr date;
  v_act date;
  v_inv date;
  v_any boolean := false;
  e record;
begin
  select organization_id into v_org from public.vehicles where id = p_vehicle;
  if v_org is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if auth.uid() is null
     or not (v_org in (select public.edit_org_ids('fleet')) or v_org in (select public.admin_org_ids())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  for e in
    select kind, occurred_on from public.vehicle_dfz_events
     where vehicle_id = p_vehicle and organization_id = v_org and voided_at is null
       and kind in ('qr_issued', 'qr_discarded', 'activated', 'invalidated', 'holder_phone_changed')
     order by occurred_on, created_at, id
  loop
    v_any := true;
    if e.kind = 'qr_issued' then
      v_state := 'qr_issued'; v_qr := e.occurred_on;
    elsif e.kind = 'qr_discarded' then
      v_state := 'none';
    elsif e.kind = 'activated' then
      v_state := 'active'; v_act := e.occurred_on;
    else -- invalidated, holder_phone_changed
      v_state := 'invalid'; v_inv := e.occurred_on;
    end if;
  end loop;

  if v_any then
    insert into public.vehicle_dfz (vehicle_id, organization_id, state, qr_issued_on, activated_on,
                                    invalidated_on, updated_by)
    values (p_vehicle, v_org, v_state, v_qr, v_act, v_inv, auth.uid())
    on conflict (vehicle_id) do update
       set state = excluded.state, qr_issued_on = excluded.qr_issued_on,
           activated_on = excluded.activated_on, invalidated_on = excluded.invalidated_on,
           updated_by = excluded.updated_by;
  else
    update public.vehicle_dfz
       set state = 'none', qr_issued_on = null, activated_on = null, invalidated_on = null,
           updated_by = auth.uid()
     where vehicle_id = p_vehicle;
  end if;
end;
$$;
revoke all on function public.dfz_recompute_state(uuid) from public, anon, authenticated;

-- «Это ошибка»: отмена события и его системных детей (parent_event_id), затем пересчёт
-- состояния. Возвращает число отменённых строк.
--   • Отмена copy_issued гасит и последующие copy_confirmed той же пары (до следующей
--     неотменённой выдачи / отзыва / «без приложения»): одинокий copy_confirmed TS читает
--     как копию на руках (так пишет «Уже в приложении» с копиями) — без каскада ошибочная
--     выдача «оставалась бы у водителя» после отмены.
--   • Отмена activated / qr_issued, пока после неё есть копии на руках, — отказ
--     copies_exist: оригинал «не был в приложении», а копии с него живы. Сначала копии.
create or replace function public.void_vehicle_dfz_event(p_event uuid, p_reason text)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row record;
  v_next_on date;
  v_next_at timestamptz;
  v_next_id uuid;
  v_count int;
  v_cascade int;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_reason is null or length(btrim(p_reason)) = 0 or length(btrim(p_reason)) > 500 then
    raise exception 'void_reason_required' using errcode = '22023';
  end if;

  select id, organization_id, vehicle_id, kind, employee_id, occurred_on, created_at, voided_at into v_row
    from public.vehicle_dfz_events where id = p_event;
  if v_row.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if not (v_row.organization_id in (select public.edit_org_ids('fleet'))
          or v_row.organization_id in (select public.admin_org_ids())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_row.voided_at is not null then raise exception 'already_voided' using errcode = 'P0001'; end if;

  -- Состояние машины — под замок: параллельная запись не разойдётся с пересчётом.
  perform 1 from public.vehicle_dfz where vehicle_id = v_row.vehicle_id for update;

  -- Оригинал с живыми копиями после него не отменяем: копия на руках = последнее
  -- неотменённое copy_* пары — issued или confirmed — позже отменяемого события.
  if v_row.kind in ('activated', 'qr_issued') and exists (
    select 1
      from (
        select distinct on (e.employee_id) e.kind, e.occurred_on, e.created_at, e.id
          from public.vehicle_dfz_events e
         where e.organization_id = v_row.organization_id and e.vehicle_id = v_row.vehicle_id
           and e.voided_at is null
           and e.kind in ('copy_issued', 'copy_confirmed', 'copy_revoked', 'copy_waived')
         order by e.employee_id, e.occurred_on desc, e.created_at desc, e.id desc
      ) l
     where l.kind in ('copy_issued', 'copy_confirmed')
       and (l.occurred_on, l.created_at, l.id) > (v_row.occurred_on, v_row.created_at, v_row.id)
  ) then
    raise exception 'copies_exist' using errcode = '22023';
  end if;

  -- Отмена выдачи гасит её подтверждения: copy_confirmed той же пары после неё и до
  -- следующей неотменённой выдачи / отзыва / «без приложения».
  v_cascade := 0;
  if v_row.kind = 'copy_issued' and v_row.employee_id is not null then
    select e.occurred_on, e.created_at, e.id into v_next_on, v_next_at, v_next_id
      from public.vehicle_dfz_events e
     where e.organization_id = v_row.organization_id and e.vehicle_id = v_row.vehicle_id
       and e.employee_id = v_row.employee_id and e.voided_at is null and e.id <> p_event
       and e.kind in ('copy_issued', 'copy_revoked', 'copy_waived')
       and (e.occurred_on, e.created_at, e.id) > (v_row.occurred_on, v_row.created_at, v_row.id)
     order by e.occurred_on, e.created_at, e.id
     limit 1;
    update public.vehicle_dfz_events e
       set voided_at = now(), voided_by = v_uid, void_reason = btrim(p_reason)
     where e.organization_id = v_row.organization_id and e.vehicle_id = v_row.vehicle_id
       and e.employee_id = v_row.employee_id and e.kind = 'copy_confirmed' and e.voided_at is null
       and (e.occurred_on, e.created_at, e.id) > (v_row.occurred_on, v_row.created_at, v_row.id)
       and (v_next_id is null
            or (e.occurred_on, e.created_at, e.id) < (v_next_on, v_next_at, v_next_id));
    get diagnostics v_cascade = row_count;
  end if;

  update public.vehicle_dfz_events
     set voided_at = now(), voided_by = v_uid, void_reason = btrim(p_reason)
   where organization_id = v_row.organization_id
     and (id = p_event or parent_event_id = p_event)
     and voided_at is null;
  get diagnostics v_count = row_count;
  v_count := v_count + v_cascade;

  perform public.dfz_recompute_state(v_row.vehicle_id);
  return v_count;
end;
$$;
revoke all on function public.void_vehicle_dfz_event(uuid, text) from public, anon;
grant execute on function public.void_vehicle_dfz_event(uuid, text) to authenticated;

-- «Ссылка ушла через WhatsApp»: только у неотменённой выдачи копии, только false → true.
create or replace function public.dfz_mark_link_sent(p_event uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row record;
begin
  if auth.uid() is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select id, organization_id, kind, voided_at into v_row
    from public.vehicle_dfz_events where id = p_event;
  if v_row.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if not (v_row.organization_id in (select public.edit_org_ids('fleet'))
          or v_row.organization_id in (select public.admin_org_ids())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_row.kind <> 'copy_issued' or v_row.voided_at is not null then
    raise exception 'not_copy_issued' using errcode = '22023';
  end if;
  update public.vehicle_dfz_events set link_sent = true
   where id = p_event and link_sent = false;
end;
$$;
revoke all on function public.dfz_mark_link_sent(uuid) from public, anon;
grant execute on function public.dfz_mark_link_sent(uuid) to authenticated;

-- Оригинал удалён / недействителен: родитель `invalidated` и системный `copy_revoked` по
-- каждому, у кого копия на руках (последнее неотменённое copy_* — issued или confirmed).
-- Возвращает id родителя.
create or replace function public.dfz_invalidate_original(p_vehicle uuid, p_on date, p_note text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_org uuid;
  v_parent uuid;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select organization_id into v_org from public.vehicles where id = p_vehicle;
  if v_org is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if not (v_org in (select public.edit_org_ids('fleet')) or v_org in (select public.admin_org_ids())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_on is null then raise exception 'date_required' using errcode = '22023'; end if;
  if length(btrim(coalesce(p_note, ''))) > 500 then
    raise exception 'note_too_long' using errcode = '22023';
  end if;

  perform 1 from public.vehicle_dfz where vehicle_id = p_vehicle for update;

  -- Задним числом нельзя (ревью 283): системные copy_revoked пишутся датой p_on, и отзыв
  -- раньше последней выдачи копии оставил бы её «на руках» при недействительном оригинале.
  if p_on < (select max(e.occurred_on) from public.vehicle_dfz_events e
              where e.organization_id = v_org and e.vehicle_id = p_vehicle and e.voided_at is null) then
    raise exception 'before_last' using errcode = '22023';
  end if;

  insert into public.vehicle_dfz_events
    (organization_id, vehicle_id, kind, occurred_on, note, source, recorded_by)
  values (v_org, p_vehicle, 'invalidated', p_on, coalesce(btrim(p_note), ''), 'human', v_uid)
  returning id into v_parent;

  insert into public.vehicle_dfz_events
    (organization_id, vehicle_id, kind, employee_id, occurred_on, parent_event_id, source, recorded_by)
  select v_org, p_vehicle, 'copy_revoked', l.employee_id, p_on, v_parent, 'system', v_uid
    from (
      select distinct on (e.employee_id) e.employee_id, e.kind
        from public.vehicle_dfz_events e
       where e.organization_id = v_org and e.vehicle_id = p_vehicle and e.voided_at is null
         and e.kind in ('copy_issued', 'copy_confirmed', 'copy_revoked', 'copy_waived')
       order by e.employee_id, e.occurred_on desc, e.created_at desc, e.id desc
    ) l
   where l.kind in ('copy_issued', 'copy_confirmed');

  insert into public.vehicle_dfz (vehicle_id, organization_id, state, invalidated_on, updated_by)
  values (p_vehicle, v_org, 'invalid', p_on, v_uid)
  on conflict (vehicle_id) do update
     set state = 'invalid', invalidated_on = excluded.invalidated_on, updated_by = excluded.updated_by;

  return v_parent;
end;
$$;
revoke all on function public.dfz_invalidate_original(uuid, date, text) from public, anon;
grant execute on function public.dfz_invalidate_original(uuid, date, text) to authenticated;

-- Смена офисного телефона (держателя оригиналов): по каждой машине организаций p_orgs в
-- active / qr_issued — родитель `holder_phone_changed`, системные copy_revoked, состояние
-- invalid. Право проверяется по КАЖДОЙ организации списка. Возвращает число машин.
create or replace function public.dfz_holder_phone_changed(p_orgs uuid[], p_on date)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_org uuid;
  v_parent uuid;
  v_count int := 0;
  d record;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_orgs is null or cardinality(p_orgs) = 0 then return 0; end if;
  -- NULL в списке молча выпал бы из проверки прав (null in (…) — не true и не false).
  if array_position(p_orgs, null) is not null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  foreach v_org in array p_orgs loop
    if not (v_org in (select public.edit_org_ids('fleet')) or v_org in (select public.admin_org_ids())) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
  end loop;
  if p_on is null then raise exception 'date_required' using errcode = '22023'; end if;

  for d in
    select vehicle_id, organization_id from public.vehicle_dfz
     where organization_id = any (p_orgs) and state in ('active', 'qr_issued')
     order by organization_id, vehicle_id
     for update
  loop
    -- Задним числом нельзя (ревью 283): то же, что в dfz_invalidate_original, по каждой
    -- машине; отказ откатывает всю транзакцию — смена телефона либо по всем, либо ни по одной.
    if p_on < (select max(e.occurred_on) from public.vehicle_dfz_events e
                where e.organization_id = d.organization_id and e.vehicle_id = d.vehicle_id
                  and e.voided_at is null) then
      raise exception 'before_last' using errcode = '22023';
    end if;

    insert into public.vehicle_dfz_events
      (organization_id, vehicle_id, kind, occurred_on, source, recorded_by)
    values (d.organization_id, d.vehicle_id, 'holder_phone_changed', p_on, 'human', v_uid)
    returning id into v_parent;

    insert into public.vehicle_dfz_events
      (organization_id, vehicle_id, kind, employee_id, occurred_on, parent_event_id, source, recorded_by)
    select d.organization_id, d.vehicle_id, 'copy_revoked', l.employee_id, p_on, v_parent, 'system', v_uid
      from (
        select distinct on (e.employee_id) e.employee_id, e.kind
          from public.vehicle_dfz_events e
         where e.organization_id = d.organization_id and e.vehicle_id = d.vehicle_id
           and e.voided_at is null
           and e.kind in ('copy_issued', 'copy_confirmed', 'copy_revoked', 'copy_waived')
         order by e.employee_id, e.occurred_on desc, e.created_at desc, e.id desc
      ) l
     where l.kind in ('copy_issued', 'copy_confirmed');

    update public.vehicle_dfz
       set state = 'invalid', invalidated_on = p_on, updated_by = v_uid
     where vehicle_id = d.vehicle_id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.dfz_holder_phone_changed(uuid[], date) from public, anon;
grant execute on function public.dfz_holder_phone_changed(uuid[], date) to authenticated;

-- ── Переезд машины между локациями тянет DFZ ───────────────────────────────────
-- Тело — из 249 дословно, добавлены две строки рядом с vehicle_documents. Права на
-- функцию (132) create or replace сохраняет — как в 150, 174, 187, 249.
create or replace function public.move_vehicle_to_location(p_vehicle uuid, p_target uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_source uuid;
  v_company uuid;
  v_target_company uuid;
  v_fleet text;
  v_new_fleet text;
  v_driver uuid;
  v_driver_org uuid;
  v_unassigned boolean := false;
begin
  select organization_id, fleet_number, assigned_employee_id into v_source, v_fleet, v_driver
    from public.vehicles where id = p_vehicle for update;
  if v_source is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v_source = p_target then raise exception 'same_location' using errcode = '22023'; end if;
  select coalesce(parent_id, id) into v_company from public.organizations where id = v_source;
  select coalesce(parent_id, id) into v_target_company from public.organizations where id = p_target;
  if v_target_company is null or v_target_company <> v_company then
    raise exception 'other_company' using errcode = '42501';
  end if;
  perform public.company_admin_or_raise(v_company);

  -- Номер парка: занят в целевой — берём СВОБОДНЫЙ из её счётчика (174).
  -- Раньше здесь стоял `vehicle_seq + 1` без проверки: если это значение уже
  -- занимала машина, переехавшая прошлой пачкой, весь переезд падал на 23505.
  v_new_fleet := v_fleet;
  if exists (select 1 from public.vehicles where organization_id = p_target and fleet_number = v_fleet) then
    v_new_fleet := public.next_free_fleet_number(p_target);
  end if;

  -- Водитель из другой локации — закрепление снимаем.
  if v_driver is not null then
    select organization_id into v_driver_org from public.employees where id = v_driver;
    if v_driver_org is distinct from p_target then v_unassigned := true; end if;
  end if;

  -- keep_fleet_number (063) не даёт менять номер через UPDATE; переезд — единственное
  -- законное исключение, и триггер пропускает его по локальному флагу транзакции.
  perform set_config('kepwise.renumber', 'on', true);
  update public.vehicles
     set organization_id = p_target,
         fleet_number = v_new_fleet,
         assigned_employee_id = case when v_unassigned then null else assigned_employee_id end
   where id = p_vehicle;
  perform set_config('kepwise.renumber', 'off', true);

  update public.vehicle_documents set organization_id = p_target where vehicle_id = p_vehicle;
  -- 283: Digitaler Fahrzeugschein едет за машиной — состояние и журнал. employee_id
  -- держателя копии из старой локации остаётся: это и есть напоминание «dfz-stray».
  update public.vehicle_dfz set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_dfz_events set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_tasks set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_odometer_entries set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_status_events set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_inspections set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_damage_inspections set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_damage_repairs set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_handovers set organization_id = p_target where vehicle_id = p_vehicle;
  -- 150: снятый водитель больше не ездит на машине — открытое закрепление закрываем
  -- моментом переезда, иначе история («кто ездил») показывала бы его по сей день.
  -- Машина без водителя с открытой строкой (висящая запись) закрывается тем же.
  if v_unassigned or v_driver is null then
    update public.vehicle_assignments
       set released_at = now()
     where vehicle_id = p_vehicle and released_at is null;
  end if;
  -- 150: смену organization_id истории страж пропускает только под флагом переезда.
  perform set_config('kepwise.move', 'on', true);
  update public.vehicle_assignments set organization_id = p_target where vehicle_id = p_vehicle;
  perform set_config('kepwise.move', 'off', true);
  update public.vehicle_telematics_map set organization_id = p_target where vehicle_id = p_vehicle;
  update public.fuel_entries set organization_id = p_target where vehicle_id = p_vehicle;
  -- 249: ремонт принадлежит машине и едет за ней — и открытый тоже (этап и статус
  -- машины переезд не трогает). Машина к этой строке уже в целевой локации: страж 247
  -- (repair_company_sync) сверяет организацию ремонта с машиной только на вставке и
  -- смене vehicle_id, а company_id пересчитывает сам — фирма та же, значение прежнее.
  update public.repairs set organization_id = p_target where vehicle_id = p_vehicle;
  update public.insurance_policies set organization_id = p_target where vehicle_id = p_vehicle;
  update public.notifications set organization_id = p_target where vehicle_id = p_vehicle;
  -- 249: склад мастерской — на фирме (246): workshop_items и workshop_movements
  -- ключуются company_id и при переезде не меняются; движение знает свой ремонт
  -- через repair_part_id. Журнал этапов (repair_stage_events) и сбросы пунктов
  -- (repair_service_resets) тоже на company_id — колонки organization_id у них нет,
  -- переносить нечего.
  -- 162: штраф едет за машиной.
  update public.fines set organization_id = p_target where vehicle_id = p_vehicle;
  -- 164: ДТП едет за машиной. При переезде ЧЕЛОВЕКА ДТП остаётся с машиной, а
  -- driver_id продолжает указывать на него — как и у штрафа.
  update public.accidents set organization_id = p_target where vehicle_id = p_vehicle;

  -- Дочерние таблицы без vehicle_id — через родителя.
  update public.vehicle_damage_marks m set organization_id = p_target
    from public.vehicle_damage_inspections i
   where i.id = m.inspection_id and i.vehicle_id = p_vehicle;
  update public.vehicle_damage_signatures s set organization_id = p_target
    from public.vehicle_damage_inspections i
   where i.id = s.inspection_id and i.vehicle_id = p_vehicle;
  update public.vehicle_damage_inspection_completions c set organization_id = p_target
    from public.vehicle_damage_inspections i
   where i.id = c.inspection_id and i.vehicle_id = p_vehicle;
  update public.vehicle_damage_report_hashes h set organization_id = p_target
   where h.inspection_id in (select id from public.vehicle_damage_inspections where vehicle_id = p_vehicle)
      or h.repair_id in (select id from public.vehicle_damage_repairs where vehicle_id = p_vehicle);
  update public.vehicle_damage_repair_items it set organization_id = p_target
    from public.vehicle_damage_repairs r
   where r.id = it.repair_id and r.vehicle_id = p_vehicle;
  update public.vehicle_handover_signatures s set organization_id = p_target
    from public.vehicle_handovers h
   where h.id = s.handover_id and h.vehicle_id = p_vehicle;
  update public.vehicle_handover_photos p set organization_id = p_target
    from public.vehicle_handovers h
   where h.id = p.handover_id and h.vehicle_id = p_vehicle;
  update public.vehicle_handover_report_hashes rh set organization_id = p_target
    from public.vehicle_handovers h
   where h.id = rh.handover_id and h.vehicle_id = p_vehicle;
  update public.insurance_premiums pr set organization_id = p_target
    from public.insurance_policies pol
   where pol.id = pr.policy_id and pol.vehicle_id = p_vehicle;
  update public.insurance_files f set organization_id = p_target
    from public.insurance_policies pol
   where pol.id = f.policy_id and pol.vehicle_id = p_vehicle;
  -- 249: запчасти ремонта — и живые, и убранные (removed_at): строка не удаляется.
  update public.repair_parts rp set organization_id = p_target
    from public.repairs r
   where r.id = rp.repair_id and r.vehicle_id = p_vehicle;
  -- 162: файлы штрафа — через родителя.
  update public.fine_files ff set organization_id = p_target
    from public.fines fn
   where fn.id = ff.fine_id and fn.vehicle_id = p_vehicle;
  -- 164: подписи и связи с актами — через родителя.
  update public.accident_signatures s set organization_id = p_target
    from public.accidents a
   where a.id = s.accident_id and a.vehicle_id = p_vehicle;
  update public.accident_damage_inspections l set organization_id = p_target
    from public.accidents a
   where a.id = l.accident_id and a.vehicle_id = p_vehicle;
  -- 185: снимки ДТП — через родителя. Файлы остаются под префиксом старого
  -- депо (путь в check не зависит от organization_id); бланк и миниатюры
  -- проверяют путь по списку локаций компании.
  update public.accident_photos ph set organization_id = p_target
    from public.accidents a
   where a.id = ph.accident_id and a.vehicle_id = p_vehicle;

  return jsonb_build_object(
    'from', v_source, 'to', p_target,
    'fleet_number', v_new_fleet, 'fleet_number_before', v_fleet,
    'fleet_number_changed', v_new_fleet <> v_fleet,
    'driver_unassigned', v_unassigned
  );
end;
$function$;

commit;
