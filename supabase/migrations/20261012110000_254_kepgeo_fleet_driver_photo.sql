-- 254. KEPgeo: `kepgeo_fleet` отдаёт ещё и фото закреплённого водителя — для метки на карте.
--
-- Зачем: на карте машина — кружок с номером парка, и диспетчер каждый раз вспоминает, чей это
-- номер. Владелец (11.10) попросил лицо водителя на метке: фото 40 px, номер — плашкой снизу.
-- Решение: функция уже отдаёт имя закреплённого водителя (179/180), добавляем `driver_id` и
-- `driver_photo_path` тем же правилом — у машины в архиве оба null. Больше из `employees`
-- ничего не открывается: там Steuer-ID и IBAN, поэтому таблицу держателю «KEPgeo» по-прежнему
-- не даём, а путь к фото подписывает сервер (`employeePhotoSignedUrls` сверяет, что файл лежит
-- в папке именно этого сотрудника; `driver_id` нужен для этой сверки. Отдельным полем он в
-- браузер не идёт, но id сотрудника есть в самом пути фото — это id человека своей фирмы).
-- Фото значит «закреплён за машиной» — то же, что имя в списке: замену из Tourenplanung и
-- отпуск карта не знает (как и «Блокировки»). Нет водителя или фото — метка прежняя, с номером.
-- Право: фото видит любой с правом «KEPgeo», как в «Автопарке» видит держатель «Автопарка»
-- (решение владельца 11.10, qa/decisions.md).
-- Заодно закрыта щель 179/180: join не сверял фирму сотрудника. FK и политика `vehicles`
-- смотрят только на машину, и правкой `assigned_employee_id` в обход формы можно было
-- вытянуть через эту функцию имя (а теперь было бы и путь фото) чужого сотрудника.
-- Сверяем компанию, а не локацию: водитель из соседней локации своей фирмы — законный случай.
-- Тип возврата меняется, поэтому drop + create; права после drop выдаются заново.
-- Модуль доступа: 'kepgeo'. Условия доступа — без изменений, как в 180.

begin;

drop function if exists public.kepgeo_fleet(uuid);
create function public.kepgeo_fleet(p_org uuid)
returns table (
  id uuid,
  plate_number text,
  fleet_number text,
  driver_name text,
  is_archived boolean,
  driver_id uuid,
  driver_photo_path text
)
language sql stable security definer set search_path = public as $$
  select v.id, v.plate_number, v.fleet_number,
         case when v.is_archived then null else e.full_name end,
         v.is_archived,
         case when v.is_archived then null else e.id end,
         case when v.is_archived then null else e.photo_path end
  from public.vehicles v
  join public.organizations o on o.id = v.organization_id
  left join public.employees e
    on e.id = v.assigned_employee_id
   and e.organization_id in (select public.company_org_ids(coalesce(o.parent_id, o.id)))
  where v.organization_id = p_org
    and public.current_user_has_module(p_org, 'kepgeo')
    and p_org in (select public.kepgeo_org_ids())
  order by v.fleet_number;
$$;
revoke all on function public.kepgeo_fleet(uuid) from public, anon;
grant execute on function public.kepgeo_fleet(uuid) to authenticated;

commit;
