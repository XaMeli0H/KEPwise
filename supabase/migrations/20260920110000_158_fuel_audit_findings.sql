-- 158. Аудит топлива: находки с памятью «уже смотрели» и пороги правил на организацию
--      (фаза 3 аудита топлива, 20.09).
--
-- Зачем: правила фазы 3 считаются чистыми функциями, но их результат должен переживать
-- пересчёт. Ценность таблицы не в самой находке — её движок выдаст заново через минуту, —
-- а в том, что человек её УЖЕ СМОТРЕЛ: статус, заметка, кто и когда. Поэтому находка
-- живёт по натуральному ключу (dedupe_key), а не по id, и не удаляется никогда.
-- Решения из спека (docs/superpowers/specs/2026-09-15-fuel-audit-design.md § 3):
--   20 — настройки аудита: умолчания живут в коде, строка организации появляется при
--        ПЕРВОМ сохранении. Поэтому здесь нет бэкфилла на существующие организации:
--        право view ничего не пишет, а вставка строки на открытии экрана была бы записью
--        на GET — у read-only организации она молча отказала бы (политика не пускает,
--        ошибки нет), и экран показывал бы чужие умолчания как «сохранённые»;
--   26 — чтение не пишет. Находки считает сервер по событиям (импорт выписки, цена,
--        передача карты, закрепление, обход одометра, ручная привязка, аннулирование) и
--        по кнопке «Пересчитать аудит»; экран только читает. Отсюда разделение полей:
--        пересчёт служебным ключом обновляет details/severity/last_seen_at/resolved_gone,
--        сессия человека — только статус и заметку. Стережёт это триггер ниже, а не
--        соглашение в коде;
--   27 — периодные правила привязаны к половине счёта (N:veh:<id>:2026-09-H2), а не к
--        интервалу одометра: аннулирование показания сдвигает границы интервала, и ключ
--        по интервалу осиротил бы статус «уже смотрели». Сам интервал живёт в details.
--        Отсюда unique (organization_id, dedupe_key) — на нём стоит весь upsert;
--   33 — пороги p_min_days / p_min_km: правило правдоподобия считается только на длинных
--        интервалах. Телематика пишет десятки точек в месяц, и на интервале «день, 5 км»
--        коридор 5–35 давал бы hard-находку каждый такой день — шум хоронит настоящие;
--   36 — статус находки снимается («вернуть в открыто», право fuel: edit, запись в
--        audit_log). Значит, status/note/status_by/status_at меняются туда и обратно, а
--        сама находка не стирается: удаление права нет вовсе, «правило больше не
--        срабатывает» — это resolved_gone, а не пустое место.
--
-- ВАЖНО ДЛЯ КОДА ПЕРЕСЧЁТА: страж ниже запрещает сессии человека трогать
-- details/severity/last_seen_at/resolved_gone. Значит `recomputeFindings` ходит ТОЛЬКО
-- служебным клиентом (createAdminClient), без опции «клиент сессии» — иначе кнопка
-- «Пересчитать аудит» отработает один раз на пустой таблице, а со второго раза первый
-- же upsert по существующему ключу свалит весь пересчёт посреди пачки. Это не недосмотр
-- стража, чинить его не нужно.
begin;
set local lock_timeout = '5s';

