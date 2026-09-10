-- 104. Слой запросов ассистента: схема ai, роль-читатель, исполнитель, журнал.
--
-- Зачем: сорок написанных руками инструментов отвечают только на заранее
-- предусмотренные вопросы. Здесь появляется один — «посчитай по данным», а
-- ограничение переносится с набора инструментов на набор витрин.
-- Замысел целиком: docs/superpowers/specs/2026-09-10-assistant-data-query-design.md
--
-- ── Главное, что нужно понимать до чтения кода ─────────────────────────────
--
-- Витрины (следующие миграции) читают public-таблицы В ОБХОД RLS: владелец
-- представления — postgres, у него bypassrls. Это сделано намеренно, и отсюда
-- следует главное: WHERE внутри витрины — не удобство, а сама граница
-- безопасности. Каждая витрина обязана содержать и фильтр по организации, и
-- вызов ai.require_module.
--
-- Почему исполнитель принадлежит отдельной роли. Простой путь — функция с
-- правами вызывающего — оставляет дыру: любой участник организации может
-- позвать её напрямую через REST с произвольным SQL, например
-- `select tax_id, iban from public.employees`. RLS строку отдаст (она своя), и
-- кадровые реквизиты утекут мимо всех наших проверок. Проверка в TypeScript от
-- прямого вызова RPC не спасает — её просто обойдут.
--
-- Поэтому тело исполнителя работает правами ai_reader, у которой прав на public
-- нет вообще. Произвольный SQL физически не дотянется до таблиц: не «мы его не
-- пустим», а «ему нечего читать».
--
-- Три технических подробности, каждая стоила попытки:
--   • `set local role` внутри security-definer функции Postgres запрещает,
--     поэтому роль назначается ВЛАДЕЛЬЦЕМ функции;
--   • в PG16+ создатель роли получает ADMIN, но не SET, а без SET сменить
--     владельца нельзя — членство выдаётся явно;
--   • владелец обязан иметь CREATE на схеме, где лежит функция, поэтому
--     исполнитель живёт в схеме ai, а в public остаётся тонкая обёртка: её
--     видит PostgREST, он ходит только в public.

begin;

create schema if not exists ai;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'ai_reader') then
    create role ai_reader nologin;
  end if;
  -- Членство с правом SET: без него `alter function … owner to ai_reader`
  -- падает с «must be able to SET ROLE».
  if not exists (
    select 1 from pg_auth_members
    where roleid = 'ai_reader'::regrole
      and member = current_user::regrole
      and set_option
  ) then
    execute format('grant ai_reader to %I with set true', current_user);
  end if;
end $$;

grant usage, create on schema ai to ai_reader;
-- Вызывающему нужен USAGE на схему, иначе обёртка не сможет позвать исполнитель
-- («permission denied for schema ai»). Права на сами витрины это НЕ даёт: select
-- на них выдан только ai_reader.
grant usage on schema ai to authenticated;
-- USAGE на public нужен, чтобы звать хелперы прав. Доступа к таблицам он не
-- даёт: в Supabase гранты на таблицы выданы поимённо anon / authenticated /
-- service_role, а не PUBLIC.
grant usage on schema public to ai_reader;

/*
 * pg_net роли-исполнителю не нужен и опасен: net.http_delete(...) вызывается
 * внутри SELECT, проходит любые проверки «это чтение» и ставит в очередь
 * исходящий запрос — то есть выгружает данные на чужой адрес. USAGE на схему
 * net выдан PUBLIC, поэтому отзываем у PUBLIC и возвращаем поимённо тем, у кого
 * он был. ai_reader в этот список не входит.
 */
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'net') then
    begin
      execute 'revoke usage on schema net from public';
      execute 'grant usage on schema net to postgres, anon, authenticated, service_role';
      if exists (select 1 from pg_roles where rolname = 'supabase_functions_admin') then
        execute 'grant usage on schema net to supabase_functions_admin';
      end if;
    exception when others then
      -- Схемой net владеет supabase_admin, а миграция идёт от postgres: и
      -- REVOKE (снимает только свои гранты), и GRANT здесь могут не сработать.
      -- Ронять из-за этого ВСЮ миграцию нельзя — без неё не будет ни схемы ai,
      -- ни роли-исполнителя. Настоящая защита от pg_net — в отсутствии у
      -- ai_reader прав на его функции и в текстовом фильтре run_query;
      -- окончательно это разбирает миграция 111.
      raise notice 'net: права схемы принадлежат платформе, пропускаем (см. 111)';
    end;
  end if;
end $$;

