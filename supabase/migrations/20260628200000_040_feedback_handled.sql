-- Пометка «обработано» для обращений/идей — чтобы считать новые и убирать из счётчика.
alter table public.feedback_messages
  add column if not exists handled boolean not null default false;
