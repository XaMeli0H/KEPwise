-- 074: упрощение биллинга — 3 статуса, автотриал 30д, бэкофилл по дате создания.
-- Убираем past_due/suspended/canceled и grace-период. После триала/оплаченного периода —
-- read_only (только чтение, НЕ полная блокировка). status='active' без current_period_end
-- = бессрочный доступ (крон не трогает).
begin;

-- 1. Перенос старых статусов в read_only.
update public.subscriptions
   set status = 'read_only',
       read_only_since = coalesce(read_only_since, now())
 where status in ('past_due', 'suspended', 'canceled');

-- 2. Ужать CHECK-констрейнт до 3 значений.
alter table public.subscriptions drop constraint if exists subscriptions_status_check;
alter table public.subscriptions
  add constraint subscriptions_status_check
  check (status in ('trialing', 'active', 'read_only'));

-- 3. Бэкофилл: орге без строки подписки — триал от даты создания (30 дней).
--    created_at + 30д в будущем ⇒ trialing; иначе ⇒ read_only.
insert into public.subscriptions
  (organization_id, status, trial_ends_at, read_only_since, billable_vehicle_count)
select o.id,
       case when o.created_at + interval '30 days' > now() then 'trialing' else 'read_only' end,
       o.created_at + interval '30 days',
       case when o.created_at + interval '30 days' > now() then null else now() end,
       greatest(o.vehicle_limit, 1)
  from public.organizations o
  left join public.subscriptions s on s.organization_id = o.id
 where s.id is null;

commit;
