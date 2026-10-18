# Warenschaden / UHB — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Требования GLS по потерянным и повреждённым посылкам (Haftungsanerkenntnis, «UHB») как стадия жалобы: ожидаются из жалобы «потеряна», заполняются с фото или PDF, закрываются итогом и «кто погасил», считаются за месяц.

**Architecture:** Один вертикальный срез по правилам `AGENTS.md`: миграция (таблицы `warenschaden_*`, RLS по праву `claims`, триггеры путей, переопределение `move_employee_to_location` и `audit_entity_events`, витрина `ai.warenschaden`) → типы → чистая логика в `src/lib/warenschaden/` → server actions `src/lib/actions/warenschaden.ts` → экраны `/warenschaden` → сид → i18n. Бумага читается без ИИ из текстового PDF (`parse-uhb.ts`) и через Haiku из скана/фото (та же `AiFeature` `complaint`). Жалоба и требование связаны по `parcel_base`; `closeComplaint("lost")` рождает ожидаемое требование.

**Tech Stack:** Next.js App Router, Supabase (Postgres, RLS, Storage), server actions, vitest, pdfjs-dist 4.10.38, Anthropic SDK (tool-вызов), exceljs/@react-pdf (выгрузки), i18n 6 локалей через `npm run i18n:add`.

**Spec:** `docs/superpowers/specs/2026-10-18-warenschaden-uhb-design.md` (решения владельца 18.10 и отложенные вопросы — там). Образец соседнего среза: `docs/superpowers/specs/2026-10-14-gls-reklamationen-core-design.md`, миграции 257–259, `src/lib/actions/complaints.ts`.

## Global Constraints

- Каждая таблица — `organization_id uuid not null references public.organizations (id) on delete cascade`, индекс с `organization_id` первым, RLS через `member_org_ids()` + `module_org_ids('claims')` (чтение) и `edit_org_ids('claims')` (запись) — дословно как у `complaint_parcels` в 257.
- Гард action: `requireClaimsAccess()` = `getSessionContext()` → `hasOrgContext` → `canEditModule(session, "claims")` иначе `refuseEdit(session)` (копия из `complaints.ts:36-43`). Страницы: `isAdmin(session) || hasModuleAccess(session, "claims")`, иначе `redirect(homePath(session))`.
- Ошибки из actions — только `new ActionError("<код>")`; клиент читает `errorCode(e)`. Коды этого среза: `warenschaden_not_found`, `warenschaden_bad_transition`, `warenschaden_proof_required`, `warenschaden_reason_required`, `warenschaden_amount_required`, `warenschaden_split_mismatch`, `warenschaden_fault_required`, `warenschaden_exists:<id>`, `warenschaden_no_driver_share`, `invalid_file_path`, `invalid_month`.
- `.delete()` всегда с `.select("id")` и проверкой длины; растущие выборки — `readAll` с `.order()` и `.range()`; даты «сегодня» — `todayIn(tz)` на сервере, `localToday()` в формах.
- Пути файлов: `<organization_id>/warenschaden/<uuid>.<ext>` в бакете `documents`; база проверяет префикс триггером; удаление и подпись служебным ключом только после гарда и только пути с префиксом из `company_org_ids` текущей организации (как `deletableComplaintPaths`).
- История — `recordAuditEvent` с `entityType: "warenschaden"`: `warenschaden_status_changed {from,to,note}`, `warenschaden_driver_changed {from,to,source}`, `warenschaden_split_changed {from,to}`, `warenschaden_comment_removed {comment_id, files}`, `warenschaden_deleted {...}`, `warenschaden_expected {complaint_id}`.
- i18n: ключи с префиксом `uhb`, во все 6 локалей через `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`; не переводятся: Warenschaden, Haftungsanerkenntnis, UHB, Schaden-Nr., Forderung, Kreditorennummer, APL-Datum, Vergütung (добавить в `docs/i18n-glossary.md`). Раздел по-русски — «Warenschaden», бумага — «UHB (Haftungsanerkenntnis)».
- Статусы: `expected / open / found / lost / rejected / no_consequence`; `kind`: `lost / damaged`; `driver_source`: `complaint / plan / manual`; `fault_level`: `light / medium / gross / intent`; типы файлов: `uhb / paketdaten / task_report / invoice / rve / other`.
- Срок поиска: конец дня `received_on + 3 рабочих дня` (пн–пт, праздники земли фирмы) в поясе фирмы — `addWorkingDays` + `endOfDayIn`, как `computeDueAt` у жалоб.
- Vision — `getFeatureModel("complaint")` и учёт расхода с `feature: "complaint"` (новую `AiFeature` не заводим: та же бумага GLS, та же цена; отклонение от спека, записать в `qa/decisions.md`).
- CHANGELOG, версия и «Что нового» — только в Task 14; `qa/map.json` — `npm run qa:map` в Task 1 и Task 14.
- Коммиты: сообщение по-русски в стиле `git log`, пустая строка, `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`. Не пушить.

## Поправки по прогулке (спек, раздел «Уточнения после прогулки», обязательны для задач)

- Task 1: бэкфилл — `created_at = now()`, `status_changed_at = now()` (п. 11).
- Task 2 `link-rules.ts`: `ComplaintHit` получает `organization_id: string`; `decideLink(hits, kind, currentOrgId)` — попадание только в чужой организации → `tone: "other_depot"`, `otherDepotOrgId`, `complaintId: null`; `LinkTone` + `"other_depot"` (п. 3). `allowedWarenschadenActions("expected")` остаётся `[]`, но `list.ts` даёт `expectedDaysLeft(createdAt, expectDays, today): number` для плашки (п. 13). `validateSplit` — `amountEur` обязателен (п. 10).
- Task 5: `expectWarenschadenForComplaint` — только если у жалобы нет требований любого статуса (п. 1); `deleteComplaint` вызывает `dropExpectedForComplaint` (п. 2); поиск жалоб `in("organization_id", await companyOrgIdsOf(session.organization))`, при `other_depot` → `ActionError("warenschaden_other_depot")` (п. 3); `updateWarenschaden` при смене `parcelNumber` заново считает связь без побочных действий (п. 4); `closeWarenschaden` `lost` принимает `amountEur?: number` и требует сумму (п. 10); `reopenWarenschaden` из `found` чистит `proof_file_paths` и удаляет файлы (п. 14); `setWarenschadenRules` — только головная организация (`session.company` null или `organization.id === company.id`), чтение правил — `rulesOf(session)` = `session.company ?? session.organization` (п. 7); `addWarenschaden` принимает `expectedId?: string` (форма «Внести вручную») и всегда перезаписывает `kind` бумаги (п. 5, 15).
- Task 8: карточка `expected` — кнопки «Бумага пришла» и «Внести вручную»; `new?expected=<id>` предзаполняет форму; у `expected` в edit блок бумаги скрыт (п. 5); «Потеряно» с полем суммы, если пусто (п. 10); «жалоба в другом депо», если `complaint` не прочитался (п. 8). Ключи: `uhbPaperArrived` «Бумага пришла», `uhbEnterManually` «Внести вручную», `uhbComplaintOtherDepot` «Жалоба в другом депо», `uhbExpectedDaysLeft` «ещё {n} дн. до закрытия «без последствий»», `uhbLinkOtherDepot` «Жалоба в депо «{depot}» — переключи депо и заведи требование там», `errWarenschadenOtherDepot`.
- Task 9: номер посылки в карточке правится; «Подтвердить все» с подтверждением, если есть `closeComplaintAsLost` (`uhbConfirmAllClose` «Подтвердить все: {n} жалоб закроются «потеряна»»); файлы в бакет только при подтверждении; карточка «не распознано» для `source: "none"` (`uhbNotRecognized` «Не распознано — заполни поля»), три текста отказа через `photoErrorKey`; дубль Schaden-Nr. → «Приложить к существующему» (п. 4, 9, 12).
- Task 10: форма правил только в головной организации, в депо — `uhbRulesHeadOnly` «Правила Warenschaden задаются в головной организации»; `uhbRuleExpectWarn` «Уменьшение срока закроет старые ожидаемые уже следующей ночью» (п. 7).
- Task 11: крон читает `warenschaden_expect_days` головной организации; жалоба → `no_consequence` только если закрываемое `expected` — единственное требование жалобы (п. 1); напоминание «подвести итог» за прошлый месяц держится, пока нет строки `warenschaden_months` (п. 6).
- Task 1 (`move_employee_to_location`): переносить только `status in ('expected','open')` (п. 8).
- Task 7/12: строка «Требований этого месяца ещё в поиске: {n}» (`uhbMonthStillOpen`) во вкладке и в шапке выгрузки (п. 6).

## Review Focus

1. Бумага по посылке с ДВУМЯ жалобами (повтор Task): связь с последней по `occurred_on`, остальные — ссылками; тест `decideLink` (Task 2) и проверка `previewWarenschadenLink` (Task 5).
2. Повторное закрытие жалобы «потеряна» после «Вернуть в работу»: второго ожидаемого быть не должно — unique partial index и тест в смоуке (Task 1), тест `expectWarenschadenForComplaint` (Task 5).
3. Сумма «Другая» больше Forderung или отрицательная, доля водителя при пустом `driver_id`: `validateSplit` (Task 2) и action (Task 5).
4. Бумага-скан у фирмы без ИИ: маршрут отвечает `ai_unavailable` с `kind: "unknown"`, экран предлагает форму вручную, файл не теряется (Task 4, Task 9).
5. Крон 60 дней против ночного сброса демо и жалоб без `closed_at`: закрывает только `expected` старше N дней по `created_at`; жалобу переводит в `no_consequence` только если она всё ещё `lost` (Task 11).

---

### Task 1: Миграция 267, типы, SQL-смоук

**Files:**
- Create: `supabase/migrations/20261018120000_267_warenschaden.sql`
- Create: `scripts/warenschaden-smoke.sql`
- Modify: `src/types/database.ts` (после `ComplaintComment`, ~строка 1380; `Organization` — две колонки)
- Modify: `src/lib/qa/unbounded-select.test.ts` (массив `GROWING`: + `warenschaden_claims`, `warenschaden_comments`)
- Modify: `qa/map.json` (через `npm run qa:map`)

