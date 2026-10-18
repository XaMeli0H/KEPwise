# Auftraggeber вместо GLS — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** убрать GLS из продукта целиком — база, код, тексты 6 локалей — без потери данных пилотов.

**Architecture:** одна миграция `270` переименовывает колонки/тип/значения и пересоздаёт зависящие
объекты по их ТЕКУЩИМ телам из базы; рядом — обратный скрипт. Код переводится на `client_*` одним
механическим проходом (иначе не компилируется), затем смысловые задачи: Marktzugang, ассистент,
тексты, сторож, релиз.

**Tech Stack:** Next.js (App Router), Supabase/Postgres, PostgREST, vitest.

**Spec:** `docs/superpowers/specs/2026-10-18-auftraggeber-neutral-design.md` (читать целиком,
особенно «Решения после проверки» и «Решения после прогулки» — пункты ниже ссылаются на них как
«спек П.N» и «спек Р.N»).

## Global Constraints

- Префикс бывшего `gls`: `client` в коде и БД; в тексте — `Auftraggeber`, не переводится ни в одной локали.
- Код списка Marktzugang и получателя: `AUFTRAGGEBER`; ключ `maList_AUFTRAGGEBER`; название «Unterlagen Auftraggeber».
- Старые миграции, CHANGELOG, прежние `whatsNew*`, спеки, планы, отчёты QA — не трогать.
- История (`audit_log`, `ma_export_submissions`, сохранённые снимки) не переписывается; старые значения читаются через одну карту `LEGACY_CLIENT_VALUES`.
- Новый i18n-ключ — только `npm run i18n:add`, во все 6 локалей.
- Пресеты перевозчика (GLS/DPD/Hermes/DHL/Amazon) остаются. Узнавание формата бумаги в `parse-uhb.ts` и промптах фото остаётся (исключение сторожа с причиной).
- Миграция в облако — владелец, через SQL Editor, после зелёной превью-сборки; пуш — сразу после.

## Переименования (единая таблица для всех задач)

| Было | Стало |
|---|---|
| `vehicles.gls_tour_number` | `client_tour_number` |
| `complaints.gls_status` (тип `complaint_gls_status`) | `client_status` (тип `complaint_client_status`) |
| `complaints.gls_tour_no / gls_vehicle_no / gls_task_no / gls_task_key / gls_task_status / gls_driver_name / gls_flags` | `client_tour_no / client_vehicle_no / client_task_no / client_task_key / client_task_status / client_driver_name / client_flags` |
| `warenschaden_claims.gls_claim_no / gls_claim_key / gls_tour_no` | `client_claim_no / client_claim_key / client_tour_no` |
| `complaints.status = 'waiting_gls'` | `'waiting_client'` |
| источник водителя `'gls_name'` | `'client_name'` |
| `ma_lists.code = 'GLS'`, `client_code 'GLS'`, `maList_GLS` | `AUFTRAGGEBER`, `AUFTRAGGEBER`, `maList_AUFTRAGGEBER` |
| виды снимков `gls_package / gls_file` (новые) | `client_package / client_file` (старые остаются допустимыми) |
| `complaints_gls_backfill`, `complaints_gls_flags_object`, прочие имена объектов с `gls` | `…client…` |
| `complaints.carrier default 'GLS'` | `default ''` |

Полный перечень объектов — не из этой таблицы, а из каталога базы (Task 1, Step 1).

## Review Focus

1. Жалоба в статусе «ждёт ответа», созданная до миграции, с `gls_status = accepted` — после миграции `client_status` и `resolution` прежние (Task 1, проверка 3).
2. Человек без права `claims` спрашивает ассистента о жалобах — имён водителей нет, как до миграции (Task 1, проверка 4).
3. Откат импорта машин, снятого до миграции, проходит (Task 2, тест `restorePatch`).
4. Фирма с `clients = ['DPD']` в день релиза — строки в напоминаниях есть, писем нет (Task 3).
5. Старая неотмеченная выгрузка `gls_package` отмечается как поданная с получателем `GLS`, не `OTHER` (Task 3).

