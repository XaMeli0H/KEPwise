# ДТП и штрафы — план фазы 2 (Unfallbericht)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Водитель на обочине заводит ДТП с телефона за минуту: машина и момент подставляют водителя тем же правилом, что у штрафа, место берётся с GPS одним касанием (а отказ — не тупик, а текстовое поле), вторая сторона, свидетели и подписи сохраняются каждый своим шагом — потерянная связь не стирает введённое. Утром в конторе к ДТП прицепляют акт повреждений, заведённый вечером обычным потоком, программа сама называет полис (своё важнее флотского, Vollkasko при своей вине, Haftpflicht при чужой) и снимает франшизу снимком, «сообщить страховой в 7 дней» приходит напоминанием ответственному, а Europäischer Unfallbericht собирается по-немецки в PDF — в том числе когда вторая сторона уехала не подписав.

**Architecture:** Одна миграция 164 (`accidents`, `accident_signatures`, `accident_damage_inspections`, RLS в форме 116, страж удаления, дописанный `move_vehicle_to_location`). Чистая логика — четыре модуля в `src/lib/incidents/*.ts` с колокейт-тестами Vitest. Чтение полисов и актов повреждений — узкое служебное чтение после гарда в том же `lookup-server.ts`, что и машины с людьми (политики чужих таблиц не расширяем, спек § 3.1а). Server actions — `src/lib/actions/accidents.ts`, поблочно: каждый шаг потока сохраняется отдельно. PDF — свой документ `@react-pdf/renderer` в `src/lib/reports/unfallbericht/`, на общих шрифтах и общем растеризаторе эскиза. Напоминания — чистый блок `src/lib/reminders/accidents-block.ts` по образцу `fines-block.ts`.

**Tech Stack:** Next.js 16 App Router, React 19, Supabase (Postgres + RLS + Storage), `@react-pdf/renderer`, sharp, Vitest, Tailwind.

**Spec:** `docs/superpowers/specs/2026-09-20-incidents-design.md` — читать вместе с планом. Разделы 3.1а, 3.2, 3.3, 5.1–5.5, 6 и 7 — решения прогулки, исполнять буквально, не переизобретать.

**Фаза 1 — образец, а не справка.** `docs/superpowers/plans/2026-09-20-incidents-fines.md` и код `src/lib/incidents/*`, `src/lib/actions/fines.ts`, `src/app/(app)/incidents/**` уже решили половину задач этой фазы (гарды, служебное чтение, подсказка водителя, пометка «ошибочный», файлы в бакете). Переиспользовать, а не писать заново.

---

## Global Constraints

- **Модуль — тот же `incidents`.** Чтение: `organization_id in (select public.module_org_ids('incidents'))` в RLS и `hasModuleAccess(session, "incidents")` на страницах. Запись: `edit_org_ids('incidents')` в RLS и `canEditModule(session, "incidents")` в actions. Админ и владелец уже внутри обоих хелперов (`supabase/migrations/20260912180000_116_rls_set_returning_helpers.sql:44-70`) — отдельной ветки «или админ» писать не надо. Нового ключа модуля, нового значения `responsibility_category` и новой категории напоминаний фаза 2 НЕ заводит: `incidents` и `incident` заведены в 162/163 (`src/lib/reminders/query.ts:64`, `:145`).
- **RLS — только set-returning хелперы 116** (`member_org_ids()`, `module_org_ids(text)`, `edit_org_ids(text)`, `admin_org_ids()`). Скалярные `current_user_has_module` — никогда: перф-инцидент 12.09 описан в шапке 116.
- **Ошибки из server actions — `new ActionError("код")`** из `src/lib/actions/action-error.ts`, на клиенте `errorCode(e)` из `@/lib/i18n/action-errors`. `throw new Error` в прод-сборке теряет текст. Сторож — `src/lib/qa/action-error.test.ts`. Новый код без строки в `src/lib/i18n/action-errors.ts` покажет человеку «Ошибка».
- **Даты «сегодня»** на сервере — `todayIn(session.organization.timezone)` (`src/lib/i18n/datetime.ts:160`), день произвольного момента — `dateIn(iso, tz)` (`:137`), в клиентских формах — `localToday()` (`src/lib/i18n/local-date.ts:11`). `new Date().toISOString().slice(0,10)` запрещён сторожем `src/lib/qa/utc-dates.test.ts`. Момент из `<input type="datetime-local">` переводится в UTC ЯВНО через `localToUtcIso(local, tz)` (`src/lib/fuel-audit/normalize.ts:43`) — на Vercel пояс процесса UTC, и берлинское «23:50» уехало бы в следующие сутки.
- **Выборки растущих таблиц — `readAll`** из `src/lib/supabase/paged.ts`. `accidents` вносится в список `GROWING` сторожа `src/lib/qa/unbounded-select.test.ts:23-41` в задаче 2, ДО первой выборки.
- **`.delete()` и `.update()`, от результата которых зависит логика, — с `.select("id")`**: отказ RLS даёт ноль строк без ошибки. Сторож — `src/lib/qa/delete-result.test.ts`.
- **i18n — паритет 6 локалей сразу:** `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`. Сторожа: `messages.test.ts`, `keys-exist.test.ts`, `glossary.test.ts`. Немецкие термины бланка (`Unfallbericht`, `Anhörungsbogen`, `Selbstbeteiligung`, `Haftpflicht`, `Vollkasko`) — по глоссарию `docs/i18n-glossary.md`, без перевода.
- **Каждый `trackAction(session, "имя", …)` обязан иметь ключ в `ACTION_LABEL_KEYS`** (`src/lib/activity/event-labels.ts`) — и наоборот: сторож `src/lib/activity/event-labels.test.ts:107-123` падает и на неописанном имени, и на неиспользуемом ключе. Список путей `PATH_LABEL_KEYS` править НЕ надо: `["/incidents", "incidents"]` (`src/lib/activity/aggregate.ts:29`) ловит и `/incidents/accidents` по префиксу (`pathLabelKey`, `:40-43`).
- **Миграции в облако применяет владелец сам** через SQL Editor, полным текстом в чат, **до** пуша зависимого кода. Файлы всё равно лежат в `supabase/migrations/` для `npm run db:reset`. Правка применённой миграции запрещена хуком. Очередь: **162 → 163 → 164** (162 и 163 в облаке ещё НЕ применены).
- **Справочник ассистента правится в том же коммите, что и новый экран** (`src/lib/assistant/app-guide.ts`); карта берётся из `qa/map.json`, поэтому после нового маршрута — `npm run qa:map`. Иначе падает `src/lib/assistant/app-guide.test.ts:48`. Витрина ассистента (`datasets.ts`) в этой фазе НЕ трогается — спек § 4.3 относит её к фазе 3, и счётчики `datasets.test.ts` остаются как есть.
- **`view` не скрывает суммы** (спек § 6, находка B4): RLS работает строками, разница между `view` и `edit` — только право менять. В `audit_log` пишем **без сумм, имён и данных второй стороны**: политика `members can read audit log` (116:141-144) открывает журнал любому члену фирмы.
- **Без права — пустое место, а не ноль** (спек § 6, находка A2). Строка «ДТП: N» в карточке машины рисуется только при `hasModuleAccess(session, "incidents")`. Ноль у того, кто не видит строк, прочтут как факт.
- **Персональные данные третьих лиц — новая категория субъектов в продукте.** До фазы 2 KEPwise хранил данные только своих сотрудников и пользователей (`src/app/legal/avv/page.tsx:34`: «Kreis der Betroffenen: Beschäftigte/Fahrer des Verantwortlichen sowie Nutzer der Anwendung»). `accidents.other_name / other_address / other_insurer / other_policy_number / other_plate` и `witnesses jsonb` — это данные ЛЮДЕЙ, которые не работают в фирме и согласия не давали. Юридический пакет и экраны правятся вместе с кодом, а не «потом»: в каждой затронутой задаче это отдельный нумерованный пункт (задачи 1, 5, 6, 7, 8, 11, 12). Правовое основание — ст. 6(1)(f) DSGVO (Schadensregulierung), срок хранения — по `docs/legal/Loeschkonzept.md`.
- Никаких `select("*")` в payload страниц — явные списки колонок. Независимые запросы страницы — волной `Promise.all`.
- После `npm run db:reset` — `docker restart supabase_kong_kepwise`, иначе сид падает с 502 (скилл `local-stack`).
- Проверка текстов ошибок и поведения — прод-сборкой: `npm run build && PORT=3100 npm run start`.

---

## Структура файлов

| Файл | Ответственность |
|---|---|
| `supabase/migrations/20260920170000_164_incidents_accidents.sql` | `accidents`, `accident_signatures`, `accident_damage_inspections`, RLS, страж удаления, `move_vehicle_to_location` |
| `src/types/database.ts` | `Accident`, `AccidentSignature`, `AccidentDamageLink`, `AccidentFault`, `AccidentSignatureRole`, `Witness` |
| `src/lib/incidents/accident-status.ts` + `.test.ts` | `accidentStatus`, `accidentBucket` — статус из дат, корзина чипа |
| `src/lib/incidents/accident-deadlines.ts` + `.test.ts` | `accidentDeadlines`, `insurerDueOn` — «сообщить страховой в 7 дней» |
| `src/lib/incidents/insurer.ts` + `.test.ts` | `suggestAccidentPolicy` — покрытие с приоритетом Vollkasko/Haftpflicht + снимок франшизы |
| `src/lib/incidents/accident-signatures.ts` + `.test.ts` | `latestSignatures`, `reportReadiness` — комплект подписей для сборки PDF |
| `src/lib/incidents/accident-labels.ts` | карты ключей: вина, статус, корзина, роль подписи |
| `src/lib/incidents/lookup-server.ts` | **+** `incidentsPolicies`, `incidentsDamageActs` (служебное чтение после гарда) |
| `src/lib/actions/accidents.ts` | все server actions ДТП + гарды + журнал |
| `src/app/(app)/incidents/accidents/page.tsx` | список с чипами и поиском |
| `src/app/(app)/incidents/accidents/new/page.tsx` | первый шаг потока «на месте» |
| `src/app/(app)/incidents/accidents/[id]/page.tsx` | карточка / продолжение потока |
| `src/components/incidents/accident-*.tsx` | поблочные клиентские формы, GPS, подписи, связь с актами |
| `src/lib/reports/unfallbericht/document.tsx` | раскладка синего бланка (только React, без I/O) |
| `src/lib/reports/unfallbericht/build-server.ts` | сбор данных, картинки, рендер, загрузка в `documents` |
| `src/lib/reports/unfallbericht/file-name.ts` + `.test.ts` | имя файла `unfallbericht-<дата>.pdf` |
| `src/lib/reminders/accidents-block.ts` + `.test.ts` | напоминания категории `incident` |
| `next.config.ts` | `Permissions-Policy: geolocation=(self)`, трассировка шрифтов |

---

### Task 1: Миграция 164

**Files:**
- Create: `supabase/migrations/20260920170000_164_incidents_accidents.sql`

**Interfaces:**
- Consumes: `public.member_org_ids()`, `public.module_org_ids(text)`, `public.edit_org_ids(text)` (116), `public.set_updated_at()`, таблицы `vehicles`, `employees`, `insurance_policies` (091), `vehicle_damage_inspections` (044).
- Produces: `public.accidents`, `public.accident_signatures`, `public.accident_damage_inspections`; триггер `accidents_guard_delete`; переписанная `public.move_vehicle_to_location`.

**Почему один файл и почему без политик бакета.** Новых значений enum фаза 2 не заводит (`responsibility_category` получил `incidents` в 163), поэтому второй файл не нужен. Политики `storage.objects` тоже не нужны: 162 уже открыла ВЕСЬ второй сегмент `incidents` в бакете `documents` праву модуля (`162:187-193` на чтение, `162:214-222` на загрузку), и путь `<org>/incidents/accidents/<id>/unfallbericht-….pdf` попадает под них по построению. Подписи живут в бакете `signatures` с политиками 044/060 — «любой член фирмы читает» (`044:123-131`); спек § 3.4 принимает это осознанно: подпись второй стороны и так уходит ей на руки в PDF. Проверить оба утверждения запросом (шаг 4), а не на веру.

- [ ] **Шаг 1: Написать 164**