**Interfaces:**
- Produces: таблицы `warenschaden_claims`, `warenschaden_parcels`, `warenschaden_comments`, `warenschaden_months`; колонки `organizations.warenschaden_fault_required boolean default true`, `organizations.warenschaden_expect_days int default 60 check (between 7 and 365)`; функция `public.warenschaden_paths_ok(p_org uuid, p_paths text[]) returns boolean`; ветка `entity_type = 'warenschaden'` в `audit_entity_events`; ключи `warenschaden_moved`, `warenschaden_kept` в ответе `move_employee_to_location`; витрина `ai.warenschaden`; TS-типы `WarenschadenStatus`, `WarenschadenKind`, `WarenschadenDriverSource`, `WarenschadenFault`, `WarenschadenFileKind`, `WarenschadenClaim`, `WarenschadenParcel`, `WarenschadenComment`, `WarenschadenMonth`.

- [ ] **Step 1: Прочитать скилл `new-migration`** (`.claude/skills/new-migration/SKILL.md` и `template.sql`) и миграции 257–259 — шапка-журнал решений, порядок «колонки → бэкфилл → триггеры», проверки ДО/ПОСЛЕ в хвосте файла.

- [ ] **Step 2: Написать миграцию** `20261018120000_267_warenschaden.sql` (`begin; set local lock_timeout = '5s'; … commit;`):
  1. `organizations`: `add column if not exists warenschaden_fault_required boolean not null default true`, `warenschaden_expect_days integer not null default 60 check (warenschaden_expect_days between 7 and 365)`.
  2. `warenschaden_claims` — колонки по таблице спека «Модель данных»; `parcel_base` generated как в 257; `gls_claim_key text generated always as (upper(regexp_replace(gls_claim_no, '\s', '', 'g'))) stored`; checks: `status in (…)`, `kind in ('lost','damaged')`, `driver_source in (…)`, `fault_level in (…)`, `amount_eur >= 0`, `company_eur >= 0`, `driver_eur >= 0`, `jsonb_typeof(source_file_kinds) = 'object'`; `complaint_id uuid references public.complaints (id) on delete set null`; `driver_id uuid references public.employees (id) on delete set null`; `created_by`, `split_decided_by uuid references auth.users (id) on delete set null`; `updated_at` через `set_updated_at`; индексы `(organization_id, status)`, `(organization_id, parcel_base)`, `(organization_id, received_on)`, unique `(organization_id, gls_claim_key) where gls_claim_key is not null`, unique `(complaint_id) where complaint_id is not null and status = 'expected'`; RLS четыре политики как у `complaint_parcels`; `revoke all … from anon, authenticated; grant select, insert, update, delete … to authenticated`; `zzz_org_change_guard`.
  3. `warenschaden_parcels` — копия `complaint_parcels` с `claim_id` и составным FK `(claim_id, organization_id) references warenschaden_claims (id, organization_id) on delete cascade on update cascade` (нужен unique `(id, organization_id)` у `warenschaden_claims`).
  4. `warenschaden_comments` — копия `complaint_comments` (триггеры `_before_insert` с проверкой путей, `_only_cancel`, политики select+insert, `grant select, insert`).
  5. `warenschaden_months` — `organization_id`, `month date not null check (month = date_trunc('month', month)::date)`, `company_paid_eur numeric(10,2) not null check (>= 0)`, `paid_on date`, `note text not null default ''`, `file_paths text[] not null default '{}'`, `entered_by uuid references auth.users on delete set null`, `entered_at timestamptz not null default now()`, `updated_at`; unique `(organization_id, month)`; RLS как у claims; триггер путей.
  6. `warenschaden_paths_ok(p_org, p_paths)` — как `complaint_paths_ok` (найти в 257) с префиксом `'/warenschaden/'`; триггеры `warenschaden_claims_paths_own_org` (`before insert or update of source_file_paths, proof_file_paths, split_file_paths`), `warenschaden_months_paths_own_org`.
  7. Storage (по 259): в политике `"org members read their files"` добавить `'warenschaden'` в исключения; политика `"claims read warenschaden files"` на `(storage.foldername(name))[2] = 'warenschaden'`.
  8. `audit_entity_events` — тело из 258 целиком плюс ветка `when p_entity_type = 'warenschaden' and p_entity_id is not null then current_user_has_module(p_org, 'claims') and exists (select 1 from warenschaden_claims w where w.id = p_entity_id and w.organization_id = p_org)` и `'warenschaden'` в списке `in ('fine', 'accident', 'complaint', 'warenschaden')`.
  9. `move_employee_to_location` — тело из 258 целиком плюс: `v_ws_kept_ids uuid[]`, `v_ws_moved`, `v_ws_kept`; отбор остающихся по `gls_claim_key` (как для жалоб), перенос `warenschaden_claims` по `driver_id = p_employee and organization_id <> p_target and not (id = any (v_ws_kept_ids))`; посылки и лента едут каскадом составного FK; ключи ответа `'warenschaden_moved'`, `'warenschaden_kept'`.
  10. Бэкфилл: `insert into warenschaden_claims (organization_id, complaint_id, parcel_number, status, kind, gls_tour_no, driver_id, driver_source, created_at, status_changed_at) select c.organization_id, c.id, c.parcel_number, 'expected', 'lost', c.gls_tour_no, c.driver_id, case when c.driver_id is null then null else 'complaint' end, coalesce(c.closed_at, c.updated_at), coalesce(c.closed_at, c.updated_at) from complaints c where c.status = 'lost' and not exists (select 1 from warenschaden_claims w where w.complaint_id = c.id)` — **до** создания триггеров путей (пути пустые — порядок не важен, но правило «колонки → бэкфилл → триггеры» соблюсти). Дополнительные посылки жалобы — в `warenschaden_parcels` тем же insert … select.
  11. `ai.warenschaden` (`with (security_barrier = true)`): `parcel_number, status, kind, amount_eur, received_on, search_due_at, closed_at, gls_claim_no, gls_tour_no, no_prior_complaint, prior_signature, company_eur, driver_eur, fault_level, case when ai.can('claims') then e.full_name end as driver` с тем же join на организации компании, что у `ai.complaints`; `where w.organization_id = ai.require_org('claims')`; `grant select on ai.warenschaden to ai_reader`.
  12. Хвост: «Проверка ДО» (`to_regclass('public.warenschaden_claims') is null`) и «Проверка ПОСЛЕ» (число колонок `warenschaden_claims` = 44, `relrowsecurity` = true у четырёх таблиц, политика `claims read warenschaden files` = 1, `has_function_privilege('authenticated','public.warenschaden_paths_ok(uuid,text[])','execute')` = false, `count(*) from warenschaden_claims where status='expected'` = число жалоб `lost`).

- [ ] **Step 3: Агент `migration-guard`** на файл; устранить находки.

- [ ] **Step 4: Применить локально:** `npm run db:reset` → `docker restart supabase_kong_kepwise` → `npm run seed` (скилл `local-stack` при затруднениях). Ожидание: без ошибок; `npm run seed` печатает «Inserted complaint scenes».

- [ ] **Step 5: Написать SQL-смоук** `scripts/warenschaden-smoke.sql` по образцу `scripts/complaints-smoke.sql` (та же схема `smoke`, `set local role authenticated` + `request.jwt.claims`; begin … rollback; последняя строка `WARENSCHADEN SMOKE OK`). Секции: `backfill_expected_from_lost` (жалоба `lost` → одна `expected` с посылками), `expected_unique_per_complaint` (второй insert `expected` для той же жалобы → 23505), `claim_key_unique_ignores_spaces`, `paths_own_org` (чужой префикс → `warenschaden_path_foreign`), `comments_append_only`, `comments_only_cancel`, `org_change_guard`, `children_follow_claim`, `audit_warenschaden_branch` (claims видит, без claims — forbidden), `move_keeps_conflicting_key` (ответ содержит `warenschaden_moved`/`warenschaden_kept`), `ai_warenschaden_claims_only` (без claims имя водителя null), `storage_claims_only` (политика через `storage.objects` select под claims и без).

- [ ] **Step 6: Запустить смоук:** `docker exec -i supabase_db_kepwise psql -U postgres -d postgres -v ON_ERROR_STOP=1 < scripts/warenschaden-smoke.sql` → последняя строка `WARENSCHADEN SMOKE OK`.

- [ ] **Step 7: Типы** в `src/types/database.ts`: `WarenschadenStatus`, `WarenschadenKind`, `WarenschadenDriverSource`, `WarenschadenFault`, `WarenschadenFileKind`, интерфейсы `WarenschadenClaim` (все колонки, `amount_eur: number | null` и т. д.), `WarenschadenParcel`, `WarenschadenComment` (как `ComplaintComment` с `claim_id`), `WarenschadenMonth`; в `Organization`: `warenschaden_fault_required: boolean; warenschaden_expect_days: number`. `npx tsc --noEmit` зелёный.

- [ ] **Step 8: Сторожа и карта:** `GROWING` в `src/lib/qa/unbounded-select.test.ts` + две таблицы; `npm run qa:grants`, `npm run qa:rls`, `npm run qa:map`, `npm run test:run` — зелёные.

- [ ] **Step 9: Commit** — `feat(warenschaden): миграция 267 — требования GLS, посылки, лента, месяцы, витрина`.

---

### Task 2: Чистая логика требования

**Files:**
- Create: `src/lib/warenschaden/status.ts`, `status.test.ts`
- Create: `src/lib/warenschaden/deadline.ts`, `deadline.test.ts`
- Create: `src/lib/warenschaden/split.ts`, `split.test.ts`
- Create: `src/lib/warenschaden/link-rules.ts`, `link-rules.test.ts`
- Create: `src/lib/warenschaden/list.ts`, `list.test.ts`
- Create: `src/lib/warenschaden/labels.ts`
- Create: `src/lib/warenschaden/stats.ts`, `stats.test.ts`
- Create: `src/lib/warenschaden/paths.ts`, `paths.test.ts`

