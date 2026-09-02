-- supabase/migrations/20260831220000_079_workshop.sql
-- Мастерская: склад запчастей (журнал движений append-only), реестр оборудования
-- с UVV-проверками (append-only) и гарантией; гарантия на работу у ремонтов.
-- Модуль доступа: 'maintenance'. RLS-паттерн как 016_maintenance.sql.
-- Решения: совместимость товара — по моделям парка (jsonb [{make,model}], пусто =
-- подходит всем); остаток НЕ хранится — считается суммой движений; движения и
-- проверки не редактируются и не удаляются (история для аудита).

create type public.workshop_item_category as enum
  ('tires', 'brakes', 'fluids', 'filters', 'consumables', 'other');
create type public.workshop_item_unit as enum ('pcs', 'set', 'liter');
create type public.workshop_movement_kind as enum ('in', 'out');
create type public.workshop_equipment_status as enum ('active', 'retired');
create type public.workshop_check_result as enum ('passed', 'issues');

-- ── Склад: позиции ──────────────────────────────────────────────────────────
create table public.workshop_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null,
  category public.workshop_item_category not null default 'consumables',
  part_number text not null default '',
  unit public.workshop_item_unit not null default 'pcs',
  min_quantity numeric(10, 2) not null default 0 check (min_quantity >= 0),
  -- [{"make":"MERCEDES-BENZ","model":"Sprinter"}, …]; пустой массив = универсальная.
  compatible_models jsonb not null default '[]'::jsonb,
  note text not null default '',
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ── Склад: журнал движений (append-only) ────────────────────────────────────
create table public.workshop_movements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  item_id uuid not null references public.workshop_items (id) on delete cascade,
  kind public.workshop_movement_kind not null,
  quantity numeric(10, 2) not null check (quantity > 0),
  -- Цена закупки за единицу; имеет смысл только для kind='in'.
  unit_price numeric(10, 2) check (unit_price is null or unit_price >= 0),
  -- Расход можно привязать к машине (kind='out'); необязательно.
  vehicle_id uuid references public.vehicles (id) on delete set null,
  note text not null default '',
  occurred_on date not null,
  recorded_by uuid not null references auth.users (id) on delete restrict,
  created_at timestamptz not null default now()
);

-- ── Оборудование мастерской ────────────────────────────────────────────────
create table public.workshop_equipment (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null,
  description text not null default '',
  purchased_on date,
  purchase_cost numeric(10, 2) check (purchase_cost is null or purchase_cost >= 0),
  supplier text not null default '',
  serial_number text not null default '',
  warranty_until date,
  -- Интервал UVV/TÜV-проверки в месяцах; null = проверки не требуются.
  uvv_interval_months integer check (uvv_interval_months is null or uvv_interval_months > 0),
  status public.workshop_equipment_status not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ── Журнал проверок оборудования (append-only) ─────────────────────────────
create table public.workshop_equipment_checks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  equipment_id uuid not null references public.workshop_equipment (id) on delete cascade,
  checked_on date not null,
  result public.workshop_check_result not null default 'passed',
  note text not null default '',
  recorded_by uuid not null references auth.users (id) on delete restrict,
  created_at timestamptz not null default now()
);

-- Гарантия на выполненную работу (своя или внешнего сервиса) у ремонта.
alter table public.repairs add column work_warranty_until date;

create index workshop_items_org_idx
  on public.workshop_items (organization_id, archived_at, category);
create index workshop_movements_org_item_idx
  on public.workshop_movements (organization_id, item_id, occurred_on desc);
create index workshop_equipment_org_idx
  on public.workshop_equipment (organization_id, status);
create index workshop_equipment_checks_org_eq_idx
  on public.workshop_equipment_checks (organization_id, equipment_id, checked_on desc);

create trigger workshop_items_set_updated_at
before update on public.workshop_items
for each row execute function public.set_updated_at();

create trigger workshop_equipment_set_updated_at
before update on public.workshop_equipment
for each row execute function public.set_updated_at();

alter table public.workshop_items enable row level security;
alter table public.workshop_movements enable row level security;
alter table public.workshop_equipment enable row level security;
alter table public.workshop_equipment_checks enable row level security;

-- ── workshop_items: читают участники модуля, пишут они же ──────────────────
create policy "maintenance can read workshop items"
  on public.workshop_items for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'maintenance'))
  );
create policy "maintenance can insert workshop items"
  on public.workshop_items for insert to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'maintenance'))
  );
create policy "maintenance can update workshop items"
  on public.workshop_items for update to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'maintenance'))
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'maintenance'))
  );

-- ── workshop_movements: append-only — только select и insert ───────────────
create policy "maintenance can read workshop movements"
  on public.workshop_movements for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'maintenance'))
  );
create policy "maintenance can insert workshop movements"
  on public.workshop_movements for insert to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'maintenance'))
    and recorded_by = auth.uid()
  );

-- ── workshop_equipment: читают/пишут участники модуля ──────────────────────
create policy "maintenance can read workshop equipment"
  on public.workshop_equipment for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'maintenance'))
  );
create policy "maintenance can insert workshop equipment"
  on public.workshop_equipment for insert to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'maintenance'))
  );
create policy "maintenance can update workshop equipment"
  on public.workshop_equipment for update to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'maintenance'))
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'maintenance'))
  );

-- ── workshop_equipment_checks: append-only — только select и insert ────────
create policy "maintenance can read equipment checks"
  on public.workshop_equipment_checks for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'maintenance'))
  );
create policy "maintenance can insert equipment checks"
  on public.workshop_equipment_checks for insert to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'maintenance'))
    and recorded_by = auth.uid()
  );