```sql
-- 164. ДТП (Unfallbericht) — вторая половина раздела «ДТП и штрафы».
--
-- Сегодня ДТП оформляется на бумаге (синий бланк Europäischer Unfallbericht),
-- потом перепечатывается, страховой сообщают по памяти (срок — 7 дней),
-- повреждения заводятся отдельным актом, ремонт — отдельно, а какой полис
-- покрывает машину — вспоминают. Всё это в программе уже есть по частям;
-- 164 добавляет только то, чего нет: само происшествие и его связи.
--
-- Право — тот же `incidents`, что у штрафов (162). Нового ключа модуля нет:
-- хелперы 116 принимают ключ параметром, перечня модулей в базе нет нигде.
--
-- ПЕРСОНАЛЬНЫЕ ДАННЫЕ ТРЕТЬИХ ЛИЦ. Колонки other_* и witnesses — первые в
-- продукте данные людей, которые в фирме НЕ работают и согласия не давали.
-- Основание — ст. 6(1)(f) DSGVO (Geltendmachung und Abwehr von Ansprüchen
-- aus dem Unfall), срок хранения — по docs/legal/Loeschkonzept.md вместе с
-- перепиской по страховому случаю. Поэтому:
--   • читает их ТОЛЬКО модуль incidents — не «любой член фирмы», как documents
--     до 121/162; правило то же, что у Bußgeldbescheid;
--   • в audit_log они не попадают НИКОГДА (журнал читает любой член фирмы,
--     116:141-144) — там только факт «поле изменено»;
--   • в витрину ассистента (ai_*) не попадают вовсе: витрины у раздела нет и в
--     фазе 3 данные второй стороны в неё не выносятся.
--
-- Статус ДТП, как и статус штрафа, НЕ хранится: он выводится из дат чистой
-- функцией accidentStatus. Хранить его рядом с датами значит однажды получить
-- «урегулировано» без даты урегулирования.
--
-- ДТП НЕ УДАЛЯЕТСЯ вовсе (спек § 7, в отличие от штрафа): документ уходит
-- страховой в первые дни, и запись, по которой уже собран Unfallbericht,
-- стирать нечем. Ошибка помечается voided_at + причиной.
begin;
set local lock_timeout = '5s';

create table public.accidents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- on delete restrict, как у fines: каскад стёр бы страховой случай вместе с
  -- машиной, а машину после ДТП как раз и списывают.
  vehicle_id uuid not null references public.vehicles (id) on delete restrict,
  -- Момент — timestamptz: столкновение в 23:50 по Берлину принадлежит
  -- берлинскому дню, а день считает приложение (спек § 7).
  occurred_at timestamptz not null,
  driver_id uuid references public.employees (id) on delete restrict,
  -- Те же пять исходов, что у штрафа (спек § 3.2): правило подсказки одно на
  -- продукт, и значения обязаны совпадать — иначе статистика достоверности
  -- разъедется между двумя таблицами.
  driver_source text check (driver_source in ('plan','assignment','current','manual')),

  -- ── Место ────────────────────────────────────────────────────────────────
  -- Текст обязателен по смыслу, но не по констрейнту: первый шаг потока «на
  -- месте» сохраняется до того, как человек успел что-то напечатать, и
  -- отказать ему в сохранении значит потерять момент и машину.
  location_text text not null default '',
  -- GPS браузера. Отдельными числами, а не point: по ним ничего не ищут, зато
  -- их показывают ссылкой на карту и печатают в бланк.
  lat double precision check (lat is null or (lat >= -90 and lat <= 90)),
  lng double precision check (lng is null or (lng >= -180 and lng <= 180)),
  -- Обе координаты или ни одной: одна широта без долготы — не место, а мусор.
  constraint accidents_latlng_pair check ((lat is null) = (lng is null)),

  description text not null default '',
  police_called boolean not null default false,
  police_case_number text not null default '',
  -- Номер дела полиции без вызова полиции — след ошибки ввода, а не факт.
  constraint accidents_police_case check (police_called or police_case_number = ''),

  -- ── Вторая сторона (ПДн третьих лиц, см. шапку) ──────────────────────────
  -- Отдельными полями, а не одной строкой: по номеру и страховой потом ищут —
  -- тот же принцип, что в 144 (other_party_name/plate/insurer).
  other_name text not null default '',
  other_address text not null default '',
  other_insurer text not null default '',
  other_policy_number text not null default '',
  other_make text not null default '',
  other_plate text not null default '',
  -- Свидетели: [{ "name": "...", "contact": "..." }]. jsonb, а не таблица: их
  -- не ищут, не считают и не связывают ни с чем — только печатают в бланк.
  witnesses jsonb not null default '[]'::jsonb,
  constraint accidents_witnesses_array check (jsonb_typeof(witnesses) = 'array'),

  -- ── Вина ─────────────────────────────────────────────────────────────────
  -- Та же тройка, что в 144, чтобы повреждение и ДТП не спорили друг с другом.
  fault text not null default 'unknown' check (fault in ('ours','third_party','unknown')),

  -- ── Страховая и деньги ───────────────────────────────────────────────────
  -- on delete set null: полис удалят (расторгли, завели заново) — ДТП остаётся,
  -- и снимок франшизы вместе с ним. Каскад стёр бы страховой случай.
  policy_id uuid references public.insurance_policies (id) on delete set null,
  -- Снимок Selbstbeteiligung на момент ДТП: полис потом продлевают с другой
  -- франшизой, а платили мы по той, что действовала (спек § 5.1).
  deductible numeric(10,2) check (deductible is null or deductible >= 0),
  insurer_amount numeric(12,2) check (insurer_amount is null or insurer_amount >= 0),
  company_amount numeric(12,2) check (company_amount is null or company_amount >= 0),
  insurer_reported_on date,
  settled_on date,
  -- Урегулировано без сообщения страховой — противоречие: значит одну из дат
  -- поставили не глядя, и срок в ленте погас молча.
  constraint accidents_settled_needs_report check (settled_on is null or insurer_reported_on is not null),

  -- Последний собранный PDF. Пересборка кладёт НОВЫЙ файл рядом (старый мог
  -- уже уйти страховой), поэтому здесь указатель, а не история (спек § 5.3).
  report_path text,
  report_built_at timestamptz,

  voided_at timestamptz,
  voided_by uuid references auth.users (id) on delete set null,
  void_reason text,

  note text not null default '',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- Источник без водителя — бессмыслица (то же правило, что в 162).
  constraint accidents_source_needs_driver check (driver_id is not null or driver_source is null),
  constraint accidents_void_reason check (
    voided_at is null or length(btrim(coalesce(void_reason, ''))) > 0),
  constraint accidents_voided_pair check ((voided_at is null) = (voided_by is null))
);

create index accidents_org_idx on public.accidents (organization_id);
create index accidents_org_occurred_idx on public.accidents (organization_id, occurred_at desc);
create index accidents_org_vehicle_idx on public.accidents (organization_id, vehicle_id, occurred_at desc);
create index accidents_org_driver_idx on public.accidents (organization_id, driver_id, occurred_at desc);
-- Живой срок «сообщить страховой»: лента напоминаний спрашивает именно это.
create index accidents_org_unreported_idx on public.accidents (organization_id, occurred_at)
  where voided_at is null and insurer_reported_on is null;

comment on column public.accidents.deductible is
  'Снимок Selbstbeteiligung полиса НА МОМЕНТ ДТП: полис продлевают с другой франшизой, а платили по той, что действовала.';
comment on column public.accidents.other_name is
  'Персональные данные третьего лица (не сотрудника). Ст. 6(1)(f) DSGVO — Schadensregulierung. Срок хранения — docs/legal/Loeschkonzept.md. В audit_log и витрины ассистента не попадает.';
comment on column public.accidents.witnesses is
  'Свидетели: [{name, contact}] — персональные данные третьих лиц, см. комментарий к other_name.';
comment on column public.accidents.fault is
  'ours | third_party | unknown — та же тройка, что в 144: повреждение и ДТП не должны спорить.';

-- ── Подписи ──────────────────────────────────────────────────────────────────
-- По образцу подписей актов повреждений (044): улика, только вставка и чтение.
-- Уникальности по (accident_id, role) НЕТ намеренно: подпись на обочине
-- выходит смазанной, и переподписать надо уметь. Правки у улики быть не может
-- (политики update нет по устройству), поэтому переподпись — НОВАЯ строка, а
-- PDF берёт последнюю по signed_at (latestSignatures). Старый файл остаётся:
-- в бакете signatures удаления нет ни у кого, и это правильно.
create table public.accident_signatures (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  accident_id uuid not null references public.accidents (id) on delete cascade,
  role text not null check (role in ('driver','other_party')),
  signer_name text not null default '',
  signature_path text not null,
  signed_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null
);
create index accident_signatures_org_idx on public.accident_signatures (organization_id);
create index accident_signatures_accident_idx on public.accident_signatures (accident_id, role, signed_at desc);

-- ── Связь с актами повреждений ───────────────────────────────────────────────
-- ОТДЕЛЬНАЯ таблица, а не колонка accident_id в акте (спек § 5.1, находка A5).
-- У актов повреждений есть только вставка и чтение — политики правки нет ПО
-- УСТРОЙСТВУ (077:37-46, 116:662-664), — поэтому колонку можно было бы
-- проставить лишь в момент создания акта. А порядок событий обратный: водитель
-- отмечает повреждения вечером обычным потоком, ДТП заводят утром. Отдельная
-- таблица связывает в любом порядке и позволяет несколько актов на одно ДТП.
--
-- Удаление связи РАЗРЕШЕНО (в отличие от самого ДТП): связь — указатель, а не
-- улика. Прицепили не тот акт — отцепили; сам акт при этом не меняется вовсе.
create table public.accident_damage_inspections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  accident_id uuid not null references public.accidents (id) on delete cascade,
  inspection_id uuid not null references public.vehicle_damage_inspections (id) on delete cascade,
  linked_by uuid references auth.users (id) on delete set null,
  linked_at timestamptz not null default now(),
  unique (accident_id, inspection_id)
);
create index accident_damage_inspections_org_idx on public.accident_damage_inspections (organization_id);
create index accident_damage_inspections_inspection_idx on public.accident_damage_inspections (inspection_id);

create trigger accidents_set_updated_at
  before update on public.accidents
  for each row execute function public.set_updated_at();

-- ── Страж удаления ───────────────────────────────────────────────────────────
-- ДТП не удаляется никогда: по нему уже мог уйти Unfallbericht страховой, и
-- запись — часть переписки по страховому случаю. Ошибка помечается voided_at.
-- Экран объясняет это словами, но держит правило база.
create or replace function public.accidents_guard_delete()
returns trigger language plpgsql
as $$
begin
  raise exception 'accident_not_deletable' using errcode = '42501';
end;
$$;
revoke all on function public.accidents_guard_delete() from public, anon, authenticated;

drop trigger if exists accidents_guard_delete on public.accidents;
create trigger accidents_guard_delete
  before delete on public.accidents
  for each row execute function public.accidents_guard_delete();

-- ── Права ────────────────────────────────────────────────────────────────────
alter table public.accidents enable row level security;
alter table public.accident_signatures enable row level security;
alter table public.accident_damage_inspections enable row level security;

grant select, insert, update, delete on public.accidents to authenticated;
grant select, insert on public.accident_signatures to authenticated;
grant select, insert, delete on public.accident_damage_inspections to authenticated;

-- Форма 116 (set-returning), не форма 091.
create policy "accidents select" on public.accidents
  for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('incidents')));

create policy "accidents write" on public.accidents
  for all to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('incidents')))
  with check (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('incidents')));

-- Подписи: вставка и чтение, без update и delete — улика (044).
create policy "accident signatures select" on public.accident_signatures
  for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('incidents')));

create policy "accident signatures insert" on public.accident_signatures
  for insert to authenticated
  with check (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('incidents')));

create policy "accident damage links select" on public.accident_damage_inspections
  for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('incidents')));

create policy "accident damage links insert" on public.accident_damage_inspections
  for insert to authenticated
  with check (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('incidents')));

create policy "accident damage links delete" on public.accident_damage_inspections
  for delete to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('incidents')));

commit;
```

- [ ] **Шаг 2: Дописать `move_vehicle_to_location`**

Тело функции — **копия из 162 целиком** (`supabase/migrations/20260920150000_162_incidents_fines.sql:241-367`, `create or replace` требует всего тела), добавлены ровно три оператора. Фаза 1 сама записала это как стык № 7 своего плана, и врать себе тут нельзя: ДТП про машину, и в её карточке после переезда оно обязано остаться.

Внутрь той же транзакции 164 (перед `commit;`), строки добавляются рядом с `-- 162: штраф едет за машиной.`:

```sql
  -- 164: ДТП едет за машиной. При переезде ЧЕЛОВЕКА ДТП остаётся с машиной, а
  -- driver_id продолжает указывать на него — как и у штрафа.
  update public.accidents set organization_id = p_target where vehicle_id = p_vehicle;
```

и в блок «Дочерние таблицы без vehicle_id — через родителя» (после `-- 162: файлы штрафа — через родителя.`):

```sql
  -- 164: подписи и связи с актами — через родителя.
  update public.accident_signatures s set organization_id = p_target
    from public.accidents a
   where a.id = s.accident_id and a.vehicle_id = p_vehicle;
  update public.accident_damage_inspections l set organization_id = p_target
    from public.accidents a
   where a.id = l.accident_id and a.vehicle_id = p_vehicle;
```

Файлы в бакете при переезде НЕ двигаются (их путь несёт СТАРЫЙ `<org>`) — это существующее поведение всех модулей, и `unfallbericht-….pdf` наследует его. Заметить это в комментарии: подписанная ссылка после переезда всё равно работает, потому что читает её политика по второму сегменту `incidents` и первому — `module_org_ids('incidents')`, а человек из другой локации той же компании в список `module_org_ids` не входит. **Занести в «Стыки»** как известное ограничение, а не чинить здесь.

- [ ] **Шаг 3: Прогнать локально**

```
npm run db:reset && docker restart supabase_kong_kepwise && npm run seed
```

Падение `db:reset` на 164 читать по строке ошибки, а не гадать: чаще всего это опечатка в имени хелпера или ссылка на таблицу, которой ещё нет в этой транзакции.

- [ ] **Шаг 4: Проверить политики и стража запросом** (локальный psql, НЕ на веру)

1. Страж удаления: `delete from accidents where id = '<id>';` под ролью `authenticated` с правом `edit` → ошибка `accident_not_deletable`, ноль удалённых строк.
2. Пометка вместо удаления: `update accidents set voided_at = now(), voided_by = '<uid>', void_reason = 'не наша машина' where id = '<id>';` → одна строка.
3. Констрейнт причины: тот же update без `void_reason` → отказ `accidents_void_reason`.
4. Чтение без модуля: сессия члена фирмы БЕЗ `incidents` → `select count(*) from accidents` даёт 0 строк и не ошибку (это и есть «нет права — нет строки»).
5. Бакет: `select * from storage.objects where bucket_id='documents' and (storage.foldername(name))[2]='incidents'` под сессией с `incidents: view` — видно; под сессией без модуля — пусто. Подтверждает, что путь `accidents/` уже покрыт политиками 162 и новых писать не надо.
6. Переезд: `select public.move_vehicle_to_location('<vehicle>','<depot>')` на машине с ДТП, подписью и связью → после вызова у всех трёх строк `organization_id` = депо.

- [ ] **Шаг 5: Персональные данные — зафиксировать в реестре сразу**

Не «в конце», а здесь, пока в голове свежо, какие именно колонки завелись. В `docs/legal/Verzeichnis-Verarbeitungstaetigkeiten.md` — новая строка таблицы «Категории обработки»:

| Деятельность | Категории данных | Категории субъектов | Получатели | Срок хранения | Меры (TOM) |
|---|---|---|---|---|---|
| ДТП и страховые случаи (Unfallbericht) | место и обстоятельства ДТП; данные второй стороны (имя, адрес, страховая, номер полиса, госномер); свидетели (имя, контакт); подписи | **третьи лица (Unfallgegner) и свидетели**, сотрудники-водители | страховая компания клиента (по поручению) | по Löschkonzept (переписка по страховому случаю) | RLS по модулю `incidents`, приватный бакет, подписи только на вставку |

Строка «Betroffene» реестра до этого знала только сотрудников — именно поэтому пункт стоит в первой задаче, а не в двенадцатой. Окончательные формулировки AVV и `/datenschutz` — задача 12, но реестр правится там, где заводятся колонки.

- [ ] **Шаг 6: Проверки и коммит**

```
npm run lint && npm run test:run
```

Коммит: `feat(incidents): миграция 164 — ДТП, подписи, связь с актами повреждений`.
Текст 164 — владельцу в чат для SQL Editor облака (после 162 и 163).

---

### Task 2: Типы, ярлыки и регистрация раздела

**Files:**
- Modify: `src/types/database.ts`, `src/lib/qa/unbounded-select.test.ts`, `src/app/(app)/incidents/page.tsx`
- Create: `src/lib/incidents/accident-labels.ts`

**Interfaces:** Consumes Task 1. Produces типы `Accident`, `AccidentSignature`, `AccidentDamageLink`, `AccidentFault`, `Witness`; карты ключей подписей; живая плитка ДТП в хабе.

- [ ] **Шаг 1: Типы** — в `src/types/database.ts` рядом с блоком `// --- Штрафы (миграция 162) ---` (строки 1591-1645):

