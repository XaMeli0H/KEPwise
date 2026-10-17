# Пробег с трекера во всех процессах — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** во всех формах, где вводят пробег, подставлять последнее показание трекера с подписью «с трекера», давать его исправить и сохранять след: подставлено ли число с трекера и что показывал трекер.

**Architecture:** чистые правила (`odometer-prefill.ts`) решают, подставлять ли число и какой у показания источник. Сервер читает показание трекера служебным ключом (`odometer-prefill-server.ts`) и подписывает снимок HMAC (`odometer-snapshot.ts`). Форма получает `OdometerPrefill` и показывает подпись (`TrackerOdometerNote`). Action при сохранении проверяет подпись снимка и пишет строку в новую append-only таблицу `odometer_reading_traces` (миграция 266). Карточки и журнал читают след оттуда же.

**Tech Stack:** Next.js App Router (server actions), Supabase (Postgres + RLS), vitest, i18n в 6 локалях (`npm run i18n:add`).

**Spec:** `docs/superpowers/specs/2026-10-17-telematics-odometer-prefill-design.md`

## Отступление от спека (решение координатора)

Спек допускает колонки источника в каждой таблице. Мы делаем одну таблицу следа
`odometer_reading_traces` (по строке на сохранённое показание процесса) и не меняем ни
`vehicle_handovers`, ни `vehicle_inspections`, ни `repairs`. Причины:

- RPC ремонта (`repair_create` 263, `repair_record_done` 264, `repair_set_stage` 248)
  пришлось бы переписывать ради трёх полей;
- колонка `vehicle_handovers.telematics_odometer_km` из 098 удалена миграцией 160;
- у точек журнала стоит страж обновления 157/221.

Колонки 098 у актов (`reading_source`, `telematics_at`) остаются как есть, их не пишем.

## Global Constraints

- Порог свежести: `FRESH_HOURS = 2` (`src/lib/telematics/readings.ts`), не новый.
- Порог скачка: `ACT_ODOMETER_JUMP_WARN_KM = 5_000` (`src/lib/fleet/odometer-rules.ts`), не новый.
- Источник следа — только `'telematics' | 'manual'`.
- `telematics` ставится, только если выполнены все три условия:
  - подпись снимка верна;
  - сохранённое число равно `snapshot.km`;
  - форма сообщила, что число было подставлено (`filled: true`).
- Снимок живёт 24 часа. Ключ HMAC выводится из `SUPABASE_SERVICE_ROLE_KEY` с меткой
  `"odometer-snapshot-v1"`. Сравнение подписи — `timingSafeEqual`.
- Число с трекера в поле не подставляется, если:
  - дата события в форме не сегодня;
  - показание ниже `current_odometer`;
  - показание выше `current_odometer` на `ACT_ODOMETER_JUMP_WARN_KM` и больше (тогда под
    полем показывается подсказка-предупреждение).
- В месячном обходе число с трекера не подставляется само. Там кнопка «Подставить N км ·
  с трекера, ЧЧ:ММ» (решение 169: программа сама не пишет).
- Клиенту уходят только км, время и токен — без координат и чужих машин.
- «Сегодня»:
  - на сервере — `todayIn(session.organization.timezone)`;
  - на клиенте — `localToday()`;
  - `new Date().toISOString().slice(0,10)` не использовать (сторож `utc-dates.test.ts`).
- Любые растущие выборки — через `readAll` (`src/lib/supabase/paged.ts`) с `.order()` и `.range()`.
- Ошибки server action — `ActionError`, не `throw new Error("код")`.
- Новые ключи i18n — только `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`.
  Термины — по `docs/i18n-glossary.md` (`Kilometerstand`).
- Новые независимые запросы на страницах — в существующую волну `Promise.all`, не ступенью.
- Миграции задним числом не правим. Миграция 266 отдаётся владельцу полным текстом до
  пуша зависимого кода (скилл `new-migration`).

## Review Focus

