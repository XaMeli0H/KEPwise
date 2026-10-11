-- 260. Аудит топлива по месяцам: журнал месяца, снимок решения у находки, месяц начала аудита.
--
-- Зачем (заказ владельца 11.10, спек docs/superpowers/specs/2026-10-11-fuel-month-audit-design.md,
-- § 3.2, 3.3, 3.6). Раздел «Топливо» переходит от половин счёта к месяцам: месяц проходят
-- четырьмя шагами и закрывают отметкой. Хранится только то, что нельзя вычислить: КТО и КОГДА
-- закрыл, открыл, вывел машину из аудита, принял расхождение — и какими были числа находки в
-- момент решения. Статус месяца и «осталось N» считает код, в базе их нет (не хранить
-- вычислимое — 079).
--
-- Решения:
--   1. Журнал `fuel_audit_month_events` — только добавление. Девятая таблица данных топлива:
--      лежит в ГОЛОВНОЙ организации (триггер `fuel_data_head_only`, 230), права — уровня
--      компании (`fuel_read_company_ids` / `fuel_edit_company_ids`), поэтому сотрудник депо
--      пишет в журнал без членства в голове. Действующее состояние пометки (машина, половина)
--      — последнее событие своей пары; правок и удалений нет ни правом, ни политикой.
--   2. `vehicle_id` — БЕЗ внешнего ключа. Журнал неизменяем и живёт 10 лет (HGB), а машину
--      или депо могут удалить: `on delete set null` стёр бы, какую машину исключали,
--      `restrict` запретил бы удаление депо из-за записи в чужой (головной) организации.
--      Номер машины на момент события — в `details.plate`.
--   3. `actor_id is null` — событие записала система. Человек вставляет только от своего имени
--      (`actor_id = verified_uid()`, 197) и только ручные причины (`manual`,
--      `verdict_returned`). Системное «открыт снова» пишет одна функция
--      `fuel_month_reopen` — служебным ключом, под блокировкой месяца: два параллельных
--      пересчёта не дают два `reopened` подряд. Если аккаунт человека удалят, `actor_id`
--      гаснет (иначе журнал не давал бы удалить аккаунт — DSGVO), а имя остаётся: БАЗА при
--      вставке кладёт `profiles.full_name` автора в `details.actor_name` (триггер
--      `fuel_audit_month_events_stamp`; журнал живёт 10 лет, человек может уйти из команды
--      раньше). Присланное клиентом имя перезаписывается, у системного события ключ
--      снимается — приложение этот ключ не пишет. Такое событие отличается от
--      системного по `reason_code`: у системных он не `manual` и не `verdict_returned`.
--   4. `fuel_audit_settings`: `audit_start_month` (первое число месяца, с которого ведётся
--      аудит) и `reconcile_invoices` («счета сверяем», по умолчанию да). Фирмам, у которых уже
--      есть заправки, начало аудита — сентябрь 2026 (строка настроек создаётся, если её нет:
--      остальные пороги берутся из умолчаний схемы, они равны умолчаниям кода — 158).
--      Уже заданное начало повторный прогон не трогает. `thresholds_changed_at` — когда в
--      последний раз меняли ПОРОГИ ПРАВИЛ (`updated_at` двигает любое сохранение формы). Месяц,
--      закрытый раньше этой отметки, рядовой пересчёт не трогает (решение 11). Пусто — пороги
--      не меняли. Отметку ставит БАЗА — триггер `fuel_audit_settings_stamp_thresholds`, для
--      всех ролей, включая служебный ключ; присланное значение не читается вовсе — ни при
--      правке, ни при вставке. Правка: тринадцать колонок порогов сравниваются со старой
--      строкой (`rule_weights` среди них НЕТ: рейтинга на экране больше нет, вес на находки
--      не влияет, и его правка не должна замораживать закрытые месяцы; колонка остаётся). Вставка: те же колонки сравниваются с умолчаниями схемы (158) — первая строка
--      с порогами не по умолчанию получает отметку, с умолчаниями — нет. Иначе прямой запрос
--      через PostgREST менял бы пороги без отметки (заморозка закрытых месяцев его не
--      заметила бы) или подделывал отметку. Рабочие дни сравниваются как множество
--      (отсортированный массив), как в коде. Приложение колонку не шлёт никогда.
--   5. Статус находки — переход в ДВА шага (§ 3.6): миграцию применяют в облаке раньше, чем
--      выкладывают код. Здесь `check` расширен до шести значений (старые `checked`,
--      `explained` и новые `ok`, `wrong_vehicle`, `violation`), статусы в данных НЕ трогаются — старый
--      код на проде продолжает работать. Перевод старых значений в `ok` и сужение `check` —
--      следующим релизом.
--   6. Снимок решения `decided_details`: страж находок (158/170) при смене статуса на любое
--      решение копирует в него текущие `details`, при возврате в `open` — очищает. Человек
--      колонку не пишет (тот же отказ, что у `details`). Служебный ключ по-прежнему пишет всё:
--      пересчёт возвращает находку в `open` и кладёт прежнее решение в `details`; если он при
--      смене статуса снимок явно не задал, страж ведёт его так же, как у человека. Остальные
--      правила стража — слово в слово из 170.
--   7. Откат файла: `delete_fuel_statement` и `delete_fuel_invoice` защищали «разобранные»
--      находки условием `status in ('checked','explained')` — новые решения под него не
--      попали бы, и выписка с вынесенными решениями откатывалась бы молча. Теперь
--      `status <> 'open'`. Тела — из 230 дословно, кроме этой строки (помечено «260»).
--   8. Удаление фирмы уносит журнал внешним ключом `organization_id … on delete cascade`:
--      стража удаления у таблицы нет, каскад идёт от владельца таблицы мимо отозванных прав.
--      Тело `delete_organization_cascade` (последняя редакция — 240) поэтому НЕ
--      переопределяется: журнал лежит в голове и удалению депо не мешает, а копия тела в 160
--      строк стёрла бы правки параллельных веток этой же функции. Обнуление топлива из
--      платформы стирает журнал кодом (`src/lib/actions/platform.ts`), служебным ключом.
--   9. Решениям, вынесенным до миграции, снимок заполняется нынешними `details` — это снимок
--      «на момент миграции», а не на момент решения.
--  10. `fuel_month_odometer_tail` — хвост журнала пробега для загрузчика месяцев
--      (`src/lib/fuel-audit/month-server.ts`): по каждой машине из списка — момент последнего
--      и первого неаннулированного показания и «есть ли два». Одним вызовом вместо запроса на
--      машину; каждую машину обслуживает индекс (organization_id, vehicle_id, recorded_at)
--      из 157. Только служебный ключ: загрузчик зовёт её после гарда права на топливо, а
--      границу (локации компании) передаёт сам, из `organizations` по голове.
--  11. `details` журнала — всегда ОБЪЕКТ (`fuel_audit_month_events_details_object`). Экран и
--      триггер имени читают его по ключам (`actor_name`, `plate`, `net_diff`…); массив или
--      скаляр, присланный прямым запросом, прошёл бы `not null` и молча дал бы событие без
--      имени и без чисел причины — в журнале, который потом нельзя исправить.
--
-- На заметку следующим миграциям и коду:
--   а) Шаг 2 (перевод `checked`, `explained` → `ok`) меняет статус, а страж при смене статуса
--      без явно заданного снимка переписывает `decided_details` нынешними `details`. На время
--      перевода триггер `fuel_audit_findings_guard_update` надо отключить (disable trigger …
--      enable trigger в той же транзакции) и сверить `decided_details` до и после.
--   б) Запись начала аудита в настройки (раздел 3) строки в `audit_log` намеренно не пишет:
--      это умолчание выпуска, а не чьё-то решение; правки с экрана «Пороги аудита» журнал
--      пишет, как у остальных порогов.
--   в) Переходы состояния месяца SQL не проверяет: человек с правом правки топлива может
--      вставить `closed` напрямую — со своей подписью (политика) и временем базы (триггер).
--      Статус месяца вычисляется: закрытый месяц с хвостами показывается «открыт снова»
--      (§ 3.4, строка 3). Готовность к закрытию проверяет действие `closeMonth`.
--   г) Новая колонка-порог в `fuel_audit_settings` (новое правило аудита) обязана попасть в
--      ТРИ места: в сравнение со старой строкой (ветка UPDATE триггера
--      `fuel_audit_settings_stamp_thresholds`), в сравнение с умолчаниями (ветка INSERT — и
--      колонка, и её литерал по умолчанию) и в `thresholdsChanged`
--      (`src/lib/fuel-audit/audit-settings.ts`) — иначе её смена не заморозит закрытые месяцы.
--      Сменилось умолчание порога в схеме — литерал в ветке INSERT меняется вместе с ним
--      (и `DEFAULT_AUDIT_SETTINGS` в коде).
--
-- Модуль доступа: 'fuel'. Повторный прогон безопасен (if not exists / drop … if exists).
begin;
set local lock_timeout = '5s';

