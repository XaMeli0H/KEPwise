-- 141. Право «Обход» читает сотрудников (14.09).
--
-- Зачем: в осмотре повреждений называют виновника, и список водителей берётся
-- из `employees`. Политика `employees select` (116) знает fleet / hr /
-- scheduling / fuel / maintenance, отдельная — compliance (070). Модуля
-- `inspection` среди них нет: у человека с одним правом «Обход» выборка
-- возвращает ноль строк со статусом 200, и в форме остаётся единственный пункт
-- «Виновник неизвестен». Отказа не видно — тихий отказ из AGENTS.md.
--
-- Раньше это почти никого не задевало: напоминания о повреждениях уходили
-- ответственному за автопарк, а он сотрудников читает. С 14.09 они адресованы
-- ответственному за повреждения (решение владельца, вариант Б разбора QA), то
-- есть человека с правом «Обход» теперь прямо зовут дозаполнить осмотр — а
-- дозаполнение одноразовое (077), и «неизвестен» сохранился бы навсегда.
--
-- Только чтение: заводить и править сотрудников по-прежнему могут `hr` и
-- `fleet` (политику `employees write` не трогаем). Тот же объём, что уже есть у
-- топлива и мастерской, — модель прав не расширяется, а достраивается.
begin;
set local lock_timeout = '5s';

drop policy if exists "employees select for inspection" on public.employees;
create policy "employees select for inspection" on public.employees
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.module_org_ids('inspection'))));

commit;