1. **Трекер есть, но у машины `vehicle_id` в `vehicle_positions` пуст** (номер не сшит).
   Ожидание: подстановки нет, форма как сейчас. Тест — Task 3
   (`loadTrackerOdometers` игнорирует строки без `vehicle_id`).
2. **Человек исправил число, затем вернул ровно то, что было с трекера.** Ожидание:
   источник `telematics`, подпись «С трекера». Тест — Task 2 (`traceSource` при равенстве)
   и Task 4 (`trackerNoteState` при вернувшемся значении).
3. **Поддельный или чужой токен** (другая машина, истёк, испорчен). Ожидание: `manual`,
   след трекера пуст, сохранение НЕ падает. Тест — Task 2 (`verifySnapshot` → null) и
   Task 5 (action сохраняет и пишет `manual`).
4. **Дату события сменили с сегодня на вчера после подстановки.** Ожидание: число и
   подпись уходят из поля, если человек его не правил. Тест — Task 4 (`trackerNoteState`
   с `eventDate !== today`).
5. **Показание в поле выше `current_odometer` в «сделано на км» плана ТО.** Ожидание: не
   отказ `errServicePointAhead`, если число не выше подписанного снимка. Тест — Task 8.

---

### Task 1: Миграция 266 — таблица следа `odometer_reading_traces`

**Files:**
- Create: `supabase/migrations/20261017180000_266_odometer_reading_traces.sql`
- Modify: `src/types/database.ts` (тип строки `OdometerReadingTrace`)

**Interfaces:**
- Produces: таблица `public.odometer_reading_traces`:
  - `id uuid pk default gen_random_uuid()`
  - `organization_id uuid not null references organizations on delete cascade`
  - `vehicle_id uuid not null references vehicles on delete cascade`
  - `process text not null check (process in ('handover','inspection','repair_open','repair_finish','service_point','monthly_round','manual'))`
  - `record_id uuid not null`
  - `odometer integer not null check (odometer > 0)`
  - `source text not null check (source in ('telematics','manual'))`
  - `telematics_km integer check (telematics_km is null or telematics_km > 0)`
  - `telematics_at timestamptz`
  - `recorded_by uuid references auth.users on delete set null`
  - `created_at timestamptz not null default now()`
  - индекс `(process, record_id)`, индекс `(organization_id, vehicle_id, created_at desc)`
- Тип TS: `OdometerReadingTrace` с теми же полями (camelCase не нужен — строка базы).

- [ ] **Step 1:** Написать миграцию по скиллу `new-migration`:
  - Шапка: зачем — след «пробег с трекера или вписан человеком» (спек 17.10); почему одна
    таблица, а не колонки — см. «Отступление от спека».
  - Доступ:
    - RLS включён, политик для `authenticated` нет;
    - `revoke all on public.odometer_reading_traces from anon, authenticated`;
    - читает и пишет только сервер служебным ключом после гарда процесса.
  - Append-only: триггер `before update or delete` с `raise exception 'append-only'` по
    образцу `company_chat_message_events_append_only` (202).
  - Проверки ДО и ПОСЛЕ — запросами в шапке, как в 202.
- [ ] **Step 2:** `node_modules/@supabase/cli-darwin-arm64/bin/supabase-go db reset`, затем `npm run seed`.
  Expected: reset без ошибок.
- [ ] **Step 3:** `npm run qa:grants` и `npm run qa:rls`. Expected: зелёные; таблица без
  грантов `authenticated`.
- [ ] **Step 4:** Агент `migration-guard` по файлу. Expected: без замечаний уровня «блокер».
- [ ] **Step 5:** Commit `feat(db): 266 — след источника пробега (odometer_reading_traces)`.

### Task 2: Чистые правила подстановки, источника и подпись снимка

**Files:**
- Create: `src/lib/telematics/odometer-prefill.ts`, `src/lib/telematics/odometer-prefill.test.ts`
- Create: `src/lib/telematics/odometer-snapshot.ts`, `src/lib/telematics/odometer-snapshot.test.ts`

