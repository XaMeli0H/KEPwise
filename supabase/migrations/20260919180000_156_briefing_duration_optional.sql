-- 156: продолжительность инструктажа становится необязательной.
--
-- Владелец убрал поле из формы: остаётся дата — «когда провели». Раз человек
-- продолжительность больше не вводит, писать её нельзя ВООБЩЕ: она печатается в
-- Nachweis, который читает проверяющий, и число, подставленное программой за
-- человека, — выдуманное доказательство. Поэтому колонка становится nullable, а
-- документ печатает строку только когда значение есть.
--
-- Проверку диапазона сохраняем для тех записей, где значение всё-таки задано
-- (старые ведомости и те, кто впишет его руками через API): 0 минут или 10 000
-- минут в доказательном документе бессмысленны ровно так же, как раньше.
--
-- Существующие строки не трогаются: у них значение уже стоит и останется.
--
-- Одной транзакцией и с таймаутом блокировки (образец — 116): alter table берёт
-- ACCESS EXCLUSIVE, и лучше упасть на таймауте, чем встать поперёк рабочего дня.
begin;
set local lock_timeout = '5s';

alter table public.staff_briefings
  alter column duration_minutes drop not null;

alter table public.staff_briefings
  drop constraint if exists staff_briefings_duration_minutes_check;

alter table public.staff_briefings
  add constraint staff_briefings_duration_minutes_check
    check (duration_minutes is null or duration_minutes between 1 and 600);

comment on column public.staff_briefings.duration_minutes is
  'Продолжительность в минутах. NULL — не указана: в форме поля нет, и в Nachweis строка не печатается.';

commit;
