-- 101: сканы полисов защищаем так же, как взносы в 092.
--
-- В 091 у файлов осталась политика `for all`: редактор модуля мог переписать
-- file_path у чужой записи, подменив показываемый документ, или удалить ссылку
-- на скан. Полис — доказательство перед заказчиком и ведомством, подменять его
-- незаметно нельзя.
--
-- Вторая причина точная: удаление объекта в бакете documents политика 008
-- разрешает только администратору организации. Пока строку мог удалить
-- редактор, получалось молча: строка исчезала, а файл навсегда оставался в
-- бакете без единой ссылки на него. Теперь право на строку и право на файл
-- сошлись — удаляет администратор, и обе половины уходят вместе.

begin;

drop policy if exists "insurance files write" on public.insurance_files;

create policy "insurance files insert" on public.insurance_files
  for insert to authenticated
  with check (public.current_user_can_edit_module(organization_id, 'insurance'));

create policy "insurance files delete" on public.insurance_files
  for delete to authenticated
  using (public.current_user_is_org_admin(organization_id));

-- Второй слой: даже при ошибке в политике подмена пути не пройдёт.
revoke update on public.insurance_files from authenticated;

commit;
