-- 072: подписки · гейт доступа · скидки (провайдер-агностик слой).
-- Модель СОСТОЯНИЯ подписки живёт внутри KEPwise; проверка идёт в приложении
-- (гейт доступа по образцу AI-квоты). Реальный платёжный провайдер (Paddle/Stripe)
-- подключается ПОЗЖЕ через webhook — сейчас только чистый шов (provider_* = NULL).
--
-- Ключевые правила:
--   * subscriptions — одна строка на орг; пишет ТОЛЬКО service role (платформа + будущий webhook).
--     Отсутствие строки ⇒ полный доступ (grandfathered) — существующие тенанты не блокируются.
--   * coupons — глобальные (не org-scoped); читает/пишет ТОЛЬКО платформенный админ,
--     проверка кода клиентом идёт server-side через service role.
--   * coupon_redemptions, subscription_events — append-only (аудит, HGB 10 лет).

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- Купоны (глобальные, платформенные)
-- ─────────────────────────────────────────────────────────────────────────────
create table public.coupons (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,                       -- храним UPPERCASE, матчим без учёта регистра
  kind text not null check (kind in ('percent', 'fixed')),
  value integer not null check (value >= 0),        -- percent: 1..100; fixed: центы
  currency text not null default 'EUR',
  applies_to text not null default 'both' check (applies_to in ('monthly', 'annual', 'both')),
  max_redemptions integer check (max_redemptions is null or max_redemptions >= 0),
  redeemed_count integer not null default 0 check (redeemed_count >= 0),
  valid_from timestamptz,
  valid_until timestamptz,
  active boolean not null default true,
  note text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger coupons_set_updated_at
  before update on public.coupons
  for each row execute function public.set_updated_at();

alter table public.coupons enable row level security;

-- Только платформенный админ (иначе тенанты перечислят маркетинг-коды).
-- Клиентская валидация кода — server-side через service role (обходит RLS).
create policy "platform reads coupons" on public.coupons for select to authenticated
  using (public.is_platform_admin());
create policy "platform writes coupons" on public.coupons for all to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());

-- ─────────────────────────────────────────────────────────────────────────────
-- Подписки (одна на орг)
-- ─────────────────────────────────────────────────────────────────────────────
create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null unique references public.organizations (id) on delete cascade,
  status text not null default 'trialing'
    check (status in ('trialing', 'active', 'past_due', 'read_only', 'suspended', 'canceled')),
  billing_cycle text not null default 'monthly' check (billing_cycle in ('monthly', 'annual')),
  billable_vehicle_count integer not null default 5 check (billable_vehicle_count >= 0),
  -- Снимок цены: NULL ⇒ берём из config (src/lib/billing/pricing.ts).
  -- Не-NULL ⇒ индивидуальный «замороженный» прайс (grandfathered override).
  base_price_cents integer check (base_price_cents is null or base_price_cents >= 0),
  per_vehicle_price_cents integer check (per_vehicle_price_cents is null or per_vehicle_price_cents >= 0),
  currency text not null default 'EUR',
  -- Даты жизненного цикла (все UTC timestamptz; математика гейта — в UTC).
  trial_ends_at timestamptz,
  current_period_start timestamptz,
  current_period_end timestamptz,
  grace_ends_at timestamptz,
  read_only_since timestamptz,
  cancel_at_period_end boolean not null default false,
  canceled_at timestamptz,
  -- Интро-цена («Einführungspreis 12 Monate garantiert»): абсолютный замороженный месячный прайс.
  intro_price_cents integer check (intro_price_cents is null or intro_price_cents >= 0),
  intro_ends_at timestamptz,
  -- Ручная скидка на орг (ставит платформенный админ).
  manual_discount_kind text check (manual_discount_kind in ('percent', 'fixed')),
  manual_discount_value integer check (manual_discount_value is null or manual_discount_value >= 0),
  manual_discount_note text,
  -- Применённый купон.
  coupon_id uuid references public.coupons (id) on delete set null,
  -- Шов платёжного провайдера (всё NULL сейчас).
  provider text check (provider is null or provider in ('paddle', 'stripe')),
  provider_subscription_id text,
  provider_customer_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger subscriptions_set_updated_at
  before update on public.subscriptions
  for each row execute function public.set_updated_at();

