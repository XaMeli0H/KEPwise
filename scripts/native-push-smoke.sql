-- Смоук нативного push (миграция 262): устройства APNs в push_subscriptions рядом с
-- web-push, переход токена к вошедшему, тихое обновление токена, которое ничего не
-- создаёт, отвязка уволенного, значок на иконке без выключенных фирм.
--
-- Запуск (локальный стек):
--   docker exec -i supabase_db_kepwise psql -U postgres -d postgres -v ON_ERROR_STOP=1 < scripts/native-push-smoke.sql
-- Последняя строка вывода — `NATIVE PUSH SMOKE OK`. Любая неудача — исключение
-- `SMOKE FAIL [метка]: …` и остановка.
--
-- Скрипт самодостаточен: всё внутри begin … rollback, база после прогона прежняя.
-- Пользователь имитируется как в scripts/complaints-smoke.sql:
-- `set local role authenticated` + `request.jwt.claims`.
--
-- Сцена:
--   NP Eins и NP Zwei — две компании (головные).
--   A — Anna: в обеих; B — Bernd: только в NP Eins; W — Wilma (пишет в чат): в обеих.
--
-- Метки: web после 262, apns новая, apns переход, apns плохой токен, refresh удалённой,
-- refresh чужой, refresh смена токена, уволен, sweep apns, значок без muted, unread_counts прежний.

\set QUIET on
\set ON_ERROR_STOP on

begin;

-- ═══ Помощники смоука (схема живёт только в этой транзакции) ════════════════
create schema smoke;
grant usage on schema smoke to authenticated, service_role;

create function smoke.put(p_key text, p_val text) returns text language plpgsql as $$
begin
  perform set_config('smoke.' || p_key, p_val, true);
  return p_val;
end $$;

create function smoke.v(p_key text) returns text language plpgsql stable as $$
declare v text := nullif(current_setting('smoke.' || p_key, true), '');
begin
  if v is null then raise exception 'SMOKE FAIL: нет значения %', p_key; end if;
  return v;
end $$;

create function smoke.id(p_key text) returns uuid language sql stable as $$
  select smoke.v(p_key)::uuid;
$$;