```ts
// --- ДТП (миграция 164) ---

/** Чья вина — та же тройка, что у дозаполнения акта повреждений (144). */
export type AccidentFault = "ours" | "third_party" | "unknown";

/** Подпись водителя обязательна для сборки PDF, второй стороны — нет (спек § 2.4). */
export type AccidentSignatureRole = "driver" | "other_party";

/** Свидетель: только имя и контакт — ПДн третьего лица, лишнего не храним. */
export interface Witness {
  name: string;
  contact: string;
}

export interface Accident {
  id: string;
  organization_id: string;
  vehicle_id: string;
  occurred_at: string;
  driver_id: string | null;
  /** Те же значения, что у штрафа: правило подсказки одно на продукт. */
  driver_source: FineDriverSource | null;
  location_text: string;
  lat: number | null;
  lng: number | null;
  description: string;
  police_called: boolean;
  police_case_number: string;
  /** ПДн ТРЕТЬЕГО ЛИЦА: в журнал событий и витрины ассистента не попадает. */
  other_name: string;
  other_address: string;
  other_insurer: string;
  other_policy_number: string;
  other_make: string;
  other_plate: string;
  /** ПДн третьих лиц, см. other_name. */
  witnesses: Witness[];
  fault: AccidentFault;
  policy_id: string | null;
  /** Снимок Selbstbeteiligung на момент ДТП — полис потом меняется. */
  deductible: number | null;
  insurer_amount: number | null;
  company_amount: number | null;
  insurer_reported_on: string | null;
  settled_on: string | null;
  report_path: string | null;
  report_built_at: string | null;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
  note: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface AccidentSignature {
  id: string;
  organization_id: string;
  accident_id: string;
  role: AccidentSignatureRole;
  signer_name: string;
  signature_path: string;
  signed_at: string;
  created_by: string | null;
}

export interface AccidentDamageLink {
  id: string;
  organization_id: string;
  accident_id: string;
  inspection_id: string;
  linked_by: string | null;
  linked_at: string;
}
```

- [ ] **Шаг 2: Сторож растущих таблиц** — `src/lib/qa/unbounded-select.test.ts`, в массив `GROWING` (строки 23-41), рядом со строкой про `fines`:

```ts
  // ДТП (164): на большом парке это десятки строк в год, но живут они годами и
  // потолка на организацию у них нет — тот же случай, что у штрафов.
  "accidents",
```

Ставится ДО первой выборки (задача 7), иначе сторож упадёт уже после того, как код написан.

- [ ] **Шаг 3: Ярлыки** — `src/lib/incidents/accident-labels.ts` по образцу `fine-labels.ts` (только КЛЮЧИ словаря, локаль знает страница):

```ts
// src/lib/incidents/accident-labels.ts — подписи ДТП одной картой на продукт.
import type { AccidentFault, AccidentSignatureRole } from "@/types/database";
import type { AccidentBucket, AccidentStatus } from "./accident-status";

export const ACCIDENT_FAULT_KEY: Record<AccidentFault, string> = {
  ours: "accFaultOurs",
  third_party: "accFaultThird",
  unknown: "accFaultUnknown",
};

export const ACCIDENT_STATUS_KEY: Record<AccidentStatus, string> = {
  voided: "accStVoided",
  settled: "accStSettled",
  reported: "accStReported",
  ready: "accStReady",
  draft: "accStDraft",
};

export const ACCIDENT_BUCKET_KEY: Record<AccidentBucket, string> = {
  to_report: "accChipToReport",
  in_progress: "accChipInProgress",
  closed: "accChipClosed",
};

export const ACCIDENT_ROLE_KEY: Record<AccidentSignatureRole, string> = {
  driver: "accSignDriver",
  other_party: "accSignOther",
};
```

- [ ] **Шаг 4: Плитка хаба вместо «скоро»** — `src/app/(app)/incidents/page.tsx`: убрать `<ComingSoonItem …>` (строки 27-33) и импорт `ComingSoonItem`, поставить:

```tsx
      <HubLink href="/incidents/accidents" icon="shield" title={t(locale, "incAccidents")} />
```

Ключ `incAccidentsSoon` из словаря **не удалять руками** — пройтись сторожем `keys-exist.test.ts`: если ключ больше нигде не используется, удалить его в задаче 12 одной пачкой с остальной уборкой.

- [ ] **Шаг 5: i18n-минимум этой задачи** (остальное — задача 12):

```
npm run i18n:add -- accFaultOurs "Unser Fahrer" "Наш водитель" "Șoferul nostru" "Our driver" "Bizim sürücü" "Nasz kierowca"
npm run i18n:add -- accFaultThird "Gegenseite" "Вторая сторона" "Cealaltă parte" "Other party" "Karşı taraf" "Druga strona"
npm run i18n:add -- accFaultUnknown "Nicht geklärt" "Не установлена" "Neclarificat" "Not established" "Belirlenmedi" "Nieustalona"
```

- [ ] **Шаг 6: Проверки и коммит**

```
npm run lint && npm run test:run
```

Коммит: `feat(incidents): типы ДТП, ярлыки и живая плитка раздела`.

---

### Task 3: Чистая логика — статус, срок, страховая, подписи

**Files:**
- Create: `src/lib/incidents/accident-status.ts` + `.test.ts`, `src/lib/incidents/accident-deadlines.ts` + `.test.ts`, `src/lib/incidents/insurer.ts` + `.test.ts`, `src/lib/incidents/accident-signatures.ts` + `.test.ts`

**Interfaces:**
- Consumes: `coverageForVehicle`, `PolicyLite` (`src/lib/insurance/coverage.ts:48`, `:8-16`), `daysBetween` (`src/lib/incidents/fine-deadlines.ts:40`).
- Produces: `accidentStatus`, `accidentBucket`, `accidentDeadlines`, `insurerDueOn`, `suggestAccidentPolicy`, `latestSignatures`, `reportReadiness`.

Порядок — TDD: сначала падающие тесты, потом реализация. Все четыре модуля без I/O: одно правило на ленту напоминаний, список, карточку и PDF.

- [ ] **Шаг 1: Написать падающие тесты**

`src/lib/incidents/accident-status.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { accidentBucket, accidentStatus, type AccidentStatusInput } from "./accident-status";

const acc = (over: Partial<AccidentStatusInput> = {}): AccidentStatusInput => ({
  voided_at: null, settled_on: null, insurer_reported_on: null, report_path: null, ...over,
});

describe("статус ДТП", () => {
  it("помеченное ошибочным перебивает всё", () => {
    expect(accidentStatus(acc({ voided_at: "2026-09-20T10:00:00Z", settled_on: "2026-09-19" }))).toBe("voided");
  });
  it("урегулировано важнее «сообщено»", () => {
    expect(accidentStatus(acc({ insurer_reported_on: "2026-09-10", settled_on: "2026-09-19" }))).toBe("settled");
  });
  it("сообщено страховой", () => {
    expect(accidentStatus(acc({ insurer_reported_on: "2026-09-10" }))).toBe("reported");
  });
  it("бланк собран, но страховой ещё не сообщили", () => {
    expect(accidentStatus(acc({ report_path: "org/incidents/accidents/1/u.pdf" }))).toBe("ready");
  });
  it("только заведено", () => expect(accidentStatus(acc())).toBe("draft"));
});

describe("корзина чипа", () => {
  it("корзина ровно одна — числа чипов складываются в общее число строк", () => {
    const rows = [acc(), acc({ report_path: "p" }), acc({ insurer_reported_on: "2026-09-10" }), acc({ settled_on: "2026-09-19", insurer_reported_on: "2026-09-10" }), acc({ voided_at: "2026-09-20T10:00:00Z" })];
    const counts = rows.map(accidentBucket);
    expect(counts).toEqual(["to_report", "to_report", "in_progress", "closed", "closed"]);
  });
});
```

`src/lib/incidents/accident-deadlines.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { accidentDeadlines, insurerDueOn, ACCIDENT_REPORT_DAYS } from "./accident-deadlines";

describe("срок сообщения страховой", () => {
  it("семь дней от дня ДТП в поясе фирмы", () => {
    expect(insurerDueOn("2026-09-20")).toBe("2026-09-27");
    expect(ACCIDENT_REPORT_DAYS).toBe(7);
  });

  it("строка видна с первого дня, а не за три до срока", () => {
    // У штрафа срок бывает за месяцы вперёд, и окно в три дня оправдано.
    // У ДТП окна всего семь дней: спрятать строку на четыре из них значит
    // спрятать её большую часть — ровно тогда, когда сообщить ещё легко.
    const d = accidentDeadlines({ occurredDay: "2026-09-20", insurer_reported_on: null, voided_at: null }, "2026-09-20");
    expect(d).toEqual([{ kind: "insurer_report", date: "2026-09-27", daysLeft: 7, severity: "yellow" }]);
  });

  it("просрочено — красное и не исчезает", () => {
    const d = accidentDeadlines({ occurredDay: "2026-09-01", insurer_reported_on: null, voided_at: null }, "2026-09-20");
    expect(d[0].severity).toBe("red");
    expect(d[0].daysLeft).toBe(-11);
  });

  it("сообщили — строка гаснет", () => {
    expect(accidentDeadlines({ occurredDay: "2026-09-01", insurer_reported_on: "2026-09-03", voided_at: null }, "2026-09-20")).toEqual([]);
  });

  it("помеченное ошибочным не тревожит никогда", () => {
    expect(accidentDeadlines({ occurredDay: "2026-09-01", insurer_reported_on: null, voided_at: "2026-09-02T09:00:00Z" }, "2026-09-20")).toEqual([]);
  });
});
```

`src/lib/incidents/insurer.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { suggestAccidentPolicy, type AccidentPolicyLite } from "./insurer";

const p = (over: Partial<AccidentPolicyLite>): AccidentPolicyLite => ({
  id: "p", scope: "fleet", vehicle_id: null, kind: "kfz_haftpflicht",
  status: "active", expires_on: "2027-01-01", insurer: "HUK", policy_number: "H-1", deductible: 500, ...over,
});

const TODAY = "2026-09-20";

describe("какой полис отвечает за это ДТП", () => {
  it("своя вина — Vollkasko важнее Haftpflicht", () => {
    const vk = p({ id: "vk", kind: "kfz_vollkasko" });
    const hp = p({ id: "hp", kind: "kfz_haftpflicht" });
    expect(suggestAccidentPolicy([hp, vk], "v1", "ours", TODAY)?.id).toBe("vk");
  });

  it("чужая вина — Haftpflicht: платит их страховая, наш Vollkasko тут ни при чём", () => {
    const vk = p({ id: "vk", kind: "kfz_vollkasko" });
    const hp = p({ id: "hp", kind: "kfz_haftpflicht" });
    expect(suggestAccidentPolicy([hp, vk], "v1", "third_party", TODAY)?.id).toBe("hp");
  });

  it("свой полис машины важнее флотского при том же виде", () => {
    const fleet = p({ id: "fleet", kind: "kfz_vollkasko" });
    const own = p({ id: "own", scope: "vehicle", vehicle_id: "v1", kind: "kfz_vollkasko" });
    expect(suggestAccidentPolicy([fleet, own], "v1", "ours", TODAY)?.id).toBe("own");
  });

  it("истёкший не покрывает ничего — даже нужного вида", () => {
    const dead = p({ id: "dead", kind: "kfz_vollkasko", expires_on: "2026-09-19" });
    const live = p({ id: "live", kind: "kfz_haftpflicht" });
    expect(suggestAccidentPolicy([dead, live], "v1", "ours", TODAY)?.id).toBe("live");
  });

  it("нет kfz-полиса вовсе — null, а не «что-нибудь»", () => {
    expect(suggestAccidentPolicy([p({ kind: "cyber", scope: "company" })], "v1", "ours", TODAY)).toBeNull();
  });

  it("вина не установлена — порядок Haftpflicht → Vollkasko → Teilkasko", () => {
    // Чужая вина вероятнее своей ровно потому, что вины пока нет; и если
    // окажется наша, человек сменит полис руками — экран это разрешает.
    const tk = p({ id: "tk", kind: "kfz_teilkasko" });
    const hp = p({ id: "hp", kind: "kfz_haftpflicht" });
    expect(suggestAccidentPolicy([tk, hp], "v1", "unknown", TODAY)?.id).toBe("hp");
  });
});
```

`src/lib/incidents/accident-signatures.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { latestSignatures, reportReadiness } from "./accident-signatures";

const sig = (role: "driver" | "other_party", at: string, path = `${role}-${at}.png`) =>
  ({ role, signed_at: at, signature_path: path, signer_name: "" });

describe("комплект подписей", () => {
  it("переподписанная берётся последняя, а не первая", () => {
    const rows = [sig("driver", "2026-09-20T10:00:00Z", "a.png"), sig("driver", "2026-09-20T10:05:00Z", "b.png")];
    expect(latestSignatures(rows).driver?.signature_path).toBe("b.png");
  });

  it("второй стороны нет — это не ошибка", () => {
    expect(latestSignatures([sig("driver", "2026-09-20T10:00:00Z")]).other_party).toBeNull();
  });
});

describe("можно ли собирать Unfallbericht", () => {
  it("без подписи водителя — нельзя, и сказать почему", () => {
    expect(reportReadiness([])).toEqual({ ready: false, reasonKey: "accNeedDriverSignature", otherPartyMissing: true });
  });

  it("подпись водителя есть — собираем, пометив отсутствие второй стороны", () => {
    // Решение владельца 20.09 (спек § 2.4): уехавшая или отказавшаяся вторая
    // сторона не должна оставлять фирму без документа для страховой.
    expect(reportReadiness([sig("driver", "2026-09-20T10:00:00Z")])).toEqual({
      ready: true, reasonKey: null, otherPartyMissing: true,
    });
  });

  it("обе подписи — полный бланк", () => {
    const rows = [sig("driver", "2026-09-20T10:00:00Z"), sig("other_party", "2026-09-20T10:02:00Z")];
    expect(reportReadiness(rows)).toEqual({ ready: true, reasonKey: null, otherPartyMissing: false });
  });
});
```

- [ ] **Шаг 2: Убедиться, что тесты падают**

```
npx vitest run src/lib/incidents
```

Все четыре файла падают на отсутствии модулей. Это и есть точка отсчёта.

- [ ] **Шаг 3: Реализовать**

`src/lib/incidents/accident-status.ts`:

```ts
// src/lib/incidents/accident-status.ts — статус ДТП и корзина чипа.
//
// Статус НЕ хранится, как и у штрафа (спек § 4.1, то же правило): хранить его
// рядом с датами значит однажды получить «урегулировано» без даты.
//
// Без I/O: список, карточка, карточка машины и лента читают правило отсюда.

export type AccidentStatus = "voided" | "settled" | "reported" | "ready" | "draft";

export interface AccidentStatusInput {
  voided_at: string | null;
  settled_on: string | null;
  insurer_reported_on: string | null;
  /** Собранный Unfallbericht — видимый шаг вперёд, и человеку его надо показать. */
  report_path: string | null;
}

export function accidentStatus(a: AccidentStatusInput): AccidentStatus {
  if (a.voided_at) return "voided";
  if (a.settled_on) return "settled";
  if (a.insurer_reported_on) return "reported";
  if (a.report_path) return "ready";
  return "draft";
}

export type AccidentBucket = "to_report" | "in_progress" | "closed";

/**
 * Корзина чипа — РОВНО ОДНА на ДТП: корзины не пересекаются, поэтому числа на
 * чипах складываются в общее число строк, и человек не ищет, где «потерялось»
 * происшествие, попавшее сразу в два фильтра (то же правило, что у fineBucket).
 */
export function accidentBucket(a: AccidentStatusInput): AccidentBucket {
  if (a.voided_at || a.settled_on) return "closed";
  if (a.insurer_reported_on) return "in_progress";
  return "to_report";
}
```

`src/lib/incidents/accident-deadlines.ts`:

