-- supabase/migrations/20260715210000_067_ai_usage_event_details.sql
--
-- Детализация журнала ИИ-вызовов: модель и кэш-токены на каждое событие.
-- Зачем: точная стоимость вызова = input_tokens × цена_входа(model)
--        + output_tokens × цена_выхода(model).
-- Семантика input_tokens НЕ меняется: для chat это кост-эквивалент
-- (вход + 1.25×запись кэша + 0.1×чтение кэша), для остальных функций — сырой
-- вход API. cache_*_tokens — сырые числа из ответа API, для диагностики кэша
-- (cache_read_tokens = 0 при повторных ходах чата = кэш промпта сломан).

alter table public.ai_usage_events
  add column model text,
  add column cache_read_tokens integer not null default 0 check (cache_read_tokens >= 0),
  add column cache_creation_tokens integer not null default 0 check (cache_creation_tokens >= 0);

-- Пересоздаём RPC с новыми необязательными параметрами: старые вызовы
-- (4 аргумента) совместимы, model остаётся null.
drop function if exists public.increment_ai_usage(uuid, integer, integer, text);

create or replace function public.increment_ai_usage(
  org_id uuid,
  in_tokens integer default 0,
  out_tokens integer default 0,
  feature text default 'chat',
  model text default null,
  cache_read_tokens integer default 0,
  cache_creation_tokens integer default 0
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

  insert into public.ai_usage_events
    (organization_id, user_id, feature, input_tokens, output_tokens,
     model, cache_read_tokens, cache_creation_tokens)
  values
    (org_id, auth.uid(), feature, greatest(in_tokens, 0), greatest(out_tokens, 0),
     model, greatest(cache_read_tokens, 0), greatest(cache_creation_tokens, 0));

  return new_count;
end;
$$;

revoke all on function public.increment_ai_usage(uuid, integer, integer, text, text, integer, integer) from public;
grant execute on function public.increment_ai_usage(uuid, integer, integer, text, text, integer, integer) to authenticated;
