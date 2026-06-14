-- supabase/migrations/20260614120100_008_storage_buckets.sql
--
-- RLS is already enabled on storage.objects by the Supabase storage extension
-- (the table is owned by supabase_storage_admin, so we do not — and cannot —
-- toggle it here). We only add the org-scoped policies below.

insert into storage.buckets (id, name, public)
values
  ('vehicle-photos', 'vehicle-photos', false),
  ('damage-photos', 'damage-photos', false),
  ('documents', 'documents', false),
  ('invoices', 'invoices', false)
on conflict (id) do nothing;

-- A storage key may have a non-UUID first segment (a stray key, a future bug).
-- A bare `text::uuid` cast would RAISE on such input; this helper instead returns
-- null so the membership check simply evaluates to false (graceful DENY).
create or replace function public.try_cast_uuid(value text)
returns uuid
language plpgsql
immutable
as $$
begin
  return value::uuid;
exception when invalid_text_representation then
  return null;
end;
$$;

grant execute on function public.try_cast_uuid(text) to authenticated;

-- Files are stored as "<organization_id>/<entity_id>/<filename>".
-- Authorize on the first path segment == caller's active organization.
-- NOTE: when adding a bucket, update the bucket list in ALL policies below.
create policy "org members read their files"
  on storage.objects for select
  to authenticated
  using (
    bucket_id in ('vehicle-photos', 'damage-photos', 'documents', 'invoices')
    and public.current_user_is_active_member(
      public.try_cast_uuid((storage.foldername(name))[1])
    )
  );

-- Uploads are immutable: the client uploads with upsert=false and a fresh key,
-- so there is intentionally NO update policy (replacing a file = admin delete +
-- new upload). This keeps stored evidence append-only, matching the audit model.
create policy "org members upload their files"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id in ('vehicle-photos', 'damage-photos', 'documents', 'invoices')
    and public.current_user_is_active_member(
      public.try_cast_uuid((storage.foldername(name))[1])
    )
  );

-- Deletion is an admin action (GDPR cleanup is handled separately later).
create policy "org admins delete their files"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id in ('vehicle-photos', 'damage-photos', 'documents', 'invoices')
    and public.current_user_is_org_admin(
      public.try_cast_uuid((storage.foldername(name))[1])
    )
  );
