-- supabase/migrations/20260925100000_179_vehicle_positions.sql
-- 179. Точки машин для живой карты KEPgeo (спек 2026-09-25-kepgeo-map-design).
--
-- Зачем: карта парка в KEPwise. Точки живут у нас, а не читаются с VPS KEPgeo
-- при каждом открытии: моргнул VPS — карта показывает последние точки с честной
-- давностью, а не пустой экран; десять диспетчеров с открытой картой не стоят
-- KEPgeo ни одного запроса (крон раз в минуту — один запрос на фирму).
--
-- Решение: одна строка на машину провайдера, перезаписывается (это НЕ история;
-- история — отдельная append-only таблица, когда появится читатель, иначе
-- миллионы строк впустую). Сшивка с парком — по госномеру при записи, поэтому
-- `vehicle_id` может быть null: точка есть, машины с таким номером у нас нет —
-- и это видно на экране, а не спрятано.
--
-- Модуль доступа: 'kepgeo' (право на карту, только просмотр; настройки
-- подключения остаются под 'telematics'). Записи политик нет намеренно: пишет
-- только сервисный ключ (крон и кнопка «Обновить» после гарда в действии).
-- Статус синка — на подключении, чтобы экран мог сказать «обновлено 3 мин
-- назад» или «не удалось обновить с 14:02»; время успеха и время ошибки —
-- РАЗНЫЕ колонки: ошибка не должна двигать «обновлено» (прогулка 25.09).

begin;
set local lock_timeout = '5s';

create table public.vehicle_positions (
  id uuid primary key default gen_random_uuid(),
  -- Организация сшитой машины (её депо); у несшитой точки — организация
  -- подключения. По ней же RLS: депо видит свои машины, компания — свои.
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Постоянный номер машины у провайдера (veh_7): переживает замену трекера.
  external_id text not null,
  -- Госномер, как печатает провайдер: по нему сшивка, по нему же подпись у
  -- точки, которой в парке нет.
  plate text not null default '',
  vehicle_id uuid references public.vehicles (id) on delete set null,
  lat double precision not null,
  lon double precision not null,
  course_deg real,
  speed_kmh real,
  -- null = провайдер не знает. НЕ false: «зажигание выключено» и «неизвестно» —
  -- разные состояния, и второе не даёт права сказать «стоит».
  ignition boolean,
  moving boolean,
  -- Время ЗАМЕРА (fixTime), не ответа сервера: у стоящей машины это момент
  -- остановки (трекер на стоянке не пишет), у едущей — свежесть связи.
  fixed_at timestamptz,
  fetched_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, external_id)
);

comment on table public.vehicle_positions is
  'Последняя точка каждой машины провайдера телематики (KEPgeo). Перезаписывается кроном раз в минуту; не история.';

-- Отдельного индекса по organization_id нет: его уже даёт unique (075 — то же).
create index vehicle_positions_vehicle_idx on public.vehicle_positions (vehicle_id) where vehicle_id is not null;

create trigger vehicle_positions_set_updated_at
before update on public.vehicle_positions
for each row execute function public.set_updated_at();

alter table public.vehicle_positions enable row level security;

-- Чтение — право «KEPgeo» (карта). Паттерн 083/145: списки организаций, не
-- вызов функции на каждую строку.
create policy "kepgeo can read vehicle_positions"
  on public.vehicle_positions for select to authenticated
  using (
    organization_id in (select public.member_org_ids())
    and organization_id in (select public.module_org_ids('kepgeo'))
  );

-- insert/update/delete-политик нет: пишет только сервисный ключ.

-- Парк для карты. Право «KEPgeo» открывает точки, но НЕ таблицы vehicles и
-- employees — их политики перечисляют модули явно (115/140), и у водителя
-- с одним правом на карту точки пришли бы, а машины и имена — нет: каждая
-- точка «нет в автопарке», ошибки нет (класс 115). Открывать employees целиком
-- нельзя — там Steuer-ID и IBAN (081). Поэтому функция: отдаёт ровно то, что
-- нужно карте, и проверяет право сама. Депо (127): p_org — активная
-- организация, машины — её; переключение локаций делает шапка.
create or replace function public.kepgeo_fleet(p_org uuid)
returns table (id uuid, plate_number text, fleet_number text, driver_name text)
language sql stable security definer set search_path = public as $$
  select v.id, v.plate_number, v.fleet_number, e.full_name
  from public.vehicles v
  left join public.employees e on e.id = v.assigned_employee_id
  where v.organization_id = p_org
    and not v.is_archived
    and public.current_user_has_module(p_org, 'kepgeo')
  order by v.fleet_number;
$$;
revoke all on function public.kepgeo_fleet(uuid) from public;
grant execute on function public.kepgeo_fleet(uuid) to authenticated;

-- Статус синка точек — отдельно от статуса синка пробегов (last_sync_*): они
-- идут с разной частотой и падают независимо.
alter table public.telematics_connections
  add column if not exists positions_synced_at timestamptz,   -- последний УСПЕШНЫЙ синк
  add column if not exists positions_error_at timestamptz,    -- последняя ошибка
  add column if not exists positions_status text not null default '',
  add column if not exists positions_message text not null default '',
  add column if not exists positions_manual_at timestamptz;   -- кулдаун кнопки «Обновить»

comment on column public.telematics_connections.positions_synced_at is
  'Время последнего успешного синка точек; ошибка его не двигает (positions_error_at).';

commit;
