-- supabase/migrations/20260614120000_007_audit_log.sql
create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  entity_type text not null,
  entity_id uuid,
  action text not null,
  actor_id uuid references auth.users (id) on delete set null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index audit_log_org_entity_idx
  on public.audit_log (organization_id, entity_type, entity_id);
create index audit_log_org_created_idx
  on public.audit_log (organization_id, created_at desc);

alter table public.audit_log enable row level security;

-- Read: any active member of the organization (compliance trail).
create policy "members can read audit log"
  on public.audit_log for select
  to authenticated
  using (public.current_user_is_active_member(organization_id));

-- Append: active members, only as themselves. No update/delete policies exist,
-- so RLS denies them by default => the table is append-only for app users.
create policy "members can append audit log"
  on public.audit_log for insert
  to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and actor_id = auth.uid()
  );
