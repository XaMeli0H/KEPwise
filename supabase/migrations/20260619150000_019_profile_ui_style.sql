-- supabase/migrations/20260619150000_019_profile_ui_style.sql
-- UI style preference per user: 'classic' (default flat) or 'liquid' (frosted glass).
-- Existing RLS on profiles (users update own profile) already covers this column.
alter table public.profiles
  add column ui_style text not null default 'classic'
  check (ui_style in ('classic', 'liquid'));