alter table public.subscriptions enable row level security;

-- Члены орг ЧИТАЮТ свою подписку (баннер/статус); байпас платформы внутри хелпера.
-- Записи НЕТ — только service role (платформенные actions + будущий webhook).
create policy "members read subscription" on public.subscriptions for select to authenticated
  using (public.current_user_is_active_member(organization_id));

-- ─────────────────────────────────────────────────────────────────────────────
-- Погашения купонов (append-only)
-- ─────────────────────────────────────────────────────────────────────────────
create table public.coupon_redemptions (
  id uuid primary key default gen_random_uuid(),
  coupon_id uuid not null references public.coupons (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  redeemed_at timestamptz not null default now(),
  redeemed_by uuid references auth.users (id) on delete set null,
  unique (coupon_id, organization_id)               -- одно погашение на орг на купон
);
create index coupon_redemptions_org_idx on public.coupon_redemptions (organization_id);

alter table public.coupon_redemptions enable row level security;
create policy "platform reads redemptions" on public.coupon_redemptions for select to authenticated
  using (public.is_platform_admin());
-- Запись — только service role (нет insert-политики).

-- ─────────────────────────────────────────────────────────────────────────────
-- Аудит подписки (append-only, HGB)
-- ─────────────────────────────────────────────────────────────────────────────
create table public.subscription_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  subscription_id uuid references public.subscriptions (id) on delete set null,
  event_type text not null,                         -- created|status_changed|trial_started|grace_started|
                                                    -- read_only_entered|reactivated|canceled|vehicle_count_changed|
                                                    -- discount_applied|coupon_redeemed|price_overridden|
                                                    -- provider_webhook|billing_read_error
  from_status text,
  to_status text,
  actor_user_id uuid references auth.users (id) on delete set null,   -- NULL = система/cron
  source text not null default 'platform' check (source in ('platform', 'cron', 'webhook', 'system')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index subscription_events_org_created_idx on public.subscription_events (organization_id, created_at desc);

alter table public.subscription_events enable row level security;
-- Админы орг читают свою биллинг-историю; байпас платформы внутри хелпера.
create policy "admins read subscription events" on public.subscription_events for select to authenticated
  using (public.current_user_is_org_admin(organization_id));
-- Запись — только service role (нет insert-политики).

-- ─────────────────────────────────────────────────────────────────────────────
-- Атомарное погашение купона (защита max_redemptions при гонке).
-- Вызывается ТОЛЬКО через service role (revoke от authenticated/anon).
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.redeem_coupon(p_coupon_id uuid, p_org_id uuid, p_user_id uuid)
returns boolean language plpgsql security definer set search_path = public as $fn$
declare
  v_incremented boolean;
begin
  -- Атомарный инкремент с проверкой лимита и активности.
  update public.coupons
     set redeemed_count = redeemed_count + 1
   where id = p_coupon_id
     and active
     and (max_redemptions is null or redeemed_count < max_redemptions)
   returning true into v_incremented;

  if not coalesce(v_incremented, false) then
    return false;                                   -- нет купона / неактивен / лимит исчерпан
  end if;

  insert into public.coupon_redemptions (coupon_id, organization_id, redeemed_by)
  values (p_coupon_id, p_org_id, p_user_id)
  on conflict (coupon_id, organization_id) do nothing;

  if not found then
    -- Орг уже гасила этот купон — откатываем инкремент, счётчик остаётся точным.
    update public.coupons set redeemed_count = redeemed_count - 1 where id = p_coupon_id;
    return false;
  end if;

  return true;
end;
$fn$;

revoke all on function public.redeem_coupon(uuid, uuid, uuid) from public;

commit;