```ts
// src/lib/incidents/accident-deadlines.ts — «сообщить страховой в 7 дней».
//
// Срок один (спек § 3.3): occurred_at + 7 дней, гаснет датой insurer_reported_on.
// Считается от КАЛЕНДАРНОГО дня ДТП в поясе фирмы (dateIn), а не от момента:
// страховая считает днями, а не часами, и столкновение в 23:50 по Берлину
// принадлежит берлинскому дню.
//
// Окно показа у ДТП шире, чем у штрафа. У штрафа срок бывает за месяцы вперёд,
// и предупреждение за три дня оправдано. Здесь всего семь дней — спрятать
// строку на первые четыре значит спрятать её большую часть ровно тогда, когда
// сообщить ещё легко и бесплатно.
import { daysBetween } from "./fine-deadlines";

export const ACCIDENT_REPORT_DAYS = 7;
/** Ближе этого — уже не просто напоминание (совпадает с FINE_SOON_DAYS по смыслу). */
export const ACCIDENT_SOON_DAYS = 3;

export type AccidentDeadlineKind = "insurer_report";

export interface AccidentDeadline {
  kind: AccidentDeadlineKind;
  date: string;
  /** Дней до срока; ≤ 0 — уже наступил. */
  daysLeft: number;
  severity: "red" | "yellow";
}

export interface AccidentDeadlineInput {
  /** День ДТП в поясе фирмы (YYYY-MM-DD) — считает вызывающий через dateIn. */
  occurredDay: string;
  insurer_reported_on: string | null;
  voided_at: string | null;
}

/** Календарная дата «сообщить до». Считаем от полуночи UTC: обе стороны — даты. */
export function insurerDueOn(occurredDay: string): string | null {
  const t = Date.parse(`${occurredDay}T00:00:00Z`);
  if (Number.isNaN(t)) return null;
  return new Date(t + ACCIDENT_REPORT_DAYS * 86_400_000).toISOString().slice(0, 10);
}

export function accidentDeadlines(a: AccidentDeadlineInput, today: string): AccidentDeadline[] {
  if (a.voided_at || a.insurer_reported_on) return [];
  const date = insurerDueOn(a.occurredDay);
  if (!date) return [];
  const daysLeft = daysBetween(today, date);
  return [{ kind: "insurer_report", date, daysLeft, severity: daysLeft < 0 ? "red" : "yellow" }];
}
```

`src/lib/incidents/insurer.ts`:

```ts
// src/lib/incidents/insurer.ts — какой полис отвечает за это ДТП.
//
// ПОЧЕМУ НЕ coverageForVehicle НАПРЯМУЮ. Общая функция (src/lib/insurance/
// coverage.ts:48) отвечает на вопрос карточки машины — «чем машина вообще
// застрахована» — и вида полиса НЕ различает: у неё в выборе участвует любой
// полис области vehicle/fleet. Для ДТП вид решает всё: своя вина — Vollkasko
// (свой ущерб платит наша каско, с франшизой), чужая — Haftpflicht (ущерб
// взыскивается, и номер нашего полиса нужен второй стороне). Спек § 5.4.
//
// Общую функцию не трогаем: она отвечает на свой вопрос правильно, и менять её
// ради второго вопроса значит однажды сломать карточку машины.
import { coverageForVehicle, type PolicyLite } from "@/lib/insurance/coverage";
import type { AccidentFault } from "@/types/database";

/** Полис глазами ДТП: к PolicyLite добавлено то, что уходит в бланк и в снимок. */
export interface AccidentPolicyLite extends PolicyLite {
  insurer: string;
  policy_number: string;
  /** Selbstbeteiligung — снимается в accidents.deductible на момент ДТП. */
  deductible: number | null;
}

/** Приоритет вида по вине. Первый найденный побеждает. */
const PRIORITY: Record<AccidentFault, string[]> = {
  // Свой ущерб платит наша каско; Teilkasko — стекло, стихия, но тоже наша.
  ours: ["kfz_vollkasko", "kfz_teilkasko", "kfz_haftpflicht"],
  // Чужая вина: платит их страховая, а наш Haftpflicht — тот полис, номер
  // которого второй стороне и нужен.
  third_party: ["kfz_haftpflicht", "kfz_vollkasko", "kfz_teilkasko"],
  // Вина не установлена — самый частый случай на обочине. Порядок как у чужой:
  // пока не разобрались, обязательный полис уместнее добровольного.
  unknown: ["kfz_haftpflicht", "kfz_vollkasko", "kfz_teilkasko"],
};

/**
 * Полис для ДТП. Правило «свой важнее флотского, истёкший не покрывает ничего»
 * берётся у coverageForVehicle — оно одно на продукт и переписывать его здесь
 * значило бы завести второй ответ на один вопрос.
 *
 * Человек может выбрать другой полис руками (спек § 5.4): здесь только
 * подсказка, и экран обязан говорить, что она подсказка.
 */
export function suggestAccidentPolicy<T extends AccidentPolicyLite>(
  policies: T[],
  vehicleId: string,
  fault: AccidentFault,
  today: string,
): T | null {
  for (const kind of PRIORITY[fault]) {
    const found = coverageForVehicle(policies.filter((p) => p.kind === kind), vehicleId, today);
    if (found) return found as T;
  }
  return null;
}
```

`src/lib/incidents/accident-signatures.ts`:

```ts
// src/lib/incidents/accident-signatures.ts — комплект подписей ДТП.
//
// Уникальности по роли в базе НЕТ намеренно (164): подпись на обочине выходит
// смазанной, а править улику нельзя по устройству. Переподпись — новая строка,
// и «настоящая» подпись — последняя по signed_at.
//
// Бланк собирается БЕЗ подписи второй стороны (решение владельца 20.09, спек
// § 2.4): уехавшая или отказавшаяся вторая сторона не должна оставлять фирму
// без документа для страховой. В самом PDF это печатается словами.
import type { AccidentSignatureRole } from "@/types/database";

export interface SignatureLite {
  role: AccidentSignatureRole;
  signature_path: string;
  signer_name: string;
  signed_at: string;
}

export interface LatestSignatures {
  driver: SignatureLite | null;
  other_party: SignatureLite | null;
}

export function latestSignatures(rows: SignatureLite[]): LatestSignatures {
  const pick = (role: AccidentSignatureRole) =>
    rows.filter((r) => r.role === role).reduce<SignatureLite | null>(
      (best, r) => (best && best.signed_at >= r.signed_at ? best : r), null);
  return { driver: pick("driver"), other_party: pick("other_party") };
}

export interface ReportReadiness {
  ready: boolean;
  /** Почему нельзя — ключ словаря, а не готовая строка. */
  reasonKey: string | null;
  /** Печатать ли «Unterschrift der Gegenseite liegt nicht vor». */
  otherPartyMissing: boolean;
}

export function reportReadiness(rows: SignatureLite[]): ReportReadiness {
  const latest = latestSignatures(rows);
  return {
    ready: Boolean(latest.driver),
    reasonKey: latest.driver ? null : "accNeedDriverSignature",
    otherPartyMissing: !latest.other_party,
  };
}
```

- [ ] **Шаг 4: Тесты зелёные**

```
npx vitest run src/lib/incidents
```

- [ ] **Шаг 5: Коммит**

```
npm run lint && npm run test:run
```

Коммит: `feat(incidents): чистая логика ДТП — статус, срок страховой, выбор полиса, подписи`.

---

### Task 4: Служебное чтение полисов и актов повреждений

**Files:**
- Modify: `src/lib/incidents/lookup-server.ts`

**Interfaces:**
- Consumes: `createAdminClient` (`src/lib/supabase/admin.ts`), `readAll`, `requireIncidents` (уже есть в файле, строки 55-59).
- Produces: `incidentsPolicies(session, vehicleId)`, `incidentsDamageActs(session, vehicleId)`, `incidentsOpenMarkIds(session, accidentId)`.

**Находка, ради которой задача существует.** Это повтор находки A1 на новых таблицах, и он такой же немой. Политика `insurance policies select` (`116:334-336`) требует `module_org_ids('insurance')`; `damage inspections select` и `damage marks select` (`116:662-664`, `116:678-680`) — `inspection` ИЛИ `fleet`. Человек с одним правом `incidents` получил бы:
- подсказку страховой «полиса нет» — на машине с действующим Vollkasko;
- пустой список актов повреждений — при заведённом вечером акте;
- пустой эскиз в Unfallbericht.

И ни одной ошибки на экране. Лечится тем же приёмом, что машины и люди в фазе 1: гард — потом узкий служебный клиент, отдающий РОВНО то, что нужно, и ничего больше.

- [ ] **Шаг 1: Полисы**

```ts
/** Поля полиса, которые видит раздел ДТП. Ни взносов, ни посредника, ни файлов:
 *  ДТП нужен вид, срок, номер и франшиза — остальное живёт в «Страховках». */
export interface IncidentPolicy {
  id: string;
  scope: "company" | "fleet" | "vehicle";
  vehicle_id: string | null;
  kind: string;
  status: "active" | "cancelled" | "expired";
  expires_on: string | null;
  insurer: string;
  policy_number: string;
  deductible: number | null;
}

/**
 * Полисы, которые могут покрывать машину. СЛУЖЕБНЫМ клиентом после гарда:
 * политика `insurance policies select` (116:334-336) знает только модуль
 * `insurance`, и у человека с одним правом `incidents` подсказка страховой
 * уверенно сказала бы «полиса нет» на машине с действующим Vollkasko.
 *
 * Границы запроса: одна организация сессии и только области fleet/vehicle —
 * полисы фирмы (Cyber, D&O, Rechtsschutz) машину не покрывают и в этот путь
 * не попадают по построению.
 */
export async function incidentsPolicies(session: SessionContext | null): Promise<IncidentPolicy[]> {
  const s = requireIncidents(session);
  const db = createAdminClient();
  const { data, error } = await db
    .from("insurance_policies")
    .select("id, scope, vehicle_id, kind, status, expires_on, insurer, policy_number, deductible")
    .eq("organization_id", s.organization.id)
    .in("scope", ["fleet", "vehicle"]);
  // Молчать нельзя: пустой ответ выглядит как «полисов у фирмы нет», и человек
  // заведёт ДТП без полиса, а франшиза уже не снимется задним числом.
  if (error) throw new ActionError("lookupFailed");
  return (data ?? []) as IncidentPolicy[];
}
```

Выборка без `readAll` осознанно: `insurance_policies` в списке `GROWING` нет (потолок — договоры фирмы), и `.in("scope", …)` её сужает. Проверить это командой сторожа, а не на веру: `npx vitest run src/lib/qa/unbounded-select.test.ts`.

- [ ] **Шаг 2: Акты повреждений машины**

```ts
export interface IncidentDamageAct {
  id: string;
  submitted_at: string | null;
  created_at: string;
  /** Сколько отметок в акте — карточке ДТП этого хватает для выбора. */
  markCount: number;
  /** Уже привязан к ЭТОМУ ДТП. */
  linked: boolean;
}

/**
 * Поданные акты повреждений этой машины — служебным клиентом после гарда: у
 * актов политики чтения перечисляют `inspection`/`fleet` (116:662-664), и
 * человек с одним `incidents` увидел бы пустой список там, где акт есть.
 *
 * Только `status = 'submitted'`: черновик чужого осмотра — не документ, и
 * привязывать его к страховому случаю нечего.
 */
export async function incidentsDamageActs(
  session: SessionContext | null,
  vehicleId: string,
  accidentId: string | null,
): Promise<IncidentDamageAct[]> { /* … */ }
```

Реализация: два запроса волной `Promise.all` — акты с `marks:vehicle_damage_marks(id)` (как `damage-view.ts:44-47`) и строки `accident_damage_inspections` по `accident_id`; сборка `linked` на месте. Служебным клиентом читаются ОБА (вторая таблица RLS бы пропустила, но клиент один — путаницы меньше).

- [ ] **Шаг 3: Отметки связанных актов** — `incidentsOpenMarkIds(session, accidentId)`: id отметок всех связанных актов, ещё не закрытых позицией ремонта. Правило «закрыта позицией ремонта» переиспользуется из `openMarkIds` (`src/lib/fleet/damage-sessions.ts:22`) — второй ответ на тот же вопрос заводить нельзя. Нужно двум местам: кнопке «завести ремонт» (задача 9) и эскизу в PDF (задача 8).

- [ ] **Шаг 4: Проверить запросом**

Под сессией с `incidents: edit` и БЕЗ `insurance`/`fleet`/`inspection` (завести такого члена в локальной базе руками) открыть `/incidents/accidents/<id>`: полис подсказан, акты в списке есть. Под сессией БЕЗ `incidents` — 403/редирект на `homePath`, а не пустой экран.

- [ ] **Шаг 5: Коммит**

```
npm run lint && npm run test:run
```

Коммит: `feat(incidents): служебное чтение полисов и актов повреждений для ДТП`.

---

### Task 5: Server actions ДТП

**Files:**
- Create: `src/lib/actions/accidents.ts`
- Modify: `src/lib/activity/event-labels.ts`, `src/lib/i18n/action-errors.ts`

**Interfaces:**
- Consumes: Task 1 (таблицы), Task 3 (`suggestAccidentPolicy`, `reportReadiness`), Task 4 (`incidentsPolicies`, `incidentsDamageActs`), `suggestDriverAt` (`src/lib/incidents/lookup-server.ts:112`), `parseSignatureDataUrl` (`src/lib/fleet/damage-sessions.ts:27`), `STORAGE_BUCKETS`, `recordAuditEvent`, `trackAction`, `localToUtcIso`.
- Produces: `createAccident`, `updateAccidentPlace`, `updateAccidentParty`, `updateAccidentWitnesses`, `updateAccidentCircumstances`, `setAccidentDriver`, `setAccidentFault`, `signAccident`, `linkDamageAct`, `unlinkDamageAct`, `setAccidentInsurance`, `setAccidentDates`, `voidAccident`, `suggestAccidentDriver`, `suggestAccidentInsurer`.

**Почему экшенов много и они мелкие.** Спек § 5.2: «Все шаги сохраняются по отдельности: связь может пропасть, ДТП — не место терять введённое». Одна большая `saveAccident(form)` означала бы, что отвалившийся на подписи телефон стирает и вторую сторону, и свидетелей. Каждый блок экрана — свой экшен, своя проверка, своя кнопка «сохранено».

- [ ] **Шаг 1: Гард, общие проверки, шапка файла**

```ts
// src/lib/actions/accidents.ts — ДТП (Unfallbericht), раздел «ДТП и штрафы».
//
// Три правила держат этот файл — те же, что у штрафов, плюс четвёртое:
//   • статус НЕ хранится, он выводится из дат (accidentStatus);
//   • ДТП НЕ УДАЛЯЕТСЯ, ошибка помечается с причиной (страж в 164);
//   • всё, от чего зависит логика, проверяется по числу строк (.select("id"));
//   • КАЖДЫЙ ШАГ СОХРАНЯЕТСЯ ОТДЕЛЬНО (спек § 5.2): человек стоит на обочине,
//     связь рвётся, и «сохранить всё в конце» здесь означает «потерять всё».
//
// ПЕРСОНАЛЬНЫЕ ДАННЫЕ ТРЕТЬИХ ЛИЦ (спек, ПДн). Поля второй стороны и свидетели
// — данные людей, которые в фирме не работают. Поэтому:
//   • в audit_log уходит только ФАКТ правки («accident_party_changed»), без
//     значений: журнал читает любой член фирмы (116:141-144);
//   • в trackAction уходит только имя действия — так устроен весь движок
//     (src/lib/activity/privacy.test.ts сторожит это);
//   • длина полей ограничена MAX_TEXT: хранить «анкету» второй стороны мы не
//     собирались, и разрастись она не должна.
"use server";
```

