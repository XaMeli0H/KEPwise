-- supabase/migrations/20261027120000_277_kepgeo_zone_kinds.sql
-- 277. Тип места у зоны KEPgeo (депо, мастерская, дом, стоянка, клиент, другое).
--
-- Зачем: карта показывает «где стоит машина» по кругам-зонам, но круг у
-- провайдера (Telematic) не знает, чем он является. Нужен тип места, чтобы
-- рисовать и считать зоны по смыслу (спек 2026-10-27-kepgeo-zone-places).
-- Решение: тип хранится в KEPwise, а не у Telematic — провайдер не меняем.
-- Справочник типов живёт в коде (KEPGEO_ZONE_KINDS), не в CHECK: новый тип не
-- должен тянуть миграцию на прод (образец — kepgeo_command_log.command, 183).
-- Это справочник, а не история: тип правят на месте, append-only не нужен.
-- Пишет только сервисный ключ после гарда действия и validateZoneInput.
-- Модуль доступа: 'kepgeo'. RLS-паттерн как 183.

begin;

create table public.kepgeo_zone_kinds (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  zone_id text not null check (length(zone_id) between 1 and 64),
  -- Справочник типов — в коде (KEPGEO_ZONE_KINDS), не в CHECK: новый тип места
  -- не должен тянуть миграцию на проде (прогулка 27.10, п. 1; образец —
  -- kepgeo_command_log.command, 183). Пишет только сервисный ключ после
  -- validateZoneInput, поэтому мусора в колонке не будет.
  kind text not null check (length(kind) between 1 and 32),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (organization_id, zone_id)
);

comment on table public.kepgeo_zone_kinds is
  'Тип места зоны KEPgeo (277): зона живёт у провайдера, тип — у нас. Справочник типов в коде. Пишет только сервисный ключ.';

create trigger kepgeo_zone_kinds_set_updated_at
before update on public.kepgeo_zone_kinds
for each row execute function public.set_updated_at();

-- Строку нельзя унести в другую организацию прямым UPDATE (194).
create trigger zzz_org_change_guard before update on public.kepgeo_zone_kinds
for each row when (old.organization_id is distinct from new.organization_id)
execute function public.guard_org_change();

alter table public.kepgeo_zone_kinds enable row level security;

-- Чтение — право «KEPgeo» и флаг компании, паттерн 183. Единственный путь
-- чтения в коде — сервисный ключ внутри listZones (депо не член организации-
-- компании); политика — второй слой для прямого обращения к PostgREST.
create policy "kepgeo can read kepgeo_zone_kinds" on public.kepgeo_zone_kinds
  for select to authenticated using (
    organization_id in (select public.member_org_ids())
    and organization_id in (select public.module_org_ids('kepgeo'))
    and organization_id in (select public.kepgeo_org_ids())
  );

-- insert/update/delete-политик нет намеренно: пишет только сервисный ключ.
revoke insert, update, delete on public.kepgeo_zone_kinds from anon, authenticated;

commit;
