-- supabase/migrations/20260619170000_021_ui_style_default_black.sql
-- Make black glass the standard default for new profiles (theme already defaults
-- to 'dark'). Existing rows keep their chosen value.
alter table public.profiles
  alter column ui_style set default 'liquid_black';