create function smoke.as_user(p_key text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', smoke.id(p_key), 'role', 'authenticated', 'aal', 'aal1')::text, true);
end $$;

create function smoke.ok(p_label text, p_cond boolean) returns void language plpgsql as $$
begin
  if not coalesce(p_cond, false) then
    raise exception 'SMOKE FAIL [%]: условие не выполнено', p_label;
  end if;
  raise notice 'ok  %', p_label;
end $$;

-- Ожидаемый отказ: SQLSTATE (5 символов) или точный текст SQLERRM.
create function smoke.expect(p_label text, p_code text, p_sql text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm = p_code or sqlstate = p_code then
      raise notice 'ok  % → %', p_label, p_code;
      return;
    end if;
    raise exception 'SMOKE FAIL [%]: ждали %, получили % (%)', p_label, p_code, sqlerrm, sqlstate;
  end;
  raise exception 'SMOKE FAIL [%]: ждали %, вызов прошёл', p_label, p_code;
end $$;

-- Строки push_subscriptions мимо RLS (смоук смотрит и чужие строки).
create function smoke.subs() returns setof public.push_subscriptions
language sql stable security definer set search_path = public as $$
  select * from public.push_subscriptions;
$$;

-- Тело chat_unread_counts() ДО 262 (202), дословно: эталон для «результат не изменился».
create function smoke.legacy_unread_counts()
returns table (company_id uuid, unread integer)
language sql stable security definer set search_path = public as $$
  with me as (select public.verified_uid() as uid),
  companies as (
    select coalesce(o.parent_id, o.id) as cid, min(m.created_at) as joined
      from public.organization_members m
      join public.organizations o on o.id = m.organization_id
     where m.user_id = (select uid from me) and m.is_active
     group by 1
  )
  select c.cid,
         (select count(*)::int from (
            select 1 from public.company_chat_messages msg
             where msg.organization_id = c.cid
               and msg.deleted_at is null
               and msg.author_id is distinct from (select uid from me)
               and (msg.created_at, msg.id) > (
                 coalesce(r.last_read_message_at, c.joined),
                 coalesce(r.last_read_message_id, '00000000-0000-0000-0000-000000000000'::uuid))
             limit 100) x)
    from companies c
    left join public.company_chat_reads r on r.organization_id = c.cid and r.user_id = (select uid from me);
$$;

grant execute on all functions in schema smoke to authenticated, service_role;

-- ═══ Сцена (postgres) ═══════════════════════════════════════════════════════
select smoke.put('A',  'a2620000-0000-4000-8000-000000000001'),
       smoke.put('B',  'a2620000-0000-4000-8000-000000000002'),
       smoke.put('W',  'a2620000-0000-4000-8000-000000000003'),
       smoke.put('H1', 'b2620000-0000-4000-8000-000000000001'),
       smoke.put('H2', 'b2620000-0000-4000-8000-000000000002'),
       -- токены устройств (64 hex)
       smoke.put('T1', repeat('a1', 32)),
       smoke.put('T2', repeat('b2', 32)),
       smoke.put('T3', repeat('c3', 32)),
       smoke.put('T4', repeat('d4', 32)) \g /dev/null

do $$
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values
    (smoke.id('A'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-a@native-push.test', '{"full_name":"Anna"}', now(), now()),
    (smoke.id('B'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-b@native-push.test', '{"full_name":"Bernd"}', now(), now()),
    (smoke.id('W'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'smoke-w@native-push.test', '{"full_name":"Wilma"}', now(), now());

  insert into public.organizations (id, name) values
    (smoke.id('H1'), 'NP Eins'),
    (smoke.id('H2'), 'NP Zwei');

  insert into public.organization_members (organization_id, user_id, is_owner, module_access, created_at) values
    (smoke.id('H1'), smoke.id('A'), false, '{}', now() - interval '10 days'),
    (smoke.id('H2'), smoke.id('A'), false, '{}', now() - interval '10 days'),
    (smoke.id('H1'), smoke.id('B'), false, '{}', now() - interval '10 days'),
    (smoke.id('H1'), smoke.id('W'), false, '{}', now() - interval '10 days'),
    (smoke.id('H2'), smoke.id('W'), false, '{}', now() - interval '10 days');

  -- Wilma пишет: 2 сообщения в NP Eins, 3 в NP Zwei; одно удалённое в NP Zwei не в счёт.
  insert into public.company_chat_messages (organization_id, author_id, client_id, body, created_at, deleted_at)
  select smoke.id(o), smoke.id('W'), gen_random_uuid(), 'msg', now() - interval '1 day' + n * interval '1 minute', d
    from (values ('H1', 1, null::timestamptz), ('H1', 2, null), ('H2', 3, null), ('H2', 4, null), ('H2', 5, null),
                 ('H2', 6, now())) v(o, n, d);
end $$;

set local role authenticated;

-- ═══ web после 262 ══════════════════════════════════════════════════════════
do $$
declare v_id uuid;
begin
  perform smoke.as_user('A');
  v_id := public.push_subscribe('https://fcm.googleapis.com/fcm/send/np-smoke', 'p256', 'auth', 'Chrome');
  perform smoke.ok('web после 262: push_subscribe как раньше, kind = web, apns-поля пусты',
    (select kind = 'web' and device_token is null and token_env is null and endpoint like 'https://fcm.%'
       from smoke.subs() where id = v_id));
end $$;
reset role;
select smoke.expect('web после 262: web-строка с device_token — нарушение check формы', '23514',
  format($q$insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, device_token)
            values (%L, 'https://fcm.googleapis.com/fcm/send/x', 'p', 'a', %L)$q$, smoke.id('A'), smoke.v('T3'))) \g /dev/null
select smoke.expect('web после 262: apns-строка без token_env — нарушение check формы', '23514',
  format($q$insert into public.push_subscriptions (user_id, kind, device_token)
            values (%L, 'apns', %L)$q$, smoke.id('A'), smoke.v('T3'))) \g /dev/null
set local role authenticated;

-- ═══ apns новая ═════════════════════════════════════════════════════════════
do $$
declare v_id uuid;
begin
  perform smoke.as_user('A');
  v_id := public.push_subscribe_apns(upper(smoke.v('T1')), 'Приложение KEPwise · iPhone');
  perform smoke.put('S1', v_id::text);
  perform smoke.ok('apns новая: kind = apns, env = production, токен в нижнем регистре, web-поля пусты',
    (select kind = 'apns' and token_env = 'production' and device_token = smoke.v('T1') and user_id = smoke.id('A')
        and endpoint is null and p256dh is null and auth is null
       from smoke.subs() where id = v_id));
  perform smoke.ok('apns новая: человек видит свою строку под RLS',
    (select count(*) = 1 from public.push_subscriptions where id = v_id));
  perform smoke.ok('apns новая: повторное «Включить» — та же строка',
    public.push_subscribe_apns(smoke.v('T1'), 'Приложение KEPwise · iPhone') = v_id);
end $$;

-- ═══ apns переход ═══════════════════════════════════════════════════════════
reset role;
update public.push_subscriptions
   set token_env = 'sandbox', failure_count = 3, last_success_at = now() - interval '1 hour', created_at = now() - interval '5 days'
 where id = smoke.id('S1');
set local role authenticated;
do $$
declare v_id uuid;
begin
  perform smoke.as_user('B');
  v_id := public.push_subscribe_apns(smoke.v('T1'), 'Планшет депо');
  perform smoke.ok('apns переход: та же строка, теперь у Bernd',
    v_id = smoke.id('S1') and (select user_id = smoke.id('B') from smoke.subs() where id = v_id));
  perform smoke.ok('apns переход: token_env прежний (sandbox) сохранён',
    (select token_env = 'sandbox' from smoke.subs() where id = v_id));
  perform smoke.ok('apns переход: даты и отказы сброшены, подпись новая',
    (select failure_count = 0 and last_success_at is null and created_at > now() - interval '1 minute'
        and user_agent = 'Планшет депо'
       from smoke.subs() where id = v_id));
  perform smoke.as_user('A');
  perform smoke.ok('apns переход: Anna строку больше не видит',
    (select count(*) = 0 from public.push_subscriptions where id = v_id));
end $$;

-- ═══ apns плохой токен ══════════════════════════════════════════════════════
select smoke.as_user('A') \g /dev/null
select smoke.expect('apns плохой токен: не hex', 'push_invalid',
  $q$select public.push_subscribe_apns('zz' || repeat('0', 62), '')$q$) \g /dev/null
select smoke.expect('apns плохой токен: короче 64', 'push_invalid',
  $q$select public.push_subscribe_apns(repeat('0', 63), '')$q$) \g /dev/null
select smoke.expect('apns плохой токен: пустой', 'push_invalid',
  $q$select public.push_subscribe_apns(null, '')$q$) \g /dev/null
select smoke.expect('apns плохой токен: refresh тоже', 'push_invalid',
  format($q$select public.push_refresh_apns(%L, 'nope')$q$, smoke.id('S1'))) \g /dev/null

-- ═══ refresh удалённой ══════════════════════════════════════════════════════
do $$
declare v_id uuid; v_n integer;
begin
  perform smoke.as_user('A');
  v_id := public.push_subscribe_apns(smoke.v('T2'), 'iPhone');
  delete from public.push_subscriptions where id = v_id returning 1 into v_n;   -- «Выключить» / «Убрать»
  perform smoke.ok('refresh удалённой: удаление своей строки прошло', v_n = 1);
  perform smoke.ok('refresh удалённой: null',
    public.push_refresh_apns(v_id, smoke.v('T2')) is null);
  perform smoke.ok('refresh удалённой: ничего не создано (строк с id и с токеном 0)',
    (select count(*) = 0 from smoke.subs() where id = v_id or device_token = smoke.v('T2')));
end $$;

-- ═══ refresh чужой ══════════════════════════════════════════════════════════
do $$
begin
  perform smoke.as_user('A');
  perform smoke.ok('refresh чужой: строка Bernd — null',
    public.push_refresh_apns(smoke.id('S1'), smoke.v('T3')) is null);
  perform smoke.ok('refresh чужой: строка Bernd не тронута',
    (select user_id = smoke.id('B') and device_token = smoke.v('T1') from smoke.subs() where id = smoke.id('S1')));
  perform smoke.ok('refresh чужой: токен T3 нигде не появился',
    (select count(*) = 0 from smoke.subs() where device_token = smoke.v('T3')));
end $$;

-- ═══ refresh смена токена ═══════════════════════════════════════════════════
do $$
declare v_a uuid;
begin
  -- У Anna строка с T4 — потом этот токен достанется устройству Bernd.
  perform smoke.as_user('A');
  v_a := public.push_subscribe_apns(smoke.v('T4'), 'iPhone');
  perform smoke.put('S4', v_a::text);

  perform smoke.as_user('B');
  perform smoke.ok('refresh смена токена: тот же токен — та же строка, sandbox сохранён',
    public.push_refresh_apns(smoke.id('S1'), smoke.v('T1')) = smoke.id('S1')
    and (select token_env = 'sandbox' from smoke.subs() where id = smoke.id('S1')));
  perform smoke.ok('refresh смена токена: новый токен — та же строка',
    public.push_refresh_apns(smoke.id('S1'), upper(smoke.v('T4'))) = smoke.id('S1'));
  -- Отдельной командой: подзапрос в той же команде видел бы снимок до обновления.
  perform smoke.ok('refresh смена токена: новый токен записан, env = production',
    (select device_token = smoke.v('T4') and token_env = 'production' and failure_count = 0
           from smoke.subs() where id = smoke.id('S1')));
  perform smoke.ok('refresh смена токена: строка Anna с этим токеном удалена',
    (select count(*) = 0 from smoke.subs() where id = v_a));
  perform smoke.ok('refresh смена токена: токен один на всю таблицу',
    (select count(*) = 1 from smoke.subs() where device_token = smoke.v('T4')));
end $$;

-- ═══ уволен ═════════════════════════════════════════════════════════════════
reset role;
update public.organization_members set is_active = false
 where user_id = smoke.id('B') and organization_id = smoke.id('H1');
select smoke.ok('уволен: триггер 203 сносит apns-строку Bernd',
  (select count(*) = 0 from public.push_subscriptions where user_id = smoke.id('B'))) \g /dev/null
set local role authenticated;
select smoke.as_user('B') \g /dev/null
select smoke.expect('уволен: заново «Включить» без членства — forbidden', 'forbidden',
  format($q$select public.push_subscribe_apns(%L, '')$q$, smoke.v('T1'))) \g /dev/null

-- ═══ sweep apns ═════════════════════════════════════════════════════════════
-- Ночная уборка 203 и для apns: 5 отказов подряд и человек без членства — прочь,
-- здоровая строка остаётся. Строки кладём мимо функций (служебная сцена).
reset role;
insert into public.push_subscriptions (id, user_id, kind, device_token, token_env, failure_count) values
  ('e2620000-0000-4000-8000-000000000001', smoke.id('A'), 'apns', repeat('e5', 32), 'production', 5),
  ('e2620000-0000-4000-8000-000000000002', smoke.id('B'), 'apns', repeat('f6', 32), 'production', 0),
  ('e2620000-0000-4000-8000-000000000003', smoke.id('A'), 'apns', repeat('07', 32), 'sandbox', 4);
set local role service_role;
select public.push_sweep() \g /dev/null
reset role;
select smoke.ok('sweep apns: 5 отказов — удалена',
  not exists (select 1 from public.push_subscriptions where id = 'e2620000-0000-4000-8000-000000000001')) \g /dev/null
select smoke.ok('sweep apns: человек без действующего членства — удалена',
  not exists (select 1 from public.push_subscriptions where id = 'e2620000-0000-4000-8000-000000000002')) \g /dev/null
select smoke.ok('sweep apns: здоровая строка (4 отказа, есть членство) осталась',
  exists (select 1 from public.push_subscriptions where id = 'e2620000-0000-4000-8000-000000000003')) \g /dev/null
set local role authenticated;

-- ═══ значок без muted ═══════════════════════════════════════════════════════
do $$
begin
  perform smoke.as_user('A');
  perform smoke.ok('значок без muted: до выключения — 2 + 3 = 5', public.chat_unread_badge() = 5);
  perform public.chat_set_muted(smoke.id('H1'), true);
  perform smoke.ok('значок без muted: NP Eins выключена — только NP Zwei (3)', public.chat_unread_badge() = 3);
  perform smoke.ok('значок без muted: красная точка по фирмам выключенную фирму считает',
    (select count(*) = 2 and sum(unread) = 5 from public.chat_unread_counts()));
end $$;
select smoke.expect('значок без muted: badge_for чужого — не для людей', '42501',
  format($q$select public.chat_unread_badge_for(%L)$q$, smoke.id('A'))) \g /dev/null
select smoke.expect('значок без muted: counts_for чужого — не для людей', '42501',
  format($q$select * from public.chat_unread_counts_for(%L)$q$, smoke.id('A'))) \g /dev/null
reset role;
set local role service_role;
select smoke.ok('значок без muted: служебный ключ видит то же число',
  public.chat_unread_badge_for(smoke.id('A')) = 3) \g /dev/null
select smoke.ok('значок без muted: без членства — 0',
  public.chat_unread_badge_for(smoke.id('B')) = 0) \g /dev/null
reset role;
set local role authenticated;

-- ═══ unread_counts прежний ══════════════════════════════════════════════════
do $$
begin
  perform smoke.as_user('A');
  perform smoke.ok('unread_counts прежний: тот же результат, что тело 202',
    not exists (select * from public.chat_unread_counts() except select * from smoke.legacy_unread_counts())
    and not exists (select * from smoke.legacy_unread_counts() except select * from public.chat_unread_counts())
    and (select count(*) = 2 from public.chat_unread_counts()));
  perform smoke.as_user('W');
  perform smoke.ok('unread_counts прежний: свои не в счёт (автор — 0 и 0)',
    (select bool_and(unread = 0) and count(*) = 2 from public.chat_unread_counts()));
end $$;
reset role;

rollback;

\pset tuples_only on
\pset format unaligned
select 'NATIVE PUSH SMOKE OK';
