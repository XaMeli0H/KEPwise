-- 232. «Рабочее время и минималка» (Arbeitszeit & Mindestlohn), этап 1: таблицы,
-- права, функции записи и чтения, ставки минималки, журнал.
--
-- Зачем: водители заполняют бумажный лист DATEV за месяц, бухгалтер переносит
-- часы каждого дня в Excel и в голове сверяет оплату с минималкой. § 17 MiLoG
-- (логистика названа в § 2a SchwarzArbG) требует Beginn, Ende и Dauer каждого
-- дня, запись не позже 7-го дня и хранение 2 года. Спек:
-- docs/superpowers/specs/2026-10-07-worktime-mindestlohn-design.md (§ 3.1, 5, 6, 7).
--
-- Решения владельца 07.10 (спек § 2, § 5.4, § 7.5) и что из них следует здесь:
--   • запись — ТОЛЬКО функциями security definer (§ 5.2): у authenticated на все
--     таблицы есть лишь SELECT. Каждая пишущая функция проверяет право
--     `worktime` (edit_org_ids, через verified_uid — правило 197), что каждый
--     сотрудник принадлежит этой организации ('not_found'), сама ставит source
--     и считает net_minutes, требует причину, если месяц уже выгружен
--     ('reason_required'), и в той же транзакции пишет событие в журнал;
--   • журнал `worktime_events` только дописывается. Событие хранит actor_name —
--     снимок имени на момент правки: удалённый аккаунт не стирает «кто
--     исправил». Отмена пакета пишет НОВЫЕ события `batch_undone`, журнал не
--     правится. Удаляет события только сброс по сроку хранения
--     (worktime_purge_expired, флаг kepwise.worktime_purge, § 7.5) и удаление
--     фирмы целиком (флаг kepwise.org_delete, 164);
--   • ключ дня — (employee_id, work_date) без организации: переезд A → B → A не
--     даёт двух записей на дату (§ 5.1). Учёт едет за сотрудником при переезде
--     (move_employee_to_location, § 7.3);
--   • внешние ключи дней, журнала и месяца сотрудника на employees — `on delete
--     restrict`: учёт времени не исчезает каскадом (ст. 17 (3) b DSGVO, § 7.4).
--     Ставки и настройки учёта — условия договора, уходят с сотрудником
--     (`cascade`);
--   • select-политики — для членов фирмы с правом `worktime` и БЕЗ
--     платформенного обхода (`not is_platform_admin()`, как 038/215). Экраны
--     читают функциями worktime_month / worktime_employee_month: у бухгалтера с
--     одним правом `worktime` политики employees/leaves/sick_leaves отдают ноль
--     строк (прогулка 07.10). Провайдер (платформенный админ, не член фирмы)
--     видит часы ТОЛЬКО с активной сессией поддержки в этой локации
--     (worktime_require → current_user_has_module, правило 197 / S8; без сессии —
--     'not_found'), и код `K` приходит как `X` («отсутствие, скрыто»), больничных
--     в отсутствиях нет, ставки и брутто — null (решение 038, ст. 9 DSGVO).
--     Писать ставки и брутто вслепую ему тоже нельзя ('support_session_forbidden');
--   • ставки минималки ведёт платформа (§ 5.4): `minimum_wage_rates` без
--     organization_id, читают все вошедшие, пишет только служебный ключ после
--     requirePlatform(). Только дописывается: ошибку отменяют с причиной;
--   • право `worktime` при выпуске получают все, у кого есть `hr`, тем же
--     уровнем, со строкой в audit_log (образец 207, но без условия головной
--     организации: право живёт в каждой локации);
--   • срок хранения — 2 года (§ 17 MiLoG). worktime_purge_expired отказывает
--     ('bad_input'), если граница моложе 2 лет (1-е число месяца «сейчас по
--     Берлину − 2 года»): ошибка в вызове не сотрёт живой учёт;
--   • удаление ДЕПО с учётом времени (дни или журнал) — отказ 'depot_has_worktime'
--     (delete_organization_cascade, как 'depot_has_fuel' 230): сначала людей
--     переводят, учёт едет с ними. Удаление компании целиком не задето;
--   • одна действующая ставка на дату (unique (employee_id, valid_from) where
--     voided_at is null) — 23505 в приложении = errWorktimePayTermsExists;
--   • S2, решение владельца 07.10: при обезличивании (ст. 17 DSGVO) ставки и
--     настройки учёта удаляются (worktime_erase_employee_pay), а суммы ставок и
--     брутто в событиях журнала (pay_terms_added / pay_terms_voided /
--     employee_month_set) ОСТАЮТСЯ: журнал неизменяем (аудит § 17 MiLoG), а
--     человека в нём уже не опознать — имя и данные сотрудника обезличены,
--     остаётся лишь employee_id без карточки. Сумма без человека — не
--     персональные данные; уходят вместе с журналом по сроку хранения.
--
-- Коды отказа (raise exception '<код>' using errcode = 'P0001'):
--   not_found, no_right, bad_input, code_with_times, negative_time,
--   target_has_days (DETAIL — даты через запятую), reason_required,
--   duration_too_long (Dauer дня > 24 ч или Summe месяца > 744 ч),
--   support_session_forbidden, already_voided, worktime_event_immutable,
--   pay_terms_immutable, minimum_wage_rate_immutable; delete_organization_cascade —
--   depot_has_worktime (errcode 2BP01, как depot_has_fuel).
--
-- Проверка после применения (облако):
--   select
--    (select count(*) from pg_class where relname in ('worktime_days','worktime_employee_months',
--       'worktime_months','worktime_employee_settings','employee_pay_terms','worktime_events',
--       'minimum_wage_rates') and relkind = 'r') as tables,                                         -- 7
--    (select count(*) from pg_trigger where tgname = 'zzz_org_change_guard'
--       and tgrelid::regclass::text in ('worktime_days','worktime_employee_months','worktime_months',
--         'worktime_employee_settings','employee_pay_terms','worktime_events')) as org_guards,       -- 6
--    has_table_privilege('authenticated', 'public.worktime_days', 'INSERT') as days_ins,            -- false
--    has_table_privilege('authenticated', 'public.worktime_events', 'UPDATE') as ev_upd,            -- false
--    has_table_privilege('authenticated', 'public.minimum_wage_rates', 'SELECT') as rates_sel,      -- true
--    has_function_privilege('authenticated', 'public.worktime_save_days(uuid,uuid,jsonb,text,text)', 'EXECUTE') as save, -- true
--    has_function_privilege('authenticated', 'public.worktime_require(uuid,text)', 'EXECUTE') as req, -- false
--    has_function_privilege('authenticated', 'public.worktime_purge_expired(date)', 'EXECUTE') as purge, -- false
--    (select count(*) from public.minimum_wage_rates where voided_at is null) as rates,            -- 4
--    (select prosrc like '%worktime_days%' from pg_proc
--      where oid = 'public.move_employee_to_location(uuid,uuid)'::regprocedure) as move_ext,        -- true
--    (select count(*) from pg_class where relname in ('worktime_days','worktime_employee_months',
--       'worktime_months','worktime_employee_settings','employee_pay_terms','worktime_events',
--       'minimum_wage_rates') and relkind = 'r' and relrowsecurity) as rls_on,                      -- 7
--    (select count(*) from pg_policies where schemaname = 'public' and tablename in ('worktime_days',
--       'worktime_employee_months','worktime_months','worktime_employee_settings',
--       'employee_pay_terms','worktime_events','minimum_wage_rates')) as policies,                   -- 7
--    has_function_privilege('authenticated', 'public.worktime_erase_employee_pay(uuid)', 'EXECUTE') as erase, -- false
--    has_function_privilege('anon', 'public.worktime_month(uuid,date)', 'EXECUTE') as anon_month,  -- false
--    (select prosrc like '%current_user_has_module%' from pg_proc
--      where oid = 'public.worktime_require(uuid,text)'::regprocedure) as require_s8,              -- true
--    (select prosrc like '%2 years%' from pg_proc
--      where oid = 'public.worktime_purge_expired(date)'::regprocedure) as purge_floor,            -- true
--    (select prosrc like '%depot_has_worktime%' from pg_proc
--      where oid = 'public.delete_organization_cascade(uuid)'::regprocedure) as depot_guard,       -- true
--    (select count(*) from pg_indexes where indexname = 'employee_pay_terms_active_from_key') as pay_uniq, -- 1
--    (select count(*) from public.organization_members where module_access ? 'worktime') as wt_members,  -- справочно
--    (select count(*) from public.audit_log where action = 'worktime_access_migrated') as wt_migrated;   -- справочно

begin;
set local lock_timeout = '5s';

-- ═══ 1. Таблицы организации (§ 5.1) ═════════════════════════════════════════

-- День сотрудника: текущее состояние. Пустой день = ряда нет.
create table if not exists public.worktime_days (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete restrict,
  work_date date not null,
  starts_at time,
  ends_at time,
  pause_minutes integer check (pause_minutes between 0 and 720),
  code text check (code in ('K', 'U', 'UU', 'F', 'SA', 'SU', 'WE', 'FREI')),
  absent_minutes integer check (absent_minutes between 0 and 1440),
  net_minutes integer check (net_minutes >= 0),
  written_minutes integer check (written_minutes between 0 and 1440),
  recorded_on date,
  source text not null check (source in ('manual', 'template', 'scan')),
  confirmed boolean not null default true,
  scan_id uuid,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint worktime_days_employee_date_key unique (employee_id, work_date),
  -- § 3.1: у полного дня без работы (U, UU, WE, FREI) времени нет.
  constraint worktime_days_code_without_times
    check (code not in ('U', 'UU', 'WE', 'FREI')
           or (starts_at is null and ends_at is null and pause_minutes is null)),
  -- Часы отсутствия — только у SA / SU.
  constraint worktime_days_absent_only_sa_su
    check (absent_minutes is null or code in ('SA', 'SU')),
  -- Пустой день хранится отсутствием ряда.
  constraint worktime_days_not_empty
    check (num_nonnulls(starts_at, ends_at, pause_minutes, code, absent_minutes, written_minutes) > 0)
);

