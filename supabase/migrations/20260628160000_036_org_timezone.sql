-- Часовой пояс компании для отображения дат/времени (по умолчанию — Берлин).
alter table public.organizations
  add column if not exists timezone text not null default 'Europe/Berlin';