**Interfaces:**
- Produces (`odometer-prefill.ts`, без I/O):
  - `type TrackerOdometer = { km: number; at: string }`
  - `type PrefillDecision = "fill" | "jump" | "skip"`
  - `prefillDecision(tracker: TrackerOdometer | null, currentOdometer: number): PrefillDecision`.
    Результат:
    - `skip` — нет показания или `km < currentOdometer`;
    - `jump` — `km - currentOdometer >= ACT_ODOMETER_JUMP_WARN_KM`;
    - иначе `fill`.
  - `type OdometerPrefill = { km: number; at: string; token: string; decision: PrefillDecision }`
    — то, что уходит клиенту.
  - `type TraceSource = { source: "telematics" | "manual"; telematicsKm: number | null; telematicsAt: string | null }`
  - `traceSource(savedKm: number, snapshot: TrackerOdometer | null, filled: boolean): TraceSource`.
    Правила:
    - `telematics` — только при `snapshot && filled && savedKm === snapshot.km`;
    - `telematicsKm/At` берутся из snapshot всегда, когда он есть.
- Produces (`odometer-snapshot.ts`, `import "server-only"`):
  - `signSnapshot(vehicleId: string, reading: TrackerOdometer, now?: number): string`
  - `verifySnapshot(token: string | null | undefined, vehicleId: string, now?: number): TrackerOdometer | null`
  - `SNAPSHOT_TTL_MS = 24 * 3_600_000`

- [ ] **Step 1: Тесты `odometer-prefill.test.ts`:**
  - `prefillDecision(null, 1000)` → `"skip"`;
  - `({km:999,…}, 1000)` → `"skip"`;
  - `({km:1000,…}, 1000)` → `"fill"`;
  - `({km:5999,…}, 1000)` → `"fill"`;
  - `({km:6000,…}, 1000)` → `"jump"`;
  - `traceSource(152310, {km:152310,at:"T"}, true)` → `{source:"telematics", telematicsKm:152310, telematicsAt:"T"}`;
  - `traceSource(152340, {km:152310,at:"T"}, true)` → `source:"manual"`, `telematicsKm:152310`;
  - `traceSource(152310, {km:152310,at:"T"}, false)` → `"manual"`;
  - `traceSource(5, null, true)` → `{source:"manual", telematicsKm:null, telematicsAt:null}`.
- [ ] **Step 2: Тесты `odometer-snapshot.test.ts`.** Задать `process.env.SUPABASE_SERVICE_ROLE_KEY="k"`
  и замокать `server-only`. Проверить:
  - подпись → проверка той же машиной возвращает `{km, at}`;
  - другая `vehicleId` → `null`;
  - `now + SNAPSHOT_TTL_MS + 1` → `null`;
  - испорченный токен (заменён символ) → `null`;
  - `undefined` → `null`;
  - без ключа в env → `signSnapshot` бросает исключение, `verifySnapshot` возвращает `null`.
- [ ] **Step 3:** Запустить `npx vitest run src/lib/telematics/odometer-` — тесты падают.
- [ ] **Step 4:** Реализовать.
  - Токен: `base64url(JSON {v:vehicleId,k:km,a:at,i:issuedAt}) + "." + base64url(hmac)`.
  - `hmac = createHmac("sha256", createHmac("sha256", serviceKey).update("odometer-snapshot-v1").digest()).update(payload)`.
  - Сравнение подписи — через `timingSafeEqual` с проверкой длины.
- [ ] **Step 5:** Повторить запуск — PASS.
- [ ] **Step 6:** Commit `feat(telematics): правила подстановки пробега и подпись снимка`.

### Task 3: Серверное чтение показаний и запись/чтение следа

**Files:**
- Create: `src/lib/telematics/odometer-prefill-server.ts`, `src/lib/telematics/odometer-prefill-server.test.ts`
- Create: `src/lib/fleet/odometer-trace-server.ts`, `src/lib/fleet/odometer-trace-server.test.ts`
- Modify: `src/lib/fleet/odometer-point.ts` — добавить `insertOdometerPointWithId`

