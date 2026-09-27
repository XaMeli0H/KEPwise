-- supabase/migrations/20260928040000_199_kepgeo_journal_follows_vehicle.sql
-- 199. Журнал команд KEPgeo едет за машиной при переезде между депо.
--
-- Зачем (решение владельца 28.09): журнал команд виден по депо, как карта —
-- человек видит команды машин СВОЕЙ локации. Карта это уже делает: крон точек
-- (positions-sync.ts) пересаживает строку `vehicle_positions` в новое депо на
-- следующей минуте. Журнал `kepgeo_command_log` (183) — нет:
-- move_vehicle_to_location (132 → 174 → 187) переносит всю историю машины, но
-- журнал в её списке не значится. После переезда «кто и когда глушил эту
-- машину» оставался в старом депо (там машины уже нет), а новое депо видело
-- историю с чистого листа.
--
-- Решение — триггер на vehicles, а не правка move_vehicle_to_location: тело
-- функции длинное, и переписывать его целиком ради одной строки значит
-- рисковать остальными (тот же выбор, что 185 и 186 со сканами больничных).
-- Смена organization_id у машины бывает только переездом: роль клиента её не
-- делает (страж zzz_org_change_guard, 194).
--
-- Append-only (183) не нарушается и исключения не требует: триггер журнала
-- пропускает правку на глубине pg_trigger_depth() > 1 — это та же дверь, что
-- у каскадов (удаление машины ставит vehicle_id = null). Строка меняет только
-- организацию; кто, что, когда и исход остаются как были. Страж 194 пускает:
-- функция security definer, current_user внутри — postgres.
--
-- Строки без машины (зоны — команда `zone`) остаются у организации, где их
-- записали: машины, за которой ехать, у них нет.
--
-- Разовая досылка: строки машин, уже переехавших до этой миграции, переносим
-- в текущее депо машины. На глубине 1 триггер append-only такую правку
-- отклонил бы, поэтому на время досылки внутри транзакции он выключен
-- (disable trigger — под ролью владельца таблицы, SQL Editor / postgres).
-- Досылка трогает только organization_id и только в пределах компании машины.
--
-- Откат: drop trigger vehicles_move_kepgeo_journal on public.vehicles;
--        drop function public.vehicles_move_kepgeo_journal();
-- Модуль доступа: 'kepgeo' (чтение журнала — политика 183, не меняется).

begin;
set local lock_timeout = '5s';

create or replace function public.vehicles_move_kepgeo_journal()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.kepgeo_command_log
     set organization_id = new.organization_id
   where vehicle_id = new.id
     and organization_id is distinct from new.organization_id;
  return null;
end;
$$;

comment on function public.vehicles_move_kepgeo_journal() is
  'Журнал команд KEPgeo едет за машиной при переезде между депо (199).';

revoke all on function public.vehicles_move_kepgeo_journal() from public, anon, authenticated;

drop trigger if exists vehicles_move_kepgeo_journal on public.vehicles;
create trigger vehicles_move_kepgeo_journal
  after update of organization_id on public.vehicles
  for each row
  when (old.organization_id is distinct from new.organization_id)
  execute function public.vehicles_move_kepgeo_journal();

-- Разовая досылка для машин, переехавших раньше.
alter table public.kepgeo_command_log disable trigger kepgeo_command_log_append_only;
update public.kepgeo_command_log l
   set organization_id = v.organization_id
  from public.vehicles v
  join public.organizations vo on vo.id = v.organization_id
  join public.organizations lo on coalesce(lo.parent_id, lo.id) = coalesce(vo.parent_id, vo.id)
 where v.id = l.vehicle_id
   and lo.id = l.organization_id
   and l.organization_id <> v.organization_id;
alter table public.kepgeo_command_log enable trigger kepgeo_command_log_append_only;

commit;