comment on table public.worktime_days is
  '232: день сотрудника (Beginn/Pause/Ende/код). Пишут только функции worktime_*; клиенту — SELECT.';

create index if not exists worktime_days_org_date_idx
  on public.worktime_days (organization_id, work_date);

-- Сотрудник за месяц целиком.
create table if not exists public.worktime_employee_months (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete restrict,
  month date not null check (month = date_trunc('month', month)::date),
  written_total_minutes integer check (written_total_minutes between 0 and 44640),
  gross_cents integer check (gross_cents >= 0),
  paid_on date,
  note text,
  added_manually boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint worktime_employee_months_employee_month_key unique (employee_id, month)
);

create index if not exists worktime_employee_months_org_month_idx
  on public.worktime_employee_months (organization_id, month);

-- Месяц организации: дата выплаты для всех и отметка выгрузки.
create table if not exists public.worktime_months (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  month date not null check (month = date_trunc('month', month)::date),
  paid_on date,
  exported_at timestamptz,
  exported_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint worktime_months_org_month_key unique (organization_id, month)
);

-- Учёт ведётся / не ведётся (оклад выше порога MiLoDokV, Gesellschafter-GF…).
create table if not exists public.worktime_employee_settings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  tracking boolean not null default true,
  reason text,
  updated_at timestamptz not null default now(),
  constraint worktime_employee_settings_employee_key unique (employee_id)
);

create index if not exists worktime_employee_settings_org_idx
  on public.worktime_employee_settings (organization_id);

-- Ставка или оклад: только дописывается, ошибку отменяют с причиной.
create table if not exists public.employee_pay_terms (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  valid_from date not null,
  kind text not null check (kind in ('hourly', 'monthly')),
  amount_cents integer not null check (amount_cents > 0),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid references auth.users (id) on delete set null,
  void_reason text,
  constraint employee_pay_terms_void_has_reason
    check (voided_at is null or nullif(btrim(void_reason), '') is not null)
);

create index if not exists employee_pay_terms_org_employee_idx
  on public.employee_pay_terms (organization_id, employee_id, valid_from);
create index if not exists employee_pay_terms_employee_idx
  on public.employee_pay_terms (employee_id);
-- Одна действующая ставка на дату: две неотменённые с одним valid_from дали бы
-- вердикту минималки случайный выбор. Ошибку исправляют отменой и новой записью
-- (addPayTerms переводит 23505 в errWorktimePayTermsExists).
create unique index if not exists employee_pay_terms_active_from_key
  on public.employee_pay_terms (employee_id, valid_from) where voided_at is null;

-- Журнал: только дописывается. Событие month_exported хранит в after итоги по
-- каждому сотруднику на момент выгрузки ({employee_id: minutes}).
create table if not exists public.worktime_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  kind text not null check (kind in (
    'day_set', 'day_cleared', 'days_moved', 'days_confirmed', 'employee_month_set',
    'month_set', 'pay_terms_added', 'pay_terms_voided', 'settings_set', 'month_exported',
    'batch_undone')),
  batch_id uuid not null,
  employee_id uuid references public.employees (id) on delete restrict,
  work_date date,
  month date not null check (month = date_trunc('month', month)::date),
  before jsonb,
  after jsonb,
  source text check (source in ('manual', 'template', 'scan')),
  reason text,
  scan_id uuid,
  actor uuid references auth.users (id) on delete set null,
  actor_name text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists worktime_events_org_month_idx
  on public.worktime_events (organization_id, month);
create index if not exists worktime_events_batch_idx
  on public.worktime_events (batch_id);
-- Под внешний ключ restrict: удаление сотрудника иначе сканировало бы журнал.
create index if not exists worktime_events_employee_idx
  on public.worktime_events (employee_id, month) where employee_id is not null;

-- ═══ 2. Ставки минималки (§ 5.4) — платформенная таблица ═══════════════════
create table if not exists public.minimum_wage_rates (
  id uuid primary key default gen_random_uuid(),
  valid_from date not null,
  wage_cents integer not null check (wage_cents > 0),
  minijob_limit_cents integer not null check (minijob_limit_cents > 0),
  source text not null default '',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid references auth.users (id) on delete set null,
  void_reason text,
  constraint minimum_wage_rates_void_has_reason
    check (voided_at is null or nullif(btrim(void_reason), '') is not null)
);

create unique index if not exists minimum_wage_rates_valid_from_key
  on public.minimum_wage_rates (valid_from) where voided_at is null;

comment on table public.minimum_wage_rates is
  '232: ставки минималки и граница минджоба. Ведёт платформа (служебный ключ после requirePlatform), только дописывается; ошибку отменяют с причиной.';

-- ═══ 3. Триггеры: updated_at, страж организации, неизменность ══════════════
drop trigger if exists worktime_days_set_updated_at on public.worktime_days;
create trigger worktime_days_set_updated_at
  before update on public.worktime_days
  for each row execute function public.set_updated_at();

drop trigger if exists worktime_employee_months_set_updated_at on public.worktime_employee_months;
create trigger worktime_employee_months_set_updated_at
  before update on public.worktime_employee_months
  for each row execute function public.set_updated_at();

drop trigger if exists worktime_months_set_updated_at on public.worktime_months;
create trigger worktime_months_set_updated_at
  before update on public.worktime_months
  for each row execute function public.set_updated_at();

drop trigger if exists worktime_employee_settings_set_updated_at on public.worktime_employee_settings;
create trigger worktime_employee_settings_set_updated_at
  before update on public.worktime_employee_settings
  for each row execute function public.set_updated_at();

-- Журнал: только дописывается (образец inventory_events_append_only, 223).
create or replace function public.worktime_events_append_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    -- Сброс по сроку хранения (§ 7.5) и удаление фирмы целиком (164).
    if coalesce(current_setting('kepwise.worktime_purge', true), '') = 'on'
       or coalesce(current_setting('kepwise.org_delete', true), '') = 'on' then
      return old;
    end if;
    -- Каскад от удалённой организации.
    if not exists (select 1 from public.organizations o where o.id = old.organization_id) then
      return old;
    end if;
    raise exception 'worktime_event_immutable' using errcode = 'P0001';
  end if;

  -- Удаление аккаунта обнуляет actor (on delete set null); остальная строка прежняя.
  if pg_trigger_depth() > 1
     and new.actor is null
     and (to_jsonb(new) - 'actor') = (to_jsonb(old) - 'actor') then
    return new;
  end if;

  -- Переезд сотрудника в другую локацию (move_employee_to_location): журнал едет с ним.
  if coalesce(current_setting('kepwise.move', true), '') = 'on'
     and (to_jsonb(new) - 'organization_id') = (to_jsonb(old) - 'organization_id') then
    return new;
  end if;

  raise exception 'worktime_event_immutable' using errcode = 'P0001';
end;
$$;

revoke all on function public.worktime_events_append_only() from public, anon, authenticated;

drop trigger if exists worktime_events_append_only on public.worktime_events;
create trigger worktime_events_append_only
  before update or delete on public.worktime_events
  for each row execute function public.worktime_events_append_only();

-- Ставки сотрудника: только дописываются; правка — лишь отмена (один раз),
-- обнуление ссылок на аккаунт каскадом и переезд под флагом. Удаление — только
-- каскадом с сотрудником или фирмой, либо при обезличивании сотрудника
-- (ст. 17 DSGVO, решение владельца 07.10) — флаг kepwise.pay_erase ставит только
-- worktime_erase_employee_pay, доступная одному service_role.
create or replace function public.employee_pay_terms_append_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    if coalesce(current_setting('kepwise.org_delete', true), '') = 'on'
       or coalesce(current_setting('kepwise.pay_erase', true), '') = 'on'
       or not exists (select 1 from public.employees e where e.id = old.employee_id)
       or not exists (select 1 from public.organizations o where o.id = old.organization_id) then
      return old;
    end if;
    raise exception 'pay_terms_immutable' using errcode = 'P0001';
  end if;

  if pg_trigger_depth() > 1
     and (new.created_by is null or new.created_by is not distinct from old.created_by)
     and (new.voided_by is null or new.voided_by is not distinct from old.voided_by)
     and (to_jsonb(new) - 'created_by' - 'voided_by') = (to_jsonb(old) - 'created_by' - 'voided_by') then
    return new;
  end if;

  if coalesce(current_setting('kepwise.move', true), '') = 'on'
     and (to_jsonb(new) - 'organization_id') = (to_jsonb(old) - 'organization_id') then
    return new;
  end if;

  if old.voided_at is null and new.voided_at is not null
     and (to_jsonb(new) - 'voided_at' - 'voided_by' - 'void_reason')
         = (to_jsonb(old) - 'voided_at' - 'voided_by' - 'void_reason') then
    return new;
  end if;

  raise exception 'pay_terms_immutable' using errcode = 'P0001';
end;
$$;

revoke all on function public.employee_pay_terms_append_only() from public, anon, authenticated;

drop trigger if exists employee_pay_terms_append_only on public.employee_pay_terms;
create trigger employee_pay_terms_append_only
  before update or delete on public.employee_pay_terms
  for each row execute function public.employee_pay_terms_append_only();