---

### Task 1: Миграция 270, обратный скрипт, типы

**Files:**
- Create: `supabase/migrations/20261019120000_270_auftraggeber_neutral.sql`
- Create: `supabase/rollback/270_auftraggeber_neutral_down.sql`
- Create: `scripts/qa-gls-catalog.sql` (проверочные запросы, их же отдать владельцу)
- Modify: `src/types/database.ts`

**Interfaces:**
- Produces: схема из таблицы «Переименования»; `ComplaintClientStatus`, `ClientFlags` в `database.ts`; `ComplaintStatus` содержит `"waiting_client"`, не `"waiting_gls"`; `MaExportRecipient = "BNETZA" | "PQKEP" | "AUFTRAGGEBER" | "GLS" | "OTHER"`.

- [ ] **Step 1: Снять текущие тела из локальной базы.** `npm run db:reset` (скилл `local-stack`; в worktree — см. память supabase-cli-codesign), затем выгрузить в scratchpad:
  `pg_get_functiondef` для `pg_proc where prosrc ilike '%gls%'` (схемы `public`, `ai`); `pg_get_viewdef` для `pg_views where definition ilike '%gls%'`; `pg_policies where qual/with_check ilike '%gls%'`; `pg_constraint` (`pg_get_constraintdef ilike '%gls%'` или `conname ilike '%gls%'`); `pg_indexes where indexdef ilike '%gls%'`; `pg_trigger` с телами из первого списка. Ожидаемо в списке: `complaints_sync_legacy`, `complaint_status_from_legacy`, `complaints_gls_backfill`, `complaints_fill_tour_no`, `move_employee_to_location`, `warenschaden_backfill`, функции из 237/249, `ai.complaints`, `ai.warenschaden`.
- [ ] **Step 2: Написать миграцию** по шаблону скилла `new-migration`, в одной транзакции, порядок:
  1) `alter type complaint_gls_status rename to complaint_client_status`; `alter table … rename column` по таблице;
  2) пересоздать ВСЕ функции/триггерные функции из Step 1 с заменой имён (тела — из Step 1, не из файлов 105/111/257); права (`revoke/grant`) — как были;
  3) `drop view` + `create view` для `ai.*` из Step 1 с новыми именами колонок, с теми же `security_barrier`, `ai.can('claims')`, границей компании и grant'ами;
  4) check-ограничения: статус жалобы с `waiting_client`; источник водителя с `client_name`; `ma_export_submissions.recipient in ('BNETZA','PQKEP','AUFTRAGGEBER','GLS','OTHER')`; `ma_export_snapshots.kind` + `client_package`, `client_file` (старые `gls_*` остаются); переименовать ограничения/индексы с `gls` в имени;
  5) данные статуса при выключенных триггерах: `set local session_replication_role = replica; update complaints set status='waiting_client' where status='waiting_gls'; update … driver_source 'gls_name'→'client_name'; set local session_replication_role = origin;`
  6) Marktzugang (спек Р.2): `insert into ma_lists` строку `AUFTRAGGEBER` копией `GLS` с `client_code='AUFTRAGGEBER'`, `label_key='maList_AUFTRAGGEBER'`, названием «Unterlagen Auftraggeber»; `update` `ma_list_items`, `ma_item_marks`, `ma_finding_dismissals` `list_code`; `update ma_rules set lists = array_replace(lists,'GLS','AUFTRAGGEBER')`; `delete from ma_lists where code='GLS'`;
  7) `alter table complaints alter column carrier set default ''`;
  8) в конце — `do $$ … raise exception … $$`, если поиск Step 1 по каталогам что-то находит (кроме текста check-ограничений с допустимыми `'GLS'`/`gls_package`/`gls_file`).