Гарды `requireIncidentsEdit` / `requireIncidentsRead` **переиспользовать из `src/lib/actions/fines.ts`** (строки 38-52): `requireIncidentsRead` уже экспортирован; `requireIncidentsEdit` — экспортировать из `fines.ts` (один экспорт, без дублирования правила). Копия гарда — это второй ответ на вопрос «кому можно», и разойдутся они молча.

`assertOwnVehicle` / `assertOwnEmployee` — тоже из `fines.ts` (`:62-78`), по той же причине и с тем же служебным клиентом.

- [ ] **Шаг 2: Заведение — минимальная строка немедленно**

```ts
/**
 * Первый шаг потока «на месте»: машина + момент, и строка уже в базе.
 *
 * Место, вторая сторона и описание НЕ обязательны здесь намеренно. Человек
 * стоит на дороге, и отказ «заполните место» на первом экране означает, что
 * через минуту он бросит телефон и запишет всё на бумагу — то есть ровно то,
 * от чего уходили.
 *
 * Водитель подставляется тем же правилом 3.2, что у штрафа: одно на продукт.
 */
export async function createAccident(form: FormData): Promise<string> {
  const session = await requireIncidentsEdit();
  const orgId = session.organization.id;
  const tz = session.organization.timezone;
  const vehicleId = String(form.get("vehicle_id") ?? "").trim();
  if (!vehicleId) throw new ActionError("vehicle_required");
  await assertOwnVehicle(orgId, vehicleId);
  const occurredAt = momentToUtcIso(String(form.get("occurred_at") ?? ""), tz);

  const driverId = String(form.get("driver_id") ?? "").trim() || null;
  if (driverId) await assertOwnEmployee(orgId, driverId);
  const source = driverId ? driverSourceOf(form) : null;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("accidents")
    .insert({
      organization_id: orgId,
      vehicle_id: vehicleId,
      occurred_at: occurredAt,
      driver_id: driverId,
      driver_source: source,
      location_text: String(form.get("location_text") ?? "").trim().slice(0, MAX_TEXT),
      lat: coordOrNull(form.get("lat")),
      lng: coordOrNull(form.get("lng")),
      created_by: session.userId,
    })
    .select("id");
  if (error) throw new Error(error.message);
  const id = data?.[0]?.id as string | undefined;
  if (!id) throw new ActionError("notSaved");
  await trackAction(session, "createAccident", "ok");
  revalidatePath("/incidents/accidents");
  revalidatePath(`/fleet/${vehicleId}`);
  return id;
}
```

`momentToUtcIso` и `driverSourceOf` — **вынести из `fines.ts`** (`:104-112`, `:141-144`) в общий `src/lib/incidents/form-input.ts` и импортировать в оба файла. Скопировать нельзя: перевод локальной минуты в UTC — та самая вещь, которая должна быть одинаковой у подсказки и у записи (иначе экран спросит план на 13-е, а сохранит 12-е — стык № 2 фазы 1).

`coordOrNull` — новая: число или `null`, диапазон тот же, что в констрейнте 164 (`-90..90`, `-180..180`), `NaN` → `ActionError("invalid_coords")`. Браузер отдаёт координаты числом, но форма — строкой, и «52,5» с запятой из немецкой клавиатуры доехало бы до Postgres как ошибка типа.

- [ ] **Шаг 3: Поблочные правки**

Пять экшенов, каждый — свой блок экрана. Общее для всех: сначала читаем `voided_at` строки, и при пометке «ошибочно» — `ActionError("accident_voided")`; в конце `revalidateAccident(id, vehicleId)`.

- `updateAccidentPlace(id, form)` — `location_text`, `lat`, `lng`.
- `updateAccidentParty(id, form)` — шесть полей `other_*`. **ПДн третьих лиц:** каждое режется `MAX_TEXT`, в журнал пишется `accident_party_changed` с пустым payload:

```ts
  // Значения в журнал НЕ кладём: имя и адрес второй стороны — персональные
  // данные постороннего человека, а audit_log читает любой член фирмы
  // (116:141-144). Факта правки хватает, чтобы спор «кто это вписал» решался.
  await recordAuditEvent({ organizationId: orgId, actorId: session.userId,
    entityType: "accident", entityId: id, action: "accident_party_changed", payload: {} });
```

- `updateAccidentWitnesses(id, witnesses)` — массив `{name, contact}`, не больше `MAX_WITNESSES = 10`, каждое поле `MAX_TEXT`, пустые строки выбрасываются. Проверять форму массива руками, а не доверять клиенту: `jsonb` примет что угодно, а констрейнт 164 сторожит только тип «массив».
- `updateAccidentCircumstances(id, form)` — `description`, `police_called`, `police_case_number` (номер без вызова — `ActionError("police_case_without_police")`, то же держит констрейнт).
- `setAccidentFault(id, fault)` — тройка `ours | third_party | unknown`. Важно: смена вины **не переписывает уже выбранный полис молча** — экран предлагает пересчитать подсказку кнопкой. Иначе «протокол полиции через две недели меняет вину» переписал бы и полис, и франшизу задним числом — ровно то, ради чего 144 не копирует вину в акт (спек § 5.1).

- [ ] **Шаг 4: Водитель и подсказки**

```ts
/** Подсказка водителя — та же функция, что у штрафа: правило одно на продукт. */
export async function suggestAccidentDriver(vehicleId: string, occurredAt: string): Promise<DriverSuggestion> {
  const session = await requireIncidentsRead();
  const at = momentToUtcIso(occurredAt, session.organization.timezone);
  return suggestDriverAt(session, vehicleId, at);
}

/**
 * Подсказка полиса: покрытие по правилу 5.4 плюс СНИМОК франшизы. Снимок
 * возвращается вместе с полисом, а не дочитывается формой потом: между показом
 * и сохранением полис могут продлить с другой Selbstbeteiligung.
 */
export async function suggestAccidentInsurer(
  vehicleId: string, fault: AccidentFault,
): Promise<{ policyId: string; insurer: string; policyNumber: string; deductible: number | null } | null> {
  const session = await requireIncidentsRead();
  const policies = await incidentsPolicies(session);
  const today = todayIn(session.organization.timezone);
  const found = suggestAccidentPolicy(policies, vehicleId, fault, today);
  return found ? { policyId: found.id, insurer: found.insurer, policyNumber: found.policy_number, deductible: found.deductible } : null;
}
```

`setAccidentDriver(id, employeeId, source)` — как `setFineDriver` (`fines.ts:243-273`), но без `driver_unresolved`: у ДТП «водитель не установлен» не бывает — кто-то же вёл машину.

- [ ] **Шаг 5: Подписи**

```ts
/**
 * Подпись на месте. Улика: только вставка, никаких update (164, по образцу 044).
 * Переподпись — НОВАЯ строка и новый файл; PDF берёт последнюю (latestSignatures).
 *
 * Путь несёт метку времени, поэтому upsert не нужен и коллизии не будет. В
 * бакете signatures удаления нет ни у кого (044/060) — и это правильно: улику
 * не стирают.
 */
export async function signAccident(accidentId: string, role: AccidentSignatureRole, dataUrl: string, signerName: string) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization.id;
  if (role !== "driver" && role !== "other_party") throw new ActionError("invalid_field");
  const png = parseSignatureDataUrl(dataUrl);
  if (!png) throw new ActionError("invalid_signature_image");
  const supabase = await createClient();
  const { data: own } = await supabase.from("accidents")
    .select("id, vehicle_id, voided_at").eq("id", accidentId).eq("organization_id", orgId).maybeSingle();
  if (!own) throw new ActionError("accident_not_found");
  if (own.voided_at) throw new ActionError("accident_voided");

  const path = `${orgId}/accidents/${accidentId}/${role}-${Date.now()}.png`;
  const { error: upErr } = await supabase.storage.from(STORAGE_BUCKETS.signatures)
    .upload(path, png, { contentType: "image/png", upsert: false });
  if (upErr) throw new Error(upErr.message);

  const { error } = await supabase.from("accident_signatures").insert({
    organization_id: orgId, accident_id: accidentId, role,
    // ПДн третьего лица: имя подписанта второй стороны. Режем, как и остальные.
    signer_name: signerName.trim().slice(0, MAX_TEXT),
    signature_path: path, created_by: session.userId,
  });
  if (error) {
    // Без строки файл в приватном бакете уже никто не найдёт — прибираем сразу.
    await createAdminClient().storage.from(STORAGE_BUCKETS.signatures).remove([path]);
    throw new Error(error.message);
  }
  await trackAction(session, "signAccident", "ok");
  revalidateAccident(accidentId, own.vehicle_id as string);
}
```

- [ ] **Шаг 6: Связь с актами повреждений**

`linkDamageAct(accidentId, inspectionId)` — проверить служебным клиентом, что акт принадлежит ТОЙ ЖЕ организации и ТОЙ ЖЕ машине и `status = 'submitted'`; при повторе — `unique` даёт ошибку, ловим и отвечаем `ActionError("already_linked")`, а не «Ошибка». `unlinkDamageAct(accidentId, inspectionId)` — `.delete().select("id")`, ноль строк → `ActionError("notFound")`. Сам акт при отвязке **не меняется вовсе** — в этом весь смысл отдельной таблицы (спек § 5.1, находка A5).

- [ ] **Шаг 7: Страховая, деньги и даты**

`setAccidentInsurance(id, form)`: `policy_id` (проверить, что полис свой, через `incidentsPolicies`), `deductible` — **снимок**: если пришёл пустым, берём из выбранного полиса; `insurer_amount`, `company_amount` через `parseAmount`.
`setAccidentDates(id, field, value)` для `insurer_reported_on` и `settled_on`: не в будущем (`todayIn(tz)`), не раньше дня ДТП (`dateIn(occurred_at, tz)` — ловит опечатку года, находка B3), `settled_on` без `insurer_reported_on` → `ActionError("settle_needs_report")` (то же держит констрейнт). Очистка даты пишет прежнее значение в журнал — как `setFineStatusDate` (`fines.ts:322-337`).

- [ ] **Шаг 8: Пометка «ошибочно» и попытка удаления**

`voidAccident(id, reason)` — как `voidFine` (`fines.ts:365-393`): причина обязательна, `.is("voided_at", null)`, событие `accident_voided` с пустым payload.
Экшена `deleteAccident` **НЕТ вовсе**: страж 164 его не пропустит, а кнопка, которая всегда отказывает, — худший вид обещания. Экран объясняет словами: «ДТП не удаляется — по нему мог уйти документ страховой. Пометь ошибочным с причиной».

- [ ] **Шаг 9: Подписи действий и коды ошибок**

В `src/lib/activity/event-labels.ts` — ключи на КАЖДОЕ имя из `trackAction` (сторож `event-labels.test.ts:107-123` падает в обе стороны):

```ts
  createAccident: "actCreateAccident",
  updateAccident: "actUpdateAccident",
  setAccidentDriver: "actSetAccidentDriver",
  signAccident: "actSignAccident",
  linkDamageAct: "actLinkDamageAct",
  unlinkDamageAct: "actUnlinkDamageAct",
  setAccidentInsurance: "actSetAccidentInsurance",
  setAccidentDates: "actSetAccidentDates",
  voidAccident: "actVoidAccident",
  buildUnfallbericht: "actBuildUnfallbericht",
```

В `src/lib/i18n/action-errors.ts` — рядом с блоком штрафов (`:94-106`):

```ts
  accident_not_found: "errRecordGone",
  accident_voided: "errAccidentVoided",
  accident_not_deletable: "errAccidentNotDeletable",
  invalid_coords: "errInvalidCoords",
  police_case_without_police: "errPoliceCaseNoPolice",
  settle_needs_report: "errSettleNeedsReport",
  already_linked: "errAlreadyLinked",
  act_other_vehicle: "errActOtherVehicle",
  accNeedDriverSignature: "errNeedDriverSignature",
```

- [ ] **Шаг 10: Тест на гард**

`src/lib/actions/accidents.guard.test.ts` по образцу теста гарда штрафов: вызов каждого экспорта без сессии кидает `ActionError("Unauthorized")`, с сессией без модуля — `Forbidden`. Тест дешёвый, а ловит забытый гард у одиннадцатого экшена, дописанного через месяц.

- [ ] **Шаг 11: Проверки и коммит**

```
npm run lint && npm run test:run
```

Коммит: `feat(incidents): server actions ДТП — поблочное сохранение, подписи, связь с актами`.

---

### Task 6: Поток на месте (телефон)

**Files:**
- Create: `src/app/(app)/incidents/accidents/new/page.tsx`, `src/components/incidents/accident-new-form.tsx`, `src/components/incidents/accident-place.tsx`, `src/components/incidents/accident-steps.tsx`
- Modify: `next.config.ts`, `src/components/incidents/driver-suggestion.tsx`, `src/lib/assistant/app-guide.ts`, `qa/map.json`

**Interfaces:** Consumes Task 5 (`createAccident`, `suggestAccidentDriver`, поблочные экшены), Task 4 (`incidentsLookup`). Produces маршрут `/incidents/accidents/new` и шаги потока на карточке.

- [ ] **Шаг 1: Починить геолокацию — иначе весь шаг бессмыслен**

`next.config.ts:52-55` сегодня отдаёт на ВЕСЬ домен:

```ts
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
```

`geolocation=()` — это «никому», включая сам сайт. `navigator.geolocation.getCurrentPosition` откажет с `PERMISSION_DENIED` ещё до того, как браузер спросит человека, и отладить это на глаз невозможно: ошибка выглядит как «человек отказал». Менять на:

```ts
          {
            key: "Permissions-Policy",
            // geolocation=(self): место ДТП снимается GPS телефона на экране
            // «Новое ДТП» (спек § 5.2). Пустой список запрещал всё, включая
            // собственные страницы, и браузер отказывал ДО вопроса человеку —
            // отказ при этом неотличим от отказа пользователя.
            // camera/microphone остаются закрытыми: они не нужны никому —
            // фото повреждений идут через <input type="file" capture>.
            value: "camera=(), microphone=(), geolocation=(self)",
          },
```

Проверка — прод-сборкой и в DevTools: `curl -sI http://localhost:3100/incidents/accidents/new | grep -i permissions-policy`.

- [ ] **Шаг 2: Первый экран** (`/incidents/accidents/new`, `accident-new-form.tsx`, `"use client"`)

Три поля и одна кнопка — больше на обочине не нужно:
1. **машина** — из `incidentsLookup(session)`, архивные отдельной группой внизу;
2. **момент** — `<input type="datetime-local">`, по умолчанию «сейчас» в поясе фирмы (клиент: `localToday()` + текущее время; сервер пересчитает через `localToUtcIso`);
3. **место** — компонент `accident-place.tsx` (шаг 3);
4. **водитель** — тот же `DriverSuggestion`, что у штрафа (шаг 4).

Кнопка «Сохранить и продолжить» вызывает `createAccident` и уходит на `/incidents/accidents/<id>?step=party`. Дальше человек уже на карточке, и каждая следующая правка — отдельный экшен. Это и есть «шаги сохраняются по отдельности» (спек § 5.2): даже если телефон умрёт на второй минуте, машина, момент, место и водитель уже в базе.

