-- supabase/migrations/20260713210000_065_ai_usage_events.sql
--
-- Расход ИИ по аккаунтам: журнал событий (кто, какая функция, сколько токенов).
-- RPC increment_ai_usage дополнительно пишет строку-событие под auth.uid() —
-- все существующие вызовы совместимы (новые параметры со значениями по умолчанию).
--
-- Права (в organization_members.module_access, БЕЗ бэкфилла — jsonb):
--   'ai'       — доступ к ИИ-ассистенту и ИИ-функциям. Семантика ОБРАТНАЯ
--                обычным модулям: ключа нет → доступ ЕСТЬ (обратная
--                совместимость); 'none' → владелец выключил.
--   'ai_usage' — видимость счётчика расхода ИИ ('view'); админ/владелец видят всегда.

create table public.ai_usage_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  feature text not null default 'chat',
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  created_at timestamptz not null default now()
);

create index ai_usage_events_org_created_idx
  on public.ai_usage_events (organization_id, created_at);

alter table public.ai_usage_events enable row level security;

-- Читают админы/владелец и обладатели права «Счётчик ИИ» ('ai_usage').
create policy "ai usage events read"
  on public.ai_usage_events for select
  to authenticated
  using (
    public.current_user_is_org_admin(organization_id)
    or public.current_user_has_module(organization_id, 'ai_usage')
  );
-- insert-политики нет намеренно: запись только через RPC (security definer).

-- Пересоздаём RPC с параметром feature; журнал пишется под auth.uid().
drop function if exists public.increment_ai_usage(uuid, integer, integer);

create or replace function public.increment_ai_usage(
  org_id uuid,
  in_tokens integer default 0,
  out_tokens integer default 0,
  feature text default 'chat'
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

  insert into public.ai_usage_events (organization_id, user_id, feature, input_tokens, output_tokens)
  values (org_id, auth.uid(), feature, greatest(in_tokens, 0), greatest(out_tokens, 0));

  return new_count;
end;
$$;

revoke all on function public.increment_ai_usage(uuid, integer, integer, text) from public;
grant execute on function public.increment_ai_usage(uuid, integer, integer, text) to authenticated;
