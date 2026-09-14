-- 140. Право «Страховки» читает машины (14.09).
--
-- Зачем: `vehicles select` (116) знает fleet / fuel / maintenance, плюс
-- отдельные политики для compliance (115), inspection (123) и scheduling (135).
-- Модуля `insurance` среди них нет — а экран страховок показывает у каждого
-- полиса номер машины и предлагает её в форме. У человека с одним правом
-- «Страховки» выборка машин возвращает ноль строк со статусом 200: полисы
-- рисуются без номеров, а выбрать машину в новой полисе не из чего. Отказа не
-- видно нигде — это тот самый тихий отказ из AGENTS.md.
--
-- Нашёл разбор безопасности 14.09, когда у страховок появилась своя категория
-- ответственности (139): напоминание о Kündigungsfrist адресуется ответственному
-- за страховки, движок отбрасывает полисы машин, которых он «не видит», и
-- напоминание не приходит ни ему, ни владельцу — фолбэк считает, что право у
-- него есть. Пропущенный срок расторжения стоит года лишних взносов.
--
-- Только чтение. Запись машин по-прежнему одна — `fleet` (политики vehicles
-- insert/update/delete не трогаем).
begin;
set local lock_timeout = '5s';

drop policy if exists "vehicles select for insurance" on public.vehicles;
create policy "vehicles select for insurance" on public.vehicles
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.module_org_ids('insurance'))));

commit;
