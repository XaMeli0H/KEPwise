-- 094: удалить машину насовсем может только администратор организации.
--
-- Политика `vehicles write` была одна на всё — FOR ALL, — и разрешала DELETE
-- всякому с правом правки автопарка. Приложение так не делает: удаление
-- насовсем живёт в архиве и требует администратора (deleteVehiclePermanently).
-- Но правило существовало только в коде, а запрос по сети шёл мимо него.
--
-- Цена ошибки высока: удаление машины каскадом уносит четырнадцать таблиц —
-- подписанные акты передачи, протоколы осмотра повреждений, журнал пробега,
-- журнал статусов, ремонты, заправки. Это доказательная база, которую по HGB
-- хранят десять лет, и восстановить её нечем.
--
-- Теперь: править — редактору автопарка, удалять — администратору.

begin;

drop policy if exists "vehicles write" on public.vehicles;

create policy "vehicles insert" on public.vehicles for insert to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, 'fleet')
  );

create policy "vehicles update" on public.vehicles for update to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, 'fleet')
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, 'fleet')
  );

create policy "vehicles delete" on public.vehicles for delete to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and public.current_user_is_org_admin(organization_id)
  );

commit;
