-- Версии ИИ по функциям платформы (чат, повреждения, жалобы, импорт).
-- Ставит только владелец платформы из кабинета; RLS без политик = только
-- service-role (как platform_secrets). Нет строки = дефолт функции из кода.
create table public.platform_ai_models (
  feature text primary key check (feature in ('chat', 'damage', 'complaint', 'import')),
  model text not null,
  updated_at timestamptz not null default now()
);

alter table public.platform_ai_models enable row level security;
