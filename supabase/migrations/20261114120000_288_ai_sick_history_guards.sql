-- supabase/migrations/20261114120000_288_ai_sick_history_guards.sql
-- 288. Ассистент: прошлые больничные для права «Персонал», три замка на запрос к витринам,
--      удаление журнала ai_feedback.
--
-- Зачем. Три решения владельца от 13.11.2026 (docs/OPEN.md, строки 72, 73, 74).
--
-- 1) Строка 72. Ассистент отвечает и по прошлым больничным («кто за год не брал больничный»).
--    До сих пор витрина ai.absences отдавала только идущие и будущие (ст. 9 DSGVO, 216).
--    Решение: прошлые видит только тот, у кого право «Персонал» (hr) — владелец и админ фирмы
--    тоже, как везде в слое ai; только даты и число дней, без причины, заметки и скана;
--    глубина — текущий и прошлый календарный год по часовому поясу фирмы (больничный входит,
--    если кончился не раньше 1 января прошлого года); аккаунт платформы больничных не видит
--    вовсе, как и раньше. Идущие и будущие по-прежнему видит каждый, кому открыта витрина
--    (право scheduling) — на них стоит планирование.
--    Отвергнуто: открыть историю всем с правом scheduling — в приложении её читают hr,
--    scheduling и fleet, но ассистент отдаёт её списком по всей фирме за один вопрос, и
--    владелец ограничил это кадровиками.
--
-- 2) Строка 73. Запрос к витринам, вызванный напрямую через API:
--    (а) не проверял выключатель ИИ фирмы и запрет ИИ человеку — это делало только
--        приложение; теперь ai.ai_allowed() внутри ai.run_query;
--    (б) мог занять базу тяжёлым запросом: внутренний предел 4 с не действовал (set_config
--        внутри функции не перевзводит таймер идущего оператора), держал только общий
--        предел роли (8 с). Теперь предел 4 с стоит настройкой обёртки public.ai_run_query:
--        PostgREST переносит настройки функции в транзакцию до вызова (db-hoisted-tx-settings,
--        statement_timeout в списке по умолчанию). Это и есть общая защита — от любого
--        тяжёлого запроса, включая перекрёстное соединение вью с самой собой.
--        Вдобавок отклоняются generate_series, generate_subscripts и recursive: самый
--        дешёвый способ одним оператором сделать миллиарды строк из ничего. Список не
--        исчерпывающий и не должен им быть (unnest большого массива, разбиение длинной
--        строки остаются) — их держит предел времени.
--    Ассистент генераторами не пользуется (каталог витрин и подсказка их не называют),
--    возможностей он не теряет. Госномер в ai.fuel_fills не трогаем (решение владельца).
--
-- 3) Строка 74. Журнал ai_feedback («что предложил ИИ по фото и что выбрал человек», 054)
--    убран совсем: распознаванием пользуются мало, улучшать его по журналу незачем. Код
--    записи снят в v0.123.0, читателей у таблицы не было. Это не учётная история (HGB) —
--    обучающий материал; фото в актах и сами акты не затрагиваются.
--
-- Тело ai.run_query — из 279 дословно, изменены четыре места, каждое помечено «288».
-- Сторож src/lib/qa/ai-run-query-escape.test.ts сверяет, что замки 239 и 249 пережили
-- пересоздание. Права на функции и витрину не меняются; новый помощник выдан ai_reader и
-- authenticated, как остальные (111).

begin;

