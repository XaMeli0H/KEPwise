create table public.feedback_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations on delete cascade,
  user_id uuid references auth.users on delete set null,
  kind text not null check (kind in ('problem','idea')),
  message text not null,
  photo_paths text[] not null default '{}',
  created_at timestamptz not null default now()
);
create index feedback_messages_created_idx on public.feedback_messages (created_at desc);
alter table public.feedback_messages enable row level security;
create policy "submit feedback" on public.feedback_messages for insert to authenticated
  with check (public.current_user_is_active_member(organization_id) and user_id = auth.uid());
create policy "read feedback" on public.feedback_messages for select to authenticated
  using (public.is_platform_admin() or public.current_user_is_active_member(organization_id));
