-- 073: история списаний (леджер платежей) по подписке.
-- Пишет service role: платформенный админ (ручной ввод) + будущий webhook провайдера
-- (событие payment_succeeded). Читают: админы своей орг (клиент видит свою историю) +
-- платформенный админ (байпас внутри хелпера). Append-only по смыслу; удаление —
-- только для исправления ошибочной записи (через service role).

begin;

create table public.subscription_charges (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  subscription_id uuid references public.subscriptions (id) on delete set null,
  amount_cents integer not null check (amount_cents >= 0),
  currency text not null default 'EUR',
  status text not null default 'paid' check (status in ('paid', 'pending', 'refunded', 'failed')),
  method text check (method is null or method in ('manual', 'paddle', 'stripe')),
  period_start timestamptz,
  period_end timestamptz,
  note text,
  charged_at timestamptz not null default now(),      -- дата списания/платежа
  provider_charge_id text,                            -- будущая дедупликация платежей провайдера
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index subscription_charges_org_idx on public.subscription_charges (organization_id, charged_at desc);

alter table public.subscription_charges enable row level security;
-- Админы орг читают свою историю списаний; платформенный админ — через байпас в хелпере.
create policy "admins read charges" on public.subscription_charges for select to authenticated
  using (public.current_user_is_org_admin(organization_id));
-- Запись — только service role (нет insert/update/delete-политик).

commit;
