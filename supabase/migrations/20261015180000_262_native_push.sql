-- 262. Нативный push в iOS-приложении: устройства APNs в push_subscriptions,
-- значок на иконке без выключенных фирм.
--
-- Спек: docs/superpowers/specs/2026-10-15-native-push-ios-design.md, § 5, § 6.3,
-- ответ владельца 15.10 (В1).
--
-- Решения и почему.
--  * Та же таблица `push_subscriptions`, а не новая: один список устройств в
--    «Настройках», один триггер отвязки при увольнении (`organization_members_push_drop`,
--    203), одна ночная уборка (`push_sweep`), одна логика «перехода к вошедшему».
--    RLS (видеть и удалять только свои) для `apns` та же; писать — только функциями.
--  * `kind` ('web' | 'apns') и нейтральное `device_token` (APNs сейчас, FCM потом):
--    форму строки держит ОДИН именованный check `push_subscriptions_kind_shape` —
--    web: endpoint/p256dh/auth заданы с прежними ограничениями 203, device_token и
--    token_env — null; apns: наоборот. Старые безымянные check'и 203 на
--    endpoint/p256dh/auth перенесены внутрь него. Для FCM — пересоздать один check
--    и `push_subscriptions_kind_check`, колонки те же.
--  * `token_env` ('production' | 'sandbox') БЕЗ умолчания и не от клиента: новую
--    строку `push_subscribe_apns` создаёт как production; sandbox ставит только
--    сервер, когда Apple ответил `BadDeviceToken` на production и принял на sandbox
--    (сборка из Xcode). Повторное «Включить» с того же телефона окружение НЕ
--    трогает: иначе каждая сборка из Xcode заново ходила бы через отказ production.
--    Сменился токен (`push_refresh_apns`) — окружение снова production: новый токен
--    — новая проверка.
--  * Токен — 64..200 шестнадцатеричных знаков (APNs сегодня даёт 64; Apple
--    оставляет право удлинить), приводится к нижнему регистру. Иначе `push_invalid`.
--  * `push_subscribe_apns` — только по явному «Включить» и только с действующим
--    членством где-нибудь (`forbidden`): уволенный, открыв приложение, не
--    подписывается заново до ночной уборки. Тот же токен у другого человека
--    (общий планшет) ПЕРЕХОДИТ к вошедшему со сбросом дат и отказов, как endpoint
--    в 203. Не больше 20 устройств на человека.
--  * `push_refresh_apns` — тихое обновление при каждом запуске приложения:
--    обновляет только СВОЮ строку `kind='apns'` с этим id и НИЧЕГО не создаёт.
--    На этом держатся «Выключить на этом устройстве» и «Убрать» с ПК: удалённая
--    строка не воскресает при следующем запуске. Новый токен уже записан у другой
--    строки (переустановка, другой аккаунт) — та строка удаляется: токен один на
--    устройство. При смене токена сбрасываются и отказы — они были у старого.
--  * Значок на иконке (`chat_unread_badge_for`) — сумма непрочитанного по фирмам
--    человека БЕЗ фирм, где он выключил уведомления (`company_chat_reads.muted`):
--    число, которое не гасится ни одним push, раздражает больше, чем помогает.
--    Подсчёт по фирмам вынесен из `chat_unread_counts()` в
--    `chat_unread_counts_for(uuid)`, чтобы красная точка в приложении и значок
--    не разошлись; `chat_unread_counts()` — тот же результат, подпись и права
--    прежние. `*_for(uuid)` принимают чужой id — только служебный ключ (рассылка).
--  * В1 (владелец 15.10): текст уведомления через Apple идёт открытым текстом —
--    тот же заголовок и превью 40 знаков, что web-push. Web-push шифруется
--    ключами устройства, APNs без Notification Service Extension — нет; NSE и
--    нейтральный текст рассмотрены и отклонены. Схемы это не касается — записано
--    здесь и в qa/decisions.md как часть решения о нативном push.
--
-- Модуль доступа: нет — чат для всех участников (решение 2, 202).
--
-- Проверка после применения (SQL Editor). Одна строка; ожидаемое — в комментариях.
-- Если функции нет, has_function_privilege падает ошибкой — это тоже «не применено».
--   with c as (select column_name, is_nullable, column_default from information_schema.columns
--               where table_schema = 'public' and table_name = 'push_subscriptions')
--   select (select column_default from c where column_name = 'kind') as kind_default,                       -- 'web'::text
--          exists (select 1 from c where column_name = 'device_token') as device_token,                        -- true
--          exists (select 1 from c where column_name = 'token_env' and column_default is null) as env_no_default, -- true
--          (select is_nullable = 'YES' from c where column_name = 'endpoint') as endpoint_nullable,           -- true
--          (select count(*) from pg_constraint where conrelid = 'public.push_subscriptions'::regclass
--            and conname in ('push_subscriptions_kind_check', 'push_subscriptions_device_token_check',
--                            'push_subscriptions_token_env_check', 'push_subscriptions_kind_shape')) as new_checks, -- 4
--          not exists (select 1 from pg_constraint where conrelid = 'public.push_subscriptions'::regclass
--            and conname in ('push_subscriptions_endpoint_check', 'push_subscriptions_p256dh_check',
--                            'push_subscriptions_auth_check')) as old_checks_gone,                            -- true
--          coalesce((select i.indisunique and i.indpred is not null from pg_index i
--                     where i.indexrelid = to_regclass('public.push_subscriptions_device_token_key')), false)
--            as token_idx_unique_partial,                                                                      -- true
--          has_function_privilege('authenticated', 'public.push_subscribe_apns(text,text)', 'execute') as auth_subscribe, -- true
--          has_function_privilege('authenticated', 'public.push_refresh_apns(uuid,text)', 'execute') as auth_refresh,     -- true
--          has_function_privilege('authenticated', 'public.chat_unread_badge()', 'execute') as auth_badge,               -- true
--          has_function_privilege('authenticated', 'public.chat_unread_counts()', 'execute') as auth_counts,             -- true
--          has_function_privilege('anon', 'public.push_subscribe_apns(text,text)', 'execute') as anon_subscribe,         -- false
--          has_function_privilege('anon', 'public.push_refresh_apns(uuid,text)', 'execute') as anon_refresh,             -- false
--          has_function_privilege('anon', 'public.chat_unread_badge()', 'execute') as anon_badge,                        -- false
--          has_function_privilege('authenticated', 'public.chat_unread_badge_for(uuid)', 'execute') as auth_badge_for,   -- false
--          has_function_privilege('authenticated', 'public.chat_unread_counts_for(uuid)', 'execute') as auth_counts_for, -- false
--          has_function_privilege('service_role', 'public.chat_unread_badge_for(uuid)', 'execute') as svc_badge_for,     -- true
--          has_table_privilege('authenticated', 'public.push_subscriptions', 'insert') as auth_can_insert,                -- false
--          (select count(*) from public.push_subscriptions where kind <> 'web') as non_web_rows;                          -- 0

