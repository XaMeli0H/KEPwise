-- 091: реестр страховок фирмы.
--
-- До сих пор страховка жила строкой в vehicle_documents — по полису на машину.
-- Пока у каждой машины свой полис, это работает. Но у большинства фирм один
-- Kfz-Flotte на весь парк: заводить его тридцать пять раз бессмысленно, а взнос
-- там вообще один на всех и по машинам не делится. И целый пласт страховок к
-- машинам отношения не имеет вовсе — Betriebshaftpflicht, Verkehrshaftung,
-- Rechtsschutz.
--
-- Поэтому один реестр с областью действия: компания, весь парк, одна машина.
-- Карточка машины показывает свой полис, а если его нет — флотский.
--
-- Взнос хранится не полем, а историей: продление добавляет строку, и видно,
-- как цена росла год к году.

begin;

create table public.insurance_policies (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,

  -- company — не про машины; fleet — весь парк разом; vehicle — конкретная машина.
  scope text not null check (scope in ('company', 'fleet', 'vehicle')),
  vehicle_id uuid references public.vehicles (id) on delete cascade,

  -- Виды по немецкому рынку. kfz_* бывают у машины и у парка, остальные — у фирмы.
  kind text not null check (kind in (
    'kfz_haftpflicht',        -- обязательная ответственность по машине
    'kfz_teilkasko',
    'kfz_vollkasko',
    'verkehrshaftung',        -- ответственность перевозчика, § 7a GüKG
    'betriebshaftpflicht',    -- ответственность фирмы
    'rechtsschutz',
    'inhalt',                 -- имущество на площадке
    'elektronik',             -- сканеры, терминалы
    'vertrauensschaden',      -- ущерб от своих же сотрудников
    'betriebsunterbrechung',
    'cyber',
    'do_versicherung',        -- ответственность руководителя
    'gebaeude',
    'bg_verkehr',             -- не страховка, а обязательное членство
    'other'
  )),
  /** Свой текст при kind='other'. */
  kind_note text,

  insurer text not null default '',
  policy_number text not null default '',
  -- В Германии почти всё идёт через посредника, и звонить надо ему.
  broker text not null default '',
  broker_contact text not null default '',

  starts_on date,
  expires_on date,
  /** Hauptfälligkeit — годовая дата продления. */
  main_due_on date,
  /** Kündigungsfrist в месяцах: за сколько надо расторгнуть до продления. */
  notice_months integer check (notice_months is null or (notice_months >= 0 and notice_months <= 24)),

  /** Versicherungssumme — на какую сумму застрахованы. */
  coverage_amount numeric(12, 2) check (coverage_amount is null or coverage_amount >= 0),
  /** Сколько требует заказчик по договору — у DHL и DPD свои цифры. */
  required_coverage numeric(12, 2) check (required_coverage is null or required_coverage >= 0),
  deductible numeric(10, 2) check (deductible is null or deductible >= 0),

  status text not null default 'active' check (status in ('active', 'cancelled', 'expired')),
  note text not null default '',

  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- Машина указывается тогда и только тогда, когда полис на машину.
  constraint insurance_policies_vehicle_scope check (
    (scope = 'vehicle') = (vehicle_id is not null)
  )
);

create index insurance_policies_org_idx on public.insurance_policies (organization_id);
create index insurance_policies_vehicle_idx on public.insurance_policies (vehicle_id)
  where vehicle_id is not null;
-- Поиск флотского полиса для карточки машины.
create index insurance_policies_fleet_idx on public.insurance_policies (organization_id)
  where scope = 'fleet' and status = 'active';

create trigger insurance_policies_set_updated_at
before update on public.insurance_policies
for each row execute function public.set_updated_at();

-- ——— История взносов (append-only) ———
-- Отдельной таблицей, а не полем: продление меняет цену, и рост за годы виден
-- только если хранить каждую ступень.
create table public.insurance_premiums (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  policy_id uuid not null references public.insurance_policies (id) on delete cascade,
  /** С какой даты действует этот взнос. */
  valid_from date not null,
  amount numeric(10, 2) not null check (amount >= 0),
  period text not null default 'year' check (period in ('month', 'quarter', 'half_year', 'year')),
  note text not null default '',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create index insurance_premiums_org_idx on public.insurance_premiums (organization_id);
create index insurance_premiums_policy_idx on public.insurance_premiums (policy_id, valid_from desc);

-- ——— Файлы полиса ———
-- Несколько на полис: сам полис, условия, счёт, подтверждение для заказчика.
-- Лежат в приватном бакете documents по пути "<org_id>/insurance/<policy_id>/<имя>".
create table public.insurance_files (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  policy_id uuid not null references public.insurance_policies (id) on delete cascade,
  file_path text not null,
  title text not null default '',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create index insurance_files_org_idx on public.insurance_files (organization_id);
create index insurance_files_policy_idx on public.insurance_files (policy_id);

-- ——— RLS: свой модуль «Страховки» ———
alter table public.insurance_policies enable row level security;
alter table public.insurance_premiums enable row level security;
alter table public.insurance_files enable row level security;

create policy "insurance policies select" on public.insurance_policies for select to authenticated
  using (public.current_user_has_module(organization_id, 'insurance'));
create policy "insurance policies write" on public.insurance_policies for all to authenticated
  using (public.current_user_can_edit_module(organization_id, 'insurance'))
  with check (public.current_user_can_edit_module(organization_id, 'insurance'));

create policy "insurance premiums select" on public.insurance_premiums for select to authenticated
  using (public.current_user_has_module(organization_id, 'insurance'));
create policy "insurance premiums write" on public.insurance_premiums for all to authenticated
  using (public.current_user_can_edit_module(organization_id, 'insurance'))
  with check (public.current_user_can_edit_module(organization_id, 'insurance'));

create policy "insurance files select" on public.insurance_files for select to authenticated
  using (public.current_user_has_module(organization_id, 'insurance'));
create policy "insurance files write" on public.insurance_files for all to authenticated
  using (public.current_user_can_edit_module(organization_id, 'insurance'))
  with check (public.current_user_can_edit_module(organization_id, 'insurance'));

commit;
