-- supabase/migrations/20260705200000_053_ai_token_limit.sql
-- Месячный лимит ИИ по токенам (вход+выход суммарно), в дополнение к лимиту
-- вызовов. Проверяется ПЕРЕД запросом по накопленному счётчику: запрос,
-- пересекающий границу, обрабатывается, следующий — блокируется.
alter table public.organizations
  add column ai_token_limit bigint not null default 5000000
  check (ai_token_limit >= 0);
