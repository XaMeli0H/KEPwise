-- supabase/migrations/20260705170000_050_platform_secrets.sql
-- Ключи внешних сервисов (Anthropic/DeepL/Resend), задаваемые из кабинета
-- владельца платформы. RLS включён БЕЗ единой политики: через PostgREST таблицу
-- не прочитать и не изменить ни под какой пользовательской ролью. Доступ только
-- server-side через service-role клиент (запись — server actions c requirePlatform,
-- чтение — хелпер получения ключа с env-fallback).

create table public.platform_secrets (
  name text primary key,
  value text not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id)
);

alter table public.platform_secrets enable row level security;
-- Политик нет намеренно: полный запрет через API.
