# Импорт штрафов (Bußgeld) — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Лист «Bußgelder» в шаблоне импорта, который принимает колонки фирм как есть, привязывает машины и людей где может, остальное хранит текстом; плюс доводка модуля штрафов (место, км/ч, второе нарушение, штраф без машины в парке, «нужна сумма», срок оплаты по закону, откат).

**Architecture:** Миграция 275 расширяет `fines` (машина необязательна, текстовые снимки письма, поимённые «неточные даты», ссылка на загрузку) и регистрирует лист в архиве импорта. Разбор значений — чистые функции (`fines-parse.ts`), решение по строке — чистый план (`fines-rows.ts`) на контексте из базы (`fines-server.ts`); тот же план использует предпросмотр и запись. Экраны модуля читают новые колонки и правило «текстовый водитель = водитель назван».

**Tech Stack:** Next.js App Router, Supabase (PostgREST, RLS, plpgsql), ExcelJS, Vitest, i18n 6 локалей через `npm run i18n:add`.

**Spec:** `docs/superpowers/specs/2026-10-26-fines-import-design.md` — исполнитель читает спек вместе с задачей; ссылки «§ N» ниже — на него.

## Global Constraints

- Ветка `feat/fines-import`; коммиты заканчиваются строкой `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`. Не пушить.
- Мультиарендность: каждая выборка и запись — с `organization_id`; штрафы и загрузка — на активной локации сессии (`session.organization.id`).
- Новые i18n-ключи только через `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`; термины по `docs/i18n-glossary.md` (Bußgeld, Anhörungsbogen, Kennzeichen, Verwarnungsgeld не переводятся).
- Серверные отказы — `throw new ActionError("<код>")`, на клиенте `errorCode(e)`.
- Выборки растущих таблиц — `readAll` из `src/lib/supabase/paged.ts`.
- `.delete()`/`.update()` там, где от результата зависит логика, — с `.select("id")` и проверкой числа строк.
- Сегодняшний день — `todayIn(tz)` на сервере, `localToday()` в клиентских формах.
- Миграцию 275 не править после `db:reset` другой сессией — хук запретит; если номер 275 окажется занят в другой ветке (`git fetch origin && git ls-tree -r --name-only origin/<ветка> supabase/migrations | tail -1`), переименовать до отдачи владельцу.
- `npm run db:reset` — общий стек на Mac: перед сбросом предупредить владельца в чате (другая сессия может быть посреди проверки).
- После каждой задачи: `npm run test:run` зелёный, `npx tsc --noEmit` чистый.

## Review Focus