**Interfaces:**
- Consumes: Task 2 (`TrackerOdometer`, `prefillDecision`, `signSnapshot`, `OdometerPrefill`, `traceSource`, `verifySnapshot`).
- Produces:
  - `loadTrackerOdometers(vehicleIds: string[]): Promise<Map<string, TrackerOdometer>>`
    (`import "server-only"`, служебный ключ). Источники:
    - `vehicle_positions` (`vehicle_id in ids`, `odometer_km is not null`, `vehicle_id is not null`) → `{km: odometer_km, at: fixed_at ?? last_update_at ?? fetched_at}`;
    - последние живые точки `vehicle_odometer_entries` с `source='telematics'`, `voided_at is null`, за 60 дней, через `readAll`.
    - По каждой машине берётся самое свежее по `at`. Пустой список → пустая Map без запросов.
    - Сбой чтения → пустая Map, `console.error` без исключения: форма должна открыться и без трекера.
  - `loadOdometerPrefills(vehicles: { id: string; currentOdometer: number }[], now?: number): Promise<Record<string, OdometerPrefill>>`
    — подписывает снимок для КАЖДОГО показания (в том числе `jump` и `skip` по «ниже
    текущего»), чтобы след сохранился. Машин без показания в ответе нет.
  - `writeOdometerTrace(p: { orgId: string; vehicleId: string; process: TraceProcess; recordId: string; odometer: number; token?: string | null; filled?: boolean; recordedBy: string | null }): Promise<void>`
    - Делает `verifySnapshot`, затем `traceSource`, затем insert служебным ключом.
    - Сбой — только `console.error`: процесс уже сохранён, а след — дополнение.
    - `type TraceProcess = "handover" | "inspection" | "repair_open" | "repair_finish" | "service_point" | "monthly_round" | "manual"`.
  - `loadOdometerTraces(process: TraceProcess | TraceProcess[], recordIds: string[]): Promise<Map<string, TraceSource>>`
    — ключ `` `${process}:${recordId}` `` (у ремонта одна запись даёт два следа: заведение и
    завершение). Пусто → пустая Map без запроса.
  - `insertOdometerPointWithId(supabase, p): Promise<{ error: string | null; id: string | null }>`
    — та же логика, что у `insertOdometerPoint`, плюс `.select("id")`.
    `insertOdometerPoint` вызывает её и возвращает `error` (сигнатура и поведение прежние).

- [ ] **Step 1: Тесты.** Мок `@/lib/supabase/admin` по образцу `src/lib/chat/notify-server.test.ts`.
  - `loadTrackerOdometers`:
    - позиция свежее точки журнала → берётся позиция;
    - точка журнала свежее → берётся точка;
    - строка позиции с `vehicle_id: null` не участвует;
    - `[]` → пустая Map без вызовов `from`.
  - `loadOdometerPrefills`:
    - машина с показанием ниже текущего → `decision:"skip"`, токен есть;
    - +6000 → `"jump"`.
  - `writeOdometerTrace`:
    - с верным токеном и `filled:true` при равном числе пишет `source:"telematics"`;
    - с испорченным токеном пишет `"manual"` и `telematics_km:null`;
    - ошибка insert не бросает.
  - `loadOdometerTraces([], …)` → без запроса.
  - `insertOdometerPointWithId` возвращает `id` вставленной строки.
- [ ] **Step 2:** `npx vitest run src/lib/telematics/odometer-prefill-server.test.ts src/lib/fleet/odometer-trace-server.test.ts` — FAIL.
- [ ] **Step 3:** Реализовать.
- [ ] **Step 4:** Тесты — PASS. `npx vitest run src/lib/qa` — PASS (сторожа `unbounded-select`, `utc-dates`).
- [ ] **Step 5:** Commit `feat(telematics): показания трекера для форм и след источника пробега`.

### Task 4: Подпись у поля пробега (клиент) и тексты

