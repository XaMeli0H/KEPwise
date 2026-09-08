-- 081: кадровые номера сотрудника — Steuer-ID, номер социального страхования,
-- больничная касса и банковский счёт для выплаты зарплаты.
--
-- Sozialversicherungsnummer и Rentenversicherungsnummer в Германии — один и тот
-- же номер DRV, поэтому колонка одна; в интерфейсе подписаны оба названия.
--
-- Колонки живут прямо в employees (решение пользователя): их видит каждый, у
-- кого есть доступ к карточке сотрудника — модули fleet, hr или scheduling.
-- Отдельной таблицы с более узкой RLS сознательно не заводим. Политики
-- наследуются от employees, новых прав не появляется.

begin;

alter table public.employees
  add column if not exists tax_id text not null default '',
  add column if not exists social_security_number text not null default '',
  add column if not exists health_insurance text not null default '',
  add column if not exists iban text not null default '',
  add column if not exists bic text not null default '';

comment on column public.employees.tax_id is
  'Steuerliche Identifikationsnummer (11 цифр, хранится без разделителей)';
comment on column public.employees.social_security_number is
  'Sozialversicherungsnummer = Rentenversicherungsnummer (12 знаков, без разделителей)';
comment on column public.employees.health_insurance is
  'Krankenkasse — название кассы свободным текстом';
comment on column public.employees.iban is
  'IBAN без пробелов, верхний регистр; проверяется mod-97 в приложении';
comment on column public.employees.bic is
  'BIC/SWIFT, верхний регистр, 8 или 11 знаков';

commit;
