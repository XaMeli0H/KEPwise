-- 281: основание ухода «Окончание стажировки» (Ende des Praktikums), заказ 29.10.2026.
--
-- Бывает, что человек проходит только стажировку (Praktikum): трудовой договор
-- (Arbeitsvertrag) с ним не заключают, и на этом сотрудничество кончается. Ни одно
-- из трёх оснований 146 сюда не подходит: это не Kündigung и не Aufhebungsvereinbarung —
-- договора, который расторгают, нет. Кадровик выбирал неверное основание, и отчёт по
-- текучке считал окончание стажировки увольнением по инициативе стороны.
--
-- Значение добавляется к списку, прежние три не трогаем: записи с ними остаются как
-- есть. Колонка — text с check (не enum), поэтому просто пересоздаём check с новым
-- списком. Имя ограничения — то, что Postgres дал безымянному check в 146
-- (`employees_termination_type_check`); `if exists` — на случай, если в облаке его
-- уже переименовали. lock_timeout — как в 146: alter table берёт ACCESS EXCLUSIVE.
begin;
set local lock_timeout = '5s';

alter table public.employees drop constraint if exists employees_termination_type_check;
alter table public.employees
  add constraint employees_termination_type_check
    check (termination_type in ('employer', 'employee', 'mutual_agreement', 'internship_end'));

comment on column public.employees.termination_type is
  'Основание ухода: employer = Kündigung durch AG, employee = Kündigung durch AN, mutual_agreement = Aufhebungsvereinbarung, internship_end = Ende des Praktikums (договора не было). null — работает или архивирован без основания (откат импорта, DSGVO).';

commit;
