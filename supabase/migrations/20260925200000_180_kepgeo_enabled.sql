-- 180. KEPgeo включает платформа, фирме по одной (решение владельца 25.09).
--
-- Зачем: карта KEPgeo (179) есть только у фирм с нашей телематикой, и решать,
-- у кого она есть, должен провайдер, а не сама фирма. До этого «есть KEPgeo»
-- выводилось из подключения телематики, которое фирма заводит сама в
-- настройках: любая компания могла выбрать провайдера «KEPgeo» (098) и
-- получить вкладку с «нет связи». Флаг — единственный источник правды.
--
-- Кто ставит: только платформа через сервисный ключ (`setOrgKepgeo`). Три
-- слоя: (1) колоночный grant на organizations (128) новую колонку не
-- включает, PATCH от authenticated отвалится на 42501; (2) триггер
-- organizations_column_rights (149) получает ветку про флаг — защита не
-- зависит от того, что кто-то однажды расширит список grant; (3) чтение точек
-- и парка для карты проверяет флаг компании функцией kepgeo_org_ids(): фирму
-- выключили — прямой GET к vehicle_positions тоже пуст, не только страница.
--
-- Живёт на компании: подключение телематики тоже у компании, депо наследуют
-- (kepgeo_org_ids отдаёт и депо, если флаг у их компании). Одна колонка, а не
-- jsonb «features»: у флага своё имя и своё решение, как у
-- support_access_enabled. Бэкфилла из подключений нет намеренно (сторож
-- миграции): подключение фирма могла завести сама, а флаг — решение платформы;
-- пилотной фирме его ставит кнопка в кабинете.

begin;

set local lock_timeout = '5s';

alter table public.organizations
  add column if not exists kepgeo_enabled boolean not null default false;

-- ═══ Второй слой: триггер прав по колонкам (149) знает про флаг ═══════════
create or replace function public.organizations_column_rights()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_is_head boolean := old.parent_id is null;
begin
  -- Миграции (без JWT) и сервисный ключ платформы. PostgREST выставляет
  -- claims и сервисному ключу — с ролью service_role; пустая строка в jsonb не
  -- приводится, отсюда nullif.
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role' then
    return new;
  end if;
  -- Согласия подписывает клиент своим аккаунтом: не сессия поддержки, не право.
  if (new.support_access_enabled is distinct from old.support_access_enabled
      or new.support_consent_at is distinct from old.support_consent_at
      or new.avv_accepted_at is distinct from old.avv_accepted_at
      or new.avv_accepted_by is distinct from old.avv_accepted_by
      or new.avv_accepted_ip is distinct from old.avv_accepted_ip)
     and new.id not in (select public.admin_org_ids_direct()) then
    raise exception 'forbidden_consent' using errcode = '42501';
  end if;
  -- Флаг KEPgeo (180) ставит только платформа: у фирмы права на него нет ни у
  -- кого. Колоночный grant его и так не выдаёт; здесь — чтобы защита не
  -- держалась на одном списке, который однажды расширят.
  if new.kepgeo_enabled is distinct from old.kepgeo_enabled
     and not public.is_platform_admin() then
    raise exception 'forbidden_platform_flag' using errcode = '42501';
  end if;
  if public.is_platform_admin() then
    return new;
  end if;
  -- Право одно на всю компанию: держатель, состоящий только в дочерней
  -- локации, правит и строку головной (неделя отпуска, имя фирмы) —
  -- поэтому для головной проверяем по компании (edit_company_ids).
  if ((v_is_head and new.name is distinct from old.name)
      or new.timezone is distinct from old.timezone
      or new.inspection_interval_months is distinct from old.inspection_interval_months
      or new.damage_report_email is distinct from old.damage_report_email
      or new.vacation_week is distinct from old.vacation_week)
     and new.id not in (select public.admin_or_edit_org_ids('org'))
     and not (v_is_head and new.id in (select public.edit_company_ids('org'))) then
    raise exception 'forbidden_org_settings' using errcode = '42501';
  end if;
  if ((not v_is_head and new.name is distinct from old.name)
      or new.location_name is distinct from old.location_name
      or new.federal_state is distinct from old.federal_state)
     and new.id not in (select public.admin_or_edit_org_ids('depots'))
     and not (v_is_head and new.id in (select public.edit_company_ids('depots'))) then
    raise exception 'forbidden_depot_settings' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.organizations_column_rights() from public, anon, authenticated;

-- ═══ Третий слой: карта видна только фирмам с флагом ═════════════════════
-- Организации, чья компания (сама или головная) включена платформой. Паттерн
-- 083/116: список организаций, не вызов на каждую строку.
create or replace function public.kepgeo_org_ids()
returns setof uuid language sql stable security definer set search_path = public as $$
  select o.id
  from public.organizations o
  join public.organizations c on c.id = coalesce(o.parent_id, o.id)
  where c.kepgeo_enabled
    -- Только свои организации: иначе любой вошедший (security definer) узнал
    -- бы id всех клиентов KEPgeo. Политики и так пересекают с member_org_ids.
    and o.id in (select public.member_org_ids());
$$;
-- default ACL схемы public выдаёт execute anon напрямую — revoke from public его не снимает.
revoke all on function public.kepgeo_org_ids() from public, anon;
grant execute on function public.kepgeo_org_ids() to authenticated;

drop policy if exists "kepgeo can read vehicle_positions" on public.vehicle_positions;
create policy "kepgeo can read vehicle_positions"
  on public.vehicle_positions for select to authenticated
  using (
    organization_id in (select public.member_org_ids())
    and organization_id in (select public.module_org_ids('kepgeo'))
    and organization_id in (select public.kepgeo_org_ids())
  );

-- Парк для карты (179): то же условие — право есть, фирму выключили → пусто.
-- Архивные машины отдаём с флагом, а не прячем: точка проданной машины, чей
-- трекер в KEPgeo ещё числится, подписывается «машина в архиве», а не «проверь
-- номер в автопарке» (ложный след). Имён водителей у архивных нет по смыслу.
drop function if exists public.kepgeo_fleet(uuid);
create function public.kepgeo_fleet(p_org uuid)
returns table (id uuid, plate_number text, fleet_number text, driver_name text, is_archived boolean)
language sql stable security definer set search_path = public as $$
  select v.id, v.plate_number, v.fleet_number,
         case when v.is_archived then null else e.full_name end,
         v.is_archived
  from public.vehicles v
  left join public.employees e on e.id = v.assigned_employee_id
  where v.organization_id = p_org
    and public.current_user_has_module(p_org, 'kepgeo')
    and p_org in (select public.kepgeo_org_ids())
  order by v.fleet_number;
$$;
revoke all on function public.kepgeo_fleet(uuid) from public, anon;
grant execute on function public.kepgeo_fleet(uuid) to authenticated;

commit;
