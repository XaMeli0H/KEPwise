-- 275. Штрафы: перенос истории фирмы листом «Bußgeld» в импорте.
--
-- Спек: docs/superpowers/specs/2026-10-26-fines-import-design.md, § 4 и § 6.4.
--
-- Фирма приносит штрафы за годы, а не только по машинам, что сегодня в парке:
-- машину продали, фирма сменила название, письмо пришло на номер, которого у нас
-- уже нет. Поэтому штраф теперь может жить без vehicle_id — номер из письма
-- остаётся строкой (plate_text), и это единственная связь с машиной (решение 2).
-- Привязку к машине не придумываем: нет совпадения — нет связи, а не «похожая».
--
-- Что меняется:
--   1. fines.vehicle_id становится nullable; check требует машину ИЛИ номер из
--      письма — штраф «ни о чём» заводить нельзя (прогулка п. 1);
--   2. снимки письма: plate_text, driver_name, location — как написано в
--      документе. Водитель в карточке сотрудника может смениться или уйти, а
--      письмо осталось прежним; имя из файла хранится отдельно и не подставляется
--      в driver_id само (решение 3);
--   3. speed_excess_kmh и secondary_kind — вторичная причина и превышение скорости
--      из письма. secondary_kind не равен kind: иначе это одно и то же нарушение;
--   4. estimated_dates — ПОИМЁННО, какие из дат исхода выставлены приблизительно
--      (в файле нет точной даты оплаты — ставим дату письма и помечаем). Булевый
--      флаг на всю строку не годился: оплата точная, а пересылка угадана;
--   5. import_run_id — из какой загрузки пришла строка; нужен откату (решение 6);
--   6. import_runs.sheet знает 'fines', право на лист — правка модуля incidents;
--   7. fines_guard_delete пропускает удаление внутри import_rollback_fines;
--   8. import_rollback_fines — откат загрузки штрафов: строки, до которых никто не
--      дотронулся и у которых нет файлов, удаляются, остальные аннулируются
--      (voided_*), а не стираются — след правки обязан остаться (прогулка п. 2);
--   9. витрина ai.fines видит новые поля; прежние колонки на месте.
--
-- Защита отката от подлога. Откат удаляет строки мимо fines_guard_delete, поэтому
-- «строка из импорта» должна быть фактом, а не словом того, кто её завёл:
--   • удаляются и аннулируются только строки, у которых автор — тот, кто загрузил
--     файл, а created_at лежит в окне загрузки (от её начала до часа после
--     окончания). Иначе любой с правом incidents мог завести штраф с датой оплаты
--     и придуманным import_run_id и стереть его откатом мимо fine_has_outcome;
--   • лист загрузки проверяется: откат вызывается только для 'fines' или
--     составного листа с fines, и при наличии права на этот лист;
--   • created_at, created_by и import_run_id после вставки не меняются
--     (fines_origin_guard); сброс created_by и import_run_id в null разрешён
--     только из каскада FK on delete set null (удаление аккаунта и записи
--     загрузки), прямой update автора не затрёт.
--   • происхождение при вставке штампуется базой (fines_origin_stamp): из-под
--     пользователя created_at и created_by принудительно now() и auth.uid(), а
--     import_run_id принимается только от СВОЕЙ незавершённой загрузки. Иначе
--     «строку из импорта» можно было подделать руками, подобрав время и автора.
--     Приложение пишет finish_import_run ПОСЛЕ вставки всех секций, поэтому
--     закрытая загрузка новых строк уже не принимает;
--   • откат одноразовый: функция вызывается только после claim_import_rollback,
--     который ставит rolled_back_at/by; требуем свою заявку не старше 10 минут.
--
-- updated_at по-прежнему ставит триггер из 162, руками не пишем.
-- Применяется один раз; повтор безопасен (if not exists / create or replace).

begin;
set local lock_timeout = '5s';

-- ═══ 1. Колонки ═══════════════════════════════════════════════════════════════
alter table public.fines alter column vehicle_id drop not null;

alter table public.fines
  add column if not exists plate_text text not null default '',
  add column if not exists driver_name text not null default '',
  add column if not exists location text not null default '',
  add column if not exists speed_excess_kmh integer,
  add column if not exists secondary_kind text,
  add column if not exists estimated_dates text[] not null default '{}',
  add column if not exists import_run_id uuid references public.import_runs (id) on delete set null;