- [ ] **Шаг 3: Место — GPS одним касанием, отказ не тупик** (`accident-place.tsx`)

```tsx
  // GPS работает ТОЛЬКО в защищённом контексте и ТОЛЬКО по жесту человека.
  // Автозапрос на монтировании браузеры душат (а Safari просто молчит), и
  // человек увидел бы вечное «определяем место».
  const canAsk = typeof window !== "undefined" && window.isSecureContext && "geolocation" in navigator;

  const ask = () => {
    setState("asking");
    navigator.geolocation.getCurrentPosition(
      (pos) => { setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude }); setState("done"); },
      // Отказ, таймаут и отсутствие сигнала между домами — ОДИН исход для
      // человека: «впиши улицу руками». Место ДТП важнее способа его получить.
      () => setState("denied"),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 },
    );
  };
```

Текстовое поле «Улица, город» видно ВСЕГДА — и до, и после GPS: координаты в бланке страховой ничего не говорят, адрес говорит. Координаты, когда есть, показываются ссылкой на карту и пишутся в бланк дополнительной строкой. `!canAsk` → кнопки нет вовсе (не отключённая кнопка, а её отсутствие + строка «место впиши руками»).

- [ ] **Шаг 4: Подсказка водителя — обобщить, а не копировать**

`src/components/incidents/driver-suggestion.tsx` сегодня жёстко зовёт `suggestFineDriver` и `setFineDriver` (`:24`). Скопировать файл — значит завести второй экран с правилом 3.2, и через месяц один из них перестанет объяснять источник. Обобщить:

```tsx
export function DriverSuggestion({
  people, vehicleId, occurredAt, initial, entityId, disabled = false,
  // Экшены приходят параметром: server action — сериализуемая ссылка, и
  // серверный компонент вправе её передать. Правило показа (что подставляем
  // сами, а что спрашиваем) остаётся ОДНО на штраф и на ДТП.
  suggest = suggestFineDriver,
  save,
  /** У ДТП исхода «водитель не установлен» нет: кто-то же вёл машину. */
  allowUnresolved = true,
}: { … })
```

Экран штрафа передаёт `suggest={suggestFineDriver} save={setFineDriver}`, экран ДТП — `suggest={suggestAccidentDriver} save={setAccidentDriver} allowUnresolved={false}`. Поведение фазы 1 должно остаться байт-в-байт: прогнать глазами карточку штрафа после правки.

- [ ] **Шаг 5: Шаги на карточке** (`accident-steps.tsx`)

При `?step=…` карточка показывает блоки по порядку спека § 5.2 с активным текущим: место → вторая сторона → свидетели → полиция и описание → повреждения → подписи → «Собрать Unfallbericht». Каждый блок — своя форма со своей кнопкой и своей отметкой «сохранено ✓»; переход к следующему шагу НЕ требует заполнения предыдущего (наезд на препятствие — второй стороны нет вовсе, спек § 7).

- [ ] **Шаг 6: ПДн третьих лиц — сказать об этом человеку на экране**

В блоке «Вторая сторона» и «Свидетели» — тихая строка под заголовком, а не юридическая простыня:

> Эти данные о постороннем человеке нужны страховой. Храним их вместе с делом о ДТП и не показываем никому, кроме права «ДТП и штрафы».

Ключи `accPartyPrivacy`, `accWitnessPrivacy` — в 6 локалях. Формулировка сверяется с `docs/legal/Verzeichnis-Verarbeitungstaetigkeiten.md` (строка из задачи 1) и с § 2 AVV: экран не должен обещать больше, чем написано в реестре.

- [ ] **Шаг 7: Глазами на телефоне**

Прод-сборка, 390 px, реальный телефон через `npm run dev -- --hostname 0.0.0.0` (скилл `local-stack`): GPS спрашивает разрешение ПО НАЖАТИЮ и только там; отказ оставляет рабочий экран; поле подписи разворачивается на весь экран (`SignaturePad`, кнопка ⤢); «Сохранено ✓» видно без прокрутки.

- [ ] **Шаг 8: Карта, справочник, коммит**

```
npm run qa:map && npm run lint && npm run test:run
```

Абзац в `src/lib/assistant/app-guide.ts` про `/incidents/accidents/new` — в ЭТОМ же коммите (сторож `app-guide.test.ts:48`).
Коммит: `feat(incidents): заведение ДТП на месте — GPS, водитель, пошаговое сохранение`.

---

### Task 7: Список и карточка ДТП

**Files:**
- Create: `src/app/(app)/incidents/accidents/page.tsx`, `src/app/(app)/incidents/accidents/[id]/page.tsx`, `src/components/incidents/other-party-form.tsx`, `src/components/incidents/witnesses-form.tsx`, `src/components/incidents/accident-signatures.tsx`, `src/components/incidents/damage-acts-link.tsx`, `src/components/incidents/insurer-block.tsx`, `src/components/incidents/accident-void-dialog.tsx`
- Modify: `src/lib/assistant/app-guide.ts`, `qa/map.json`

**Interfaces:** Consumes Task 3 (`accidentStatus`, `accidentBucket`, `accidentDeadlines`, `latestSignatures`, `reportReadiness`), Task 4, Task 5. Produces маршруты `/incidents/accidents` и `/incidents/accidents/[id]`.

- [ ] **Шаг 1: Гард списка** — как `src/app/(app)/incidents/fines/page.tsx:1-14`: `getSessionContext()` → `redirect("/login")`, затем `if (!isAdmin(session) && !hasModuleAccess(session, "incidents")) redirect(homePath(session));`.

- [ ] **Шаг 2: Данные списка** одной волной `Promise.all`: `readAll` по `accidents` с явными колонками (`id, vehicle_id, occurred_at, driver_id, driver_source, location_text, fault, police_called, insurer_reported_on, settled_on, report_path, voided_at`) и `incidentsLookup(session)` для карт «id → госномер» и «id → ФИО». `accidents` в `GROWING` с задачи 2, поэтому `readAll` обязателен.

- [ ] **Шаг 3: Чипы и счётчик** — три корзины (`to_report`, `in_progress`, `closed`) плюс «все», состояние в `searchParams` (повторное нажатие снимает фильтр) — как `fines/page.tsx`. Сверху один счётчик: «просрочено сообщение страховой» — число строк с `accidentDeadlines(...)[0]?.severity === "red"`, `todayIn(tz)`.

- [ ] **Шаг 4: Строка списка** — дата и время ДТП (`formatDateTime(occurred_at, tz, locale)`; у ДТП время значит больше, чем у штрафа), госномер, место (`location_text` или «место не указано» серым), водитель с пометкой источника, вина, статус, срок. `FleetSearchList` с `haystack` = госномер, парковый №, ФИО водителя, место, **госномер второй стороны** (`other_plate`) — по нему как раз и ищут через полгода, когда звонит страховая.

- [ ] **Шаг 5: Пустое состояние словами** — «ДТП пока нет. Случилось — заводи прямо на месте: машина, момент и место, остальное дозаполнишь в конторе» + кнопка «＋ Новое ДТП» только при `canEditModule(session, "incidents")`.

- [ ] **Шаг 6: Карточка** — данные волной: сама строка; `accident_signatures` (+ `getSignedUrls(STORAGE_BUCKETS.signatures, paths)`); `accident_damage_inspections` и `incidentsDamageActs`; `incidentsPolicies`; `incidentsLookup`; события `audit_log` по `entity_type = "accident"` (с `.order().range()` — `audit_log` в `GROWING`); подписанная ссылка на `report_path`, если он есть.

Блоки карточки: шапка (госномер, момент, место, статус, вина) → водитель (`DriverSuggestion` с `entityId`) → вторая сторона → свидетели → полиция и описание → повреждения (связанные акты + кнопка «прицепить») → страховая и деньги → подписи → «Собрать Unfallbericht» → «Завести ремонт» → история.

- [ ] **Шаг 7: Блок страховой** (`insurer-block.tsx`) — показывает подсказку и говорит, что она подсказка:

> Полис: HUK Vollkasko H-1 · Selbstbeteiligung 500 € — подобран по вине «наш водитель». Другой полис →

Выбранный руками полис помечается «выбран вручную» и подсказкой больше не перебивается. Франшиза показывается как **снимок на момент ДТП** с датой: если сегодня у полиса другая Selbstbeteiligung, рядом строка «в полисе сейчас 1000 € — в деле осталась та, что действовала».
Полиса нет вовсе → «Подходящего kfz-полиса у машины нет» + ссылка в «Страховки» **только при `hasModuleAccess(session, "insurance")`**: иначе ссылка ведёт в редирект, и человек решает, что программа сломалась.

- [ ] **Шаг 8: Подписи** (`accident-signatures.tsx`) — `SignaturePad` (`src/components/fleet/signature-pad.tsx:38`) для обеих ролей. У второй стороны рядом честная кнопка «вторая сторона не подписывает» (уехала, отказалась) — она ничего не пишет в базу, просто сворачивает поле и показывает строку: «В бланке будет напечатано: Unterschrift der Gegenseite liegt nicht vor». Подпись водителя обязательна для сборки (`reportReadiness`), и её отсутствие объясняется словами прямо у кнопки сборки, а не отказом после нажатия.

- [ ] **Шаг 9: Связь с актами** (`damage-acts-link.tsx`) — список поданных актов этой машины с датой и числом отметок, чекбоксом «относится к этому ДТП». Над списком — предложение: «Повреждения этого ДТП ещё не заведены? Открой схему кузова» (ссылка на `/fleet/<id>/damage`) — **только если `canEditModule(session, "inspection") || canEditModule(session, "fleet")`**, потому что страница ровно это и проверяет (`src/app/(app)/fleet/[id]/damage/page.tsx:39-41`) и иначе молча выкинет человека на `homePath`. Без права — строка словами: «Повреждения заводит тот, у кого есть доступ к автопарку».

- [ ] **Шаг 10: Пометка «ошибочно»** (`accident-void-dialog.tsx`) — причина обязательна; после пометки карточка серая, кнопки правки скрыты, сверху «ошибочно: причина». Кнопки «Удалить» НЕТ вовсе, рядом — строка почему: «ДТП не удаляется: по нему мог уйти документ страховой».

- [ ] **Шаг 11: ПДн третьих лиц в журнале**

Проверить глазами на карточке: в блоке «История» события `accident_party_changed` показываются как «Данные второй стороны изменены» — БЕЗ имени, адреса и номера полиса. Открыть `/settings/team` под членом фирмы без `incidents`, зайти в общий журнал активности и убедиться, что оттуда ПДн второй стороны не видно (журнал читает любой член фирмы, 116:141-144).

- [ ] **Шаг 12: Глазами и коммит**

Три момента спека § 7 на прод-сборке: ДТП без второй стороны (наезд на препятствие) — все поля необязательны, бланк собирается; ДТП, где вторая сторона уехала, — подпись одна; ДТП, помеченное ошибочным, — из чипа «к сообщению» ушло и в ленте молчит.

```
npm run qa:map && npm run lint && npm run test:run
```

Абзацы в `app-guide.ts` про оба маршрута. Коммит: `feat(incidents): список и карточка ДТП`.

---

### Task 8: Europäischer Unfallbericht (PDF)

**Files:**
- Create: `src/lib/reports/unfallbericht/document.tsx`, `src/lib/reports/unfallbericht/build-server.ts`, `src/lib/reports/unfallbericht/file-name.ts` + `.test.ts`
- Modify: `src/lib/actions/accidents.ts`, `next.config.ts`

**Interfaces:**
- Consumes: `registerReportFonts`, `REPORT_FONT_STACK` (`src/lib/reports/render/fonts.ts:14`, `:10`), `renderToBuffer` из `@react-pdf/renderer`, `renderSketchSvg` (`src/lib/report/sketch-svg.ts:73`), `sketchMarks` (`src/lib/reports/vehicle/sketch-marks.ts:37`), `svgToPng` и `signaturePng` (`src/lib/reports/image-prep.ts:37`, `:45`), Task 3 (`latestSignatures`, `reportReadiness`), Task 4 (`incidentsOpenMarkIds`).
- Produces: `buildUnfallbericht(accidentId)` — экшен, кладущий PDF в `documents` и обновляющий `report_path`.

**Почему свой документ, а не `ReportDocument`.** Общий рендерер (`src/lib/reports/render/pdf.tsx:562`) собирает НЕЙТРАЛЬНЫЙ отчёт из блоков (плитки, таблицы, хронология) и про бланк ничего не знает. Unfallbericht — не отчёт, а форма с фиксированными номерами разделов 1–15 и двумя колонками A/B; пытаться выразить её блоками значит получить документ, который страховой не узнает. Общее берём: шрифты (`Noto Sans` — иначе нет умлаутов), растеризацию эскиза, подготовку подписи.

**Язык — всегда немецкий**, язык интерфейса ни при чём (спек § 5.3, как язык выгрузок): бланк читает немецкая страховая. Тексты бланка — **константы в `document.tsx`, НЕ ключи i18n**: их незачем переводить, и попадание в словарь означало бы, что однажды кто-то их переведёт.

- [ ] **Шаг 1: Имя файла и тест**

```ts
// src/lib/reports/unfallbericht/file-name.ts
/**
 * `unfallbericht-2026-09-20-1432.pdf`. Метка времени — не украшение: пересборка
 * кладёт НОВЫЙ файл рядом (старый мог уже уйти страховой, спек § 5.3), и два
 * файла одного дня обязаны отличаться.
 */
export function unfallberichtFileName(builtAtLocal: string): string { … }
```

Тест: два вызова в одну минуту дают разные имена (секунды в метке), имя не содержит ничего, кроме `a-z0-9.-`.

- [ ] **Шаг 2: Документ** (`document.tsx`) — разделы синего бланка по порядку:

| № | Раздел бланка | Откуда берём |
|---|---|---|
| 1 | Datum des Unfalls | `occurred_at` в поясе фирмы, дата и время |
| 2 | Ort | `location_text`; координаты отдельной строкой, если есть |
| 3 | Verletzte | **не собираем** — печатаем `keine Angabe`, НЕ `nein` |
| 4 | Sachschaden außer an A/B | **не собираем** — `keine Angabe` |
| 5 | Zeugen | `witnesses[]` (имя + контакт) |
| 6 | Versicherungsnehmer/Halter | A: `organizations.name` (адреса в базе нет — `—`); B: `other_name`, `other_address` |
| 7 | Fahrzeug | A: марка, модель, госномер машины; B: `other_make`, `other_plate` |
| 8 | Versicherungsgesellschaft | A: `insurer`, `policy_number`, `Selbstbeteiligung` (снимок); B: `other_insurer`, `other_policy_number` |
| 9 | Fahrer | A: ФИО водителя из `incidentsLookup`; B: `other_name` |
| 10–11 | Schadenstellen / sichtbare Schäden | подписи панелей и типов отметок связанных актов |
| 12 | Unfallumstände | `description` + вина (`Unser Fahrer` / `Gegenseite` / `Nicht geklärt`) |
| 13 | Unfallskizze | эскиз кузова с отметками (PNG) |
| 14 | Bemerkungen | полиция (`Polizei: ja/nein`, `Aktenzeichen`), координаты, `note` |
| 15 | Unterschriften | PNG подписей; без второй — надпись |

Два честных решения, которые надо записать и не «дорисовывать»:

