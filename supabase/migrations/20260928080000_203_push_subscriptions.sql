-- 203. Push-уведомления чата фирмы (этап 2 из двух): устройства, «читает сейчас»,
-- атомарная отметка отправленного push.
--
-- Спек: docs/superpowers/specs/2026-09-28-company-chat-design.md, § 3.5, § 8.4,
-- § 12 и ответы владельца 28.09 (В5: первые 40 знаков; вложение — «📎 файл» /
-- «📷 фото»; отправитель хоста — «Поддержка KEPwise»).
--
-- Решения и почему.
--  * `push_subscriptions` — СОЗНАТЕЛЬНОЕ исключение из «organization_id везде»
--    (записано в qa/decisions.md): подписка — свойство устройства и аккаунта, а
--    не фирмы (как `profiles`). Один телефон человека в двух фирмах — одна
--    подписка, фирму решает рассылка по действующему членству. Выключатель по
--    фирме — `company_chat_reads.muted` (202), он на все устройства человека.
--  * `endpoint` уникален: общий планшет в депо, два человека по очереди —
--    подписка с тем же адресом ПЕРЕХОДИТ к вошедшему (`push_subscribe`), а выход
--    из аккаунта удаляет подписку устройства (Р14). Писать напрямую нельзя: иначе
--    insert чужого endpoint упирался бы в уникальность, а update чужой строки RLS
--    не пропускает — переход владельца умеет только функция.
--  * RLS — только свои строки (`user_id = verified_uid()`, 2FA держится и здесь):
--    видеть и удалять (список устройств в «Настройках», «Убрать»). insert/update —
--    только функциями. Рассылка читает служебным ключом.
--  * «Читает сейчас» (§ 12.3): `company_chat_reads.viewing_at` — пульс открытого
--    чата в видимой вкладке (раз в 30 с, `chat_set_viewing`). Отметка «прочитано»
--    для этого не годится: она двигается только с новым сообщением.
--  * `chat_push_claim` — сравнить-и-записать `last_push_at` одной командой: два
--    сообщения подряд из двух функций Vercel не дадут двух push одному человеку.
--    В `last_push_at` пишется время СООБЩЕНИЯ, вызвавшего push: «прочитал после
--    push» = отметка «прочитано» не раньше этого времени (новая серия).
--  * Адрес подписки — только push-сервисов браузеров (FCM, Mozilla autopush,
--    Apple, Microsoft WNS): иначе рассылка по чужому адресу превращала бы
--    сервер в отправителя запросов куда угодно (SSRF). Отказ — `push_endpoint_invalid`.
--  * Переход endpoint к другому человеку сбрасывает created_at / last_success_at /
--    failure_count: новый владелец не видит данных прежнего, а обрезка до 20
--    устройств не сносит только что перешедшую строку. Принятый риск: зная
--    чужой endpoint (он секретен и живёт только в браузере), можно «перехватить»
--    подписку — это лишь лишает прежнего владельца уведомлений (DoS), текста
--    сообщений не раскрывает (qa/decisions.md).
--  * Доступ закрыт (увольнение, стирание, удаление из команды — всё сводится к
--    `is_active = false` или удалению строки членства) и действующего членства
--    больше нет нигде → подписки человека удаляются СРАЗУ триггером, а не только
--    ночной уборкой.
--  * Ночная уборка (`push_sweep`): подписки людей без действующего членства
--    нигде (уволен, отключён) и подписки, отказавшие 5 раз подряд. Мёртвые (ответ
--    404/410) рассылка удаляет сразу.
--
-- Модуль доступа: нет — чат для всех участников (решение 2).
--
-- Проверка после применения (SQL Editor):
--   select to_regclass('public.push_subscriptions') is not null as tbl,
--          (select relrowsecurity from pg_class where oid = 'public.push_subscriptions'::regclass) as rls,
--          (select count(*) from pg_policies where tablename = 'push_subscriptions') as policies,       -- 2
--          exists (select 1 from information_schema.columns where table_name = 'company_chat_reads'
--                   and column_name = 'viewing_at') as viewing_at,
--          to_regprocedure('public.push_subscribe(text,text,text,text)') is not null as subscribe,
--          to_regprocedure('public.push_unsubscribe(text)') is not null as unsubscribe,
--          to_regprocedure('public.chat_set_viewing(uuid,boolean)') is not null as viewing,
--          to_regprocedure('public.chat_push_claim(uuid,uuid,timestamptz,timestamptz)') is not null as claim,
--          to_regprocedure('public.push_sweep()') is not null as sweep,
--          to_regprocedure('public.push_endpoint_allowed(text)') is not null as endpoint_check,
--          exists (select 1 from pg_trigger where tgname = 'organization_members_push_drop') as drop_trigger,
--          has_table_privilege('authenticated', 'public.push_subscriptions', 'insert') as auth_can_insert; -- false

begin;
set local lock_timeout = '5s';

-- ── 1. Устройства ───────────────────────────────────────────────────────────

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique
    check (endpoint like 'https://%' and length(endpoint) <= 2048),
  p256dh text not null check (length(p256dh) between 1 and 256),
  auth text not null check (length(auth) between 1 and 64),
  -- Коротко, для списка устройств: «iPhone · Safari».
  user_agent text not null default '' check (length(user_agent) <= 120),
  created_at timestamptz not null default now(),
  last_success_at timestamptz,
  failure_count integer not null default 0 check (failure_count >= 0),
  updated_at timestamptz not null default now()
);
create index push_subscriptions_user_idx on public.push_subscriptions (user_id, created_at desc);

create trigger push_subscriptions_set_updated_at
  before update on public.push_subscriptions
  for each row execute function public.set_updated_at();

alter table public.push_subscriptions enable row level security;