**Interfaces:**
- Consumes: типы Task 1; `addWorkingDays`, `workingDaysBetween` из `@/lib/scheduling/working-days`; `endOfDayIn` из `@/lib/complaints/deadline`; `parcelBase` из `@/lib/complaints/task-keys`.
- Produces:
  - `status.ts`: `type WarenschadenAction = "found" | "lost" | "rejected" | "reopen"`; `allowedWarenschadenActions(s: WarenschadenStatus): WarenschadenAction[]` (`open` → found, lost, rejected; `found | lost | rejected | no_consequence` → reopen; `expected` → []); `isWarenschadenClosed(s)` (found, lost, rejected, no_consequence); `WARENSCHADEN_STATUSES`, `WARENSCHADEN_KINDS`, `WARENSCHADEN_FAULTS`, `WARENSCHADEN_FILE_KINDS` — readonly массивы.
  - `deadline.ts`: `SEARCH_WORKING_DAYS = 3`; `searchDueAt(receivedOn: string, holidays: ReadonlyMap<string, unknown>, timeZone: string): string` (ISO); `searchState(c: { status: WarenschadenStatus; search_due_at: string | null }, today: string, holidays, timeZone): { tone: "none" | "ok" | "today" | "overdue"; workdaysLeft?: number; daysOverdue?: number }` — `none` у всех, кроме `open`.
  - `split.ts`: `type SplitPreset = "company" | "half" | "driver" | "custom"`; `type SplitInput = { preset: SplitPreset; companyEur?: number; faultLevel?: WarenschadenFault | null; comment?: string; filePaths?: string[] }`; `splitAmounts(amountEur: number, preset: SplitPreset, companyEur?: number): { companyEur: number; driverEur: number }` (центы: `half` → фирма `Math.ceil(cents/2)/100`, водитель остаток; `custom` — `companyEur` как есть, водитель `amount − company`); `validateSplit(amountEur: number | null, split: SplitInput, opts: { faultRequired: boolean; hasDriver: boolean }): string | null` — коды из Global Constraints (`warenschaden_amount_required` при null/0 сумме, `warenschaden_split_mismatch` при `companyEur` вне `[0, amount]`, `warenschaden_no_driver_share` при доле водителя > 0 без водителя, `warenschaden_fault_required` при доле > 0 без `faultLevel` и `faultRequired`).
  - `link-rules.ts`: `type ComplaintHit = { id: string; status: ComplaintStatus; occurred_on: string; driver_id: string | null; gls_tour_no: string; delivered_at: string | null }`; `type LinkTone = "green" | "green_open" | "yellow" | "red"`; `type LinkDecision = { complaintId: string | null; tone: LinkTone; noPriorComplaint: boolean; priorSignature: boolean; closeComplaintAsLost: boolean; reopenFromNoConsequence: boolean; commentOpenComplaint: boolean; others: string[] }`; `decideLink(hits: ComplaintHit[], kind: WarenschadenKind): LinkDecision` — по таблицам спека «Автопроверка»: ничего → red/noPrior; выбирается последняя по `occurred_on` (при равенстве — по `id`), остальные в `others`; `lost` → green; `open|waiting_gls` → `green_open` + (`kind === "lost"` ? `closeComplaintAsLost` : `commentOpenComplaint`); `resolved` → `kind === "lost"` ? yellow+priorSignature : green; `no_consequence` → green + `reopenFromNoConsequence`; `archived` → green.
  - `list.ts`: `type WarenschadenView = "expected" | "open" | "closed"`; `WARENSCHADEN_VIEWS`; `parseWarenschadenView(v?: string)` (default `open`); `warenschadenView(status)`; `sortWarenschaden<T extends { id; status; search_due_at; created_at; closed_at; status_changed_at }>(rows: T[], view): T[]` — `open` по `search_due_at` asc, `expected` по `created_at` desc, `closed` по `closed_at ?? status_changed_at` desc.
  - `labels.ts`: `statusLabel(s, locale) → t(locale, \`uhbStatus_${s}\`)`, `kindLabel`, `faultLabel`, `fileKindLabel`, `driverSourceLabel` (`uhbKind_*`, `uhbFault_*`, `uhbFile_*`, `uhbDrvsrc_*`).
  - `stats.ts`: `monthOf(receivedOn: string): string` (`YYYY-MM`); `type MonthSummary = { month: string; total: { count: number; amount: number }; byStatus: Record<"open"|"found"|"lost"|"rejected", { count: number; amount: number }>; noPrior: { count: number; amount: number }; expectedCount: number; company: number; driver: number; byDriver: { driverId: string | null; count: number; amount: number; company: number; driver: number; byFault: Record<WarenschadenFault, number> }[]; byTour: { tour: string; count: number; amount: number }[] }`; `monthSummary(rows: WarenschadenClaim[], month: string): MonthSummary` (в месяц входят строки с `received_on` в месяце; `expectedCount` — все `expected` организации, без привязки к месяцу); `monthsHistory(rows, months: WarenschadenMonth[], lastN = 12, today: string): { month; claimed; lost; rejected; companyPaid: number | null; driverShare: number }[]`; `isLastWorkingDayOfMonth(today: string, holidays): boolean`.
  - `paths.ts`: `warenschadenPrefix(orgId)`, `ownWarenschadenPaths(paths, orgId)`, `deletableWarenschadenPaths(paths, companyOrgIds)` — копии функций `photo-paths.ts` с сегментом `warenschaden`.

- [ ] **Step 1: Тесты** (каждый файл `*.test.ts` рядом), минимум:
  - `status`: `allowedWarenschadenActions("expected")` → `[]`; `"open"` → `["found","lost","rejected"]`; `"lost"` → `["reopen"]`.
  - `deadline`: `searchDueAt("2026-10-16" /*пт*/, new Map(), "Europe/Berlin")` → ISO даты `2026-10-21` 23:59:59 по Берлину (`21:59:59.000Z`); праздник `2026-10-19` в карте → `2026-10-22`; `searchState({status:"open", search_due_at}, today=день срока)` → `today`; день после → `overdue, daysOverdue: 1`; `status:"found"` → `none`.
  - `split`: `splitAmounts(74.99, "half")` → `{ companyEur: 37.5, driverEur: 37.49 }`; `"company"` → `{74.99, 0}`; `"driver"` → `{0, 74.99}`; `"custom", 20` → `{20, 54.99}`; `validateSplit(null, …)` → `warenschaden_amount_required`; custom 80 при 74.99 → `warenschaden_split_mismatch`; driver без водителя → `warenschaden_no_driver_share`; half без fault при `faultRequired` → `warenschaden_fault_required`; то же при `faultRequired:false` → null.
  - `link-rules`: пусто → red; одна `lost` → green и `complaintId`; `open` + kind lost → `green_open`, `closeComplaintAsLost: true`; `open` + kind damaged → `commentOpenComplaint: true`, `closeComplaintAsLost: false`; `resolved` + lost → yellow, `priorSignature`; `resolved` + damaged → green, `priorSignature: false`; две жалобы с датами 2026-09-01 и 2026-09-10 → `complaintId` второй, `others` = [первой]; `no_consequence` → `reopenFromNoConsequence`.
  - `list`: сортировка `open` по сроку; `closed` — по `closed_at` desc; `parseWarenschadenView("x")` → `open`.
  - `stats`: три строки (open 100 в месяце, lost 50 с company 25/driver 25 fault gross, expected) → `total {2, 150}`, `byStatus.lost {1, 50}`, `company 25`, `driver 25`, `expectedCount 1`, `byDriver[0].byFault.gross 25`; `isLastWorkingDayOfMonth("2026-10-30", new Map())` → true (31.10 суббота), `"2026-10-29"` → false.
  - `paths`: `ownWarenschadenPaths(["o/warenschaden/a.pdf","x/warenschaden/b.pdf"], "o")` → первый; `deletableWarenschadenPaths` с «..» → отбрасывает.

- [ ] **Step 2: Запустить** `npx vitest run src/lib/warenschaden` — FAIL (модулей нет).

- [ ] **Step 3: Реализовать** восемь модулей по сигнатурам выше.

- [ ] **Step 4: Запустить** `npx vitest run src/lib/warenschaden` — PASS; `npx tsc --noEmit`.

- [ ] **Step 5: Commit** — `feat(warenschaden): чистая логика — статусы, срок поиска, доли, связь с жалобой, итог месяца`.

---

### Task 3: Текст PDF и разбор UHB по шаблону

**Files:**
- Create: `src/lib/pdf/text.ts` (перенос из `src/lib/fuel-audit/providers/hoyer-invoice-text.ts`: `readPdfTextPages`, `NoTextLayerError`, `PdfUnreadableError`, типы `TextPage/TextRow/TextCell`, новая `pageLines(page: TextPage): string[]` — ячейки строки через один пробел)
- Modify: `src/lib/fuel-audit/providers/hoyer-invoice-text.ts` — оставить `export { readPdfTextPages as readInvoiceTextPages, NoTextLayerError, PdfUnreadableError }` и типы, тело убрать (поведение прежнее; тесты `hoyer*` зелёные)
- Create: `src/lib/warenschaden/parse-uhb.ts`, `parse-uhb.test.ts`
- Create: `src/lib/warenschaden/classify-document.ts`, `classify-document.test.ts`
- Create: `src/lib/warenschaden/__fixtures__/uhb-2026-06.txt` (обезличенный текстовый слой письма 11.06 — раскладка строк из спека «Шаблон бумаги»: сначала строка `• Auftragsdaten: APL-Datum Gewicht Forderung Schaden-Nr.` и `05.05.2026 0,20 74,99 Euro DE0000523080`, затем шапка GLS, адресат `Muster Spedition / Max Mustermann / Musterweg 1 / 12345 Musterstadt / Deutschland`, `Neuenstein, 11.06.2026`, `• Paketnummer: 11111111111`, `• Erfassungsnummer: DE0000523080`, `• Zustelladresse: Beispielstraße 7` / `07743 Jena, Deutschland`, `• Rechnungs-Nr.: vom`, `Haftungsanerkenntnis`, …, `[XX] in Verlust geraten [ ] beschädigt worden.`, …, `Euro 74,99`, …, `Durch das Depot auszufüllen: DE 160`, `Kreditorennummer des Transportunternehmers 27699_______`, `Der Schaden wurde unter der Kreditorennummer 1234567890 erfasst. Wenn diese Bitte beachten:`)
- Create: `src/lib/warenschaden/__fixtures__/uhb-2026-09.txt` (то же письмо в сентябрьской редакции: абзац «vorsätzlich oder grob fahrlässig», 10 Tagen; крестик у `beschädigt`: `[ ] in Verlust geraten [XX] beschädigt worden.`, `Euro 419,75`, Forderung `419,75 Euro`, Paketnummer `22222222222`, Schaden-Nr. `DE0000551299`)

