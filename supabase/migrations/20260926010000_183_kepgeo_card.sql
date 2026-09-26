-- supabase/migrations/20260926010000_183_kepgeo_card.sql
-- 183. Карточка машины KEPgeo: телеметрия в точках, журнал команд, комната
--      фирмы (спек 2026-09-26-kepgeo-full-transfer-design, § 6).
--
-- Зачем: до этого KEPwise показывал только карту (179/180); телеметрия,
-- блокировка, обновление, адрес и ссылка клиенту жили в веб-KEPgeo за своим
-- логином. Теперь `/v1/positions` отдаёт реле, напряжение, топливо/заряд,
-- online и одометр — они ложатся в ту же строку точки; команды идут из листа
-- машины через `/v1`, и у каждой команды остаётся след здесь.
--
-- Три решения:
--
-- 1. `organizations.kepgeo_room_id` — id комнаты (Traccar-менеджера) в
--    Telematic. Связка хранится с обеих сторон (в Telematic — `kepwiseOrgId`),
--    чтобы ни одна из них не «сшивалась по имени». Ставит только платформа,
--    как `kepgeo_enabled` (180): колоночный grant (128) колонку не выдаёт, а
--    триггер `organizations_column_rights` получает вторую ветку про неё.
--
-- 2. Телеметрия — новые nullable-колонки в `vehicle_positions`, не отдельная
--    таблица: это то же «последнее состояние машины», перезаписывается тем же
--    кроном. `online boolean null`: null = провайдер статус не знает (как
--    `ignition` в 179), не «офлайн». `odometer_km` — только CAN (obdOdometer):
--    `totalDistance` Traccar — не пробег (та же ошибка, что чинили в
--    `/v1/readings`). `blocked_by_schedule_at` — пометка ночного графика, мета
--    расписания, а не состояние реле: реле опущено → машина не заблокирована,
--    даже если пометка висит (залипает до первой поездки).
--
-- 3. `kepgeo_command_log` — append-only журнал команд из KEPwise: кто, какую
--    машину, что, чем кончилось. Traccar видит действие от служебного
--    аккаунта; человека знает только этот журнал (+ `X-Actor` в журнале
--    Telematic). ПИШЕТ ТОЛЬКО СЕРВИСНЫЙ КЛЮЧ после гарда в action: строка
--    `pending` до вызова, исход после. Пользовательских политик записи нет
--    намеренно — и insert, и update: если бы insert шёл под пользователем, а
--    action упал бы после него, команда осталась бы без исхода; append-only
--    (без update-политики) не дал бы его дописать. Поэтому `revoke update,
--    delete` не нужен — без политики право у `authenticated` мертво, а
--    TRUNCATE отозван по умолчанию с 108. `command` без CHECK: справочник
--    команд — в коде (block/unblock/refresh/share/…), новый этап не должен
--    тянуть миграцию ради одной строки.
--
-- Строка журнала — у организации ТОЧКИ (депо), как у `vehicle_positions`:
-- депо видит свои команды по RLS. Ключ и комната — у компании
-- (`parent_id ?? id`), это решает action.
-- Модуль доступа: 'kepgeo' (чтение); RLS-паттерн 179/180.

begin;
set local lock_timeout = '5s';

-- ═══ 1. Комната фирмы в Telematic ════════════════════════════════════════
alter table public.organizations
  add column if not exists kepgeo_room_id integer;

comment on column public.organizations.kepgeo_room_id is
  'Id комнаты (Traccar-менеджера) фирмы в Telematic/KEPgeo (183). Ставит только платформа; у депо не используется.';

-- Одна комната — одна фирма (сторож миграции 26.09): без уникальности
-- «Привязать к…» в кабинете могло бы посадить фирму B на комнату фирмы A, и
-- «Отключить» у B гасило бы карту A. Частичный индекс: null у всех остальных.
create unique index organizations_kepgeo_room_uidx
  on public.organizations (kepgeo_room_id) where kepgeo_room_id is not null;

