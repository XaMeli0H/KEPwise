-- 075: Телематика (Verizon Connect Reveal / Geotab / стаб).
-- Подключение провайдера на организацию, маппинг машин на внешние юниты,
-- пробеги из API пишутся в существующую append-only историю одометра.

-- Одометр от крона: записи без пользователя (recorded_by null) + источник.
alter table public.vehicle_odometer_entries
  alter column recorded_by drop not null;
alter table public.vehicle_odometer_entries
  add column source text not null default 'manual'
    check (source in ('manual', 'telematics'));

-- Подключение: одна запись на организацию. Секреты (логин/пароль/ключи) здесь
-- НЕ живут — они в organization_secrets (RLS без политик, только server-side).
-- provider 'none' = телематика не подключена, пробеги вводятся вручную.
create table public.telematics_connections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null unique references public.organizations (id) on delete cascade,
  provider text not null check (provider in ('none', 'reveal', 'geotab')),
  enabled boolean not null default true,
  config jsonb not null default '{}'::jsonb, -- несекретное: server, database, baseUrl
  last_sync_at timestamptz,
  last_sync_status text not null default '',
  last_sync_message text not null default '',
  last_manual_sync_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Отдельный индекс по organization_id не нужен: unique выше уже создал его.

create table public.vehicle_telematics_map (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  external_id text not null,
  external_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, vehicle_id),
  -- Один GPS-юнит — одна машина: иначе синк запишет один пробег двум авто.
  unique (organization_id, external_id)
);
create index vehicle_telematics_map_org_idx
  on public.vehicle_telematics_map (organization_id);

create trigger telematics_connections_set_updated_at
before update on public.telematics_connections
for each row execute function public.set_updated_at();

create trigger vehicle_telematics_map_set_updated_at
before update on public.vehicle_telematics_map
for each row execute function public.set_updated_at();

alter table public.telematics_connections enable row level security;
alter table public.vehicle_telematics_map enable row level security;

-- Подключение видит и правит только админ организации.
create policy "org admins manage telematics connection"
  on public.telematics_connections for all to authenticated
  using (public.current_user_is_org_admin(organization_id))
  with check (public.current_user_is_org_admin(organization_id));

-- Маппинг: читают активные участники (пробег виден в карточке машины),
-- правят только админы.
create policy "org members read telematics map"
  on public.vehicle_telematics_map for select to authenticated
  using (public.current_user_is_active_member(organization_id));
create policy "org admins insert telematics map"
  on public.vehicle_telematics_map for insert to authenticated
  with check (public.current_user_is_org_admin(organization_id));
create policy "org admins update telematics map"
  on public.vehicle_telematics_map for update to authenticated
  using (public.current_user_is_org_admin(organization_id))
  with check (public.current_user_is_org_admin(organization_id));
create policy "org admins delete telematics map"
  on public.vehicle_telematics_map for delete to authenticated
  using (public.current_user_is_org_admin(organization_id));