**Interfaces:**
- Produces: `readPdfTextPages(buffer: Buffer): Promise<TextPage[]>`; `pageLines(page): string[]`; `type UhbExtraction = { parcelNumber?: string; glsClaimNo?: string; deliveryAddress?: string; invoiceNote?: string; aplDate?: string; weightKg?: number; amountEur?: number; withheldEur?: number; amountMismatch: boolean; kind?: WarenschadenKind; letterDate?: string; addressee?: string; creditorNo?: string; depotCode?: string }`; `parseUhbText(lines: string[]): UhbExtraction` (даты → `YYYY-MM-DD`; суммы «419,75» → 419.75; `amountMismatch = amountEur !== withheldEur` когда оба есть; `kind` по крестику `[XX]`/`[X]` перед `in Verlust geraten` или `beschädigt`; адресат — строки между строкой, начинающейся с `General Logistics Systems Germany •`, и строкой `Neuenstein, <дата>`, через `, `); `isUhbText(lines): boolean` (есть `Haftungsanerkenntnis` и `Erfassungsnummer`); `classifyDocumentText(lines: string[]): WarenschadenFileKind` (`Haftungsanerkenntnis` → uhb; `Task Report` → task_report; `Paketdaten` + `Pakethistorie` → paketdaten; `Rechtlich verpflichtende Erklärung` → rve; `Invoice`/`Rechnung` + `Total`/`Summe` → invoice; иначе other); `parcelFromText(lines): string | undefined` (`Paketnummer:` / `Referenz-Nr.:` / `GLS Paketnummer`, 11–12 цифр); `parcelFromFileName(name: string): string | undefined` (первая группа из 11–12 цифр).

- [ ] **Step 1: Тесты** `parse-uhb.test.ts`: для фикстуры 06 — все поля (parcel `11111111111`, claim `DE0000523080`, address `Beispielstraße 7, 07743 Jena, Deutschland`, apl `2026-05-05`, weight 0.2, amount 74.99, withheld 74.99, mismatch false, kind lost, letter `2026-06-11`, addressee `Muster Spedition, Max Mustermann, Musterweg 1, 12345 Musterstadt, Deutschland`, creditor `1234567890`, depot `DE 160`, invoiceNote `""`); фикстура 09 — kind damaged, amount 419.75; перемешанный порядок строк фикстуры 06 (`[...lines].reverse()`) даёт тот же результат, кроме `addressee` (допускается undefined); строка `Euro 420,00` вместо `419,75` → `amountMismatch: true`; `isUhbText` на фикстуре Task Report-подобных строках → false. `classify-document.test.ts`: шесть заголовков → шесть типов; `parcelFromFileName("92209146503 RVE.pdf")` → `92209146503`, `"UHB 36425551336.pdf"` → `36425551336`, `"scan.pdf"` → undefined.

- [ ] **Step 2: Запустить** `npx vitest run src/lib/warenschaden/parse-uhb src/lib/warenschaden/classify-document` — FAIL.

- [ ] **Step 3: Реализовать** `src/lib/pdf/text.ts` (перенос), `parse-uhb.ts`, `classify-document.ts`.

- [ ] **Step 4: Проверить** `npx vitest run src/lib/warenschaden src/lib/fuel-audit` — PASS; `npx tsc --noEmit`; `npm run lint`.

- [ ] **Step 5: Commit** — `feat(warenschaden): разбор Haftungsanerkenntnis из текстового PDF, типы соседних бумаг`.

---

### Task 4: Vision для сканов и маршрут разбора документа

**Files:**
- Create: `src/lib/assistant/warenschaden-photo.ts`, `warenschaden-photo.test.ts`
- Create: `src/app/api/warenschaden/document/route.ts`
- Create: `src/lib/warenschaden/document-server.ts`

**Interfaces:**
- Consumes: Task 3 (`readPdfTextPages`, `pageLines`, `parseUhbText`, `isUhbText`, `classifyDocumentText`, `parcelFromText`, `parcelFromFileName`); образцы `src/lib/assistant/complaint-photo.ts` (tool-вызов, `normalize…`, `extract…FromFile`) и `src/app/api/assistant/complaint-photo/route.ts` (гарды, лимиты, учёт расхода, `provider_limit`).
- Produces: `type WarenschadenVisionExtraction = UhbExtraction & { documentKind: WarenschadenFileKind | "unknown" }`; `normalizeWarenschadenExtraction(raw: unknown): WarenschadenVisionExtraction`; `extractWarenschadenFromFile(orgId, file: { data: Buffer; mediaType: string }, today: string): Promise<{ extraction; tokens; model }>` (tool `report_uhb_fields`: `documentKind` enum, остальные поля как `UhbExtraction` с описаниями по подписям бумаги; feature `complaint`); `readWarenschadenDocument(input: { data: Buffer; mediaType: string; fileName: string }, ai: { allowed: boolean; orgId: string; today: string }): Promise<DocumentReadResult>` где `type DocumentReadResult = { source: "text" | "ai" | "none"; kind: WarenschadenFileKind | "unknown"; parcelNumber?: string; extraction?: UhbExtraction; error?: "ai_unavailable" | "unreadable"; tokens?; model? }` — порядок: PDF → текстовый слой → `classifyDocumentText` (+ `parseUhbText` если uhb) → иначе (нет слоя или картинка) → ИИ, если `ai.allowed`, иначе `{ source: "none", kind: "unknown", parcelNumber: parcelFromFileName(fileName), error: "ai_unavailable" }`.
- Маршрут `POST /api/warenschaden/document` (multipart `file`): гарды как у `complaint-photo` (claims edit; ИИ — только если понадобился: текстовый PDF читается и без `hasAiAccess`); типы `image/jpeg|png|webp|heic|heif|application/pdf`, ≤ 8 МБ; HEIC → JPEG через `heic-convert` (образец `src/lib/storage/upload-rules.ts` / `src/lib/fleet/photo-upload.ts`); ответ `{ source, kind, parcelNumber, extraction }` или `{ error }` (`bad_file`, `ai_unavailable`, `ai_disabled`, `not_configured`, `ai_limit_reached`, `provider_limit`, `failed`); учёт расхода `logAiUsage` + `increment_ai_usage` с `feature: "complaint"` при `source === "ai"`.

- [ ] **Step 1: Тесты** `warenschaden-photo.test.ts`: `normalizeWarenschadenExtraction({ documentKind: "uhb", parcelNumber: "922 09146503", amountEur: 419.75, kind: "lost", aplDate: "04.09.2026" })` → parcel `92209146503`, apl `2026-09-04`; мусорный `documentKind` → `unknown`; сумма < 0 → undefined. Для `readWarenschadenDocument` — тест с замоканным `readPdfTextPages` (через `vi.mock("@/lib/pdf/text")`): текстовый UHB → `source: "text"`, `kind: "uhb"`, extraction заполнена; `NoTextLayerError` и `ai.allowed: false` → `source: "none"`, `error: "ai_unavailable"`, `parcelNumber` из имени файла.

- [ ] **Step 2: Запустить** `npx vitest run src/lib/assistant/warenschaden-photo` — FAIL.

- [ ] **Step 3: Реализовать** три файла.

- [ ] **Step 4: Проверить** vitest PASS, `npx tsc --noEmit`, `npm run lint`. Ручная проверка маршрута: `curl -F file=@<scratchpad>/uhb-samples/UHB\ 36425551336.pdf` с cookie сессии не обязательна; достаточно unit-тестов и прогона экрана в Task 9.

- [ ] **Step 5: Commit** — `feat(warenschaden): разбор бумаги — текстовый PDF без ИИ, скан и фото через Haiku`.

---

### Task 5: Server actions

**Files:**
- Create: `src/lib/actions/warenschaden.ts`
- Create: `src/lib/actions/warenschaden.guard.test.ts` (по образцу `complaints.guard.test.ts`: каждая экспортированная функция начинается с `requireClaimsAccess()`; `.delete()` с `.select("id")`)
- Create: `src/lib/warenschaden/people-server.ts` — реэкспорт `getComplaintPeople`, `getComplaintPeopleNames`, `getComplaintTours`, `orgHolidays`, `resolveDriverServer` из `@/lib/complaints/people-server` (одна точка входа для среза)
- Create: `src/lib/warenschaden/expect-server.ts` (`import "server-only"`)
- Modify: `src/lib/actions/complaints.ts` — `closeComplaint` после `transition(... "lost")` вызывает `expectWarenschadenForComplaint(session, id)`; `reopenComplaint` после перехода — `dropExpectedForComplaint(session, id)`; оба в `try/catch` с `console.error("[warenschaden] …")`.
- Modify: `src/lib/actions/organization.ts` — `setWarenschadenRules(input: { faultRequired: boolean; expectDays: number })` по образцу `setInspectionInterval` (гард тот же, `expectDays` целое 7…365 иначе `invalid_payload`).

