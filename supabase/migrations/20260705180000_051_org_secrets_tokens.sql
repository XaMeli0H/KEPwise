-- supabase/migrations/20260705180000_051_org_secrets_tokens.sql
-- Per-org ключи внешних сервисов + учёт токенов ИИ.

-- Ключи организации (сейчас используется ANTHROPIC_API_KEY). RLS включён БЕЗ
-- политик — через API не читается; доступ только server-side (service-role).
create table public.organization_secrets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null,
  value text not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id),
  unique (organization_id, name)
);

alter table public.organization_secrets enable row level security;
-- Политик нет намеренно: полный запрет через API.

-- Учёт токенов: реальный объём ввода/вывода модели за месяц.
alter table public.ai_usage
  add column input_tokens bigint not null default 0,
  add column output_tokens bigint not null default 0;

-- Расширенный счётчик: +1 вызов и токены одним атомарным апсертом.
drop function if exists public.increment_ai_usage(uuid);

create or replace function public.increment_ai_usage(
  org_id uuid,
  in_tokens integer default 0,
  out_tokens integer default 0
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  new_count integer;
begin
  if not public.current_user_is_active_member(org_id) then
    raise exception 'forbidden';
  end if;

  insert into public.ai_usage (organization_id, period_month, conversation_count, input_tokens, output_tokens)
  values (
    org_id,
    (date_trunc('month', now() at time zone 'utc'))::date,
    1,
    greatest(in_tokens, 0),
    greatest(out_tokens, 0)
  )
  on conflict (organization_id, period_month)
  do update set
    conversation_count = ai_usage.conversation_count + 1,
    input_tokens = ai_usage.input_tokens + greatest(excluded.input_tokens, 0),
    output_tokens = ai_usage.output_tokens + greatest(excluded.output_tokens, 0)
  returning conversation_count into new_count;

  return new_count;
end;
$$;

revoke all on function public.increment_ai_usage(uuid, integer, integer) from public;
grant execute on function public.increment_ai_usage(uuid, integer, integer) to authenticated;