-- ── 1. Журнал месяца ─────────────────────────────────────────────────────────
create table if not exists public.fuel_audit_month_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Месяц — первым числом: '2026-09-01'. Границы месяца считает код в поясе фирмы.
  month date not null,
  kind text not null,
  -- Половина счёта (1 или 2) — только у half_*.
  half smallint,
  -- Только у vehicle_*; внешнего ключа нет намеренно (шапка, решение 2).
  vehicle_id uuid,
  -- Код причины системного события (new_invoice, new_statement, file_rolled_back,
  -- invoice_total_changed, new_hard_findings, odometer_missing, leftovers), у человека — manual или
  -- verdict_returned. Без check списком: коды причин меняются вместе с пересчётом, как коды
  -- правил у находок (158). Что может написать человек, держит политика вставки.
  reason_code text not null default 'manual',
  -- Текст человека. Системная причина собирается на экране из кода и details — на языке
  -- читателя, в базе текста нет.
  reason text not null default '',
  -- Числа причины, снимок расхождения, номер счёта, номер машины, итог закрытия.
  details jsonb not null default '{}'::jsonb,
  actor_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint fuel_audit_month_events_kind check (
    kind in ('closed', 'reopened', 'vehicle_excluded', 'vehicle_included', 'half_accepted', 'half_unaccepted')),
  constraint fuel_audit_month_events_month check (extract(day from month) = 1),
  -- Обе стороны сравнения — не NULL: `half in (1, 2)` при пустом half дало бы NULL, а check
  -- пропускает всё, что не FALSE (та же ловушка, что у work_days в 158).
  constraint fuel_audit_month_events_half check (
    (kind in ('half_accepted', 'half_unaccepted')) = (half is not null)
    and (half is null or half in (1, 2))),
  constraint fuel_audit_month_events_vehicle check (
    (kind in ('vehicle_excluded', 'vehicle_included')) = (vehicle_id is not null)),
  constraint fuel_audit_month_events_reason_code check (btrim(reason_code) <> ''),
  -- Причина словами обязательна там, где человек берёт решение на себя: машина вне аудита,
  -- расхождение принято, месяц открыт вручную. Пробелы причиной не считаются.
  constraint fuel_audit_month_events_reason check (
    not (kind in ('vehicle_excluded', 'half_accepted')
         or (kind = 'reopened' and reason_code = 'manual'))
    or btrim(reason) <> '')
);
-- Код `verdict_returned` — только у «открыт снова»: его пишет возврат решения у находки
-- (§ 3.6). Политика вставки пускает человеку два кода, и без этой проверки «закрыт» или
-- «расхождение принято» можно было бы подписать причиной, которой у них не бывает. Отдельным
-- alter, а не в теле create table: повторный прогон поверх уже созданной таблицы её добавит.
alter table public.fuel_audit_month_events drop constraint if exists fuel_audit_month_events_verdict_returned;
alter table public.fuel_audit_month_events
  add constraint fuel_audit_month_events_verdict_returned check (
    reason_code <> 'verdict_returned' or kind = 'reopened');
