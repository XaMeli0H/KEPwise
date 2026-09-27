-- 194 — строку нельзя унести в другую организацию прямым UPDATE.
--
-- Дыра (сторож миграций, 27.09). С 175/177 одна учётная запись может состоять в
-- двух компаниях. Политики UPDATE проверяют организацию строки в USING (старая
-- строка — «моя») и в WITH CHECK (новая строка — «тоже моя»), но не требуют,
-- чтобы это была ОДНА И ТА ЖЕ организация. Член фирм A и B прямым запросом к
-- PostgREST (`update vehicles set organization_id = B where id = …`) переносил
-- машину A в фирму B вместе с правом её видеть — на проде так проходили
-- vehicles и vehicle_odometer_entries; sick_leaves (186 тащит за ними сканы
-- definer-триггером) и vehicle_inspections (191 открыл UPDATE) — туда же.
--
-- Законная смена организации в приложении ровно одна — переезд между
-- локациями одной компании: move_vehicle_to_location / move_employee_to_location
-- (132 → 174 → 187) и следом за ним sick_leaves_move_certificates (186). Все три
-- — security definer с владельцем postgres, внутри них current_user = postgres.
-- Код приложения organization_id пользовательским клиентом не меняет (сверено
-- 27.09 по src/ и scripts/: ни одного .update() с organization_id; upsert'ы
-- либо ключуются по organization_id, либо идут служебным ключом, либо это
-- presence — см. исключение ниже).
--
-- Решение — общий триггер guard_org_change() на КАЖДОЙ таблице public с
-- колонкой organization_id: смена организации под ролью клиента (authenticated,
-- anon) — отказ 42501 'org_change_forbidden'. postgres (definer-функции, SQL
-- Editor), service_role (серверный код со служебным ключом) и supabase_admin
-- проходят. Функция НЕ security definer: current_user внутри триггера — роль
-- того, кто пишет (или владелец definer-функции, если пишет она).
--
-- Почему `before update ... when (...)`, а не `before update of organization_id`:
--   • `update of <колонка>` срабатывает, только если колонка названа в SET;
--     смену, сделанную другим BEFORE-триггером, он не видит. WHEN у BEFORE-
--     триггера смотрит на NEW уже после предыдущих триггеров;
--   • имя zzz_… — BEFORE-триггеры идут по алфавиту, страж стоит последним
--     (на staff_briefings уже есть zz_staff_briefings_template_guard);
--   • WHEN считается без вызова plpgsql: обычные правки (без смены
--     организации) стоят одно сравнение uuid.
--
-- Таблицы перечислены явно (без цикла по information_schema): файл читается
-- как список, а сторож src/lib/qa/org-change-guard.test.ts сверяет его с
-- миграциями — новая таблица с organization_id без этого триггера роняет тесты.
-- Перечень снят с локальной базы 27.09 после 193: 92 таблицы, 91 под стражем.
--
-- Исключение одно — presence («где я сейчас», одна строка на человека,
-- ключ user_id). /api/track делает upsert пользовательским клиентом с
-- onConflict: "user_id", и человек из двух фирм при переключении законно
-- переносит СВОЮ строку в другую организацию. Политика «presence update own»
-- пускает только свою строку и только в организацию, где он состоит; данных
-- фирмы в ней нет.
--
-- organizations сюда не входит: колонки organization_id у неё нет, а parent_id
-- (привязка депо к компании) authenticated не может обновить вовсе — нет
-- column-grant на UPDATE (сверено 27.09).
--
-- Откат: drop trigger zzz_org_change_guard on <каждая таблица>;
--        drop function public.guard_org_change();

begin;
set local lock_timeout = '5s';

create or replace function public.guard_org_change()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- Триггер повешен с WHEN (old.organization_id is distinct from new.organization_id),
  -- но проверка повторена: функция не должна зависеть от того, как её повесили.
  if new.organization_id is distinct from old.organization_id
     and current_user in ('authenticated', 'anon') then
    raise exception 'org_change_forbidden'
      using errcode = '42501',
            detail = format('%s.organization_id: смена организации только через перенос между локациями', tg_table_name);
  end if;
  return new;
end;
$$;

comment on function public.guard_org_change() is
  'Страж смены organization_id (194): роль клиента (authenticated/anon) не переносит строку в другую организацию; переезд — только definer-функциями move_*_to_location.';

revoke all on function public.guard_org_change() from public, anon, authenticated;