- [ ] **Step 3: Обратный скрипт** — зеркально (переименование назад, тела функций/витрин из Step 1 как есть, `waiting_client`→`waiting_gls` при `replica`, список обратно). Проверить: на локальной базе миграция → обратный скрипт → снова миграция проходят без ошибок.
- [ ] **Step 4: Проверочные запросы** в `scripts/qa-gls-catalog.sql`: (1) поиск по каталогам пуст; (2) `select count(*) from ma_lists/ma_list_items/ma_item_marks/ma_finding_dismissals where …='GLS'` и `ma_rules where 'GLS' = any(lists)` — нули; (3) `select status, client_status, resolution, count(*) group by 1,2,3` — сохранить до и сравнить после, должны совпасть с заменой только `waiting_gls`→`waiting_client`; (4) под JWT пользователя без `claims` (как в `npm run qa:rls`) `select driver_name from ai.complaints` — пусто/NULL.
- [ ] **Step 5:** `npm run db:reset` с новой миграцией проходит; запросы Step 4 дают ожидаемое. Агент `migration-guard` по файлу 270 — без блокирующих находок.
- [ ] **Step 6: Типы** — `src/types/database.ts` по таблице переименований (интерфейсы выше).
- [ ] **Step 7: Commit** `feat(auftraggeber): миграция 270 — GLS → client в базе, обратный скрипт`. Сборка в этот момент не собирается — это ожидаемо, Task 2 её чинит; не пушить.

### Task 2: Механический перевод кода и сидов на `client_*`

**Files:** все файлы `src/`, `scripts/`, читающие или пишущие колонки/значения из таблицы переименований (`git grep -l -E 'gls_|waiting_gls|"GLS"|'"'"'GLS'"'"'' -- src scripts`); `src/lib/import/rollback.ts`; `scripts/complaints-smoke.sql`, `scripts/warenschaden-smoke.sql`, `scripts/qa-routes.mjs`, `scripts/seed-pilot.ts`, `scripts/seed-demo.ts`, `scripts/seed-fuel-months.ts`, `scripts/seed-heavy.ts`, `src/lib/demo/*`.

**Interfaces:**
- Consumes: типы Task 1.
- Produces: в коде нет `gls_*` колонок; переименованы идентификаторы и файлы: `GlsFlags`→`ClientFlags`, `ComplaintGlsStatus`→`ComplaintClientStatus`, `gls-document-fields.tsx`→`client-document-fields.tsx`, поля формы `glsTaskNo`→`clientTaskNo` и т.п.; `LEGACY_CLIENT_VALUES: Readonly<Record<string, string>>` в `src/lib/org/client-legacy.ts` (`{ waiting_gls: "waiting_client", gls_name: "client_name", gls_package: "client_package", gls_file: "client_file" }`) и `legacyClientValue(v: string): string`.

- [ ] **Step 1: Тест `restorePatch`** в `src/lib/import/rollback.test.ts`: снимок `{ id, plate_number: "B-KW 1", gls_tour_number: "T12" }` → патч содержит `client_tour_number: "T12"` и не содержит `gls_tour_number`. Запустить — FAIL.
- [ ] **Step 2:** дописать перевод в `restorePatch` рядом с переводом `address` (215). Тест — PASS.
- [ ] **Step 3: Тест истории жалобы**: в тесте `complaint-history` (или `statusLabel`) запись `audit_log` со статусом `waiting_gls` даёт ту же подпись, что `waiting_client`. FAIL → реализовать через `legacyClientValue` → PASS.
- [ ] **Step 4:** механически переименовать по таблице в `src/` и `scripts/`; сид — организация «GLS Pilot» → «KEP Pilot» (и в `qa-routes.mjs`); `suggestKind` — без проверки перевозчика, `batch.ts`/форма без жёсткого `"GLS"` (спек П.4), тесты `reason-map.test.ts` поправить: подсказка есть при `carrier=''` и `'DPD'`.
- [ ] **Step 5:** `npx tsc --noEmit` — 0 ошибок; `npm run test:run` — зелёный (тексты пока старые); `npm run db:reset` + сид проходят; `npm run qa:routes` находит организацию.
- [ ] **Step 6: Commit** `refactor(auftraggeber): код и сиды на client_*`.

