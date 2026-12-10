-- 293. KEPgeo: кто отвечал за машину в момент стоянки — имя и фото для метки на карте.
--
-- Зачем: в истории машины выбранная стоянка — синяя метка «P», и диспетчер не видит, чья
-- это была стоянка. Владелец (10.12, решение №670) попросил фото ответственного, причём
-- того, кто был закреплён ИМЕННО тогда: машину могли передать, и нынешний водитель на
-- стоянке прошлой недели ввёл бы в заблуждение.
-- Решение: функция по образцу 254 (`kepgeo_fleet`). Держателю «KEPgeo» не открыты ни
-- история закреплений (`vehicle_assignments` — право «Автопарк» / «Отпуска»), ни таблица
-- `employees` (Steuer-ID, IBAN), поэтому security definer отдаёт ровно три поля: id,
-- имя и путь фото одного человека. Путь подписывает сервер (`employeePhotoHrefs` сверяет
-- папку именно этого сотрудника), `driver_id` нужен для этой сверки.
-- Отвергнуто (решение владельца №674): читать закрепления служебным ключом из server
-- action — тогда права проверял бы только код, без второго слоя в базе.
--
-- Правило выбора: строка закрепления машины, начавшаяся не позже `p_at` и не закрытая к
-- нему (`released_at` — граница исключительно: в минуту передачи отвечает новый); из
-- нескольких — самая поздняя по началу. Нет такой — пусто, метка остаётся с «P».
-- Строки со `start_known = false` (150) несут `assigned_at` = момент чистки: стоянка
-- раньше него честно остаётся без ответственного, а не получает выдуманного.
-- Сотрудник — только из локаций своей компании (как 254: правкой `employee_id` в обход
-- формы нельзя вытянуть чужого). Машина — активной организации `p_org`.
-- Модуль доступа: 'kepgeo'. Условия доступа — как у `kepgeo_fleet` (254).

begin;

create or replace function public.kepgeo_stop_driver(p_org uuid, p_vehicle uuid, p_at timestamptz)
returns table (
  driver_id uuid,
  driver_name text,
  driver_photo_path text
)
language sql stable security definer set search_path = public as $$
  select e.id, e.full_name, e.photo_path
  from public.vehicles v
  join public.organizations o on o.id = v.organization_id
  join lateral (
    select a.employee_id
    from public.vehicle_assignments a
    where a.vehicle_id = v.id
      and a.assigned_at <= p_at
      and (a.released_at is null or a.released_at > p_at)
    order by a.assigned_at desc, a.id desc
    limit 1
  ) cur on true
  join public.employees e
    on e.id = cur.employee_id
   and e.organization_id in (select public.company_org_ids(coalesce(o.parent_id, o.id)))
  where v.id = p_vehicle
    and v.organization_id = p_org
    and public.current_user_has_module(p_org, 'kepgeo')
    and p_org in (select public.kepgeo_org_ids());
$$;
-- default ACL схемы public выдаёт execute anon напрямую — revoke from public его не снимает.
revoke all on function public.kepgeo_stop_driver(uuid, uuid, timestamptz) from public, anon;
grant execute on function public.kepgeo_stop_driver(uuid, uuid, timestamptz) to authenticated;

commit;