-- ── 91 таблица ──────────────────────────────────────────────────────────────

drop trigger if exists zzz_org_change_guard on public.accident_damage_inspections;
create trigger zzz_org_change_guard before update on public.accident_damage_inspections
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.accident_photos;
create trigger zzz_org_change_guard before update on public.accident_photos
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.accident_signatures;
create trigger zzz_org_change_guard before update on public.accident_signatures
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.accidents;
create trigger zzz_org_change_guard before update on public.accidents
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.ai_feedback;
create trigger zzz_org_change_guard before update on public.ai_feedback
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.ai_query_log;
create trigger zzz_org_change_guard before update on public.ai_query_log
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.ai_usage;
create trigger zzz_org_change_guard before update on public.ai_usage
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.ai_usage_events;
create trigger zzz_org_change_guard before update on public.ai_usage_events
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.audit_log;
create trigger zzz_org_change_guard before update on public.audit_log
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.complaints;
create trigger zzz_org_change_guard before update on public.complaints
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.coupon_redemptions;
create trigger zzz_org_change_guard before update on public.coupon_redemptions
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.employee_ausweis_notices;
create trigger zzz_org_change_guard before update on public.employee_ausweis_notices
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.employee_documents;
create trigger zzz_org_change_guard before update on public.employee_documents
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.employees;
create trigger zzz_org_change_guard before update on public.employees
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.employment_periods;
create trigger zzz_org_change_guard before update on public.employment_periods
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.feedback_messages;
create trigger zzz_org_change_guard before update on public.feedback_messages
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.fine_files;
create trigger zzz_org_change_guard before update on public.fine_files
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.fines;
create trigger zzz_org_change_guard before update on public.fines
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.fuel_audit_findings;
create trigger zzz_org_change_guard before update on public.fuel_audit_findings
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.fuel_audit_settings;
create trigger zzz_org_change_guard before update on public.fuel_audit_settings
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.fuel_card_handovers;
create trigger zzz_org_change_guard before update on public.fuel_card_handovers
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.fuel_card_pin_access;
create trigger zzz_org_change_guard before update on public.fuel_card_pin_access
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.fuel_card_pins;
create trigger zzz_org_change_guard before update on public.fuel_card_pins
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.fuel_cards;
create trigger zzz_org_change_guard before update on public.fuel_cards
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.fuel_entries;
create trigger zzz_org_change_guard before update on public.fuel_entries
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.fuel_invoice_parts;
create trigger zzz_org_change_guard before update on public.fuel_invoice_parts
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.fuel_invoices;
create trigger zzz_org_change_guard before update on public.fuel_invoices
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.fuel_prices;
create trigger zzz_org_change_guard before update on public.fuel_prices
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.fuel_statements;
create trigger zzz_org_change_guard before update on public.fuel_statements
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.fuel_stations;
create trigger zzz_org_change_guard before update on public.fuel_stations
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.fuel_transactions;
create trigger zzz_org_change_guard before update on public.fuel_transactions
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.import_row_snapshots;
create trigger zzz_org_change_guard before update on public.import_row_snapshots
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.import_runs;
create trigger zzz_org_change_guard before update on public.import_runs
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.insurance_files;
create trigger zzz_org_change_guard before update on public.insurance_files
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.insurance_policies;
create trigger zzz_org_change_guard before update on public.insurance_policies
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.insurance_premiums;
create trigger zzz_org_change_guard before update on public.insurance_premiums
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.kepgeo_command_log;
create trigger zzz_org_change_guard before update on public.kepgeo_command_log
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.leaves;
create trigger zzz_org_change_guard before update on public.leaves
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.ma_company_profiles;
create trigger zzz_org_change_guard before update on public.ma_company_profiles
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.ma_documents;
create trigger zzz_org_change_guard before update on public.ma_documents
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.ma_subcontractors;
create trigger zzz_org_change_guard before update on public.ma_subcontractors
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.notifications;
create trigger zzz_org_change_guard before update on public.notifications
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.onboarding_group_roles;
create trigger zzz_org_change_guard before update on public.onboarding_group_roles
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.onboarding_items;
create trigger zzz_org_change_guard before update on public.onboarding_items
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.org_responsibilities;
create trigger zzz_org_change_guard before update on public.org_responsibilities
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.organization_members;
create trigger zzz_org_change_guard before update on public.organization_members
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.organization_secrets;
create trigger zzz_org_change_guard before update on public.organization_secrets
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.organization_vehicle_days;
create trigger zzz_org_change_guard before update on public.organization_vehicle_days
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.perf_samples;
create trigger zzz_org_change_guard before update on public.perf_samples
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.platform_access_log;
create trigger zzz_org_change_guard before update on public.platform_access_log
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.platform_access_requests;
create trigger zzz_org_change_guard before update on public.platform_access_requests
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.platform_support_sessions;
create trigger zzz_org_change_guard before update on public.platform_support_sessions
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.presence_samples;
create trigger zzz_org_change_guard before update on public.presence_samples
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.reminder_dismissals;
create trigger zzz_org_change_guard before update on public.reminder_dismissals
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.repair_parts;
create trigger zzz_org_change_guard before update on public.repair_parts
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.repairs;
create trigger zzz_org_change_guard before update on public.repairs
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.sick_leave_certificates;
create trigger zzz_org_change_guard before update on public.sick_leave_certificates
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.sick_leaves;
create trigger zzz_org_change_guard before update on public.sick_leaves
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.staff_briefing_participants;
create trigger zzz_org_change_guard before update on public.staff_briefing_participants
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.staff_briefings;
create trigger zzz_org_change_guard before update on public.staff_briefings
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.subscription_charges;
create trigger zzz_org_change_guard before update on public.subscription_charges
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.subscription_events;
create trigger zzz_org_change_guard before update on public.subscription_events
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.subscriptions;
create trigger zzz_org_change_guard before update on public.subscriptions
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.telematics_connections;
create trigger zzz_org_change_guard before update on public.telematics_connections
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.tour_plan_entries;
create trigger zzz_org_change_guard before update on public.tour_plan_entries
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.tours;
create trigger zzz_org_change_guard before update on public.tours
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.usage_events;
create trigger zzz_org_change_guard before update on public.usage_events
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.vehicle_assignments;
create trigger zzz_org_change_guard before update on public.vehicle_assignments
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.vehicle_damage_inspection_completions;
create trigger zzz_org_change_guard before update on public.vehicle_damage_inspection_completions
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.vehicle_damage_inspections;
create trigger zzz_org_change_guard before update on public.vehicle_damage_inspections
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.vehicle_damage_marks;
create trigger zzz_org_change_guard before update on public.vehicle_damage_marks
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.vehicle_damage_repair_items;
create trigger zzz_org_change_guard before update on public.vehicle_damage_repair_items
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.vehicle_damage_repairs;
create trigger zzz_org_change_guard before update on public.vehicle_damage_repairs
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.vehicle_damage_report_hashes;
create trigger zzz_org_change_guard before update on public.vehicle_damage_report_hashes
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.vehicle_damage_signatures;
create trigger zzz_org_change_guard before update on public.vehicle_damage_signatures
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.vehicle_documents;
create trigger zzz_org_change_guard before update on public.vehicle_documents
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.vehicle_handover_photos;
create trigger zzz_org_change_guard before update on public.vehicle_handover_photos
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.vehicle_handover_report_hashes;
create trigger zzz_org_change_guard before update on public.vehicle_handover_report_hashes
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.vehicle_handover_signatures;
create trigger zzz_org_change_guard before update on public.vehicle_handover_signatures
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.vehicle_handovers;
create trigger zzz_org_change_guard before update on public.vehicle_handovers
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.vehicle_inspections;
create trigger zzz_org_change_guard before update on public.vehicle_inspections
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.vehicle_odometer_entries;
create trigger zzz_org_change_guard before update on public.vehicle_odometer_entries
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.vehicle_positions;
create trigger zzz_org_change_guard before update on public.vehicle_positions
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.vehicle_status_events;
create trigger zzz_org_change_guard before update on public.vehicle_status_events
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.vehicle_tasks;
create trigger zzz_org_change_guard before update on public.vehicle_tasks
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.vehicle_telematics_map;
create trigger zzz_org_change_guard before update on public.vehicle_telematics_map
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.vehicles;
create trigger zzz_org_change_guard before update on public.vehicles
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.workshop_equipment;
create trigger zzz_org_change_guard before update on public.workshop_equipment
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.workshop_equipment_checks;
create trigger zzz_org_change_guard before update on public.workshop_equipment_checks
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.workshop_items;
create trigger zzz_org_change_guard before update on public.workshop_items
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

drop trigger if exists zzz_org_change_guard on public.workshop_movements;
create trigger zzz_org_change_guard before update on public.workshop_movements
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

commit;
