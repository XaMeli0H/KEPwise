-- supabase/migrations/20261015090000_260_job_role_supervisor.sql
-- 260. Должность «Supervisor» в закрытом списке `employees.job_role`.
--
-- Зачем: у пилота есть супервайзеры, а в списке 167 их нет — заводили как
-- «Fuhrparkleiter» или «Sonstiges» (просьба 15.10 из приложения).
-- Решение владельца 15.10: «просто название» — своих правил у позиции нет.
-- Поэтому в коде она ведёт себя как `other`: вариант бланка инструктажа
-- выбирает человек (variantForJobRole → ''), в списки людей Marktzugang (210)
-- и в KEP-строки численности не входит. Здесь только расширяем
-- check-ограничение, данные не трогаем. Enum'а нет, ограничение пересоздаётся.
-- Модуль доступа: 'hr' (таблица employees, политики без изменений).

begin;
set local lock_timeout = '5s';

alter table public.employees
  drop constraint if exists employees_job_role_check;
alter table public.employees
  add constraint employees_job_role_check check (job_role in (
    'driver',            -- Fahrer
    'foreman',           -- Vorarbeiter (167)
    'supervisor',        -- Supervisor (260)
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
  'Закрытый список должностей (086, +foreman/transport_manager в 167, +supervisor в 260). Тот же список — JOB_ROLES в src/types/database.ts и выпадающий список импорта.';

commit;