create policy "own push subscriptions read" on public.push_subscriptions
  for select to authenticated
  using (user_id = (select public.verified_uid()));

create policy "own push subscriptions delete" on public.push_subscriptions
  for delete to authenticated
  using (user_id = (select public.verified_uid()));

revoke all on public.push_subscriptions from public, anon, authenticated;
grant select, delete on public.push_subscriptions to authenticated;
grant all on public.push_subscriptions to service_role;

-- Адрес push-сервиса браузера: https и хост из белого списка.
create or replace function public.push_endpoint_allowed(p_endpoint text)
returns boolean
language sql immutable set search_path = public as $$
  select coalesce(p_endpoint, '') ~ '^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com|([a-z0-9-]+\.)*wns\.windows\.com)(:443)?/'
     and length(p_endpoint) <= 2048;
$$;
revoke all on function public.push_endpoint_allowed(text) from public, anon;
grant execute on function public.push_endpoint_allowed(text) to authenticated, service_role;

-- Включить push на этом устройстве. Тот же endpoint у другого человека
-- (общий планшет) — переходит к вошедшему, счётчик отказов обнуляется.
-- Не больше 20 устройств на человека: старейшие уходят. Коды: forbidden, push_invalid.
create or replace function public.push_subscribe(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public.verified_uid();
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not public.push_endpoint_allowed(p_endpoint) then
    raise exception 'push_endpoint_invalid';
  end if;
  if coalesce(length(p_p256dh), 0) not between 1 and 256
     or coalesce(length(p_auth), 0) not between 1 and 64 then
    raise exception 'push_invalid';
  end if;

  insert into public.push_subscriptions as s (user_id, endpoint, p256dh, auth, user_agent)
  values (v_uid, p_endpoint, p_p256dh, p_auth, left(coalesce(p_user_agent, ''), 120))
  on conflict (endpoint) do update
     set user_id = excluded.user_id,
         p256dh = excluded.p256dh,
         auth = excluded.auth,
         user_agent = excluded.user_agent,
         -- Переход к другому человеку — как новая подписка: чужие даты и отказы не наследуются.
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
revoke all on function public.push_subscribe(text, text, text, text) from public, anon;
grant execute on function public.push_subscribe(text, text, text, text) to authenticated;

-- Выключить push на этом устройстве (или при выходе из аккаунта). Только своё.
-- true — строка была и удалена.
create or replace function public.push_unsubscribe(p_endpoint text)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public.verified_uid();
  v_n integer;
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = v_uid;
  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$$;
revoke all on function public.push_unsubscribe(text) from public, anon;
grant execute on function public.push_unsubscribe(text) to authenticated;

-- Доступ закрыт и действующего членства больше нет нигде — подписки сразу прочь:
-- уволенный или стёртый не должен получить ни одного push до ночной уборки.
create or replace function public.push_drop_on_access_closed()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := old.user_id;
begin
  if tg_op = 'UPDATE' and not (old.is_active and not new.is_active) then
    return new;
  end if;
  if not exists (select 1 from public.organization_members m where m.user_id = v_user and m.is_active) then
    delete from public.push_subscriptions where user_id = v_user;
  end if;
  return coalesce(new, old);
end;
$$;
revoke all on function public.push_drop_on_access_closed() from public, anon, authenticated;

create trigger organization_members_push_drop
  after update of is_active or delete on public.organization_members
  for each row execute function public.push_drop_on_access_closed();

-- ── 2. «Читает сейчас» ──────────────────────────────────────────────────────

alter table public.company_chat_reads add column if not exists viewing_at timestamptz;
comment on column public.company_chat_reads.viewing_at is
  'Пульс открытого чата в видимой вкладке (203): моложе 45 с — человек читает, push не шлём.';

-- Пульс: открыт чат в видимой вкладке (true) или ушёл (false). Только участник.
create or replace function public.chat_set_viewing(p_company uuid, p_on boolean)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public.verified_uid();
begin
  if v_uid is null or not exists (select 1 from public.chat_company_ids() c where c = p_company) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  insert into public.company_chat_reads (organization_id, user_id, viewing_at)
  values (p_company, v_uid, case when p_on then now() end)
  on conflict (organization_id, user_id) do update set viewing_at = excluded.viewing_at;
end;
$$;
revoke all on function public.chat_set_viewing(uuid, boolean) from public, anon;
grant execute on function public.chat_set_viewing(uuid, boolean) to authenticated;

-- ── 3. Рассылка (только служебный ключ) ─────────────────────────────────────

-- Сравнить-и-записать `last_push_at`: true — этот вызов «занял» push для
-- человека (прежнее значение совпало с тем, что видела рассылка).
create or replace function public.chat_push_claim(p_company uuid, p_user uuid, p_prev timestamptz, p_at timestamptz)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_ok boolean;
begin
  insert into public.company_chat_reads as r (organization_id, user_id, last_push_at)
  values (p_company, p_user, p_at)
  on conflict (organization_id, user_id) do update
     set last_push_at = excluded.last_push_at
   where r.last_push_at is not distinct from p_prev
  returning true into v_ok;
  return coalesce(v_ok, false);
end;
$$;
revoke all on function public.chat_push_claim(uuid, uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.chat_push_claim(uuid, uuid, timestamptz, timestamptz) to service_role;

-- Ночная уборка: подписки без действующего членства нигде и отказавшие 5 раз подряд.
create or replace function public.push_sweep()
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_n integer;
begin
  delete from public.push_subscriptions s
   where s.failure_count >= 5
      or not exists (select 1 from public.organization_members m
                      where m.user_id = s.user_id and m.is_active);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.push_sweep() from public, anon, authenticated;
grant execute on function public.push_sweep() to service_role;

commit;
