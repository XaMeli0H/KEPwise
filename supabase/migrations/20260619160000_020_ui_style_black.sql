-- supabase/migrations/20260619160000_020_ui_style_black.sql
-- Allow a third UI style: 'liquid_black' (true-black iPhone glass look).
alter table public.profiles
  drop constraint if exists profiles_ui_style_check;
alter table public.profiles
  add constraint profiles_ui_style_check
  check (ui_style in ('classic', 'liquid', 'liquid_black'));
