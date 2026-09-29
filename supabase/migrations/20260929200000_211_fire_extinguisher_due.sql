-- supabase/migrations/20260929200000_211_fire_extinguisher_due.sql
-- 211. Огнетушитель: срок следующей проверки (TÜV-наклейка) в обходе машины +
--      журнал отправленных push-напоминаний.
--
-- Зачем (заказ владельца 29.09): на обходе рядом с «Огнетушитель» — месяц/год со
-- наклейки «Nächste Prüfung». За месяц машина желтеет, за неделю краснеет;
-- ответственному за автопарк — push за 30, 7, 3 и 1 день и один раз после истечения.
--
-- Решения (прогулка 27.09 + 29.09):
--   * срок — колонка САМОГО ОБХОДА, а не документ машины и не колонка vehicles:
--     обходчик с одним правом «осмотр» пишет только свою строку обхода (RLS
--     vehicles/vehicle_documents требуют автопарк — запись молча дала бы 0 строк).
--     История «было → стало» — сам список обходов; аннулированный обход (191)
--     выпадает, и текущим снова становится прежний срок — без отдельного отката;
--   * текущий срок машины считает код (src/lib/inspection/extinguisher.ts): последний
--     живой обход; огнетушитель не отмечен — огнетушителя нет, срока нет и
--     напоминаний нет; отмечен без даты — «не менялся», берём обход раньше;
--   * хранится ПОСЛЕДНИЙ день месяца: наклейка действует до конца месяца;
--   * предел — не дальше трёх лет от даты обхода (проверка раз в два года по
--     DIN 14406-4; опечатка «2062» иначе заглушила бы напоминания навсегда);
--     прошлое разрешено — просроченная наклейка записывается как есть;
--   * страж 191 закрывает и новую колонку — в ОБОИХ сравнениях (иначе прямой
--     UPDATE переписал бы срок без ошибки, и история перестала бы быть историей);
--   * `reminder_push_sends` — общий журнал push-напоминаний (не только
--     огнетушитель: следующим сюда придёт push колокольчика). Ключ уникален в
--     организации; переезд машины в другую локацию начинает серию заново — новый
--     ответственный получает напоминание, это задумано. Политик нет: пишет только
--     крон сервисной ролью.

begin;
set local lock_timeout = '5s';

alter table public.vehicle_inspections
  add column fire_extinguisher_due date;

alter table public.vehicle_inspections
  add constraint vehicle_inspections_fx_due_month_end
    check (fire_extinguisher_due is null
           or fire_extinguisher_due = (date_trunc('month', fire_extinguisher_due) + interval '1 month - 1 day')::date),
  add constraint vehicle_inspections_fx_due_range
    check (fire_extinguisher_due is null
           or (fire_extinguisher_due >= date '2000-01-31'
               and fire_extinguisher_due <= inspected_on + interval '3 years 1 month'));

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
           new.notes, new.inspected_by, new.created_at, new.voided_at, new.voided_by, new.void_reason,
           new.fire_extinguisher_due)
       is distinct from
       row(old.id, old.vehicle_id, old.inspected_on, old.odometer, old.condition, old.equipment,
           old.notes, old.inspected_by, old.created_at, old.voided_at, old.voided_by, old.void_reason,
           old.fire_extinguisher_due) then
      raise exception 'inspection_immutable' using errcode = '42501';
    end if;
    return new;
  end if;
  -- Сам обход не правится: он — запись того, что увидели в тот день.
  if row(new.id, new.vehicle_id, new.inspected_on, new.odometer, new.condition, new.equipment,
         new.notes, new.inspected_by, new.created_at, new.fire_extinguisher_due)
     is distinct from
     row(old.id, old.vehicle_id, old.inspected_on, old.odometer, old.condition, old.equipment,
         old.notes, old.inspected_by, old.created_at, old.fire_extinguisher_due) then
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

-- ── Журнал push-напоминаний ──────────────────────────────────────────────────

create table public.reminder_push_sends (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  key text not null check (length(key) between 3 and 200),
  status text not null check (status in ('claimed', 'sent', 'suppressed', 'undelivered')),
  sent_on date not null,
  recipients uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index reminder_push_sends_key_uniq on public.reminder_push_sends (organization_id, key);
create index reminder_push_sends_org_idx on public.reminder_push_sends (organization_id, sent_on desc);
create trigger reminder_push_sends_set_updated_at before update on public.reminder_push_sends
  for each row execute function public.set_updated_at();
create trigger zzz_org_change_guard before update on public.reminder_push_sends
  for each row when (old.organization_id is distinct from new.organization_id) execute function public.guard_org_change();
alter table public.reminder_push_sends enable row level security;
-- Политик нет: сотрудник видит ноль строк; писать может только крон.
revoke all on public.reminder_push_sends from anon;
revoke insert, update, delete, truncate on public.reminder_push_sends from authenticated;

commit;

-- Проверка (после применения):
-- select
--   (select count(*) from information_schema.columns where table_schema = 'public'
--     and table_name = 'vehicle_inspections' and column_name = 'fire_extinguisher_due') as fx_col,
--   (select count(*) from pg_constraint where conname in
--     ('vehicle_inspections_fx_due_month_end', 'vehicle_inspections_fx_due_range')) as fx_checks,
--   (select position('fire_extinguisher_due' in prosrc) > 0 from pg_proc
--     where proname = 'vehicle_inspections_guard_update') as guard_covers,
--   (select relrowsecurity from pg_class where oid = 'public.reminder_push_sends'::regclass) as sends_rls,
--   (select count(*) from pg_policies where tablename = 'reminder_push_sends') as sends_policies,
--   has_table_privilege('authenticated', 'public.reminder_push_sends', 'INSERT') as client_can_insert;
-- Ожидается: 1 | 2 | true | true | 0 | false.
