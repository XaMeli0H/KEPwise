-- supabase/migrations/20260921100000_167_job_roles_foreman_transport_manager.sql
-- 167. Должности: Vorarbeiter и Verkehrsleiter в закрытом списке `employees.job_role`.
--
-- Зачем: у пилота есть бригадир (Vorarbeiter) и ответственный за перевозки
-- (Verkehrsleiter — обязательная фигура по § 3 GüKG / Reg. (EG) 1071/2009),
-- а в списке 086 их нет, и обоих заводили как «Sonstiges». По «Sonstiges»
-- инструктажи не подбирают вариант материала, а онбординг по должностям
-- (roles в onboarding_items) не может отделить их от остальных.
-- Решение: расширить check-ограничение, не трогая данные. Подписи «Büro» →
-- «Büroverwaltung» и «Personal» → «Personalverwaltung» — только словарь
-- (ключи office/hr в базе прежние). Enum'а тут нет, ограничение пересоздаётся.
-- Модуль доступа: 'hr' (таблица employees, политики без изменений).

begin;
set local lock_timeout = '5s';

alter table public.employees
  drop constraint if exists employees_job_role_check;
alter table public.employees
  add constraint employees_job_role_check check (job_role in (
    'driver',            -- Fahrer
    'foreman',           -- Vorarbeiter (167)
    'dispatcher',        -- Disponent
    'fleet_manager',     -- Fuhrparkleiter
    'transport_manager', -- Verkehrsleiter (167)
    'mechanic',          -- Werkstatt / Mechaniker
    'warehouse',         -- Lager / Sortierung
    'accountant',        -- Buchhaltung
    'hr',                -- Personalverwaltung
    'office',            -- Büroverwaltung
    'management',        -- Geschäftsführung
    'other'
  ));

comment on constraint employees_job_role_check on public.employees is
  'Закрытый список должностей (086, +foreman/transport_manager в 167). Тот же список — JOB_ROLES в src/types/database.ts и выпадающий список импорта.';

commit;