-- `details` — всегда объект (шапка, решение 11). Отдельным alter по той же причине.
alter table public.fuel_audit_month_events drop constraint if exists fuel_audit_month_events_details_object;
alter table public.fuel_audit_month_events
  add constraint fuel_audit_month_events_details_object check (jsonb_typeof(details) = 'object');
-- Журнал месяца по порядку: статус месяца — последнее из closed/reopened, пометки — последнее
-- событие своей пары.
create index if not exists fuel_audit_month_events_org_month_idx
  on public.fuel_audit_month_events (organization_id, month, created_at);

-- Данные топлива — только в голове (230): забытый fuelOrgId — громкий отказ.
drop trigger if exists fuel_data_head_only on public.fuel_audit_month_events;
create trigger fuel_data_head_only before insert or update of organization_id on public.fuel_audit_month_events
  for each row execute function public.fuel_data_head_only();

-- Время события ставит база, а не тот, кто вставляет. На порядке created_at держится статус
-- месяца (последнее из closed/reopened) и правило fuel_month_reopen: присланное клиентом
-- '2099-01-01' у `closed` навсегда оставило бы месяц «закрытым» поверх любых `reopened`, а
-- время задним числом спрятало бы событие под более ранние. Для ВСЕХ ролей, включая
-- служебный ключ. clock_timestamp(), а не now(): события одной транзакции не должны
-- получить одно и то же время.
--
-- Имя автора тоже ставит база (шапка, решение 3): `details.actor_name` — `profiles.full_name`
-- того, чей `actor_id` (его держит политика вставки: только свой), взятое в момент записи.
-- Присланное значение ключа перезаписывается всегда: человек с правом правки топлива
-- вставляет строку и напрямую через PostgREST, и подложенное имя всплыло бы как «кто закрыл»
-- через годы, когда его аккаунта уже нет. У системного события (`actor_id` пуст) ключ
-- снимается. Остальные ключи details (plate, net_diff, no_invoice, doc_no, count, итог
-- закрытия) не трогаются. Имени в профиле нет — пустая строка, а не присланное.
-- security definer: профиль автора читается мимо RLS `profiles` — одна колонка, по первичному
-- ключу, только для строки, которую вставляет сам автор. Вызвать функцию напрямую нельзя
-- (права отозваны; триггеру они не нужны), search_path закреплён.
create or replace function public.fuel_audit_month_events_stamp()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $fn$
begin
  new.created_at := clock_timestamp();
  if new.actor_id is not null then
    new.details := coalesce(new.details, '{}'::jsonb) || jsonb_build_object('actor_name',
      coalesce((select p.full_name from public.profiles p where p.id = new.actor_id), ''));
  else
    new.details := coalesce(new.details, '{}'::jsonb) - 'actor_name';
  end if;
  return new;
end;
$fn$;
revoke all on function public.fuel_audit_month_events_stamp() from public, anon, authenticated;
drop trigger if exists fuel_audit_month_events_stamp on public.fuel_audit_month_events;
create trigger fuel_audit_month_events_stamp before insert on public.fuel_audit_month_events
  for each row execute function public.fuel_audit_month_events_stamp();

-- Страж смены организации (194) — на каждой таблице с organization_id. Право update у людей
-- здесь отозвано вовсе, но страж не должен зависеть от того, останется ли оно отозванным.
drop trigger if exists zzz_org_change_guard on public.fuel_audit_month_events;
create trigger zzz_org_change_guard before update on public.fuel_audit_month_events
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

alter table public.fuel_audit_month_events enable row level security;
drop policy if exists "fuel_audit_month_events select" on public.fuel_audit_month_events;
create policy "fuel_audit_month_events select" on public.fuel_audit_month_events for select to authenticated
  using (organization_id in (select public.fuel_read_company_ids()));
-- Подпись — своя (verified_uid, 197), причина — только ручная: системное событие с чужим
-- кодом («пришёл новый счёт») человек подделать не может, его пишет fuel_month_reopen.
drop policy if exists "fuel_audit_month_events insert" on public.fuel_audit_month_events;
create policy "fuel_audit_month_events insert" on public.fuel_audit_month_events for insert to authenticated
  with check (organization_id in (select public.fuel_edit_company_ids())
    and actor_id = (select public.verified_uid())
    and reason_code in ('manual', 'verdict_returned'));