-- ── Находки ──────────────────────────────────────────────────────────────────
create table public.fuel_audit_findings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Код правила (A1…, P, N) — только в данных: человеку на экране показывается название
  -- из словаря и числа (решения 24 и 35). Поэтому здесь text без check: список правил
  -- меняется вместе с движком, и миграция на каждое новое правило смысла не имеет.
  rule text not null,
  severity text not null check (severity in ('hard', 'soft', 'info')),
  subject_kind text not null check (subject_kind in ('transaction', 'vehicle_period', 'card_period')),
  -- on delete set null, а не cascade: перезагруженная исправленная выписка даёт строкам
  -- новые id, пересчёт перепривязывает находки по tx_key, а статус и заметка живут
  -- (решение 11). Осиротевшая находка получает resolved_gone от пересчёта.
  transaction_id uuid references public.fuel_transactions (id) on delete set null,
  vehicle_id uuid references public.vehicles (id) on delete set null,
  card_id uuid references public.fuel_cards (id) on delete set null,
  period_from date,
  period_to date,
  -- Числа для текста на экране: литры, бак, часы, расход, границы интервала.
  details jsonb not null default '{}'::jsonb,
  -- Натуральный ключ находки: правило + ключ объекта (A1:tx:<tx_key>, N:veh:<id>:2026-09-H2,
  -- A9:card:<номер>:<период>, A2:veh:<id>:no_tank). Ключ upsert'а пересчёта.
  dedupe_key text not null,
  status text not null default 'open' check (status in ('open', 'checked', 'explained')),
  note text not null default '',
  status_by uuid references auth.users (id) on delete set null,
  status_at timestamptz,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  -- Правило больше не срабатывает (например, после правки журнала передач). Находка
  -- остаётся с пометкой: «мы это смотрели и это ушло» — тоже результат проверки.
  resolved_gone boolean not null default false,
  unique (organization_id, dedupe_key),
  -- Перевёрнутый период не падает нигде: находка просто не попадёт ни в один пресет
  -- экрана, и «уже смотрели» останется без строки, которую можно посмотреть. Такая же
  -- проверка стоит у цен и у счетов (151).
  constraint fuel_audit_findings_period check (
    period_from is null or period_to is null or period_to >= period_from)
);
-- Экран аудита: вкладки по статусу, сортировка по важности.
create index fuel_audit_findings_org_status_idx on public.fuel_audit_findings (organization_id, status, severity);
-- Пресеты периода: находки половин счёта внутри выбранного периода.
create index fuel_audit_findings_org_period_idx on public.fuel_audit_findings (organization_id, period_from desc);
-- Карточка машины и досье: находки по машине.
create index fuel_audit_findings_org_vehicle_idx on public.fuel_audit_findings (organization_id, vehicle_id);
-- Карточные правила (A8, A9) и вкладка карты.
create index fuel_audit_findings_org_card_idx on public.fuel_audit_findings (organization_id, card_id);
-- Под внешний ключ на заправку. Без него Postgres на КАЖДУЮ удаляемую строку выписки
-- ищет ссылающиеся находки полным перебором: замерено 360 мс на 199 строк при 50 000
-- находок (это примерно год работы одной фирмы), и растёт линейно — таблица не
-- чистится никогда. На месячной выписке «Удалить выписку» встало бы на десятки секунд,
-- держа блокировки, и человек нажал бы второй раз.
create index fuel_audit_findings_transaction_idx on public.fuel_audit_findings (transaction_id)
  where transaction_id is not null;
-- Главный запрос экрана: открытые и ещё живые. Таблица не чистится никогда, и со
-- временем закрытые и ушедшие находки станут в ней большинством — без частичного
-- индекса экран будет читать всю историю организации, чтобы показать десяток строк.
create index fuel_audit_findings_org_open_idx on public.fuel_audit_findings
  (organization_id, severity, last_seen_at desc)
  where resolved_gone = false and status = 'open';

alter table public.fuel_audit_findings enable row level security;
-- Политики через set-returning хелперы (116): подзапрос считается один раз на запрос,
-- а не на каждую строку, как было бы с current_user_has_module(organization_id, …).
create policy "fuel_audit_findings select" on public.fuel_audit_findings for select to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.module_org_ids('fuel'))));
-- Политики insert здесь НЕТ намеренно. Находки пишет только пересчёт служебным ключом
-- (решение 26), а он RLS обходит — сессии человека вставка не нужна ни на одном экране.
-- Открытая вставка была бы дырой в самой сути таблицы: страж стоит на update, а не на
-- insert, и любой с `fuel: edit` мог бы заранее положить строку с чужим dedupe_key
-- («N:veh:<своя машина>:2026-09-H2») и статусом «объяснено». Пересчёт делает upsert по
-- этому ключу и по своему же правилу статус не трогает — перерасход по этой машине не
-- появился бы во вкладке «Открытые» никогда, а проверка выглядела бы пройденной.
revoke insert on public.fuel_audit_findings from authenticated, anon;
-- Update — «проверено» / «объяснено» / «вернуть в открыто» (решение 36). Политика решает
-- «чьё», триггер ниже — «что именно».
create policy "fuel_audit_findings update" on public.fuel_audit_findings for update to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.edit_org_ids('fuel'))))
  with check (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.edit_org_ids('fuel'))));