**Files:**
- Create: `src/lib/telematics/tracker-note.ts`, `src/lib/telematics/tracker-note.test.ts` (чисто, без React)
- Create: `src/components/fleet/tracker-odometer-note.tsx`
- Create: `src/components/fleet/odometer-trace-badge.tsx`
- Modify: `src/lib/i18n/messages.ts` (через `npm run i18n:add`)

**Interfaces:**
- Consumes: `OdometerPrefill`, `TraceSource`, `FRESH_HOURS`/`isFresh`.
- Produces:
  - `initialOdometerValue(prefill: OdometerPrefill | null | undefined, fallback: string, eventDate: string | null, today: string): string`
    — `String(prefill.km)` при `decision==="fill"` и `(eventDate === null || eventDate === today)`, иначе `fallback`.
  - `type TrackerNoteState = { kind: "fresh" | "stale"; at: string } | { kind: "edited"; km: number } | { kind: "jump"; km: number; diff: number } | { kind: "none" }`
  - `trackerNoteState(prefill, value: string, currentOdometer: number, eventDate: string | null, today: string, now?: number): TrackerNoteState`. Правила:
    - нет prefill → `none`;
    - `decision==="jump"` → `jump`;
    - `decision==="skip"` → `none`;
    - событие не сегодня → `none`;
    - `value === String(km)` → `fresh` или `stale` по `isFresh(at)`;
    - иначе `edited`.
  - `filledFlag(prefill, value: string): boolean` — `prefill?.decision === "fill" && value === String(prefill.km)`.
  - `<TrackerOdometerNote prefill value currentOdometer eventDate today />` — строка под полем.
  - `<OdometerTraceBadge trace={TraceSource | undefined} />` — «с трекера» / «вручную (трекер: N км)» / ничего.
  - Ключи i18n:

    | Ключ | Текст (ru) |
    |---|---|
    | `odoTrackerFresh` | «С трекера, {time}» |
    | `odoTrackerStale` | «Последнее с трекера — {when}, сверь с прибором» |
    | `odoTrackerEdited` | «Вписано вручную; трекер показывал {km} км» |
    | `odoTrackerJump` | «Трекер показывает {km} км — это на {diff} больше последнего; проверь по прибору» |
    | `odoTrackerUse` | «Подставить {km} км · с трекера, {time}» |
    | `odoTraceTelematics` | «с трекера» |
    | `odoTraceManual` | «вручную (трекер: {km} км)» |

- [ ] **Step 1:** Тесты `tracker-note.test.ts`:
  - все ветки `trackerNoteState`, включая Review Focus 2 (вернул исходное число → `fresh`)
    и 4 (`eventDate:"2026-10-16"`, `today:"2026-10-17"` → `none`, а `initialOdometerValue`
    возвращает fallback);
  - `filledFlag`.
- [ ] **Step 2:** FAIL → реализовать → PASS.
- [ ] **Step 3:** Добавить ключи `npm run i18n:add` (6 локалей, `de` с `Kilometerstand`/`Tracker`
  по глоссарию). Компоненты: время — `formatTime` из `@/lib/i18n/datetime`, числа — с
  разделителем локали.
- [ ] **Step 4:** `npm run test:run -- src/lib/i18n` — PASS (паритет, ключи существуют, глоссарий).
- [ ] **Step 5:** Commit `feat(fleet): подпись «с трекера» у поля пробега`.

### Task 5: Акты — передача, возврат, замена

**Files:**
- Modify:
  - `src/app/(app)/fleet/handover/page.tsx`
  - `src/components/fleet/handover-wizard.tsx`
  - `src/components/fleet/vehicle-replace-wizard.tsx`
  - `src/lib/actions/vehicle-handover-actions.ts` (`HandoverVehicleLegInput` в `src/types/vehicle-handover.ts`: `+ trackerToken?: string | null; trackerFilled?: boolean`)
  - `src/components/fleet/handover-history-section.tsx`
  - `src/lib/fleet/handover-history.ts`
  - `src/lib/report/handover-report-html.ts`
