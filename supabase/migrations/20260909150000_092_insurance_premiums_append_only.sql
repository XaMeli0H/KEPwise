-- 092: история взносов становится по-настоящему append-only.
--
-- В 091 у неё стояла политика `for all`, то есть UPDATE и DELETE были открыты
-- всякому с правом правки модуля. Проверка на живой базе показала худший
-- сценарий: взнос 1000 € переписывается в 1 € задним числом и затем исчезает —
-- без ошибки, без следа и без возможности установить, что правка была. Для
-- денег, которые хранят десять лет, это негодно.
--
-- Теперь: вносить может редактор модуля, удалять — только администратор
-- организации (ошибку ввода надо чем-то чинить), менять нельзя никому. Правка
-- цены делается новой строкой — из них и складывается история роста.
--
-- Плюс уникальность даты: двойное нажатие кнопки продления создавало два взноса
-- на одну дату, после чего «текущий взнос» становился неопределённым, а график
-- показывал выдуманный скачок.

begin;

drop policy if exists "insurance premiums write" on public.insurance_premiums;

create policy "insurance premiums insert" on public.insurance_premiums
  for insert to authenticated
  with check (public.current_user_can_edit_module(organization_id, 'insurance'));

-- Удаление — админу организации: строка ввода ошибочна целиком, а не «немного».
create policy "insurance premiums delete" on public.insurance_premiums
  for delete to authenticated
  using (public.current_user_is_org_admin(organization_id));

-- Второй слой: даже при ошибке в политике UPDATE не пройдёт.
revoke update on public.insurance_premiums from authenticated;

create unique index if not exists insurance_premiums_policy_date_uidx
  on public.insurance_premiums (policy_id, valid_from);

commit;
