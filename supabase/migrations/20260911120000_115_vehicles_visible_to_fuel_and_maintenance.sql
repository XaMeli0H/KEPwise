-- 115. Машины и людей видят топливо и мастерская.
--
-- Прогон 11.09 нашёл два экрана, которые врали не из-за кода, а из-за прав:
--
--   • Бухгалтер с правом только на «Топливо» открывал реестр карт и видел
--     «Не выдана · на базе, Лимит · 0 из 160 л» у карты, которая на самом деле
--     выдана водителю и превысила лимит на 21 литр. Экран, сделанный чтобы
--     ловить перерасход, показывал ноль. Причина: реестр читает машины и
--     держателей карт, а политики `vehicles select` и `employees select`
--     пускали только автопарк, кадры и планирование.
--
--   • Мастер цеха с правом только на «Мастерскую» видел 32 позиции склада и
--     1 ремонт, но 0 машин и 0 сотрудников — не мог указать, на какую машину
--     ушла запчасть, и экран не говорил почему.
--
-- Решение: чтение машин и сотрудников открыто модулям «Топливо» и
-- «Мастерская». Это только select. Запись по-прежнему у автопарка и кадров.
--
-- Что это расширяет и почему это принято сознательно: политика — построчная,
-- поэтому роль «топливо» технически сможет прочитать любую колонку строки
-- сотрудника через PostgREST. Экраны топлива и мастерской реквизиты не
-- рисуют, а выгрузка с реквизитами по-прежнему требует права кадров
-- (export-rows.ts). Запись об этом — в qa/decisions.md.
--
-- `drop policy if exists` + `create policy`: политику нельзя изменить по месту,
-- а повторное применение должно быть безопасным.

begin;

drop policy if exists "vehicles select" on public.vehicles;
create policy "vehicles select" on public.vehicles
  for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_has_module(organization_id, 'fleet')
      or public.current_user_has_module(organization_id, 'fuel')
      or public.current_user_has_module(organization_id, 'maintenance')
    )
  );

drop policy if exists "employees select" on public.employees;
create policy "employees select" on public.employees
  for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_has_module(organization_id, 'fleet')
      or public.current_user_has_module(organization_id, 'hr')
      or public.current_user_has_module(organization_id, 'scheduling')
      or public.current_user_has_module(organization_id, 'fuel')
      or public.current_user_has_module(organization_id, 'maintenance')
    )
  );

commit;