begin;
set local lock_timeout = '5s';

-- ── 1. Устройства APNs в той же таблице ─────────────────────────────────────

alter table public.push_subscriptions
  add column kind text not null default 'web',
  add column device_token text,
  add column token_env text,
  alter column endpoint drop not null,
  alter column p256dh drop not null,
  alter column auth drop not null;

alter table public.push_subscriptions
  add constraint push_subscriptions_kind_check check (kind in ('web', 'apns')),
  add constraint push_subscriptions_device_token_check
    check (device_token is null or length(device_token) between 32 and 512),
  add constraint push_subscriptions_token_env_check
    check (token_env is null or token_env in ('production', 'sandbox'));

-- Прежние безымянные (автоименованные) check'и 203 — внутрь общего check формы.
alter table public.push_subscriptions
  drop constraint push_subscriptions_endpoint_check,
  drop constraint push_subscriptions_p256dh_check,
  drop constraint push_subscriptions_auth_check;

alter table public.push_subscriptions
  add constraint push_subscriptions_kind_shape check (
    (kind = 'web'
      and endpoint is not null and endpoint like 'https://%' and length(endpoint) <= 2048
      and p256dh is not null and length(p256dh) between 1 and 256
      and auth is not null and length(auth) between 1 and 64
      and device_token is null and token_env is null)
    or
    (kind = 'apns'
      and device_token is not null and token_env is not null
      and endpoint is null and p256dh is null and auth is null)
  );

create unique index push_subscriptions_device_token_key
  on public.push_subscriptions (kind, device_token)
  where device_token is not null;

comment on column public.push_subscriptions.kind is
  'Канал (262): web — web-push браузера (endpoint/p256dh/auth); apns — iOS-приложение (device_token/token_env).';
comment on column public.push_subscriptions.token_env is
  'APNs (262): production по умолчанию функции; sandbox ставит только сервер после BadDeviceToken на production.';

