-- supabase/migrations/20260908200000_085_definer_grants.sql
-- Гигиена прав на security definer функции.
--
-- Найдено при ревизии 084: строка `revoke all on function ... from public`,
-- которой в проекте закрывали служебные функции, НЕ закрывает их. Supabase
-- раздаёт EXECUTE ролям anon/authenticated отдельными грантами через default
-- privileges, и revoke от PUBLIC их не трогает. Проверено вызовом: под ролью
-- `anon`, без всякого входа, `redeem_coupon` исполняется.
--
-- Практический риск у redeem_coupon умеренный — нужно знать UUID купона и UUID
-- чужой организации, наружу они не отдаются. Но функция сама объявляет себя
-- «только для service role», а по факту доступна кому угодно, и внутри нет ни
-- одной проверки, что вызывающий вообще имеет отношение к организации. Чиним и
-- то, и другое: гранты и гард внутри.

begin;

-- ── redeem_coupon: только service role, плюс гард внутри ────────────────────
create or replace function public.redeem_coupon(p_coupon_id uuid, p_org_id uuid, p_user_id uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $fn$
declare
  v_incremented boolean;
begin
  -- Гард второго слоя: у service role auth.uid() пуст, поэтому вызов изнутри
  -- платформы проходит. Любой пользовательский вызов обязан быть платформенным
  -- админом — купонами распоряжаемся только мы.
  if auth.uid() is not null and not public.is_platform_admin() then
    return false;
  end if;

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

-- ── Гранты ──────────────────────────────────────────────────────────────────
-- Нужны ОБА отзыва: PUBLIC (его выдаёт сам PostgreSQL каждой новой функции) и
-- поимённо anon (его выдаёт Supabase через default privileges).

-- Только для service role: вызывается из платформенного кабинета.
revoke all on function public.redeem_coupon(uuid, uuid, uuid) from public;
revoke all on function public.redeem_coupon(uuid, uuid, uuid) from anon;
revoke all on function public.redeem_coupon(uuid, uuid, uuid) from authenticated;

-- Разовая функция сида: в проде её звать вообще некому.
revoke all on function public.seed_pilot_organization() from public;
revoke all on function public.seed_pilot_organization() from anon;
revoke all on function public.seed_pilot_organization() from authenticated;

-- Триггерные функции: триггеру грант EXECUTE не нужен, права проверяются при
-- создании триггера, поэтому отзыв ничего не ломает.
revoke all on function public.assign_fleet_number() from public;
revoke all on function public.assign_fleet_number() from anon;
revoke all on function public.assign_fleet_number() from authenticated;
revoke all on function public.sync_service_notifications() from public;
revoke all on function public.sync_service_notifications() from anon;
revoke all on function public.sync_service_notifications() from authenticated;
revoke all on function public.handle_new_user() from public;
revoke all on function public.handle_new_user() from anon;
revoke all on function public.handle_new_user() from authenticated;

-- Функции, которые приложение зовёт пользовательским клиентом, остаются
-- доступными вошедшему пользователю, но не анониму. Проверки прав у них внутри.
revoke all on function public.increment_ai_usage(uuid, integer, integer, text, text, integer, integer) from public;
revoke all on function public.increment_ai_usage(uuid, integer, integer, text, text, integer, integer) from anon;
grant execute on function public.increment_ai_usage(uuid, integer, integer, text, text, integer, integer) to authenticated;

revoke all on function public.suggest_replacement_vehicle(uuid) from public;
revoke all on function public.suggest_replacement_vehicle(uuid) from anon;
grant execute on function public.suggest_replacement_vehicle(uuid) to authenticated;

revoke all on function public.backfill_inspection_note_translations(uuid, jsonb, jsonb) from public;
revoke all on function public.backfill_inspection_note_translations(uuid, jsonb, jsonb) from anon;
grant execute on function public.backfill_inspection_note_translations(uuid, jsonb, jsonb) to authenticated;

revoke all on function public.backfill_repair_note_translation(uuid, jsonb) from public;
revoke all on function public.backfill_repair_note_translation(uuid, jsonb) from anon;
grant execute on function public.backfill_repair_note_translation(uuid, jsonb) to authenticated;

commit;