**Interfaces:**
- Consumes: Task 1 типы, Task 2 (`allowedWarenschadenActions`, `searchDueAt`, `splitAmounts`, `validateSplit`, `decideLink`, `ownWarenschadenPaths`, `deletableWarenschadenPaths`), `recordAuditEvent`, `createAdminClient`, `readAll`, `companyOrgIdsOf`, `unreferencedComplaintPaths`-подобная проверка (написать `unreferencedWarenschadenPaths(admin, scope, paths)` в `src/lib/warenschaden/file-refs-server.ts` по образцу `complaints/file-refs-server.ts`: ссылки ищутся в `warenschaden_claims.source_file_paths/proof_file_paths/split_file_paths`, `warenschaden_comments.file_paths`, `warenschaden_months.file_paths`).
- Produces (все `"use server"`):
  - `type WarenschadenInput = { parcelNumber: string; extraParcels?: string[]; receivedOn: string; kind: WarenschadenKind; amountEur?: number | null; amountMismatch?: boolean; glsClaimNo?: string; letterDate?: string | null; aplDate?: string | null; weightKg?: number | null; deliveryAddress?: string; invoiceNote?: string; addressee?: string; creditorNo?: string; depotCode?: string; glsTourNo?: string; driverId?: string | null; driverSource?: WarenschadenDriverSource | null; sourceFilePaths?: string[]; sourceFileKinds?: Record<string, WarenschadenFileKind> }`
  - `addWarenschaden(input): Promise<{ id: string; completedExpected: boolean; link: LinkDecision }>` — разбор входа → поиск жалоб по `parcel_base` основной и доп. посылок (`complaints` + `complaint_parcels`, своя организация) → `decideLink` → если по `gls_claim_key` уже есть запись → `warenschaden_exists:<id>` → если есть `expected`/`no_consequence` по `complaintId` или по `parcel_base` → **update** её в `open` (`received_on`, `search_due_at`, поля бумаги, файлы, `status_changed_at`, `closed_at = null`) иначе insert `open`; затем побочные: `closeComplaintAsLost` → `complaints.update({status:"lost", resolution:"lost", closed_at})` + комментарий `uhbReceivedNote` в `complaint_comments` + событие `complaint_status_changed`; `commentOpenComplaint` → только комментарий; `reopenFromNoConsequence` → `complaints.update({status:"lost"})`; событие `warenschaden_status_changed {from: expected|null, to: open}`; `revalidatePath("/warenschaden", "layout")` и `/complaints`.
  - `updateWarenschaden(patch: { id } & Partial<Omit<WarenschadenInput, "sourceFilePaths" | "sourceFileKinds">> & { addSourceFiles?: { path: string; kind: WarenschadenFileKind }[] })` — срок пересчитывается только если `receivedOn` изменился; смена водителя → `driver_source = manual` (если не передан) + событие.
  - `closeWarenschaden(id, outcome: { action: "found"; proofPaths: string[]; note?: string } | { action: "lost"; split: SplitInput; note?: string } | { action: "rejected"; note: string; filePaths?: string[] })` — проверка `allowedWarenschadenActions`; `found` без путей → `warenschaden_proof_required`; `rejected` без текста → `warenschaden_reason_required`; `lost` → `validateSplit(amount, split, { faultRequired: session.organization.warenschaden_fault_required, hasDriver })` → `splitAmounts`; update с условием на прежний статус (`.eq("status", current.status)`), `closed_at = now()`, `closing_note`, доли; событие; комментарий в ленту при `note`/файлах.
  - `reopenWarenschaden(id)` — из закрытого в `open`, новый `search_due_at` от сегодня, доли и `closed_at` в null (событие `warenschaden_split_changed` хранит прежние доли).
  - `setWarenschadenSplit(id, split: SplitInput)` — только у `lost`; событие `warenschaden_split_changed {from, to}`.
  - `addWarenschadenComment(id, body, filePaths): Promise<string>`; `cancelWarenschadenComment(commentId)` — копии функций жалоб на таблицу `warenschaden_comments`.
  - `saveWarenschadenMonth(month: string /* YYYY-MM */, input: { companyPaidEur: number; paidOn?: string | null; note?: string; filePaths?: string[] })` — upsert по `(organization_id, month)` (`month` → `YYYY-MM-01`, иначе `invalid_month`), `entered_by`, `entered_at = now()`.
  - `deleteWarenschaden(id)` — порядок как `deleteComplaint`: прочитать пути → delete `.select("id")` → событие → файлы служебным ключом.
  - `expectWarenschaden(complaintId): Promise<string | null>` — ручная кнопка «Ожидать UHB»: жалоба своей организации со статусом `lost`, иначе `complaint_not_found`; делегирует `expectWarenschadenForComplaint`.
  - `previewWarenschadenLink(input: { parcelNumbers: string[]; kind: WarenschadenKind; excludeId?: string }): Promise<LinkDecision & { complaint: { id: string; status: ComplaintStatus; occurred_on: string; driver_id: string | null; driverName: string; gls_tour_no: string; delivered_at: string | null } | null }>`.
  - `previewSearchDue(receivedOn: string): Promise<{ dueAt: string; stateMissing: boolean }>`.
  - `previewWarenschadenDriver(input: { deliveredAt?: string | null; receivedOn: string; tourNumbers: string[] })` — обёртка `resolveDriverServer` (как `previewDriver` жалоб).
  - `expect-server.ts`: `expectWarenschadenForComplaint(session, complaintId): Promise<string | null>` (есть `expected` по жалобе → её id; иначе insert `expected` с посылками жалобы, `kind: "lost"`, `gls_tour_no`, `driver_id`, `driver_source: "complaint"`; событие `warenschaden_expected`); `dropExpectedForComplaint(session, complaintId): Promise<boolean>` (delete `.select("id")` только `status = 'expected'`).

- [ ] **Step 1: Гард-тест** `warenschaden.guard.test.ts` — прочитать `complaints.guard.test.ts`, повторить для нового файла; добавить проверку, что `closeComplaint` в `complaints.ts` содержит `expectWarenschadenForComplaint(` и `reopenComplaint` — `dropExpectedForComplaint(`.

- [ ] **Step 2: Запустить** `npx vitest run src/lib/actions/warenschaden.guard` — FAIL.

- [ ] **Step 3: Реализовать** actions, `expect-server.ts`, `file-refs-server.ts`, `people-server.ts`, правки `complaints.ts` и `organization.ts`.

- [ ] **Step 4: Проверить** `npx vitest run src/lib/actions src/lib/qa` — PASS (сторожа `delete-result`, `action-error`, `use-server-first`, `utc-dates`); `npx tsc --noEmit`; `npm run lint`.

- [ ] **Step 5: Живая проверка на локальной базе** через `npx tsx` скрипт в scratchpad (сессия служебным ключом не годится для RLS; проще — в Task 9 через UI). Минимум: вызвать `closeComplaint(id, "lost")` невозможно вне запроса — поэтому проверить SQL-ом после Task 9. Здесь — только тесты.

- [ ] **Step 6: Commit** — `feat(warenschaden): действия — приход бумаги, итоги, доли, лента, месяц; ожидаемое из жалобы «потеряна»`.

---

### Task 6: Чтение для экранов и файлы

**Files:**
- Create: `src/lib/warenschaden/query.ts`
- Create: `src/lib/warenschaden/files-server.ts` (`signWarenschadenFiles(org, paths)` — копия `complaints/files-server.ts` с `deletableWarenschadenPaths`)
- Create: `src/lib/warenschaden/upload.ts` (`'use client'`; `uploadWarenschadenFile(orgId, blob, ext?)` → `<org>/warenschaden/<uuid>.<ext>`; `uploadWarenschadenFiles(orgId, files)` со сжатием картинок как `uploadComplaintFiles`)
- Create: `src/lib/warenschaden/query.test.ts` (чистые помощники: группировка по жалобе, маппинг строки в элемент списка)

**Interfaces:**
- Produces: `type WarenschadenListItem = WarenschadenClaim & { driverName: string; search: ReturnType<typeof searchState>; complaintRef: { id: string; gls_task_no: string | null } | null }`; `getWarenschadenList(orgId, opts: { strict?: boolean; holidays; timeZone; db?: ReportDb; serviceNameOrgIds?: readonly string[] }): Promise<WarenschadenListItem[]>` (`readAll` по `received_on desc nulls last, created_at desc, id`); `getWarenschaden(orgId, id, ctx): Promise<{ claim: WarenschadenClaim; driverName: string; search; complaint: { id; status; gls_task_no; occurred_on } | null; extraParcels: string[] } | null>`; `getWarenschadenMonths(orgId): Promise<WarenschadenMonth[]>`; `getWarenschadenForComplaint(orgId, complaintId): Promise<WarenschadenClaim | null>` (последняя по `created_at`); `getEmployeeWarenschadenSummary(orgIds: readonly string[], employeeId: string): Promise<{ month: string; count: number; amount: number; company: number; driver: number; ids: string[] }[]>` (по `company_org_ids`, как штрафы в карточке сотрудника); `getWarenschadenComments(orgId, claimId)`.

- [ ] **Step 1: Тест** для чистого маппинга (вынести `toListItem(row, names, ctx)` и протестировать `driverName` пустой при null, `search.tone` для open).
- [ ] **Step 2: Реализовать** четыре файла. `npx tsc --noEmit`, `npx vitest run src/lib/warenschaden`, `npx vitest run src/lib/qa/unbounded-select` — PASS.
- [ ] **Step 3: Commit** — `feat(warenschaden): чтение списков, карточки, месяцев; подпись и загрузка файлов`.

---

### Task 7: Список, итог месяца, плитка в Tagesgeschäft

**Files:**
- Create: `src/app/(app)/warenschaden/page.tsx`, `loading.tsx`
- Create: `src/components/warenschaden/search-badge.tsx` (`SearchBadge({ search, locale })` — тона `ok/today/overdue` как `DeadlineBadge`)
- Create: `src/components/warenschaden/link-flags.tsx` (`LinkFlags({ noPrior, priorSignature, locale })` — красная/жёлтая метка)
- Create: `src/components/warenschaden/month-paid-form.tsx` (`"use client"`, форма `saveWarenschadenMonth`: сумма, дата, комментарий, файл)
- Modify: `src/app/(app)/daily/page.tsx` — `ComingSoonItem` заменить на `{canClaims && <HubLink href="/warenschaden" icon="file" title={t(locale, "toolsWarenschaden")} desc={t(locale, "toolsWarenschadenDesc")} />}`; `dailyIntro`/`warenschadenPlanned` в 6 локалях переписать: «Claims и Warenschaden работают» (старые ключи остаются, тексты меняются правкой `messages.ts`).

**Interfaces:**
- Consumes: Task 2 (`list.ts`, `stats.ts`, `labels.ts`), Task 6 (`getWarenschadenList`, `getWarenschadenMonths`), `SectionMenu`, `BarChart`, `StatTable`, `PeriodPills`/`monthLabel` из `@/lib/period`, `orgHolidays`.
- Экран: `?view=expected|open|closed` (default open), `?tab=month&month=YYYY-MM` (default текущий месяц по `todayIn(tz)`). Шапка: `SectionMenu` с «Добавить» (`/warenschaden/new`), «Из файлов» (`/warenschaden/from-files`, только `canEdit`), «Excel»/«PDF» (`/api/warenschaden/export?month=…`). Вкладки «Warenschaden» и «Итог месяца». Строка списка: посылка (моно), Schaden-Nr. или `uhbNoPaperYet`, сумма (`formatNumber`, 2) или «—», водитель или `cdrvUnknown`, `SearchBadge`, `LinkFlags`, статус. Пустые состояния: `uhbEmptyExpected`, `uhbEmptyOpen`, `uhbEmptyClosed`. Итог месяца: переключатель месяцев (12 назад), блоки «Всего», «По статусам», «Без жалобы», «Ожидается», «Доли» (фирма/водители), «По водителям» (таблица с `byFault`), «По турам», «Оплачено фирмой» (форма, если `canEdit`; значение, дата, файл-ссылка; строка «Разница: требовалось − оплачено»), «История по месяцам» (`BarChart` по `claimed`, таблица).