/*
 * Проверка доступа к модулю. Бросает исключение, а НЕ возвращает false.
 *
 * Разница принципиальная. Ноль строк превращается в ответ «полисов нет», и
 * человек принимает решение по картине, которой не существует. Исключение
 * доходит до ассистента как «раздел закрыт», и он говорит это прямо.
 * Тихий отказ здесь — то же семейство ошибок, что перечислено в AGENTS.md.
 */
create or replace function ai.require_module(p_module text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
begin
  v_org := nullif(current_setting('kepwise.ai_org', true), '')::uuid;
  -- Витрину дёрнули мимо исполнителя: организация не задана, читать нечего.
  if v_org is null then
    raise exception 'ai_org_not_set' using errcode = '42501';
  end if;
  if not public.current_user_has_module(v_org, p_module) then
    raise exception 'module_forbidden:%', p_module using errcode = '42501';
  end if;
  return true;
end;
$$;

grant execute on function ai.require_module(text) to ai_reader, authenticated;

/*
 * Организация для витрины — и проверка прав в ОДНОМ вызове.
 *
 * Так пришлось сделать после находки проверяющего: раздельные ai.org() в
 * фильтре и ai.require_module() в условии вычислялись с РАЗНЫМИ снимками
 * настройки. Запрос вида
 *   select … from ai.vehicles
 *   where (select set_config('kepwise.ai_org', '<чужая>', true)) is not null
 * проходил проверку по своей организации, а строки читал из чужой. Владелец
 * одной фирмы так вытащил кадровые данные другой.
 *
 * Здесь подменить нечего: значение, по которому фильтруются строки, — это
 * ровно то значение, которое только что проверено на членство и на модуль.
 * Когда бы функция ни выполнилась, до подмены или после, ответ остаётся
 * согласованным: либо своя организация, либо исключение.
 */
create or replace function ai.require_org(p_module text)
returns uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
begin
  v_org := nullif(current_setting('kepwise.ai_org', true), '')::uuid;
  if v_org is null then
    raise exception 'ai_org_not_set' using errcode = '42501';
  end if;
  if not public.current_user_is_active_member(v_org) then
    raise exception 'not_a_member' using errcode = '42501';
  end if;
  if not public.current_user_has_module(v_org, p_module) then
    raise exception 'module_forbidden:%', p_module using errcode = '42501';
  end if;
  return v_org;
end;
$$;

grant execute on function ai.require_org(text) to ai_reader, authenticated;
grant execute on function public.current_user_is_active_member(uuid) to ai_reader;
grant execute on function public.current_user_has_module(uuid, text) to ai_reader;

/*
 * Исполнитель. Принимает готовый SELECT от модели и возвращает строки как jsonb.
 *
 * p_org — аргумент, но НЕ право: первым делом проверяется членство вызывающего.
 * Подставить чужую организацию нельзя, аргумент лишь выбирает, какую из своих
 * читать. Даже если бы проверку обошли, витрина всё равно спросит
 * current_user_has_module про настоящего пользователя: auth.uid() читает JWT, а
 * не роль, и смена владельца функции на него не влияет.
 *
 * Проверки текста запроса здесь — второй слой, дублирующий шлюз в TypeScript
 * (src/lib/assistant/sql-guard.ts). Дубль сознательный: RPC зовут и мимо
 * приложения.
 */
create or replace function ai.run_query(p_sql text, p_org uuid, p_limit int default 200)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ai, public, pg_temp
as $$
declare
  v_sql text;
  v_out jsonb;
begin
  if not public.current_user_is_active_member(p_org) then
    raise exception 'not_a_member' using errcode = '42501';
  end if;

  -- Хвостовая точка с запятой у модели допустима, но ломает обёртку подзапросом.
  v_sql := regexp_replace(coalesce(p_sql, ''), '\s*;\s*$', '');

  if v_sql !~* '^\s*(select|with)\s' then
    raise exception 'not_select' using errcode = '42501';
  end if;
  if v_sql ~ ';' then
    raise exception 'multiple_statements' using errcode = '42501';
  end if;
  if length(v_sql) > 4000 then
    raise exception 'too_long' using errcode = '42501';
  end if;

  /*
   * Запретный список. Раньше здесь было только три проверки выше, а остальное
   * жило в TypeScript — и проверяющий показал, чем это кончается: обёртка
   * выдана authenticated и доступна через REST напрямую, мимо приложения.
   * Значит база обязана проверять то же самое, а не полагаться на шлюз.
   *
   * Ключевые пункты, каждый закрывает воспроизведённую атаку:
   *   set_config / set — подмена организации внутри запроса;
   *   net. / http_     — постановка исходящего запроса через pg_net, то есть
   *                      выгрузка данных на чужой адрес прямо из SELECT;
   *   pg_ / information_schema — чтение служебных каталогов;
   *   into / copy / table — формы, которыми пишут или обходят разбор отношений.
   */
  if v_sql ~* '(set_config|\mset\M|\minto\M|\mcopy\M|\mcall\M|\mdo\M|\mtable\M|\mmerge\M|\mtruncate\M|\mgrant\M|\mrevoke\M|\minsert\M|\mupdate\M|\mdelete\M|\mdrop\M|\malter\M|\mcreate\M|pg_|information_schema|dblink|net\.|http_|\\)' then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;

  -- Белый список схем: единственное, что можно читать, — витрины ai.
  -- Точка после любого другого имени схемы означает попытку выйти за них.
  if v_sql ~* '\m(?!ai\M)[a-z_][a-z0-9_]*\s*\.\s*[a-z_]' and v_sql !~* '^\s*(select|with)[^.]*$' then
    -- Ищем квалифицированные имена и проверяем, что все они из схемы ai.
    if exists (
      select 1
      from regexp_matches(lower(v_sql), '([a-z_][a-z0-9_]*)\s*\.\s*[a-z_]', 'g') as m(parts)
      where m.parts[1] <> 'ai'
    ) then
      raise exception 'unknown_relation' using errcode = '42501';
    end if;
  end if;

  perform set_config('kepwise.ai_org', p_org::text, true);
  -- Тяжёлый разрез не должен занимать общую базу дольше, чем человек готов ждать.
  perform set_config('statement_timeout', '4s', true);

  execute format(
    'select coalesce(jsonb_agg(t), ''[]''::jsonb) from (select * from (%s) q limit %s) t',
    v_sql,
    greatest(1, least(coalesce(p_limit, 200), 1000))
  ) into v_out;

  return v_out;
end;
$$;

-- Владелец — ai_reader: именно его правами исполняется тело.
alter function ai.run_query(text, uuid, int) owner to ai_reader;
revoke all on function ai.run_query(text, uuid, int) from public;
grant execute on function ai.run_query(text, uuid, int) to authenticated;

/*
 * Обёртка в public — только чтобы функцию видел PostgREST: он ходит в схемы из
 * своей настройки, а туда добавлена лишь public. Своих прав не добавляет.
 */
create or replace function public.ai_run_query(p_sql text, p_org uuid, p_limit int default 200)
returns jsonb
language sql
volatile
set search_path = ai, public, pg_temp
as $$
  select ai.run_query(p_sql, p_org, p_limit);
$$;

revoke all on function public.ai_run_query(text, uuid, int) from public;
grant execute on function public.ai_run_query(text, uuid, int) to authenticated;

/*
 * Журнал запросов. Нужен для трёх вещей: разобрать инцидент («откуда он взял
 * эту цифру»), увидеть, какие вопросы люди задают на самом деле, и понять по
 * факту, какие из сорока старых инструментов больше не вызываются.
 *
 * Только на добавление, как остальная история в проекте.
 */
create table if not exists public.ai_query_log (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  -- Зачем модель делала запрос: её собственное объяснение, одной строкой.
  purpose text not null default '',
  sql text not null,
  row_count integer,
  duration_ms integer,
  error text,
  created_at timestamptz not null default now()
);

create index if not exists ai_query_log_org_idx
  on public.ai_query_log (organization_id, created_at desc);

alter table public.ai_query_log enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'ai_query_log' and policyname = 'ai_query_log read'
  ) then
    create policy "ai_query_log read" on public.ai_query_log
      for select to authenticated
      using (public.current_user_is_active_member(organization_id));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'ai_query_log' and policyname = 'ai_query_log insert'
  ) then
    create policy "ai_query_log insert" on public.ai_query_log
      for insert to authenticated
      with check (public.current_user_is_active_member(organization_id));
  end if;
end $$;

-- Второй слой к append-only: политик на update/delete нет, но и права отзываем.
-- TRUNCATE тоже: RLS на него НЕ действует, и без отзыва любой вошедший стирал
-- бы весь журнал по всем организациям одной командой (находка проверяющего).
revoke update, delete, truncate on public.ai_query_log from authenticated;

comment on schema ai is
  'Витрины ассистента. Читают public в обход RLS (владелец postgres), поэтому WHERE внутри витрины — граница безопасности: организация + ai.require_module.';
comment on function ai.run_query(text, uuid, int) is
  'Исполняет SELECT ассистента правами владельца — роли ai_reader, у которой нет прав на public. p_org — не право, а выбор своей организации.';

commit;
