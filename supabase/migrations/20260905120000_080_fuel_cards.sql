-- supabase/migrations/20260905120000_080_fuel_cards.sql
-- Топливные карты (Hoyer и др.): реестр, передачи под подпись, PIN.
-- Карта закреплена за ВОДИТЕЛЕМ (решение пользователя): он носит её с собой и
-- может ездить на разных машинах, поэтому важна история передач.
-- Модуль доступа: 'fuel'. RLS-паттерн как 079_workshop.sql.
--
-- PIN живёт в отдельной таблице с RLS БЕЗ политик — через PostgREST её не
-- прочитать никакой пользовательской ролью (паттерн 050_platform_secrets).
-- Доступ только server-side после проверки прав, каждый просмотр пишется в
-- append-only журнал fuel_card_pin_access.

create type public.fuel_card_status as enum ('active', 'blocked', 'lost', 'archived');
create type public.fuel_card_handover_action as enum ('issued', 'returned');

create table public.fuel_cards (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  provider text not null default 'Hoyer',
  card_number text not null,
  valid_until date,
  status public.fuel_card_status not null default 'active',
  -- Норма расхода по этой карте, л/100 км. Факт берём из записей топлива по
  -- машине держателя; отклонение показываем полосой и процентом.
  consumption_norm numeric(5, 2) check (consumption_norm is null or consumption_norm > 0),
  -- Месячный лимит по карте, литры. Счётчик не храним: «израсходовано» берём из
  -- записи топлива за ТЕКУЩИЙ календарный месяц, поэтому 1-го числа он
  -- обнуляется сам — без крона и без риска, что обнуление не отработает.
  monthly_limit_liters numeric(8, 2) check (monthly_limit_liters is null or monthly_limit_liters > 0),
  -- Текущий держатель; null — карта на базе. История в fuel_card_handovers.
  current_holder_id uuid references public.employees (id) on delete set null,
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Журнал передач (append-only): выдали водителю / приняли обратно.
create table public.fuel_card_handovers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  card_id uuid not null references public.fuel_cards (id) on delete cascade,
  action public.fuel_card_handover_action not null,
  -- Кому выдали (issued) либо от кого приняли (returned).
  employee_id uuid references public.employees (id) on delete set null,
  occurred_on date not null,
  -- Подпись в bucket «signatures», как у осмотров и передач авто.
  signature_path text,
  note text not null default '',
  recorded_by uuid not null references auth.users (id) on delete restrict,
  created_at timestamptz not null default now()
);

-- PIN карты. Таблица закрыта от API целиком (см. шапку файла).
create table public.fuel_card_pins (
  card_id uuid primary key references public.fuel_cards (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  pin text not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id)
);

-- Кто и когда смотрел PIN (append-only, для прозрачности).
create table public.fuel_card_pin_access (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  card_id uuid not null references public.fuel_cards (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete restrict,
  occurred_at timestamptz not null default now()
);

create index fuel_cards_org_idx on public.fuel_cards (organization_id, status);
create index fuel_cards_org_holder_idx on public.fuel_cards (organization_id, current_holder_id);
create index fuel_card_handovers_org_card_idx
  on public.fuel_card_handovers (organization_id, card_id, occurred_on desc);
create index fuel_card_pin_access_org_card_idx
  on public.fuel_card_pin_access (organization_id, card_id, occurred_at desc);

create trigger fuel_cards_set_updated_at
before update on public.fuel_cards
for each row execute function public.set_updated_at();

alter table public.fuel_cards enable row level security;
alter table public.fuel_card_handovers enable row level security;
alter table public.fuel_card_pins enable row level security;
alter table public.fuel_card_pin_access enable row level security;

-- ── fuel_cards: читают и пишут участники модуля 'fuel' ─────────────────────
create policy "fuel can read cards"
  on public.fuel_cards for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fuel'))
  );
create policy "fuel can insert cards"
  on public.fuel_cards for insert to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fuel'))
  );
create policy "fuel can update cards"
  on public.fuel_cards for update to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fuel'))
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fuel'))
  );

-- ── fuel_card_handovers: append-only — только select и insert ──────────────
create policy "fuel can read card handovers"
  on public.fuel_card_handovers for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fuel'))
  );
create policy "fuel can insert card handovers"
  on public.fuel_card_handovers for insert to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fuel'))
    and recorded_by = auth.uid()
  );

-- ── fuel_card_pin_access: журнал видят участники модуля, пишет сервер ──────
create policy "fuel can read pin access log"
  on public.fuel_card_pin_access for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fuel'))
  );

-- fuel_card_pins и запись в fuel_card_pin_access — политик НЕТ намеренно:
-- полный запрет через API, доступ только service-role из server actions.