- [ ] **Step 1: i18n** — добавить ключи (`npm run i18n:add`, DE по глоссарию): `uhbTitle` «Warenschaden», `uhbAdd` «Добавить требование», `uhbFromFiles` «Из файлов», `uhbViewExpected` «Ожидаются», `uhbViewOpen` «В поиске», `uhbViewClosed` «Закрытые», `uhbTabMonth` «Итог месяца», `uhbEmptyExpected` «Ожидаемых требований нет — они появляются, когда жалоба закрыта с итогом «потеряна»», `uhbEmptyOpen` «В поиске ничего нет», `uhbEmptyClosed` «Закрытых требований нет», `uhbNoPaperYet` «бумаги ещё нет», `uhbNoPrior` «без жалобы», `uhbNoPriorHint` «Жалобы по этой посылке не было — GLS не дал возможности разобраться», `uhbPriorSignature` «подпись была», `uhbPriorSignatureHint` «По этой посылке подпись уже была получена — проверить, оспорить», `uhbStatus_expected` «Ожидается», `uhbStatus_open` «В поиске», `uhbStatus_found` «Найдено», `uhbStatus_lost` «Потеряно», `uhbStatus_rejected` «Отклонено», `uhbStatus_no_consequence` «Без последствий», `uhbKind_lost` «in Verlust geraten», `uhbKind_damaged` «beschädigt», `uhbSearchLeft` «ещё {n} р.д.», `uhbSearchToday` «срок поиска сегодня», `uhbSearchOverdue` «просрочено {n} дн.», `uhbMonthTotal` «Всего требований», `uhbMonthByStatus` «По статусам», `uhbMonthNoPrior` «Без жалобы», `uhbMonthExpected` «Ожидается», `uhbMonthCompany` «На фирме», `uhbMonthDriver` «На водителях», `uhbMonthByDriver` «По водителям», `uhbMonthByTour` «По турам», `uhbMonthPaid` «Оплачено фирмой за месяц», `uhbMonthPaidHint` «Сумма из выписки GLS; разница с «требовалось» — не ошибка: часть требований GLS снимает», `uhbMonthDiff` «Разница», `uhbMonthHistory` «История по месяцам», `uhbMonthSave` «Сохранить», `uhbPaidOn` «Дата оплаты», `uhbFault_light` «лёгкая», `uhbFault_medium` «средняя», `uhbFault_gross` «тяжёлая», `uhbFault_intent` «умышленная» (DE: leicht / mittel / grob / Vorsatz), `uhbAmount` «Forderung», `uhbClaimNo` «Schaden-Nr.».
- [ ] **Step 2: Реализовать** страницу, компоненты, плитку. Права: без `claims` → `redirect(homePath(session))`.
- [ ] **Step 3: Проверить** `npm run test:run` (паритет, `page-title`, `list-prefetch`, `loading-marker` сторожа), `npx tsc --noEmit`, `npm run lint`; визуально — Task 9.
- [ ] **Step 4: Commit** — `feat(warenschaden): список, вкладки, итог месяца, плитка в Tagesgeschäft`.

---

### Task 8: Форма, карточка, закрытие с долями, лента

**Files:**
- Create: `src/app/(app)/warenschaden/new/page.tsx`, `src/app/(app)/warenschaden/[id]/page.tsx`, `src/app/(app)/warenschaden/[id]/edit/page.tsx`
- Create: `src/components/warenschaden/claim-form.tsx` (`"use client"`), `close-actions.tsx`, `split-fields.tsx`, `comment-feed.tsx`, `claim-history.tsx`, `link-notice.tsx`
- Create: `src/lib/warenschaden/form.ts`, `form.test.ts` (чистое: `formToInput(state): WarenschadenInput`, `linkNoticeKey(decision): string`, `isoToLocalDate`)

**Interfaces:**
- Consumes: Task 5 actions и previews, Task 6 (`getWarenschaden`, `getWarenschadenComments`, `signWarenschadenFiles`, `uploadWarenschadenFiles`), Task 2 (`labels`, `status`, `split`), компоненты жалоб `DriverBlock`, `ParcelsField`, `SuggestInput`, `DateField`, `FileField`, `AuthorLine`, `readEntityEvents` (`entityType: "warenschaden"`).
- Форма (спек «Экраны → Форма»): 1) `ParcelsField` → `previewWarenschadenLink` c debounce 400 мс → `LinkNotice` (зелёная ссылка / «жалоба ещё в работе — будет закрыта «потеряна»» / жёлтое / красное); 2) `<details>` «Бумага GLS»: Schaden-Nr., дата письма, APL-Datum, вес, адрес, `kind` (радио `in Verlust geraten` / `beschädigt`), Forderung, Kreditorennummer, депо, Rechnungs-Nr.; 3) дата поступления (`localToday()` по умолчанию) → `previewSearchDue` → строка «Срок поиска до …» + подсказка про землю, как у жалоб; 4) тур (`SuggestInput` по `getComplaintTours`) и `DriverBlock` (водитель из жалобы подставляется из `previewWarenschadenLink`, иначе `previewWarenschadenDriver`); 5) файлы бумаг (`FileField multiple`, тип каждого — select `uhb/paketdaten/task_report/invoice/rve/other`, по умолчанию из `classify`? нет — `uhb` первому, остальным `other`). Правка (`edit`): `updateWarenschaden`; кнопка «Удалить» с `useConfirm` → `deleteWarenschaden` → `leave()`.
- Карточка: шапка (посылка, Schaden-Nr., сумма, `SearchBadge` или итог + дата), `LinkFlags` + ссылка на жалобу, блок «Водитель» (имя, источник, `uhbTellDriver` «Сообщить водителю лично: срок поиска до {date}» у `open`), «Бумага GLS» (все поля, адресат), посылки, файлы бумаг с подписью типа (ссылки через `signWarenschadenFiles`), файл подписи у `found`, блок «Кто погасил» у `lost` (доли, степень вины, комментарий, файл; кнопка «Изменить доли» → `SplitFields` + `setWarenschadenSplit`), `CloseActions` (кнопки из `allowedWarenschadenActions`: «Найдено» — `FileField` обязателен; «Потеряно» — `SplitFields` (пресеты `uhbSplitCompany` «Фирма» / `uhbSplitHalf` «50 / 50» / `uhbSplitDriver` «Водитель» / `uhbSplitCustom` «Другая сумма» + поле доли фирмы, итог водителя считается на лету `splitAmounts`, степень вины — select, показывается при доле водителя > 0, обязателен если `faultRequired`), «Отклонено» — textarea обязателен; «Вернуть в поиск»), `CommentFeed` (копия жалобного на `addWarenschadenComment`/`cancelWarenschadenComment`), `ClaimHistory` (события `warenschaden_*`, тексты `uhbEv_*`).
- Карточка принимает `faultRequired={session.organization.warenschaden_fault_required}`.

- [ ] **Step 1: Тесты** `form.test.ts`: `formToInput` с пустой суммой → `amountEur: null`; `linkNoticeKey({tone:"red"})` → `uhbNoPriorHint`, `green_open` + `closeComplaintAsLost` → `uhbLinkOpenWillClose`, `green_open` без → `uhbLinkOpenComment`, `yellow` → `uhbPriorSignatureHint`, `green` → `uhbLinkFound`.
- [ ] **Step 2: i18n** — ключи формы и карточки: `uhbFormPaper` «Бумага GLS (UHB)», `uhbLetterDate` «Дата письма», `uhbAplDate` «APL-Datum», `uhbWeight` «Вес, кг», `uhbDeliveryAddress` «Zustelladresse», `uhbCreditorNo` «Kreditorennummer», `uhbDepot` «Депо», `uhbInvoiceNote` «Rechnungs-Nr.», `uhbAddressee` «Адресат письма», `uhbReceivedOn` «Дата поступления», `uhbSearchDue` «Срок поиска до {date}», `uhbFiles` «Бумаги GLS», `uhbFile_uhb` «UHB (Haftungsanerkenntnis)», `uhbFile_paketdaten` «Paketdaten», `uhbFile_task_report` «Task Report», `uhbFile_invoice` «Счёт», `uhbFile_rve` «RVE получателя», `uhbFile_other` «Другое», `uhbLinkFound` «Жалоба найдена — водитель и тур взяты из неё», `uhbLinkOpenWillClose` «Жалоба ещё в работе — с приходом UHB она закроется с итогом «потеряна»», `uhbLinkOpenComment` «Жалоба ещё в работе — в её ленту ляжет запись о UHB», `uhbLinkOthers` «Ещё жалобы по этой посылке», `uhbActFound` «Найдено», `uhbActLost` «Потеряно», `uhbActRejected` «Отклонено», `uhbActReopen` «Вернуть в поиск», `uhbProofFile` «Подпись клиента (файл обязателен)», `uhbRejectReason` «Почему требование необосновано (обязательно)», `uhbWhoPaid` «Кто погасил», `uhbSplitCompany` «Фирма», `uhbSplitHalf` «50 / 50», `uhbSplitDriver` «Водитель», `uhbSplitCustom` «Другая сумма», `uhbSplitCompanyEur` «Доля фирмы, €», `uhbSplitDriverEur` «Доля водителя, €», `uhbFaultLevel` «Степень вины», `uhbSplitComment` «Комментарий», `uhbSplitFile` «Скан подписанного листа», `uhbSplitEdit` «Изменить доли», `uhbSplitNote` «Только учёт: из зарплаты ничего не вычитается, лист с подписью водителя ведётся вне программы», `uhbTellDriver` «Сообщить водителю лично: срок поиска до {date}», `uhbClosedOn` «Итог от {date}», `uhbClosingNote` «Комментарий к итогу», `uhbDelete` «Удалить требование», `uhbDeleteConfirm` «Удалить требование насовсем? Файлы тоже удалятся, в журнале останется запись.», `uhbEv_warenschaden_status_changed` «Статус: {from} → {to}», `uhbEv_warenschaden_driver_changed` «Водитель изменён», `uhbEv_warenschaden_split_changed` «Доли изменены», `uhbEv_warenschaden_comment_removed` «Комментарий отменён», `uhbEv_warenschaden_expected` «Ожидается по жалобе», `uhbReceivedNote` «UHB от GLS получен» (текст комментария в ленту жалобы — на языке автора), ошибки `errWarenschadenNotFound`, `errWarenschadenBadTransition`, `errWarenschadenProofRequired`, `errWarenschadenReasonRequired`, `errWarenschadenAmountRequired`, `errWarenschadenSplitMismatch`, `errWarenschadenFaultRequired`, `errWarenschadenExists` «Это требование уже есть», `errWarenschadenNoDriverShare` «Доля водителя невозможна: водитель не указан» — коды ActionError → ключи через `src/lib/i18n/action-errors.ts` (прочитать, как сопоставляются `complaint_*`).
- [ ] **Step 3: Реализовать** страницы и компоненты.
- [ ] **Step 4: Проверить** `npm run test:run`, `npx tsc --noEmit`, `npm run lint`.
- [ ] **Step 5: Commit** — `feat(warenschaden): форма с автопроверкой по жалобам, карточка, итоги с долями, лента`.