- Test: `src/lib/actions/vehicle-handover-actions.test.ts` (или существующий тест актов — найти `grep -l handOverVehicle src/**/*.test.ts`)

**Interfaces:**
- Consumes: `loadOdometerPrefills`, `writeOdometerTrace`, `loadOdometerTraces`,
  `initialOdometerValue`, `TrackerOdometerNote`, `filledFlag`, `OdometerTraceBadge`.

- [ ] **Step 1: Тест.**
  - `handOverVehicle` с ногой `{odometerKm: 152310, trackerToken: <signSnapshot(v,{km:152310,at})>, trackerFilled: true}`
    вызывает `writeOdometerTrace` с `process:"handover"`, `recordId:<id ноги>`, `odometer:152310`.
  - С `trackerToken` от другой машины — тоже вызывает, а `writeOdometerTrace` сам решит `manual`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Сервер.**
  - Страница `fleet/handover` добавляет `loadOdometerPrefills` в свою волну и передаёт
    `prefills: Record<vehicleId, OdometerPrefill>`.
  - `getVehicleReplaceInfo` возвращает `prefill?: OdometerPrefill`.
  - `getEmployeeCurrentVehicle` — тоже, если отдаёт пробег.
  - После успешной отправки акта по каждой ноге — `writeOdometerTrace(process:"handover")`
    (`recordId` — id строки `vehicle_handovers`; вернуть его из `createHandoverLeg`, если
    сейчас не возвращается).
  - В HTML-отчёт акта (`handover-report-html.ts`) — пометка из `traceSource`, посчитанного
    той же функцией.
- [ ] **Step 4: Клиент.**
  - `odometerKm = odometerEdit ?? initialOdometerValue(prefill, String(current_odometer), null, today)`.
  - Под полем `<TrackerOdometerNote>` рядом с `ActOdometerWarning`.
  - В payload — `trackerToken: prefill?.token`, `trackerFilled: filledFlag(prefill, odometerKm)`.
  - Даты события в мастерах нет (акт сегодняшний) → `eventDate: null`.
- [ ] **Step 5: Карточка акта.** `handover-history.ts` подтягивает `loadOdometerTraces("handover", ids)`;
  `handover-history-section.tsx` рисует `<OdometerTraceBadge>` у км.
- [ ] **Step 6:** Тесты PASS; `npx tsc --noEmit -p .`; `npx eslint` по изменённым файлам.
- [ ] **Step 7:** Commit `feat(fleet): пробег с трекера в актах передачи и замены`.

### Task 6: Check-up

**Files:**
- Modify:
  - `src/app/(app)/inspection/[id]/page.tsx`
  - `src/components/inspection/inspection-form.tsx`
  - `src/lib/actions/inspection.ts` (`addInspection` input `+ trackerToken?, trackerFilled?`)
- Test: существующий тест `addInspection` (найти `grep -rl addInspection src --include=*.test.ts`), иначе создать `src/lib/actions/inspection.trace.test.ts`

- [ ] **Step 1: Тест.** `addInspection` после вставки вызывает `writeOdometerTrace({process:"inspection", recordId:<id осмотра>, odometer})`;
  без `odometer` — не вызывает.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Страница и сервер.** Страница добавляет `loadOdometerPrefills([{id, currentOdometer}])`
  в волну (`:50-57`) и передаёт `prefill`.
- [ ] **Step 4: Форма.**
  - Начальное `odometer` — `initialOdometerValue(prefill, "", date, localToday())`.
  - Смена `date` на прошлую при нетронутом числе с трекера сбрасывает поле в `""`.
  - Кнопка 169 «Подставить из карточки» остаётся, когда поле пусто и подстановки нет.
  - `<TrackerOdometerNote eventDate={date}>`.
- [ ] **Step 5: Строка истории.** `h.odometer` (page.tsx:178) + `<OdometerTraceBadge>` по
  `loadOdometerTraces("inspection", ids)` в той же волне, что история.
- [ ] **Step 6:** PASS, tsc, eslint. Commit `feat(inspection): пробег с трекера в Check-up`.