```tsx
// Разделы 3 и 4 бланка мы НЕ собираем (спек § 5.1 таких полей не заводит).
// Печатаем «keine Angabe», а не «nein»: «пострадавших нет» — утверждение,
// которого мы не проверяли, и в документе для страховой оно было бы ложью.
// Завести поля — кандидат в фазу 3, записать в стыки.
const NOT_COLLECTED = "keine Angabe";

// Подписи второй стороны нет — так и пишем (решение владельца 20.09, спек § 5.3).
const NO_OTHER_SIGNATURE = "Unterschrift der Gegenseite liegt nicht vor";
```

Раскладка: `Page size="A4"`, две колонки `Fahrzeug A` / `Fahrzeug B` одинаковой ширины с рамками, номера разделов в кружках слева, `fontFamily: REPORT_FONT_STACK`. Колонтитул: `Europäischer Unfallbericht · <госномер> · <дата ДТП>` и `Seite n von N`.

- [ ] **Шаг 3: Сборка** (`build-server.ts`)

```ts
/**
 * Данные → PDF → файл в documents → report_path.
 *
 * Порядок fail-closed: гард (в экшене) → чтение → готовность подписей →
 * картинки → рендер → загрузка → запись пути. Путь пишется ПОСЛЕДНИМ: файл без
 * строки — мусор, который уберут; строка без файла — ссылка в никуда, по
 * которой человек отдаст страховой 404.
 */
```

Картинки: эскиз — `svgToPng(renderSketchSvg(view, sketchMarks(marks, ids)), 900)` по каждому виду, где есть отметки; подписи — `signaturePng(buf)` после скачивания из бакета `signatures` служебным клиентом (бакет приватный).
Путь: `${orgId}/incidents/accidents/${accidentId}/${unfallberichtFileName(...)}` — второй сегмент `incidents` попадает под политику загрузки 162 (`162:214-222`), и отдельной политики не нужно. Загрузка — **пользовательским** клиентом: право `incidents: edit` политика и проверяет; служебный ключ здесь расширил бы доступ без нужды.
Старый файл НЕ удаляется (спек § 5.3).

- [ ] **Шаг 4: Шрифты в бандле функции — проверить, а не понадеяться**

`registerReportFonts` читает `.ttf` с диска по собранному строкой пути, и трассировка Next их не видит: `next.config.ts:7-9` кладёт их вручную и только в маршрут досье. Экшен ДТП живёт в бандле страницы, поэтому:

```ts
  outputFileTracingIncludes: {
    "/api/reports/vehicle-dossier": ["./src/lib/reports/render/fonts/*.ttf"],
    // Unfallbericht собирается server action'ом со страницы карточки ДТП —
    // шрифты обязаны попасть в её бандл, иначе на Vercel PDF упадёт на
    // Font.register («ENOENT»), а локально соберётся: cwd там настоящий.
    "/incidents/accidents/[id]": ["./src/lib/reports/render/fonts/*.ttf"],
  },
```

Проверка после `npm run build` — **обязательный шаг, а не пожелание**:

```
grep -c NotoSans .next/server/app/\(app\)/incidents/accidents/\[id\]/page.js.nft.json
```

Ноль — значит трассировка ключ не приняла; тогда **запасной путь, уже описанный**: вынести сборку в route handler `src/app/api/incidents/unfallbericht/route.ts` (POST с `accidentId`), добавить ключ `"/api/incidents/unfallbericht"` в тот же список (ровно как у досье, где это уже работает), а кнопка на карточке зовёт его `fetch`'ем и по ответу делает `router.refresh()`. Выбор делается по результату grep, а не по вкусу.

- [ ] **Шаг 5: Экшен и кнопка**

`buildUnfallbericht(accidentId)` в `src/lib/actions/accidents.ts`: гард `requireIncidentsEdit`, `reportReadiness` → без подписи водителя `ActionError("accNeedDriverSignature")`, сборка, `update accidents set report_path, report_built_at … .select("id")`, `trackAction(session, "buildUnfallbericht", "ok")`.
Кнопка на карточке: «Собрать Unfallbericht» / «Собрать заново» (когда `report_path` уже есть) + строка «Предыдущий бланк останется на месте: он мог уже уйти страховой».

- [ ] **Шаг 6: ПДн третьих лиц в готовом файле**

PDF с именем, адресом и страховой второй стороны лежит в приватном бакете под политикой модуля (162). Проверить запросом: подписанная ссылка на `report_path` НЕ выдаётся члену фирмы без `incidents` (шаг 4 задачи 1 уже подтвердил политику — здесь проверяем именно этот файл). В `docs/legal/Loeschkonzept.md` пункт про хранение таких файлов — задача 12.

- [ ] **Шаг 7: Глазами на настоящем бланке**

Собрать PDF по сидовому ДТП, открыть рядом со скан-образцом синего бланка: порядок разделов, умлауты (`Straße`, `Gegenseite`), эскиз не пустой, подпись читается, «Unterschrift der Gegenseite liegt nicht vor» стоит на месте подписи B, а не в примечаниях.

- [ ] **Шаг 8: Коммит**

```
npm run build && npm run lint && npm run test:run
```

Коммит: `feat(incidents): Europäischer Unfallbericht в PDF`.

---

### Task 9: Ремонт из ДТП и счётчики в карточке машины

**Files:**
- Modify: `src/app/(app)/fleet/[id]/damage/page.tsx`, `src/components/fleet/damage-hub.tsx`, `src/components/fleet/repair-wizard.tsx`, `src/app/(app)/fleet/[id]/page.tsx`, `src/app/(app)/incidents/accidents/[id]/page.tsx`

**Interfaces:** Consumes Task 4 (`incidentsOpenMarkIds`), Task 3. Produces параметр `?repair=<accidentId>` у экрана повреждений и строку «ДТП: N» в карточке машины.

Заводить новый путь создания ремонта не надо: закрытие отметок позицией ремонта уже существует (`createDamageRepair` в `src/lib/actions/vehicle-inspection-actions.ts:290-400`), и второй такой путь развёл бы правило закрытия на два.

- [ ] **Шаг 1: Предвыбор отметок в мастере ремонта**

`src/components/fleet/repair-wizard.tsx:15-25` — добавить проп:

```tsx
  /** Отметки, отмеченные заранее (переход из карточки ДТП): человек пришёл
   *  чинить ПОСЛЕДСТВИЯ КОНКРЕТНОГО ДТП, а не всё открытое на машине. */
  preselectMarkIds?: string[]
```

и инициализацию `useState<Record<string, boolean>>(() => Object.fromEntries((preselectMarkIds ?? []).map((id) => [id, true])))`. Остальные открытые отметки остаются в списке и снимаемы — вдруг чинят заодно.

- [ ] **Шаг 2: Параметр экрана повреждений**

`src/app/(app)/fleet/[id]/damage/page.tsx:35-38` — `searchParams: Promise<{ add?: string; repair?: string }>`. При `repair` — `initialScreen="repair"` (сегодня `:282` умеет только `add === "1" ? "inspect" : "hub"`) и `preselectMarkIds` из `incidentsOpenMarkIds(session, repair)`.
Если у человека нет права `incidents`, служебное чтение бросит `Forbidden` — **ловим и просто не предвыбираем** ничего: экран повреждений принадлежит другому модулю и падать из-за чужого параметра не должен.

- [ ] **Шаг 3: Кнопка на карточке ДТП**

«Завести ремонт» → `/fleet/<vehicleId>/damage?repair=<accidentId>`, видна **только** при `canEditModule(session, "inspection") || canEditModule(session, "fleet")`: страница ровно это и проверяет (`damage/page.tsx:39-41`), и у человека с одним `incidents` кнопка вела бы на молчаливый редирект в `homePath`. Без права — строка словами: «Ремонт заводит тот, у кого есть доступ к автопарку».
Кнопка не показывается, когда открытых отметок у связанных актов нет (чинить нечего) — вместо неё строка «Повреждения по этому ДТП уже закрыты ремонтом» или «Актов повреждений к ДТП не привязано».

- [ ] **Шаг 4: Счётчик в карточке машины**

`src/app/(app)/fleet/[id]/page.tsx` — по образцу строки штрафов из фазы 1 (задача 9 того плана): `count`-запрос по `accidents` (`.eq("vehicle_id", id).is("voided_at", null)`, `head: true`) **только при `hasModuleAccess(session, "incidents")`**. Строка «ДТП: N» → `/incidents/accidents?vehicle=<id>`. Без права строки нет вовсе — не «0» (находка A2).
Отказ удаления машины с ДТП объяснить словами: поймать нарушение внешнего ключа `accidents_vehicle_id_fkey` и кинуть `ActionError("vehicle_has_accidents")` — «У машины есть ДТП, удалить её нельзя, убери в архив».

- [ ] **Шаг 5: Карточка сотрудника — НЕ делаем.** Спек § 4.2 заводит счётчик штрафов за 12 месяцев, про ДТП у сотрудника не говорит ничего, а «ДТП на водителя» — разговор о его работе, который владелец не заказывал. Записать в стыки как кандидата фазы 3, а не дорисовать.

- [ ] **Шаг 6: Глазами и коммит**

Под тремя аккаунтами: `fleet` без `incidents` (строки «ДТП» нет), `incidents: view` (строка есть, кнопки ремонта нет), `incidents: edit` + `fleet: edit` (кнопка ведёт в мастер с уже отмеченными отметками этого ДТП).

```
npm run lint && npm run test:run
```

Коммит: `feat(incidents): ремонт из ДТП и счётчик ДТП в карточке машины`.

---

### Task 10: Напоминание «сообщить страховой в 7 дней»

**Files:**
- Create: `src/lib/reminders/accidents-block.ts` + `.test.ts`
- Modify: `src/lib/reminders/query.ts`

**Interfaces:** Consumes Task 3 (`accidentDeadlines`). Produces `accidentReminders` и блок выборки в `getReminders`. Категория `incident` и маршрутизация на ответственного за `incidents` **уже есть** (`query.ts:64`, `:145`) — миграции и правки `reminders/page.tsx` не нужны.

- [ ] **Шаг 1: Падающий тест** `src/lib/reminders/accidents-block.test.ts`

```ts
import { describe, expect, it } from "vitest";
import { accidentReminders } from "./accidents-block";

const base = { id: "a1", plate: "B-DT 2002", occurredDay: "2026-09-20", insurer_reported_on: null, voided_at: null };

describe("напоминание о сообщении страховой", () => {
  it("одна строка на ДТП, с госномером и датой", () => {
    const [r] = accidentReminders({ accidents: [base], today: "2026-09-24" });
    expect(r.key).toBe("accident-insurer_report-a1");
    expect(r.category).toBe("incident");
    expect(r.title).toBe("B-DT 2002");
    expect(r.href).toBe("/incidents/accidents/a1");
    expect(r.detail).toContain("2026-09-27");
    expect(r.actionRequired).toBe(true);
    expect(r.daysUntil).toBe(3);
  });

  it("просрочено — красное; крестиком не прячется", () => {
    const [r] = accidentReminders({ accidents: [base], today: "2026-10-01" });
    expect(r.severity).toBe("red");
    expect(r.actionRequired).toBe(true);
  });

  it("сообщили — строки нет", () => {
    expect(accidentReminders({ accidents: [{ ...base, insurer_reported_on: "2026-09-22" }], today: "2026-09-24" })).toEqual([]);
  });

  it("машина без госномера не даёт пустой строки «что-то горит»", () => {
    const [r] = accidentReminders({ accidents: [{ ...base, plate: "" }], today: "2026-09-24" });
    expect(r.title).not.toBe("");
  });
});
```

- [ ] **Шаг 2: Реализовать блок** — чистый, без базы, по образцу `fines-block.ts`:

```ts
// src/lib/reminders/accidents-block.ts — «сообщить страховой о ДТП» (спек § 3.3).
//
// Окно — семь дней с ДТП, и строка видна с первого дня (см. accident-deadlines):
// у штрафа срок бывает за месяцы вперёд, у ДТП — неделя, и предупреждать за три
// дня до конца значит молчать больше половины срока.
//
// Подпись фиксированной локалью "de", как весь движок: getReminders(orgId) не
// знает локали зрителя — маршрутизация по ответственным происходит до рендера.
```

`title` — госномер; при пустом (машина без номера) — подпись «ДТП <дата>», чтобы строка не читалась как «что-то горит».

- [ ] **Шаг 3: Блок выборки в `getReminders`** — сразу после блока штрафов (`query.ts:520-587`), переиспользуя уже посчитанные там `todayLocal` и карты `fleetById` / `archivedPlates`:

```ts
  // 6c. ДТП: срок сообщения страховой (164). Запрос RLS-scoped — у кого нет
  // модуля «ДТП и штрафы», тот и строк не увидит.
  //
  // Пояс фирмы, не UTC: день ДТП считается тем же todayLocal/dateIn, что и
  // сроки штрафов выше. Машина после ДТП часто уже в архиве (списали), поэтому
  // госномер добирается тем же точечным запросом, что у штрафов.
  const accidentRows = await readAll<{ … }>((from, to) =>
    supabase.from("accidents")
      .select("id, vehicle_id, occurred_at, insurer_reported_on, voided_at")
      .eq("organization_id", orgId)
      .is("voided_at", null)
      .is("insurer_reported_on", null)
      .order("id").range(from, to),
  );
```

День ДТП — `dateIn(occurred_at, tz)` (`src/lib/i18n/datetime.ts:137`), **не** `slice(0,10)` по UTC: столкновение в 23:50 по Берлину иначе получило бы срок на сутки раньше.
Ошибку чтения писать в `console.error`, как это делает блок штрафов (`query.ts:559`): лента не должна падать целиком из-за одного блока.

- [ ] **Шаг 4: i18n**

```
npm run i18n:add -- accInsurerDue "Versicherung melden" "Сообщить страховой" "Anunță asigurarea" "Report to insurer" "Sigortaya bildir" "Zgłoś ubezpieczycielowi"
```

- [ ] **Шаг 5: Проверить лентой, а не тестом**

`npm run seed` → открыть `/reminders` под аккаунтом с `incidents`: две строки (жёлтая — свежее ДТП, красная — десятидневное); под аккаунтом без `incidents` — ни одной. Ответственный за `incidents` в «Ответственных» получает обе (маршрутизация `REMINDER_RESPONSIBILITY.incident = "incidents"`, `query.ts:145`).

- [ ] **Шаг 6: Коммит**

```
npx vitest run src/lib/reminders && npm run lint && npm run test:run
```

Коммит: `feat(incidents): напоминание о сообщении страховой о ДТП`.

---

### Task 11: Сид — три момента спека § 7

**Files:**
- Modify: `scripts/seed-pilot.ts`

**Interfaces:** Consumes Task 1. Produces демо-ДТП, покрывающие пустое / ошибся / через время.

Блок ставится сразу после блока штрафов (`scripts/seed-pilot.ts:2846-3220`) и повторяет его устройство: `count`-проверка от повторного сида, `fineDay`-подобный расчёт дат в поясе Берлина, вставка одинаковым набором ключей (PostgREST в пакетной вставке подставляет NULL, а не умолчание схемы — грабля с `tax_id` из AGENTS.md).

- [ ] **Шаг 1: Шесть ДТП**