### Task 3: Marktzugang — список любого заказчика

**Files:**
- Modify: `src/lib/marktzugang/trackers.ts` (`listApplies`/`hasClient`), `src/app/(app)/marktzugang/export/page.tsx` (`RECIPIENT_OF`, `RECIPIENT_LABEL`, пакет), `src/app/api/marktzugang/export/route.ts`, `src/app/(app)/marktzugang/lists/[code]/page.tsx`, `src/app/(app)/marktzugang/profile/page.tsx`, `src/lib/marktzugang/reminder-plan.ts`, `src/lib/actions/platform.ts` (`createOrg` без `carrier: 'GLS'`)
- Test: `src/lib/marktzugang/trackers.test.ts`, `rules.test.ts`, `reminder-plan.test.ts`, тест страницы списка/редиректа

**Interfaces:**
- Consumes: `LEGACY_CLIENT_VALUES` (Task 2).
- Produces: `recipientOfSnapshotKind(kind: string): MaExportRecipient` в `src/lib/marktzugang/export-kinds.ts` — `gls_*`→`"GLS"`, `client_*`→`"AUFTRAGGEBER"`, `bnetza_*`→`"BNETZA"`, `pq_*`→`"PQKEP"`, иначе `"OTHER"`.

- [ ] **Step 1: Тесты (FAIL):** `trackers.test.ts` — список `AUFTRAGGEBER` применим при `clients=['DPD']` и при `['GLS']`, не применим при `[]`; правило R-A2 срабатывает для `AUFTRAGGEBER`; `recipientOfSnapshotKind('gls_package') === 'GLS'`, `('client_file') === 'AUFTRAGGEBER'`, `('xyz') === 'OTHER'`; `reminder-plan.test.ts` — документ, впервые попавший под список `AUFTRAGGEBER` (нет прежней отметки базовой линии для этого списка), даёт строку напоминания и НЕ даёт письма 30/14/3 и `doc_expired`; на следующем прогоне — обычная рассылка.
- [ ] **Step 2:** реализовать: непустой `clients[]` = применим; `recipientOfSnapshotKind` вместо `RECIPIENT_OF[...] ?? "OTHER"`; новые снимки пишут `client_package`/`client_file`, отметки — `AUFTRAGGEBER`; базовая линия по списку — тем же механизмом, что `firstRun` (без новой миграции: признак — отсутствие отправленных уведомлений по документам этого списка до сегодняшнего прогона; если механизм требует колонку — остановиться и вернуться к владельцу).
- [ ] **Step 3:** `/marktzugang/lists/GLS` → `redirect("/marktzugang/lists/AUFTRAGGEBER")` до `notFound()`.
- [ ] **Step 4:** тесты PASS; `npm run test:run` зелёный.
- [ ] **Step 5: Commit** `feat(marktzugang): список Unterlagen Auftraggeber для любого заказчика`.

### Task 4: Ассистент

**Files:** `src/lib/assistant/datasets.ts`, `tools.ts`, `execute.ts`, `app-guide.ts`, `compliance-reference.ts`, `complaint-photo.ts`, `warenschaden-photo.ts`, `src/app/api/assistant/suggestions/route.ts`; тесты рядом.

- [ ] **Step 1: Тест (FAIL):** `execute.test.ts` — инструмент со статусом `waiting_gls` исполняется как `waiting_client`, не `invalid_payload`.
- [ ] **Step 2:** синоним через `legacyClientValue`; описания колонок и перечни — новые имена; `app-guide.ts` и `compliance-reference.ts` — «Auftraggeber», плюс абзац: список Marktzugang для любого заказчика; распознавание бумаг — по нынешнему формату, чужая бумага заполняется руками. В промптах фото подсказку о формате бумаги оставить (спек П.3), наружу GLS не выводить.
- [ ] **Step 3:** `npm run test:run` (включая `app-guide.test.ts`) зелёный. Commit `feat(assistant): Auftraggeber вместо GLS`.