-- Включить push в приложении на этом iPhone (явное «Включить»). Тот же токен у
-- другого человека — переходит к вошедшему; окружение строки не трогаем.
-- Не больше 20 устройств на человека. Коды: forbidden, push_invalid.
create or replace function public.push_subscribe_apns(p_token text, p_user_agent text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public.verified_uid();
  v_token text := lower(coalesce(p_token, ''));
  v_id uuid;
begin
  if v_uid is null
     or not exists (select 1 from public.organization_members m where m.user_id = v_uid and m.is_active) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_token !~ '^[0-9a-f]{64,200}$' then
    raise exception 'push_invalid';
  end if;

  insert into public.push_subscriptions as s (user_id, kind, device_token, token_env, user_agent)
  values (v_uid, 'apns', v_token, 'production', left(coalesce(p_user_agent, ''), 120))
  on conflict (kind, device_token) where device_token is not null do update
     set user_id = excluded.user_id,
         user_agent = excluded.user_agent,
         -- Переход к другому человеку — как новая подписка: чужие даты и отказы
         -- не наследуются. token_env — свойство сборки на телефоне, не человека.
         created_at = now(),
         last_success_at = null,
         failure_count = 0
  returning s.id into v_id;

  delete from public.push_subscriptions
   where user_id = v_uid
     and id in (
       select id from public.push_subscriptions
        where user_id = v_uid
        order by created_at desc, id desc
        offset 20
     );
  return v_id;
end;
$$;
revoke all on function public.push_subscribe_apns(text, text) from public, anon;
grant execute on function public.push_subscribe_apns(text, text) to authenticated;

-- Тихое обновление токена при запуске: только своя apns-строка с этим id.
-- Строки нет (выключил, «Убрать», уволен) — null, ничего не создаём.
create or replace function public.push_refresh_apns(p_id uuid, p_token text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public.verified_uid();
  v_token text := lower(coalesce(p_token, ''));
  v_old text;
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_token !~ '^[0-9a-f]{64,200}$' then
    raise exception 'push_invalid';
  end if;

  select s.device_token into v_old
    from public.push_subscriptions s
   where s.id = p_id and s.user_id = v_uid and s.kind = 'apns'
     for update;
  if not found then
    return null;
  end if;
  if v_old = v_token then
    return p_id;
  end if;

  -- Токен один на устройство: строка с ним (переустановка, другой аккаунт) уходит.
  delete from public.push_subscriptions
   where kind = 'apns' and device_token = v_token and id <> p_id;

  begin
    update public.push_subscriptions
       set device_token = v_token,
           token_env = 'production',
           last_success_at = null,
           failure_count = 0
     where id = p_id;
  exception when unique_violation then
    -- Гонка с push_subscribe_apns того же токена: строка осталась прежней, следующий запуск обновит.
    return p_id;
  end;
  return p_id;
end;
$$;
revoke all on function public.push_refresh_apns(uuid, text) from public, anon;
grant execute on function public.push_refresh_apns(uuid, text) to authenticated;

-- ── 2. Значок: непрочитанное без выключенных фирм ───────────────────────────

-- Тело прежнего chat_unread_counts() (202) — без изменений, но для заданного
-- человека. Чужой id — только служебный ключ.
create or replace function public.chat_unread_counts_for(p_user uuid)
returns table (company_id uuid, unread integer)
language sql stable security definer set search_path = public as $$
  with companies as (
    select coalesce(o.parent_id, o.id) as cid, min(m.created_at) as joined
      from public.organization_members m
      join public.organizations o on o.id = m.organization_id
     where m.user_id = p_user and m.is_active
     group by 1
  )
  select c.cid,
         (select count(*)::int from (
            select 1 from public.company_chat_messages msg
             where msg.organization_id = c.cid
               and msg.deleted_at is null
               and msg.author_id is distinct from p_user
               and (msg.created_at, msg.id) > (
                 coalesce(r.last_read_message_at, c.joined),
                 coalesce(r.last_read_message_id, '00000000-0000-0000-0000-000000000000'::uuid))
             limit 100) x)
    from companies c
    left join public.company_chat_reads r on r.organization_id = c.cid and r.user_id = p_user;
$$;
revoke all on function public.chat_unread_counts_for(uuid) from public, anon, authenticated;
grant execute on function public.chat_unread_counts_for(uuid) to service_role;

-- Прежняя подпись и права (authenticated) — create or replace их сохраняет.
create or replace function public.chat_unread_counts()
returns table (company_id uuid, unread integer)
language sql stable security definer set search_path = public as $$
  select * from public.chat_unread_counts_for(public.verified_uid());
$$;

-- Число на иконке приложения: сумма по фирмам, где уведомления не выключены.
create or replace function public.chat_unread_badge_for(p_user uuid)
returns integer
language sql stable security definer set search_path = public as $$
  select coalesce(sum(u.unread), 0)::int
    from public.chat_unread_counts_for(p_user) u
   where not exists (select 1 from public.company_chat_reads r
                      where r.organization_id = u.company_id and r.user_id = p_user and r.muted);
$$;
revoke all on function public.chat_unread_badge_for(uuid) from public, anon, authenticated;
grant execute on function public.chat_unread_badge_for(uuid) to service_role;

-- То же для себя: приложение ставит значок при открытии.
create or replace function public.chat_unread_badge()
returns integer
language sql stable security definer set search_path = public as $$
  select public.chat_unread_badge_for(public.verified_uid());
$$;
revoke all on function public.chat_unread_badge() from public, anon;
grant execute on function public.chat_unread_badge() to authenticated;

commit;