-- Триггер прав по колонкам (149/180): вторая платформенная колонка.
-- Тело — целиком, как в 180 (create or replace заменяет функцию полностью).
create or replace function public.organizations_column_rights()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_is_head boolean := old.parent_id is null;
begin
  -- Миграции (без JWT) и сервисный ключ платформы. PostgREST выставляет
  -- claims и сервисному ключу — с ролью service_role; пустая строка в jsonb не
  -- приводится, отсюда nullif.
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role' then
    return new;
  end if;
  -- Согласия подписывает клиент своим аккаунтом: не сессия поддержки, не право.
  if (new.support_access_enabled is distinct from old.support_access_enabled
      or new.support_consent_at is distinct from old.support_consent_at
      or new.avv_accepted_at is distinct from old.avv_accepted_at
      or new.avv_accepted_by is distinct from old.avv_accepted_by
      or new.avv_accepted_ip is distinct from old.avv_accepted_ip)
     and new.id not in (select public.admin_org_ids_direct()) then
    raise exception 'forbidden_consent' using errcode = '42501';
  end if;
  -- Флаг KEPgeo (180) и комната KEPgeo (183) — только платформа: у фирмы права
  -- на них нет ни у кого. Колоночный grant их и так не выдаёт; здесь — чтобы
  -- защита не держалась на одном списке, который однажды расширят.
  if (new.kepgeo_enabled is distinct from old.kepgeo_enabled
      or new.kepgeo_room_id is distinct from old.kepgeo_room_id)
     and not public.is_platform_admin() then
    raise exception 'forbidden_platform_flag' using errcode = '42501';
  end if;
  if public.is_platform_admin() then
    return new;
  end if;
  -- Право одно на всю компанию: держатель, состоящий только в дочерней
  -- локации, правит и строку головной (неделя отпуска, имя фирмы) —
  -- поэтому для головной проверяем по компании (edit_company_ids).
  if ((v_is_head and new.name is distinct from old.name)
      or new.timezone is distinct from old.timezone
      or new.inspection_interval_months is distinct from old.inspection_interval_months
      or new.damage_report_email is distinct from old.damage_report_email
      or new.vacation_week is distinct from old.vacation_week)
     and new.id not in (select public.admin_or_edit_org_ids('org'))
     and not (v_is_head and new.id in (select public.edit_company_ids('org'))) then
    raise exception 'forbidden_org_settings' using errcode = '42501';
  end if;
  if ((not v_is_head and new.name is distinct from old.name)
      or new.location_name is distinct from old.location_name
      or new.federal_state is distinct from old.federal_state)
     and new.id not in (select public.admin_or_edit_org_ids('depots'))
     and not (v_is_head and new.id in (select public.edit_company_ids('depots'))) then
    raise exception 'forbidden_depot_settings' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.organizations_column_rights() from public, anon, authenticated;

-- ═══ 2. Телеметрия в точках ══════════════════════════════════════════════
alter table public.vehicle_positions
  add column if not exists relay boolean,                        -- реле поднято (out1 / io179); null = неизвестно
  add column if not exists power_v numeric(5,2),                 -- напряжение бортсети, В
  add column if not exists fuel_percent numeric(5,1),            -- топливо, % (ДВС)
  add column if not exists charge_percent numeric(5,1),          -- заряд, % (электро)
  add column if not exists charging boolean,                     -- на зарядке
  add column if not exists online boolean,                       -- device.status == online; null = статус неизвестен
  add column if not exists last_update_at timestamptz,           -- device.lastUpdate — последний контакт трекера
  add column if not exists odometer_km integer,                  -- ТОЛЬКО CAN (obdOdometer); totalDistance — не пробег
  add column if not exists blocked_by_schedule_at timestamptz;   -- пометка ночного графика; не состояние реле

comment on column public.vehicle_positions.online is
  'Трекер на связи по данным провайдера; null — статус неизвестен (не «офлайн»).';
comment on column public.vehicle_positions.odometer_km is
  'Пробег с CAN-шины (obdOdometer). totalDistance Traccar сюда не пишем: это не пробег.';
