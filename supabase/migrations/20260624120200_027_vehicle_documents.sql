-- supabase/migrations/20260624120200_027_vehicle_documents.sql
-- Документы авто (зеркало employee_documents). Типы: Zulassung (прописка, обяз. в DE),
-- контроль бух, страховка, HU/TÜV, лизинг, прочее. Доступ: fleet/maintenance/admin.
-- Файлы — в существующем bucket 'documents' по пути <org_id>/<vehicle_id>/<file>.

create type public.vehicle_document_type as enum (
  'registration',       -- Zulassung
  'accounting_control', -- контроль бух
  'insurance',
  'tuv_hu',             -- HU/TÜV
  'leasing',
  'other'
);

create table public.vehicle_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  doc_type public.vehicle_document_type not null,
  provider text,
  number text,
  issued_on date,
  expires_on date,
  file_path text,
  retention_until date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index vehicle_documents_vehicle_idx on public.vehicle_documents (vehicle_id);
create index vehicle_documents_org_idx on public.vehicle_documents (organization_id);

create trigger vehicle_documents_set_updated_at
before update on public.vehicle_documents
for each row execute function public.set_updated_at();

alter table public.vehicle_documents enable row level security;

create policy "fleet can read vehicle documents"
  on public.vehicle_documents for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet')
      or public.current_user_has_module(organization_id, 'maintenance'))
  );
create policy "fleet can insert vehicle documents"
  on public.vehicle_documents for insert to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet')
      or public.current_user_has_module(organization_id, 'maintenance'))
  );
create policy "fleet can update vehicle documents"
  on public.vehicle_documents for update to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet')
      or public.current_user_has_module(organization_id, 'maintenance'))
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet')
      or public.current_user_has_module(organization_id, 'maintenance'))
  );
create policy "fleet can delete vehicle documents"
  on public.vehicle_documents for delete to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet')
      or public.current_user_has_module(organization_id, 'maintenance'))
  );