---

### Task 9: Экран «Из файлов», блок в карточке жалобы, визуальная проверка

**Files:**
- Create: `src/app/(app)/warenschaden/from-files/page.tsx`
- Create: `src/components/warenschaden/file-batch.tsx` (`"use client"`)
- Create: `src/lib/warenschaden/batch.ts`, `batch.test.ts`
- Create: `src/components/complaints/warenschaden-block.tsx` (серверный компонент)
- Modify: `src/app/(app)/complaints/[id]/page.tsx` — в первую волну `getWarenschadenForComplaint(orgId, id)`, блок после «Водитель»; кнопка «Ожидать UHB» (`expectWarenschaden`) у `lost` без требования — маленький клиентский компонент `expect-button.tsx`.

**Interfaces:**
- Consumes: маршрут Task 4, `uploadWarenschadenFile`, `addWarenschaden`, `updateWarenschaden` (`addSourceFiles`), `previewWarenschadenLink`, `previewWarenschadenDriver`, `localToday`, `compressImage`.
- `batch.ts`: `type FileRead = { id: string; fileName: string; kind: WarenschadenFileKind | "unknown"; parcelNumber?: string; extraction?: UhbExtraction; source: "text" | "ai" | "none"; error?: string }`; `groupByParcel(files: FileRead[]): { parcelBase: string | null; uhb?: FileRead; others: FileRead[] }[]`; `cardFromGroup(group, today): BatchCardData | null` (null без UHB); `type BatchCardData = { parcelNumber: string; receivedOn: string; kind: WarenschadenKind; amountEur: number | null; amountMismatch: boolean; glsClaimNo: string; letterDate: string; aplDate: string; weightKg: number | null; deliveryAddress: string; invoiceNote: string; addressee: string; creditorNo: string; depotCode: string; glsTourNo: string; driverId: string; driverSource: WarenschadenDriverSource | null; files: { id: string; kind: WarenschadenFileKind }[] }`; `validateBatchCard(c): (keyof BatchCardData)[]` (нужны `parcelNumber`, `receivedOn`; `amountEur` — предупреждение, не блок); `buildWarenschadenInput(c, paths: Record<string, string>): WarenschadenInput`.
- Экран: выбор файлов → по каждому `POST /api/warenschaden/document` (≤ 3 параллельно) → `groupByParcel` → карточки: с UHB — поля (редактируемые), `LinkNotice`, водитель, вложения с типом; без UHB — «UHB по посылке … в пачке нет» и кнопка «Приложить к существующему», если `previewWarenschadenLink`/список нашёл требование по посылке (иначе файл не сохраняется); `source: "none"` с `error: "ai_unavailable"` → строка `uhbScanNeedsAi` и ссылка на `/warenschaden/new`. «Подтвердить» / «Подтвердить все»: файлы → Storage → `addWarenschaden` (или `updateWarenschaden` с `addSourceFiles`).

- [ ] **Step 1: Тесты** `batch.test.ts`: `groupByParcel` — UHB + RVE + Paketdaten одной посылки → одна группа с `others.length === 2`; файл без номера → группа `parcelBase: null`; `cardFromGroup` без UHB → null; с UHB — поля из extraction, `files[0].kind === "uhb"`; `buildWarenschadenInput` кладёт `sourceFileKinds` по путям.
- [ ] **Step 2: i18n**: `uhbBatchTitle` «Warenschaden из файлов», `uhbBatchPick` «Выбрать файлы (PDF, фото)», `uhbBatchHint` «UHB, Paketdaten, Task Report, счёт и RVE одной посылки можно выбрать разом — они сложатся в одну карточку», `uhbBatchNoUhb` «UHB по посылке {parcel} в пачке нет», `uhbBatchAttach` «Приложить к существующему требованию», `uhbScanNeedsAi` «Скан читает ИИ, у фирмы он не подключён — заполни вручную», `uhbBatchConfirm` «Подтвердить», `uhbBatchConfirmAll` «Подтвердить все», `uhbBatchSaved` «Сохранено», `uhbBatchReadText` «прочитано из PDF без ИИ», `uhbBatchReadAi` «распознано ИИ — проверь», `uhbAmountMismatch` «Forderung и сумма удержания на бумаге расходятся — проверь», `uhbBlockTitle` «Warenschaden», `uhbBlockExpected` «UHB ожидается с {date}», `uhbBlockReceived` «UHB получен: {amount} €, {status}», `uhbBlockNone` «UHB не заведён», `uhbExpectButton` «Ожидать UHB».
- [ ] **Step 3: Реализовать** экран, `batch.ts`, блок жалобы.
- [ ] **Step 4: Визуальная проверка (обязательна, AGENTS.md):** `npm run dev -- -p 3103`, вход под `claims@kepwise.local / kepwise-demo` (Playwright MCP): `/daily` — плитка есть; `/warenschaden` — вкладки и пустые состояния (после Task 12 — сцены); `/warenschaden/from-files` — загрузить `<scratchpad>/uhb-samples/UHB 36425551336.pdf` → карточка с суммой 74,99, `uhbBatchReadText`, красное «без жалобы» (или зелёное, если сид даст жалобу с той посылкой); подтвердить → карточка требования; закрыть «Потеряно» 50/50 со степенью вины → доли видны; `/complaints/<lost>` — блок «UHB ожидается». Скриншоты подтверждают; временные файлы удалить, браузер закрыть.
- [ ] **Step 5:** `npm run test:run`, `npx tsc --noEmit`, `npm run lint`, `npm run qa:map` (новые маршруты в карте; `app-guide.test` упадёт — ожидаемо до Task 13; **если падает — временно не коммитить `qa/map.json`**, карта обновится в Task 13).
- [ ] **Step 6: Commit** — `feat(warenschaden): «Из файлов» — пачка бумаг по посылкам; блок UHB в карточке жалобы`.

---

### Task 10: Карточка сотрудника и настройки фирмы

**Files:**
- Create: `src/components/personnel/employee-warenschaden-section.tsx` (серверный: таблица по месяцам — месяц, количество, сумма, доля фирмы, доля водителя, ссылки на требования)
- Modify: `src/app/(app)/employees/[id]/page.tsx` — `canSeeWarenschaden = isAdmin(session) || hasModuleAccess(session, "claims")`; чтение `getEmployeeWarenschadenSummary(readableOrgIds, id)` в существующую волну `Promise.all` (найти волну, где читаются штрафы/ДТП по `readableOrgIds`); пункт `toc` `emp-warenschaden`; секция после штрафов/ДТП.
- Create: `src/components/settings/warenschaden-rules-form.tsx` (`"use client"`: переключатель «Степень вины обязательна при доле водителя», число «Ожидаемый UHB закрывается «без последствий» через N дней» 7…365 → `setWarenschadenRules`)
- Modify: `src/app/(app)/settings/rules/page.tsx` — секция внутри `fieldset` после `VacationWeekForm`.
- Modify: `src/lib/qa/employee-card-wiring.test.ts` — добавить проверку `getEmployeeWarenschadenSummary(readableOrgIds` и `canSeeWarenschaden`.

- [ ] **Step 1: Тест** в `employee-card-wiring.test.ts` (FAIL до правки).
- [ ] **Step 2: i18n**: `uhbEmpSection` «Warenschaden», `uhbEmpNone` «Требований GLS по этому водителю нет», `uhbEmpMonth` «Месяц», `uhbEmpCount` «Требований», `uhbEmpAmount` «Сумма», `uhbEmpCompany` «Фирма», `uhbEmpDriver` «Водитель», `uhbRulesTitle` «Warenschaden», `uhbRuleFault` «Степень вины обязательна, если часть суммы на водителе», `uhbRuleFaultHint` «Экспериментально: без степени вины долю водителя сохранить нельзя», `uhbRuleExpectDays` «Ожидаемый UHB без бумаги закрывается «без последствий» через, дней», `uhbRulesSaved` «Сохранено».
- [ ] **Step 3: Реализовать.** `npm run test:run` (в т. ч. `section-rights`, `employee-card-wiring`), `npx tsc --noEmit`, `npm run lint`.
- [ ] **Step 4: Commit** — `feat(warenschaden): раздел в карточке сотрудника, правила фирмы в настройках`.

---

### Task 11: Напоминания и крон «ohne Folgen»

**Files:**
- Modify: `src/lib/reminders/query.ts` — категория `"warenschaden"` в `ReminderCategory`, `REMINDER_RESPONSIBILITY.warenschaden = "claims"`, ранняя выборка `open` требований со `search_due_at <= конец сегодня` (как `complaintsP`) + выборка `expected`/`received_on` за текущий и прошлый месяц для напоминания «подвести итог» (только если `isLastWorkingDayOfMonth(today, holidays)` и есть требования с `received_on` в месяце) и `warenschaden_months` за прошлый месяц (нет записи при наличии требований → та же строка); пункты: `key: warenschaden-<id>`, `detailKey: uhbDueTodayDetail | uhbOverdueDetail` (`{ parcel, driver }`), `href: /warenschaden/<id>`, severity yellow/red; `key: warenschaden-month-<YYYY-MM>`, `detailKey: uhbMonthCloseDetail`, `href: /warenschaden?tab=month&month=…`, yellow. Проверить, что категория попадает в фильтр колокольчика по модулю (найти, как `complaint` сопоставлен с `claims` — строка ~230 и место, где категория → модуль права).
- Create: `src/lib/warenschaden/sweep-server.ts` (`runWarenschadenSweep(now: Date): Promise<{ organizations: number; closed: number; complaintsClosed: number; failed: number }>` — служебный ключ; по организациям: `expected` с `created_at < now − warenschaden_expect_days` → `status no_consequence, closed_at = now, status_changed_at`; событие `warenschaden_status_changed {from: expected, to: no_consequence, note: "sweep"}` с `actorId: null`; связанная жалоба со `status = 'lost'` → `no_consequence` + `complaint_status_changed`), `sweep.test.ts` для чистой части `expiredExpected(rows, now, days): string[]`.
- Create: `src/app/api/warenschaden/sweep/route.ts` (копия `fleet/reminders/route.ts`: `CRON_SECRET`, `recordCronRun` с `job: "warenschaden-sweep"`, без проверки часа).
- Modify: `vercel.json` — `{ "path": "/api/warenschaden/sweep", "schedule": "30 2 * * *" }`.
- Modify: `src/lib/demo/seed.ts` — таблицы `warenschaden_claims`, `warenschaden_parcels`, `warenschaden_comments`, `warenschaden_months` в список очистки (строки ~850/872) и, если демо-сцены жалоб есть, — одна `expected` и одна `open`.