-- Находку не удаляют. Отметка «уже смотрели» — единственная ценность таблицы: стёртая
-- находка вернётся следующим пересчётом как новая, и человек будет разбирать её заново,
-- думая, что видит её впервые. Правило перестало срабатывать — это resolved_gone.
-- Право без политики — тихая мина (107 → 113): однажды добавят политику «чтобы
-- работало». Отзываем само право, а не полагаемся на отсутствие политики.
revoke delete on public.fuel_audit_findings from authenticated, anon;

-- Страж update по образцу fuel_transactions_guard_update (151). Разделение из решения 26:
-- пересчёт ходит служебным ключом (у кадровика прав fuel может не быть) и переписывает
-- details, severity, last_seen_at, resolved_gone; сессия человека ставит только статус,
-- заметку и подпись «кто/когда». Иначе форма статуса, отправив всю строку целиком,
-- тихо затёрла бы результат последнего пересчёта своими устаревшими числами.
create or replace function public.fuel_audit_findings_guard_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role' then
    return new;
  end if;
  -- Ключ, организация, правило, объект и «когда увидели впервые» не меняются никогда:
  -- на dedupe_key держится upsert пересчёта, а на first_seen_at — возраст находки.
  if row(new.id, new.organization_id, new.rule, new.dedupe_key, new.subject_kind,
         new.transaction_id, new.vehicle_id, new.card_id, new.period_from, new.period_to,
         new.first_seen_at)
     is distinct from
     row(old.id, old.organization_id, old.rule, old.dedupe_key, old.subject_kind,
         old.transaction_id, old.vehicle_id, old.card_id, old.period_from, old.period_to,
         old.first_seen_at) then
    raise exception 'fuel_audit_finding_immutable' using errcode = '42501';
  end if;
  -- Результат счёта — не мнение человека: его пишет только пересчёт служебным ключом.
  if row(new.details, new.severity, new.last_seen_at, new.resolved_gone)
     is distinct from
     row(old.details, old.severity, old.last_seen_at, old.resolved_gone) then
    raise exception 'fuel_audit_finding_recompute_only' using errcode = '42501';
  end if;
  -- Подпись под разбором — своя. По всему проекту автор действия прибит к auth.uid()
  -- прямо в политике (116); здесь запись означает ровно «я это смотрел», и чужая
  -- фамилия в карточке находки всплыла бы уже в споре, когда поздно.
  -- Проверять надо и сами поля подписи, а не только статус с заметкой: иначе подпись
  -- переписывается вторым ходом. Первым запросом человек закрывает находку своей
  -- подписью, вторым — меняет только `status_by` на коллегу и `status_at` задним
  -- числом, и разбор перерасхода числится за тем, кто его не делал.
  if (new.status is distinct from old.status or new.note is distinct from old.note
      or new.status_by is distinct from old.status_by
      or new.status_at is distinct from old.status_at)
     and new.status_by is distinct from (select auth.uid()) then
    raise exception 'fuel_audit_finding_status_author' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.fuel_audit_findings_guard_update() from public, anon, authenticated;
drop trigger if exists fuel_audit_findings_guard_update on public.fuel_audit_findings;
create trigger fuel_audit_findings_guard_update before update on public.fuel_audit_findings
  for each row execute function public.fuel_audit_findings_guard_update();

