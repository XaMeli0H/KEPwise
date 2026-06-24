-- supabase/migrations/20260623120100_024_employee_fields.sql
-- Базовая карточка сотрудника: имя/фамилия (full_name остаётся основным
-- отображаемым полем, собирается из них), телефон, адрес прописки (Anschrift),
-- дата рождения (напоминания о ДР), свободные заметки, годовой лимит отпуска
-- (Urlaubsanspruch). Наследуют RLS таблицы employees.

alter table public.employees
  add column first_name text not null default '',
  add column last_name text not null default '',
  add column phone text not null default '',
  add column address text not null default '',
  add column birth_date date,
  add column notes text not null default '',
  add column vacation_days_per_year integer
    check (vacation_days_per_year is null or vacation_days_per_year >= 0);