- [ ] **Step 1: Тесты** `sweep.test.ts` (`expiredExpected`: `created_at` ровно 60 дней → не входит при `< now − 60d`? Зафиксировать: входит, если `created_at <= now − days`), тест в `reminders` если есть существующий тестовый файл для query — иначе только чистая функция `warenschadenReminderItems(rows, today, holidays, tz, names, months): ReminderItem[]` вынесенная в `src/lib/warenschaden/reminders.ts` + `reminders.test.ts` (срок сегодня → yellow; просрочено → red; последний рабочий день + есть требования → `warenschaden-month-…`; обычный день → нет).
- [ ] **Step 2: i18n**: `uhbDueTodayDetail` «Сегодня срок поиска: посылка {parcel}, водитель {driver}», `uhbOverdueDetail` «Срок поиска прошёл: посылка {parcel}, водитель {driver}», `uhbMonthCloseDetail` «Подвести итог Warenschaden за {month}», категория колокольчика `remCat_warenschaden` (посмотреть, как подписаны категории, напр. `remCat_complaint`, и добавить по образцу).
- [ ] **Step 3: Реализовать.** `npm run test:run`, `npx tsc --noEmit`, `npm run lint`; `src/lib/qa/ci-workflow.test.ts`/`deploy-wait` не задеты; проверка маршрута локально: `curl -H "Authorization: Bearer $CRON_SECRET" localhost:3103/api/warenschaden/sweep` → `{ ok: true, … }` (CRON_SECRET из `.env.local`, если задан; иначе пропустить и сказать).
- [ ] **Step 4: Commit** — `feat(warenschaden): напоминания о сроке поиска и итоге месяца, крон «ohne Folgen»`.

---

### Task 12: Выгрузка и ссылка в «Отчётах»

**Files:**
- Create: `src/lib/warenschaden/export-rows.ts`, `export-rows.test.ts` (`warenschadenExportHeaders(locale)`, `warenschadenExportRow(item, names, locale)`; второй лист/блок «Доли водителей за месяц» — `driverShareRows(summary, names, locale)`; подпись в шапке PDF `uhbExportInfoOnly` «Только для информации — не основание для удержания»)
- Create: `src/app/api/warenschaden/export/route.ts` (`GET ?month=YYYY-MM&format=xlsx|csv|pdf`; `beginReportExport(session, { module: "claims", report: "warenschaden_export", details: { format, month } })` — проверить в `export-db-server.ts`, нужна ли регистрация имени отчёта; без `month` — все требования, как у жалоб; `sendSheets` с двумя листами: «Warenschaden» и «Доли водителей»)
- Modify: `src/app/(app)/reports/page.tsx` — ссылка на выгрузку рядом с жалобами (найти, как добавлены `/api/complaints/export`; если список отчётов в `src/lib/reports/*` — там).

- [ ] **Step 1: Тест** `export-rows.test.ts`: заголовки по локали ru содержат «Schaden-Nr.», строка `lost` с долями даёт колонки фирма/водитель/степень вины; `expected` → сумма «».
- [ ] **Step 2: i18n**: `uhbExportTitle` «Warenschaden», `uhbExportShares` «Доли водителей», `uhbExportInfoOnly`, заголовки колонок `uhbColParcel`, `uhbColClaimNo`, `uhbColReceived`, `uhbColStatus`, `uhbColKind`, `uhbColAmount`, `uhbColDriver`, `uhbColTour`, `uhbColDue`, `uhbColClosed`, `uhbColCompany`, `uhbColDriverShare`, `uhbColFault`, `uhbColNoPrior`, `uhbColComplaint`.
- [ ] **Step 3: Реализовать**; проверить файл руками: открыть `http://localhost:3103/api/warenschaden/export?month=2026-10` под `claims@…` → xlsx скачивается; `format=pdf` открывается.
- [ ] **Step 4: Commit** — `feat(warenschaden): выгрузка Excel/PDF с долями водителей для Lohnbüro`.

---

### Task 13: Ассистент — справочник, датасет, предложение из чата

**Files:**
- Modify: `src/lib/assistant/app-guide.ts` — новый раздел «WARENSCHADEN / UHB (/warenschaden)» после раздела CLAIMS: пути `/warenschaden`, `/warenschaden/new`, `/warenschaden/…`, `/warenschaden/…/edit`, `/warenschaden/from-files`; правила: что такое UHB, стадии (ожидается из «потеряна» → пришёл, 3 р.д. поиска → найдено/потеряно/отклонено), кто погасил и степень вины, 60 дней «без последствий», что читается без ИИ (текстовый PDF) и что через ИИ, автопроверка по жалобе (зелёное/жёлтое/красное), итог месяца и «оплачено фирмой», выгрузка «только для информации», права (claims), водителю push не приходит — сообщить лично; раздел ОПЕРАЦИИ — «Warenschaden работает».
- Modify: `src/lib/assistant/datasets.ts` — датасет `ai.warenschaden` (по образцу `ai.complaints`, строка ~212) с описанием колонок.
- Modify: `src/lib/assistant/execute.ts` — `case "list_warenschaden"` (через `getWarenschadenList`) и `propose_add_warenschaden` (минимально: поля `parcelNumber`, `amountEur`, `glsClaimNo`, `kind`, `receivedOn` → карточка `add_warenschaden` с `previewWarenschadenLink` → действие `addWarenschaden`); `src/lib/assistant/execute.test.ts` или соседний тест на каталог инструментов (`assistant-catalog-access.test.ts` — проверить, что новый инструмент требует `claims`).
- Modify: `src/components/assistant/proposal-card.tsx` (или где `add_complaint` рисуется) — ветка `add_warenschaden`.
- Modify: `qa/map.json` через `npm run qa:map`.

- [ ] **Step 1:** `npm run qa:map` → `npx vitest run src/lib/assistant/app-guide` — FAIL (нет путей).
- [ ] **Step 2: Реализовать** справочник, датасет, инструменты.
- [ ] **Step 3:** `npm run test:run` — PASS (включая `assistant-catalog-access`, `ai-views-barrier` — проверить, что `ai.warenschaden` попала в их список, если он ведётся вручную).
- [ ] **Step 4: Commit** — `feat(warenschaden): ассистент знает раздел — справочник, витрина, предложение из чата`.

---

### Task 14: Сид, глоссарий, решения, «Что нового», ROADMAP

**Files:**
- Modify: `scripts/seed-pilot.ts` — `insertWarenschadenScenes` после сцен жалоб (все сцены спека «Слои»: ожидается свежее; ожидается старше 60 дней (`created_at` = −70 дней; крон закроет); в поиске в сроке; срок сегодня; просрочено; найдено с файлом (путь-заглушка не нужен — `proof_file_paths` требует реальный? триггер проверяет только префикс: `<org>/warenschaden/seed-proof.pdf` допустим); потеряно «фирма»; потеряно 50/50 `gross`; отклонено с комментарием; без жалобы (`no_prior_complaint`); с подписью в жалобе (`prior_signature`); месяц с `warenschaden_months` за прошлый месяц). `IMP01` не трогать. Строки вставлять по одной (грабля пакетной вставки).
- Modify: `docs/i18n-glossary.md` — строки Warenschaden (обновить), Haftungsanerkenntnis, Schaden-Nr., Forderung, Kreditorennummer, APL-Datum, Vergütung; `src/lib/i18n/glossary.test.ts` — если сторож ведёт список терминов, добавить.
- Modify: `qa/decisions.md` — блок «Warenschaden / UHB (18.10)»: решения владельца и свои (стадия жалобы; ожидаемое только из «потеряна»; бумага закрывает открытую жалобу «потеряна», повреждение — нет; `AiFeature` не заводим; доли видят все с `claims`; push водителю отложен; по депо, не по компании; степень вины по ТЗ с переключателем).
- Modify: `docs/ROADMAP.md` — в T6: очередь 3 выпущена, остаток — push водителю (очередь 4), сводный итог по компании, утренний push ответственному.
- Скилл **`whats-new`**: версия (следующая minor после текущей в `package.json`/`WHATS_NEW_VERSION`), CHANGELOG-запись «Warenschaden / UHB: требования GLS по потерянным посылкам — из жалобы, с фото и PDF, с итогом месяца», пункты `whatsNew1…N` в 6 локалях простым языком.
- `npm run qa:map` — финальная карта.

- [ ] **Step 1:** `npm run db:reset` → `docker restart supabase_kong_kepwise` → `npm run seed` — сцены вставлены (лог «Inserted warenschaden scenes — claims@kepwise.local»).
- [ ] **Step 2:** Прогон под `claims@kepwise.local`: `/warenschaden` все три вкладки со сценами, итог месяца с числами, карточка сотрудника с разделом, напоминания в колокольчике (срок сегодня, просрочено). Скриншоты — подтверждение.
- [ ] **Step 3:** Смоук SQL снова (`scripts/warenschaden-smoke.sql`) и `scripts/complaints-smoke.sql` — оба OK.
- [ ] **Step 4:** Глоссарий, решения, ROADMAP, «Что нового» (скилл), `npm run test:run` — PASS, `npm run build` — PASS.
- [ ] **Step 5: Commit** — `docs(release): vX.Y.0 — Warenschaden / UHB`.

---

### Task 15: Стыки и ревью

- [ ] Агент `integration-seams` на ветку `feat/warenschaden` (стыки: `closeComplaint` ↔ `expect-server`, `move_employee_to_location` ↔ файлы, крон ↔ демо-сброс, `audit_entity_events` ↔ карточка, список ↔ напоминания, выгрузка ↔ `beginReportExport`).
- [ ] Агент `slice-check` — семь слоёв.
- [ ] Агенты `security-guard`, `qa-rights-ux`, `qa-undo-path`, `qa-time`, `qa-empty-states` → `qa-verify`. Очевидное — чинить сразу, спорное — в список владельцу.
- [ ] `npm run qa:grants`, `qa:rls`, `qa:routes`, `test:run`, `build`.
- [ ] Миграцию 267 — полным текстом в чат владельцу с запросом-проверкой (скилл `new-migration`, п. 7); код не пушить.
