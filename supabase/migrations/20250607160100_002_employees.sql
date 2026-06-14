create table public.employees (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  full_name text not null,
  employee_code text,
  is_driver boolean not null default true,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create index employees_org_id_idx on public.employees (organization_id);
create unique index employees_org_code_uidx on public.employees (organization_id, employee_code)
  where employee_code is not null;

alter table public.employees enable row level security;

create policy "members with fleet module can read employees"
  on public.employees for select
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

create policy "members with fleet or hr module can manage employees"
  on public.employees for all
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
