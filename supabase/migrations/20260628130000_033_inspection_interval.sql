-- 033: периодичность обходов — настройка на уровне организации (месяцы).
-- Используется в getInspectionOverview/nextInspectionDue + напоминания 10/5/1 день.

begin;

alter table public.organizations
  add column if not exists inspection_interval_months integer not null default 2
    check (inspection_interval_months > 0);

commit;
