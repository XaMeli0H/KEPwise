-- Дозаполнение «лёгких» осмотров: мастер замены авто фиксирует новые
-- повреждения одной подписью водителя, без виновника/оценки ремонта/подписи
-- проверяющего (см. 076). submitted-осмотры неизменяемы (RLS в 044), поэтому
-- дозаполнение — отдельная append-only запись, а не UPDATE исходной строки.
-- Один осмотр дозаполняется один раз (unique) — дальше это обычная история.
create table public.vehicle_damage_inspection_completions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  inspection_id uuid not null references public.vehicle_damage_inspections (id) on delete cascade,
  culprit_employee_id uuid references public.employees (id) on delete set null,
  culprit_note text,
  culprit_note_i18n jsonb,
  repair_cost_estimate numeric(10,2) check (repair_cost_estimate >= 0),
  estimate_note text,
  estimate_note_i18n jsonb,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (inspection_id)
);
create index vehicle_damage_inspection_completions_org_idx
  on public.vehicle_damage_inspection_completions (organization_id);
create index vehicle_damage_inspection_completions_inspection_idx
  on public.vehicle_damage_inspection_completions (inspection_id);

alter table public.vehicle_damage_inspection_completions enable row level security;

create policy "damage inspection completions select"
  on public.vehicle_damage_inspection_completions for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_has_module(organization_id, 'inspection')
      or public.current_user_has_module(organization_id, 'fleet')
    )
  );

-- Только insert — append-only, как и сами осмотры/подписи после submit.
create policy "damage inspection completions insert"
  on public.vehicle_damage_inspection_completions for insert to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_can_edit_module(organization_id, 'inspection')
      or public.current_user_can_edit_module(organization_id, 'fleet')
    )
  );
