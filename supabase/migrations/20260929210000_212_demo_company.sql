-- supabase/migrations/20260929210000_212_demo_company.sql
-- 212. Публичное демо: признак демо-компании.
--
-- Зачем (заказ владельца 29.09): потенциальные клиенты заходят кнопкой «Демо» на
-- /login в отдельную компанию «KEPwise Demo» и трогают всё приложение; каждую ночь
-- в 03:00 компания собирается заново с датами от нового дня.
--
-- Решения:
--   * признак на организации, а не список id в коде: по нему гарды закрывают опасное
--     (2FA, пароль, почта входа, приглашения, письма, push), кроны пропускают демо,
--     статистика платформы его не считает. Депо демо-компании тоже is_demo;
--   * менять признак может только служебная роль (сброс демо): иначе админ фирмы
--     одним UPDATE снял бы с себя ограничения — или пометил бы демо живую фирму и
--     выключил ей письма и напоминания;
--   * сброс строит новую компанию РЯДОМ и удаляет старую только после успешного
--     засева («собрать, потом подменить»): упавший ночью засев оставляет вчерашнее
--     демо, а не пустоту. Поэтому id демо-компании не постоянный.

begin;
set local lock_timeout = '5s';

alter table public.organizations
  add column is_demo boolean not null default false;

create index organizations_is_demo_idx on public.organizations (is_demo) where is_demo;

create or replace function public.organizations_guard_is_demo()
returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role' then
    return new;
  end if;
  if tg_op = 'INSERT' and new.is_demo then
    raise exception 'is_demo_forbidden' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and new.is_demo is distinct from old.is_demo then
    raise exception 'is_demo_forbidden' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.organizations_guard_is_demo() from public, anon, authenticated;
create trigger organizations_guard_is_demo before insert or update on public.organizations
  for each row execute function public.organizations_guard_is_demo();

commit;

-- Проверка (после применения):
-- select
--   (select count(*) from information_schema.columns where table_schema = 'public'
--     and table_name = 'organizations' and column_name = 'is_demo') as col,
--   (select count(*) from pg_trigger where tgname = 'organizations_guard_is_demo') as guard,
--   (select count(*) from public.organizations where is_demo) as demo_orgs;
-- Ожидается: 1 | 1 | 0 (демо создаст первый ночной сброс или кнопка в /platform).