-- Обезличивание сотрудника (ст. 17 DSGVO): ставки и настройки учёта уходят вместе
-- с человеком (спек § 5.1). Единственный путь удалить ставки помимо каскада;
-- вызывает только сервер (employee-data.ts) сервисным ключом.
create or replace function public.worktime_erase_employee_pay(p_employee uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prev text := coalesce(current_setting('kepwise.pay_erase', true), '');
begin
  perform set_config('kepwise.pay_erase', 'on', true);
  delete from public.employee_pay_terms where employee_id = p_employee;
  delete from public.worktime_employee_settings where employee_id = p_employee;
  perform set_config('kepwise.pay_erase', v_prev, true);
end;
$$;

revoke all on function public.worktime_erase_employee_pay(uuid) from public, anon, authenticated;
grant execute on function public.worktime_erase_employee_pay(uuid) to service_role;

-- Ставки минималки: то же для служебного ключа платформы (RLS он обходит —
-- держит только триггер). Удаления нет вовсе.
create or replace function public.minimum_wage_rates_append_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'minimum_wage_rate_immutable' using errcode = 'P0001';
  end if;

  if pg_trigger_depth() > 1
     and (new.created_by is null or new.created_by is not distinct from old.created_by)
     and (new.voided_by is null or new.voided_by is not distinct from old.voided_by)
     and (to_jsonb(new) - 'created_by' - 'voided_by') = (to_jsonb(old) - 'created_by' - 'voided_by') then
    return new;
  end if;

  if old.voided_at is null and new.voided_at is not null
     and (to_jsonb(new) - 'voided_at' - 'voided_by' - 'void_reason')
         = (to_jsonb(old) - 'voided_at' - 'voided_by' - 'void_reason') then
    return new;
  end if;

  raise exception 'minimum_wage_rate_immutable' using errcode = 'P0001';
end;
$$;

revoke all on function public.minimum_wage_rates_append_only() from public, anon, authenticated;

drop trigger if exists minimum_wage_rates_append_only on public.minimum_wage_rates;
create trigger minimum_wage_rates_append_only
  before update or delete on public.minimum_wage_rates
  for each row execute function public.minimum_wage_rates_append_only();

-- Страж 194 на всех шести таблицах организации.
drop trigger if exists zzz_org_change_guard on public.worktime_days;
create trigger zzz_org_change_guard before update on public.worktime_days
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.worktime_employee_months;
create trigger zzz_org_change_guard before update on public.worktime_employee_months
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.worktime_months;
create trigger zzz_org_change_guard before update on public.worktime_months
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.worktime_employee_settings;
create trigger zzz_org_change_guard before update on public.worktime_employee_settings
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.employee_pay_terms;
create trigger zzz_org_change_guard before update on public.employee_pay_terms
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.worktime_events;
create trigger zzz_org_change_guard before update on public.worktime_events
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

-- ═══ 4. RLS и права ═════════════════════════════════════════════════════════
-- Только чтение: член фирмы с правом `worktime`, без платформенного обхода.
alter table public.worktime_days enable row level security;
alter table public.worktime_employee_months enable row level security;
alter table public.worktime_months enable row level security;
alter table public.worktime_employee_settings enable row level security;
alter table public.employee_pay_terms enable row level security;
alter table public.worktime_events enable row level security;
alter table public.minimum_wage_rates enable row level security;

drop policy if exists "worktime can read days" on public.worktime_days;
create policy "worktime can read days"
  on public.worktime_days for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('worktime'))
     and not (select public.is_platform_admin()));
revoke all on public.worktime_days from anon, authenticated;
grant select on public.worktime_days to authenticated;

drop policy if exists "worktime can read employee months" on public.worktime_employee_months;
create policy "worktime can read employee months"
  on public.worktime_employee_months for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('worktime'))
     and not (select public.is_platform_admin()));
revoke all on public.worktime_employee_months from anon, authenticated;
grant select on public.worktime_employee_months to authenticated;

drop policy if exists "worktime can read months" on public.worktime_months;
create policy "worktime can read months"
  on public.worktime_months for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('worktime'))
     and not (select public.is_platform_admin()));
revoke all on public.worktime_months from anon, authenticated;
grant select on public.worktime_months to authenticated;

drop policy if exists "worktime can read employee settings" on public.worktime_employee_settings;
create policy "worktime can read employee settings"
  on public.worktime_employee_settings for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('worktime'))
     and not (select public.is_platform_admin()));
revoke all on public.worktime_employee_settings from anon, authenticated;
grant select on public.worktime_employee_settings to authenticated;

drop policy if exists "worktime can read pay terms" on public.employee_pay_terms;
create policy "worktime can read pay terms"
  on public.employee_pay_terms for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('worktime'))
     and not (select public.is_platform_admin()));
revoke all on public.employee_pay_terms from anon, authenticated;
grant select on public.employee_pay_terms to authenticated;

drop policy if exists "worktime can read events" on public.worktime_events;
create policy "worktime can read events"
  on public.worktime_events for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('worktime'))
     and not (select public.is_platform_admin()));
revoke all on public.worktime_events from anon, authenticated;
grant select on public.worktime_events to authenticated;

-- Ставки минималки: читают все вошедшие, записи у authenticated нет.
drop policy if exists "signed in can read minimum wage rates" on public.minimum_wage_rates;
create policy "signed in can read minimum wage rates"
  on public.minimum_wage_rates for select to authenticated
  using (true);
revoke all on public.minimum_wage_rates from anon, authenticated;
grant select on public.minimum_wage_rates to authenticated;

-- ═══ 5. Внутренние помощники (клиенту не выданы) ═══════════════════════════

-- Право на локацию: 'view' — видно, 'edit' — правка. 'view' — через
-- current_user_has_module (197, S8): член фирмы с правом `worktime` (или владелец,
-- админ), провайдер — ТОЛЬКО с активной сессией поддержки в этой локации. Пара
-- member_org_ids ∩ module_org_ids пускала платформенного админа во все фирмы без
-- сессии: часы и коды всех водителей всех клиентов читались одним вызовом.
-- 'edit' — edit_org_ids (провайдер там тоже только с сессией).
create or replace function public.worktime_require(p_org uuid, p_level text)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_org is null
     or not coalesce(public.current_user_has_module(p_org, 'worktime'), false) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if p_level = 'edit'
     and not (p_org in (select public.edit_org_ids('worktime'))) then
    raise exception 'no_right' using errcode = 'P0001';
  end if;
end;
$$;

revoke all on function public.worktime_require(uuid, text) from public, anon, authenticated;