1. **Подписи нашего же шаблона в колонке Status** («Vom Fahrer bezahlt», «Оплачен водителем», «Von Firma bezahlt») — `parseFineStatus` обязан понимать их в 6 локалях, иначе файл, заполненный по нашей подсказке, ляжет «получен». Тест в Task 2.
2. **Время как Excel-дата 1899-12-30T13:48** (ExcelJS отдаёт `Date`) и интервал «13:22-13:30» — `parseOccurredTime` принимает `Date | string | number`. Тест в Task 2.
3. **Дата с опечаткой «08..11.2021» и с хвостовым пробелом/апострофом** («29.11.2021 », «15.02.2022`») — повторные точки и мусор на концах снимаются до `parseDate`, строка не теряется. Тест в Task 2.
4. **Строка с датой, но без номера машины** (в BRO одна) — `fines_vehicle_or_plate` отвергнет вставку; план строки даёт ошибку `plate_required`, предпросмотр называет строку поимённо, запись её пропускает, не роняя пачку. Тест в Task 5.
5. **Фамилия с диакритикой и двумя словами** («Dinu-Razvan G.», «Constantin-Rusu E.», «Müller» ↔ «Mueller») — ключ «Фамилия И.» строится после снятия диакритики и по последнему слову составной фамилии тоже. Тест в Task 2.

---

### Task 0: Коммит правки календаря отпусков

**Files:**
- Modify: `src/components/scheduling/month-absence-calendar.tsx` (уже изменён в рабочем дереве)

- [ ] **Step 1: Проверить, что правка на месте**

Run: `git diff --stat src/components/scheduling/month-absence-calendar.tsx`
Expected: одна строка изменена: подсказка `left-0` для `i % 7 <= 1`, `right-0` для `i % 7 >= 5`, иначе по центру.

- [ ] **Step 2: Commit**

```bash
git add src/components/scheduling/month-absence-calendar.tsx docs/superpowers/specs/2026-10-26-fines-import-design.md docs/superpowers/plans/2026-10-26-fines-import.md
git commit -m "fix(scheduling): подсказка календаря отпусков не уходит за край экрана у крайних столбцов; спек и план импорта штрафов"
```

---

### Task 1: Миграция 275 и типы

**Files:**
- Create: `supabase/migrations/20261026120000_275_fines_import.sql`
- Modify: `src/types/database.ts` (`Fine` ~2774, `ImportSheet` ~2716)
- Test: агент `migration-guard`; `npm run qa:rls`, `npm run qa:grants`

**Interfaces:**
- Produces: колонки `fines.plate_text text not null default ''`, `driver_name text not null default ''`, `location text not null default ''`, `speed_excess_kmh integer null`, `secondary_kind text null`, `estimated_dates text[] not null default '{}'`, `import_run_id uuid null`; `vehicle_id` nullable; функция `public.import_rollback_fines(p_run_id uuid) returns table (deleted integer, voided integer)`; `ImportSheet` включает `"fines"`; `Fine.vehicle_id: string | null` и новые поля; тип `FineEstimatedDate = FineStatusDateField`.

- [ ] **Step 1: Написать миграцию по шаблону `.claude/skills/new-migration/template.sql`** со следующим содержимым (всё в `begin; … commit;`):

1. Шапка-комментарий: номер, зачем (перенос истории фирм, спек 2026-10-26), решения 2, 3, 6 и прогулка п. 1–2.
2. `alter table public.fines alter column vehicle_id drop not null;` и колонки из Interfaces; `secondary_kind` с `check (secondary_kind in ('speed','parking','phone','distance','red_light','other'))` и `constraint fines_secondary_differs check (secondary_kind is null or secondary_kind <> kind)`; `speed_excess_kmh check (speed_excess_kmh is null or speed_excess_kmh > 0)`; `estimated_dates` с `check (estimated_dates <@ array['forwarded_on','paid_on','appealed_on']::text[])`; `import_run_id uuid references public.import_runs (id) on delete set null`; `constraint fines_vehicle_or_plate check (vehicle_id is not null or length(btrim(plate_text)) > 0)`.
3. Индексы: `fines_org_driver_name_idx on public.fines (organization_id, lower(driver_name)) where driver_name <> ''`; `fines_org_run_idx on public.fines (organization_id, import_run_id) where import_run_id is not null`.
4. `import_runs_sheet_check` (225) пересоздать: список `('employees','vehicles','cards','inventory','fines','mixed')`, regex `'^mixed(_(cards|employees|fines|inventory|vehicles)){2,5}$'`.
5. `can_use_import_sheet` (225) пересоздать с веткой `when p_sheet = 'fines' then p_org in (select public.edit_org_ids('incidents'))` и той же веткой внутри `bool_and` для составного имени; `revoke/grant` как в 225.
6. `fines_guard_delete` (162) пересоздать: первым условием после `kepwise.org_delete` — `if current_setting('kepwise.import_rollback', true) = 'on' then return old; end if;`.
7. Функция `public.import_rollback_fines(p_run_id uuid) returns table (deleted integer, voided integer) language plpgsql security definer set search_path = public`: читает `organization_id` загрузки из `import_runs`; `if not (org in (select public.edit_org_ids('incidents'))) then raise exception 'forbidden' using errcode = '42501'`; `perform set_config('kepwise.import_rollback', 'on', true)`; удаляет `fines where import_run_id = p_run_id and updated_at = created_at and not exists (select 1 from fine_files ff where ff.fine_id = fines.id)`; остальным строкам прогона с `voided_at is null` ставит `voided_at = now(), voided_by = auth.uid(), void_reason = 'Import-Rollback ' || to_char(now(), 'DD.MM.YYYY')`; возвращает оба счётчика. `revoke all … from public, anon; grant execute … to authenticated;`.
8. `create or replace view ai.fines` (216) с теми же колонками плюс `coalesce(v.plate_number, f.plate_text) as plate_number` вместо `v.plate_number`, `coalesce(e.full_name, nullif(f.driver_name, '')) as driver`, `f.location, f.speed_excess_kmh, f.secondary_kind`; `grant select on ai.fines to ai_reader` повторить.
9. Комментарии `comment on column` для `plate_text`, `driver_name`, `estimated_dates`, `import_run_id` (одна строка каждый, зачем).

- [ ] **Step 2: Прогнать агента `migration-guard` на файл; исправить находки**

- [ ] **Step 3: Применить локально** (предупредив владельца в чате о сбросе общей базы)

Run: `npm run db:reset && docker restart supabase_kong_kepwise && npm run seed`
Expected: миграции применены без ошибок, сид завершён (`Inserted N fines`).

- [ ] **Step 4: Обновить типы** в `src/types/database.ts`: `Fine.vehicle_id: string | null`; добавить `plate_text: string; driver_name: string; location: string; speed_excess_kmh: number | null; secondary_kind: FineKind | null; estimated_dates: FineStatusDateField[]; import_run_id: string | null;`; `ImportSheet` — добавить `| "fines"`.

- [ ] **Step 5: Проверить сторожей базы**

Run: `npm run qa:rls && npm run qa:grants && npx tsc --noEmit`
Expected: оба сторожа зелёные; tsc покажет ошибки только там, где `vehicle_id` стал nullable (список файлов записать в заметку к Task 8/9: это `fines.ts`, `fines-block.ts`, страницы штрафов, `reminders/query.ts`, `reports/*/collect-server.ts`, `employees/[id]`, `fleet/[id]`). Эти ошибки чинятся в Task 8–9; до тех пор tsc красный допустим ТОЛЬКО по ним.

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/20261026120000_275_fines_import.sql src/types/database.ts
git commit -m "feat(fines): миграция 275 — штраф без машины в парке, снимки письма, поимённые неточные даты, откат импорта"
```

---

### Task 2: Чистый разбор значений файла

**Files:**
- Create: `src/lib/import/fines-parse.ts`
- Test: `src/lib/import/fines-parse.test.ts`

**Interfaces:**
- Consumes: `parseAmount` из `@/lib/insurance/amount`; `parseDate`, `parseNumber` из `@/lib/import/values`; `normRef` из `@/lib/import/duplicates`; `t(locale, key)` и `LOCALES` из `@/lib/i18n/messages` (подписи статусов: ключи `fineStReceived`, `fineForwarded`, `finePaid`, `fineTplPaidByDriver`, `fineAppealed` — последний ключ создаётся в Task 4; до него тест на подписи использует только существующие четыре).
- Produces:
  - `export type ParsedViolation = { kind: FineKind; secondaryKind: FineKind | null; speedExcessKmh: number | null; fullyRecognized: boolean }`
  - `export function parseViolation(text: string): ParsedViolation`
  - `export type FineStatusOutcome = "received" | "forwarded" | "paid" | "paid_by_driver" | "appealed"`
  - `export type ParsedFineStatus = { outcome: FineStatusOutcome; dateFromText: string | null; recognized: boolean }`
  - `export function parseFineStatus(text: string): ParsedFineStatus`
  - `export function parseOccurredTime(raw: unknown): { time: string; note: string | null }` — `time` «HH:MM», по умолчанию «00:00»
  - `export function parseFineDate(raw: unknown): string | null` — обёртка над `parseDate` со снятием повторных точек, пробелов и апострофов по краям
  - `export function parseFineAmount(raw: unknown): { amount: number | null; note: string | null }` — «?», «Fragebogen», «-», пусто → `{ amount: null, note: null }`; число → сумма; иной текст → `{ amount: null, note: <текст> }`
  - `export function plateKey(raw: string): string` — верхний регистр, только `[A-Z0-9]`, `Ä→A, Ö→O, Ü→U`
  - `export function driverNameKeys(raw: string): string[]` — ключи `nameRefKeys(raw)` плюс форма «фамилия|инициал» (`"DEUTZER|R"`) при входе «Deutzer R.» / «R. Deutzer»; диакритика снята (`normalize("NFD")` + удалить `\p{M}`, `ß→SS`); для составной фамилии «Dinu-Razvan» ключ и по последнему слову
  - `export function employeeNameKeys(firstName: string, lastName: string, fullName: string): string[]` — ключи сотрудника той же формы, включая `"<LAST>|<первая буква first>"` и по последнему слову дефисной фамилии
  - `export function stripLegalForm(name: string): string` — убирает GmbH, UG, e.K., OHG, KG, AG, «& Co.», «(haftungsbeschränkt)», лишние пробелы

- [ ] **Step 1: Написать падающие тесты** в `fines-parse.test.ts` (Vitest, `describe` на функцию):

```ts
expect(parseViolation("Geschwindigkeitsüberschreitung (17 km/h)")).toEqual({ kind: "speed", secondaryKind: null, speedExcessKmh: 17, fullyRecognized: true });
expect(parseViolation("Geschwindigkeitsüberschreitung 29 km/h)").speedExcessKmh).toBe(29);
expect(parseViolation("Geschwindigkeitsüberschreitung (21 km/h) u elektronischer Geraet")).toMatchObject({ kind: "speed", secondaryKind: "phone", speedExcessKmh: 21, fullyRecognized: false });
expect(parseViolation("Parkverstoss/Abschleppung").kind).toBe("parking");
expect(parseViolation("Nutzung des Handys während der Fahrt").kind).toBe("phone");
expect(parseViolation("Rotlicht misachtet").kind).toBe("red_light");
expect(parseViolation("Abstand 40m").kind).toBe("distance");
expect(parseViolation("TUV uberschritten")).toMatchObject({ kind: "other", fullyRecognized: false });
expect(parseViolation("")).toMatchObject({ kind: "other", fullyRecognized: false });

expect(parseFineStatus("Versandt")).toEqual({ outcome: "forwarded", dateFromText: null, recognized: true });
expect(parseFineStatus("Umschriebung versandt").outcome).toBe("forwarded");
expect(parseFineStatus("E-mail").outcome).toBe("forwarded");
expect(parseFineStatus("AV").outcome).toBe("forwarded");
expect(parseFineStatus("Bezhlt").outcome).toBe("paid");
expect(parseFineStatus("Ubernommen").outcome).toBe("paid");
expect(parseFineStatus("Erledigt").outcome).toBe("paid");
expect(parseFineStatus("Bezahlt Privat").outcome).toBe("paid_by_driver");
expect(parseFineStatus("Privat Bezahlt am 08.02.22")).toEqual({ outcome: "paid_by_driver", dateFromText: "2022-02-08", recognized: true });
expect(parseFineStatus("Bezahlt am 11.07.2022").dateFromText).toBe("2022-07-11");
expect(parseFineStatus("Anwalt").outcome).toBe("appealed");
expect(parseFineStatus("Einspruch").outcome).toBe("appealed");
expect(parseFineStatus("?")).toEqual({ outcome: "received", dateFromText: null, recognized: true });
expect(parseFineStatus("Warten").outcome).toBe("received");
expect(parseFineStatus("")).toMatchObject({ outcome: "received", recognized: true });
expect(parseFineStatus("Keine Ahnung")).toMatchObject({ outcome: "received", recognized: false });
// подписи нашего шаблона во всех локалях (Review Focus 1):
for (const locale of LOCALES) {
  expect(parseFineStatus(t(locale, "finePaid")).outcome).toBe("paid");
  expect(parseFineStatus(t(locale, "fineForwarded")).outcome).toBe("forwarded");
  expect(parseFineStatus(t(locale, "fineAppealed")).outcome).toBe("appealed");
  expect(parseFineStatus(t(locale, "fineStReceived")).outcome).toBe("received");
}

expect(parseOccurredTime(new Date(Date.UTC(1899, 11, 30, 13, 48)))).toEqual({ time: "13:48", note: null });
expect(parseOccurredTime("13:22-13:30")).toEqual({ time: "13:22", note: null });
expect(parseOccurredTime("9:37").time).toBe("09:37");
expect(parseOccurredTime("9 Tag")).toEqual({ time: "00:00", note: "9 Tag" });
expect(parseOccurredTime("")).toEqual({ time: "00:00", note: null });

expect(parseFineDate("08..11.2021")).toBe("2021-11-08");
expect(parseFineDate(" 29.11.2021 ")).toBe("2021-11-29");
expect(parseFineDate("15.02.2022`")).toBe("2022-02-15");
expect(parseFineDate(new Date(Date.UTC(2024, 1, 27)))).toBe("2024-02-27");
expect(parseFineDate("")).toBeNull();

expect(parseFineAmount("40,00  €")).toEqual({ amount: 40, note: null });
expect(parseFineAmount("25,00 Eur").amount).toBe(25);
expect(parseFineAmount("23.5").amount).toBe(23.5);
expect(parseFineAmount(15).amount).toBe(15);
expect(parseFineAmount("Fragebogen")).toEqual({ amount: null, note: null });
expect(parseFineAmount("?")).toEqual({ amount: null, note: null });
expect(parseFineAmount("Ungultige Kennzeichen")).toEqual({ amount: null, note: "Ungultige Kennzeichen" });

expect(plateKey("kW BL  420")).toBe("KWBL420");
expect(plateKey("KW-BL 53e")).toBe("KWBL53E");
expect(plateKey("LDS BL 15E")).toBe(plateKey("LDS-BL 15 E"));

expect(driverNameKeys("Deutzer R.")).toContain("DEUTZER|R");
expect(driverNameKeys("Coban Ionel")).toEqual(expect.arrayContaining(driverNameKeys("Ionel Coban")));
expect(driverNameKeys("Dinu-Razvan G.")).toContain("RAZVAN|G");
expect(driverNameKeys("Müller A.")).toContain("MULLER|A");
expect(employeeNameKeys("Rudolf", "Deutzer", "Rudolf Deutzer")).toContain("DEUTZER|R");
expect(employeeNameKeys("Georgian", "Dinu-Razvan", "Georgian Dinu-Razvan")).toContain("RAZVAN|G");

expect(stripLegalForm("BRO LOGISTIK GmbH")).toBe("BRO LOGISTIK");
expect(stripLegalForm("Sigma Logistik UG (haftungsbeschränkt)")).toBe("Sigma Logistik");
```

- [ ] **Step 2: Запустить, убедиться, что падает**

Run: `npx vitest run src/lib/import/fines-parse.test.ts`
Expected: FAIL — модуль не найден.

- [ ] **Step 3: Реализовать `fines-parse.ts`** с сигнатурами из Interfaces. Правила распознавания — таблицы § 6.0 и § 6.3 спека; порядок `kind`/`secondaryKind` — по позиции первого совпадения в тексте; подписи статусов нашего шаблона — пройти `LOCALES` и сравнить нормализованный текст с `t(locale, key)` для четырёх ключей (пятый, `fineTplPaidByDriver`, добавить в сравнение после Task 4 — отдельный шаг там). Дата в тексте статуса — `/am\s+(\d{1,2}\.\d{1,2}\.(\d{2}|\d{4}))/`, двузначный год → `20YY`.

- [ ] **Step 4: Запустить, убедиться, что проходит**

Run: `npx vitest run src/lib/import/fines-parse.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/import/fines-parse.ts src/lib/import/fines-parse.test.ts
git commit -m "feat(import): чистый разбор значений листа штрафов — вид, статус, время, дата, сумма, номер, имя"
```

---

### Task 3: Правила статуса, корзин, сроков и статистики

**Files:**
- Modify: `src/lib/incidents/fine-status.ts`, `src/lib/incidents/fine-deadlines.ts`, `src/lib/incidents/by-driver.ts`, `src/lib/incidents/fine-labels.ts`
- Test: `src/lib/incidents/fine-status.test.ts`, `fine-deadlines.test.ts`, `by-driver.test.ts`

**Interfaces:**
- Produces:
  - `FineStatusInput` получает `driver_name: string` (обязательное поле); `fineStatus` → `driver_known`, если `driver_id` или `driver_name.trim()`; `fineBucket` → `needs_driver`, только если нет ни `driver_id`, ни `driver_name`, ни `driver_unresolved`.
  - `export function fineNeedsAmount(f: FineStatusInput & { amount: number | null }): boolean` — `true`, когда `fineBucket(f) === "to_pay"` и `amount == null`.
  - `fineDeadlines`: срок `payment` гасится также `forwarded_on`.
  - `export const PAYMENT_DUE_VERWARNUNG_DAYS = 7`, `PAYMENT_DUE_BESCHEID_DAYS = 28`, `VERWARNUNG_MAX_AMOUNT = 55`; `export function suggestPaymentDue(receivedOn: string | null, amount: number | null): string | null`.
  - `FineForStats` получает `driver_name: string`; `DriverFineStats` получает `driverName: string | null` (текстовый водитель без `driverId`); ключ группы — `driver_id ?? normRef(driver_name) ?? ""`; `byKind` считает и `secondary_kind` (`FineForStats.secondary_kind: FineKind | null`).
  - `FINE_STATUS_KEY.forwarded` и `FINE_BUCKET_KEY.awaiting_authority` — ключи прежние, тексты меняются в Task 9.

- [ ] **Step 1: Дописать падающие тесты**

```ts
// fine-status.test.ts
const base = { voided_at: null, paid_on: null, appealed_on: null, forwarded_on: null, driver_id: null, driver_source: null, driver_unresolved: false, driver_name: "" };
expect(fineStatus({ ...base, driver_name: "Deutzer R." })).toBe("driver_known");
expect(fineBucket({ ...base, driver_name: "Deutzer R." })).toBe("to_pay");
expect(fineBucket({ ...base })).toBe("needs_driver");
expect(fineNeedsAmount({ ...base, driver_name: "X", amount: null })).toBe(true);
expect(fineNeedsAmount({ ...base, driver_name: "X", forwarded_on: "2026-01-01", amount: null })).toBe(false);
expect(fineNeedsAmount({ ...base, amount: null })).toBe(false); // «нужен водитель», не «нужна сумма»
// fine-deadlines.test.ts
expect(fineDeadlines({ hearing_due_on: null, payment_due_on: "2026-01-10", forwarded_on: "2026-01-02", paid_on: null, appealed_on: null, voided_at: null }, "2026-01-20")).toEqual([]);
expect(suggestPaymentDue("2026-03-01", 35)).toBe("2026-03-08");
expect(suggestPaymentDue("2026-03-01", 55)).toBe("2026-03-08");
expect(suggestPaymentDue("2026-03-01", 60)).toBe("2026-03-29");
expect(suggestPaymentDue("2026-03-01", null)).toBe("2026-03-29");
expect(suggestPaymentDue(null, 35)).toBeNull();
// by-driver.test.ts
const rows = [fine({ driver_id: null, driver_name: "Deutzer R.", amount: 40 }), fine({ driver_id: null, driver_name: "deutzer r.", amount: 15 }), fine({ driver_id: null, driver_name: "", amount: 10 })];
const stats = fineStatsByDriver(rows, from, to, tz);
expect(stats.find((s) => s.driverName === "Deutzer R.")).toMatchObject({ driverId: null, count: 2, amount: 55 });
expect(stats.find((s) => !s.driverId && !s.driverName)).toMatchObject({ count: 1 });
expect(fineStatsByDriver([fine({ kind: "speed", secondary_kind: "phone" })], from, to, tz)[0].byKind).toMatchObject({ speed: 1, phone: 1 });
```

- [ ] **Step 2: Запустить — должны падать на типах/значениях**

Run: `npx vitest run src/lib/incidents`
Expected: FAIL.

- [ ] **Step 3: Реализовать** по Interfaces. В `by-driver.ts` имя группы текстового водителя — первое встреченное написание (`driverName`), ключ — `normRef`.

- [ ] **Step 4: Прогнать тесты**

Run: `npx vitest run src/lib/incidents`
Expected: PASS. Остальные тесты проекта, где строится `FineStatusInput` без `driver_name` (`fines-block.test.ts`, `reminders`), починить добавлением `driver_name: ""` — найти через `npx tsc --noEmit`.

- [ ] **Step 5: Commit**

```bash
git add src/lib/incidents src/lib/reminders
git commit -m "feat(fines): текстовый водитель считается названным, «нужна сумма» по корзине «к оплате», срок оплаты по закону, переотправка гасит оплату"
```

---

### Task 4: Лист «Bußgelder» в шаблоне: схема, разбор, выдача файла

**Files:**
- Modify: `src/lib/import/template-schema.ts` (`TemplateSheetKey`, `TEMPLATE_SHEETS`), `src/lib/import/schema.ts` (`IMPORT_SECTIONS`, `AnalyzeResult`, `ImportPayload`, новый `FineCandidate`), `src/lib/import/template-parse.ts` (`emptyResult`, ветка push), `src/lib/import/template-access.ts` (`allowedImportSections`), `src/app/api/import/template/route.ts` (`SHEET_FILE_WORD`), `src/lib/import/export-rows.ts` (лист без строк), `src/lib/import/completeness.ts` (`markMissing` — для `fines` ничего не помечать), `src/lib/import/duplicates.ts` (`markDuplicates` — `fines` пропускать: дубли решает план Task 5)
- Test: `src/lib/import/template-parse.test.ts`, `template-schema.test.ts`, `template-access.test.ts`

**Interfaces:**
- Produces:
  - `TemplateSheetKey` += `"fines"`; `ImportSection` += `"fines"`; лист `{ key: "fines", titleKey: "finesTplSheet", columns: FINE_COLUMNS }`, колонки с ключами `occurred_on` (date, required), `occurred_time` (text), `case_number` (text), `violation` (text), `location` (text), `plate` (text, `suggest: "plates"`), `driver` (text, `suggest: "drivers"`), `amount` (text), `status` (text), `status_on` (date), `note` (text); `labelKey` колонок — немецкая подпись должна совпадать с заголовком таблицы фирм буква в букву: `occurred_on` → существующий ключ со значением DE «Datum» (найти `grep -n ': "Datum",' src/lib/i18n/messages.ts`; нет — новый `finesTplDate`); `occurred_time` → ключ со значением «Uhrzeit» (нет — новый `finesTplTime`); `case_number` → `fineCaseNumber` («Aktenzeichen»); `violation` → новый `finesTplViolation` («Verstoßart»); `location` → новый `finesTplLocation` («Ort»); `plate` → ключ со значением «Kennzeichen» (нет — новый `finesTplPlate`); `driver` → `driver` («Fahrer»); `amount` → новый `finesTplAmount` («Bußgeld»); `status` → новый `finesTplStatus` («Status»); `status_on` → новый `finesTplStatusOn` («Versand Datum»); `note` → `note` («Notiz»). Существующий ключ берётся только если его DE-значение равно нужному слову целиком.
  - `legacyLabels` у `violation`: `["Verstößart", "Verstoss", "Verstoßart"]`; у `plate`: `["Kennz."]`; у `driver`: `["Fahrer/in"]`; у `status_on`: `["Datum Status", "Versanddatum"]`.
  - `export type FineCandidate = Dup & { occurred_on?: string; occurred_time?: string; case_number?: string; violation?: string; location?: string; plate?: string; driver?: string; amount?: string | number; status?: string; status_on?: string; note?: string; plan?: FinePlanNote }` (`FinePlanNote` определяется в Task 5; здесь объявить как `import type { FinePlanNote } from "./fines-rows"` — файл создаётся в Task 5, поэтому в этой задаче объявить `plan?: unknown` и заменить в Task 5).
  - `AnalyzeResult.fines: FineCandidate[]`, `ImportPayload.fines?: FineCandidate[]`.
  - `allowedImportSections` добавляет `"fines"` при `canEditModule(session, "incidents")`.
  - Для `type: "text"` колонки `amount` разбор `coerceCell` оставляет строку/число как есть (сумму разбирает Task 5).
- Новые i18n-ключи (DE / RU / RO / EN / TR / PL — DE точно как в таблице фирм): `finesTplSheet` «Bußgelder», `finesTplViolation` «Verstoßart», `finesTplLocation` «Ort», `finesTplAmount` «Bußgeld», `finesTplStatus` «Status», `finesTplStatusOn` «Versand Datum», `finesTplTime` «Uhrzeit» (если нет готового), `fineTplPaidByDriver` «Vom Fahrer bezahlt» / «Оплачен водителем» / «Plătit de șofer» / «Paid by driver» / «Sürücü ödedi» / «Zapłacone przez kierowcę», `importSecFines` «Bußgelder» (заголовок раздела в мастере).

- [ ] **Step 1: Добавить i18n-ключи** через `npm run i18n:add -- …` для каждого ключа из списка (переводы для RO/TR/PL — по глоссарию, тон «ты»).

- [ ] **Step 2: Написать падающие тесты**

```ts
// template-schema.test.ts
it("лист штрафов: ровно одна обязательная колонка — дата", () => {
  const sheet = TEMPLATE_SHEETS.find((s) => s.key === "fines")!;
  expect(sheet.columns.filter((c) => c.required).map((c) => c.key)).toEqual(["occurred_on"]);
  expect(sheet.columns.every((c) => c.type !== "enum")).toBe(true);
});
// template-parse.test.ts — по образцу существующего round-trip: построить книгу
// buildTemplateWorkbook("de", {}, ["fines"], { fines: [{ occurred_on: "03.11.2021", occurred_time: "9:37", case_number: "TH9913-014828-21/8", violation: "Geschwindigkeitsüberschreitung", location: "Jena BAB 4", plate: "M VV 5821", driver: "Ionel Coban", amount: "25,00 Eur", status: "Bezahlt", status_on: "" }] })
// и разобрать parseTemplateWorkbook → result.fines[0] содержит те же строки, occurred_on === "2021-11-03"; строка без occurred_on даёт issue { sheet: "fines", reason: "required", column: "occurred_on" }.
// template-access.test.ts
expect(allowedImportSections(sessionWith({ incidents: "edit" }))).toContain("fines");
expect(allowedImportSections(sessionWith({ incidents: "view" }))).not.toContain("fines");
```

- [ ] **Step 3: Запустить — падает**

Run: `npx vitest run src/lib/import/template-schema.test.ts src/lib/import/template-parse.test.ts src/lib/import/template-access.test.ts`
Expected: FAIL.

- [ ] **Step 4: Реализовать** по Interfaces. В `template-parse.ts`: ветка `else if (sheet.key === "fines") result.fines.push(candidate)`; проверка `looksWrong` для `fines` пропускается (как для inventory). В `template-file.ts` проверить, что `chained` и подсказки `plates`/`drivers` уже поддерживают новый лист (списки `suggestionsFor` в `template/route.ts` строят `plates` и `drivers` — включить и **архивные** машины и сотрудников для листа `fines`: отдельный параметр не вводить, просто читать с архивными, если `sheets.includes("fines")`). В `export-rows.ts` для `fines` вернуть `[]`. В `markDuplicates`/`markMissing` — `fines` без изменений.

- [ ] **Step 5: Дополнить `parseFineStatus`** (Task 2) сравнением с `t(locale, "fineTplPaidByDriver")` → `paid_by_driver`; добавить в тест Task 2 строку на этот ключ.

- [ ] **Step 6: Прогнать тесты и паритет**

Run: `npm run test:run`
Expected: PASS (включая `messages.test.ts`, `keys-exist.test.ts`, `glossary.test.ts`).

- [ ] **Step 7: Commit**

```bash
git add src/lib/import src/lib/i18n/messages.ts src/app/api/import/template/route.ts
git commit -m "feat(import): лист «Bußgelder» в шаблоне — колонки как у фирм, без списков, по праву «ДТП и штрафы»"
```

---

### Task 5: План строки штрафа (чистая логика) и контекст из базы

**Files:**
- Create: `src/lib/import/fines-rows.ts`, `src/lib/import/fines-server.ts`
- Test: `src/lib/import/fines-rows.test.ts`

**Interfaces:**
- Consumes: Task 2 (`fines-parse.ts`), Task 3 (`FineStatusInput`), `readAll`, `incidentsLookup` (служебный клиент; расширить `IncidentVehicle` полем `is_archived` — уже есть; `IncidentPerson` — добавить `first_name: string; last_name: string` в select `employees`), `employment_periods` (select `employee_id, starts_on, ends_on` по `organization_id`).
- Produces:
  - `export interface FineRowContext { orgNames: string[]; vehicles: { id: string; plate_number: string }[]; people: { id: string; first_name: string; last_name: string; full_name: string; archived_at: string | null }[]; periods: Map<string, { starts_on: string; ends_on: string | null }[]>; existingCaseKeys: Set<string>; existingFallbackKeys: Set<string>; importDay: string; tz: string; locale: Locale }`
  - `export type FinePlanNote = { action: "create" | "skip"; code?: "no_date" | "plate_required" | "duplicate" | "merged_away"; warnings: string[]; vehicle: "linked" | "text" | "ambiguous"; driver: "linked" | "text" | "ambiguous" | "later_hire" | "company" | "none"; mergedFrom?: number; amountMissing: boolean }` — коды предупреждений: `"status_unknown" | "violation_unknown" | "amount_text" | "time_text" | "date_before_offence" | "date_in_future" | "paid_without_amount" | "estimated_date"`.
  - `export interface FineInsert { organization_id: string; vehicle_id: string | null; plate_text: string; occurred_at: string; kind: FineKind; secondary_kind: FineKind | null; speed_excess_kmh: number | null; amount: number | null; location: string; case_number: string; driver_id: string | null; driver_source: "manual" | null; driver_unresolved: boolean; driver_name: string; forwarded_on: string | null; paid_on: string | null; appealed_on: string | null; charged_to_driver: boolean; charged_amount: number | null; estimated_dates: FineStatusDateField[]; note: string; import_run_id: string | null; created_by: string | null }`
  - `export type FineRowResult = { note: FinePlanNote; insert: FineInsert | null; sourceRows: number[] }`
  - `export function planFineRows(rows: FineCandidate[], ctx: FineRowContext): FineRowResult[]` — длина результата равна длине входа; слитые строки получают `action: "skip", code: "merged_away"`, строка-получатель — `mergedFrom: N`.
  - `export function planNote(r: FineRowResult): FinePlanNote`
  - `export async function loadFinesContext(supabase: Db, session: OrgSessionContext): Promise<FineRowContext>` в `fines-server.ts` (существующие ключи дел — `normRef(case_number)` всех не-voided штрафов организации через `readAll`; запасные ключи — `${occurredDay}|${plateKey}|${amount ?? ""}`).
- Правила (из спека): § 6.0–6.4, решения 10–12, прогулка п. 5–7, 9–10. `occurred_at` = `momentToUtcIso(`${occurred_on}T${time}`, tz)`. Пометки в `note` — на немецком, как в спеке («Verstoßart in Tabelle: …», «Status in Tabelle: …», «Datum in Tabelle: …», «Frühere Zustellungen: …»), через `\n` после пользовательской заметки.

- [ ] **Step 1: Написать падающие тесты** (контекст строится вручную; `tz: "Europe/Berlin"`, `importDay: "2026-10-26"`):

```ts
it("машина из парка по любому написанию номера", …) // plate "kW BL  420" → vehicle linked
it("номер у двух машин — текст и ambiguous", …)
it("имя «Deutzer R.» привязывает единственного сотрудника в периоде работы", …) // driver linked, driver_source manual, driver_name сохранён
it("сотрудник принят позже нарушения — текст и later_hire", …)
it("три брата Curarari A. — ambiguous", …)
it("название фирмы в колонке водителя — driver_unresolved", …) // orgNames ["BRO LOGISTIK GmbH"], driver "BRO LOGISTIK GmbH" и "Sigma" при orgNames ["Sigma Logistik GmbH"]
it("Versandt с датой → forwarded_on точный", …)
it("Versandt без даты → forwarded_on = importDay и estimated_dates", …)
it("Bezahlt с Versand Datum → paid_on и estimated_dates", …)
it("Bezahlt am 11.07.2022 → paid_on точный", …)
it("Bezahlt при сумме «?» → paid_on не ставится, предупреждение paid_without_amount, note содержит «Status in Tabelle: Bezahlt»", …)
it("Bezahlt Privat с суммой → charged_to_driver и charged_amount = amount", …)
it("дата отправки раньше нарушения → отброшена в note, estimated", …)
it("строка без даты → skip no_date", …)
it("строка без номера машины → skip plate_required", …)   // Review Focus 4
it("повтор дела с одной машиной сливается: последняя строка побеждает, прежние даты в note, mergedFrom=3", …)
it("повтор дела с разными машинами остаётся двумя строками", …)
it("дело уже есть в базе → duplicate (skip по умолчанию)", …)
it("пустой номер дела: дубль по дню+номеру+сумме", …)
it("вид «u elektronischer Geraet» → secondary_kind phone, note с исходным текстом", …)
it("amountMissing только для корзины «к оплате»", …) // received с водителем и без суммы → true; forwarded без суммы → false
```

- [ ] **Step 2: Запустить — падает**

Run: `npx vitest run src/lib/import/fines-rows.test.ts`
Expected: FAIL.

- [ ] **Step 3: Реализовать `fines-rows.ts` и `fines-server.ts`**; заменить `plan?: unknown` в `FineCandidate` (Task 4) на `plan?: FinePlanNote`.

- [ ] **Step 4: Прогнать**

Run: `npx vitest run src/lib/import && npx tsc --noEmit`
Expected: PASS; tsc без новых ошибок.

- [ ] **Step 5: Commit**

```bash
git add src/lib/import/fines-rows.ts src/lib/import/fines-rows.test.ts src/lib/import/fines-server.ts src/lib/import/schema.ts src/lib/incidents/lookup-server.ts
git commit -m "feat(import): план строки штрафа — привязка машин и людей, статусы в даты, слияние повторов, дубли"
```

---

### Task 6: Предпросмотр, запись, архив и откат

**Files:**
- Modify: `src/lib/import/run-sheet.ts` (`RUN_SECTION_MODULE` += `fines: "incidents"`, `ORDER`), `src/app/api/import/analyze/route.ts` (гард, `present`, план для `fines`), `src/lib/actions/import.ts` (`importFinesSection`, вызов в `importAll`), `src/lib/import/archive-writer.ts` (`TrackedTable` += `"fines"`), `src/lib/actions/import-archive.ts` (`MODULE_BY_TABLE` += `fines: "incidents"`; в откате — один вызов `supabase.rpc("import_rollback_fines", { p_run_id })` вместо построчного архива для `table === "fines"`, числа в результат), `src/lib/import/rollback.ts` (строки `fines` в `plan.archive`)
- Test: `src/lib/import/run-sheet.test.ts`, `src/lib/actions/import.guard.test.ts`, `src/lib/actions/import-archive` тест отката (найти существующий по `rollbackImport`)

**Interfaces:**
- Consumes: Task 5 (`planFineRows`, `loadFinesContext`, `FineRowResult`), `snapshotCreated(supabase, runId, orgId, "fines", id, seq)`.
- Produces: `async function importFinesSection(supabase: Db, session: OrgSessionContext, rows: FineCandidate[], archive: { runId: string | null | undefined; seq: () => number }): Promise<SectionSummary>` — план пересчитывается на сервере (как у инвентаря), строки `action: "create"` вставляются **по одной** (`insert(row).select("id")`; разнородные строки пачкой — грабли NULL), `skipped` считает `skip`, `errors` — текст ошибки вставки с подписью строки «№ дела · номер · дата»; после записи `revalidatePath("/incidents/fines")`, `/incidents/fines/by-driver`, `/fleet/<vehicle_id>` и `/employees/<driver_id>` по привязанным.
- `importAll`: `summary.fines = canEditModule(session, "incidents") ? await importFinesSection(...) : denied(rows)`; раздел без архива не импортируем (как inventory: `import_archive_failed`).
- Роут `analyze`: гард пускает и `canEditModule(session, "incidents")`; после разметки — `if (result.fines.length && canEditModule(session, "incidents")) { plan = planFineRows(result.fines, await loadFinesContext(supabase, session)); result.fines = result.fines.map((row, i) => ({ ...row, plan: planNote(plan[i]) })) }`; `present` включает `"fines"`; без `runId` при непустых `fines` — `import_archive_failed`.

- [ ] **Step 1: Дописать падающие тесты**

```ts
// run-sheet.test.ts
expect(runSheetFor(["fines"], (m) => m === "incidents")).toEqual({ sheet: "fines", storeFile: true });
expect(runSheetFor(["employees", "fines"], (m) => m === "incidents")).toEqual({ sheet: "fines", storeFile: false });
expect(runMatchesPayload("mixed_fines_vehicles", ["fines"])).toBe(true);
// import.guard.test.ts — по образцу существующих: importAll с payload.fines под сессией без incidents → summary.fines.errors содержит код отказа, база не тронута
```

- [ ] **Step 2: Запустить — падает**

Run: `npx vitest run src/lib/import/run-sheet.test.ts src/lib/actions/import.guard.test.ts`
Expected: FAIL.

- [ ] **Step 3: Реализовать** по Interfaces. В откате (`rollbackImport`): строки снимков с `table === "fines"` не архивировать поимённо; если они есть — один `rpc("import_rollback_fines", { p_run_id: runId })`, результат `{ deleted, voided }` прибавить к `archived` и вернуть в `RollbackResult` отдельными полями `finesDeleted`, `finesVoided` (тип расширить); `previewRollback` считает строки `fines` в `archive`.

- [ ] **Step 4: Прогнать**

Run: `npm run test:run && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/import src/lib/actions/import.ts src/lib/actions/import-archive.ts src/app/api/import/analyze/route.ts
git commit -m "feat(import): раздел «Bußgelder» в предпросмотре и записи, снимки и откат через import_rollback_fines"
```

---

### Task 7: Мастер импорта — строки, пометки, сводка

**Files:**
- Modify: `src/components/import/import-wizard.tsx` (`SECTION_ICON.fines = "alert"` или ближайшая иконка из `AppIconName`, `SECTION_TITLE_KEY.fines = "importSecFines"`, `rowText` для `fines`, пометки плана, сводка, исключение по умолчанию для `plan.action === "skip"`), `src/app/(app)/import/page.tsx` при необходимости
- Test: визуальная проверка (Playwright) + `npm run test:run`

**Interfaces:**
- Consumes: `FinePlanNote` (Task 5), `FineCandidate`.
- Produces: в строке штрафа: дата · номер (с пометкой «нет в парке» при `vehicle: "text"`, «несколько машин» при `ambiguous`) · водитель (пометки «нет в списке» / «принят позже нарушения» / «несколько похожих» / «платит фирма») · вид · сумма или «нужна сумма» при `amountMissing`; бейдж «объединено из N»; `code` → красная строка (`no_date` → «нет даты», `plate_required` → «нет номера машины», `duplicate` → «уже есть», `merged_away` → «объединено со строкой выше»); `warnings` → жёлтые строки. Над списком раздела — сводка: всего / к машинам / к сотрудникам / без суммы / дубли / объединено / без даты.
- Новые i18n-ключи: `finesImpVehicleText` «Nicht im Fuhrpark», `finesImpVehicleAmbiguous` «Kennzeichen bei mehreren Fahrzeugen», `finesImpDriverText` «Nicht in der Mitarbeiterliste», `finesImpDriverLater` «Mitarbeiter später eingestellt», `finesImpDriverAmbiguous` «Mehrere ähnliche Mitarbeiter», `finesImpDriverCompany` «Fahrer nicht feststellbar — Firma zahlt», `finesImpMerged` «Zusammengeführt aus {n}», `finesImpNoDate` «Kein Datum — Zeile wird übersprungen», `finesImpPlateRequired` «Kein Kennzeichen — Zeile wird übersprungen», `finesImpDuplicate` «Bereits vorhanden», `finesImpMergedAway` «In der Zeile oben zusammengeführt», `finesImpWarnStatusUnknown`, `finesImpWarnViolationUnknown`, `finesImpWarnAmountText`, `finesImpWarnTimeText`, `finesImpWarnDateBefore`, `finesImpWarnDateFuture`, `finesImpWarnPaidNoAmount` «Bezahlt ohne Betrag — bleibt offen», `finesImpWarnEstimated` «Datum = Importdatum (geschätzt)», `finesImpSummary` «{total} Zeilen · {vehicles} Fahrzeuge zugeordnet · {drivers} Fahrer zugeordnet · {noAmount} ohne Betrag · {dups} Dubletten · {merged} zusammengeführt · {noDate} ohne Datum», `fineNeedsAmount` «Betrag fehlt».

- [ ] **Step 1: Добавить i18n-ключи** (`npm run i18n:add`, 6 локалей).

- [ ] **Step 2: Реализовать** разметку по Interfaces; исключённые по умолчанию — `plan.action === "skip"` (чекбокс disabled, как у inventory `error`).

- [ ] **Step 3: Проверить глазами** — собрать xlsx-фикстуру из 12 строк с реальными написаниями (без настоящих фамилий — `scripts/`-файл не коммитить, положить в scratchpad), загрузить под `sergiu@kepwise.local` (право `incidents: edit`) на `http://localhost:3000/import`, убедиться, что пометки и сводка видны и читаемы на ширине телефона; скриншот в scratchpad, затем удалить `.playwright-mcp/`.

- [ ] **Step 4: Прогнать**

Run: `npm run test:run && npx eslint src/components/import/import-wizard.tsx`
Expected: PASS, lint чистый.

- [ ] **Step 5: Commit**

```bash
git add src/components/import/import-wizard.tsx src/lib/i18n/messages.ts
git commit -m "feat(import): предпросмотр штрафов — к чему привязалось, что объединено, что без суммы"
```

---

### Task 8: Server actions штрафа под новую схему

**Files:**
- Modify: `src/lib/actions/fines.ts` (`fineFields`, `createFine`, `updateFine`, `setFineStatusDate`, `setFineDriver`, `revalidateFine`)
- Test: `src/lib/actions/fines.guard.test.ts`

**Interfaces:**
- Produces:
  - `fineFields` читает `vehicle_id` (может быть пустым), `plate_text`, `driver_name` (только в `createFine`), `location`, `speed_excess_kmh` (целое > 0 или null), `secondary_kind` (из `KINDS` или null; равен `kind` → `ActionError("secondary_kind_same")`); отказ `vehicle_or_plate_required`, если нет ни того, ни другого; `assertOwnVehicle` только при заданной машине.
  - `updateFine`: замок `vehicle_locked` действует, только если `before.import_run_id` пуст **и** `before.vehicle_id` не пуст **и** меняется на другую машину; привязка к пустому `vehicle_id` всегда разрешена; `driver_name` правкой не трогается.
  - `setFineStatusDate(id, "paid_on", date)` с `date != null` при `amount == null` → `ActionError("amount_required_to_pay")`; при любом изменении даты из `estimated_dates` убирается имя поля (`update({ [field]: date, estimated_dates: before.estimated_dates.filter((d) => d !== field) })`).
  - `setFineDriver`: при привязке сотрудника `driver_name` сохраняется; `driver_unresolved = true` сбрасывает `driver_id`, `driver_name` остаётся.
  - `revalidateFine(id, vehicleId | null, …)` — `vehicleId` может быть null.

- [ ] **Step 1: Дописать падающие guard-тесты** (по образцу файла, через подменённый клиент):

```ts
it("без машины и без номера по письму — отказ vehicle_or_plate_required", …)
it("номер по письму без машины — сохраняется с vehicle_id null", …)
it("«Оплачен» без суммы — отказ amount_required_to_pay, база не тронута", …)
it("дата исхода снимает своё имя из estimated_dates", …)
it("перенесённый штраф (import_run_id) с forwarded_on — машину менять можно", …)
it("ручной штраф с forwarded_on — смена машины по-прежнему vehicle_locked", …)
it("второе нарушение равно первому — отказ secondary_kind_same", …)
```

- [ ] **Step 2: Запустить — падает**

Run: `npx vitest run src/lib/actions/fines.guard.test.ts`
Expected: FAIL.

- [ ] **Step 3: Реализовать** по Interfaces; коды ошибок добавить в словарь `action-errors` (i18n-ключи `err_vehicle_or_plate_required` и т. п. — посмотреть, как названы существующие `vehicle_required`, `vehicle_locked`, и повторить схему) через `npm run i18n:add`.

- [ ] **Step 4: Прогнать**

Run: `npx vitest run src/lib/actions && npx tsc --noEmit`
Expected: PASS; `src/lib/qa/action-error.test.ts` и `delete-result.test.ts` зелёные.

- [ ] **Step 5: Commit**

```bash
git add src/lib/actions/fines.ts src/lib/actions/fines.guard.test.ts src/lib/i18n
git commit -m "feat(fines): штраф без машины в парке, оплата только с суммой, неточные даты снимаются правкой"
```

---

### Task 9: Экраны модуля штрафов и напоминания

**Files:**
- Modify: `src/components/incidents/fine-form.tsx`, `src/app/(app)/incidents/fines/[id]/page.tsx`, `src/app/(app)/incidents/fines/page.tsx`, `src/app/(app)/incidents/fines/by-driver/page.tsx`, `src/lib/incidents/list-scope.ts` (`name` в `ListScope`), `src/lib/reminders/query.ts` (select `plate_text`, заголовок `fleetById.get(vehicle_id) ?? archivedPlates.get(vehicle_id) ?? plate_text`), `src/lib/reminders/fines-block.ts` (без изменений, если заголовок приходит готовым), `src/app/(app)/employees/[id]/page.tsx`, `src/app/(app)/fleet/[id]/page.tsx`, `src/lib/reports/vehicle/collect-server.ts`, `src/lib/reports/employee/collect-server.ts` (компиляция под `vehicle_id: string | null`, добавить `driver_name` в `FineStatusInput`), `src/lib/i18n/messages.ts` (переименование подписей)
- Test: `npm run test:run`, визуальная проверка

**Interfaces:**
- Consumes: Task 3 (`fineNeedsAmount`, `suggestPaymentDue`), Task 8 (поля формы).
- Produces:
  - **Форма**: порядок § 7.1; поле `plate_text` показывается, когда `vehicle_id` пуст (`Input name="plate_text"`); при заведении — поле `driver_name` под `DriverSuggestion`; `secondary_kind` (`Select` с пустым «—» и `FINE_KINDS`), `speed_excess_kmh` (`inputMode="numeric"`, показывается при `kind === "speed" || secondary_kind === "speed"`), `location`; поле `authority` убрано; `payment_due_on` при заведении подставляется `suggestPaymentDue(receivedOn, amount)` до первого ручного касания (`touched` как у `hearing_due_on`), при правке не подставляется.
  - **Карточка**: заголовок `plate ?? fine.plate_text` с пометкой `fineVehicleNotInFleet` при отсутствии `vehicle_id`; водитель — `DriverSuggestion` как сейчас, плюс строка `fine.driver_name` с пометкой `fineDriverNotInList`, когда `driver_id` пуст и имя есть; строки полей: место, второе нарушение, км/ч; у дат исходов из `estimated_dates` — суффикс `fineDateEstimated`; строка `fineImportedLine` при `import_run_id` (дата `created_at`); `StatusDateButtons` получает `amountMissing: boolean` и показывает у «Оплачен» disabled + подсказку `fineAmountRequiredToPay`; `authority` показывается только если непустой (уже так).
  - **Список**: `plate = plateOf.get(vehicle_id) ?? r.plate_text`; водитель — `nameOf.get(driver_id) ?? r.driver_name || …`; вид — `kind` + (`secondary_kind` ? ` + ${…}`); место коротко (`truncate`); вместо суммы — `fineNeedsAmount(r)` ? бейдж `fineNeedsAmount` (`text-warning`) : сумма; третий счётчик `fineNoAmountCount` по `fineNeedsAmount`, ссылка `?amount=missing`, фильтр `amount=missing` сужает `shown`; `ListScope.name: string | null` из `?name=` фильтрует `driver_name` по `normRef`; `COLUMNS` += `plate_text, driver_name, secondary_kind, location, estimated_dates`.
  - **По водителям**: строки с `driverName` (без `driverId`) — в группе `active` с пометкой `fineDriverNotInList`, аватар по имени, ссылка `/incidents/fines?name=<encodeURIComponent(driverName)>&from=&to=`; select += `driver_name, secondary_kind`.
  - **Подписи** (решение 9) — править значения существующих ключей во всех 6 локалях в `messages.ts` напрямую (ключи не меняются): `fineForwarded` → DE «An Fahrer weitergeleitet», RU «Переотправлен водителю»; `fineChipAwaiting` → DE «Weitergeleitet», RU «Переотправлен»; RO/EN/TR/PL — по смыслу.
  - Новые i18n-ключи: `fineVehicleNotInFleet` «Nicht im Fuhrpark», `fineDriverNotInList` «Nicht in der Mitarbeiterliste», `fineDateEstimated` «Datum = Importdatum», `fineImportedLine` «Aus Tabelle übernommen am {date}», `fineAmountRequiredToPay` «Zum Abschließen Betrag eintragen», `fineNoAmountCount` «Ohne Betrag», `finePlateText` «Kennzeichen laut Schreiben», `fineDriverNameText` «Fahrer laut Schreiben», `fineSecondaryKind` «Zweiter Verstoß», `fineSpeedExcess` «Überschreitung, km/h», `fineLocation` «Ort des Verstoßes».

- [ ] **Step 1: Добавить i18n-ключи и поправить подписи** (`npm run i18n:add`; правка значений `fineForwarded`/`fineChipAwaiting` — прямым редактированием 6 мест).

- [ ] **Step 2: Реализовать экраны** по Interfaces; `npx tsc --noEmit` должен стать чистым (все места с `vehicle_id` nullable).

- [ ] **Step 3: Прогнать тесты**

Run: `npm run test:run`
Expected: PASS (`keys-exist`, `messages`, `glossary`, `unbounded-select`, `utc-dates`).

- [ ] **Step 4: Проверить глазами** под `sergiu@kepwise.local` на `http://localhost:3000`: новый штраф без машины (номер текстом) заводится и открывается; кнопка «Оплачен» без суммы недоступна с подсказкой; список показывает «нужна сумма» и счётчик; «по водителям» показывает текстового водителя; подписи «Переотправлен водителю». Ширина телефона — через скриншот страницы списка; артефакты убрать.

- [ ] **Step 5: Commit**

```bash
git add src/components/incidents src/app/\(app\)/incidents src/app/\(app\)/employees src/app/\(app\)/fleet src/lib/incidents/list-scope.ts src/lib/reminders src/lib/reports src/lib/i18n/messages.ts
git commit -m "feat(fines): место, второе нарушение, км/ч, штраф без машины в парке, «нужна сумма», срок оплаты сам"
```

---

### Task 10: Сид, справочник ассистента, сквозные сторожа

**Files:**
- Modify: `scripts/seed-pilot.ts` (блок штрафов ~4288–4660), `src/lib/assistant/app-guide.ts` (разделы «Импорт» и «ДТП и штрафы», строки ~2191–2262), `qa/map.json` (через `npm run qa:map`)
- Test: `npm run test:run`, `npm run qa:map`, `npm run qa:routes`

**Interfaces:**
- Consumes: всё выше.
- Produces: в сиде пилота четыре дополнительных штрафа: без машины в парке (`vehicle_id: null, plate_text: "B KW 9999"`), без суммы в корзине «к оплате» (водитель текстом «Popescu A.»), с `secondary_kind: "phone"` и `speed_excess_kmh: 21`, с `estimated_dates: ["forwarded_on"]`; строка лога `Inserted … fines` обновлена.

- [ ] **Step 1: Дописать сид** и прогнать: `npm run seed` (без `db:reset`, повтор сида безопасен — проверить по заголовку скрипта; если нет — предупредить владельца и сделать `db:reset`).

- [ ] **Step 2: Обновить `app-guide.ts`**: лист «Bußgelder» в разделе импорта (копируют колонки своей таблицы как есть; что привязывается, что остаётся текстом; дубли и объединение; откат удаляет нетронутые, остальное помечает ошибочным); в разделе штрафов — штраф без машины в парке и «Привязать» через правку, водитель текстом, «нужна сумма» и запрет оплаты без суммы, срок оплаты сам (7 дней до 55 €, 28 дней выше), второе нарушение и км/ч, «переотправлен водителю» гасит сроки, пометка «дата = дата импорта». Перечитать соседние абзацы про статусы и заменить «передан в ведомство» на «переотправлен водителю».

- [ ] **Step 3: Прогнать сторожей**

Run: `npm run qa:map && npm run test:run && npm run qa:routes && npx tsc --noEmit && npx eslint src --max-warnings 0`
Expected: всё зелёное; `app-guide.test.ts` не требует новых экранов (новых маршрутов нет).

- [ ] **Step 4: Commit**

```bash
git add scripts/seed-pilot.ts src/lib/assistant/app-guide.ts qa/map.json
git commit -m "chore(fines): сид с перенесёнными штрафами, справочник ассистента про импорт штрафов"
```

---

### Task 11: Сквозная проверка на файлах фирм (без коммита данных)

**Files:**
- Scratchpad только; файлы фирм `Verkehrsverstöße BRO.xlsx`, `Verkehrsverstöße Sigma.xlsx` в корне репозитория **не коммитить** (добавить оба имени в `.git/info/exclude`).

- [ ] **Step 1: Собрать файл шаблона из таблицы BRO**: скачать шаблон `GET /api/import/template?sheet=fines` под `sergiu@kepwise.local`, скриптом в scratchpad перенести 10 колонок BRO (одиннадцатая без заголовка → `status_on`) под наши заголовки, сохранить в scratchpad.

- [ ] **Step 2: Загрузить через `/import`**, записать числа сводки (всего / к машинам / к сотрудникам / без суммы / дубли / объединено / без даты) и сверить с ожиданием из спека § 3: отброшено без даты — 2; объединено — ≈6 строк в ≈3 группы; ни одной строки с `code` кроме `no_date` / `duplicate` / `merged_away` / `plate_required` (1).

- [ ] **Step 3: Записать, открыть список**: чипы складываются в общее число; счётчик «без суммы» ≪ 100 (только «к оплате»); карточка перенесённого штрафа показывает «нет в парке», «дата = дата импорта»; «по водителям» — текстовые водители.

- [ ] **Step 4: Откатить загрузку** в архиве импорта: диалог показывает «удалено N · помечено 0», список пуст от перенесённых.

- [ ] **Step 5: Повторить Steps 1–2 для Sigma** (только предпросмотр, без записи) — проверка статусов «Anwalt», «Privat Bezahlt am 08.02.22», «Ungultige Kennzeichen».

- [ ] **Step 6: Итог владельцу** одной строкой: что сделано, миграция 275 ждёт применения в облаке (отдать полным текстом + `npm run qa:cloud`), заметка «Что нового» — при выпуске (скилл `whats-new`).
