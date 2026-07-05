-- supabase/migrations/20260705210000_054_ai_feedback.sql
-- Обратная связь по предложениям ИИ — материал обучения («шаг А»).
-- Каждое действие человека над предложением: принял / поправил / отклонил.
-- suggestion — что предложил ИИ, final — что в итоге установил человек.
-- Append-only: правок/удалений нет, это обучающая история.

create table public.ai_feedback (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid references auth.users (id),
  kind text not null check (kind in ('damage_photo', 'import')),
  action text not null check (action in ('accepted', 'edited', 'dismissed')),
  suggestion jsonb not null,
  final jsonb,
  created_at timestamptz not null default now()
);

create index ai_feedback_org_idx on public.ai_feedback (organization_id, created_at desc);

alter table public.ai_feedback enable row level security;

create policy "ai feedback insert" on public.ai_feedback for insert to authenticated
  with check (public.current_user_is_active_member(organization_id));

create policy "ai feedback select" on public.ai_feedback for select to authenticated
  using (public.current_user_is_org_admin(organization_id));
