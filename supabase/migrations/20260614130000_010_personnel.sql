-- supabase/migrations/20260614130000_010_personnel.sql

-- Employment type feeds PQ-KEP head-counts by category (T7).
create type public.employment_type as enum ('full_time', 'part_time', 'mini_job', 'unknown');
create type public.document_type as enum ('contract', 'ausweis', 'drivers_license', 'other');

-- Extend employees: PQ-KEP category, onboarding checklist (jsonb item->done_at),
-- soft-delete archive fields, and updated_at.
alter table public.employees
  add column employment_type public.employment_type not null default 'unknown',
  add column onboarding jsonb not null default '{}'::jsonb,
  add column archived_at timestamptz,
  add column archived_by uuid references auth.users (id) on delete set null,
  add column archive_reason text,
  add column updated_at timestamptz not null default now();

create trigger employees_set_updated_at
  before update on public.employees
  for each row execute function public.set_updated_at();

create index employees_org_active_idx
  on public.employees (organization_id)
  where archived_at is null;

-- Documents (contract, Ausweis [GLS no expiry / DPD with expiry], license, other).
create table public.employee_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  doc_type public.document_type not null,
  provider text,
  number text,
  issued_on date,
  expires_on date,        -- null => no expiry (e.g. GLS Ausweis)
  file_path text,         -- storage key in the 'documents' bucket
  retention_until date,   -- GDPR retention clock (auto-purge handled later)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index employee_documents_employee_idx on public.employee_documents (employee_id);
create index employee_documents_org_idx on public.employee_documents (organization_id);

create trigger employee_documents_set_updated_at
  before update on public.employee_documents
  for each row execute function public.set_updated_at();

-- Sick leaves. GDPR: factual only — period and an optional note, NEVER a diagnosis.
create table public.sick_leaves (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  starts_on date not null,
  ends_on date,           -- null => ongoing
  note text not null default '',
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null
);

create index sick_leaves_employee_idx on public.sick_leaves (employee_id);
create index sick_leaves_org_idx on public.sick_leaves (organization_id);

alter table public.employee_documents enable row level security;
alter table public.sick_leaves enable row level security;

-- Documents: read for admin/fleet/hr/scheduling; manage for admin/fleet/hr.
create policy "personnel can read employee documents"
  on public.employee_documents for select
  to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet')
      or public.current_user_has_module(organization_id, 'hr')
      or public.current_user_has_module(organization_id, 'scheduling')
    )
  );

create policy "personnel can manage employee documents"
  on public.employee_documents for all
  to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet')
      or public.current_user_has_module(organization_id, 'hr')
    )
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet')
      or public.current_user_has_module(organization_id, 'hr')
    )
  );

-- Sick leaves: read for admin/hr/scheduling/fleet; manage for admin/hr/scheduling
-- (Petru, the operations coordinator with the scheduling module, enters them).
create policy "personnel can read sick leaves"
  on public.sick_leaves for select
  to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'hr')
      or public.current_user_has_module(organization_id, 'scheduling')
      or public.current_user_has_module(organization_id, 'fleet')
    )
  );

create policy "personnel can manage sick leaves"
  on public.sick_leaves for all
  to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'hr')
      or public.current_user_has_module(organization_id, 'scheduling')
    )
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'hr')
      or public.current_user_has_module(organization_id, 'scheduling')
    )
  );
