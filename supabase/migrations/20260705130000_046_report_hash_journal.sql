-- Хэш-журнал отчётов (доказательство неизменности): при фиксации осмотра/ремонта
-- сохраняется снимок файла-отчёта в бакет reports и его SHA-256 в append-only журнал.
-- Совпадение пересчитанного хэша со старой записью доказывает, что файл не менялся.

create table if not exists public.vehicle_damage_report_hashes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  inspection_id uuid references public.vehicle_damage_inspections (id) on delete cascade,
  repair_id uuid references public.vehicle_damage_repairs (id) on delete cascade,
  sha256 text not null,
  snapshot_path text not null,
  created_at timestamptz not null default now(),
  check (num_nonnulls(inspection_id, repair_id) = 1),
  unique (inspection_id),
  unique (repair_id)
);
create index if not exists vehicle_damage_report_hashes_org_idx on public.vehicle_damage_report_hashes (organization_id);

alter table public.vehicle_damage_report_hashes enable row level security;

-- append-only: только select + insert
create policy "report hashes select" on public.vehicle_damage_report_hashes for select to authenticated
  using (public.current_user_is_active_member(organization_id)
    and (public.current_user_has_module(organization_id, 'inspection')
      or public.current_user_has_module(organization_id, 'fleet')));
create policy "report hashes insert" on public.vehicle_damage_report_hashes for insert to authenticated
  with check (public.current_user_is_active_member(organization_id)
    and (public.current_user_can_edit_module(organization_id, 'inspection')
      or public.current_user_can_edit_module(organization_id, 'fleet')));

-- бакет снимков отчётов ("<org_id>/<session_id>.html"), без update/delete — улика
insert into storage.buckets (id, name, public)
values ('reports', 'reports', false)
on conflict (id) do nothing;

create policy "org members read reports"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'reports'
    and public.current_user_is_active_member(
      public.try_cast_uuid((storage.foldername(name))[1])
    )
  );

create policy "org members upload reports"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'reports'
    and public.current_user_is_active_member(
      public.try_cast_uuid((storage.foldername(name))[1])
    )
  );