-- ── 1. Помощник: ИИ разрешён фирмой и не запрещён человеку ────────────────
-- Зеркало приложения: aiOrgEnabled (src/lib/ai/client.ts) и hasAiAccess
-- (src/lib/auth/session.ts). У ключа module_access.ai обратная семантика: 'none'
-- запрещает, отсутствие ключа разрешает; владельцу и админу фирмы ИИ открыт всегда.
-- Локация (депо) следует за головной компанией: выключено у любой из двух — выключено.
-- Головная не прочиталась — считаем выключенным, как в приложении: обещание фирме важнее.
create or replace function ai.ai_allowed(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    coalesce((
      select o.ai_enabled and (o.parent_id is null or coalesce(h.ai_enabled, false))
        from public.organizations o
        left join public.organizations h on h.id = o.parent_id
       where o.id = p_org
    ), false)
    and exists (
      select 1
        from public.organization_members m
       where m.organization_id = p_org
         and m.user_id = public.verified_uid()
         and m.is_active
         and (
           m.is_owner
           or (m.module_access ->> 'admin') = 'edit'
           or coalesce(m.module_access ->> 'ai', '') <> 'none'
         )
    );
$$;

revoke all on function ai.ai_allowed(uuid) from public, anon;
grant execute on function ai.ai_allowed(uuid) to ai_reader, authenticated;

comment on function ai.ai_allowed(uuid) is
  '288: ИИ включён у фирмы (и у её головной компании) и не запрещён этому человеку (module_access.ai <> none; владелец и админ — всегда).';


-- ── 2. Витрина ai.absences: прошлые больничные для права «Персонал» ──────────
-- Тело — из 285, изменена только ветка sick. Колонки и их порядок прежние.
-- `(select ai.can('hr'))` — подзапросом, чтобы право считалось один раз на запрос, а не
-- на каждую строку.
create or replace view ai.absences with (security_barrier = true) as
select
  e.full_name as employee,
  e.job_role,
  a.kind,
  a.starts_on,
  a.ends_on,
  a.days,
  a.status,
  a.year
from public.employees e
left join lateral (
  select 'vacation'::text as kind, l.starts_on, l.ends_on,
         public.workdays_between(l.starts_on, l.ends_on) as days, l.status::text,
         extract(year from l.starts_on)::int as year
  from public.leaves l
  where l.employee_id = e.id and l.leave_type = 'vacation'
  union all
  select 'unpaid'::text, l.starts_on, l.ends_on,
         public.workdays_between(l.starts_on, l.ends_on), l.status::text,
         extract(year from l.starts_on)::int
  from public.leaves l
  where l.employee_id = e.id and l.leave_type = 'unpaid'
  union all
  select 'parental'::text, l.starts_on, l.ends_on,
         public.workdays_between(l.starts_on, l.ends_on), l.status::text,
         extract(year from l.starts_on)::int
  from public.leaves l
  where l.employee_id = e.id and l.leave_type = 'parental'
  union all
  select 'other'::text, l.starts_on, l.ends_on,
         public.workdays_between(l.starts_on, l.ends_on), l.status::text,
         extract(year from l.starts_on)::int
  from public.leaves l
  where l.employee_id = e.id and l.leave_type not in ('vacation', 'unpaid', 'parental')
  union all
  select 'sick'::text, s.starts_on, s.ends_on,
         case when s.starts_on > ai.org_today() and s.ends_on is null then null
              else coalesce(s.ends_on, ai.org_today()) - s.starts_on + 1 end, 'approved'::text,
         extract(year from s.starts_on)::int
  from public.sick_leaves s
  where s.employee_id = e.id
    and not public.is_platform_admin()
    and (
      -- идущие и будущие — каждому, кому открыта витрина (как было)
      coalesce(s.ends_on, ai.org_today()) >= ai.org_today()
      -- прошлые — только праву «Персонал», текущий и прошлый календарный год
      or (
        (select ai.can('hr'))
        and s.ends_on >= make_date(extract(year from ai.org_today())::int - 1, 1, 1)
      )
    )
) a on true
where e.organization_id = ai.require_org('scheduling')
  and e.archived_at is null;


-- ── 3. ai.run_query: выключатель ИИ, генераторы строк, рекурсия ───────────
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
  v_state text;
  v_msg text;
  v_exec text;
  v_words text;
  v_fn_re text;
  -- 249: помощники слоя ai — в запросе человека их имён с вызовом быть не должно.
  v_helpers constant text[] := array[
    'require_org', 'member_of', 'member_has_module', 'can', 'can_see_employee', 'can_see_vehicle',
    'org_today', 'qualified_names_ok', 'run_query', 'ai_allowed'
  ];
  -- 249: модули, на которые вью ai.* зовут ai.require_org, — только их отказ уходит дословно.
  v_modules constant text[] := array[
    'claims', 'compliance', 'fleet', 'fuel', 'hr', 'incidents', 'inspection', 'insurance',
    'maintenance', 'marktzugang', 'scheduling'
  ];
  -- 239: настройки, на которых держатся права и стражи. Новый флаг — сюда.
  v_watch constant text[] := array[
    'request.jwt.claims', 'request.jwt.claim', 'request.jwt.claim.sub', 'request.jwt.claim.role',
    'request.jwt.claim.aal', 'role',
    'kepwise.ai_org', 'kepwise.chat_erase', 'kepwise.chat_events_purge', 'kepwise.company_transfer',
    'kepwise.fuel_station_merge', 'kepwise.import_rollback', 'kepwise.inventory_count_id', 'kepwise.inventory_move_into_count',
    'kepwise.inventory_restore', 'kepwise.inventory_rpc', 'kepwise.invoice_rollback', 'kepwise.move',
    'kepwise.org_delete', 'kepwise.pay_erase', 'kepwise.renumber', 'kepwise.repair_rpc', 'kepwise.sick_leave_delete',
    'kepwise.lot_backfill', 'kepwise.purchase_replace', 'kepwise.vehicle_assign', 'kepwise.worktime_purge'
  ];
begin
  if not ai.member_of(p_org) then
    raise exception 'not_a_member' using errcode = '42501';
  end if;
  -- 288. Выключатель ИИ фирмы (organizations.ai_enabled, своя галочка и головной компании)
  -- и запрет ИИ человеку (module_access.ai = 'none') до сих пор проверяло только приложение.
  -- Функция выдана каждому вошедшему и зовётся напрямую через API — проверка обязана
  -- стоять и здесь.
  if not ai.ai_allowed(p_org) then
    raise exception 'ai_disabled' using errcode = '42501';
  end if;

  -- Хвостовая точка с запятой у модели допустима, но ломает обёртку подзапросом.
  v_sql := regexp_replace(coalesce(p_sql, ''), '\s*;\s*$', '');
  -- Текст для проверок: без кавычек, иначе `"net".wake()` проходит мимо всего.
  v_probe := replace(v_sql, '"', '');

  -- 249 (раунд 5). Правила ниже с `\m` считают по тексту БЕЗ кавычек, а лексер видит
  -- `where"require_org"(…)` двумя токенами: склеенное с ключевым словом имя в кавычках
  -- (`where"require_org"` → `whererequire_org`) теряло границу слова и проходило мимо
  -- запрета. Двойные кавычки в запросе к вью ai.* не нужны вовсе: все колонки каталога
  -- (src/lib/assistant/datasets.ts) — строчные snake_case, псевдонимы тоже. Поэтому любая
  -- двойная кавычка — отказ: это снимает склейку как класс и делает второй проход (v_words)
  -- вторым слоем, а не единственным. Доллар тоже запрещаем: `$tag$…$tag$` прячет строку от
  -- фильтра, а `$1` исполнению всё равно не с чем связать.
  if position('"' in v_sql) > 0 or position('$' in v_sql) > 0 then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;
  -- Второй слой: все правила с границей слова — и по v_probe, и по v_words (кавычки →
  -- пробел). После запрета кавычек выше они совпадают, но страхуют на случай, если запрет
  -- однажды ослабят.
  v_words := replace(v_sql, '"', ' ');

  if v_probe !~* '^\s*(select|with)\s' then
    raise exception 'not_select' using errcode = '42501';
  end if;
  if v_probe ~ ';' then
    raise exception 'multiple_statements' using errcode = '42501';
  end if;
  if length(v_sql) > 4000 then
    raise exception 'too_long' using errcode = '42501';
  end if;

  if v_probe ~* '(set_config|\mset\M|\minto\M|\mcopy\M|\mcall\M|\mdo\M|\mtable\M|\mmerge\M|\mtruncate\M|\mgrant\M|\mrevoke\M|\minsert\M|\mupdate\M|\mdelete\M|\mdrop\M|\malter\M|\mcreate\M|pg_|information_schema|dblink|net\.|http_|\\)'
     or v_words ~* '(set_config|\mset\M|\minto\M|\mcopy\M|\mcall\M|\mdo\M|\mtable\M|\mmerge\M|\mtruncate\M|\mgrant\M|\mrevoke\M|\minsert\M|\mupdate\M|\mdelete\M|\mdrop\M|\malter\M|\mcreate\M|pg_|information_schema|dblink|net\.|http_|\\)' then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;

  -- 239: шаблоны `\*\/` и `-{2}` записаны так нарочно: SQL Editor Supabase режет
  -- строку по двойному дефису и концу блочного комментария даже внутри кавычек, и
  -- функция приходила в облако битой.
  -- 239: юникод-экранирование имён и строк (`U&"…"`, `U&'…'`, `UESCAPE`) прячет
  -- от фильтра любое слово; функции, исполняющие SQL из строки, прячут его в
  -- конкатенации; большие объекты читают файлы сервера.
  if v_probe ~* '(\mu&|uescape|_to_xml|to_xmlschema|\mts_stat\M|\mts_rewrite\M|\mlo_|current_setting|/\*|\*\/|-{2})'
     or v_words ~* '(\mu&|uescape|_to_xml|to_xmlschema|\mts_stat\M|\mts_rewrite\M|\mlo_|current_setting|/\*|\*\/|-{2})' then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;

  -- 288. Генераторы строк и рекурсия. Витрины отдают столько строк, сколько у фирмы данных,
  -- а generate_series и рекурсивный CTE делают их сколько угодно из ничего: запрос на
  -- миллиарды строк занимает базу до тайм-аута и пишет временные файлы на диск. Ассистенту
  -- они не нужны: календарь месяцев собирается из самих данных (group by date_trunc).
  -- Список не исчерпывающий: общий предел — время (настройка обёртки, см. шапку 288).
  if v_probe ~* '(generate_series|generate_subscripts|\mrecursive\M)'
     or v_words ~* '(generate_series|generate_subscripts|\mrecursive\M)' then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;

  -- 249: запрос человека не вызывает НАШИХ функций — ни слоя ai, ни public. Из схемы ai
  -- ему положено одно: вью в FROM. Иначе функция с отказом, в текст которого попадает её
  -- аргумент, становится каналом: `ai.require_org(<закодированное значение строки>)` даёт
  -- 'module_forbidden:<значение>', а этот отказ уходит наружу дословно. Вызывать их можно и
  -- без схемы (search_path этой функции — ai, public), и через CTE с именем схемы
  -- (`with public as (…) select public.f()` проходит ai.qualified_names_ok), поэтому
  -- правил три, все по тексту без учёта регистра и пробелов и по ОБОИМ текстам (v_probe —
  -- кавычки вырезаны; v_words — кавычки заменены пробелом), а любая двойная кавычка уже
  -- отклонена выше; комментарии и юникод-экранирование — тоже:
  --   1) вызов с префиксом ai: `ai . имя (`;
  --   2) имена помощников слоя — списком в v_helpers (его сверяет сторож
  --      src/lib/qa/ai-run-query-escape.test.ts: пересоздание функции их не потеряет);
  --   3) имя ЛЮБОЙ функции схем ai и public по каталогу — новая функция закрыта сразу,
  --      без правки списка. Встроенные функции (count, sum, lower, to_char …) живут в
  --      другой схеме каталога и под правило не попадают.
  if v_probe ~* '\mai\s*\.\s*[a-z_0-9]+\s*\(' or v_words ~* '\mai\s*\.\s*[a-z_0-9]+\s*\(' then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;
  if v_probe ~* ('\m(' || array_to_string(v_helpers, '|') || ')\s*\(')
     or v_words ~* ('\m(' || array_to_string(v_helpers, '|') || ')\s*\(') then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;
  -- Имя любой функции схем ai и public — одной альтернацией из каталога (дешевле, чем
  -- regexp на имя; ~426 имён в один проход вместо 426 проходов), по обоим текстам.
  v_fn_re := (
    select '\m(' || string_agg(p.proname, '|') || ')\s*\('
      from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('ai', 'public') and p.proname ~ '^[a-z_0-9]+$'
  );
  if v_fn_re is not null and (v_probe ~* v_fn_re or v_words ~* v_fn_re) then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;

  if not ai.qualified_names_ok(v_sql) then
    raise exception 'unknown_relation' using errcode = '42501';
  end if;

  perform set_config('kepwise.ai_org', p_org::text, true);
  -- Тяжёлый разрез не должен занимать общую базу дольше, чем человек готов ждать.
  -- 288: эта строка на ИДУЩИЙ оператор не действует — таймер тайм-аута взводится при его
  -- старте, до входа в функцию. Рабочий предел стоит настройкой обёртки
  -- public.ai_run_query (см. ниже): PostgREST переносит её в транзакцию до вызова.
  -- Строка оставлена для вызовов мимо API (скрипты, следующий оператор той же транзакции).
  perform set_config('statement_timeout', '4s', true);

  -- 239: снимок настроек, которыми держатся права (кто я, фирма запроса, флаги
  -- стражей), — до выполнения; сверка — после. `current_setting(…, true)` не
  -- создаёт незаданную переменную, ложных срабатываний нет.
  select current_user || '|' || session_user || '|' ||
         string_agg(w || '=' || coalesce(current_setting(w, true), '<unset>'), ';' order by w)
    into v_before
    from unnest(v_watch) as w;

  -- 249. Две фазы. Ошибка, поднятая ПОКА ЧИТАЮТСЯ СТРОКИ, может нести значение строки в
  -- своём тексте — и не только класс 22: `plate::regclass` даёт 42P01 «relation "<значение>"
  -- does not exist», так же regtype / regproc / regrole (42704), домены (23514), переполнение
  -- (54000). У вью без security_barrier условие из запроса доходит и до строк чужой фирмы,
  -- а функция выдана каждому вошедшему и зовётся напрямую через API.
  v_exec := format(
    'select coalesce(jsonb_agg(t), ''[]''::jsonb) from (select * from (%s) q limit %s) t',
    v_sql,
    greatest(1, least(coalesce(p_limit, 200), 1000))
  );

  -- Фаза 1 — только разбор. PREPARE проводит запрос через разбор, анализ и переписывание
  -- вью и НЕ планирует и не исполняет его: строк не читает, функций не вызывает. Ошибки
  -- отсюда — синтаксис, неизвестная колонка или вью, несовпадение типов, плохой ЛИТЕРАЛ
  -- (`'abc'::int`: входная функция типа вызывается на тексте самого запроса) — называют
  -- только текст запроса и имена из каталога. Они нужны модели дословно, чтобы поправить
  -- запрос, и уходят наружу как есть.
  -- Почему не EXPLAIN: планировщик исполняет код. Он вычисляет stable-функции ради оценки
  -- (ai.require_org сработал бы уже там) и, главное, применяет оператор условия к образцам
  -- значений из pg_statistic — то есть к настоящим значениям строк, в том числе чужой
  -- фирмы; оператор, упавший на таком значении, вынес бы его в ошибке «фазы без строк»
  -- (проверено на копии: `explain … where t === 'x'` с оператором, который падает на
  -- значении, называет значение из статистики; PREPARE того же запроса проходит молча).
  -- Запрос сюда доходит одним оператором select | with (проверки выше), так что PREPARE
  -- не исполняет ничего чужого; имя постоянное, оператор снимается сразу же. Подготовленный
  -- оператор живёт вне транзакции, поэтому остаток от оборванного вызова убираем заранее.
  if exists (select 1 from pg_catalog.pg_prepared_statements s where s.name = 'kepwise_ai_probe') then
    execute 'deallocate kepwise_ai_probe';
  end if;
  execute 'prepare kepwise_ai_probe as ' || v_exec;
  execute 'deallocate kepwise_ai_probe';

  -- Фаза 2 — исполнение. Любая ошибка отсюда (планирование и чтение строк) уходит наружу
  -- с тем же SQLSTATE и постоянным текстом без значения: 'ai_data_error' для класса 22
  -- (приведение типа, переполнение, дата, деление на ноль), 'ai_query_failed' для
  -- остального. DETAIL, HINT и CONTEXT исходной ошибки не переносятся. Дословно проходят
  -- только отказы нашего же гейта — ai.require_org внутри вью: SQLSTATE 42501 и ровно
  -- 'ai_org_not_set', 'not_a_member' или 'module_forbidden:<ключ>' с ключом из ЗАКРЫТОГО
  -- списка v_modules. Шаблон «любые буквы после двоеточия» был бы каналом: require_org
  -- вписывает в отказ свой аргумент. Запрос человека вызвать её не может (правила выше),
  -- но список держит границу и без них. Определения ключей модулей в базе нет (они живут
  -- в jsonb organization_members.module_access и в src/types/database.ts), поэтому список
  -- здесь — единственное место: это модули, на которые вью ai.* зовут require_org. Новая
  -- вью на новом модуле — добавить ключ сюда, иначе её отказ выйдет как 'ai_query_failed'
  -- (закрыто по умолчанию).
  -- SQLSTATE исходной ошибки сохраняется намеренно: по подклассу 22 ассистент подсказывает
  -- модели, что не так (плохая дата, деление на ноль, переполнение). Цена названа в шапке.
  -- `when others` не ловит отмену запроса: тайм-аут (57014, «canceling statement due to
  -- statement timeout») выходит как был. Блок — подтранзакция: настройки выше
  -- (kepwise.ai_org, statement_timeout) поставлены до неё и остаются; что запрос успел
  -- изменить, откатывается вместе с ней, и функция выходит ошибкой, как и раньше.
  begin
    execute v_exec into v_out;
  exception
    when others then
      get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
      if v_state = '42501'
         and (v_msg in ('ai_org_not_set', 'not_a_member')
              or (left(v_msg, 17) = 'module_forbidden:' and substr(v_msg, 18) = any (v_modules))) then
        raise exception '%', v_msg using errcode = '42501';
      end if;
      if left(v_state, 2) = '22' then
        raise exception 'ai_data_error' using errcode = v_state;
      end if;
      raise exception 'ai_query_failed' using errcode = v_state;
  end;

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

revoke all on function ai.run_query(text, uuid, int) from public, anon, authenticated;
grant execute on function ai.run_query(text, uuid, int) to authenticated;


-- ── 4. Рабочий предел времени: настройка обёртки ──────────────────────────
-- PostgREST читает настройки вызываемой функции и ставит их на транзакцию ДО вызова,
-- поэтому таймер оператора взводится уже с 4 с. Обёртка зовётся только через API
-- (приложение: src/lib/assistant/execute.ts).
alter function public.ai_run_query(text, uuid, int) set statement_timeout = '4s';


-- ── 5. Журнал ai_feedback убран ───────────────────────────────────────────
-- Политики (060, 116) и страж смены фирмы (194) уходят вместе с таблицей.
drop table if exists public.ai_feedback;

commit;