-- ── Настройки аудита ─────────────────────────────────────────────────────────
-- Решение 38: настройки на организацию, то есть у каждого депо свои. Умолчания здесь
-- повторяют умолчания кода (src/lib/fuel-audit/audit-settings.ts): строки может не быть
-- вовсе (решение 20), и тогда правила считаются по коду — значения обязаны совпадать.
create table public.fuel_audit_settings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  a1_hours integer not null default 6,                          -- окно «две заправки одной карты подряд»
  a2_tank_percent integer not null default 100,                 -- «залито больше бака», % ёмкости
  a3_min_liters numeric(6, 2) not null default 15,              -- мелкие доливы ниже порога не считаем
  a6_from time not null default '05:00',                        -- рабочее окно суток: начало
  a6_to time not null default '19:00',                          -- и конец
  work_days integer[] not null default '{1,2,3,4,5,6}',         -- пн–сб (ISO), выходные и праздники — отдельно
  plausible_min numeric(6, 2) not null default 5,               -- коридор правдоподобия: детектор мусора,
  plausible_max numeric(6, 2) not null default 35,              -- а не норма расхода (решение 23)
  norm_tolerance_percent integer not null default 15,           -- перерасход от нормы машины (решения 23 и 32)
  p_min_days integer not null default 7,                        -- решение 33: короткие интервалы
  p_min_km integer not null default 200,                        -- правило P не трогает — это был бы шум
  km_tolerance_percent integer not null default 15,             -- пробег против ожидания по туру
  -- Шесть, а не четыре, и это не вкусовщина: граница выброса считается по Тьюки
  -- (Q3 + 1,5·IQR), и на выборке из 4–5 машин верхний квартиль встаёт РОВНО на самой
  -- прожорливой — перешагнуть собственную границу она не может математически. Порог «4»
  -- означал бы «правило выключено», причём молча: настройка на экране есть, эффекта нет.
  -- Группы меньше порога уходят в запасное правило (сравнение с собой год назад).
  group_min_size integer not null default 6,
  rule_weights jsonb not null default '{"hard":3,"soft":1,"info":0}'::jsonb,  -- вес находки в рейтинге
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id),
  -- Границы порогов — вторым слоем, а не только формой. Ошибка здесь не падает и не
  -- видна: коридор наоборот (min > max) заставляет правило P молчать ВСЕГДА, а
  -- отрицательный допуск к норме — срабатывать на каждой машине. И то и другое человек
  -- прочтёт как «аудит так считает», а не как испорченную настройку.
  constraint fuel_audit_settings_sane check (
    a1_hours > 0 and a1_hours <= 72
    and a2_tank_percent > 0 and a2_tank_percent <= 500
    and a3_min_liters >= 0
    and a6_from < a6_to
    and jsonb_typeof(rule_weights) = 'object'
    and plausible_min > 0 and plausible_max > plausible_min
    and norm_tolerance_percent >= 0 and norm_tolerance_percent <= 1000
    and p_min_days >= 0 and p_min_km >= 0
    and km_tolerance_percent >= 0 and km_tolerance_percent <= 1000
    and group_min_size >= 6
  ),
  -- Дни недели — ISO (1 = понедельник … 7 = воскресенье). Пустой массив означал бы
  -- «рабочих дней нет», и правило «заправка в нерабочий день» пометило бы каждую
  -- заправку в году. Считаем через `cardinality`, а НЕ `array_length`: у пустого
  -- массива array_length даёт NULL, а `NULL between 1 and 7` — это NULL, и check
  -- пропускает всё, что не FALSE (проверено: '{}' проходил). Повторы вида {1,1,1}
  -- схлопывает уже код (parseAuditSettings), подзапрос в check невозможен.
  constraint fuel_audit_settings_work_days check (
    cardinality(work_days) between 1 and 7
    and work_days <@ '{1,2,3,4,5,6,7}'::integer[]
  )
);
create trigger set_updated_at before update on public.fuel_audit_settings
  for each row execute function public.set_updated_at();

alter table public.fuel_audit_settings enable row level security;
-- Читают пороги все, у кого есть модуль: экран аудита объясняет ими каждую находку,
-- и человеку с правом view числа нужны ровно так же, как тому, кто их правит.
create policy "fuel_audit_settings select" on public.fuel_audit_settings for select to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.module_org_ids('fuel'))));
create policy "fuel_audit_settings insert" on public.fuel_audit_settings for insert to authenticated
  with check (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.edit_org_ids('fuel'))));
