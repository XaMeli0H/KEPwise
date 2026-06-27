-- 029: «Работает с» (дата приёма) + ручная корректировка остатка отпуска.
-- employed_since — для статистики стажа и пропорционального расчёта отпуска за год приёма.
-- vacation_days_adjustment — «костыль» для импорта/переноса: фактический остаток на старте
-- (система не знает прошлых отпусков). Прибавляется к остатку, может быть отрицательным.

begin;

alter table employees
  add column if not exists employed_since date,
  add column if not exists vacation_days_adjustment integer not null default 0;

commit;