### Task 5: Тексты 6 локалей, глоссарий, лендинг

**Files:** `src/lib/i18n/messages.ts`, `src/lib/i18n/glossary.ts`, `docs/i18n-glossary.md`, `src/lib/landing/copy.ts`, PDF/выгрузки (`src/lib/report*`, `export-rows.ts`), `mobile/appstore/review-notes.md`, `README.md`.

- [ ] **Step 1:** ключи с `Gls`/`gls` в имени переименовать (`cformGlsDoc`→`cformClientDoc`, `cstatus_waiting_gls`→`cstatus_waiting_client`, `cdrvsrc_gls_name`→`cdrvsrc_client_name`, `maList_GLS`→`maList_AUFTRAGGEBER` и т.д.) во всех 6 локалях и в коде.
- [ ] **Step 2:** значения: «GLS» → «Auftraggeber» с грамматикой языка (кроме прежних `whatsNew*` текущего журнала — их не трогать). Глоссарий: `Auftraggeber` — термин «не переводится»; из «why» прочих терминов убрать GLS. Лендинг: «… in einem echten KEP-Subunternehmen» во всех локалях (спек Р.11).
- [ ] **Step 3:** `npm run test:run` (паритет, `keys-exist`, глоссарий) зелёный; агент `i18n-parity` — без находок. Commit `feat(i18n): Auftraggeber вместо GLS в 6 локалях`.

### Task 6: Сторож «нет GLS»

**Files:** Create `src/lib/qa/no-gls.test.ts`.

- [ ] **Step 1:** тест: `git grep -n -i -w -E 'gls|gls_[a-z_]+'` по `src/` (кроме `*.test.*`, `__fixtures__`) пуст, кроме `EXEMPT: Record<string,string>` с причиной: пресеты перевозчика, `client-legacy.ts`, `export-kinds.ts`, узнавание шапки `parse-uhb.ts`, подсказки формата в `complaint-photo.ts`/`warenschaden-photo.ts`. Второй тест — «исключение не устарело» (по образцу `month-arithmetic.test.ts`). Третий — новые миграции (номер > 270) без `gls`.
- [ ] **Step 2:** PASS. Commit `chore(qa): сторож — GLS в коде только в исключениях`.

### Task 7: Релиз и переключение

- [ ] **Step 1:** скилл `whats-new`: пункты — «вместо GLS теперь Auftraggeber»; «Unterlagen Auftraggeber в Marktzugang виден любой фирме с заказчиком»; «заголовки колонок Excel-выгрузок жалоб и Warenschaden — Auftraggeber…, поправьте сводные таблицы».
- [ ] **Step 2:** визуальная проверка (скилл `local-stack`, под обычным сотрудником): жалоба (форма, карточка, вкладка «ждёт»), Warenschaden (список, карточка, «Из файлов»), Marktzugang (профиль, список, выгрузка), карточка сотрудника и машины, лендинг; на каждом — ни одного «GLS». Скриншоты — во временную папку, убрать после.
- [ ] **Step 3:** агент `integration-seams`, затем `/qa`.
- [ ] **Step 4:** до облака — запрос владельцу (спек Р.7): сколько фирм с непустым `clients[]` без GLS и их документов, которые новый срок делает просроченными; снять «до» по проверке 3 из `scripts/qa-gls-catalog.sql`.
- [ ] **Step 5:** пуш ветки → CI и превью Vercel зелёные → вечером (мимо 01:00/05:00/06:00 UTC, не в понедельник утром) владелец применяет 270 → `npm run qa:cloud` + `scripts/qa-gls-catalog.sql` в облаке → слияние в main → `/prod-check`. Красная сборка после применения — обратный скрипт.
