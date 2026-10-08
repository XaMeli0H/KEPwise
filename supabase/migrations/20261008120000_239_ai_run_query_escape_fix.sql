-- 239. Срочный фикс: запрос ассистента обходил фильтр через экранированные имена.
--
-- Что было. `ai.run_query` (104/111/112) выполняет SELECT, который пишет модель,
-- правами роли `ai_reader` и отсекает опасное текстовым фильтром: `set_config`,
-- `pg_`, обратный слэш и т. п. Фильтр смотрел на текст запроса, а Postgres
-- понимает имена в юникод-экранировании: `U&"!0073et_config" UESCAPE '!'` — это
-- `set_config`, а в тексте этого слова нет. Найдено финальным ревью ветки
-- «Связанные фирмы» 08.10 и подтверждено на локальной базе: запрос проходит
-- фильтр и выполняется. Через `set_config('request.jwt.claims', …)` внутри
-- запроса подменялось «кто я» (`verified_uid()`), и витрины `ai.*` отдавали
-- данные чужой фирмы — любому вошедшему, в том числе через публичное демо.
-- Тем же путём включался флаг `kepwise.company_transfer` (238) уровня сессии,
-- который снимает стража «как мяч» у следующих запросов того же соединения.
-- Писать `ai_reader` не может (прав на таблицы нет), значит утечка — чтение.
--
-- Что делаем — два слоя:
--  1. Фильтр отклоняет юникод-экранирование (`U&`, `UESCAPE`) и функции,
--     которые выполняют SQL из СТРОКИ (`query_to_xml` и семейство `*_to_xml`,
--     `ts_stat`, `ts_rewrite`): внутри строки `'se' || 't_config(…)'` текстовый
--     фильтр бессилен. Большие объекты (`lo_*`) — туда же.
--  2. Пост-условие, не зависящее от фильтра: снимок всех настроек `request.*`,
--     `kepwise.*`, `role`, `search_path` ДО выполнения и сверка ПОСЛЕ. Изменилось
--     хоть что-то — исключение `query_changed_settings`; транзакция откатывается
--     вместе с любыми `set_config`, в том числе уровня сессии, и ответ не уходит.
--     Слой 2 ловит любую настройку, оставленную запросом после себя (в том
--     числе уровня сессии, которая иначе пережила бы запрос на соединении
--     PostgREST). Подмену «туда и обратно» внутри одного запроса он не видит —
--     её закрывает слой 1: без `set_config` настройку в SELECT не поменять.
--
-- Тело — из 112 дословно, добавлены проверки, помеченные «239». Сигнатура и
-- владелец (`ai_reader`) прежние, права прежние.
--
-- Проверка после применения (SQL Editor):
--   select
--     (select pg_get_userbyid(proowner) from pg_proc
--       where oid = 'ai.run_query(text,uuid,integer)'::regprocedure)      as owner_ai_reader,
--     (select prosrc like '%uescape%' and prosrc like '%query_changed_settings%'
--        from pg_proc where oid = 'ai.run_query(text,uuid,integer)'::regprocedure) as fix_239,
--     has_function_privilege('authenticated', 'ai.run_query(text,uuid,integer)', 'execute') as auth_exec,
--     has_function_privilege('anon', 'ai.run_query(text,uuid,integer)', 'execute')          as anon_exec;
--   -- ожидаем: ai_reader | t | t | f

begin;
set local lock_timeout = '5s';

create or replace function ai.run_query(p_sql text, p_org uuid, p_limit int default 200)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ai, public, pg_temp
as $$
declare
  v_sql text;
  v_probe text;
  v_out jsonb;
  v_before text;
  v_after text;
begin
  if not ai.member_of(p_org) then
    raise exception 'not_a_member' using errcode = '42501';
  end if;

  -- Хвостовая точка с запятой у модели допустима, но ломает обёртку подзапросом.
  v_sql := regexp_replace(coalesce(p_sql, ''), '\s*;\s*$', '');
  -- Текст для проверок: без кавычек, иначе `"net".wake()` проходит мимо всего.
  v_probe := replace(v_sql, '"', '');

  if v_probe !~* '^\s*(select|with)\s' then
    raise exception 'not_select' using errcode = '42501';
  end if;
  if v_probe ~ ';' then
    raise exception 'multiple_statements' using errcode = '42501';
  end if;
  if length(v_sql) > 4000 then
    raise exception 'too_long' using errcode = '42501';
  end if;

  if v_probe ~* '(set_config|\mset\M|\minto\M|\mcopy\M|\mcall\M|\mdo\M|\mtable\M|\mmerge\M|\mtruncate\M|\mgrant\M|\mrevoke\M|\minsert\M|\mupdate\M|\mdelete\M|\mdrop\M|\malter\M|\mcreate\M|pg_|information_schema|dblink|net\.|http_|\\)' then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;

  -- 239: юникод-экранирование имён и строк (`U&"…"`, `U&'…'`, `UESCAPE`) прячет
  -- от фильтра любое слово; функции, исполняющие SQL из строки, прячут его в
  -- конкатенации; большие объекты читают файлы сервера.
  if v_probe ~* '(\mu&|uescape|_to_xml|to_xmlschema|\mts_stat\M|\mts_rewrite\M|\mlo_)' then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;

  if not ai.qualified_names_ok(v_sql) then
    raise exception 'unknown_relation' using errcode = '42501';
  end if;

  perform set_config('kepwise.ai_org', p_org::text, true);
  -- Тяжёлый разрез не должен занимать общую базу дольше, чем человек готов ждать.
  perform set_config('statement_timeout', '4s', true);

  -- 239: снимок настроек, которыми держатся права (кто я, фирма запроса, флаги
  -- стражей), — до выполнения; сверка — после.
  select coalesce(string_agg(name || '=' || coalesce(setting, ''), ';' order by name), '')
    into v_before
    from pg_settings
   where name like 'request.%' or name like 'kepwise.%' or name in ('role', 'search_path', 'session_authorization');

  execute format(
    'select coalesce(jsonb_agg(t), ''[]''::jsonb) from (select * from (%s) q limit %s) t',
    v_sql,
    greatest(1, least(coalesce(p_limit, 200), 1000))
  ) into v_out;

  select coalesce(string_agg(name || '=' || coalesce(setting, ''), ';' order by name), '')
    into v_after
    from pg_settings
   where name like 'request.%' or name like 'kepwise.%' or name in ('role', 'search_path', 'session_authorization');

  if v_after is distinct from v_before then
    raise exception 'query_changed_settings' using errcode = '42501';
  end if;

  return v_out;
end;
$$;

alter function ai.run_query(text, uuid, int) owner to ai_reader;
revoke all on function ai.run_query(text, uuid, int) from public, anon, authenticated;
grant execute on function ai.run_query(text, uuid, int) to authenticated;

commit;
