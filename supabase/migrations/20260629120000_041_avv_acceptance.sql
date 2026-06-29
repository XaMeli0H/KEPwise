-- AVV (Auftragsverarbeitungsvertrag / DPA) acceptance audit trail.
-- The owner/admin accepts the Data Processing Agreement; we record proof
-- (when, by whom, from which IP) for DSGVO accountability.
alter table public.organizations add column if not exists avv_accepted_at timestamptz;
alter table public.organizations add column if not exists avv_accepted_by uuid references auth.users (id) on delete set null;
alter table public.organizations add column if not exists avv_accepted_ip text;