-- Провайдер (платформенный админ, не член фирмы): маска кодов K, ставок и брутто.
create or replace function public.worktime_is_masked(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_platform_admin()
     and not exists (select 1 from public.member_org_ids_direct() d where d = p_org);
$$;

revoke all on function public.worktime_is_masked(uuid) from public, anon, authenticated;

-- Сотрудник принадлежит организации (и держим строку от переезда до конца транзакции).
create or replace function public.worktime_assert_employee(p_org uuid, p_employee uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform 1 from public.employees e
   where e.id = p_employee and e.organization_id = p_org
   for share;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
end;
$$;

revoke all on function public.worktime_assert_employee(uuid, uuid) from public, anon, authenticated;

-- Выгруженный месяц без причины не правится (§ 5.2, решение 12).
create or replace function public.worktime_assert_reason(p_org uuid, p_month date, p_reason text)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if nullif(btrim(coalesce(p_reason, '')), '') is null
     and exists (select 1 from public.worktime_months m
                  where m.organization_id = p_org
                    and m.month = date_trunc('month', p_month)::date
                    and m.exported_at is not null) then
    raise exception 'reason_required' using errcode = 'P0001';
  end if;
end;
$$;

revoke all on function public.worktime_assert_reason(uuid, date, text) from public, anon, authenticated;

-- Имя автора на момент правки: имя профиля, иначе почта.
create or replace function public.worktime_actor_name(p_uid uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select coalesce(nullif(btrim(p.full_name), ''), u.email::text)
       from auth.users u
       left join public.profiles p on p.id = u.id
      where u.id = p_uid),
    '');
$$;

revoke all on function public.worktime_actor_name(uuid) from public, anon, authenticated;

-- Снимок дня для журнала (before / after). null — дня нет.
create or replace function public.worktime_day_snapshot(w public.worktime_days)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select case when w.work_date is null then null else jsonb_build_object(
    'starts_at', w.starts_at,
    'ends_at', w.ends_at,
    'pause_minutes', w.pause_minutes,
    'code', w.code,
    'absent_minutes', w.absent_minutes,
    'net_minutes', w.net_minutes,
    'written_minutes', w.written_minutes,
    'recorded_on', w.recorded_on,
    'source', w.source,
    'confirmed', w.confirmed,
    'scan_id', w.scan_id) end;
$$;

revoke all on function public.worktime_day_snapshot(public.worktime_days) from public, anon, authenticated;

-- Текущий снимок дня сотрудника.
create or replace function public.worktime_day_now(p_employee uuid, p_date date)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select public.worktime_day_snapshot(d)
    from public.worktime_days d
   where d.employee_id = p_employee and d.work_date = p_date;
$$;

revoke all on function public.worktime_day_now(uuid, date) from public, anon, authenticated;

-- Снимок сотрудника за месяц.
create or replace function public.worktime_employee_month_snapshot(m public.worktime_employee_months)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select case when m.month is null then null else jsonb_build_object(
    'written_total_minutes', m.written_total_minutes,
    'gross_cents', m.gross_cents,
    'paid_on', m.paid_on,
    'note', m.note,
    'added_manually', m.added_manually) end;
$$;

revoke all on function public.worktime_employee_month_snapshot(public.worktime_employee_months) from public, anon, authenticated;

-- Запись события журнала. Автор — по JWT (verified_uid), имя — снимком.
create or replace function public.worktime_log(
  p_org uuid, p_kind text, p_batch uuid, p_employee uuid, p_work_date date, p_month date,
  p_before jsonb, p_after jsonb, p_source text, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.verified_uid();
begin
  insert into public.worktime_events
    (organization_id, kind, batch_id, employee_id, work_date, month, before, after,
     source, reason, actor, actor_name)
  values
    (p_org, p_kind, p_batch, p_employee, p_work_date,
     date_trunc('month', coalesce(p_month, p_work_date))::date,
     p_before, p_after, p_source, nullif(btrim(coalesce(p_reason, '')), ''),
     v_uid, case when v_uid is null then '' else public.worktime_actor_name(v_uid) end);
end;
$$;

revoke all on function public.worktime_log(uuid, text, uuid, uuid, date, date, jsonb, jsonb, text, text)
  from public, anon, authenticated;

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
    (organization_id, employee_id, work_date, starts_at, ends_at, pause_minutes, code,
     absent_minutes, net_minutes, written_minutes, recorded_on, source, confirmed, scan_id, updated_by)
  values
    (p_org, p_employee, p_date,
     (p_snap ->> 'starts_at')::time, (p_snap ->> 'ends_at')::time,
     (p_snap ->> 'pause_minutes')::integer, p_snap ->> 'code',
     (p_snap ->> 'absent_minutes')::integer, (p_snap ->> 'net_minutes')::integer,
     (p_snap ->> 'written_minutes')::integer, (p_snap ->> 'recorded_on')::date,
     coalesce(p_snap ->> 'source', 'manual'), coalesce((p_snap ->> 'confirmed')::boolean, true),
     (p_snap ->> 'scan_id')::uuid, public.verified_uid())
  on conflict (employee_id, work_date) do update
     set starts_at = excluded.starts_at,
         ends_at = excluded.ends_at,
         pause_minutes = excluded.pause_minutes,
         code = excluded.code,
         absent_minutes = excluded.absent_minutes,
         net_minutes = excluded.net_minutes,
         written_minutes = excluded.written_minutes,
         recorded_on = excluded.recorded_on,
         source = excluded.source,
         confirmed = excluded.confirmed,
         scan_id = excluded.scan_id,
         updated_by = excluded.updated_by;
end;
$$;

revoke all on function public.worktime_put_day(uuid, uuid, date, jsonb) from public, anon, authenticated;

-- Состав месяца (§ 6.1): занятость пересекается с месяцем независимо от архива
-- (начало = coalesce(internship_started_on, employed_since), конец =
-- coalesce(employed_until, archived_at в поясе фирмы); пустое — открыто), плюс
-- любые с днями в месяце, плюс добавленные руками. tracking=false сюда входят —
-- отсекает вызывающий.
create or replace function public.worktime_month_member_ids(p_org uuid, p_month date)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  with o as (
    select coalesce(timezone, 'Europe/Berlin') as tz from public.organizations where id = p_org
  )
  select e.id
    from public.employees e, o
   where e.organization_id = p_org
     and (
       ((coalesce(e.internship_started_on, e.employed_since) is null
           or coalesce(e.internship_started_on, e.employed_since)
              < (date_trunc('month', p_month) + interval '1 month')::date)
        and (coalesce(e.employed_until, (e.archived_at at time zone o.tz)::date) is null
           or coalesce(e.employed_until, (e.archived_at at time zone o.tz)::date)
              >= date_trunc('month', p_month)::date))
       or exists (select 1 from public.worktime_days d
                   where d.employee_id = e.id and d.organization_id = p_org
                     and d.work_date >= date_trunc('month', p_month)::date
                     and d.work_date < (date_trunc('month', p_month) + interval '1 month')::date)
       or exists (select 1 from public.worktime_employee_months m
                   where m.employee_id = e.id and m.organization_id = p_org
                     and m.month = date_trunc('month', p_month)::date and m.added_manually)
     );
$$;

revoke all on function public.worktime_month_member_ids(uuid, date) from public, anon, authenticated;

-- Ставка минималки, действующая на месяц, записана или отменена после p_since
-- (§ 5.4: правка ставки платформой задним числом).
create or replace function public.worktime_rate_changed(p_month date, p_since timestamptz)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_since is not null and exists (
    select 1 from public.minimum_wage_rates r
     where r.valid_from <= p_month
       and (r.created_at > p_since or r.voided_at > p_since)
       and not exists (select 1 from public.minimum_wage_rates r2
                        where r2.id <> r.id and r2.voided_at is null
                          and r2.valid_from > r.valid_from and r2.valid_from <= p_month));
$$;

revoke all on function public.worktime_rate_changed(date, timestamptz) from public, anon, authenticated;

-- Сотрудники, чей выгруженный месяц p_month задела ставка или оклад, записанные
-- или отменённые после p_since. Событие ставки лежит в месяце, когда её
-- завели (срок хранения считается от него), а месяц задевает, если valid_from
-- не позже его последнего дня. Только состав месяца.
create or replace function public.worktime_pay_terms_changed_ids(
  p_org uuid, p_month date, p_since timestamptz, p_employee uuid)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select distinct e.employee_id
    from public.worktime_events e
   where p_since is not null
     and e.organization_id = p_org
     and e.kind in ('pay_terms_added', 'pay_terms_voided')
     and e.created_at > p_since
     and e.employee_id is not null
     and (p_employee is null or e.employee_id = p_employee)
     and (coalesce(e.after, e.before) ->> 'valid_from')::date
         < (date_trunc('month', p_month) + interval '1 month')::date
     and e.employee_id in (select public.worktime_month_member_ids(p_org, p_month));
$$;

revoke all on function public.worktime_pay_terms_changed_ids(uuid, date, timestamptz, uuid)
  from public, anon, authenticated;

-- Изменён ли выгруженный месяц после выгрузки: события месяца после exported_at
-- (кроме самой выгрузки и ставок), ставка/оклад сотрудника месяца, действующие на
-- месяц, или ставка минималки (worktime_rate_changed).
create or replace function public.worktime_month_changed(
  p_org uuid, p_month date, p_since timestamptz, p_employee uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_since is not null and (
    exists (select 1 from public.worktime_events e
             where e.organization_id = p_org and e.month = p_month
               and e.created_at > p_since
               and e.kind not in ('month_exported', 'pay_terms_added', 'pay_terms_voided')
               and (p_employee is null or e.employee_id = p_employee))
    or exists (select 1 from public.worktime_pay_terms_changed_ids(p_org, p_month, p_since, p_employee))
    or public.worktime_rate_changed(p_month, p_since)
  );
$$;

revoke all on function public.worktime_month_changed(uuid, date, timestamptz, uuid) from public, anon, authenticated;

-- Маска события журнала для провайдера: K → X, без брутто, без ставок.
create or replace function public.worktime_mask_json(p_kind text, p_j jsonb)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select case
    when p_j is null or jsonb_typeof(p_j) <> 'object' then p_j
    when p_kind in ('pay_terms_added', 'pay_terms_voided') then null
    -- Причина «учёт не ведётся» — свободный текст (бывает «оклад выше порога MiLoDokV»).
    when p_kind = 'settings_set' then p_j - 'reason'
    when p_j ->> 'code' = 'K' then jsonb_set(p_j, '{code}', '"X"') - 'gross_cents'
    else p_j - 'gross_cents'
  end;
$$;

revoke all on function public.worktime_mask_json(text, jsonb) from public, anon, authenticated;

-- ═══ 6. Чистое время ════════════════════════════════════════════════════════
-- null, если нет начала или конца; Ende < Beginn — смена через полночь (+1440);
-- минус пауза (null = 0). Отрицательное отклоняет функция записи.
create or replace function public.worktime_net_minutes(p_start time, p_end time, p_pause integer)
returns integer
language sql
immutable
set search_path = public
as $$
  select case when p_start is null or p_end is null then null
    else floor(extract(epoch from p_end) / 60)::integer
       - floor(extract(epoch from p_start) / 60)::integer
       + case when p_end < p_start then 1440 else 0 end
       - coalesce(p_pause, 0)
  end;
$$;

revoke all on function public.worktime_net_minutes(time, time, integer) from public, anon;
grant execute on function public.worktime_net_minutes(time, time, integer) to authenticated;

-- ═══ 7. Запись: дни ═════════════════════════════════════════════════════════

-- Пакет дней: один день, шаблон, «как вчера», принятый лист. Элемент:
-- {date, starts_at, ends_at, pause_minutes, code, absent_minutes, written_minutes,
--  recorded_on, clear}. Пустой день или clear = стереть. source ставит сервер:
-- 'manual' | 'template'; дни шаблона — confirmed = false и существующих записей
-- шаблон не трогает. Возвращает batch_id или null, если ничего не изменилось.
--
-- Провайдер (маска, § 5.3 / § 7.2): шаблон не запускает ('support_session_forbidden')
-- — отсутствия ему не видны, и шаблон лёг бы поверх больничных. Код 'X' во входе
-- значит «оставить код как есть»: провайдер видит больничный 'K' как 'X' и,
-- правя время такого дня, присылает 'X' обратно. Принимается ТОЛЬКО у
-- маскированного вызывающего и ТОЛЬКО если в базе у дня код 'K' — тогда 'K'
-- сохраняется, остальные поля применяются. Любой другой 'X' — 'bad_input'.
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
  v_start time;
  v_end time;
  v_pause integer;
  v_code text;
  v_absent integer;
  v_written integer;
  v_recorded date;
  v_net integer;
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
    begin
      v_date := (v_el ->> 'date')::date;
      v_start := nullif(btrim(coalesce(v_el ->> 'starts_at', '')), '')::time;
      v_end := nullif(btrim(coalesce(v_el ->> 'ends_at', '')), '')::time;
      v_pause := nullif(btrim(coalesce(v_el ->> 'pause_minutes', '')), '')::integer;
      v_code := upper(nullif(btrim(coalesce(v_el ->> 'code', '')), ''));
      v_absent := nullif(btrim(coalesce(v_el ->> 'absent_minutes', '')), '')::integer;
      v_written := nullif(btrim(coalesce(v_el ->> 'written_minutes', '')), '')::integer;
      v_recorded := nullif(btrim(coalesce(v_el ->> 'recorded_on', '')), '')::date;
      v_clear := coalesce((v_el ->> 'clear')::boolean, false);
    exception
      when invalid_datetime_format or datetime_field_overflow or invalid_text_representation
           or numeric_value_out_of_range or invalid_parameter_value then
        raise exception 'bad_input' using errcode = 'P0001';
    end;

    if v_date is null or v_date = any (v_dates)
       or (v_pause is not null and v_pause not between 0 and 720)
       or (v_absent is not null and v_absent not between 0 and 1440)
       or (v_written is not null and v_written < 0)
       or (v_code is not null and v_code not in ('K', 'U', 'UU', 'F', 'SA', 'SU', 'WE', 'FREI', 'X')) then
      raise exception 'bad_input' using errcode = 'P0001';
    end if;
    -- Dauer больше суток — отдельный ответ: человек ошибся в записи, а не в формате.
    if v_written > 1440 then
      raise exception 'duration_too_long' using errcode = 'P0001';
    end if;
    v_dates := v_dates || v_date;

    if num_nonnulls(v_start, v_end, v_pause, v_code, v_absent, v_written) = 0 then
      v_clear := true;
    end if;

    select * into v_old from public.worktime_days
     where employee_id = p_employee and work_date = v_date
     for update;

    -- 'X' = «оставить скрытый код 'K'» (см. шапку функции).
    if v_code = 'X' then
      if v_masked and v_old.code = 'K' then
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

    -- § 3.1: запрещённые сочетания кода и времени.
    if (v_code in ('U', 'UU', 'WE', 'FREI')
        and (v_start is not null or v_end is not null or v_pause is not null))
       or (v_absent is not null and (v_code is null or v_code not in ('SA', 'SU'))) then
      raise exception 'code_with_times' using errcode = 'P0001';
    end if;

    v_net := public.worktime_net_minutes(v_start, v_end, v_pause);
    if v_net < 0 then
      raise exception 'negative_time' using errcode = 'P0001';
    end if;

    v_new := null;
    v_new.organization_id := p_org;
    v_new.employee_id := p_employee;
    v_new.work_date := v_date;
    v_new.starts_at := v_start;
    v_new.ends_at := v_end;
    v_new.pause_minutes := v_pause;
    v_new.code := v_code;
    v_new.absent_minutes := v_absent;
    v_new.net_minutes := v_net;
    v_new.written_minutes := v_written;
    v_new.recorded_on := v_recorded;
    v_new.source := p_source;
    v_new.confirmed := p_source <> 'template';
    v_new.scan_id := v_old.scan_id;
    v_after := public.worktime_day_snapshot(v_new);
    v_before := public.worktime_day_snapshot(v_old);

    if v_before is not distinct from v_after then
      continue;
    end if;
    perform public.worktime_assert_reason(p_org, v_date, p_reason);

    if v_old.id is null then
      insert into public.worktime_days
        (organization_id, employee_id, work_date, starts_at, ends_at, pause_minutes, code,
         absent_minutes, net_minutes, written_minutes, recorded_on, source, confirmed, updated_by)
      values
        (p_org, p_employee, v_date, v_start, v_end, v_pause, v_code,
         v_absent, v_net, v_written, v_recorded, p_source, v_new.confirmed, v_uid);
    else
      update public.worktime_days
         set starts_at = v_start, ends_at = v_end, pause_minutes = v_pause, code = v_code,
             absent_minutes = v_absent, net_minutes = v_net, written_minutes = v_written,
             recorded_on = v_recorded, source = p_source, confirmed = v_new.confirmed,
             updated_by = v_uid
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

-- «Подтвердить месяц»: дни шаблона становятся подтверждёнными. Часы не меняются, но
-- месяц после этого считается изменённым после выгрузки — поэтому у выгруженного
-- месяца, как у любой правки, нужна причина (решение 22); она пишется в событие.
-- Подтверждать нечего — причина не спрашивается. Возвращает число дней.
drop function if exists public.worktime_confirm_days(uuid, uuid, date);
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
  v_count integer := 0;
begin
  perform public.worktime_require(p_org, 'edit');
  perform public.worktime_assert_employee(p_org, p_employee);
  if v_month is null then
    raise exception 'bad_input' using errcode = 'P0001';
  end if;

  for v_row in
    select * from public.worktime_days
     where employee_id = p_employee and organization_id = p_org and not confirmed
       and work_date >= v_month and work_date < (v_month + interval '1 month')::date
     order by work_date
     for update
  loop
    if v_count = 0 then
      perform public.worktime_assert_reason(p_org, v_month, p_reason);
    end if;
    v_before := public.worktime_day_snapshot(v_row);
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
-- Конфликт на цели без p_replace — 'target_has_days' (DETAIL — даты). Одно
-- событие days_moved на каждую затронутую пару (сотрудник, дата): before —
-- состояние до переноса, after — после; отмена пакета возвращает before.
-- Возвращает batch_id или null, если переносить нечего.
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
    (organization_id, employee_id, work_date, starts_at, ends_at, pause_minutes, code,
     absent_minutes, net_minutes, written_minutes, recorded_on, source, confirmed, scan_id, updated_by)
  select p_org, p_to_employee, s.work_date + v_shift, s.starts_at, s.ends_at, s.pause_minutes, s.code,
         s.absent_minutes, s.net_minutes, s.written_minutes, s.recorded_on, s.source, s.confirmed,
         s.scan_id, v_uid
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

-- Отмена пакета: каждому дню пакета возвращается before его события — новыми
-- событиями batch_undone (журнал не правится). День, изменённый ПОСЛЕ пакета
-- (сейчас не равен after), не трогается: отмена шаблона не стирает ручную
-- правку, а повторная отмена ничего не делает. Отменяются дневные события
-- (с датой); месяц сотрудника, ставки и выгрузка правятся своими функциями.
-- Пакет не найден в организации — 'not_found'; отменять нечего — null.
create or replace function public.worktime_undo_batch(p_org uuid, p_batch uuid, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_batch uuid := gen_random_uuid();
  v_ev public.worktime_events;
  v_now jsonb;
  v_changed integer := 0;
begin
  perform public.worktime_require(p_org, 'edit');
  if p_batch is null or not exists (
    select 1 from public.worktime_events e where e.organization_id = p_org and e.batch_id = p_batch
  ) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  for v_ev in
    select * from public.worktime_events e
     where e.organization_id = p_org and e.batch_id = p_batch
       and e.employee_id is not null and e.work_date is not null
     order by e.created_at desc, e.employee_id, e.work_date
  loop
    perform public.worktime_assert_employee(p_org, v_ev.employee_id);
    perform 1 from public.worktime_days
     where employee_id = v_ev.employee_id and work_date = v_ev.work_date
     for update;
    v_now := public.worktime_day_now(v_ev.employee_id, v_ev.work_date);
    if v_now is distinct from v_ev.after or v_now is not distinct from v_ev.before then
      continue;
    end if;
    perform public.worktime_assert_reason(p_org, v_ev.work_date, p_reason);
    perform public.worktime_put_day(p_org, v_ev.employee_id, v_ev.work_date, v_ev.before);
    perform public.worktime_log(p_org, 'batch_undone', v_batch, v_ev.employee_id, v_ev.work_date, null,
                                v_now, v_ev.before, 'manual', p_reason);
    v_changed := v_changed + 1;
  end loop;

  return case when v_changed > 0 then v_batch end;
end;
$$;

revoke all on function public.worktime_undo_batch(uuid, uuid, text) from public, anon;
grant execute on function public.worktime_undo_batch(uuid, uuid, text) to authenticated;

-- ═══ 8. Запись: месяц сотрудника, месяц фирмы, учёт, ставки ═══════════════

-- Поля месяца сотрудника: written_total_minutes, gross_cents, paid_on, note
-- (и added_manually = false — убрать добавленного по ошибке). Меняются только
-- переданные ключи; null — очистить.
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
    if v_key not in ('written_total_minutes', 'gross_cents', 'paid_on', 'note', 'added_manually') then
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
    if p_fields ? 'written_total_minutes' then
      v_new.written_total_minutes := nullif(btrim(coalesce(p_fields ->> 'written_total_minutes', '')), '')::integer;
    end if;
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
  if (v_new.written_total_minutes is not null and v_new.written_total_minutes < 0)
     or (v_new.gross_cents is not null and v_new.gross_cents < 0) then
    raise exception 'bad_input' using errcode = 'P0001';
  end if;
  -- Summe больше 744 ч (31 × 24) — отдельный ответ, как Dauer больше суток.
  if v_new.written_total_minutes > 44640 then
    raise exception 'duration_too_long' using errcode = 'P0001';
  end if;

  v_before := public.worktime_employee_month_snapshot(v_old);
  v_after := public.worktime_employee_month_snapshot(v_new);
  if v_before is not distinct from v_after then
    return;
  end if;
  perform public.worktime_assert_reason(p_org, v_month, p_reason);

  insert into public.worktime_employee_months
    (organization_id, employee_id, month, written_total_minutes, gross_cents, paid_on, note, added_manually)
  values
    (p_org, p_employee, v_month, v_new.written_total_minutes, v_new.gross_cents, v_new.paid_on,
     v_new.note, v_new.added_manually)
  on conflict (employee_id, month) do update
     set written_total_minutes = excluded.written_total_minutes,
         gross_cents = excluded.gross_cents,
         paid_on = excluded.paid_on,
         note = excluded.note,
         added_manually = excluded.added_manually;

  perform public.worktime_log(p_org, 'employee_month_set', gen_random_uuid(), p_employee, null, v_month,
                              v_before, v_after, null, p_reason);
end;
$$;

revoke all on function public.worktime_save_employee_month(uuid, uuid, date, jsonb, text) from public, anon;
grant execute on function public.worktime_save_employee_month(uuid, uuid, date, jsonb, text) to authenticated;

-- «Добавить сотрудника в месяц» (§ 6.1): поиск по всем, включая архив. У
-- выгруженного месяца — с причиной (решение 22), она пишется в событие.
drop function if exists public.worktime_add_to_month(uuid, uuid, date);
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
    coalesce(v_before, jsonb_build_object('written_total_minutes', null, 'gross_cents', null,
                                          'paid_on', null, 'note', null))
      || jsonb_build_object('added_manually', true),
    null, p_reason);
end;
$$;

revoke all on function public.worktime_add_to_month(uuid, uuid, date, text) from public, anon;
grant execute on function public.worktime_add_to_month(uuid, uuid, date, text) to authenticated;

-- Дата выплаты для всей фирмы за месяц. У выгруженного месяца — с причиной
-- (решение 22), она пишется в событие.
drop function if exists public.worktime_save_month(uuid, date, date);
create or replace function public.worktime_save_month(p_org uuid, p_month date, p_paid_on date, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_old public.worktime_months;
begin
  perform public.worktime_require(p_org, 'edit');
  if v_month is null then
    raise exception 'bad_input' using errcode = 'P0001';
  end if;

  select * into v_old from public.worktime_months
   where organization_id = p_org and month = v_month
   for update;
  if v_old.id is not null and v_old.paid_on is not distinct from p_paid_on then
    return;
  end if;
  perform public.worktime_assert_reason(p_org, v_month, p_reason);

  insert into public.worktime_months (organization_id, month, paid_on)
  values (p_org, v_month, p_paid_on)
  on conflict (organization_id, month) do update set paid_on = excluded.paid_on;

  perform public.worktime_log(p_org, 'month_set', gen_random_uuid(), null, null, v_month,
                              case when v_old.id is not null then jsonb_build_object('paid_on', v_old.paid_on) end,
                              jsonb_build_object('paid_on', p_paid_on), null, p_reason);
end;
$$;

revoke all on function public.worktime_save_month(uuid, date, date, text) from public, anon;
grant execute on function public.worktime_save_month(uuid, date, date, text) to authenticated;

-- Учёт ведётся / не ведётся. p_reason — причина для фильтра «учёт не ведётся».
create or replace function public.worktime_set_tracking(
  p_org uuid, p_employee uuid, p_tracking boolean, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_old public.worktime_employee_settings;
  v_month date;
begin
  perform public.worktime_require(p_org, 'edit');
  perform public.worktime_assert_employee(p_org, p_employee);
  if p_tracking is null then
    raise exception 'bad_input' using errcode = 'P0001';
  end if;

  select * into v_old from public.worktime_employee_settings
   where employee_id = p_employee
   for update;
  if coalesce(v_old.tracking, true) = p_tracking and v_old.reason is not distinct from v_reason then
    return;
  end if;

  insert into public.worktime_employee_settings (organization_id, employee_id, tracking, reason)
  values (p_org, p_employee, p_tracking, v_reason)
  on conflict (employee_id) do update set tracking = excluded.tracking, reason = excluded.reason;

  select date_trunc('month', (now() at time zone coalesce(o.timezone, 'Europe/Berlin')))::date
    into v_month from public.organizations o where o.id = p_org;
  perform public.worktime_log(p_org, 'settings_set', gen_random_uuid(), p_employee, null, v_month,
    jsonb_build_object('tracking', coalesce(v_old.tracking, true), 'reason', v_old.reason),
    jsonb_build_object('tracking', p_tracking, 'reason', v_reason),
    null, v_reason);
end;
$$;

revoke all on function public.worktime_set_tracking(uuid, uuid, boolean, text) from public, anon;
grant execute on function public.worktime_set_tracking(uuid, uuid, boolean, text) to authenticated;

-- Ставка (hourly) или оклад (monthly) с даты. Только дописывается. Событие
-- журнала — в месяце, когда ставку завели (сегодня в поясе фирмы), а не в месяце
-- valid_from: иначе ставка «с 2024» ушла бы под сброс по сроку хранения сразу.
-- Какие выгруженные месяцы она задела — worktime_pay_terms_changed_ids.
create or replace function public.worktime_add_pay_terms(
  p_org uuid, p_employee uuid, p_valid_from date, p_kind text, p_amount_cents integer)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_month date;
begin
  perform public.worktime_require(p_org, 'edit');
  perform public.worktime_assert_employee(p_org, p_employee);
  if public.worktime_is_masked(p_org) then
    raise exception 'support_session_forbidden' using errcode = 'P0001';
  end if;
  if p_valid_from is null or p_kind is null or p_kind not in ('hourly', 'monthly')
     or p_amount_cents is null or p_amount_cents <= 0 then
    raise exception 'bad_input' using errcode = 'P0001';
  end if;

  insert into public.employee_pay_terms (organization_id, employee_id, valid_from, kind, amount_cents, created_by)
  values (p_org, p_employee, p_valid_from, p_kind, p_amount_cents, public.verified_uid())
  returning id into v_id;

  select date_trunc('month', (now() at time zone coalesce(o.timezone, 'Europe/Berlin')))::date
    into v_month from public.organizations o where o.id = p_org;
  perform public.worktime_log(p_org, 'pay_terms_added', gen_random_uuid(), p_employee, null, v_month,
    null,
    jsonb_build_object('id', v_id, 'valid_from', p_valid_from, 'kind', p_kind, 'amount_cents', p_amount_cents),
    null, null);
  return v_id;
end;
$$;

revoke all on function public.worktime_add_pay_terms(uuid, uuid, date, text, integer) from public, anon;
grant execute on function public.worktime_add_pay_terms(uuid, uuid, date, text, integer) to authenticated;

-- Отмена ставки с причиной: запись остаётся в истории зачёркнутой. Событие —
-- в месяце отмены (как у worktime_add_pay_terms).
create or replace function public.worktime_void_pay_terms(p_org uuid, p_terms uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_row public.employee_pay_terms;
  v_month date;
begin
  perform public.worktime_require(p_org, 'edit');
  if v_reason is null then
    raise exception 'reason_required' using errcode = 'P0001';
  end if;
  if public.worktime_is_masked(p_org) then
    raise exception 'support_session_forbidden' using errcode = 'P0001';
  end if;

  select * into v_row from public.employee_pay_terms
   where id = p_terms and organization_id = p_org
   for update;
  if v_row.id is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if v_row.voided_at is not null then
    raise exception 'already_voided' using errcode = 'P0001';
  end if;

  update public.employee_pay_terms
     set voided_at = now(), voided_by = public.verified_uid(), void_reason = v_reason
   where id = p_terms;

  select date_trunc('month', (now() at time zone coalesce(o.timezone, 'Europe/Berlin')))::date
    into v_month from public.organizations o where o.id = p_org;
  perform public.worktime_log(p_org, 'pay_terms_voided', gen_random_uuid(), v_row.employee_id, null,
    v_month,
    jsonb_build_object('id', v_row.id, 'valid_from', v_row.valid_from, 'kind', v_row.kind,
                       'amount_cents', v_row.amount_cents, 'voided_at', null),
    jsonb_build_object('id', v_row.id, 'valid_from', v_row.valid_from, 'kind', v_row.kind,
                       'amount_cents', v_row.amount_cents, 'voided_at', now(), 'void_reason', v_reason),
    null, v_reason);
end;
$$;

revoke all on function public.worktime_void_pay_terms(uuid, uuid, text) from public, anon;
grant execute on function public.worktime_void_pay_terms(uuid, uuid, text) to authenticated;

-- Пометка «выгружен»: exported_at и событие month_exported с итогами
-- {employee_id: sum(net_minutes)} по составу месяца (учёт ведётся).
create or replace function public.worktime_mark_exported(p_org uuid, p_month date)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_totals jsonb;
begin
  perform public.worktime_require(p_org, 'edit');
  if v_month is null then
    raise exception 'bad_input' using errcode = 'P0001';
  end if;

  select coalesce(jsonb_object_agg(m.id::text, coalesce(t.minutes, 0)), '{}'::jsonb)
    into v_totals
    from public.worktime_month_member_ids(p_org, v_month) as m(id)
    left join public.worktime_employee_settings s on s.employee_id = m.id
    left join (
      select d.employee_id, sum(d.net_minutes)::integer as minutes
        from public.worktime_days d
       where d.organization_id = p_org
         and d.work_date >= v_month and d.work_date < (v_month + interval '1 month')::date
       group by d.employee_id
    ) t on t.employee_id = m.id
   where coalesce(s.tracking, true);

  insert into public.worktime_months (organization_id, month, exported_at, exported_by)
  values (p_org, v_month, now(), public.verified_uid())
  on conflict (organization_id, month) do update
     set exported_at = excluded.exported_at, exported_by = excluded.exported_by;

  perform public.worktime_log(p_org, 'month_exported', gen_random_uuid(), null, null, v_month,
                              null, v_totals, null, null);
end;
$$;

revoke all on function public.worktime_mark_exported(uuid, date) from public, anon;
grant execute on function public.worktime_mark_exported(uuid, date) to authenticated;

-- ═══ 9. Чтение: одна функция на экран (§ 5.3) ═════════════════════════════

-- Общая сборка ответа. p_employee null — весь месяц, иначе один сотрудник.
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
  v_hist_from date := (date_trunc('month', p_month) - interval '5 months')::date;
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
  v_prev jsonb;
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

  -- § 7.3: переезд между локациями одной компании. Выгрузка месяца остаётся у
  -- старой локации (month_exported без сотрудника не переезжает). Для каждого
  -- сотрудника берём последнюю выгрузку этого месяца в ЛЮБОЙ локации компании,
  -- где он есть в итогах; если она не своей локации — сотрудник «изменён после
  -- выгрузки», а его цифра «в выгрузке» — из той выгрузки. Только своя
  -- компания: chain parent_id, никогда чужая.
  with last_per_emp as (
    select distinct on (k.key) k.key as emp_key, e.organization_id, k.value as minutes
      from public.worktime_events e
     cross join lateral jsonb_each(
       case when jsonb_typeof(e.after) = 'object' then e.after else '{}'::jsonb end) as k(key, value)
     where e.organization_id in (select public.company_org_ids(v_company))
       and e.month = v_month and e.kind = 'month_exported'
       and k.key = any (array(select x::text from unnest(v_ids) as x))
     order by k.key, e.created_at desc, e.id desc
  )
  select jsonb_object_agg(l.emp_key, l.minutes) into v_foreign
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
           'starts_at', d.starts_at,
           'ends_at', d.ends_at,
           'pause_minutes', d.pause_minutes,
           'code', case when v_masked and d.code = 'K' then 'X' else d.code end,
           'absent_minutes', d.absent_minutes,
           'net_minutes', d.net_minutes,
           'written_minutes', d.written_minutes,
           'recorded_on', d.recorded_on,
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
           'employee_id', d.employee_id,
           'work_date', d.work_date,
           'starts_at', d.starts_at,
           'ends_at', d.ends_at)
         order by d.employee_id), '[]'::jsonb)
    into v_prev
    from public.worktime_days d
   where d.organization_id = p_org and d.employee_id = any (v_ids)
     and d.work_date = v_month - 1 and d.ends_at is not null;

  select coalesce(jsonb_agg(jsonb_build_object(
           'employee_id', m.employee_id,
           'month', m.month,
           'written_total_minutes', m.written_total_minutes,
           'gross_cents', case when v_masked then null else m.gross_cents end,
           'paid_on', m.paid_on,
           'note', m.note,
           'added_manually', m.added_manually)
         order by m.employee_id), '[]'::jsonb)
    into v_emonths
    from public.worktime_employee_months m
   where m.organization_id = p_org and m.employee_id = any (v_ids) and m.month = v_month;

  -- Отсутствия: одобренные отпуска и все больничные (провайдеру больничных нет),
  -- только даты и вид — без диагноза и сканов.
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
      select s.employee_id, s.starts_on, s.ends_on, 'sick'
        from public.sick_leaves s
       where not v_masked and s.organization_id = p_org and s.employee_id = any (v_ids)
         and s.starts_on < v_end and (s.ends_on is null or s.ends_on >= v_month)
    ) x;

  -- История для скользящего среднего (M-AVG6): 5 прошлых месяцев + текущий.
  -- Месяцы без записей и без отсутствий не отдаются.
  with agg as (
    select d.employee_id, date_trunc('month', d.work_date)::date as m,
           coalesce(sum(d.net_minutes), 0)::integer as worked, count(*)::integer as cnt
      from public.worktime_days d
     where d.organization_id = p_org and d.employee_id = any (v_ids)
       and d.work_date >= v_hist_from and d.work_date < v_end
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
           generate_series(greatest(s.starts_on, v_hist_from), least(coalesce(s.ends_on, v_end - 1), v_end - 1),
                           interval '1 day') g
     where not v_masked and s.organization_id = p_org and s.employee_id = any (v_ids)
       and s.starts_on < v_end and (s.ends_on is null or s.ends_on >= v_hist_from)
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
    'prev_days', v_prev,
    'employees', v_employees,
    'days', v_days,
    'employee_months', v_emonths,
    'absences', v_absences,
    'history', v_history,
    'pay_terms', v_terms);
end;
$$;

revoke all on function public.worktime_payload(uuid, date, uuid) from public, anon, authenticated;

-- Таблица месяца.
create or replace function public.worktime_month(p_org uuid, p_month date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.worktime_require(p_org, 'view');
  if p_month is null then
    raise exception 'bad_input' using errcode = 'P0001';
  end if;
  return public.worktime_payload(p_org, p_month, null);
end;
$$;

revoke all on function public.worktime_month(uuid, date) from public, anon;
grant execute on function public.worktime_month(uuid, date) to authenticated;

-- Сотрудник за месяц: те же ключи по одному сотруднику плюс журнал месяца,
-- вся история ставок (с отменёнными), состав месяца для «следующий сотрудник»
-- и «следующий без часов».
create or replace function public.worktime_employee_month(p_org uuid, p_employee uuid, p_month date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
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

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', ev.id,
           'kind', ev.kind,
           'work_date', ev.work_date,
           'before', case when v_masked then public.worktime_mask_json(ev.kind, ev.before) else ev.before end,
           'after', case when v_masked then public.worktime_mask_json(ev.kind, ev.after) else ev.after end,
           'source', ev.source,
           -- Провайдеру причина правки ставки, брутто или настройки учёта не
           -- отдаётся: в ней бывают суммы («Lohnerhöhung auf 15 €», «Gehalt über
           -- der Schwelle der MiLoDokV»).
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
                                and d.work_date < (v_month + interval '1 month')::date)), '[]'::jsonb)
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

-- ═══ 10. Срок хранения — 2 года (§ 7.5) ═══════════════════════════════════
-- Удаляет дни, месяцы сотрудников, месяцы фирмы и события журнала всех месяцев
-- раньше p_before (приводится к 1-му числу). Ставки и настройки учёта не
-- трогает. По каждой организации — одна строка в audit_log. Только служебный
-- ключ (ночной обход subscriptions-sweep).
create or replace function public.worktime_purge_expired(p_before date)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_before date := date_trunc('month', p_before)::date;
  v_result jsonb;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role')
       <> 'service_role' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_before is null then
    raise exception 'bad_input' using errcode = 'P0001';
  end if;
  -- Пол сброса: § 17 MiLoG требует хранить 2 года. Ошибка в вызове (сегодняшняя
  -- дата вместо «минус 25 месяцев») не должна стереть живой учёт — моложе 2 лет
  -- функция не удаляет ничего. Пол — по берлинскому календарю, как и вызывающий
  -- (retention-server.ts: purgeBefore(todayIn('Europe/Berlin')) = 1-е число месяца
  -- сегодня − 24 месяца, то есть ровно пол, не выше): по UTC в первые часы 1-го
  -- числа пол был бы на месяц ниже, и законный вызов получил бы отказ.
  if v_before > date_trunc('month', (now() at time zone 'Europe/Berlin') - interval '2 years')::date then
    raise exception 'bad_input' using errcode = 'P0001';
  end if;

  perform set_config('kepwise.worktime_purge', 'on', true);
  with dd as (
    delete from public.worktime_days where work_date < v_before returning organization_id
  ), em as (
    delete from public.worktime_employee_months where month < v_before returning organization_id
  ), mo as (
    delete from public.worktime_months where month < v_before returning organization_id
  ), ev as (
    delete from public.worktime_events where month < v_before returning organization_id
  ), counts as (
    select organization_id, 'days' as what from dd
    union all select organization_id, 'employee_months' from em
    union all select organization_id, 'months' from mo
    union all select organization_id, 'events' from ev
  ), per_org as (
    select c.organization_id,
           count(*) as records,
           count(*) filter (where c.what = 'days') as days,
           count(*) filter (where c.what = 'employee_months') as employee_months,
           count(*) filter (where c.what = 'months') as months,
           count(*) filter (where c.what = 'events') as events
      from counts c
     group by c.organization_id
  ), logged as (
    insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
    select p.organization_id, 'worktime', null, 'worktime_purged', null,
           jsonb_build_object('before', v_before, 'records', p.records, 'days', p.days,
                              'employee_months', p.employee_months, 'months', p.months,
                              'events', p.events)
      from per_org p
    returning 1
  )
  select jsonb_build_object(
           'before', v_before,
           'days', coalesce(sum(p.days), 0),
           'employee_months', coalesce(sum(p.employee_months), 0),
           'months', coalesce(sum(p.months), 0),
           'events', coalesce(sum(p.events), 0),
           'organizations', count(*),
           'logged', (select count(*) from logged))
    into v_result
    from per_org p;
  perform set_config('kepwise.worktime_purge', 'off', true);

  return v_result;
end;
$$;

revoke all on function public.worktime_purge_expired(date) from public, anon, authenticated;
grant execute on function public.worktime_purge_expired(date) to service_role;

-- ═══ 11. Ставки минималки (§ 5.4) ═════════════════════════════════════════
-- 2024 — потому что Zoll проверяет на 2 года назад. Граница минджоба —
-- минималка × 130 / 3, округлённая вверх до евро (§ 8 Abs. 1a SGB IV).
insert into public.minimum_wage_rates (valid_from, wage_cents, minijob_limit_cents, source)
values
  ('2024-01-01', 1241, 53800,
   'Vierte Mindestlohnanpassungsverordnung (MiLoV4) — https://www.bmas.de/DE/Arbeit/Arbeitsrecht/Mindestlohn/mindestlohn.html ; Minijob-Grenze — https://www.minijob-zentrale.de'),
  ('2025-01-01', 1282, 55600,
   'Vierte Mindestlohnanpassungsverordnung (MiLoV4) — https://www.bmas.de/DE/Arbeit/Arbeitsrecht/Mindestlohn/mindestlohn.html ; Minijob-Grenze — https://www.minijob-zentrale.de'),
  ('2026-01-01', 1390, 60300,
   'Fünfte Mindestlohnanpassungsverordnung (MiLoV5) — https://www.bmas.de/DE/Arbeit/Arbeitsrecht/Mindestlohn/mindestlohn.html ; Minijob-Grenze — https://www.minijob-zentrale.de'),
  ('2027-01-01', 1460, 63300,
   'Fünfte Mindestlohnanpassungsverordnung (MiLoV5) — https://www.bmas.de/DE/Arbeit/Arbeitsrecht/Mindestlohn/mindestlohn.html ; Minijob-Grenze — https://www.minijob-zentrale.de')
on conflict (valid_from) where voided_at is null do nothing;

-- ═══ 12. Перевод сотрудника в другое депо (§ 7.3) ══════════════════════════
-- Версия 215 целиком; добавлено (232): учёт рабочего времени — дни, месяцы
-- сотрудника, настройки учёта, ставки и журнал — сразу за employees (как 215:
-- после переноса сотрудника). Журнал неизменяем, поэтому под флагом
-- kepwise.move. Выгрузку месяца, сделанную старой локацией, переезд не трогает:
-- событие month_exported (без сотрудника) остаётся у неё, а worktime_payload
-- новой локации находит его по компании и показывает сотрудника «изменён после
-- выгрузки» с цифрой из той выгрузки.
CREATE OR REPLACE FUNCTION public.move_employee_to_location(p_employee uuid, p_target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_source uuid;
  v_company uuid;
  v_target_company uuid;
  v_code text;
  v_code_cleared boolean := false;
  v_vehicles integer := 0;
  v_cards integer := 0;
  v_plan_removed integer := 0;
  v_complaints integer := 0;
  v_tour_taken text;
begin
  select organization_id, employee_code into v_source, v_code
    from public.employees where id = p_employee for update;
  if v_source is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v_source = p_target then raise exception 'same_location' using errcode = '22023'; end if;
  select coalesce(parent_id, id) into v_company from public.organizations where id = v_source;
  select coalesce(parent_id, id) into v_target_company from public.organizations where id = p_target;
  if v_target_company is null or v_target_company <> v_company then
    raise exception 'other_company' using errcode = '42501';
  end if;
  perform public.company_admin_or_raise(v_company);

  if v_code is not null and exists (
    select 1 from public.employees where organization_id = p_target and employee_code = v_code
  ) then
    v_code_cleared := true;
  end if;

  -- 150: машины старой локации остаются без него — закрываем и открытые закрепления,
  -- чтобы история водителей машины не держала висящую строку.
  with u as (
    update public.vehicles set assigned_employee_id = null
     where assigned_employee_id = p_employee and organization_id <> p_target
    returning id
  ), closed as (
    update public.vehicle_assignments a
       set released_at = now()
      from u
     where a.vehicle_id = u.id and a.employee_id = p_employee and a.released_at is null
    returning 1
  )
  select count(*) into v_vehicles from u;
  with c as (
    update public.fuel_cards set current_holder_id = null
     where current_holder_id = p_employee and organization_id <> p_target
    returning 1
  ) select count(*) into v_cards from c;

  update public.employees
     set organization_id = p_target,
         employee_code = case when v_code_cleared then null else employee_code end
   where id = p_employee;
  update public.employee_documents set organization_id = p_target where employee_id = p_employee;
  update public.employment_periods set organization_id = p_target where employee_id = p_employee;
  update public.leaves set organization_id = p_target where employee_id = p_employee;
  update public.sick_leaves set organization_id = p_target where employee_id = p_employee;
  update public.employee_ausweis_notices set organization_id = p_target where employee_id = p_employee;
  -- 215: отпуск по годам (214) и здоровье — после employees, same-org-триггеры
  -- сверяют с уже новой организацией сотрудника.
  update public.employee_vacation_years set organization_id = p_target where employee_id = p_employee;
  update public.employee_hr_health set organization_id = p_target where employee_id = p_employee;
  -- 232: учёт рабочего времени едет за сотрудником (закон считает по работодателю,
  -- депо — одна фирма). Журнал и ставки неизменяемы — переезд только под флагом.
  perform set_config('kepwise.move', 'on', true);
  update public.worktime_days set organization_id = p_target where employee_id = p_employee;
  update public.worktime_employee_months set organization_id = p_target where employee_id = p_employee;
  update public.worktime_employee_settings set organization_id = p_target where employee_id = p_employee;
  update public.employee_pay_terms set organization_id = p_target where employee_id = p_employee;
  update public.worktime_events set organization_id = p_target where employee_id = p_employee;
  perform set_config('kepwise.move', 'off', true);
  with cm as (
    update public.complaints set organization_id = p_target
     where driver_id = p_employee and organization_id <> p_target
    returning 1
  ) select count(*) into v_complaints from cm;
  -- Занятый номер тура в целевой локации (174). Проверяем ДО переноса: иначе
  -- `unique (organization_id, tour_number)` уронит весь переезд человека на 23505,
  -- и он прочитает «Такая запись уже есть» без единого намёка, что именно занято.
  -- Архивные туры тоже считаются: ограничение на них распространяется.
  select t.tour_number into v_tour_taken
    from public.tours t
   where t.assigned_employee_id = p_employee
     and t.organization_id <> p_target
     and exists (
       select 1 from public.tours x
        where x.organization_id = p_target
          and x.tour_number = t.tour_number
          and x.assigned_employee_id is distinct from p_employee
     )
   order by t.tour_number
   limit 1;
  if v_tour_taken is not null then
    raise exception 'tour_number_taken:%', v_tour_taken using errcode = '23505';
  end if;

  -- Туры человека и план по ним (135); переезд записей — только под флагом.
  perform set_config('kepwise.move', 'on', true);
  update public.tour_plan_entries set organization_id = p_target
   where tour_id in (select id from public.tours where assigned_employee_id = p_employee);
  update public.tours set organization_id = p_target where assigned_employee_id = p_employee;
  update public.tour_plan_entries set organization_id = p_target
   where kind = 'intern' and employee_id = p_employee;
  -- Что осталось живым в старой локации с ним в роли замены/flex — на чужих
  -- турах: отменяем. removed_by триггер сам берёт из сессии, если она есть.
  with r as (
    update public.tour_plan_entries
       set removed_at = now(), removed_by = auth.uid()
     where employee_id = p_employee and removed_at is null and kind <> 'intern'
       and organization_id <> p_target
    returning 1
  ) select count(*) into v_plan_removed from r;
  perform set_config('kepwise.move', 'off', true);

  return jsonb_build_object(
    'from', v_source, 'to', p_target,
    'code_cleared', v_code_cleared,
    -- Прежний табельный номер (174): стирая его, обязаны сказать, что стёрли.
    -- Приложение кладёт весь ответ в audit_log обеих локаций.
    'employee_code_before', v_code,
    'vehicles_unassigned', v_vehicles,
    'cards_released', v_cards,
    'plan_entries_removed', v_plan_removed,
    'complaints_moved', v_complaints
  );
end;
$function$;

-- ═══ 12a. Удаление депо с учётом рабочего времени — отказ ═══════════════════
-- Тело 230 целиком плюс одна проверка (помечена «232»). Права create or replace
-- сохраняет; revoke/grant повторены как в 230 (только service_role).
create or replace function public.delete_organization_cascade(p_org uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  v_parent uuid;
begin
  -- Второй рубеж к отозванным правам: служебный ключ (роль service_role, JWT
  -- без субъекта) или вошедший платформенный админ.
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role')
       <> 'service_role'
     and not public.is_platform_admin() then
    raise exception 'not_platform_admin' using errcode = '42501';
  end if;

  -- 230: заправки фирмы лежат в голове и ссылаются на карты и машины депо. Удалить депо —
  -- погасить эти привязки (on delete set null) и потерять след для HGB. Сначала переносят
  -- машины и карты в другую локацию; удаление компании целиком этой проверки не касается.
  select parent_id into v_parent from public.organizations where id = p_org;
  if v_parent is not null and exists (
       select 1 from public.fuel_transactions t
        where t.organization_id in (select o.id from public.organizations o where o.id = v_parent or o.parent_id = v_parent)
          and (t.card_id in (select c.id from public.fuel_cards c where c.organization_id = p_org)
            or t.vehicle_id in (select v.id from public.vehicles v where v.organization_id = p_org)
            or t.vehicle_override_id in (select v.id from public.vehicles v where v.organization_id = p_org)
            -- Сотрудники депо уходят вместе с ним, а «кто заправлял» — тот же след HGB.
            or t.employee_id in (select e.id from public.employees e where e.organization_id = p_org))) then
    raise exception 'depot_has_fuel' using errcode = '2BP01';
  end if;

  -- 232: учёт рабочего времени депо (дни, журнал) — § 17 MiLoG, хранить 2 года. Каскад
  -- от организации стёр бы его молча, вместе с журналом «кто исправил». Сначала
  -- переводят людей в другую локацию (учёт едет за сотрудником, move_employee_to_location);
  -- удаление компании целиком этой проверки не касается, как и `depot_has_fuel`.
  if v_parent is not null and (
       exists (select 1 from public.worktime_days d where d.organization_id = p_org)
       or exists (select 1 from public.worktime_events e where e.organization_id = p_org)) then
    raise exception 'depot_has_worktime' using errcode = '2BP01';
  end if;

  perform set_config('kepwise.org_delete', 'on', true);
  delete from public.organizations where id = p_org;
  perform set_config('kepwise.org_delete', 'off', true);
end;
$fn$;
revoke all on function public.delete_organization_cascade(uuid) from public, anon, authenticated;
grant execute on function public.delete_organization_cascade(uuid) to service_role;

-- ═══ 13. Право `worktime` при выпуске (решение 8, образец 207) ═════════════
-- У кого `hr` — тот же уровень `worktime`, со строкой в аудите. Во всех
-- организациях (право живёт в каждой локации), а не только в головной.
with granted as (
  update public.organization_members m
     set module_access = m.module_access || jsonb_build_object('worktime', m.module_access ->> 'hr')
   where (m.module_access ->> 'hr') in ('view', 'edit')
     and not (m.module_access ? 'worktime')
  returning m.organization_id, m.user_id, m.module_access ->> 'worktime' as level
)
insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
select organization_id, 'organization_member', user_id, 'worktime_access_migrated', null,
       jsonb_build_object('worktime', level, 'from', 'hr', 'migration', '232')
  from granted;

commit;
