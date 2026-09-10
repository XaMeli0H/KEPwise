-- 109. Закрыть эталон онбординга от прямого вызова по RPC.
--
-- В 107 `seed_default_onboarding_items(p_org)` — security definer без единой
-- проверки прав, а функции схемы public по умолчанию доступны PostgREST любому
-- вошедшему. То есть участник одной организации мог завести пункты приёма в
-- ЧУЖОЙ, просто передав её идентификатор. Ущерб невелик (восемь строк), но это
-- межарендная запись, и закрывать её надо структурно, а не «никто не догадается».
--
-- Проверку прав нельзя положить внутрь самого эталона: его вызывает триггер на
-- создании организации, когда членства ещё нет и админом никто быть не может.
-- Поэтому эталон становится служебным, а наружу выходит отдельная обёртка,
-- знающая только организацию вызывающего.

begin;

-- Revoke именно от ролей, а не только от PUBLIC: грант роли authenticated
-- переживает `revoke from public`, и функция осталась бы вызываемой.
revoke all on function public.seed_default_onboarding_items(uuid) from public;
revoke all on function public.seed_default_onboarding_items(uuid) from anon;
revoke all on function public.seed_default_onboarding_items(uuid) from authenticated;

/*
 * «Вернуть исходный набор» с экрана настройки. Организацию принимает, но
 * сверяет её с правами вызывающего: дырой был не параметр, а отсутствие
 * проверки. Так же продолжает работать человек, состоящий в двух организациях.
 */
create or replace function public.restore_default_onboarding_items(p_org uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.current_user_is_org_admin(p_org) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform public.seed_default_onboarding_items(p_org);
end;
$$;

revoke all on function public.restore_default_onboarding_items(uuid) from public;
grant execute on function public.restore_default_onboarding_items(uuid) to authenticated;

comment on function public.seed_default_onboarding_items(uuid) is
  'Эталонный набор из восьми пунктов. СЛУЖЕБНАЯ: вызывается триггером создания организации и обёрткой restore_default_onboarding_items(). Наружу не открывать — параметр-организация делает её межарендной.';

commit;