alter table public.fines drop constraint if exists fines_secondary_kind_check;
alter table public.fines add constraint fines_secondary_kind_check
  check (secondary_kind in ('speed', 'parking', 'phone', 'distance', 'red_light', 'other'));
alter table public.fines drop constraint if exists fines_secondary_differs;
alter table public.fines add constraint fines_secondary_differs
  check (secondary_kind is null or secondary_kind <> kind);
alter table public.fines drop constraint if exists fines_speed_excess_check;
alter table public.fines add constraint fines_speed_excess_check
  check (speed_excess_kmh is null or speed_excess_kmh > 0);
alter table public.fines drop constraint if exists fines_estimated_dates_check;
alter table public.fines add constraint fines_estimated_dates_check
  check (estimated_dates <@ array['forwarded_on', 'paid_on', 'appealed_on']::text[]);
alter table public.fines drop constraint if exists fines_vehicle_or_plate;
alter table public.fines add constraint fines_vehicle_or_plate
  check (vehicle_id is not null or length(btrim(plate_text)) > 0);

comment on column public.fines.plate_text is
  '275: номер машины как он написан в письме; единственная связь со штрафом, когда машины нет в парке (vehicle_id null).';
comment on column public.fines.driver_name is
  '275: водитель как назван в файле импорта; в driver_id сам не превращается, сотрудника назначает человек.';
comment on column public.fines.estimated_dates is
  '275: какие из forwarded_on/paid_on/appealed_on выставлены приблизительно, а не взяты из документа. Дубли check не отвергает — пишущий обязан убрать их сам.';
comment on column public.fines.import_run_id is
  '275: загрузка импорта, из которой пришла строка; по ней работает import_rollback_fines.';

-- ═══ 2. Индексы ═══════════════════════════════════════════════════════════════
create index if not exists fines_org_driver_name_idx
  on public.fines (organization_id, lower(driver_name)) where driver_name <> '';
create index if not exists fines_org_run_idx
  on public.fines (organization_id, import_run_id) where import_run_id is not null;

-- ═══ 3. Лист загрузки ═════════════════════════════════════════════════════════
alter table public.import_runs
  drop constraint if exists import_runs_sheet_check;
alter table public.import_runs
  add constraint import_runs_sheet_check
  check (
    sheet in ('employees', 'vehicles', 'cards', 'inventory', 'fines', 'mixed')
    or sheet ~ '^mixed(_(cards|employees|fines|inventory|vehicles)){2,5}$'
  );

