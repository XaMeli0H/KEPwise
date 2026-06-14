-- supabase/migrations/20260614120200_009_ai_usage.sql
create table public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  period_month date not null, -- first day of the month, e.g. 2026-06-01
  conversation_count integer not null default 0 check (conversation_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, period_month)
);

create trigger ai_usage_set_updated_at
  before update on public.ai_usage
  for each row execute function public.set_updated_at();

alter table public.ai_usage enable row level security;

create policy "members can read ai usage"
  on public.ai_usage for select
  to authenticated
  using (public.current_user_is_active_member(organization_id));

create policy "admins can manage ai usage"
  on public.ai_usage for all
  to authenticated
  using (public.current_user_is_org_admin(organization_id))
  with check (public.current_user_is_org_admin(organization_id));