comment on column public.vehicle_positions.blocked_by_schedule_at is
  'Отметка autoBlockedAt ночного графика. Мета расписания: при опущенном реле машина НЕ заблокирована.';

-- ═══ 3. Журнал команд ════════════════════════════════════════════════════
create table public.kepgeo_command_log (
  id uuid primary key default gen_random_uuid(),
  -- Организация точки (депо), как у vehicle_positions: депо видит свои команды.
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Машина парка на момент команды; может уйти (архив/удаление) — строка остаётся.
  vehicle_id uuid references public.vehicles (id) on delete set null,
  -- Постоянный номер машины у провайдера (veh_N) и госномер на момент команды:
  -- журнал читается и через год, когда сшивки с парком уже нет.
  external_id text not null,
  plate text not null default '',
  -- Справочник в коде: block | unblock | refresh | share | share_revoke | …
  command text not null,
  -- Кто нажал. Аккаунт может быть удалён — имя остаётся текстом.
  actor_user_id uuid references auth.users (id) on delete set null,
  actor_name text not null default '',
  requested_at timestamptz not null default now(),
  finished_at timestamptz,
  -- pending → ok | queued | refused | unconfirmed | error
  outcome text not null default 'pending',
  -- Причина отказа / текст ошибки / что вернул провайдер — словами для журнала.
  message text not null default ''
);

comment on table public.kepgeo_command_log is
  'Журнал команд KEPgeo из KEPwise (183): кто, какую машину, что, чем кончилось. Append-only, пишет только сервисный ключ.';

create index kepgeo_command_log_org_idx
  on public.kepgeo_command_log (organization_id, requested_at desc);
create index kepgeo_command_log_vehicle_idx
  on public.kepgeo_command_log (vehicle_id) where vehicle_id is not null;

alter table public.kepgeo_command_log enable row level security;

-- Чтение — право «KEPgeo» и флаг компании (как точки в 180). Паттерн 083/116.
create policy "kepgeo can read kepgeo_command_log"
  on public.kepgeo_command_log for select to authenticated
  using (
    organization_id in (select public.member_org_ids())
    and organization_id in (select public.module_org_ids('kepgeo'))
    and organization_id in (select public.kepgeo_org_ids())
  );

-- insert/update/delete-политик нет намеренно: пишет только сервисный ключ
-- (см. шапку, решение 3).

-- Append-only и от собственного кода (сторож миграции 26.09): сервисный ключ
-- ходит мимо RLS, и `.update({outcome}).eq("organization_id", …)` без `.eq("id")`
-- переписал бы исход всей истории фирмы — без ошибки, «затронуто N». Триггер
-- пускает ровно один переход: строка `pending` получает исход, время и текст;
-- всё остальное (кто, что, когда) — неизменно, повторный исход — отказ,
-- удаление — отказ. Каскады (удаление организации, set null у машины и
-- аккаунта) идут внутри чужого триггера — `pg_trigger_depth() > 0` — и
-- проходят: иначе удалить машину с историей команд стало бы невозможно.
create or replace function public.kepgeo_command_log_append_only()
returns trigger language plpgsql as $$
begin
  if pg_trigger_depth() > 1 then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' then
    raise exception 'kepgeo_command_log_append_only' using errcode = '42501';
  end if;
  if old.outcome <> 'pending'
     or new.outcome = 'pending'
     or new.id is distinct from old.id
     or new.organization_id is distinct from old.organization_id
     or new.vehicle_id is distinct from old.vehicle_id
     or new.external_id is distinct from old.external_id
     or new.plate is distinct from old.plate
     or new.command is distinct from old.command
     or new.actor_user_id is distinct from old.actor_user_id
     or new.actor_name is distinct from old.actor_name
     or new.requested_at is distinct from old.requested_at then
    raise exception 'kepgeo_command_log_append_only' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.kepgeo_command_log_append_only() from public, anon, authenticated;

create trigger kepgeo_command_log_append_only
before update or delete on public.kepgeo_command_log
for each row execute function public.kepgeo_command_log_append_only();

commit;
