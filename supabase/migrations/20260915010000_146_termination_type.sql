-- 146: основание ухода сотрудника (решение владельца 14.09.2026).
--
-- Увольнение = архивация с датой ухода (employed_until) и основанием. Три
-- основания из кадровой практики Германии: Kündigung durch Arbeitgeber,
-- Kündigung durch Arbeitnehmer, Aufhebungsvereinbarung. Нужны бухгалтерии
-- и Agentur für Arbeit (Sperrzeit при уходе по инициативе работника или по
-- соглашению) и статистике текучки — «сколько ушли сами».
--
-- Почему отдельная колонка, а не archive_reason: archive_reason — свободный
-- текст, его пишут откат импорта («Rückgängig: Import…») и удаление по DSGVO;
-- смешивать с основанием увольнения нельзя, иначе отчёт по текучке считал
-- бы откат импорта увольнением.
--
-- Nullable: у архивных до этой миграции основания нет и дописывать задним
-- числом нечего — поле в карточке остаётся пустым. Восстановление сотрудника
-- очищает колонку вместе с employed_until (restoreEmployee).
--
-- Транзакция и lock_timeout (прогон /qa 14.09): alter table берёт ACCESS
-- EXCLUSIVE, и без таймаута при живых пользователях встал бы в очередь за
-- длинным чтением, заперев на это время всю таблицу сотрудников (урок 12.09).
begin;
set local lock_timeout = '5s';

alter table public.employees
  add column if not exists termination_type text
    check (termination_type in ('employer', 'employee', 'mutual_agreement'));

comment on column public.employees.termination_type is
  'Основание ухода: employer = Kündigung durch AG, employee = Kündigung durch AN, mutual_agreement = Aufhebungsvereinbarung. null — работает или архивирован без основания (откат импорта, DSGVO).';

commit;
