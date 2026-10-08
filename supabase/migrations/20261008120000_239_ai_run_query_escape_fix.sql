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
--  1. Фильтр отклоняет юникод-экранирование (`U&`, `UESCAPE`), функции,
--     которые выполняют SQL из СТРОКИ (`query_to_xml` и семейство `*_to_xml`,
--     `ts_stat`, `ts_rewrite`: внутри строки `'se' || 't_config(…)'` текстовый
--     фильтр бессилен), большие объекты (`lo_*`), чтение настроек
--     (`current_setting` — иначе запрос читал `app.settings.jwt_secret`, если он
--     задан в базе) и комментарии SQL, блочные и строчные (`net` + пустой блочный
--     комментарий + `.wake()` проходил и мимо
--     `net\.`, и мимо проверки схем `qualified_names_ok`).
--  2. Пост-условие: ЯВНЫЙ список настроек прав (`request.jwt.*`, все флаги
--     `kepwise.*`, которые читает база) и `current_user`/`session_user` до
--     выполнения и сверка после. Изменилось — исключение
--     `query_changed_settings`; транзакция откатывается вместе с любыми
--     `set_config`, в том числе уровня сессии, и ответ не уходит. Список явный,
--     потому что `pg_settings` пользовательских переменных не показывает
--     (первая редакция 239 сверяла его и не видела ничего — финальная проверка
--     08.10). Новый флаг `kepwise.*` в базе — добавь его в `v_watch` ниже.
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
--     (select prosrc like '%uescape%' and prosrc like '%current_setting%' and prosrc like '%v_watch%'
--        from pg_proc where oid = 'ai.run_query(text,uuid,integer)'::regprocedure) as fix_239,
--     has_function_privilege('authenticated', 'ai.run_query(text,uuid,integer)', 'execute') as auth_exec,
--     has_function_privilege('anon', 'ai.run_query(text,uuid,integer)', 'execute')          as anon_exec;
--   -- ожидаем: ai_reader | t | t | f
--   -- поведение (под любым вошедшим, через приложение или SQL Editor с подменой роли):
--   -- select ai_run_query($q$select current_setting('app.settings.jwt_secret', true) s$q$, '<org>', 1)
--   -- → ошибка forbidden_keyword, а не значение.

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
  -- 239: настройки, на которых держатся права и стражи. Новый флаг — сюда.
  v_watch constant text[] := array[
    'request.jwt.claims', 'request.jwt.claim', 'request.jwt.claim.sub', 'request.jwt.claim.role',
    'request.jwt.claim.aal', 'role',
    'kepwise.ai_org', 'kepwise.chat_erase', 'kepwise.chat_events_purge', 'kepwise.company_transfer',
    'kepwise.fuel_station_merge', 'kepwise.inventory_count_id', 'kepwise.inventory_move_into_count',
    'kepwise.inventory_restore', 'kepwise.inventory_rpc', 'kepwise.invoice_rollback', 'kepwise.move',
    'kepwise.org_delete', 'kepwise.pay_erase', 'kepwise.renumber', 'kepwise.sick_leave_delete',
    'kepwise.worktime_purge'
  ];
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

  -- 239: шаблоны `\*\/` и `-{2}` записаны так нарочно: SQL Editor Supabase режет
  -- строку по двойному дефису и концу блочного комментария даже внутри кавычек, и
  -- функция приходила в облако битой.
  -- 239: юникод-экранирование имён и строк (`U&"…"`, `U&'…'`, `UESCAPE`) прячет
  -- от фильтра любое слово; функции, исполняющие SQL из строки, прячут его в
  -- конкатенации; большие объекты читают файлы сервера.
  if v_probe ~* '(\mu&|uescape|_to_xml|to_xmlschema|\mts_stat\M|\mts_rewrite\M|\mlo_|current_setting|/\*|\*\/|-{2})' then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;

  if not ai.qualified_names_ok(v_sql) then
    raise exception 'unknown_relation' using errcode = '42501';
  end if;

  perform set_config('kepwise.ai_org', p_org::text, true);
  -- Тяжёлый разрез не должен занимать общую базу дольше, чем человек готов ждать.
  perform set_config('statement_timeout', '4s', true);

  -- 239: снимок настроек, которыми держатся права (кто я, фирма запроса, флаги
  -- стражей), — до выполнения; сверка — после. `current_setting(…, true)` не
  -- создаёт незаданную переменную, ложных срабатываний нет.
  select current_user || '|' || session_user || '|' ||
         string_agg(w || '=' || coalesce(current_setting(w, true), '<unset>'), ';' order by w)
    into v_before
    from unnest(v_watch) as w;

  execute format(
    'select coalesce(jsonb_agg(t), ''[]''::jsonb) from (select * from (%s) q limit %s) t',
    v_sql,
    greatest(1, least(coalesce(p_limit, 200), 1000))
  ) into v_out;

  select current_user || '|' || session_user || '|' ||
         string_agg(w || '=' || coalesce(current_setting(w, true), '<unset>'), ';' order by w)
    into v_after
    from unnest(v_watch) as w;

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