-- Политик update и delete нет намеренно, и сами права отозваны: право без политики — тихая
-- мина (107 → 113), однажды политику добавят «чтобы работало». Ошиблись — пишут обратное
-- событие (vehicle_included, half_unaccepted, reopened), а не правят прошлое.
revoke update, delete on public.fuel_audit_month_events from authenticated, anon;
revoke insert on public.fuel_audit_month_events from anon;

-- ── 2. Системное «месяц открыт снова» ────────────────────────────────────────
-- Зовёт пересчёт находок служебным ключом, когда у закрытого месяца снова есть хвосты.
-- Возвращает, вставила ли: false — месяц не закрыт (не закрывали или уже открыт снова).
create or replace function public.fuel_month_reopen(p_org uuid, p_month date, p_code text, p_details jsonb)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_last text;
begin
  -- Коды человека (`manual`, `verdict_returned`) системному событию запрещены: по коду
  -- причины журнал отличает «открыла система» от «открыл человек, чей аккаунт удалён»
  -- (у обоих actor_id пуст).
  if p_org is null or p_month is null or coalesce(btrim(p_code), '') = ''
     or btrim(p_code) in ('manual', 'verdict_returned') then
    raise exception 'bad_request' using errcode = '22023';
  end if;
  -- Блокировка до конца транзакции: второй пересчёт того же месяца ждёт здесь и после
  -- первого видит уже `reopened`.
  perform pg_advisory_xact_lock(hashtextextended('fuel_month:' || p_org::text || ':' || p_month::text, 0));
  select e.kind into v_last
    from public.fuel_audit_month_events e
   where e.organization_id = p_org and e.month = p_month
     and e.kind in ('closed', 'reopened')
   order by e.created_at desc, e.id desc
   limit 1;
  if v_last is distinct from 'closed' then
    return false;
  end if;
  -- clock_timestamp(), а не now(): now() — начало транзакции, и у пересчёта, начавшегося
  -- раньше закрытия, `reopened` лёг бы в журнал РАНЬШЕ своего `closed` — месяц остался бы
  -- «закрыт», а следующий вызов вставил бы второй `reopened`.
  insert into public.fuel_audit_month_events
    (organization_id, month, kind, reason_code, details, actor_id, created_at)
  values
    (p_org, p_month, 'reopened', btrim(p_code), coalesce(p_details, '{}'::jsonb), null, clock_timestamp());
  return true;
end;
$fn$;
revoke all on function public.fuel_month_reopen(uuid, date, text, jsonb) from public, anon, authenticated;
grant execute on function public.fuel_month_reopen(uuid, date, text, jsonb) to service_role;

-- ── 3. Настройки: месяц начала аудита и «счета сверяем» ──────────────────────
alter table public.fuel_audit_settings
  add column if not exists audit_start_month date,
  add column if not exists reconcile_invoices boolean not null default true,
  -- Без умолчания намеренно: у существующих строк пороги «не меняли», и закрытых месяцев,
  -- которые пришлось бы заморозить, до этой миграции нет.
  add column if not exists thresholds_changed_at timestamptz;
alter table public.fuel_audit_settings drop constraint if exists fuel_audit_settings_start_month;
alter table public.fuel_audit_settings
  add constraint fuel_audit_settings_start_month check (
    audit_start_month is null or extract(day from audit_start_month) = 1);

-- Отметку смены порогов ведёт база (шапка, решение 4). Присланное значение не читается ни в
-- одной ветке. Правка: отметка двигается, только если изменилась хотя бы одна колонка-порог,
-- иначе остаётся прежней. Вставка: отметка ставится, только если пороги отличаются от
-- умолчаний схемы (литералы — из 158, они же `DEFAULT_AUDIT_SETTINGS` в коде), иначе пусто.
-- Служебный ключ не исключение. Рабочие дни — отсортированным массивом: «{6,5,4,3,2,1}» и
-- «{1,2,3,4,5,6}» для правил одно и то же. clock_timestamp(), а не now(): с отметкой
-- сравнивается время `closed` из журнала месяца, а оно — clock_timestamp() (триггер выше);
-- now() — начало транзакции, и месяц, закрытый в той же транзакции раньше правки порогов,
-- считался бы закрытым ПОСЛЕ неё.
create or replace function public.fuel_audit_settings_stamp_thresholds()
returns trigger language plpgsql set search_path = public as $fn$
declare
  v_new_days integer[] := (select array_agg(d order by d) from unnest(new.work_days) as d);
  v_old_days integer[];
