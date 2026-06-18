-- supabase/migrations/20260618150000_017_complaints.sql
-- T6 Жалобы GLS (M5). Модуль доступа: 'claims'. RLS-паттерн как fleet.

create type public.complaint_type as enum ('damage', 'loss', 'delay', 'other');
create type public.complaint_gls_status as enum ('open', 'submitted', 'accepted', 'rejected');
create type public.complaint_internal_status as enum ('open', 'in_progress', 'resolved');

create table public.complaints (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  parcel_number text not null default '',
  driver_id uuid references public.employees (id) on delete set null,
  occurred_on date not null,
  type public.complaint_type not null default 'other',
  description text not null,
  gls_status public.complaint_gls_status not null default 'open',
  internal_status public.complaint_internal_status not null default 'open',
  value numeric(10, 2) not null default 0 check (value >= 0),
  comment text not null default '',
  recorded_by uuid not null references auth.users (id) on delete restrict,
  recorded_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index complaints_org_date_idx on public.complaints (organization_id, occurred_on desc);

create trigger complaints_set_updated_at
before update on public.complaints
for each row execute function public.set_updated_at();

alter table public.complaints enable row level security;

create policy "claims can read complaints"
  on public.complaints for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'claims'))
  );
create policy "claims can insert complaints"
  on public.complaints for insert to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'claims'))
    and recorded_by = auth.uid()
  );
create policy "claims can update complaints"
  on public.complaints for update to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'claims'))
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'claims'))
  );
create policy "claims can delete complaints"
  on public.complaints for delete to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'claims'))
  );
