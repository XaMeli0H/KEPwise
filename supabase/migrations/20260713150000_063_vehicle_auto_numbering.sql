-- 063: самостоятельная нумерация машин. Номер в парке выдаёт БД: первая
-- добавленная машина организации — «1», вторая — «2» и т.д. Вручную номер не
-- задаётся и не меняется (append-only-логика как у остальной истории).
-- Существующие машины перенумеровываются по порядку добавления (включая
-- архивные — номера уникальны и стабильны, HGB-история не переписывается).

begin;

alter table public.organizations
  add column if not exists vehicle_seq integer not null default 0;

-- Backfill в два прохода: сначала временные уникальные значения, чтобы не
-- столкнуться с unique (organization_id, fleet_number) при перестановке.
update public.vehicles set fleet_number = '·' || id::text;

with numbered as (
  select id,
         row_number() over (partition by organization_id order by created_at, id) as rn
  from public.vehicles
)
update public.vehicles v
set fleet_number = n.rn::text
from numbered n
where n.id = v.id;

update public.organizations o
set vehicle_seq = coalesce(
  (select count(*) from public.vehicles v where v.organization_id = o.id),
  0
);

-- Выдача номера при создании: счётчик на строке организации; конкурентные
-- вставки сериализуются её блокировкой. security definer — счётчик должен
-- инкрементироваться и у fleet-редактора без админ-права на organizations.
create or replace function public.assign_fleet_number()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare seq integer;
begin
  update public.organizations
    set vehicle_seq = vehicle_seq + 1
    where id = new.organization_id
    returning vehicle_seq into seq;
  if seq is null then
    raise exception 'organization % not found', new.organization_id;
  end if;
  new.fleet_number := seq::text;
  return new;
end;
$$;

create trigger vehicles_assign_fleet_number
before insert on public.vehicles
for each row execute function public.assign_fleet_number();

-- Номер парка неизменяем: попытки правки молча игнорируются (update целой
-- строки из форм не должен падать).
create or replace function public.keep_fleet_number()
returns trigger
language plpgsql
as $$
begin
  new.fleet_number := old.fleet_number;
  return new;
end;
$$;

create trigger vehicles_keep_fleet_number
before update on public.vehicles
for each row execute function public.keep_fleet_number();

commit;