begin
  if tg_op = 'INSERT' then
    new.thresholds_changed_at := case when
      row(new.a1_hours, new.a2_tank_percent, new.a3_min_liters, new.a6_from, new.a6_to, v_new_days,
          new.plausible_min, new.plausible_max, new.norm_tolerance_percent, new.p_min_days, new.p_min_km,
          new.km_tolerance_percent, new.group_min_size)
      is distinct from
      row(6, 100, 15::numeric, time '05:00', time '19:00', '{1,2,3,4,5,6}'::integer[],
          5::numeric, 35::numeric, 15, 7, 200,
          15, 6)
      then clock_timestamp() else null end;
    return new;
  end if;
  v_old_days := (select array_agg(d order by d) from unnest(old.work_days) as d);
  if row(new.a1_hours, new.a2_tank_percent, new.a3_min_liters, new.a6_from, new.a6_to, v_new_days,
         new.plausible_min, new.plausible_max, new.norm_tolerance_percent, new.p_min_days, new.p_min_km,
         new.km_tolerance_percent, new.group_min_size)
     is distinct from
     row(old.a1_hours, old.a2_tank_percent, old.a3_min_liters, old.a6_from, old.a6_to, v_old_days,
         old.plausible_min, old.plausible_max, old.norm_tolerance_percent, old.p_min_days, old.p_min_km,
         old.km_tolerance_percent, old.group_min_size) then
    new.thresholds_changed_at := clock_timestamp();
  else
    new.thresholds_changed_at := old.thresholds_changed_at;
  end if;
  return new;
end;
$fn$;
revoke all on function public.fuel_audit_settings_stamp_thresholds() from public, anon, authenticated;
drop trigger if exists fuel_audit_settings_stamp_thresholds on public.fuel_audit_settings;
create trigger fuel_audit_settings_stamp_thresholds before insert or update on public.fuel_audit_settings
  for each row execute function public.fuel_audit_settings_stamp_thresholds();

-- Фирмам, у которых заправки уже есть, начало аудита — сентябрь 2026. Заправки лежат только
-- в голове (230); условие на parent_id — страховка: строку депо отклонил бы триггер
-- «только голова» и уронил бы всю миграцию. Заданное начало не переписываем.
insert into public.fuel_audit_settings as s (organization_id, audit_start_month)
select o.id, date '2026-09-01'
  from public.organizations o
 where o.parent_id is null
   and exists (select 1 from public.fuel_transactions t where t.organization_id = o.id)
on conflict (organization_id) do update
   set audit_start_month = excluded.audit_start_month
 where s.audit_start_month is null;

-- ── 4. Находки: шесть статусов и снимок решения ──────────────────────────────
alter table public.fuel_audit_findings add column if not exists decided_details jsonb;

-- Решениям, вынесенным до этой миграции, снимок — нынешние details: иначе пересчёту не с чем
-- сравнивать, и «прикрыли одну заправку, стало шесть» по старым решениям не всплыло бы
-- никогда. Это снимок НА МОМЕНТ МИГРАЦИИ, а не на момент решения (того состояния уже нет).
-- Статус и подпись не трогаются. Идёт ролью владельца миграции без JWT — страж пропускает
-- её веткой service_role и снимок, заданный явно, не переписывает. Повторный прогон
-- заполненное не трогает.
update public.fuel_audit_findings
   set decided_details = details
 where status <> 'open' and decided_details is null;

-- Старый check объявлен в 158 прямо у колонки, имя ему дал Postgres. Снимаем по смыслу, а не
-- по угаданному имени: останься он под другим именем, новые решения молча не записывались бы.
do $chk$
declare
  r record;
begin
  for r in
    select c.conname
      from pg_constraint c
     where c.conrelid = 'public.fuel_audit_findings'::regclass
       and c.contype = 'c'
       and pg_get_constraintdef(c.oid) like '%status%'
       and pg_get_constraintdef(c.oid) like '%explained%'
  loop
    execute format('alter table public.fuel_audit_findings drop constraint %I', r.conname);
  end loop;
end
$chk$;
alter table public.fuel_audit_findings
  add constraint fuel_audit_findings_status_check
  check (status in ('open', 'ok', 'wrong_vehicle', 'violation', 'checked', 'explained'));