create policy "fuel_audit_settings update" on public.fuel_audit_settings for update to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.edit_org_ids('fuel'))))
  with check (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.edit_org_ids('fuel'))));
-- «Сбросить к умолчаниям» переписывает значения, а не удаляет строку: иначе пришлось бы
-- различать «ещё не настраивали» и «сбросили», а пересчёт различать этого не умеет.
revoke delete on public.fuel_audit_settings from authenticated, anon;

-- Строка настроек не переезжает между организациями. Политика update пускает и по
-- старой, и по новой организации, а депо — это отдельная организация (127): человек,
-- активный в двух депо компании, одним update перенёс бы пороги первого на второе.
-- У первого настройки исчезли бы, и оно молча вернулось бы к умолчаниям кода — то есть
-- его пороги поменялись бы без единого действия в его кабинете.
create or replace function public.fuel_audit_settings_guard_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.organization_id is distinct from old.organization_id or new.id is distinct from old.id then
    raise exception 'fuel_audit_settings_immutable_owner' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.fuel_audit_settings_guard_update() from public, anon, authenticated;
drop trigger if exists fuel_audit_settings_guard_update on public.fuel_audit_settings;
create trigger fuel_audit_settings_guard_update before update on public.fuel_audit_settings
  for each row execute function public.fuel_audit_settings_guard_update();

-- ── Решения 15 и 36: разобранную выписку не удаляют ──────────────────────────
-- Обещано комментарием в 151 («проверка появится в фазе 3») и § 9 спека. Без неё человек
-- с fuel: edit сносит выписку в пределах 30 дней вместе со строками, под которыми уже
-- закрыты находки: `transaction_id` обнуляется, пересчёт ставит им resolved_gone, и
-- недельный разбор превращается в список «правило больше не срабатывает» без единой
-- строки-улики. Повторный импорт того же файла выдаст те же находки как новые.
-- Тело функции — из 151 дословно (владелец, право, 30 дней), добавлена одна проверка;
-- число разобранных находок уходит в текст ошибки, чтобы экран назвал его человеку.
create or replace function public.delete_fuel_statement(p_statement uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_org uuid; v_uploaded timestamptz; v_deleted integer; v_reviewed integer;
  v_from date; v_to date;
begin
  select organization_id, uploaded_at, period_from, period_to
    into v_org, v_uploaded, v_from, v_to
    from public.fuel_statements where id = p_statement;
  if v_org is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if not public.current_user_can_edit_module(v_org, 'fuel') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_uploaded < now() - interval '30 days' then
    raise exception 'statement_too_old' using errcode = '22023';
  end if;
  -- Считаем и построчные находки, и ПЕРИОДНЫЕ. Соединение по номеру заправки отсекает
  -- всё, где его нет, — а это ровно правила по расходу за половину счёта (N, P): у них
  -- `transaction_id` пуст по устройству. Числа в них посчитаны по строкам этой самой
  -- выписки, и без второй ветки разобранный перерасход снесло бы молча.
  select count(*) into v_reviewed
    from public.fuel_audit_findings f
   where f.organization_id = v_org
     and f.status in ('checked', 'explained')
     and (exists (select 1 from public.fuel_transactions t
                   where t.id = f.transaction_id and t.statement_id = p_statement)
       or (f.transaction_id is null and f.period_from is not null and f.period_to is not null
           and f.period_from <= v_to and f.period_to >= v_from));
  if v_reviewed > 0 then
    raise exception 'statement_has_reviewed_findings:%', v_reviewed using errcode = '2BP01';
  end if;
  delete from public.fuel_transactions where statement_id = p_statement;
  get diagnostics v_deleted = row_count;
  delete from public.fuel_statements where id = p_statement;
  return v_deleted;
end $$;
revoke all on function public.delete_fuel_statement(uuid) from public, anon;
grant execute on function public.delete_fuel_statement(uuid) to authenticated;

commit;