### Task 7: Ремонт — заведение, «сделано», завершение

**Files:**
- Modify:
  - `src/components/workshop/repair-forms-slot.tsx`
  - `src/app/(app)/fleet/[id]/page.tsx` (`repairFormVehicle`)
  - `src/components/workshop/repair-new-form.tsx`
  - `src/components/workshop/record-done-form.tsx`
  - `src/components/workshop/repair-complete-form.tsx`
  - `src/app/(app)/workshop/repairs/[id]/page.tsx`
  - `src/lib/actions/repairs.ts`
  - `src/components/workshop/repair-card.tsx`
- Test: существующий тест `repairs` actions (`grep -rl createRepair src --include=*.test.ts`)

**Interfaces:**
- `RepairFormVehicle` получает `prefill?: OdometerPrefill`.
- В `createRepair`, `recordDoneWork` и в `completion` у `setRepairStage` добавляются
  `trackerToken?: string | null; trackerFilled?: boolean`.

- [ ] **Step 1: Тест.**
  - `createRepair` после RPC → `writeOdometerTrace(process:"repair_open", recordId:<id ремонта>)`;
  - `recordDoneWork` → `"repair_open"`;
  - `setRepairStage` с `completion.finishedOdometer` → `"repair_finish"`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Сервер.** Источники `prefill` для машин:
  - `repair-forms-slot.tsx` — `loadOdometerPrefills` для его списка машин;
  - `fleet/[id]/page.tsx` — для одной машины;
  - `workshop/repairs/[id]/page.tsx` — для формы завершения (`complete.prefill`).
- [ ] **Step 4: Формы.**
  - `repair-new-form` — `eventDate: null`.
  - `record-done-form` — `eventDate: fields.occurredOn`, `today: orgToday`.
  - `repair-complete-form` — `eventDate: fields.occurredOn`.
  - Начальное значение — `initialOdometerValue`. Смена даты на прошлую возвращает значение
    до подстановки, если число не правили.
- [ ] **Step 5:** `repair-card.tsx` — `<OdometerTraceBadge>` у `odometer` и `finished_odometer`.
  Следы — `loadOdometerTraces(["repair_open","repair_finish"], [id])` в волне страницы
  ремонта; ключи `repair_open:<id>` и `repair_finish:<id>`.
- [ ] **Step 6:** PASS, tsc, eslint. Commit `feat(workshop): пробег с трекера в ремонте`.

### Task 8: План ТО — «сделано на км»

**Files:**
- Modify:
  - `src/components/workshop/service-plan-board.tsx` (поле `value` :356-412)
  - `src/app/(app)/workshop/repairs/page.tsx:367` (prefills для машин доски)
  - `src/lib/actions/service-plan.ts` (`setServicePoint` input `+ trackerToken?, trackerFilled?`)
- Test: `src/lib/actions/service-plan.test.ts` (существующий или новый)

- [ ] **Step 1: Тест (Review Focus 5).**
  - `setServicePoint({odometer: current+300, trackerToken: signSnapshot(v,{km: current+300,…})})` → `ok:true`.
  - Без токена и `current+300` → `errServicePointAhead`.
  - С токеном на `current+300`, а `odometer: current+400` → `errServicePointAhead`.
  - После успеха — `writeOdometerTrace(process:"service_point", recordId:<id точки>)`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Реализация.**
  - Потолок — `max(v.currentOdometer, verifySnapshot(token, vehicleId)?.km ?? 0)`.
  - Доска подставляет число трекера, только если у точки нет значения или пользователь
    нажал «изменить». `doneOn` в форме нет → `eventDate: null`.
- [ ] **Step 4:** PASS, tsc, eslint. Commit `feat(workshop): пробег с трекера в плане ТО`.

### Task 9: Месячный обход и «Внести пробег», журнал

