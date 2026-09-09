-- 096: полис удаляет только администратор организации.
--
-- В 092 мы закрыли историю взносов: менять нельзя никому, удалять — админу.
-- Но каскад от самого полиса это обходил: редактор модуля жал «удалить полис»
-- и уносил всю историю цен за годы. Правило действовало ровно один уровень.
--
-- Заодно снимаем право UPDATE у роли anon — политик для неё нет, но пусть
-- отзыв будет симметричным с authenticated.

begin;

drop policy if exists "insurance policies write" on public.insurance_policies;

create policy "insurance policies insert" on public.insurance_policies
  for insert to authenticated
  with check (public.current_user_can_edit_module(organization_id, 'insurance'));

create policy "insurance policies update" on public.insurance_policies
  for update to authenticated
  using (public.current_user_can_edit_module(organization_id, 'insurance'))
  with check (public.current_user_can_edit_module(organization_id, 'insurance'));

create policy "insurance policies delete" on public.insurance_policies
  for delete to authenticated
  using (public.current_user_is_org_admin(organization_id));

revoke update on public.insurance_premiums from anon;

commit;
