-- supabase/migrations/20260720120000_070_pqkep_v2.sql
-- PQ-KEP v2: категории анкеты Eigenerklärungen v15.1, PQ-профиль фирмы,
-- переопределения численности по годам, обороты, Nachunternehmer,
-- реестр справок (Nachweise), журнал уведомлений § 2a SchwarzArbG.
-- Файлы справок живут в существующем бакете 'documents' под "<org_id>/pq/...".

-- 1) Категории занятости анкеты PQ-KEP (строки таблицы «beschäftigte Personen»).
alter type public.employment_type add value if not exists 'temporary';          -- vorübergehend Beschäftigte
alter type public.employment_type add value if not exists 'lent_out';           -- verliehene Beschäftigte
alter type public.employment_type add value if not exists 'borrowed';           -- überlassene / entliehene Beschäftigte
alter type public.employment_type add value if not exists 'managing_director';  -- Geschäftsführer ausführend tätig

-- 2) Разрез gesamt/KEP и дата увольнения (для jahresdurchschnittlich beschäftigte).
alter table public.employees
  add column is_kep boolean not null default true,
  add column employed_until date;

-- 3) PQ-профиль фирмы (1:1 с организацией) — Stammdaten анкеты + статус PQ.
create table public.pq_company_profiles (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null unique references public.organizations (id) on delete cascade,
  legal_form text not null default '',
  hr_registered boolean not null default false,
  hr_number text not null default '',
  hr_court text not null default '',
  street text not null default '',
  postal_code text not null default '',
  city text not null default '',
  homepage text not null default '',
  branches jsonb not null default '[]'::jsonb,   -- [{street, postal_code, city}]
  clients text[] not null default '{}',          -- Auftraggeber (GLS, DPD, …)
  contact_name text not null default '',
  contact_function text not null default '',
  contact_phone text not null default '',
  contact_email text not null default '',
  pq_status text not null default 'none' check (pq_status in ('none', 'in_progress', 'listed')),
  pq_number text not null default '',
  pq_listed_since date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index pq_company_profiles_org_idx on public.pq_company_profiles (organization_id);
create trigger pq_company_profiles_set_updated_at
  before update on public.pq_company_profiles
  for each row execute function public.set_updated_at();

-- 4) Ручные переопределения среднегодовой численности (годы до внедрения KEPwise).
create table public.pq_headcount_overrides (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  year int not null check (year between 2000 and 2100),
  category public.employment_type not null,
  total_count int check (total_count >= 0),   -- null = не переопределять gesamt
  kep_count int check (kep_count >= 0),       -- null = не переопределять KEP
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, year, category)
);

create index pq_headcount_overrides_org_idx on public.pq_headcount_overrides (organization_id);
create trigger pq_headcount_overrides_set_updated_at
  before update on public.pq_headcount_overrides
  for each row execute function public.set_updated_at();

-- 5) Обороты по годам (форма 3.1.2_112): netto, в центах.
create table public.pq_revenues (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  year int not null check (year between 2000 and 2100),
  total_cents bigint check (total_cents >= 0),
  kep_cents bigint check (kep_cents >= 0),
  through_date date,   -- для текущего года: «vom 01.01. bis <дата>»
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, year)
);

create index pq_revenues_org_idx on public.pq_revenues (organization_id);
create trigger pq_revenues_set_updated_at
  before update on public.pq_revenues
  for each row execute function public.set_updated_at();