-- ═══ 4. Право на лист ═════════════════════════════════════════════════════════
-- Штрафы пишет тот, кто вправе править «ДТП и штрафы» (incidents), а не кадровик.
create or replace function public.can_use_import_sheet(p_org uuid, p_sheet text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
    when p_sheet = 'employees' then public.current_user_can_edit_module(p_org, 'hr')
    when p_sheet = 'vehicles' then public.current_user_can_edit_module(p_org, 'fleet')
    when p_sheet = 'cards' then public.current_user_can_edit_module(p_org, 'fuel')
    when p_sheet = 'inventory' then p_org in (select public.edit_org_ids('inventory'))
    when p_sheet = 'fines' then p_org in (select public.edit_org_ids('incidents'))
    -- Загрузки до 225: состав неизвестен — самое строгое из возможного (106).
    when p_sheet = 'mixed' then public.current_user_can_edit_module(p_org, 'hr')
    -- Книга с несколькими листами: право на каждый лист из имени.
    when p_sheet ~ '^mixed(_(cards|employees|fines|inventory|vehicles)){2,5}$' then coalesce((
      select bool_and(case part
          when 'employees' then public.current_user_can_edit_module(p_org, 'hr')
          when 'vehicles' then public.current_user_can_edit_module(p_org, 'fleet')
          when 'cards' then public.current_user_can_edit_module(p_org, 'fuel')
          when 'inventory' then p_org in (select public.edit_org_ids('inventory'))
          when 'fines' then p_org in (select public.edit_org_ids('incidents'))
          else false
        end)
        from unnest(string_to_array(substr(p_sheet, 7), '_')) as part
    ), false)
    else false
  end;
$$;

revoke all on function public.can_use_import_sheet(uuid, text) from public, anon;
grant execute on function public.can_use_import_sheet(uuid, text) to authenticated;

comment on function public.can_use_import_sheet(uuid, text) is
  '275: право на лист загрузки импорта. fines — правка модуля incidents; inventory — «Инвентаря»; mixed_<листы> — право на каждый лист книги; старый mixed — кадровое (106).';

-- ═══ 5. Страж удаления ════════════════════════════════════════════════════════
-- Все ветки 162 сохранены; добавлен только пропуск для отката импорта.
create or replace function public.fines_guard_delete()
returns trigger language plpgsql
security definer set search_path = public
as $$
begin
  -- Удаление ФИРМЫ целиком (164): см. комментарий в 162.
  if current_setting('kepwise.org_delete', true) = 'on' then
    return old;
  end if;
  -- Откат загрузки импорта. Флаг ставит только import_rollback_fines, а она
  -- отобрала нетронутые строки своей загрузки (автор, окно, без файлов); исходы,
  -- скопированные из таблицы, удаляются вместе со строкой. Из PostgREST
  -- set_config недостижим.
  if current_setting('kepwise.import_rollback', true) = 'on' then
    return old;
  end if;
  if old.forwarded_on is not null or old.paid_on is not null
     or old.appealed_on is not null or old.voided_at is not null then
    raise exception 'fine_has_outcome' using errcode = '42501';
  end if;
  if exists (select 1 from public.fine_files f where f.fine_id = old.id) then
    raise exception 'fine_has_files' using errcode = '42501';
  end if;
  return old;
end;
$$;
revoke all on function public.fines_guard_delete() from public, anon, authenticated;

-- ═══ 5а. Происхождение строки неизменно ═══════════════════════════════════════
-- Сброс import_run_id и created_by в null разрешён ТОЛЬКО из каскада FK (on delete
-- set null: удаляют запись загрузки или аккаунт автора, 273). Ссылочные действия
-- идут вложенными RI-триггерами, поэтому pg_trigger_depth() > 1; прямой update из
-- PostgREST видит глубину 1 и затереть автора не может. Строка без автора никогда
-- не совпадёт с r.uploaded_by, так что откат это не затрагивает.
create or replace function public.fines_origin_guard()
returns trigger language plpgsql
security definer set search_path = public
as $$
begin
  if new.created_at <> old.created_at
     or (new.created_by is distinct from old.created_by
         and (new.created_by is not null or pg_trigger_depth() <= 1))
     or (new.import_run_id is distinct from old.import_run_id
         and (new.import_run_id is not null or pg_trigger_depth() <= 1)) then
    raise exception 'fine_origin_immutable' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.fines_origin_guard() from public, anon, authenticated;

drop trigger if exists fines_origin_guard on public.fines;
create trigger fines_origin_guard
  before update on public.fines
  for each row execute function public.fines_origin_guard();

-- ═══ 5б. Штамп происхождения при вставке ═══════════════════════════════════════
-- Из-под пользователя (auth.uid() не null) время и автор принудительные; сид и
-- служебные записи без auth.uid() сохраняют явные значения. Загрузка должна быть
-- той же фирмы, того же автора, не завершённой и не откаченной.
create or replace function public.fines_origin_stamp()
returns trigger language plpgsql
security definer set search_path = public
as $$
begin
  if auth.uid() is not null then
    new.created_at := now();
    new.created_by := auth.uid();
  end if;
  if new.import_run_id is not null and not exists (
    select 1 from public.import_runs r
     where r.id = new.import_run_id
       and r.organization_id = new.organization_id
       and r.uploaded_by = new.created_by
       and r.finished_at is null
       and r.rolled_back_at is null
  ) then
    raise exception 'fine_import_run_invalid' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.fines_origin_stamp() from public, anon, authenticated;

drop trigger if exists fines_origin_stamp on public.fines;
create trigger fines_origin_stamp
  before insert on public.fines
  for each row execute function public.fines_origin_stamp();

-- ═══ 6. Откат загрузки штрафов ════════════════════════════════════════════════
-- Удаляется только нетронутое: updated_at = created_at (после вставки строку не
-- правили — триггер 162 двигает updated_at при любой правке) и нет файлов.
-- Всё остальное из этой загрузки аннулируется: человек уже работал со штрафом,
-- стирать его правки нельзя. Уже аннулированные не трогаем.
create or replace function public.import_rollback_fines(p_run_id uuid)
returns table (deleted integer, voided integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid;
  r public.import_runs;
  v_deleted integer;
  v_voided integer;
begin
  select * into r from public.import_runs where id = p_run_id;
  v_org := r.organization_id;
  if v_org is null
     or not (v_org in (select public.edit_org_ids('incidents')))
     or not public.can_use_import_sheet(v_org, r.sheet)
     or not (r.sheet = 'fines' or r.sheet ~ '^mixed(_[a-z]+)*_fines(_[a-z]+)*$') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- Только после своей заявки (claim_import_rollback ставит rolled_back_at/by) и
  -- не позже чем через 10 минут: откат одноразовый, повторить его нельзя.
  if r.rolled_back_at is null
     or r.rolled_back_by is distinct from auth.uid()
     or r.rolled_back_at <= now() - interval '10 minutes' then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  perform set_config('kepwise.import_rollback', 'on', true);

  with d as (
    delete from public.fines
     where import_run_id = p_run_id
       and organization_id = v_org
       and created_by = r.uploaded_by
       and created_at >= r.created_at
       and created_at <= coalesce(r.finished_at, r.created_at) + interval '1 hour'
       and updated_at = created_at
       and not exists (select 1 from public.fine_files ff where ff.fine_id = fines.id)
    returning 1
  )
  select count(*)::integer into v_deleted from d;

  with v as (
    update public.fines
       set voided_at = now(),
           voided_by = auth.uid(),
           void_reason = 'Import-Rollback ' || to_char(now(), 'DD.MM.YYYY')
     where import_run_id = p_run_id
       and organization_id = v_org
       and created_by = r.uploaded_by
       and created_at >= r.created_at
       and created_at <= coalesce(r.finished_at, r.created_at) + interval '1 hour'
       and voided_at is null
    returning 1
  )
  select count(*)::integer into v_voided from v;

  -- Флаг живёт до конца транзакции — гасим сразу, как kepwise.renumber в 162.
  perform set_config('kepwise.import_rollback', 'off', true);

  return query select v_deleted, v_voided;
end;
$$;

revoke all on function public.import_rollback_fines(uuid) from public, anon;
grant execute on function public.import_rollback_fines(uuid) to authenticated;

comment on function public.import_rollback_fines(uuid) is
  '275: откат загрузки штрафов — нетронутые строки без файлов удаляются, остальные аннулируются (voided_*).';

-- ═══ 7. Витрина ассистента ════════════════════════════════════════════════════
-- Прежние колонки в прежнем порядке, новые — в конце. Номер — из машины, а если
-- машины в парке нет, из письма; водитель — сотрудник, а если не назначен, имя из файла —
-- кроме «не установлен, платит фирма» (driver_unresolved): там в driver_name стоит название
-- фирмы, и ассистент назвал бы фирму водителем.
create or replace view ai.fines with (security_barrier = true) as
select
  f.kind,
  f.amount,
  f.occurred_at,
  coalesce(v.plate_number, f.plate_text) as plate_number,
  coalesce(e.full_name, case when not f.driver_unresolved then nullif(f.driver_name, '') end) as driver,
  (f.driver_id is not null and f.driver_source = 'manual') as driver_confirmed,
  f.received_on,
  f.hearing_due_on,
  f.payment_due_on,
  f.forwarded_on,
  f.paid_on,
  f.appealed_on,
  f.charged_to_driver,
  f.charged_amount,
  f.location,
  f.speed_excess_kmh,
  f.secondary_kind
from public.fines f
left join public.vehicles v on v.id = f.vehicle_id
left join public.employees e on e.id = f.driver_id
where f.organization_id = ai.require_org('incidents')
  and f.voided_at is null;

grant select on ai.fines to ai_reader;

-- ═══ 8. ai.run_query: новый флаг в списке сверяемых настроек (239) ═════════════
-- Тело — из 265 дословно, изменено одно место: 'kepwise.import_rollback' в v_watch
-- (запрос ассистента не должен уметь поставить флаг этой миграции). alter owner /
-- revoke / grant повторены как в 265.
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
    'org_today', 'qualified_names_ok', 'run_query'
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
    'kepwise.vehicle_assign', 'kepwise.worktime_purge'
  ];
begin
  if not ai.member_of(p_org) then
    raise exception 'not_a_member' using errcode = '42501';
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

alter function ai.run_query(text, uuid, int) owner to ai_reader;
revoke all on function ai.run_query(text, uuid, int) from public, anon, authenticated;
grant execute on function ai.run_query(text, uuid, int) to authenticated;

commit;