-- Страж update находок. Тело — из 170 дословно; добавлено только про `decided_details`
-- (три места, помечены «260»).
create or replace function public.fuel_audit_findings_guard_update()
returns trigger language plpgsql set search_path = public as $fn$
declare
  -- Действие внешнего ключа `fuel_audit_findings_transaction_id_fkey` (on delete set
  -- null): ссылка гаснет, потому что строки, на которую она указывала, больше нет.
  -- Проверяем по факту, а не по флагу сессии, — см. шапку 170.
  -- Проверка существования идёт под правами вызывающего (страж не security definer),
  -- то есть через RLS `fuel_transactions select`. Это не дыра: право обновить находку
  -- даёт политика `fuel_audit_findings update`, а она строго уже права читать заправки.
  -- Кто может дойти сюда, тот видит и строку; «не вижу» здесь не равно «нет строки».
  v_fk_unlink boolean;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role' then
    -- 260: служебный ключ пишет всё, как раньше, — и статус, и details, и сам снимок. Если
    -- при смене статуса он снимок явно не задал, ведём его за него: решение — текущие
    -- details (уже новые, если пришли тем же запросом), возврат в open — пусто. Иначе
    -- пересчёту, вернувшему находку в open, пришлось бы помнить про чистку снимка.
    if new.status is distinct from old.status
       and new.decided_details is not distinct from old.decided_details then
      new.decided_details := case when new.status = 'open' then null else new.details end;
    end if;
    return new;
  end if;
  v_fk_unlink := old.transaction_id is not null
    and new.transaction_id is null
    and not exists (select 1 from public.fuel_transactions t where t.id = old.transaction_id);
  -- Ключ, организация, правило, объект и «когда увидели впервые» не меняются никогда:
  -- на dedupe_key держится upsert пересчёта, а на first_seen_at — возраст находки.
  -- Единственная поблажка — `transaction_id`, погашенный внешним ключом: в сравнение он
  -- тогда идёт старым значением, то есть остальная строка сверяется как обычно и любое
  -- второе отличие в том же UPDATE по-прежнему роняет правку.
  if row(new.id, new.organization_id, new.rule, new.dedupe_key, new.subject_kind,
         case when v_fk_unlink then old.transaction_id else new.transaction_id end,
         new.vehicle_id, new.card_id, new.period_from, new.period_to,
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
  -- 260: снимок решения человек не пишет — его ведёт страж строкой ниже. Тот же отказ,
  -- что у details: подложенный снимок «было шесть заправок» спрятал бы от пересчёта, что
  -- данные после решения выросли.
  if new.decided_details is distinct from old.decided_details then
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
  -- 260: решение запоминает числа, по которым его вынесли; возврат в open снимок очищает.
  -- details у человека здесь не меняются (проверено выше), old и new равны.
  if new.status is distinct from old.status then
    new.decided_details := case when new.status = 'open' then null else old.details end;
  end if;
  return new;
end;
$fn$;
revoke all on function public.fuel_audit_findings_guard_update() from public, anon, authenticated;
drop trigger if exists fuel_audit_findings_guard_update on public.fuel_audit_findings;
create trigger fuel_audit_findings_guard_update before update on public.fuel_audit_findings
  for each row execute function public.fuel_audit_findings_guard_update();

comment on function public.fuel_audit_findings_guard_update() is
  'Страж update находок аудита (158). С 170 пропускает transaction_id из значения в NULL, когда заправки уже нет. С 260 ведёт decided_details: смена статуса на решение копирует details, возврат в open очищает; человек колонку не пишет.';

-- ── 5. Откат файла: защищено любое решение, не только старые значения ─────────
-- Тела — из 230 дословно; изменено одно условие в каждой (помечено «260»).
create or replace function public.delete_fuel_invoice(p_statement uuid)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $fn$
declare
  v_org uuid;
  v_uploaded timestamptz;
  v_kind text;
  v_deadline date;
  v_deleted integer;
  v_invoice uuid;
  v_reviewed integer;
begin
  select organization_id, uploaded_at, source_kind
    into v_org, v_uploaded, v_kind
    from public.fuel_statements where id = p_statement;
  if v_org is null then
    raise exception 'statement_not_found' using errcode = '22023';
  end if;
  if v_kind <> 'invoice_pdf' then
    raise exception 'not_an_invoice' using errcode = '22023';
  end if;
  -- 230: право на общее топливо компании.
  if not (v_org in (select public.fuel_edit_company_ids())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- Конец следующего квартала от загрузки.
  v_deadline := (date_trunc('quarter', v_uploaded)::date + interval '6 months' - interval '1 day')::date;
  if current_date > v_deadline then
    raise exception 'statement_too_old' using errcode = '22023';
  end if;

  -- 187: строки, которые привёз сам счёт, уходят delete'ом — и вместе с ними
  -- улики уже разобранных находок. Отказ тем же кодом, что у выписки (158):
  -- число уходит в текст, экран называет его человеку.
  -- 260: «разобрана» — любое решение (ok, wrong_vehicle, violation и старые checked,
  -- explained), то есть всё, что не open.
  select count(*) into v_reviewed
    from public.fuel_audit_findings f
   where f.organization_id = v_org
     and f.status <> 'open'
     and exists (select 1 from public.fuel_transactions t
                  where t.id = f.transaction_id and t.statement_id = p_statement);
  if v_reviewed > 0 then
    raise exception 'statement_has_reviewed_findings:%', v_reviewed using errcode = '2BP01';
  end if;

  -- Флаг держим и на удалении: строки самого счёта уходят delete'ом, а
  -- doc_statement_id у возможной «забытой» строки обнулит FK (on delete set null)
  -- тем же UPDATE, и страж должен пропустить и его.
  perform set_config('kepwise.invoice_rollback', 'on', true);

  update public.fuel_transactions
     set doc_statement_id = null, doc_net_price = null, doc_net_amount = null,
         doc_gross_amount = null, doc_vat_rate = null
   where organization_id = v_org and doc_statement_id = p_statement and statement_id <> p_statement;

  delete from public.fuel_transactions where statement_id = p_statement;
  get diagnostics v_deleted = row_count;

  -- 176: у периода может быть НЕСКОЛЬКО счетов. Убираем слагаемое этого
  -- документа и пересчитываем итог; ушло последнее — `recalc_fuel_invoice` сам
  -- удалит строку итога.
  select invoice_id into v_invoice from public.fuel_invoice_parts where statement_id = p_statement;
  if v_invoice is not null then
    delete from public.fuel_invoice_parts where statement_id = p_statement;
    perform public.recalc_fuel_invoice(v_invoice);
  else
    -- Слагаемых нет: счёт, загруженный до 176, или импорт упал до записи итога.
    -- 187: итог, у которого есть чужие слагаемые, не трогаем.
    delete from public.fuel_invoices i
     where i.statement_id = p_statement
       and not exists (select 1 from public.fuel_invoice_parts p where p.invoice_id = i.id);
  end if;
  delete from public.fuel_statements where id = p_statement;

  perform set_config('kepwise.invoice_rollback', 'off', true);
  return v_deleted;
end;
$fn$;
revoke all on function public.delete_fuel_invoice(uuid) from public, anon;
grant execute on function public.delete_fuel_invoice(uuid) to authenticated;

create or replace function public.delete_fuel_statement(p_statement uuid)
returns integer language plpgsql security definer set search_path = public as $fn$
declare
  v_org uuid; v_uploaded timestamptz; v_deleted integer; v_reviewed integer;
  v_from date; v_to date; v_kind text;
begin
  select organization_id, uploaded_at, period_from, period_to, source_kind
    into v_org, v_uploaded, v_from, v_to, v_kind
    from public.fuel_statements where id = p_statement;
  if v_org is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  -- 230: право на общее топливо компании.
  if not (v_org in (select public.fuel_edit_company_ids())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- 187: счёт убирают откатом (168/176).
  if v_kind = 'invoice_pdf' then
    raise exception 'statement_is_invoice' using errcode = '22023';
  end if;
  if v_uploaded < now() - interval '30 days' then
    raise exception 'statement_too_old' using errcode = '22023';
  end if;
  -- 187: строки, которые уже подтвердил счёт, несут деньги документа.
  if exists (select 1 from public.fuel_transactions
              where statement_id = p_statement and doc_statement_id is not null) then
    raise exception 'fuel_statement_confirmed_by_invoice' using errcode = '2BP01';
  end if;
  -- Построчные и периодные находки (158).
  -- 260: любое решение, не только старые checked и explained.
  select count(*) into v_reviewed
    from public.fuel_audit_findings f
   where f.organization_id = v_org
     and f.status <> 'open'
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
end;
$fn$;
revoke all on function public.delete_fuel_statement(uuid) from public, anon;
grant execute on function public.delete_fuel_statement(uuid) to authenticated;

-- ── 6. Хвост журнала пробега для загрузчика месяцев ──────────────────────────
-- Шаг «Пробег» (§ 3.5): у машины с заправками в месяце должно быть показание не раньше чем
-- за 7 дней до конца месяца, а расход считается от двух показаний. Загрузчику нужны три
-- числа на машину, а не журнал: момент последнего показания, момент первого и «есть ли
-- второе» (`points` — не больше 2). Машина без показаний строки не даёт.
-- Образец — fleet_month_end_odometers (222): lateral с limit 1 по индексу 157 на каждую
-- пару (локация, машина); журнал машины, переехавшей между депо, лежит в обеих локациях,
-- поэтому по локациям берём крайнее из крайних.
create or replace function public.fuel_month_odometer_tail(p_org_ids uuid[], p_vehicle_ids uuid[])
returns table (vehicle_id uuid, last_at timestamptz, first_at timestamptz, points integer)
language sql
stable
security invoker
set search_path = public
as $fn$
  select v.id, max(t.last_at), min(t.first_at), least(sum(t.points), 2)::integer
    from (select distinct u.id from unnest(p_vehicle_ids) as u(id)) v
   cross join (select distinct g.id from unnest(p_org_ids) as g(id)) o
   cross join lateral (
     select
       (select e.recorded_at from public.vehicle_odometer_entries e
         where e.organization_id = o.id and e.vehicle_id = v.id and e.voided_at is null
         order by e.recorded_at desc limit 1) as last_at,
       (select e.recorded_at from public.vehicle_odometer_entries e
         where e.organization_id = o.id and e.vehicle_id = v.id and e.voided_at is null
         order by e.recorded_at asc limit 1) as first_at,
       (select count(*) from (
          select 1 from public.vehicle_odometer_entries e
           where e.organization_id = o.id and e.vehicle_id = v.id and e.voided_at is null
           limit 2) two) as points
   ) t
   where t.last_at is not null
   group by v.id;
$fn$;

comment on function public.fuel_month_odometer_tail(uuid[], uuid[]) is
  'Хвост журнала пробега для аудита топлива по месяцам (260): по машине — последнее и первое неаннулированное показание в переданных локациях и число показаний, не больше 2. Только служебный ключ.';

revoke all on function public.fuel_month_odometer_tail(uuid[], uuid[]) from public, anon, authenticated;
grant execute on function public.fuel_month_odometer_tail(uuid[], uuid[]) to service_role;

commit;

-- Проверка (после применения) — одна строка, ожидания в комментариях:
-- select
--   to_regclass('public.fuel_audit_month_events') is not null as journal_table,                 -- true
--   (select relrowsecurity from pg_class where oid = 'public.fuel_audit_month_events'::regclass) as journal_rls, -- true
--   (select string_agg(cmd, ',' order by cmd) from pg_policies
--     where schemaname = 'public' and tablename = 'fuel_audit_month_events') as journal_policies,  -- INSERT,SELECT
--   has_table_privilege('authenticated', 'public.fuel_audit_month_events', 'UPDATE')
--     or has_table_privilege('authenticated', 'public.fuel_audit_month_events', 'DELETE')
--     or has_table_privilege('anon', 'public.fuel_audit_month_events', 'INSERT') as journal_writable, -- false
--   (select count(*) from pg_trigger where tgname = 'fuel_data_head_only' and not tgisinternal) as head_only, -- 9
--   (select count(*) from pg_trigger where tgname = 'zzz_org_change_guard'
--      and tgrelid = 'public.fuel_audit_month_events'::regclass) as org_guard,                   -- 1
--   (select count(*) from information_schema.columns where table_schema = 'public'
--      and ((table_name = 'fuel_audit_settings' and column_name in ('audit_start_month', 'reconcile_invoices', 'thresholds_changed_at'))
--        or (table_name = 'fuel_audit_findings' and column_name = 'decided_details'))) as new_columns, -- 4
--   (select count(*) from pg_trigger where tgname = 'fuel_audit_month_events_stamp'
--      and tgrelid = 'public.fuel_audit_month_events'::regclass and not tgisinternal) as stamp_trigger, -- 1
--   (select count(*) from pg_trigger where tgname = 'fuel_audit_settings_stamp_thresholds'
--      and tgrelid = 'public.fuel_audit_settings'::regclass and not tgisinternal) as thresholds_trigger, -- 1
--   has_function_privilege('authenticated', 'public.fuel_audit_settings_stamp_thresholds()', 'EXECUTE') as thresholds_fn_for_user, -- false
--   (select count(*) from pg_constraint where conrelid = 'public.fuel_audit_month_events'::regclass
--      and conname = 'fuel_audit_month_events_verdict_returned') as verdict_returned_check,     -- 1
--   (select count(*) from pg_constraint where conrelid = 'public.fuel_audit_month_events'::regclass
--      and conname = 'fuel_audit_month_events_details_object') as details_object_check,         -- 1
--   (select prosrc not like '%rule_weights%' from pg_proc
--     where proname = 'fuel_audit_settings_stamp_thresholds') as weights_not_a_threshold,       -- true
--   (select count(*) from public.fuel_audit_settings where thresholds_changed_at is not null) as stamped_on_apply, -- 0 при первом применении
--   (select count(*) from pg_constraint where conrelid = 'public.fuel_audit_settings'::regclass
--      and conname = 'fuel_audit_settings_start_month') as start_month_check,                  -- 1
--   to_regclass('public.fuel_audit_month_events_org_month_idx') is not null as journal_index,   -- true
--   has_function_privilege('service_role', 'public.fuel_month_odometer_tail(uuid[],uuid[])', 'EXECUTE') as odometer_tail_for_service, -- true
--   has_function_privilege('authenticated', 'public.fuel_audit_month_events_stamp()', 'EXECUTE') as events_stamp_for_user, -- false
--   (select prosecdef and prosrc like '%actor_name%' and proconfig::text like '%search_path=public, pg_temp%'
--      from pg_proc where oid = 'public.fuel_audit_month_events_stamp()'::regprocedure) as events_stamp_definer, -- true
--   (select count(*) from public.fuel_audit_findings
--     where status <> 'open' and decided_details is null) as verdicts_without_snapshot,           -- 0
--   (select pg_get_function_identity_arguments('public.fuel_month_reopen'::regproc)) as reopen_args, -- p_org uuid, p_month date, p_code text, p_details jsonb
--   has_function_privilege('authenticated', 'public.fuel_month_reopen(uuid,date,text,jsonb)', 'EXECUTE') as reopen_for_user, -- false
--   has_function_privilege('service_role', 'public.fuel_month_reopen(uuid,date,text,jsonb)', 'EXECUTE') as reopen_for_service, -- true
--   to_regprocedure('public.fuel_month_odometer_tail(uuid[],uuid[])') is not null as odometer_tail,   -- true
--   has_function_privilege('authenticated', 'public.fuel_month_odometer_tail(uuid[],uuid[])', 'EXECUTE') as odometer_tail_for_user, -- false
--   (select pg_get_constraintdef(oid) from pg_constraint
--     where conrelid = 'public.fuel_audit_findings'::regclass and conname = 'fuel_audit_findings_status_check') as status_check, -- шесть значений: open, ok, wrong_vehicle, violation, checked, explained
--   (select count(*) from pg_constraint where conrelid = 'public.fuel_audit_findings'::regclass
--      and contype = 'c' and pg_get_constraintdef(oid) like '%explained%') as status_checks,     -- 1
--   (select prosrc like '%decided_details%' from pg_proc where proname = 'fuel_audit_findings_guard_update') as guard_snapshot, -- true
--   (select bool_and(prosrc like '%f.status <> ''open''%') from pg_proc
--     where proname in ('delete_fuel_statement', 'delete_fuel_invoice')) as rollback_any_verdict, -- true
--   (select with_check like '%verified_uid%' and with_check like '%fuel_edit_company_ids%' from pg_policies
--     where schemaname = 'public' and tablename = 'fuel_audit_month_events' and cmd = 'INSERT') as insert_signed, -- true: подпись своя (197) и право правки топлива
--   (select prosecdef from pg_proc where oid = 'public.fuel_month_reopen(uuid,date,text,jsonb)'::regprocedure) as reopen_definer, -- true
--   (select string_agg(conname, ',' order by conname) from pg_constraint
--     where conrelid = 'public.fuel_audit_month_events'::regclass and conname in (
--       'fuel_audit_month_events_kind', 'fuel_audit_month_events_half',
--       'fuel_audit_month_events_vehicle', 'fuel_audit_month_events_reason')) as journal_checks, -- fuel_audit_month_events_half,fuel_audit_month_events_kind,fuel_audit_month_events_reason,fuel_audit_month_events_vehicle
--   (select count(*) from public.organizations o where o.parent_id is null
--      and exists (select 1 from public.fuel_transactions t where t.organization_id = o.id)
--      and not exists (select 1 from public.fuel_audit_settings s
--                       where s.organization_id = o.id and s.audit_start_month is not null)) as firms_without_start; -- 0