1. **Сегодняшнее, чужая вина, всё заполнено**: вторая сторона, свидетель, полиция вызвана с номером дела, обе подписи, один связанный акт повреждений, `policy_id` = Haftpflicht, `deductible` снят, `insurer_reported_on = null`. → жёлтая строка в ленте, чип «к сообщению», кнопка «Собрать Unfallbericht» активна.
2. **Десятидневное, не сообщено** → красная строка в ленте (момент «через время»).
3. **Без повреждений нашей машины** (наш водитель задел чужое зеркало на парковке): `fault = 'ours'`, `policy_id` = Vollkasko, акт НЕ связан, `location_text` заполнен, координат нет. Проверяет, что карточка и бланк живут без единой отметки, а кнопка «Завести ремонт» честно говорит, что чинить нечего.
4. **Вторая сторона уехала**: все `other_*` пустые, `police_called = true` с номером дела, подпись ТОЛЬКО водителя, `witnesses` — один свидетель. Проверяет надпись «Unterschrift der Gegenseite liegt nicht vor» в PDF и пустые блоки на карточке.
5. **Закрытое**: `insurer_reported_on`, `settled_on`, `insurer_amount`, `company_amount`, `deductible` — чип «закрыты», в ленте молчит.
6. **Помеченное ошибочным**: `voided_at`, `voided_by`, `void_reason = 'Verwechslung mit anderem Fahrzeug'` — серое, вне счётчиков и ленты.

Плюс: у строки № 2 — водитель **в архиве** (штраф фазы 1 уже завёл такого, переиспользовать `exDriver`), у строки № 5 — машина **в архиве** (`oldVan`): «через время» из спека § 7.

- [ ] **Шаг 2: Подписи и файл бланка** — PNG-заглушки подписи класть тем же служебным клиентом, что кладёт файл штрафа (`seed-pilot.ts:3186-3200`), пути `<org>/accidents/<id>/driver-<ts>.png`. Собранный PDF в сиде НЕ генерируем (тянуть рендер в сид незачем), `report_path` оставляем пустым: кнопка «Собрать» на стенде должна быть нажимаема — это и есть проверка.

- [ ] **Шаг 3: Связь с актом** — взять существующий поданный акт машины из сида повреждений и завести строку `accident_damage_inspections`. Если актов нет — напечатать в лог строку «Accidents: связанных актов не заведено — экран связи на стенде пуст», как это делает блок штрафов про расхождение плана и закрепления (`:3212-3215`). Молчать о непокрытом состоянии нельзя.

- [ ] **Шаг 4: Голый `IMP01` остаётся голым** — ДТП ему не заводить: богатый сид прячет пустые состояния (`docs/testing-policy.md`).

- [ ] **Шаг 5: ПДн третьих лиц в сиде** — имена второй стороны и свидетелей брать **явно выдуманные** (`Max Mustermann`, `Erika Musterfrau`, `Zeuge: Klaus Beispiel`): сид попадает на демо-стенды и в скриншоты, и настоящее имя там жить не должно. Пометить это комментарием над блоком, иначе через полгода кто-нибудь «оживит» данные для правдоподобия.

- [ ] **Шаг 6: Прогнать и коммит**

```
npm run db:reset && docker restart supabase_kong_kepwise && npm run seed && npm run qa:routes
```

Коммит: `feat(incidents): демо-ДТП в сиде — шесть состояний, три момента спека`.

---

### Task 12: i18n, справочник, карта, «Что нового», журнал, юридический пакет

**Files:**
- Modify: `src/lib/i18n/messages/*.ts` (через `npm run i18n:add`), `src/lib/assistant/app-guide.ts`, `qa/map.json`, `scripts/qa-routes.mjs`, `CHANGELOG.md`, `src/lib/whats-new.ts`, `docs/legal/AVV-Auftragsverarbeitung.md`, `docs/legal/Loeschkonzept.md`, `docs/legal/Verzeichnis-Verarbeitungstaetigkeiten.md`, `src/app/legal/avv/page.tsx`, `src/app/datenschutz/page.tsx`

- [ ] **Шаг 1: Добить i18n** — пройти по коду задач 6–10 и добавить недостающие ключи одной пачкой (`npm run i18n:add`, 6 локалей, немецкий якорь). Минимум: `incAccidents`, `accNew`, `accNone`, `accNoneForFilter`, `accChipToReport`, `accChipInProgress`, `accChipClosed`, `accStDraft`, `accStReady`, `accStReported`, `accStSettled`, `accStVoided`, `accPlace`, `accPlaceAsk`, `accPlaceDenied`, `accParty`, `accPartyPrivacy`, `accPartyLeft`, `accWitnesses`, `accWitnessPrivacy`, `accPolice`, `accPoliceCase`, `accDamageActs`, `accLinkAct`, `accInsurer`, `accInsurerSuggested`, `accDeductibleSnapshot`, `accSignDriver`, `accSignOther`, `accNoOtherSignature`, `accBuildReport`, `accRebuildReport`, `accNeedDriverSignature`, `accNotDeletable`, `accVoidedNote`, `accCreateRepair`, `accNothingToRepair`, `accInsurerDue`, `errAccidentVoided`, `errAccidentNotDeletable`, `errInvalidCoords`, `errPoliceCaseNoPolice`, `errSettleNeedsReport`, `errAlreadyLinked`, `errActOtherVehicle`, `errNeedDriverSignature`, `vehicleHasAccidents`, `actCreateAccident` … `actBuildUnfallbericht`.
Немецкие термины бланка — по глоссарию, без перевода. Ключ `incAccidentsSoon` удалить, если `keys-exist.test.ts` показывает его неиспользуемым.

- [ ] **Шаг 2: Справочник ассистента** — свести абзацы задач 6, 7, 8, 9 в блок `src/lib/assistant/app-guide.ts` сразу после блока штрафов (`:206-263`). Дописать правила, которые машина проверить не может:
- ДТП не удаляется — помечается ошибочным с причиной; штраф удаляется, пока чист, а ДТП нет никогда, потому что по нему уходит документ страховой;
- бланк собирается без подписи второй стороны, и в нём это написано словами;
- полис подсказан по вине, франшиза — снимок на момент ДТП, и после продления полиса в деле остаётся прежняя;
- вина меняется (протокол полиции через две недели), и полис при этом сам не переписывается — пересчитать предлагает кнопка;
- данные второй стороны и свидетелей видит только право «ДТП и штрафы», в журнал событий они не пишутся;
- GPS спрашивается по нажатию и только по HTTPS; отказ — не поломка, место вводится руками;
- «Завести ремонт» требует ещё и права на автопарк — это другой модуль.

- [ ] **Шаг 3: Витрина ассистента — НЕ трогаем.** Спек § 4.3 относит витрину к фазе 3. `src/lib/assistant/datasets.ts` не меняется, `SECTION_LABEL` остаётся без `incidents`, счётчики `datasets.test.ts` (19/9/19) остаются как есть. Проверить командой, а не на веру: `npx vitest run src/lib/assistant/datasets.test.ts`.

- [ ] **Шаг 4: Карта и обход**

```
npm run qa:map
```

`scripts/qa-routes.mjs`: в `realIds()` (`:41-56`) — `accident: q("select id from accidents where organization_id='$ORG' order by occurred_at desc limit 1")`; в `guess` (`:63-74`) — `accidents: ids.accident`. Без этого маршрут `/incidents/accidents/[id]` уйдёт в «не проверено».

```
npm run qa:routes
```

- [ ] **Шаг 5: Юридический пакет — ПДн третьих лиц (обязательный пункт фазы)**

Это единственное место, где новая категория субъектов доходит до документов, которые видит клиент. Пропустить нельзя: до фазы 2 KEPwise обещал клиенту, что обрабатывает данные только его сотрудников и пользователей.

1. `docs/legal/Verzeichnis-Verarbeitungstaetigkeiten.md` — строка заведена в задаче 1; сверить формулировки с тем, что реально получилось в коде (какие поля, какой бакет, какое право).
2. `docs/legal/AVV-Auftragsverarbeitung.md` § 2 — в «Datenkategorien» добавить: «Unfalldaten einschließlich Daten Dritter (Unfallgegner: Name, Anschrift, Versicherer, Versicherungsscheinnummer, Kennzeichen) und Zeugen (Name, Kontakt)»; в «Betroffene» — «sowie **Dritte (Unfallgegner) und Zeugen**, deren Daten der Verantwortliche im Rahmen der Schadensregulierung erfasst».
3. `src/app/legal/avv/page.tsx:33-34` — те же две правки в § 2 (2) и (3) на немецком: страницу читает клиент при акцепте. **Повторного акцепта это не требует** — версия договора в базе не хранится, есть только `avv_accepted_at` (`src/types/database.ts:355`). Поэтому расширение категорий стоит показать владельцу отдельно в чате: формально акцепт не сбрасывается, по сути это изменение предмета обработки.
4. `src/app/datenschutz/page.tsx` — в перечень категорий данных добавить пункт про данные участников ДТП и свидетелей с основанием ст. 6(1)(f) DSGVO (Schadensregulierung).
5. `docs/legal/Loeschkonzept.md` — строка в таблицу сроков: «Unfalldaten и переписка по страховому случаю (вкл. данные второй стороны и свидетелей) — по истечении срока урегулирования, но не менее общих коммерческих сроков (§ 257 HGB, 6/10 лет), с пометкой «уточнить у юриста»», и в раздел «Реализация (статус)» — «⏳ данные третьих лиц из ДТП авто-удаления пока не имеют; удаляются вместе с ДТП при удалении организации (каскад)».

Ни одной из этих правок компилятор и сторожа не потребуют — поэтому шаг стоит отдельным пунктом с чек-боксом.

- [ ] **Шаг 6: «Что нового» и журнал** (скилл `whats-new`)

Запись в `CHANGELOG.md` под новой версией (следующая за `v0.41.0` — `v0.42.0`), `WHATS_NEW_VERSION` в `src/lib/whats-new.ts:20` под неё же, `whatsNew1…N` во всех 6 локалях. Текст — только про то, что человек увидит в работе:

> ДТП теперь оформляется с телефона прямо на месте: машина, момент и место (GPS — одним касанием), водитель подставляется сам. Вторая сторона, свидетели, подписи и повреждения сохраняются по отдельности — связь пропала, введённое осталось. Europäischer Unfallbericht собирается в PDF по-немецки, в том числе когда вторая сторона уехала не подписав. Программа сама называет полис (Vollkasko при своей вине, Haftpflicht при чужой) и запоминает франшизу на момент ДТП, а «сообщить страховой в 7 дней» приходит напоминанием.

Сторож `src/lib/whats-new.test.ts` сверит версию заметки с верхней записью журнала.

- [ ] **Шаг 7: Полный прогон**

```
npm run lint && npm run test:run && npm run build
npm run qa:map && npm run qa:routes && npm run qa:grants && npm run qa:rls
```

- [ ] **Шаг 8: Агенты и коммит**

Агент `slice-check` (все семь слоёв на месте), затем `integration-seams` (читать стыки ниже, не задачи), затем `/qa`.
Коммит: `feat(incidents): справочник, карта, заметка о релизе, юридический пакет`.

---

## Стыки, за которыми смотреть в `integration-seams`

1. **Задача 1 ↔ фаза 1.** `move_vehicle_to_location` переписывается ВТОРОЙ раз за неделю. Тело копируется из 162 (`:241-367`) целиком; пропущенная строка исходной функции — тихая потеря данных при переезде, которую заметят через месяцы. Сверить построчно `diff` двух версий функции перед коммитом.
2. **Задача 2 ↔ 7/10.** `accidents` попадает в `GROWING` раньше первой выборки; любая выборка без `readAll`/`range` уронит сторож. Проверить все `.from("accidents")` в задачах 7, 9, 10.
3. **Задача 4 ↔ 7/8/9.** Служебное чтение полисов и актов — единственный способ увидеть их у человека с одним правом `incidents`. Любая новая выборка `insurance_policies` или `vehicle_damage_*` из раздела ДТП пользовательским клиентом вернёт пусто БЕЗ ОШИБКИ — и это невозможно заметить, если тестировать под админом. Тестировать под членом фирмы с ОДНИМ правом `incidents`.
4. **Задача 5 ↔ 6.** `momentToUtcIso` и `driverSourceOf` выносятся из `fines.ts` в общий модуль. Если их скопировать, подсказка водителя и запись разойдутся на сутки у одного и того же ввода — стык № 2 фазы 1 повторится в ДТП.
5. **Задача 6 ↔ next.config.** `Permissions-Policy: geolocation=()` — заголовок на весь домен; пока он не изменён, GPS не заработает нигде, и отказ выглядит как отказ человека. Проверять `curl -I`, а не глазами в интерфейсе.
6. **Задача 8 ↔ сборка.** Шрифты отчётов попадают в бандл только через `outputFileTracingIncludes`; локально PDF собирается всегда, на Vercel — нет. Проверка через `.nft.json` — обязательная, с готовым запасным путём (route handler).
7. **Задача 8 ↔ 3.** `reportReadiness` — единственный ответ на «можно ли собирать». Если кнопка начнёт решать это сама (`signatures.length > 0`), бланк однажды соберётся с подписью только второй стороны.
8. **Задача 9 ↔ чужой модуль.** `/fleet/[id]/damage` принадлежит `inspection`/`fleet` и проверяет права сам (`:39-41`). Кнопка «Завести ремонт» и предвыбор отметок обязаны это уважать: чужой параметр не должен ни ронять экран, ни открывать его тому, кому нельзя.
9. **Задача 10 ↔ 162.** Блок ДТП переиспользует `todayLocal`, `fleetById` и `archivedPlates`, посчитанные блоком штрафов выше по функции. Перестановка блоков местами оставит ДТП без госномеров архивных машин — а машина после ДТП как раз часто в архиве.
10. **ПДн третьих лиц ↔ всё.** Данные второй стороны и свидетелей не должны просочиться в `audit_log` (читает любой член фирмы), в `usage_events`/`trackAction` (читает провайдер), в витрины `ai_*` (фаза 3) и в скриншоты сида. Проверять не по памяти, а запросом: `select payload from audit_log where entity_type = 'accident'` — payload обязан быть пустым объектом.

## Известные ограничения, записанные осознанно (кандидаты фазы 3)

- Разделы 3 и 4 бланка (`Verletzte`, `Sachschaden außer an A und B`) не собираются — печатается `keine Angabe`. Писать `nein` нельзя: это утверждение, которого мы не проверяли.
- Адреса фирмы в базе нет (`organizations` его не хранит) — поле 6 колонки A печатает только название.
- Данных водительского удостоверения в бланке нет: они живут в `employee_documents`, а раздел ДТП туда принципиально не ходит (спек § 3.1а — «без реквизитов»).
- Файлы в бакете при переезде машины между депо остаются под префиксом старой локации (существующее поведение всех модулей); подписанная ссылка на Unfallbericht после переезда читается только тем, у кого `incidents` в старой локации.
- Счётчика ДТП в карточке сотрудника нет — владелец его не заказывал.

---

## Файлы, критичные для исполнения

- `docs/superpowers/specs/2026-09-20-incidents-design.md`
- `supabase/migrations/20260920150000_162_incidents_fines.sql`
- `supabase/migrations/20260912180000_116_rls_set_returning_helpers.sql`
- `src/lib/incidents/lookup-server.ts`
- `src/lib/reports/render/pdf.tsx`
