-- supabase/migrations/20260705160000_049_ai_limits.sql
-- AI-трек, этап 1: per-org месячный лимит вызовов ИИ + атомарный счётчик.

-- Лимит на организацию (зеркало vehicle_limit). 0 = ИИ выключен для орг.
alter table public.organizations
  add column ai_monthly_limit integer not null default 1500
  check (ai_monthly_limit >= 0);

-- Атомарный инкремент счётчика за текущий UTC-месяц.
-- security definer: роут анализа работает под JWT обычного участника,
-- а RLS ai_usage разрешает запись только орг-админам.
create or replace function public.increment_ai_usage(org_id uuid)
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

  insert into public.ai_usage (organization_id, period_month, conversation_count)
  values (org_id, (date_trunc('month', now() at time zone 'utc'))::date, 1)
  on conflict (organization_id, period_month)
  do update set conversation_count = ai_usage.conversation_count + 1
  returning conversation_count into new_count;

  return new_count;
end;
$$;

revoke all on function public.increment_ai_usage(uuid) from public;
grant execute on function public.increment_ai_usage(uuid) to authenticated;
