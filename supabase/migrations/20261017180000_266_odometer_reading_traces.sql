-- 266. След источника пробега: «с трекера или вписан человеком».
--
-- Спек: docs/superpowers/specs/2026-10-17-telematics-odometer-prefill-design.md (17.10).
--
-- Зачем. Поле пробега в актах, осмотрах, ремонтах, сервис-пункте и обходе
-- подставляется с трекера. Спору «откуда цифра» нужен след: какой процесс,
-- какая запись, какое число, откуда оно (трекер или рука) и, если трекер, —
-- что именно он показывал и когда.
--
-- Решения и почему.
--  * Отдельная таблица, а не колонки в каждой из процессных таблиц (акт,
--    осмотр, ремонт, ...): процессов семь, у них разные владельцы миграций и
--    разные правила правки, а след у всех один и тот же. Связь — мягкая:
--    `(process, record_id)` без внешнего ключа, потому что `record_id` указывает
--    в разные таблицы. Запись следа не ломает процесс и наоборот.
--  * Append-only: след — доказательство, его не правят и не удаляют (HGB, 10 лет).
--    Триггер `before update or delete` запрещает обоих. Каскады по
--    organization_id / vehicle_id удаляют строки вместе с организацией или
--    машиной — это штатный путь (`pg_trigger_depth() > 1`), как в 202.
--  * Доступа у `authenticated` нет вовсе: RLS включён, политик нет, права
--    отозваны. Читает и пишет только сервер служебным ключом после гарда
--    процесса (клиенту след не нужен, а подпись снимка проверяется на сервере).
--  * Страж пропускает операции на глубине триггера > 1 (каскады внешних ключей:
--    удаление организации/машины и обнуление recorded_by). Поэтому НИ ОДИН
--    триггер и НИ ОДНА функция SECURITY DEFINER не должны писать в эту таблицу
--    или удалять из неё: их вызов тоже шёл бы на глубине > 1 и обошёл бы запрет.
--    Модель та же, что в 202 (chat_events_append_only): правка и удаление
--    запрещены всем, кроме каскада внешних ключей, который сам страж и узнаёт по глубине.
--  * Пробег 0 допустим (как в актах, осмотрах и точках одометра), поэтому
--    `odometer >= 0`; показание трекера `telematics_km` всегда > 0. Источник
--    `telematics` обязан нести и километры, и время снимка; у `manual` эти поля
--    могут быть заполнены (человек исправил подставленное число).
--  * `recorded_by` → auth.users on delete set null: удаление аккаунта (ст. 17
--    DSGVO) след не уничтожает, а лишь обезличивает. Это обнуление идёт каскадом
--    внешнего ключа и должно пройти через страж (см. триггер).
--
-- Проверка ДО (SQL Editor):
--   select to_regclass('public.odometer_reading_traces') is null as not_yet_applied; -- true
--
-- Проверка ПОСЛЕ:
--   select
--    (select count(*) from information_schema.columns
--      where table_schema='public' and table_name='odometer_reading_traces') as cols,   -- 11
--    (select relrowsecurity from pg_class
--      where oid='public.odometer_reading_traces'::regclass) as rls,                   -- true
--    (select count(*) from pg_policies
--      where schemaname='public' and tablename='odometer_reading_traces') as policies, -- 0
--    (select count(*) from information_schema.role_table_grants
--      where table_schema='public' and table_name='odometer_reading_traces'
--        and grantee in ('anon','authenticated')) as client_grants,                    -- 0
--    (select count(*) from pg_trigger
--      where tgname in ('odometer_reading_traces_append_only','zzz_org_change_guard')
--        and tgrelid='public.odometer_reading_traces'::regclass) as guard,             -- 2
--    (select count(*) from pg_indexes
--      where tablename='odometer_reading_traces'
--        and indexname in ('odometer_reading_traces_record_idx',
--                          'odometer_reading_traces_vehicle_idx')) as idx;             -- 2
--
-- Модуль доступа: нет — таблица только для сервера (служебный ключ).

begin;
set local lock_timeout = '5s';

create table public.odometer_reading_traces (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  process text not null check (process in
    ('handover','inspection','repair_open','repair_finish','service_point','monthly_round','manual')),
  record_id uuid not null,
  odometer integer not null check (odometer >= 0),
  source text not null check (source in ('telematics','manual')),
  telematics_km integer check (telematics_km is null or telematics_km > 0),
  telematics_at timestamptz,
  recorded_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint odometer_reading_traces_telematics_chk
    check (source <> 'telematics' or (telematics_km is not null and telematics_at is not null))
);

create index odometer_reading_traces_record_idx
  on public.odometer_reading_traces (process, record_id);
create index odometer_reading_traces_vehicle_idx
  on public.odometer_reading_traces (organization_id, vehicle_id, created_at desc);

-- Append-only. Исключение одно: каскадное обнуление recorded_by при удалении
-- аккаунта (внешний ключ on delete set null → UPDATE во вложенном триггере,
-- меняется только recorded_by → null). Каскадное DELETE по организации/машине
-- тоже идёт на глубине > 1.
create or replace function public.odometer_reading_traces_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if pg_trigger_depth() > 1 then
    if tg_op = 'DELETE' then
      return old;
    end if;
    if new.recorded_by is null and old.recorded_by is not null
       and new.id = old.id and new.organization_id = old.organization_id
       and new.vehicle_id = old.vehicle_id and new.process = old.process
       and new.record_id = old.record_id and new.odometer = old.odometer
       and new.source = old.source
       and new.telematics_km is not distinct from old.telematics_km
       and new.telematics_at is not distinct from old.telematics_at
       and new.created_at = old.created_at then
      return new;
    end if;
  end if;
  raise exception 'append-only' using errcode = '42501';
end;
$$;
revoke all on function public.odometer_reading_traces_guard() from public, anon, authenticated;

create trigger odometer_reading_traces_append_only
before update or delete on public.odometer_reading_traces
for each row execute function public.odometer_reading_traces_guard();

-- Страж 194: новая таблица с organization_id — под общий триггер.
drop trigger if exists zzz_org_change_guard on public.odometer_reading_traces;
create trigger zzz_org_change_guard before update on public.odometer_reading_traces
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

-- RLS включён, политик нет: клиентам (authenticated/anon) недоступно ничего.
alter table public.odometer_reading_traces enable row level security;
revoke all on public.odometer_reading_traces from anon, authenticated;

commit;
