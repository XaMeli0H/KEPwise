-- supabase/migrations/20260618120000_014_profile_theme.sql
-- UI theme preference per user. Default 'dark' (brand navy). Existing RLS on
-- profiles (users can update own profile) already covers updates to this column.
alter table public.profiles
  add column theme text not null default 'dark'
  check (theme in ('dark', 'light'));