**Files:**
- Modify:
  - `src/app/(app)/fuel/audit/[month]/page.tsx`
  - `src/components/fuel-audit/month/step-odometer.tsx` (`EnterReading`)
  - `src/lib/actions/fuel-month.ts` (`addMonthOdometer(month, vehicleId, odometer, tracker?: { token: string; filled: boolean })`)
  - `src/app/(app)/fleet/[id]/odometer/page.tsx`
  - `src/lib/actions/fleet.ts` (`recordOdometer(vehicleId, odometer, comment = "", tracker?: { token: string; filled: boolean })`)
  - `src/lib/inspection/odometer.ts`
  - `src/components/inspection/odometer-journal.tsx`
- Test: тесты `addMonthOdometer`/`recordOdometer` (существующие, иначе новые рядом)

- [ ] **Step 1: Тесты.**
  - `addMonthOdometer(..., {token, filled:true})` → `insertOdometerPointWithId`, затем
    `writeOdometerTrace(process:"monthly_round", recordId:<id точки>)`.
  - `recordOdometer` → `process:"manual"`.
  - Отказ `odoNotGrowing` или `odoBelowCurrent` → `writeOdometerTrace` не вызывается.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Обход.**
  - Страница добавляет prefills машин шага в волну.
  - `EnterReading` при пустом поле и `decision==="fill"` показывает кнопку
    `odoTrackerUse`; нажатие ставит число и `filled=true`.
  - Правка числа после нажатия → `filled=false` (через `filledFlag`).
  - `jump` → строка `odoTrackerJump` без кнопки.
- [ ] **Step 4: «Внести пробег»** (серверная форма без клиента):
  - `defaultValue = initialOdometerValue(prefill, String(current_odometer), null, todayIn(tz))`;
  - под полем — статичный текст `odoTrackerFresh`/`odoTrackerStale`;
  - скрытое поле `trackerToken`. `filled` вычисляет сервер: `odometer === snapshot.km` и
    `decision==="fill"` (форма серверная, правку не отследить иначе).
  - Записать это правило в комментарий у action.
- [ ] **Step 5: Журнал.**
  - `OdometerJournalEntry` получает `trace?: TraceSource`.
  - Загрузчик (`src/lib/inspection/odometer.ts`) берёт `loadOdometerTraces(["manual","monthly_round"], entryIds)`
    и `loadOdometerTraces("handover", handoverIds)`.
  - `EntryLine` рисует `<OdometerTraceBadge>`.
- [ ] **Step 6:** PASS, tsc, eslint. Commit `feat(fuel): пробег с трекера в обходе и «Внести пробег»`.

### Task 10: Справочник ассистента, решения, проверка глазами

**Files:**
- Modify: `src/lib/assistant/app-guide.ts`, `qa/decisions.md`

- [ ] **Step 1:** `app-guide.ts` — абзац «Пробег с трекера»:
  - где подставляется;
  - что значат подписи;
  - что число можно исправить, и тогда пометка «вручную (трекер: N)»;
  - когда не подставляется: не сегодня, ниже последнего, скачок от 5000 км, машина без трекера;
  - в месячном обходе — кнопка, а не подстановка (169).
- [ ] **Step 2:** `qa/decisions.md` — запись «Пробег с трекера: подставляем, человек
  правит, след в 266 (17.10)» с причинами из спека (решения владельца 1–3, порог 5000,
  «не сегодня», подписанный снимок, кнопка вместо подстановки в обходе).
- [ ] **Step 3:** `npm run test:run` — всё зелёное.
- [ ] **Step 4: Глазами** (скилл `local-stack`).
  - Засеять `vehicle_positions.odometer_km` у 2 машин: одна свежая, одна вчерашняя; ещё
    одна машина без трекера.
  - Под обычным сотрудником (`eval@kepwise.local`), ширина 390, пройти:
    - передачу;
    - Check-up со сменой даты на вчера;
    - ремонт;
    - «сделано на км»;
    - обход;
    - «Внести пробег».
  - Проверить подписи, правку и пометки в карточках.
- [ ] **Step 5:** Commit `docs(telematics): справочник и решения — пробег с трекера`.