-- 6) Nachunternehmer (суб-субподрядчики) + их обороты. Архив вместо удаления.
create table public.pq_subcontractors (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null,
  address text not null default '',
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index pq_subcontractors_org_idx on public.pq_subcontractors (organization_id);
create trigger pq_subcontractors_set_updated_at
  before update on public.pq_subcontractors
  for each row execute function public.set_updated_at();

create table public.pq_subcontractor_revenues (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  subcontractor_id uuid not null references public.pq_subcontractors (id) on delete cascade,
  year int not null check (year between 2000 and 2100),
  amount_cents bigint check (amount_cents >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (subcontractor_id, year)
);

create index pq_subcontractor_revenues_org_idx on public.pq_subcontractor_revenues (organization_id);
create trigger pq_subcontractor_revenues_set_updated_at
  before update on public.pq_subcontractor_revenues
  for each row execute function public.set_updated_at();

-- 7) Реестр справок фирмы (Nachweise, Grundlagen 4.1). Статус НЕ хранится —
-- вычисляется из issued_on/valid_until и цикла типа (src/lib/pqkep/nachweise.ts).
-- Новая запись типа замещает старую по свежести issued_on; старые остаются (история).
create type public.pq_document_type as enum (
  'handelsregister',      -- Handelsregisterauszug · ежегодно
  'gewerbeanmeldung',     -- Gewerbeanmeldung · при изменении
  'bnetza',               -- Anbieterverzeichnis Bundesnetzagentur (§ 4 PostModG) · при изменении
  'ihk',                  -- IHK-Mitgliedsbescheinigung · ежегодно
  'finanzamt',            -- Bescheinigung in Steuersachen · ежегодно
  'krankenkasse',         -- Unbedenklichkeitsbescheinigung Krankenkasse · каждые 3 месяца
  'bg_verkehr',           -- Qualifizierte UB der BG Verkehr · до конца действия
  'gzr',                  -- Auszug Gewerbezentralregister · ежегодно
  'eigenerklaerungen',    -- подписанные Eigenerklärungen · ежегодно
  'gueterkraft_lizenz'    -- Güterkraftverkehrslizenz · до конца действия; нужна при N2/N3
);

create table public.pq_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  doc_type public.pq_document_type not null,
  label text not null default '',      -- напр. имя Krankenkasse (касс может быть несколько)
  issued_on date not null,
  valid_until date,                    -- для типов «до конца действия»
  file_path text,                      -- ключ в бакете 'documents': "<org_id>/pq/<uuid>-<файл>"
  note text not null default '',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index pq_documents_org_idx on public.pq_documents (organization_id);
create index pq_documents_org_type_idx on public.pq_documents (organization_id, doc_type);
create trigger pq_documents_set_updated_at
  before update on public.pq_documents
  for each row execute function public.set_updated_at();

-- 8) Журнал письменных уведомлений § 2a SchwarzArbG (append-only, доказуемость).
create table public.employee_ausweis_notices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  notified_on date not null,
  notified_by uuid references auth.users (id) on delete set null,
  file_path text,                      -- снапшот уведомления в бакете 'documents'
  created_at timestamptz not null default now()
);

create index employee_ausweis_notices_org_idx on public.employee_ausweis_notices (organization_id);
create index employee_ausweis_notices_employee_idx on public.employee_ausweis_notices (employee_id);

-- 9) RLS: модуль 'compliance' (+ admin bypass через current_user_is_org_admin).
alter table public.pq_company_profiles enable row level security;
alter table public.pq_headcount_overrides enable row level security;
alter table public.pq_revenues enable row level security;
alter table public.pq_subcontractors enable row level security;
alter table public.pq_subcontractor_revenues enable row level security;
alter table public.pq_documents enable row level security;
alter table public.employee_ausweis_notices enable row level security;

create policy "compliance can read pq profiles"
  on public.pq_company_profiles for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  );

create policy "compliance can manage pq profiles"
  on public.pq_company_profiles for all to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  );

create policy "compliance can read pq headcount overrides"
  on public.pq_headcount_overrides for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  );

create policy "compliance can manage pq headcount overrides"
  on public.pq_headcount_overrides for all to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  );

create policy "compliance can read pq revenues"
  on public.pq_revenues for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  );

create policy "compliance can manage pq revenues"
  on public.pq_revenues for all to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  );

create policy "compliance can read pq subcontractors"
  on public.pq_subcontractors for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  );

create policy "compliance can manage pq subcontractors"
  on public.pq_subcontractors for all to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  );

create policy "compliance can read pq subcontractor revenues"
  on public.pq_subcontractor_revenues for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  );

create policy "compliance can manage pq subcontractor revenues"
  on public.pq_subcontractor_revenues for all to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  );

create policy "compliance can read pq documents"
  on public.pq_documents for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  );

create policy "compliance can manage pq documents"
  on public.pq_documents for all to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
    )
  );

-- Уведомления § 2a: читают/пишут admin | compliance | hr (генерация из карточки
-- сотрудника — HR-флоу). Append-only: политик UPDATE/DELETE нет намеренно.
create policy "compliance and hr can read ausweis notices"
  on public.employee_ausweis_notices for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
      or public.current_user_has_module(organization_id, 'hr')
    )
  );

create policy "compliance and hr can insert ausweis notices"
  on public.employee_ausweis_notices for insert to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'compliance')
      or public.current_user_has_module(organization_id, 'hr')
    )
  );
