# Раздел «Отчёты» и досье машины — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Раздел «Отчёты» в «Инструментах» и досье машины (PDF с сервера или Excel) на общем конструкторе отчётов, плюс починка истории закреплений водителей.

**Architecture:** Параметры → сборщик данных сервисным ключом после гарда (строго по разрешённым локациям) → чистый `ReportDocument` → два рендерера (`@react-pdf/renderer`, `exceljs`). Пять существующих выгрузок получают выбор читателя: право модуля — обычный клиент, только право «Отчёты» — сервисный ключ. Каждая выгрузка пишется в `audit_log` сервисным ключом, fail-closed.

**Tech Stack:** Next.js 16.2 (App Router, route handlers, Node runtime), React 19.2, Supabase (Postgres + Storage), `@react-pdf/renderer`, `exceljs` 4.4, `sharp` 0.34, Vitest.

**Spec:** `docs/superpowers/specs/2026-09-15-reports-hub-vehicle-dossier-design.md` — читать целиком перед любой задачей.

## Global Constraints

- Прочитать `AGENTS.md` целиком: мультиарендность, `ActionError` вместо `throw new Error` в server actions, `todayIn(tz)` вместо `toISOString().slice(0,10)`, `readAll` для растущих таблиц, `.select("id")` у записей, где важен результат, `homePath` вместо `redirect("/fleet")`.
- Next.js в проекте новее обучения: перед route handler / page читать `node_modules/next/dist/docs/`.
- i18n: каждый новый ключ во все 6 локалей сразу — `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`. Тон «ты». Термины — `docs/i18n-glossary.md` (Fahrzeugakte, Abfahrtkontrolle, HU, Zulassung). В плане у ключей даны `de` и `ru`; `ro/en/tr/pl` переводит исполнитель в том же смысле.
- Даты и числа в документе — в языке документа через `intlLocale(locale)` из `src/lib/i18n/datetime.ts` (`en` → `en-GB`).
- Миграции: только новым файлом по скиллу `new-migration`; применённые не редактируются (хук). Следующий номер — **150**. В облако миграцию применяет владелец до пуша зависимого кода.
- Сервисный ключ (`createAdminClient()` из `src/lib/supabase/admin.ts`) — только после гарда, и каждый запрос фильтруется по разрешённым `organization_id` (§ 8 спека).
- Больничные: по праву «Отчёты» — входят; провайдеру (`session.isPlatformAdmin`) — никогда.
- Коммиты — conventional, в конце строка `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`. Не пушить (push в main = прод).
- После каждой задачи: `npx vitest run <свои тесты>` и `npx tsc --noEmit`. Перед задачей 14 — полный `npm run test:run`, `npm run lint`, `npm run build`.

## Карта файлов

| Файл | Ответственность |
|---|---|
| `supabase/migrations/20260916100000_150_assignment_history.sql` | закрытие закреплений в функциях переезда, колонка `start_known`, разовая чистка |
| `src/lib/fleet/assignment-server.ts` | `syncVehicleAssignment` (существует) + `openAssignmentStartUnknown` |
| `src/lib/qa/assignment-history.test.ts` | сторож: запись `vehicles.assigned_employee_id` без истории |
| `src/lib/auth/report-access.ts` | `canExportReports`, `allowedReportOrgIds`, `chooseExportReader` |
| `src/lib/reports/audit-server.ts` | `recordReportExport` (сервисный ключ, fail-closed) |
| `src/lib/reports/registry.ts` | строки раздела «Отчёты», `visibleReports` |
| `src/app/(app)/reports/page.tsx` | хаб «Отчёты» |
| `src/lib/reports/document.ts` | типы `ReportDocument` и блоков |
| `src/lib/reports/period.ts` | события / состояния в периоде, подпись периода |
| `src/lib/reports/people.ts` | имена, псевдонимы «Водитель N», удалённые по ст. 17 |
| `src/lib/reports/labels.ts` | enum → существующие i18n-ключи |
| `src/lib/reports/vehicle/params.ts` | разделы досье, разбор параметров из URL |
| `src/lib/reports/vehicle/data.ts` | тип сырых данных досье |
| `src/lib/reports/vehicle/collect-server.ts` | сборщик данных сервисным ключом |
| `src/lib/reports/vehicle/build-*.ts`, `build.ts` | чистые построители разделов и документа |
| `src/lib/reports/vehicle/attachments-server.ts` | эскизы, фото, подписи → `ImageMap` |
| `src/lib/reports/render/fonts.ts`, `fonts/*.ttf` | шрифты PDF |
| `src/lib/reports/render/pdf.tsx`, `xlsx.ts` | рендереры |
| `src/app/api/reports/vehicle-dossier/route.ts` | выгрузка досье |
| `src/app/(app)/reports/vehicle/page.tsx`, `src/components/reports/vehicle-dossier-form.tsx` | экран сборки |

---

### Task 1: Три проверки до кода (spike, gate)

Спек § 5.3. Любая проверка не сошлась — **СТОП**, отчёт владельцу, дальше не идти.

**Files:**
- Modify: `package.json` (зависимости `@react-pdf/renderer`, `sharp`)
- Create: `src/lib/reports/render/fonts/NotoSans-Regular.ttf`, `NotoSans-Bold.ttf` (или Geist TTF — по результату шага 3)
- Create: `src/lib/reports/render/spike.test.ts` (удаляется в задаче 12, заменяется настоящим тестом)
- Create: `docs/superpowers/plans/2026-09-15-reports-spike-results.md`

**Interfaces:**
- Produces: решение по шрифту (имя файлов в `fonts/`), решение «ответ функцией» или «ссылка из Storage» (записано в results.md и используется в задаче 13).

- [ ] **Step 1: Поставить зависимости**

```bash
npm install @react-pdf/renderer sharp@0.34.5
```
Expected: обе в `dependencies` `package.json`, `npm ls react` без конфликтов peer React 19.

- [ ] **Step 2: Тест рендера на Node с кириллицей и диакритикой**

```tsx
// src/lib/reports/render/spike.test.ts
import { describe, expect, it } from "vitest";
import path from "node:path";
import React from "react";
import { Document, Page, Text, Font, renderToBuffer } from "@react-pdf/renderer";

const FONT_DIR = path.join(process.cwd(), "src/lib/reports/render/fonts");

describe("spike: @react-pdf на Node", () => {
  it("рендерит русский, румынский, турецкий, польский и немецкий текст", async () => {
    Font.register({
      family: "Report",
      fonts: [
        { src: path.join(FONT_DIR, "NotoSans-Regular.ttf") },
        { src: path.join(FONT_DIR, "NotoSans-Bold.ttf"), fontWeight: 700 },
      ],
    });
    const doc = React.createElement(
      Document,
      null,
      React.createElement(
        Page,
        { size: "A4", style: { fontFamily: "Report", padding: 32 } },
        React.createElement(Text, null, "Досье машины · Fișa vehiculului ș ț ă î â · Araç dosyası ğ ş ı İ · Akta pojazdu ą ę ł ż ź · Fahrzeugakte ä ö ü ß"),
      ),
    );
    const buf = await renderToBuffer(doc);
    expect(buf.subarray(0, 4).toString()).toBe("%PDF");
    expect(buf.length).toBeGreaterThan(1000);
  });
});
```

- [ ] **Step 3: Шрифт**

Скачать Noto Sans TTF (Regular, Bold) из репозитория `notofonts/notofonts.github.io` или Google Fonts в `src/lib/reports/render/fonts/`. Если у проекта есть TTF Geist с кириллицей — проверить им тот же тест; не покрывает — остаётся Noto Sans. Открыть выходной PDF глазами (записать буфер во временный файл в scratchpad, не в репо): ни одной буквы квадратом.

Run: `npx vitest run src/lib/reports/render/spike.test.ts`
Expected: PASS; в PDF все пять строк читаются.

- [ ] **Step 4: Совместимость с route handler Next 16**

Временный маршрут `src/app/api/reports/spike/route.ts` (удаляется в конце шага):

```ts
import { renderToBuffer } from "@react-pdf/renderer";
import React from "react";
import { Document, Page, Text } from "@react-pdf/renderer";

export const runtime = "nodejs";

export async function GET() {
  const buf = await renderToBuffer(
    React.createElement(Document, null, React.createElement(Page, null, React.createElement(Text, null, "spike"))),
  );
  return new Response(new Uint8Array(buf), { headers: { "content-type": "application/pdf" } });
}
```
Run: `npm run build` → Expected: сборка без ошибок бандлинга `@react-pdf` (Turbopack). `npm run start` на свободном порту → `curl -s -o /tmp/spike.pdf -w "%{http_code}" http://localhost:<port>/api/reports/spike` → Expected: `200`, файл начинается с `%PDF`. Удалить маршрут.

- [ ] **Step 5: Размер и лимит ответа**

Сгенерировать в тесте (scratchpad-скрипт, не в репо) PDF на 30 фото: 30 JPEG 1200×900, `sharp` `jpeg({ quality: 70 })` из шума → вставить `Image` по одному на страницу → замерить `buf.length`. Выяснить лимит размера ответа функции Vercel через MCP `search_vercel_documentation` (запрос «function response payload size limit»). Записать оба числа.

- [ ] **Step 6: Записать результаты и решение**

`docs/superpowers/plans/2026-09-15-reports-spike-results.md`: версия `@react-pdf/renderer`, итог шагов 2–5, выбранный шрифт, размер PDF на 30 фото, лимит ответа, **решение**: `delivery = "response"` если 200 фото × размер одного укладываются в лимит с запасом 2×, иначе `delivery = "storage-link"`.

- [ ] **Step 7: Commit**

```bash
git add package.json package-lock.json src/lib/reports/render/fonts src/lib/reports/render/spike.test.ts docs/superpowers/plans/2026-09-15-reports-spike-results.md
git commit -m "chore(reports): spike — @react-pdf на Next 16, шрифт, размер досье

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: Миграция 150 — история закреплений

Спек § 6.5. Скилл `new-migration` обязателен.

**Files:**
- Create: `supabase/migrations/20260916100000_150_assignment_history.sql`
- Modify: `src/types/database.ts` (тип строки `vehicle_assignments`: `start_known: boolean`)

**Interfaces:**
- Produces: колонка `vehicle_assignments.start_known boolean not null default true`; функции `move_vehicle_to_location` и `move_employee_to_location` закрывают открытое закрепление при снятии водителя.

- [ ] **Step 1: Снять живые определения функций**

```bash
docker exec supabase_db_kepwise psql -U postgres -tAc "select pg_get_functiondef(p.oid) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('move_vehicle_to_location','move_employee_to_location')" > /tmp/move-fns.sql
```
Эти тексты — основа `create or replace` в миграции: переписываются ЦЕЛИКОМ, меняются только строки ниже.

- [ ] **Step 2: Написать миграцию**

```sql
-- 150. История закреплений водителей: переезды и разовая чистка (досье машины, 15.09).
--
-- Зачем: прогулка по спеку досье нашла, что таблицу vehicle_assignments пишут не все
-- пути. Импорт ставит водителя без закрепления; move_vehicle_to_location снимает
-- водителя и лишь переносит открытую строку в новую локацию; move_employee_to_location
-- снимает водителя с машин и строку не трогает вовсе. Досье «кто ездил» печатало бы
-- водителя, который «ездит по сей день».
-- Решение: функции переезда закрывают открытое закрепление в момент переезда; разовая
-- чистка закрывает висящие строки и заводит «начало не записано» у машин с водителем
-- без открытой строки. start_known = false — такая строка честно подписывается в досье.
begin;
set local lock_timeout = '5s';

alter table public.vehicle_assignments
  add column if not exists start_known boolean not null default true;

comment on column public.vehicle_assignments.start_known is
  'false — строка заведена миграцией 150 для водителя, закреплённого без записи истории (импорт, сид); assigned_at тогда момент миграции, а не реальное начало.';

-- ── move_vehicle_to_location: полный текст из шага 1, с правкой ──────────────
-- В ветке v_unassigned ПЕРЕД переносом строк в новую локацию добавить:
--   if v_unassigned then
--     update public.vehicle_assignments
--        set released_at = now()
--      where vehicle_id = p_vehicle and released_at is null;
--   end if;
-- (строка «update public.vehicle_assignments set organization_id = p_target where vehicle_id = p_vehicle;» остаётся после)

-- ── move_employee_to_location: полный текст из шага 1, с правкой ─────────────
-- Заменить CTE снятия водителя на:
--   with u as (
--     update public.vehicles set assigned_employee_id = null
--      where assigned_employee_id = p_employee and organization_id <> p_target
--     returning id
--   ), closed as (
--     update public.vehicle_assignments a
--        set released_at = now()
--       from u
--      where a.vehicle_id = u.id and a.employee_id = p_employee and a.released_at is null
--     returning 1
--   )
--   select count(*) into v_vehicles from u;

-- ── Разовая чистка ────────────────────────────────────────────────────────────
-- 1. Открытые строки, чей водитель уже не за машиной: закрыть. Момент — последний
--    moved_location машины из журнала, иначе момент миграции.
update public.vehicle_assignments a
   set released_at = coalesce((
         select max(l.created_at) from public.audit_log l
          where l.entity_type = 'vehicle' and l.entity_id = a.vehicle_id and l.action = 'moved_location'),
         now())
  from public.vehicles v
 where v.id = a.vehicle_id
   and a.released_at is null
   and (v.assigned_employee_id is distinct from a.employee_id);

-- 2. Машина с водителем без открытой строки: завести «начало не записано».
--    assigned_by — владелец организации машины (not null, auth.users).
insert into public.vehicle_assignments (organization_id, vehicle_id, employee_id, assigned_at, assigned_by, comment, start_known)
select v.organization_id, v.id, v.assigned_employee_id, now(), o.user_id, 'Миграция 150: начало не записано', false
  from public.vehicles v
  join lateral (
    select m.user_id from public.organization_members m
     where m.organization_id in (select public.company_org_ids(coalesce(org.parent_id, org.id)))
       and m.is_owner
     order by m.created_at limit 1
  ) o on true
  join public.organizations org on org.id = v.organization_id
 where v.assigned_employee_id is not null
   and not exists (select 1 from public.vehicle_assignments a
                    where a.vehicle_id = v.id and a.released_at is null);

commit;
```
Внимание: `join lateral` ссылается на `org` — порядок join в финальном тексте поставить так, чтобы `organizations org` шёл ДО lateral. Функции в файле — полные тексты из шага 1 с правками, а не комментарии.

- [ ] **Step 3: Сторож миграций и локальное применение**

Агент `migration-guard` на файл. Затем:
```bash
npm run db:reset && docker restart supabase_kong_kepwise && npm run seed
docker exec supabase_db_kepwise psql -U postgres -tAc "select count(*) filter (where released_at is null), count(*) filter (where not start_known) from public.vehicle_assignments"
```
Expected: число открытых строк = число машин с водителем (в сиде 29), все с `start_known = false` (сид пока не пишет закреплений — чинится в задаче 3).

- [ ] **Step 4: Проверка переезда**

В откатываемой транзакции под сервисной ролью: машина с водителем и открытой строкой → `select public.move_vehicle_to_location(<vehicle>, <depot другой локации>)` при водителе из исходной локации → `select released_at from vehicle_assignments where vehicle_id=<vehicle>` → Expected: не null. `rollback`.

- [ ] **Step 5: Типы и коммит**

В `src/types/database.ts` у типа закрепления добавить `start_known: boolean;`. `npx tsc --noEmit`.

```bash
git add supabase/migrations/20260916100000_150_assignment_history.sql src/types/database.ts
git commit -m "feat(db): 150 — переезды закрывают закрепления, чистка истории водителей

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: Все пути записи водителя пишут историю + сторож

Спек § 6.5. Пути без истории (разведка 15.09): `import.ts:539-547` (вставка с `driverId`), `import.ts:709-713` (`assignVehicles`), `import-archive.ts:242-256` (восстановление снимка), `vehicle-handover-actions.ts:544-549` (`archive_replacement`), сиды `seed-pilot.ts:651`, `seed-demo.ts:484,1854`.

**Files:**
- Create: `src/lib/qa/assignment-history.test.ts`
- Modify: `src/lib/actions/import.ts`, `src/lib/actions/import-archive.ts`, `src/lib/actions/vehicle-handover-actions.ts`, `scripts/seed-pilot.ts`, `scripts/seed-demo.ts`

**Interfaces:**
- Consumes: `syncVehicleAssignment(supabase, orgId, vehicleId, newDriverId, actorId)` из `src/lib/fleet/assignment-server.ts`.

- [ ] **Step 1: Сторож (падающий тест)**

```ts
// src/lib/qa/assignment-history.test.ts
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Любая запись vehicles.assigned_employee_id должна оставлять след в истории
 * закреплений. 15.09 импорт, переезды и сиды ставили водителя молча, и досье машины
 * печатало бы водителя, который «ездит по сей день» (спек досье § 6.5).
 *
 * Правило: файл, где в `.update({...})` или `.insert({...})` таблицы vehicles есть
 * `assigned_employee_id`, обязан упоминать `syncVehicleAssignment` или
 * `vehicle_assignments`. Грубо, но ловит новый путь в тот же день.
 */
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

const WRITES_DRIVER = /from\("vehicles"\)[\s\S]{0,200}?\.(update|insert)\(\{[\s\S]{0,400}?assigned_employee_id/;
const TRACKS_HISTORY = /syncVehicleAssignment|vehicle_assignments/;

describe("запись водителя машины оставляет историю", () => {
  it("каждый файл, пишущий vehicles.assigned_employee_id, ведёт vehicle_assignments", () => {
    const files = [...walk("src"), ...walk("scripts")].filter((f) => f.endsWith(".ts") || f.endsWith(".tsx"));
    const offenders = files.filter((f) => {
      const src = readFileSync(f, "utf8");
      return WRITES_DRIVER.test(src) && !TRACKS_HISTORY.test(src);
    });
    expect(offenders, `пишут водителя без истории закреплений:\n${offenders.join("\n")}`).toEqual([]);
  });
});
```

Run: `npx vitest run src/lib/qa/assignment-history.test.ts`
Expected: FAIL — в списке `src/lib/actions/import.ts`, `scripts/seed-pilot.ts`, `scripts/seed-demo.ts` (файлы с `syncVehicleAssignment` уже проходят; поэтому шаги 2–5 чинят поведение и в файлах, которые сторож не видит).

- [ ] **Step 2: Импорт — вставка машины с водителем**

В `src/lib/actions/import.ts` после успешной вставки (строка ~566, `out.inserted++;` основной ветки) добавить:

```ts
    if (driverId) {
      await syncVehicleAssignment(supabase, orgId, inserted.id as string, driverId, userId);
    }
```
`userId` — id сессии, уже доступный в функции импорта машин (найти имя переменной в сигнатуре; если не передаётся — пробросить `session.userId` из вызывающего `importVehicles`). Импорт `import { syncVehicleAssignment } from "@/lib/fleet/assignment-server";` в шапке.

- [ ] **Step 3: Импорт — `assignVehicles`**

Заменить строки 709-714:

```ts
    const { data: assigned, error } = await supabase
      .from("vehicles")
      .update({ assigned_employee_id: employeeId })
      .eq("id", vehicleId)
      .eq("organization_id", orgId)
      .is("assigned_employee_id", null)
      .select("id");
    if (error) { errors.push(`${r.vehicle_ref}: ${error.message}`); continue; }
    if (assigned?.length) await syncVehicleAssignment(supabase, orgId, vehicleId, employeeId, actorId);
```
Сигнатуру `assignVehicles` расширить параметром `actorId: string`, в вызове (строка ~1035) передать `session.userId`.

- [ ] **Step 4: Откат импорта**

В `src/lib/actions/import-archive.ts` при восстановлении снимка таблицы `vehicles` (строки 242-256): до `.update(patch)` прочитать текущее `assigned_employee_id`, после успешного обновления, если значение изменилось:

```ts
      if (snap.table_name === "vehicles" && "assigned_employee_id" in patch) {
        const nextDriver = (patch.assigned_employee_id as string | null) ?? null;
        if (nextDriver !== currentDriver) {
          await syncVehicleAssignment(supabase, orgId, snap.record_id, nextDriver, session.userId);
        }
      }
```
Там же, где откат архивирует созданные импортом машины (строки 298-303), перед архивацией вызвать `syncVehicleAssignment(supabase, orgId, vehicleId, null, session.userId)`.

- [ ] **Step 5: Замена машины при выводе из парка**

`src/lib/actions/vehicle-handover-actions.ts:544-549` — после `.update({ replacement_suggested_vehicle_id: null, assigned_employee_id: null })` добавить `await syncVehicleAssignment(supabase, orgId, <id архивной машины>, null, session.userId);` (переменные — как в соседнем вызове на строке 539).

- [ ] **Step 6: Сиды**

`scripts/seed-pilot.ts`: после вставки 35 машин (строка ~668) — для каждой вставленной машины с водителем вставить строку `vehicle_assignments` (`organization_id`, `vehicle_id`, `employee_id`, `assigned_at` = 90 дней назад, `assigned_by` = id admin-пользователя сида, `comment: ""`, `start_known: true`). Для одной машины добавить вторую, закрытую строку другого водителя раньше по времени — чтобы раздел «Водители» в сиде показывал историю смены. `scripts/seed-demo.ts:484` и `:1854` — так же.

- [ ] **Step 7: Проверка**

Run: `npx vitest run src/lib/qa/assignment-history.test.ts src/lib/import src/lib/personnel` → Expected: PASS.
Run: `npm run db:reset && docker restart supabase_kong_kepwise && npm run seed` и запрос из задачи 2 шаг 3 → Expected: открытые строки с `start_known = true`, закрытая строка у одной машины.

- [ ] **Step 8: Commit**

```bash
git add src/lib/qa/assignment-history.test.ts src/lib/actions/import.ts src/lib/actions/import-archive.ts src/lib/actions/vehicle-handover-actions.ts scripts/seed-pilot.ts scripts/seed-demo.ts
git commit -m "fix(fleet): импорт, откат, замена и сиды пишут историю закреплений

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---
### Task 4: Право «Отчёты» — доступ, граница, выбор читателя

Спек § 8. Чистая логика — тестируется без базы.

**Files:**
- Create: `src/lib/auth/report-access.ts`, `src/lib/auth/report-access.test.ts`
- Modify: `src/lib/team/module-access.ts` (добавить `reports`, `VIEW_ONLY_MODULES`, `MODULE_HELP.reports`, `MODULE_LABEL.reports`)
- Modify: `src/components/team/module-access-picker.tsx` (для view-only модулей не показывать `edit`)

**Interfaces:**
- Consumes: `SessionContext` (`src/types/database.ts:1074`), `isAdmin`, `hasModuleAccess` из `src/lib/auth/session.ts`.
- Produces:
  - `canExportReports(session: SessionContext): boolean`
  - `allowedReportOrgIds(session: SessionContext): string[]`
  - `type ExportReader = "user" | "service" | "forbidden"`
  - `chooseExportReader(session: SessionContext, module: string): ExportReader`
  - `VIEW_ONLY_MODULES: ReadonlySet<string>` в `module-access.ts`

- [ ] **Step 1: Падающие тесты**

```ts
// src/lib/auth/report-access.test.ts
import { describe, expect, it } from "vitest";
import type { SessionContext } from "@/types/database";
import { allowedReportOrgIds, canExportReports, chooseExportReader } from "./report-access";

function session(over: Partial<SessionContext> & { access?: Record<string, string>; owner?: boolean }): SessionContext {
  const { access = {}, owner = false, ...rest } = over;
  return {
    userId: "u1", email: "u@x", profile: null,
    membership: { is_owner: owner, module_access: access } as never,
    organization: { id: "org-head" } as never,
    isPlatformAdmin: false, observerMode: false, supportMode: false, supportExpiresAt: null,
    billing: null, company: { id: "org-head" } as never,
    depots: [{ id: "org-head", name: "", isHead: true, federal_state: null }],
    ...rest,
  } as SessionContext;
}

describe("canExportReports", () => {
  it("владелец и админ — всегда", () => {
    expect(canExportReports(session({ owner: true }))).toBe(true);
    expect(canExportReports(session({ access: { admin: "edit" } }))).toBe(true);
  });
  it("право reports на просмотр открывает", () => {
    expect(canExportReports(session({ access: { reports: "view" } }))).toBe(true);
  });
  it("права модулей без reports — нет", () => {
    expect(canExportReports(session({ access: { fleet: "edit", fuel: "edit", insurance: "edit" } }))).toBe(false);
  });
  it("провайдер-наблюдатель — нет, в сессии поддержки — да", () => {
    expect(canExportReports(session({ membership: null, isPlatformAdmin: true, observerMode: true }))).toBe(false);
    expect(canExportReports(session({ membership: null, isPlatformAdmin: true, observerMode: true, supportMode: true }))).toBe(true);
  });
  it("без членства и не провайдер — нет", () => {
    expect(canExportReports(session({ membership: null }))).toBe(false);
  });
});

describe("allowedReportOrgIds", () => {
  it("человек — локации, где он состоит", () => {
    const s = session({ access: { reports: "view" }, depots: [
      { id: "d-sud", name: "Süd", isHead: false, federal_state: null },
    ] });
    expect(allowedReportOrgIds(s)).toEqual(["d-sud"]);
  });
  it("провайдер в сессии поддержки — только организация сессии", () => {
    const s = session({ membership: null, isPlatformAdmin: true, observerMode: true, supportMode: true,
      organization: { id: "d-sud" } as never,
      depots: [{ id: "org-head", name: "", isHead: true, federal_state: null }, { id: "d-sud", name: "Süd", isHead: false, federal_state: null }] });
    expect(allowedReportOrgIds(s)).toEqual(["d-sud"]);
  });
  it("провайдер-наблюдатель — пусто", () => {
    expect(allowedReportOrgIds(session({ membership: null, isPlatformAdmin: true, observerMode: true }))).toEqual([]);
  });
});

describe("chooseExportReader", () => {
  it("право модуля — обычный клиент (RLS как сейчас)", () => {
    expect(chooseExportReader(session({ access: { fuel: "view" } }), "fuel")).toBe("user");
  });
  it("админ — обычный клиент", () => {
    expect(chooseExportReader(session({ access: { admin: "edit" } }), "fuel")).toBe("user");
  });
  it("только reports — сервисный ключ", () => {
    expect(chooseExportReader(session({ access: { reports: "view" } }), "fuel")).toBe("service");
  });
  it("ни того ни другого — отказ", () => {
    expect(chooseExportReader(session({ access: { hr: "edit" } }), "fuel")).toBe("forbidden");
  });
  it("провайдер — обычный клиент: больничные закрывает RLS 038, а не код", () => {
    expect(chooseExportReader(session({ membership: null, isPlatformAdmin: true, supportMode: true }), "scheduling")).toBe("user");
  });
  it("активная организация вне разрешённых локаций — отказ сервисному читателю", () => {
    const s = session({ access: { reports: "view" }, organization: { id: "d-other" } as never });
    expect(chooseExportReader(s, "fuel")).toBe("forbidden");
  });
});
```

Run: `npx vitest run src/lib/auth/report-access.test.ts` → Expected: FAIL (модуля нет).

- [ ] **Step 2: Реализация**

```ts
// src/lib/auth/report-access.ts
// Право «Отчёты» (спек досье машины § 8, решения владельца 9, 12, 13 от 15.09).
//
// Право открывает досье и выгрузки целиком, в обход прав модулей: данные читаются
// сервисным ключом ПОСЛЕ этого гарда. Поэтому граница здесь — единственная защита:
// только локации, где человек состоит; у провайдера — организация открытой сессии
// поддержки. Наблюдатель провайдера не выгружает ничего (массовая выгрузка данных клиента).
import type { SessionContext } from "@/types/database";
import { hasModuleAccess, isAdmin } from "@/lib/auth/session";

export function canExportReports(session: SessionContext): boolean {
  if (session.isPlatformAdmin) return session.supportMode;
  const m = session.membership;
  if (!m) return false;
  const level = (m.module_access as Record<string, unknown> | null)?.reports;
  return Boolean(m.is_owner || m.module_access?.admin === "edit" || level === "view" || level === "edit");
}

export function allowedReportOrgIds(session: SessionContext): string[] {
  if (session.isPlatformAdmin) {
    return session.supportMode && session.organization ? [session.organization.id] : [];
  }
  if (!session.membership) return [];
  return session.depots.map((d) => d.id);
}

export type ExportReader = "user" | "service" | "forbidden";

/**
 * Какой клиент читает данные выгрузки модуля.
 * - Право модуля (или админ, или провайдер) — обычный клиент: RLS как сегодня,
 *   больничные провайдеру закрывает миграция 038.
 * - Только право «Отчёты» — сервисный ключ, если активная организация в границе.
 */
export function chooseExportReader(session: SessionContext, module: string): ExportReader {
  if (!session.organization) return "forbidden";
  if (isAdmin(session) || hasModuleAccess(session, module)) return "user";
  if (!canExportReports(session)) return "forbidden";
  return allowedReportOrgIds(session).includes(session.organization.id) ? "service" : "forbidden";
}
```

Run: `npx vitest run src/lib/auth/report-access.test.ts` → Expected: PASS. Если тест провайдера «обычный клиент» падает из-за `hasModuleAccess` — это ожидаемое поведение `hasModuleAccess` (true для платформы), тест должен пройти; разобраться, а не править тест.

- [ ] **Step 3: Право в пикере «Команда и права»**

`src/lib/team/module-access.ts`:
```ts
export const MODULES = [
  "fleet", "inspection", "maintenance", "claims", "hr", "scheduling", "fuel", "compliance", "insurance", "reports",
  "team", "responsibilities", "depots", "telematics", "onboarding", "billing", "org",
] as const;

/** Модули, у которых есть только «нет / просмотр»: отчёт — чтение (спек досье § 8). */
export const VIEW_ONLY_MODULES: ReadonlySet<string> = new Set(["reports"]);
```
В `MODULE_HELP`: `reports: { opens: "helpReportsOpens", risk: "helpReportsRisk" },`. В `MODULE_LABEL`: `reports: "reportsNav",`.

`src/components/team/module-access-picker.tsx` (строки 67-71):
```tsx
<option value="">{t("accessNone")}</option>
<option value="view">{t("accessView")}</option>
{!VIEW_ONLY_MODULES.has(m) && <option value="edit">{t("accessEdit")}</option>}
```
Импорт `VIEW_ONLY_MODULES` из `@/lib/team/module-access`.

- [ ] **Step 4: Ключи i18n**

| key | de | ru |
|---|---|---|
| `reportsNav` | Berichte | Отчёты |
| `helpReportsOpens` | Akten und Exporte aus allen Bereichen, auch Kosten, Fahrerdaten und Krankmeldungen | Досье и выгрузки по всем разделам, включая расходы, данные водителей и больничные |
| `helpReportsRisk` | Die Person sieht in Berichten auch das, wofür sie kein eigenes Recht hat | Человек увидит в отчётах то, на что у него нет отдельного права |

`npm run i18n:add -- reportsNav "Berichte" "Отчёты" "<ro>" "<en>" "<tr>" "<pl>"` — и так для каждого ключа. Проверить, нет ли уже ключа `reportsNav` (`grep -n "reportsNav:" src/lib/i18n/messages.ts`); есть — переиспользовать.

- [ ] **Step 5: Проверка и коммит**

Run: `npx vitest run src/lib/auth src/lib/team src/lib/i18n` → Expected: PASS (включая `grant-limits`: `reports` на просмотр выдаётся по тем же правилам).

```bash
git add src/lib/auth/report-access.ts src/lib/auth/report-access.test.ts src/lib/team/module-access.ts src/components/team/module-access-picker.tsx src/lib/i18n/messages.ts
git commit -m "feat(reports): право «Отчёты» — доступ, граница локаций, выбор читателя

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 5: Журнал выгрузок и пять выгрузок по праву «Отчёты»

Спек § 4, § 9. Проверяет урок 15.09 «право открывало страницу, а данные оставались у админа».

**Files:**
- Create: `src/lib/reports/audit-server.ts`, `src/lib/reports/audit.test.ts`
- Create: `src/lib/reports/export-db-server.ts`
- Modify: `src/lib/fuel/query.ts` (`loadOrg`, `getFuelReport` — параметр `db`)
- Modify: `src/lib/maintenance/query.ts` (`getRepairs` — параметр `db`)
- Modify: `src/lib/complaints/query.ts` (`loadDrivers`, `getComplaints` — параметр `db`)
- Modify: `src/lib/marktzugang/query.ts` (`getMaProfile`, `getMarktzugangSummary`, `getMaHeadcount`, `getMaNachweise` и функция на строке ~181 — параметр `db`), `src/lib/report/marktzugang-report-data.ts` (`buildMarktzugangReport` — параметр `db`)
- Modify: 5 маршрутов выгрузок + `src/app/(app)/marktzugang/report/route.ts`
- Create: `src/lib/scheduling/export-rows.ts`, `src/lib/scheduling/export-rows.test.ts`

**Interfaces:**
- Consumes: `chooseExportReader` (задача 4), `buildAuditEvent` из `src/lib/audit/event.ts`, `createAdminClient`.
- Produces:
  - `type ReportDb = Awaited<ReturnType<typeof import("@/lib/supabase/server").createClient>>`
  - `exportDb(session, module): Promise<{ db: ReportDb; reader: "user" | "service" } | null>`
  - `recordReportExport(session, input: ReportExportInput): Promise<boolean>`
  - `type ReportExportInput = { organizationId: string; entityType: "vehicle" | "organization"; entityId: string | null; report: string; details: Record<string, unknown> }`

- [ ] **Step 1: Тест журнала (падающий)**

```ts
// src/lib/reports/audit.test.ts
import { describe, expect, it } from "vitest";
import { buildReportAuditEvent } from "./audit-server";

describe("buildReportAuditEvent", () => {
  it("пишет актёра сессии, организацию машины и параметры выгрузки", () => {
    const row = buildReportAuditEvent("user-1", {
      organizationId: "d-sud", entityType: "vehicle", entityId: "veh-1",
      report: "vehicle_dossier", details: { sections: ["drivers"], attachments: "all", names: false },
    });
    expect(row).toEqual({
      organization_id: "d-sud", actor_id: "user-1", entity_type: "vehicle", entity_id: "veh-1",
      action: "report_exported",
      payload: { report: "vehicle_dossier", sections: ["drivers"], attachments: "all", names: false },
    });
  });
});
```
Run: `npx vitest run src/lib/reports/audit.test.ts` → FAIL.

- [ ] **Step 2: Журнал**

```ts
// src/lib/reports/audit-server.ts
// Каждая выгрузка отчёта — строка audit_log (спек досье § 9). Пишется сервисным
// ключом после гарда: политика вставки не пустила бы провайдера в сессии поддержки и
// строку в организацию машины из другой локации. Не записалось — файл не отдаём.
import { buildAuditEvent, type AuditEventRow } from "@/lib/audit/event";
import { createAdminClient } from "@/lib/supabase/admin";
import type { SessionContext } from "@/types/database";

export type ReportExportInput = {
  organizationId: string;
  entityType: "vehicle" | "organization";
  entityId: string | null;
  report: string;
  details: Record<string, unknown>;
};

export function buildReportAuditEvent(actorId: string, input: ReportExportInput): AuditEventRow {
  return buildAuditEvent({
    organizationId: input.organizationId,
    actorId,
    entityType: input.entityType,
    entityId: input.entityId,
    action: "report_exported",
    payload: { report: input.report, ...input.details },
  });
}

export async function recordReportExport(session: SessionContext, input: ReportExportInput): Promise<boolean> {
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.from("audit_log").insert(buildReportAuditEvent(session.userId, input)).select("id");
    if (error || !data?.length) {
      console.error("[reports/audit]", error?.message ?? "no row");
      return false;
    }
    return true;
  } catch (e) {
    console.error("[reports/audit]", e instanceof Error ? e.message : e);
    return false;
  }
}
```
Если `AuditEventRow` не экспортируется из `event.ts` — экспортировать (тип уже есть на строке 14). Run тест → PASS.

- [ ] **Step 3: Выбор клиента выгрузки**

```ts
// src/lib/reports/export-db-server.ts
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { chooseExportReader } from "@/lib/auth/report-access";
import type { SessionContext } from "@/types/database";

export type ReportDb = Awaited<ReturnType<typeof createClient>>;

/**
 * Клиент для выгрузки модуля. Право модуля — обычный клиент (RLS). Только право
 * «Отчёты» — сервисный ключ; граница (активная организация в разрешённых) уже
 * проверена в chooseExportReader, а каждая функция чтения фильтрует по orgId.
 */
export async function exportDb(session: SessionContext, module: string): Promise<{ db: ReportDb; reader: "user" | "service" } | null> {
  const reader = chooseExportReader(session, module);
  if (reader === "forbidden") return null;
  if (reader === "user") return { db: await createClient(), reader };
  return { db: createAdminClient() as unknown as ReportDb, reader };
}
```

- [ ] **Step 4: Функции чтения принимают клиента**

Шаблон для каждой функции — параметр последним, по умолчанию обычный клиент, чтобы остальные вызовы в приложении не менялись:

```ts
// src/lib/maintenance/query.ts
export async function getRepairs(
  orgId: string,
  range?: DateRange | null,
  db?: ReportDb,
): Promise<RepairListItem[]> {
  const supabase = db ?? (await createClient());
```
Применить к: `getRepairs`, `getComplaints` и `loadDrivers` (complaints: `loadDrivers(orgId, db?)`, вызов внутри `getComplaints` передаёт `db`), `loadOrg(orgId, sinceIso?, db?)` и `getFuelReport(orgId, db?)` (fuel), `getMaProfile(orgId, db?)`, `getMarktzugangSummary(orgId, db?)`, `getMaHeadcount(orgId, today, db?)`, `getMaNachweise(orgId, db?)`, функция на `marktzugang/query.ts:181` (так же), `buildMarktzugangReport(orgId, orgName, today, db?)` передаёт `db` во все четыре. Импорт типа: `import type { ReportDb } from "@/lib/reports/export-db-server";`. Внутри функций никаких других изменений.

Run: `npx tsc --noEmit` → Expected: без ошибок; `npx vitest run src/lib/fuel src/lib/maintenance src/lib/complaints src/lib/marktzugang` → PASS.

- [ ] **Step 5: Строки выгрузки отпусков — чистая функция + тест**

```ts
// src/lib/scheduling/export-rows.ts
import type { Cell } from "@/lib/export/workbook";

export type LeaveRow = { employee_id: string; leave_type: string; starts_on: string; ends_on: string; status: string };
export type SickRow = { employee_id: string; starts_on: string; ends_on: string };

export function schedulingExportRows(input: {
  leaves: LeaveRow[];
  sick: SickRow[];
  names: Map<string, string>;
  isProvider: boolean;
  tr: (key: string) => string;
}): Cell[][] {
  const TYPE_KEY: Record<string, string> = { vacation: "vacation", unpaid: "unpaid", other: "otherLeave" };
  const rows: Cell[][] = [];
  if (input.isProvider) rows.push([input.tr("sickProviderBlocked"), "", "", "", ""]);
  for (const l of input.leaves) {
    rows.push([
      input.names.get(l.employee_id) ?? "—",
      input.tr(TYPE_KEY[l.leave_type] ?? "otherLeave"),
      l.starts_on, l.ends_on,
      input.tr(l.status === "approved" ? "statusApproved" : "statusPlanned"),
    ]);
  }
  // Провайдеру больничные не отдаются никогда — даже если читатель их вернул (038).
  if (!input.isProvider) {
    for (const s of input.sick) rows.push([input.names.get(s.employee_id) ?? "—", input.tr("onSick"), s.starts_on, s.ends_on, ""]);
  }
  rows.sort((a, b) => String(a[2] ?? "").localeCompare(String(b[2] ?? "")));
  return rows;
}
```

```ts
// src/lib/scheduling/export-rows.test.ts
import { describe, expect, it } from "vitest";
import { schedulingExportRows } from "./export-rows";

const tr = (k: string) => k;
const names = new Map([["e1", "Anna"]]);
const leaves = [{ employee_id: "e1", leave_type: "vacation", starts_on: "2026-08-03", ends_on: "2026-08-07", status: "approved" }];
const sick = [{ employee_id: "e1", starts_on: "2026-07-01", ends_on: "2026-07-02" }];

describe("schedulingExportRows", () => {
  it("по праву «Отчёты» больничные входят (решение владельца 12)", () => {
    const rows = schedulingExportRows({ leaves, sick, names, isProvider: false, tr });
    expect(rows.map((r) => r[1])).toEqual(["onSick", "vacation"]);
  });
  it("провайдеру больничных нет никогда, есть пометка", () => {
    const rows = schedulingExportRows({ leaves, sick, names, isProvider: true, tr });
    expect(rows.some((r) => r[1] === "onSick")).toBe(false);
    expect(rows.some((r) => r[0] === "sickProviderBlocked")).toBe(true);
  });
});
```
Run → PASS после реализации.

- [ ] **Step 6: Маршруты**

Каждый маршрут выгрузки: вместо гарда `isAdmin || hasModuleAccess` —

```ts
  const session = await getSessionContext();
  if (!session?.organization) return new Response("Forbidden", { status: 403 });
  const access = await exportDb(session, "fuel"); // модуль маршрута
  if (!access) return new Response("Forbidden", { status: 403 });
  const logged = await recordReportExport(session, {
    organizationId: session.organization.id, entityType: "organization", entityId: session.organization.id,
    report: "fuel_export", details: { reader: access.reader },
  });
  if (!logged) return new Response("Audit failed", { status: 503 });
  const rows = await getFuelReport(session.organization.id, access.db);
```
Модули: fuel → `fuel`, maintenance → `maintenance`, complaints → `claims`, scheduling и tourenplanung → `scheduling`, marktzugang report → `compliance`. `report`: `fuel_export`, `maintenance_export`, `complaints_export`, `scheduling_export`, `tourenplanung_export`, `marktzugang_report`. Scheduling: заменить инлайн-чтение на `access.db`, запрос `employees` перевести на `readAll` с `.order("id").range(from, to)` (сторож `unbounded-select`), строки — `schedulingExportRows({ ..., isProvider: session.isPlatformAdmin, tr: (k) => t(locale, k) })`. Tourenplanung: `loadWeek(access.db, org.id, days, today)`. Marktzugang: `buildMarktzugangReport(org.id, org.name, today, access.db)`.

- [ ] **Step 7: Проверка поведения на локальной базе**

Под аккаунтом с правом только `{"reports":"view"}` (временно в откатываемом скрипте или через «Команда и права» локально): открыть `/api/fuel/export` на прод-сборке → Expected: файл со строками, не пустой; в `audit_log` строка `report_exported`. Под аккаунтом без прав → 403. Вернуть права.

- [ ] **Step 8: Коммит**

```bash
git add src/lib/reports/audit-server.ts src/lib/reports/audit.test.ts src/lib/reports/export-db-server.ts src/lib/fuel/query.ts src/lib/maintenance/query.ts src/lib/complaints/query.ts src/lib/marktzugang/query.ts src/lib/report/marktzugang-report-data.ts src/lib/scheduling/export-rows.ts src/lib/scheduling/export-rows.test.ts src/app/api src/app/\(app\)/marktzugang/report/route.ts src/lib/audit/event.ts
git commit -m "feat(reports): выгрузки по праву «Отчёты» и журнал выгрузок

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---
### Task 6: Раздел «Отчёты» — реестр, хаб, вход из «Инструментов»

Спек § 4.

**Files:**
- Create: `src/lib/reports/registry.ts`, `src/lib/reports/registry.test.ts`
- Create: `src/app/(app)/reports/page.tsx`
- Modify: `src/app/(app)/tools/page.tsx` (строка «Отчёты» в блоке «Система» рядом с «Импортом»)
- Modify: `src/lib/qa/section-rights.test.ts` (раздел `reports`)

**Interfaces:**
- Consumes: `canExportReports`, `allowedReportOrgIds` (задача 4); `isAdmin`, `hasModuleAccess`.
- Produces:
  - `type ReportGroup = "dossier" | "exports" | "documents"`
  - `type ReportEntry = { id: string; group: ReportGroup; titleKey: string; descKey: string; href: string | null; module: string | null; soon?: boolean; format?: "xlsx" | "html" }`
  - `REPORTS: ReportEntry[]`
  - `visibleReports(session: SessionContext): ReportEntry[]`
  - `showReportsHub(session: SessionContext): boolean`

- [ ] **Step 1: Падающий тест реестра**

```ts
// src/lib/reports/registry.test.ts
import { describe, expect, it } from "vitest";
import type { SessionContext } from "@/types/database";
import { REPORTS, showReportsHub, visibleReports } from "./registry";

function s(access: Record<string, string>, extra: Partial<SessionContext> = {}): SessionContext {
  return {
    userId: "u", email: "", profile: null, membership: { is_owner: false, module_access: access } as never,
    organization: { id: "o" } as never, isPlatformAdmin: false, observerMode: false, supportMode: false,
    supportExpiresAt: null, billing: null, company: { id: "o" } as never,
    depots: [{ id: "o", name: "", isHead: true, federal_state: null }], ...extra,
  } as SessionContext;
}

describe("реестр отчётов", () => {
  it("у каждой строки ключи названия и описания, у живой — ссылка", () => {
    for (const r of REPORTS) {
      expect(r.titleKey).toBeTruthy();
      expect(r.descKey).toBeTruthy();
      if (!r.soon) expect(r.href).toBeTruthy();
    }
  });
  it("право «Отчёты» видит всё", () => {
    expect(visibleReports(s({ reports: "view" })).map((r) => r.id)).toEqual(REPORTS.map((r) => r.id));
  });
  it("право одного модуля — только его выгрузка, без досье", () => {
    expect(visibleReports(s({ fuel: "view" })).map((r) => r.id)).toEqual(["fuel_export"]);
  });
  it("нет ни reports, ни модулей с выгрузкой — хаба нет", () => {
    expect(showReportsHub(s({ inspection: "edit" }))).toBe(false);
  });
  it("провайдер-наблюдатель видит хаб (строки с пометкой «в сессии поддержки»)", () => {
    expect(showReportsHub(s({}, { membership: null, isPlatformAdmin: true, observerMode: true }))).toBe(true);
  });
});
```
Run → FAIL.

- [ ] **Step 2: Реестр**

```ts
// src/lib/reports/registry.ts
// Все отчёты программы в одном месте (решение владельца 10, 15.09). Новый отчёт —
// новая строка здесь; хаб и «Инструменты» читают только этот массив.
import type { SessionContext } from "@/types/database";
import { hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { canExportReports } from "@/lib/auth/report-access";

export type ReportGroup = "dossier" | "exports" | "documents";
export type ReportEntry = {
  id: string; group: ReportGroup; titleKey: string; descKey: string;
  href: string | null; module: string | null; soon?: boolean; format?: "xlsx" | "html";
};

export const REPORTS: ReportEntry[] = [
  { id: "vehicle_dossier", group: "dossier", titleKey: "rptVehicleDossier", descKey: "rptVehicleDossierDesc", href: "/reports/vehicle", module: null },
  { id: "employee_dossier", group: "dossier", titleKey: "rptEmployeeDossier", descKey: "rptEmployeeDossierDesc", href: null, module: null, soon: true },
  { id: "fuel_export", group: "exports", titleKey: "fuel", descKey: "rptFuelExportDesc", href: "/api/fuel/export", module: "fuel", format: "xlsx" },
  { id: "maintenance_export", group: "exports", titleKey: "rptRepairsExport", descKey: "rptRepairsExportDesc", href: "/api/maintenance/export", module: "maintenance", format: "xlsx" },
  { id: "complaints_export", group: "exports", titleKey: "rptComplaintsExport", descKey: "rptComplaintsExportDesc", href: "/api/complaints/export", module: "claims", format: "xlsx" },
  { id: "scheduling_export", group: "exports", titleKey: "rptAbsencesExport", descKey: "rptAbsencesExportDesc", href: "/api/scheduling/export", module: "scheduling", format: "xlsx" },
  { id: "tourenplanung_export", group: "exports", titleKey: "tourenplanung", descKey: "rptTourenplanungDesc", href: "/api/tourenplanung/export", module: "scheduling", format: "xlsx" },
  { id: "marktzugang_report", group: "documents", titleKey: "marktzugang", descKey: "rptMarktzugangDesc", href: "/marktzugang/report", module: "compliance", format: "html" },
];

export function visibleReports(session: SessionContext): ReportEntry[] {
  if (canExportReports(session) || isAdmin(session)) return REPORTS;
  if (session.isPlatformAdmin) return REPORTS; // наблюдатель: строки видны, выгрузка — только в сессии поддержки
  return REPORTS.filter((r) => r.module !== null && hasModuleAccess(session, r.module));
}

export function showReportsHub(session: SessionContext): boolean {
  return visibleReports(session).length > 0;
}
```
Существующие ключи `fuel`, `tourenplanung`, `marktzugang` — проверить `grep -n '^    tourenplanung: \|^    marktzugang: ' src/lib/i18n/messages.ts`; нет — завести `rptTourenplanung` / использовать `maReportTitle`. Run тест → PASS.

- [ ] **Step 3: Хаб `/reports`**

```tsx
// src/app/(app)/reports/page.tsx
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { canExportReports } from "@/lib/auth/report-access";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { AppIcon } from "@/components/ui/app-icon";
import { REPORTS, showReportsHub, visibleReports, type ReportGroup } from "@/lib/reports/registry";

const GROUPS: { id: ReportGroup; titleKey: string }[] = [
  { id: "dossier", titleKey: "rptGroupDossier" },
  { id: "exports", titleKey: "rptGroupExports" },
  { id: "documents", titleKey: "rptGroupDocuments" },
];

export default async function ReportsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!showReportsHub(session)) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const rows = visibleReports(session);
  const observer = session.isPlatformAdmin && !session.supportMode;

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t(locale, "reportsNav")}</h1>
      {observer && (
        <p className="rounded-2xl bg-card p-3 text-xs text-muted-foreground shadow-sm">{t(locale, "rptSupportOnly")}</p>
      )}
      {GROUPS.map((g) => {
        const items = rows.filter((r) => r.group === g.id);
        if (!items.length) return null;
        return (
          <section key={g.id} className="space-y-1.5">
            <p className="px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t(locale, g.titleKey)}</p>
            <div className="rounded-2xl bg-card p-1.5 shadow-sm">
              {items.map((r) => {
                const disabled = r.soon || !r.href || (r.module === null && !canExportReports(session));
                const body = (
                  <>
                    <AppIcon name={r.group === "dossier" ? "file" : r.format === "xlsx" ? "download" : "list"} className="size-5 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">
                        {t(locale, r.titleKey)}
                        {r.soon && <span className="ml-2 rounded-full border border-border px-1.5 text-[10px] text-muted-foreground">{t(locale, "rptSoon")}</span>}
                      </span>
                      <span className="block text-xs text-muted-foreground">{t(locale, r.descKey)}</span>
                    </span>
                  </>
                );
                return disabled ? (
                  <div key={r.id} className="flex items-center gap-3 rounded-xl px-3 py-3 opacity-60">{body}</div>
                ) : (
                  <Link key={r.id} href={r.href!} prefetch={false} className="flex items-center gap-3 rounded-xl px-3 py-3 hover:bg-muted">{body}</Link>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
```
`REPORTS` импорт не нужен — убрать, если линтер ругается.

- [ ] **Step 4: Строка в «Инструментах»**

`src/app/(app)/tools/page.tsx`, в блоке «Система» перед строкой «Импорт»:
```tsx
{showReportsHub(session) && <HubRow href="/reports" icon="chart" label={t(locale, "reportsNav")} />}
```
Импорт `showReportsHub` из `@/lib/reports/registry`.

- [ ] **Step 5: Сторож прав разделов**

В `src/lib/qa/section-rights.test.ts` в `SECTIONS` не добавлять (у хаба нет `hasModuleAccess(session, "reports")` — логика в `report-access.ts`). Вместо этого добавить отдельный `it`:
```ts
  it("отчёты: хаб и досье пускают через report-access, «Инструменты» ведут на /reports", () => {
    expect(read("src/app/(app)/reports/page.tsx")).toMatch(/showReportsHub\(session\)/);
    expect(read("src/app/(app)/tools/page.tsx")).toMatch(/"\/reports"/);
  });
```

- [ ] **Step 6: Ключи i18n**

| key | de | ru |
|---|---|---|
| `rptGroupDossier` | Akten | Досье |
| `rptGroupExports` | Exporte | Выгрузки |
| `rptGroupDocuments` | Dokumente | Документы |
| `rptVehicleDossier` | Fahrzeugakte | Досье машины |
| `rptVehicleDossierDesc` | Die ganze Geschichte des Fahrzeugs: Fahrer, Unfälle, Kilometer, Reparaturen | Вся история машины: водители, ДТП, пробег, ремонты |
| `rptEmployeeDossier` | Mitarbeiterakte | Досье сотрудника |
| `rptEmployeeDossierDesc` | Nächster Schritt nach der Fahrzeugakte | Следующий шаг после досье машины |
| `rptSoon` | bald | скоро |
| `rptFuelExportDesc` | Monatssummen und Verbrauch pro Fahrzeug | Итоги по месяцам и расход по машинам |
| `rptRepairsExport` | Reparaturen | Ремонты |
| `rptRepairsExportDesc` | Arbeiten, Teile, Beträge, Rechnungsnummern | Работы, запчасти, суммы, номера счетов |
| `rptComplaintsExport` | Kundenbeschwerden | Жалобы заказчика |
| `rptComplaintsExportDesc` | Reklamationen nach Fahrern und Touren | Рекламации по водителям и турам |
| `rptAbsencesExport` | Urlaub und Abwesenheiten | Отпуска и отсутствия |
| `rptAbsencesExportDesc` | Urlaub, unbezahlter Urlaub und Krankmeldungen | Отпуска, за свой счёт и больничные |
| `rptTourenplanungDesc` | Tourenplan der Woche | План туров на неделю |
| `rptMarktzugangDesc` | Übersicht § 6 PostG für die Bundesnetzagentur | Шпаргалка § 6 PostG для Bundesnetzagentur |
| `rptSupportOnly` | Berichte lädst du nur in einer offenen Support-Sitzung herunter | Отчёты выгружаются только в открытой сессии поддержки |

- [ ] **Step 7: Проверка и коммит**

Run: `npx vitest run src/lib/reports src/lib/qa/section-rights.test.ts src/lib/i18n` → PASS. `npm run qa:map` (новая страница `/reports` в карте).

```bash
git add src/lib/reports/registry.ts src/lib/reports/registry.test.ts "src/app/(app)/reports/page.tsx" "src/app/(app)/tools/page.tsx" src/lib/qa/section-rights.test.ts src/lib/i18n/messages.ts qa/map.json
git commit -m "feat(reports): раздел «Отчёты» — реестр и хаб в «Инструментах»

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 7: Модель документа — типы, период, люди, подписи

Спек § 5.2, § 6.1, § 6.3, § 6.4. Только чистый код.

**Files:**
- Create: `src/lib/reports/document.ts`
- Create: `src/lib/reports/period.ts`, `src/lib/reports/period.test.ts`
- Create: `src/lib/reports/people.ts`, `src/lib/reports/people.test.ts`
- Create: `src/lib/reports/labels.ts`, `src/lib/reports/labels.test.ts`

**Interfaces:**
- Produces (дальше используют задачи 8–12):

```ts
// document.ts
export type EmptyReason = "not_recorded" | "none_in_period" | "not_applicable";
export type KeyValue = { label: string; value: string };
export type Tile = { label: string; value: string; note?: string };
export type ImageRef = { key: string; caption?: string };
export type KeyValueBlock = { kind: "kv"; rows: KeyValue[] };
export type TableBlock = { kind: "table"; columns: string[]; rows: (string | number | null)[][]; numeric?: boolean[] };
export type TimelineTone = "default" | "alert" | "repair";
export type TimelineItem = { date: string; kindLabel: string; tone: TimelineTone; text: string; images?: ImageRef[]; signature?: ImageRef; hash?: string };
export type TimelineBlock = { kind: "timeline"; items: TimelineItem[] };
export type ImageBlock = { kind: "images"; title?: string; images: ImageRef[] };
export type EmptyBlock = { kind: "empty"; reason: EmptyReason; text: string };
export type ReportBlock = KeyValueBlock | TableBlock | TimelineBlock | ImageBlock | EmptyBlock;
export type ReportSection = { id: string; title: string; internal: boolean; personal: boolean; blocks: ReportBlock[] };
export type ReportDocument = {
  locale: import("@/lib/i18n/messages").Locale;
  title: string; subject: string; period: string; generatedAt: string; company: string;
  summary: { tiles: Tile[]; facts: KeyValue[]; factsAsOf: string };
  contentsTitle: string; internalMark: string; pageLabel: string; // "Seite {n} von {total}"
  sections: ReportSection[];
};
export type ImageMap = Record<string, { mime: "image/png" | "image/jpeg"; data: Buffer }>;

// period.ts
export type ReportPeriod = { from: string | null; to: string | null };
export function eventInPeriod(date: string | null, p: ReportPeriod): boolean;
export function stateIntersects(start: string | null, end: string | null, p: ReportPeriod): boolean;
export function asOfDate(p: ReportPeriod, today: string): string;

// people.ts
export type PersonRow = { id: string; full_name: string; archive_reason: string | null };
export type PeopleOptions = { showNames: boolean; driverWord: string; deletedWord: string; unknownWord: string };
export function createPeople(rows: PersonRow[], opts: PeopleOptions): { name(id: string | null | undefined): string; isDeleted(id: string | null | undefined): boolean };
export const DSGVO_DELETED_REASON = "DSGVO Art. 17";

// labels.ts
export const VEHICLE_STATUS_KEY: Record<string, string>;
export const VEHICLE_DOC_KEY: Record<string, string>;
export const HANDOVER_REASON_KEY: Record<string, string>;
export const FAULT_KEY: Record<string, string>;
export function insuranceKindKey(kind: string): string;
```

- [ ] **Step 1: Типы документа**

Создать `src/lib/reports/document.ts` ровно с типами из блока Interfaces выше (с шапкой-комментарием: «Нейтральная структура отчёта: одна на PDF и Excel, поэтому содержание всегда совпадает. Рендереры про машину ничего не знают»).

- [ ] **Step 2: Тесты периода (падающие)**

```ts
// src/lib/reports/period.test.ts
import { describe, expect, it } from "vitest";
import { asOfDate, eventInPeriod, stateIntersects } from "./period";

const day = { from: "2026-08-03", to: "2026-08-03" };
const all = { from: null, to: null };

describe("период: события", () => {
  it("вся история — любое событие", () => expect(eventInPeriod("2019-01-01", all)).toBe(true));
  it("день ДТП — только этот день, включительно", () => {
    expect(eventInPeriod("2026-08-03", day)).toBe(true);
    expect(eventInPeriod("2026-08-02", day)).toBe(false);
  });
  it("событие без даты в период не попадает", () => expect(eventInPeriod(null, day)).toBe(false));
  it("метка времени сравнивается по дате", () => expect(eventInPeriod("2026-08-03T23:10:00+02:00", day)).toBe(true));
});

describe("период: состояния", () => {
  it("полис с января по декабрь действует в день ДТП", () => {
    expect(stateIntersects("2026-01-01", "2026-12-31", day)).toBe(true);
  });
  it("бессрочное закрепление с весны действует", () => expect(stateIntersects("2026-04-01", null, day)).toBe(true));
  it("полис кончился накануне — не действует", () => expect(stateIntersects("2025-08-01", "2026-08-02", day)).toBe(false));
  it("без начала — считается с сотворения мира", () => expect(stateIntersects(null, "2026-09-01", day)).toBe(true));
});

describe("факты сводки", () => {
  it("на конец периода, если задан", () => expect(asOfDate(day, "2026-09-15")).toBe("2026-08-03"));
  it("на сегодня, если вся история", () => expect(asOfDate(all, "2026-09-15")).toBe("2026-09-15"));
});
```
Run → FAIL.

- [ ] **Step 3: Период**

```ts
// src/lib/reports/period.ts
// События и состояния в периоде (спек досье § 6.1). Событие попадает, если его дата
// внутри; состояние (полис, документ, закрепление) — если его интервал пересекается
// с периодом. Иначе досье «на день ДТП» писало бы страховой «полиса нет».
export type ReportPeriod = { from: string | null; to: string | null };

const d = (v: string) => v.slice(0, 10);

export function eventInPeriod(date: string | null, p: ReportPeriod): boolean {
  if (!date) return false;
  const x = d(date);
  return (p.from === null || x >= p.from) && (p.to === null || x <= p.to);
}

export function stateIntersects(start: string | null, end: string | null, p: ReportPeriod): boolean {
  const s = start ? d(start) : null;
  const e = end ? d(end) : null;
  const startsBeforeEnd = p.to === null || s === null || s <= p.to;
  const endsAfterStart = p.from === null || e === null || e >= p.from;
  return startsBeforeEnd && endsAfterStart;
}

export function asOfDate(p: ReportPeriod, today: string): string {
  return p.to ?? today;
}
```
Run → PASS.

- [ ] **Step 4: Тесты людей (падающие)**

```ts
// src/lib/reports/people.test.ts
import { describe, expect, it } from "vitest";
import { createPeople, DSGVO_DELETED_REASON } from "./people";

const rows = [
  { id: "a", full_name: "Anna Nowak", archive_reason: null },
  { id: "b", full_name: "Petru Ionescu", archive_reason: null },
  { id: "x", full_name: "Gelöschte Person", archive_reason: DSGVO_DELETED_REASON },
];
const words = { driverWord: "Водитель", deletedWord: "сотрудник удалён", unknownWord: "—" };

describe("имена в досье", () => {
  it("с галочкой — имена как есть", () => {
    const p = createPeople(rows, { showNames: true, ...words });
    expect(p.name("a")).toBe("Anna Nowak");
  });
  it("без галочки — «Водитель N» по порядку первого появления, стабильно", () => {
    const p = createPeople(rows, { showNames: false, ...words });
    expect(p.name("b")).toBe("Водитель 1");
    expect(p.name("a")).toBe("Водитель 2");
    expect(p.name("b")).toBe("Водитель 1");
  });
  it("удалённый по ст. 17 — обезличен всегда, по признаку, а не по тексту имени", () => {
    expect(createPeople(rows, { showNames: true, ...words }).name("x")).toBe("сотрудник удалён");
    expect(createPeople(rows, { showNames: false, ...words }).isDeleted("x")).toBe(true);
  });
  it("неизвестный id и пусто — прочерк", () => {
    const p = createPeople(rows, { showNames: true, ...words });
    expect(p.name("nope")).toBe("—");
    expect(p.name(null)).toBe("—");
  });
});
```
Run → FAIL.

- [ ] **Step 5: Люди**

```ts
// src/lib/reports/people.ts
// Имена в досье (решение владельца 11, спек § 6.3). Без галочки «Имена водителей и
// подписи» — «Водитель N», нумерация по первому появлению и стабильна в документе.
// Удалённый по ст. 17 DSGVO — обезличен всегда; признак — archive_reason, а не текст
// «Gelöschte Person» (немецкий литерал попал бы в русский документ).
export const DSGVO_DELETED_REASON = "DSGVO Art. 17";

export type PersonRow = { id: string; full_name: string; archive_reason: string | null };
export type PeopleOptions = { showNames: boolean; driverWord: string; deletedWord: string; unknownWord: string };

export function createPeople(rows: PersonRow[], opts: PeopleOptions) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const pseudo = new Map<string, string>();
  const isDeleted = (id: string | null | undefined) => Boolean(id && byId.get(id)?.archive_reason === DSGVO_DELETED_REASON);
  return {
    isDeleted,
    name(id: string | null | undefined): string {
      if (!id || !byId.has(id)) return opts.unknownWord;
      if (isDeleted(id)) return opts.deletedWord;
      if (opts.showNames) return byId.get(id)!.full_name;
      if (!pseudo.has(id)) pseudo.set(id, `${opts.driverWord} ${pseudo.size + 1}`);
      return pseudo.get(id)!;
    },
  };
}
```
Run → PASS.

- [ ] **Step 6: Подписи enum → ключи (с тестом существования ключей)**

```ts
// src/lib/reports/labels.ts
// Подписи значений базы — существующие ключи экранов, а не вторые копии.
import { insuranceKindInfo } from "@/lib/insurance/kinds";

export const VEHICLE_STATUS_KEY: Record<string, string> = {
  active: "active", at_base: "atBase", in_maintenance: "inMaintenance", out_of_service: "outOfService", reserved: "reserved",
};
export const VEHICLE_DOC_KEY: Record<string, string> = {
  registration: "vdocRegistration", accounting_control: "vdocAccounting", insurance: "vdocInsurance", tuv_hu: "vdocTuvHu",
  leasing: "vdocLeasing", warranty: "vdocWarranty", maintenance_package: "vdocMaintenancePackage", other: "otherDoc",
};
export const HANDOVER_REASON_KEY: Record<string, string> = {
  scheduled: "replaceReasonScheduled", accident: "replaceReasonAccident", breakdown: "replaceReasonBreakdown",
  reassignment: "replaceReasonReassignment", other: "replaceReasonOther", archive_replacement: "rptReasonArchiveReplacement",
};
export const FAULT_KEY: Record<string, string> = { ours: "dmgFaultOurs", third_party: "dmgFaultThird", unknown: "dmgFaultUnknown" };

export function insuranceKindKey(kind: string): string {
  return insuranceKindInfo(kind)?.labelKey ?? "other";
}
```

```ts
// src/lib/reports/labels.test.ts
import { describe, expect, it } from "vitest";
import { messages } from "@/lib/i18n/messages";
import { FAULT_KEY, HANDOVER_REASON_KEY, VEHICLE_DOC_KEY, VEHICLE_STATUS_KEY } from "./labels";

describe("подписи досье — существующие ключи", () => {
  it("каждый ключ есть в словаре", () => {
    const keys = [...Object.values(VEHICLE_STATUS_KEY), ...Object.values(VEHICLE_DOC_KEY), ...Object.values(HANDOVER_REASON_KEY), ...Object.values(FAULT_KEY)];
    const missing = keys.filter((k) => !(k in messages.de));
    expect(missing).toEqual([]);
  });
});
```
Ключ `rptReasonArchiveReplacement`: de «Ersatz bei Ausflottung», ru «Замена при выводе из парка». Run → PASS после `i18n:add`.

- [ ] **Step 7: Коммит**

```bash
git add src/lib/reports/document.ts src/lib/reports/period.ts src/lib/reports/period.test.ts src/lib/reports/people.ts src/lib/reports/people.test.ts src/lib/reports/labels.ts src/lib/reports/labels.test.ts src/lib/i18n/messages.ts
git commit -m "feat(reports): модель документа, период, имена и подписи

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---
### Task 8: Параметры досье, тип данных, сборщик сервисным ключом

Спек § 5.1, § 6.2, § 8.

**Files:**
- Create: `src/lib/reports/vehicle/params.ts`, `src/lib/reports/vehicle/params.test.ts`
- Create: `src/lib/reports/vehicle/data.ts`
- Create: `src/lib/reports/vehicle/collect-server.ts`, `src/lib/reports/vehicle/collect.test.ts`

**Interfaces:**
- Consumes: `ReportPeriod` (задача 7), `readAll` (`src/lib/supabase/paged.ts`), `createAdminClient`.
- Produces:

```ts
// params.ts
export const VEHICLE_SECTIONS: readonly { id: VehicleSectionId; titleKey: string; descKey: string; internal: boolean; personal: boolean }[];
export type VehicleSectionId = "timeline" | "drivers" | "damage" | "odometer" | "repairs" | "service_plan" | "fuel" | "documents" | "insurance" | "inspections" | "statuses";
export type AttachmentLevel = "none" | "sketches" | "all";
export type DossierParams = { vehicleId: string; period: ReportPeriod; locale: Locale; format: "pdf" | "xlsx"; attachments: AttachmentLevel; showNames: boolean; sections: VehicleSectionId[] };
export function parseDossierParams(q: URLSearchParams, fallbackLocale: Locale): DossierParams | { error: "vehicle" | "period" | "format" | "sections" };

// data.ts
export type VehicleDossierData = { vehicle: VehicleRow; company: { id: string; name: string; timezone: string }; locationNames: Map<string, string>; people: PersonRow[]; assignments: AssignmentRow[]; handovers: HandoverRow[]; handoverSignatures: SignatureRow[]; handoverPhotos: HandoverPhotoRow[]; handoverHashes: { handover_id: string; report_html_sha256: string }[]; inspections: DamageInspectionRow[]; marks: DamageMarkRow[]; completions: CompletionRow[]; damageSignatures: SignatureRow[]; damageRepairs: DamageRepairRow[]; damageHashes: { inspection_id: string | null; sha256: string }[]; odometer: OdometerRow[]; repairs: RepairRow[]; repairParts: RepairPartRow[]; servicePlanItems: ServicePlanItem[]; servicePoints: VehicleServicePoint[]; fuel: FuelRow[]; fuelBefore: FuelRow | null; documents: DocumentRow[]; policies: PolicyRow[]; checks: CheckRow[]; statusEvents: StatusEventRow[]; moves: MoveRow[]; importRolledBack: boolean };

// collect-server.ts
export type DossierScope = { orgIds: string[]; companyId: string };
export async function collectVehicleDossier(db: AdminDb, scope: DossierScope, params: DossierParams): Promise<VehicleDossierData | null>;
```

- [ ] **Step 1: Тесты разбора параметров (падающие)**

```ts
// src/lib/reports/vehicle/params.test.ts
import { describe, expect, it } from "vitest";
import { parseDossierParams, VEHICLE_SECTIONS } from "./params";

const q = (s: string) => new URLSearchParams(s);
const V = "3f1c2a8e-7b1d-4c2e-9a10-000000000001";

describe("parseDossierParams", () => {
  it("минимум — машина: вся история, PDF, без вложений, без имён, язык по умолчанию, ни одного раздела", () => {
    expect(parseDossierParams(q(`vehicle=${V}`), "ru")).toEqual({
      vehicleId: V, period: { from: null, to: null }, locale: "ru", format: "pdf",
      attachments: "none", showNames: false, sections: [],
    });
  });
  it("разделы в порядке реестра, неизвестные отбрасываются", () => {
    const p = parseDossierParams(q(`vehicle=${V}&sections=fuel,timeline,bogus,drivers`), "de");
    expect("error" in p ? null : p.sections).toEqual(["timeline", "drivers", "fuel"]);
  });
  it("Excel сбрасывает вложения в none", () => {
    const p = parseDossierParams(q(`vehicle=${V}&format=xlsx&attachments=all`), "de");
    expect("error" in p ? null : p.attachments).toBe("none");
  });
  it("кривой id машины, дата или «с» позже «по» — ошибка", () => {
    expect(parseDossierParams(q("vehicle=abc"), "de")).toEqual({ error: "vehicle" });
    expect(parseDossierParams(q(`vehicle=${V}&from=2026-13-01`), "de")).toEqual({ error: "period" });
    expect(parseDossierParams(q(`vehicle=${V}&from=2026-09-02&to=2026-09-01`), "de")).toEqual({ error: "period" });
  });
  it("язык только из шести", () => {
    const p = parseDossierParams(q(`vehicle=${V}&locale=fr`), "pl");
    expect("error" in p ? null : p.locale).toBe("pl");
  });
  it("реестр разделов: внутренние — ремонты и топливо, личные — водители и ДТП", () => {
    expect(VEHICLE_SECTIONS.filter((s) => s.internal).map((s) => s.id)).toEqual(["repairs", "fuel"]);
    expect(VEHICLE_SECTIONS.filter((s) => s.personal).map((s) => s.id)).toEqual(["drivers", "damage"]);
  });
});
```
Run → FAIL.

- [ ] **Step 2: Параметры**

```ts
// src/lib/reports/vehicle/params.ts
import { LOCALES, type Locale } from "@/lib/i18n/messages";
import type { ReportPeriod } from "@/lib/reports/period";

export type VehicleSectionId = "timeline" | "drivers" | "damage" | "odometer" | "repairs" | "service_plan" | "fuel" | "documents" | "insurance" | "inspections" | "statuses";
export type AttachmentLevel = "none" | "sketches" | "all";
export type DossierParams = {
  vehicleId: string; period: ReportPeriod; locale: Locale; format: "pdf" | "xlsx";
  attachments: AttachmentLevel; showNames: boolean; sections: VehicleSectionId[];
};

/** Порядок в документе = порядок здесь (спек § 6.2). Сводка не раздел: она всегда. */
export const VEHICLE_SECTIONS: readonly { id: VehicleSectionId; titleKey: string; descKey: string; internal: boolean; personal: boolean }[] = [
  { id: "timeline", titleKey: "rptSecTimeline", descKey: "rptSecTimelineDesc", internal: false, personal: false },
  { id: "drivers", titleKey: "rptSecDrivers", descKey: "rptSecDriversDesc", internal: false, personal: true },
  { id: "damage", titleKey: "rptSecDamage", descKey: "rptSecDamageDesc", internal: false, personal: true },
  { id: "odometer", titleKey: "rptSecOdometer", descKey: "rptSecOdometerDesc", internal: false, personal: false },
  { id: "repairs", titleKey: "rptSecRepairs", descKey: "rptSecRepairsDesc", internal: true, personal: false },
  { id: "service_plan", titleKey: "rptSecServicePlan", descKey: "rptSecServicePlanDesc", internal: false, personal: false },
  { id: "fuel", titleKey: "rptSecFuel", descKey: "rptSecFuelDesc", internal: true, personal: false },
  { id: "documents", titleKey: "rptSecDocuments", descKey: "rptSecDocumentsDesc", internal: false, personal: false },
  { id: "insurance", titleKey: "rptSecInsurance", descKey: "rptSecInsuranceDesc", internal: false, personal: false },
  { id: "inspections", titleKey: "rptSecInspections", descKey: "rptSecInspectionsDesc", internal: false, personal: false },
  { id: "statuses", titleKey: "rptSecStatuses", descKey: "rptSecStatusesDesc", internal: false, personal: false },
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export function parseDossierParams(q: URLSearchParams, fallbackLocale: Locale): DossierParams | { error: "vehicle" | "period" | "format" | "sections" } {
  const vehicleId = q.get("vehicle") ?? "";
  if (!UUID.test(vehicleId)) return { error: "vehicle" };
  const from = q.get("from") || null;
  const to = q.get("to") || null;
  if ((from && !ISO.test(from)) || (to && !ISO.test(to)) || (from && to && from > to)) return { error: "period" };
  const fmt = q.get("format") ?? "pdf";
  if (fmt !== "pdf" && fmt !== "xlsx") return { error: "format" };
  const loc = q.get("locale");
  const locale = (LOCALES as string[]).includes(loc ?? "") ? (loc as Locale) : fallbackLocale;
  const att = q.get("attachments");
  const attachments: AttachmentLevel = fmt === "xlsx" ? "none" : att === "sketches" || att === "all" ? att : "none";
  const wanted = new Set((q.get("sections") ?? "").split(",").filter(Boolean));
  const sections = VEHICLE_SECTIONS.map((s) => s.id).filter((id) => wanted.has(id));
  return { vehicleId, period: { from, to }, locale, format: fmt, attachments, showNames: q.get("names") === "1", sections };
}
```
Run → PASS.

- [ ] **Step 3: Тип сырых данных**

`src/lib/reports/vehicle/data.ts` — тип `VehicleDossierData` из Interfaces и строки таблиц. Каждый тип строки — ровно колонки, которые выбирает сборщик (разведка 15.09 дала полные списки колонок; ниже — выбираемые):

```ts
import type { PersonRow } from "@/lib/reports/people";
import type { ServicePlanItem, VehicleServicePoint } from "@/types/database";

export type VehicleRow = { id: string; organization_id: string; fleet_number: string; plate_number: string; make: string | null; model: string | null; year: number | null; vin: string | null; current_odometer: number; status: string; fuel_type: "diesel" | "petrol" | "electric" | null; assigned_employee_id: string | null; is_archived: boolean; archived_at: string | null; created_at: string };
export type AssignmentRow = { id: string; employee_id: string; assigned_at: string; released_at: string | null; start_known: boolean };
export type HandoverRow = { id: string; from_employee_id: string | null; to_employee_id: string | null; odometer_km: number | null; reason: string; reason_note: string; fuel_percent: number | null; submitted_at: string | null };
export type SignatureRow = { id: string; parent_id: string; role: string; signer_employee_id: string | null; signature_path: string; signed_at: string };
export type HandoverPhotoRow = { id: string; handover_id: string; photo_path: string; note: string };
export type DamageInspectionRow = { id: string; status: string; created_at: string; submitted_at: string | null };
export type DamageMarkRow = { id: string; inspection_id: string; view: string; zone_id: string | null; label: string; severity: string | null; comment: string | null; photo_url: string | null; damage_type: string | null; mark_kind: string; points: unknown };
export type CompletionRow = { inspection_id: string; fault: "ours" | "third_party" | "unknown"; culprit_employee_id: string | null; other_party_name: string; other_party_plate: string; other_party_insurer: string; repair_cost_estimate: number | null };
export type DamageRepairRow = { id: string; repaired_at: string | null; actual_cost: number | null; note: string; mark_ids: string[] };
export type OdometerRow = { odometer: number; recorded_at: string; source: "manual" | "telematics" | "handover" };
export type RepairRow = { id: string; occurred_on: string; description: string; status: string; labor_cost: number; odometer: number | null; invoice_number: string; is_external: boolean; service_name: string };
export type RepairPartRow = { repair_id: string; name: string; cost: number };
export type FuelRow = { period_month: string; odometer: number; liters: number };
export type DocumentRow = { doc_type: string; number: string | null; issued_on: string | null; expires_on: string | null; file_path: string | null };
export type PolicyRow = { id: string; organization_id: string; scope: "company" | "fleet" | "vehicle"; vehicle_id: string | null; kind: string; insurer: string; policy_number: string; starts_on: string | null; expires_on: string | null; status: "active" | "cancelled" | "expired"; coverage_amount: number | null; deductible: number | null };
export type CheckRow = { inspected_on: string; odometer: number | null; condition: number | null; notes: string | null };
export type StatusEventRow = { previous_status: string | null; new_status: string; event_type: string; created_at: string };
export type MoveRow = { created_at: string; from: string | null; to: string | null };

export type VehicleDossierData = { /* поля из Interfaces */ };
```
(Поле `VehicleDossierData` — дословно список из Interfaces; `locationNames: Map<string, string>` — id организации → имя локации для переездов и полисов парка.)

- [ ] **Step 4: Тест границы сборщика (падающий)**

Подделка клиента записывает фильтры каждого запроса (тот же приём, что `src/lib/personnel/release-server.test.ts`):

```ts
// src/lib/reports/vehicle/collect.test.ts
import { describe, expect, it } from "vitest";
import { collectVehicleDossier } from "./collect-server";

type Call = { table: string; filters: [string, string, unknown][] };

function fakeDb(vehicleOrg: string | null) {
  const calls: Call[] = [];
  const builder = (table: string) => {
    const call: Call = { table, filters: [] };
    calls.push(call);
    const b: Record<string, unknown> = {};
    const chain = (op: string) => (col: string, val: unknown) => { call.filters.push([op, col, val]); return b; };
    Object.assign(b, {
      select: () => b, order: () => b, range: () => b, limit: () => b,
      eq: chain("eq"), in: chain("in"), is: chain("is"), gte: chain("gte"), lte: chain("lte"), lt: chain("lt"), or: chain("or"),
      maybeSingle: async () => ({ data: table === "vehicles" && vehicleOrg ? { id: "veh", organization_id: vehicleOrg, assigned_employee_id: null } : null, error: null }),
      then: (res: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(res),
    });
    return b;
  };
  return { db: { from: builder, storage: {} } as never, calls };
}

const params = { vehicleId: "veh", period: { from: null, to: null }, locale: "de" as const, format: "pdf" as const, attachments: "none" as const, showNames: false, sections: [] };

describe("сборщик досье: граница", () => {
  it("машина вне разрешённых локаций — null, дальше запросов нет", async () => {
    const { db, calls } = fakeDb("org-foreign");
    expect(await collectVehicleDossier(db, { orgIds: ["org-a"], companyId: "org-a" }, params)).toBeNull();
    expect(calls.map((c) => c.table)).toEqual(["vehicles"]);
  });
  it("первый запрос машины ограничен разрешёнными локациями", async () => {
    const { db, calls } = fakeDb("org-a");
    await collectVehicleDossier(db, { orgIds: ["org-a"], companyId: "org-a" }, params);
    expect(calls[0].filters).toContainEqual(["in", "organization_id", ["org-a"]]);
  });
  it("каждый запрос дочерних таблиц машины несёт vehicle_id или id родителя и организацию", async () => {
    const { db, calls } = fakeDb("org-a");
    await collectVehicleDossier(db, { orgIds: ["org-a"], companyId: "org-a" }, params);
    const scoped = calls.slice(1).filter((c) => !["employees", "organizations", "service_plan_items", "vehicle_service_points"].includes(c.table));
    for (const c of scoped) {
      expect(c.filters.some(([, col]) => col === "organization_id"), `${c.table} без organization_id`).toBe(true);
    }
  });
});
```
Run → FAIL.

- [ ] **Step 5: Сборщик**

```ts
// src/lib/reports/vehicle/collect-server.ts
// Сборщик досье машины (спек § 8). Сервисный ключ, ПОСЛЕ гарда canExportReports.
// Граница — только здесь: машина ищется в разрешённых локациях (scope.orgIds);
// дочерние строки машины фильтруются по организации машины. Исключения: имена
// сотрудников и имена локаций — по компании; регламент — по company_id.
import { readAll } from "@/lib/supabase/paged";
import type { createAdminClient } from "@/lib/supabase/admin";
import type { DossierParams } from "./params";
import type { VehicleDossierData } from "./data";

export type AdminDb = ReturnType<typeof createAdminClient>;
export type DossierScope = { orgIds: string[]; companyId: string };

export async function collectVehicleDossier(db: AdminDb, scope: DossierScope, params: DossierParams): Promise<VehicleDossierData | null> {
  const { data: vehicle } = await db
    .from("vehicles")
    .select("id, organization_id, fleet_number, plate_number, make, model, year, vin, current_odometer, status, fuel_type, assigned_employee_id, is_archived, archived_at, created_at")
    .eq("id", params.vehicleId)
    .in("organization_id", scope.orgIds)
    .maybeSingle();
  if (!vehicle) return null;
  const org = vehicle.organization_id as string;
  const vid = vehicle.id as string;
  const page = <T,>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) => readAll<T>(build);

  const [companyOrgs, assignments, handovers, inspections, odometer, repairs, fuel, documents, policies, checks, statusEvents, points] = await Promise.all([
    db.from("organizations").select("id, name, location_name, parent_id, timezone").or(`id.eq.${scope.companyId},parent_id.eq.${scope.companyId}`),
    page((f, t) => db.from("vehicle_assignments").select("id, employee_id, assigned_at, released_at, start_known").eq("organization_id", org).eq("vehicle_id", vid).order("assigned_at").order("id").range(f, t)),
    page((f, t) => db.from("vehicle_handovers").select("id, from_employee_id, to_employee_id, odometer_km, reason, reason_note, fuel_percent, submitted_at").eq("organization_id", org).eq("vehicle_id", vid).eq("status", "submitted").order("submitted_at").order("id").range(f, t)),
    page((f, t) => db.from("vehicle_damage_inspections").select("id, status, created_at, submitted_at").eq("organization_id", org).eq("vehicle_id", vid).neq("status", "draft").order("created_at").order("id").range(f, t)),
    page((f, t) => db.from("vehicle_odometer_entries").select("odometer, recorded_at, source").eq("organization_id", org).eq("vehicle_id", vid).order("recorded_at").order("id").range(f, t)),
    page((f, t) => db.from("repairs").select("id, occurred_on, description, status, labor_cost, odometer, invoice_number, is_external, service_name").eq("organization_id", org).eq("vehicle_id", vid).order("occurred_on").order("id").range(f, t)),
    page((f, t) => db.from("fuel_entries").select("period_month, odometer, liters").eq("organization_id", org).eq("vehicle_id", vid).order("period_month").order("id").range(f, t)),
    page((f, t) => db.from("vehicle_documents").select("doc_type, number, issued_on, expires_on, file_path").eq("organization_id", org).eq("vehicle_id", vid).order("issued_on").order("id").range(f, t)),
    page((f, t) => db.from("insurance_policies").select("id, organization_id, scope, vehicle_id, kind, insurer, policy_number, starts_on, expires_on, status, coverage_amount, deductible").in("organization_id", scope.orgIds).in("scope", ["vehicle", "fleet"]).order("starts_on").order("id").range(f, t)),
    page((f, t) => db.from("vehicle_inspections").select("inspected_on, odometer, condition, notes").eq("organization_id", org).eq("vehicle_id", vid).order("inspected_on").order("id").range(f, t)),
    page((f, t) => db.from("vehicle_status_events").select("previous_status, new_status, event_type, created_at").eq("organization_id", org).eq("vehicle_id", vid).order("created_at").order("id").range(f, t)),
    page((f, t) => db.from("vehicle_service_points").select("*").eq("company_id", scope.companyId).eq("vehicle_id", vid).order("item_id").range(f, t)),
  ]);
  const must = <T,>(table: string, r: { data: T[] | null; error: { message: string } | null }): T[] => {
    if (r.error) throw new Error(`dossier: ${table}: ${r.error.message}`);
    return r.data ?? [];
  };
  const orgRows = must("organizations", companyOrgs);
  const companyOrgIds = orgRows.map((o) => o.id as string);
  const company = orgRows.find((o) => o.id === scope.companyId);
  const handoverRows = must("vehicle_handovers", handovers);
  const inspectionRows = must("vehicle_damage_inspections", inspections);
  const repairRows = must("repairs", repairs);
  const hIds = handoverRows.map((h) => h.id as string);
  const iIds = inspectionRows.map((i) => i.id as string);
  const rIds = repairRows.map((r) => r.id as string);
  const none = Promise.resolve({ data: [], error: null });

  // Второй круг: дочерние строки по id родителей первого круга. Пустые id — без запроса
  // (PostgREST на `in.()` отвечает ошибкой разбора).
  const [hSigs, hPhotos, hHashes, marks, completions, dSigs, dRepairs, dHashes, parts, planItems, employees, fuelBefore, snaps, moves] = await Promise.all([
    hIds.length ? page((f, t) => db.from("vehicle_handover_signatures").select("id, handover_id, role, signer_employee_id, signature_path, signed_at").eq("organization_id", org).in("handover_id", hIds).order("signed_at").order("id").range(f, t)) : none,
    hIds.length ? page((f, t) => db.from("vehicle_handover_photos").select("id, handover_id, photo_path, note").eq("organization_id", org).in("handover_id", hIds).order("created_at").order("id").range(f, t)) : none,
    hIds.length ? page((f, t) => db.from("vehicle_handover_report_hashes").select("handover_id, report_html_sha256").eq("organization_id", org).in("handover_id", hIds).order("created_at").order("id").range(f, t)) : none,
    iIds.length ? page((f, t) => db.from("vehicle_damage_marks").select("id, inspection_id, view, zone_id, label, severity, comment, photo_url, damage_type, mark_kind, points").eq("organization_id", org).in("inspection_id", iIds).order("created_at").order("id").range(f, t)) : none,
    iIds.length ? page((f, t) => db.from("vehicle_damage_inspection_completions").select("inspection_id, fault, culprit_employee_id, other_party_name, other_party_plate, other_party_insurer, repair_cost_estimate").eq("organization_id", org).in("inspection_id", iIds).order("created_at").order("id").range(f, t)) : none,
    iIds.length ? page((f, t) => db.from("vehicle_damage_signatures").select("id, inspection_id, role, signer_employee_id, signature_path, signed_at").eq("organization_id", org).in("inspection_id", iIds).order("signed_at").order("id").range(f, t)) : none,
    page((f, t) => db.from("vehicle_damage_repairs").select("id, repaired_at, actual_cost, note").eq("organization_id", org).eq("vehicle_id", vid).order("repaired_at").order("id").range(f, t)),
    iIds.length ? page((f, t) => db.from("vehicle_damage_report_hashes").select("inspection_id, sha256").eq("organization_id", org).in("inspection_id", iIds).order("created_at").order("id").range(f, t)) : none,
    rIds.length ? page((f, t) => db.from("repair_parts").select("repair_id, name, cost").eq("organization_id", org).in("repair_id", rIds).order("created_at").order("id").range(f, t)) : none,
    page((f, t) => db.from("service_plan_items").select("*").eq("company_id", scope.companyId).order("title").order("id").range(f, t)),
    page((f, t) => db.from("employees").select("id, full_name, archive_reason").in("organization_id", companyOrgIds).order("id").range(f, t)),
    params.period.from
      ? db.from("fuel_entries").select("period_month, odometer, liters").eq("organization_id", org).eq("vehicle_id", vid).lt("period_month", params.period.from).order("period_month", { ascending: false }).limit(1)
      : Promise.resolve({ data: [], error: null }),
    vehicle.is_archived
      ? page((f, t) => db.from("import_row_snapshots").select("run_id").in("organization_id", companyOrgIds).eq("table_name", "vehicles").eq("record_id", vid).is("before", null).order("id").range(f, t))
      : none,
    // Переезд пишется в журнал ОБЕИХ локаций (depots.ts moveTo), поэтому — по всей компании, с дедупликацией ниже.
    page((f, t) => db.from("audit_log").select("created_at, payload").in("organization_id", companyOrgIds).eq("entity_type", "vehicle").eq("entity_id", vid).eq("action", "moved_location").order("created_at").order("id").range(f, t)),
  ]);

  // Позиции ремонтов повреждений — по id ремонтов (у позиции нет vehicle_id).
  const dRepairRows = must("vehicle_damage_repairs", dRepairs) as { id: string; repaired_at: string | null; actual_cost: number | null; note: string }[];
  const drIds = dRepairRows.map((r) => r.id);
  const items = drIds.length
    ? must("vehicle_damage_repair_items", await page<{ repair_id: string; mark_id: string }>((f, t) => db.from("vehicle_damage_repair_items").select("repair_id, mark_id").eq("organization_id", org).in("repair_id", drIds).order("id").range(f, t)))
    : [];

  // Откат импорта: машина создана загрузкой, которую потом откатили.
  const runIds = [...new Set(must<{ run_id: string }>("import_row_snapshots", snaps).map((s) => s.run_id))];
  let importRolledBack = false;
  if (runIds.length) {
    const { data: runs, error } = await db.from("import_runs").select("id").in("id", runIds).not("rolled_back_at", "is", null).limit(1);
    if (error) throw new Error(`dossier: import_runs: ${error.message}`);
    importRolledBack = (runs ?? []).length > 0;
  }

  const toSig = (rows: Record<string, unknown>[], parent: "handover_id" | "inspection_id") =>
    rows.map((r) => ({ id: r.id as string, parent_id: r[parent] as string, role: r.role as string, signer_employee_id: (r.signer_employee_id as string | null) ?? null, signature_path: r.signature_path as string, signed_at: r.signed_at as string }));

  const moveRows = must<{ created_at: string; payload: Record<string, unknown> | null }>("audit_log", moves);
  const fuelPrev = must("fuel_entries", fuelBefore as { data: FuelRow[] | null; error: { message: string } | null });

  return {
    vehicle: vehicle as VehicleRow,
    company: { id: scope.companyId, name: (company?.name as string) ?? "", timezone: (company?.timezone as string) ?? "Europe/Berlin" },
    locationNames: new Map(orgRows.map((o) => [o.id as string, ((o.location_name as string | null) || (o.name as string))])),
    people: must("employees", employees) as PersonRow[],
    assignments: must("vehicle_assignments", assignments) as AssignmentRow[],
    handovers: handoverRows as HandoverRow[],
    handoverSignatures: toSig(must("vehicle_handover_signatures", hSigs), "handover_id"),
    handoverPhotos: must("vehicle_handover_photos", hPhotos) as HandoverPhotoRow[],
    handoverHashes: must("vehicle_handover_report_hashes", hHashes) as { handover_id: string; report_html_sha256: string }[],
    inspections: inspectionRows as DamageInspectionRow[],
    marks: must("vehicle_damage_marks", marks) as DamageMarkRow[],
    completions: must("vehicle_damage_inspection_completions", completions) as CompletionRow[],
    damageSignatures: toSig(must("vehicle_damage_signatures", dSigs), "inspection_id"),
    damageRepairs: dRepairRows.map((r) => ({ ...r, mark_ids: items.filter((i) => i.repair_id === r.id).map((i) => i.mark_id) })),
    damageHashes: must("vehicle_damage_report_hashes", dHashes) as { inspection_id: string | null; sha256: string }[],
    odometer: must("vehicle_odometer_entries", odometer) as OdometerRow[],
    repairs: repairRows as RepairRow[],
    repairParts: must("repair_parts", parts) as RepairPartRow[],
    servicePlanItems: must("service_plan_items", planItems) as ServicePlanItem[],
    servicePoints: must("vehicle_service_points", points) as VehicleServicePoint[],
    fuel: must("fuel_entries", fuel) as FuelRow[],
    fuelBefore: fuelPrev[0] ?? null,
    documents: must("vehicle_documents", documents) as DocumentRow[],
    policies: must("insurance_policies", policies) as PolicyRow[],
    checks: must("vehicle_inspections", checks) as CheckRow[],
    statusEvents: must("vehicle_status_events", statusEvents) as StatusEventRow[],
    moves: [...new Map(moveRows.map((m) => {
      const from = typeof m.payload?.from === "string" ? m.payload.from : null;
      const to = typeof m.payload?.to === "string" ? m.payload.to : null;
      return [`${m.created_at.slice(0, 19)}|${from}|${to}`, { created_at: m.created_at, from, to }] as const;
    })).values()],
    importRolledBack,
  };
}
```
Импорты вверху файла дополнить: `import type { PersonRow } from "@/lib/reports/people";`, `import type { ServicePlanItem, VehicleServicePoint } from "@/types/database";` и все типы строк из `./data`. Ключи переезда `from`/`to` — ответ `move_vehicle_to_location` (132), записанный `moveTo` в `src/lib/actions/depots.ts` в журнал обеих локаций; колонки `organizations.location_name` и `timezone` есть в `src/types/database.ts` (сверено 15.09).

Run: `npx vitest run src/lib/reports/vehicle/collect.test.ts` → PASS. `npx vitest run src/lib/qa/unbounded-select.test.ts` → PASS (все выборки растущих таблиц через `readAll` с `.range`).

- [ ] **Step 6: Прогон на локальной базе**

Скрипт в scratchpad (`tsx`), сервисный ключ из `.env.local`, машина сида с водителем: `collectVehicleDossier` → вывести длины массивов. Expected: `assignments ≥ 1`, `handovers ≥ 1`, у машины без истории — пустые массивы без ошибок. Затем в прод-сборке перевезти машину сида в другую локацию и обратно (карточка машины → «⋯» → переезд) и прогнать снова: `moves.length === 2`, а не 4.

- [ ] **Step 7: Коммит**

```bash
git add src/lib/reports/vehicle/params.ts src/lib/reports/vehicle/params.test.ts src/lib/reports/vehicle/data.ts src/lib/reports/vehicle/collect-server.ts src/lib/reports/vehicle/collect.test.ts
git commit -m "feat(reports): параметры досье и сборщик данных в границах локаций

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---
### Task 9: Построители разделов, часть 1 — сводка, водители, повреждения, пробег

Спек § 6.2–6.4. Только чистые функции; каждая получает `VehicleDossierData`, `DossierParams` и контекст.

**Files:**
- Create: `src/lib/reports/vehicle/context.ts`
- Create: `src/lib/reports/vehicle/build-summary.ts`, `build-drivers.ts`, `build-damage.ts`, `build-odometer.ts`
- Create: `src/lib/reports/vehicle/fixtures.ts` (данные для тестов)
- Create: `src/lib/reports/vehicle/build-part1.test.ts`

**Interfaces:**
- Consumes: `ReportSection`, `EmptyBlock`, `Tile`, `KeyValue` (задача 7), `eventInPeriod`, `stateIntersects`, `asOfDate`, `createPeople`, подписи из `labels.ts`, `VehicleDossierData`, `DossierParams`.
- Produces:

```ts
// context.ts
export type BuildContext = {
  tr: (key: string, params?: Record<string, string | number>) => string;
  date: (iso: string | null) => string;      // формат даты в языке документа
  number: (n: number, digits?: number) => string;
  today: string;                              // YYYY-MM-DD в поясе компании
  people: ReturnType<typeof import("@/lib/reports/people").createPeople>;
};
export function makeContext(locale: Locale, timezone: string, today: string, people: BuildContext["people"]): BuildContext;
export function emptyBlock(ctx: BuildContext, reason: EmptyReason, note?: string): EmptyBlock;
export function emptyReason(allRows: number, inPeriodRows: number): EmptyReason | null;

// build-*.ts
export function buildSummary(data: VehicleDossierData, params: DossierParams, ctx: BuildContext): ReportDocument["summary"];
export function buildDrivers(data, params, ctx): ReportSection;
export function buildDamage(data, params, ctx): { section: ReportSection; images: ImageRequest[] };
export function buildOdometer(data, params, ctx): ReportSection;
export type ImageRequest = { key: string; bucket: "damage-photos" | "signatures"; path: string; kind: "photo" | "signature" } | { key: string; kind: "sketch"; view: string; markIds: string[] };
```

- [ ] **Step 1: Фикстуры**

`src/lib/reports/vehicle/fixtures.ts` — фабрика `dossierFixture(over?: Partial<VehicleDossierData>): VehicleDossierData` c машиной `Sprinter`, пустыми массивами по умолчанию, `company.timezone = "Europe/Berlin"`, людьми `a` (Anna Nowak), `b` (Petru Ionescu), `x` (удалён, `archive_reason: "DSGVO Art. 17"`); и `ctxFixture(showNames = false)` = `makeContext("ru", "Europe/Berlin", "2026-09-15", createPeople(people, { showNames, driverWord: "Водитель", deletedWord: "сотрудник удалён", unknownWord: "—" }))`, где `tr` возвращает сам ключ, а параметры дописывает как `key(a=1)` — тесты сравнивают ключи, а не переводы.

- [ ] **Step 2: Падающие тесты**

```ts
// src/lib/reports/vehicle/build-part1.test.ts
import { describe, expect, it } from "vitest";
import { dossierFixture, ctxFixture } from "./fixtures";
import { buildSummary } from "./build-summary";
import { buildDrivers } from "./build-drivers";
import { buildDamage } from "./build-damage";
import { buildOdometer } from "./build-odometer";
import { emptyReason } from "./context";

const base = { vehicleId: "veh", period: { from: null, to: null }, locale: "ru" as const, format: "pdf" as const, attachments: "none" as const, showNames: false, sections: [] as never[] };

describe("пустота — три вида", () => {
  it("нет записей вообще / нет в периоде / есть", () => {
    expect(emptyReason(0, 0)).toBe("not_recorded");
    expect(emptyReason(5, 0)).toBe("none_in_period");
    expect(emptyReason(5, 2)).toBeNull();
  });
});

describe("сводка", () => {
  it("машина из импорта без года, VIN и пробега — прочерк «не внесён», а не 0 км", () => {
    const data = dossierFixture({ vehicle: { ...dossierFixture().vehicle, year: null, vin: null, current_odometer: 0 } });
    const s = buildSummary(data, base, ctxFixture());
    expect(s.facts.find((f) => f.label === "vin")?.value).toBe("rptNotRecorded");
    expect(s.tiles.find((t) => t.label === "rptTileOdometer")?.value).toBe("rptNotRecorded");
  });
  it("сумма ремонтов и расход в сводке — только при отмеченных разделах", () => {
    const data = dossierFixture({ repairs: [{ id: "r1", occurred_on: "2026-05-01", description: "Öl", status: "done", labor_cost: 100, odometer: null, invoice_number: "", is_external: false, service_name: "" }] });
    const without = buildSummary(data, base, ctxFixture());
    expect(without.tiles.some((t) => t.label === "rptTileRepairs")).toBe(false);
    const withRepairs = buildSummary(data, { ...base, sections: ["repairs"] }, ctxFixture());
    expect(withRepairs.tiles.some((t) => t.label === "rptTileRepairs")).toBe(true);
  });
  it("осмотры повреждений — разбивка вины, без слова «ДТП» и без «наша вина: 0» у старых", () => {
    const data = dossierFixture({
      inspections: [{ id: "i1", status: "submitted", created_at: "2026-07-28T10:00:00Z", submitted_at: "2026-07-28T11:00:00Z" }],
      completions: [{ inspection_id: "i1", fault: "unknown", culprit_employee_id: null, other_party_name: "", other_party_plate: "", other_party_insurer: "", repair_cost_estimate: null }],
    });
    const tile = buildSummary(data, base, ctxFixture()).tiles.find((t) => t.label === "rptTileDamage");
    expect(tile?.value).toBe("1");
    expect(tile?.note).toBe("rptFaultSplit(ours=0,third=0,unknown=1)");
  });
  it("факты на конец периода и подпись об этом", () => {
    const s = buildSummary(dossierFixture(), { ...base, period: { from: "2026-08-03", to: "2026-08-03" } }, ctxFixture());
    expect(s.factsAsOf).toBe("rptFactsAsOf(date=2026-08-03)");
  });
  it("архивная машина — «выведена из парка», а не статус", () => {
    const v = { ...dossierFixture().vehicle, is_archived: true, archived_at: "2026-09-01T08:00:00Z", status: "out_of_service" };
    const s = buildSummary(dossierFixture({ vehicle: v }), base, ctxFixture());
    expect(s.facts.find((f) => f.label === "status")?.value).toBe("rptArchivedOn(date=2026-09-01)");
  });
});

describe("водители", () => {
  const assignments = [
    { id: "1", employee_id: "b", assigned_at: "2026-01-10T08:00:00Z", released_at: "2026-06-30T17:00:00Z", start_known: true },
    { id: "2", employee_id: "a", assigned_at: "2026-09-15T00:00:00Z", released_at: null, start_known: false },
  ];
  it("без галочки имён — «Водитель N», начало не записано подписано", () => {
    const sec = buildDrivers(dossierFixture({ assignments }), { ...base, sections: ["drivers"] }, ctxFixture(false));
    const table = sec.blocks.find((b) => b.kind === "table");
    expect(table && table.kind === "table" ? table.rows.map((r) => r[0]) : []).toEqual(["Водитель 1", "Водитель 2"]);
    expect(table && table.kind === "table" ? table.rows[1][1] : null).toBe("rptStartNotRecorded");
  });
  it("пересекающиеся закрепления помечены", () => {
    const overlap = [
      { id: "1", employee_id: "b", assigned_at: "2026-01-10T08:00:00Z", released_at: null, start_known: true },
      { id: "2", employee_id: "a", assigned_at: "2026-03-01T08:00:00Z", released_at: null, start_known: true },
    ];
    const sec = buildDrivers(dossierFixture({ assignments: overlap }), { ...base, sections: ["drivers"] }, ctxFixture(true));
    const t = sec.blocks.find((b) => b.kind === "table");
    expect(t && t.kind === "table" ? t.rows.some((r) => r.includes("rptOverlap")) : false).toBe(true);
  });
  it("удалённый по ст. 17 — обезличен при любой галочке", () => {
    const sec = buildDrivers(dossierFixture({ assignments: [{ id: "1", employee_id: "x", assigned_at: "2026-01-01T00:00:00Z", released_at: null, start_known: true }] }), { ...base, sections: ["drivers"] }, ctxFixture(true));
    const t = sec.blocks.find((b) => b.kind === "table");
    expect(t && t.kind === "table" ? t.rows[0][0] : null).toBe("сотрудник удалён");
  });
  it("нет закреплений вовсе — «в KEPwise не внесено»", () => {
    const sec = buildDrivers(dossierFixture(), { ...base, sections: ["drivers"] }, ctxFixture());
    expect(sec.blocks).toEqual([{ kind: "empty", reason: "not_recorded", text: "rptEmptyNotRecorded" }]);
  });
});

describe("повреждения", () => {
  const inspections = [{ id: "i1", status: "submitted", created_at: "2026-07-28T10:00:00Z", submitted_at: "2026-07-28T11:00:00Z" }];
  const completions = [{ inspection_id: "i1", fault: "third_party" as const, culprit_employee_id: "a", other_party_name: "Max Muster", other_party_plate: "M-XY 4411", other_party_insurer: "HUK", repair_cost_estimate: 1200 }];
  const marks = [{ id: "m1", inspection_id: "i1", view: "rear", zone_id: null, label: "1", severity: "medium", comment: null, photo_url: "org/damage-marks/p.jpg", damage_type: "dent", mark_kind: "point", points: [{ x: 10, y: 10 }] }];
  it("без галочки имён данные второй стороны скрыты", () => {
    const { section } = buildDamage(dossierFixture({ inspections, completions, marks }), { ...base, sections: ["damage"] }, ctxFixture(false));
    expect(JSON.stringify(section)).not.toContain("M-XY 4411");
    expect(JSON.stringify(section)).not.toContain("Max Muster");
  });
  it("с галочкой — видны", () => {
    const { section } = buildDamage(dossierFixture({ inspections, completions, marks }), { ...base, showNames: true, sections: ["damage"] }, ctxFixture(true));
    expect(JSON.stringify(section)).toContain("M-XY 4411");
  });
  it("вложения: none — ни одной картинки; sketches — эскиз; all — эскиз и фото", () => {
    const d = dossierFixture({ inspections, completions, marks });
    expect(buildDamage(d, { ...base, sections: ["damage"] }, ctxFixture()).images).toEqual([]);
    expect(buildDamage(d, { ...base, attachments: "sketches", sections: ["damage"] }, ctxFixture()).images.map((i) => i.kind)).toEqual(["sketch"]);
    expect(buildDamage(d, { ...base, attachments: "all", sections: ["damage"] }, ctxFixture()).images.map((i) => i.kind).sort()).toEqual(["photo", "sketch"]);
  });
});

describe("пробег", () => {
  it("в PDF телематика сводится по месяцам, ручные — все; в Excel — все строки", () => {
    const odometer = [
      { odometer: 1000, recorded_at: "2026-08-01T02:00:00Z", source: "telematics" as const },
      { odometer: 1400, recorded_at: "2026-08-15T02:00:00Z", source: "telematics" as const },
      { odometer: 1500, recorded_at: "2026-08-20T12:00:00Z", source: "manual" as const },
      { odometer: 2100, recorded_at: "2026-09-02T02:00:00Z", source: "telematics" as const },
    ];
    const rowsOf = (fmt: "pdf" | "xlsx") => {
      const t = buildOdometer(dossierFixture({ odometer }), { ...base, format: fmt, sections: ["odometer"] }, ctxFixture()).blocks.find((b) => b.kind === "table");
      return t && t.kind === "table" ? t.rows.length : 0;
    };
    expect(rowsOf("pdf")).toBe(3); // авг-телематика (последнее), ручное, сент-телематика
    expect(rowsOf("xlsx")).toBe(4);
  });
});
```
Run → FAIL.

- [ ] **Step 3: Контекст**

```ts
// src/lib/reports/vehicle/context.ts
import { intlLocale } from "@/lib/i18n/datetime";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import type { EmptyBlock, EmptyReason } from "@/lib/reports/document";
import type { createPeople } from "@/lib/reports/people";

export type BuildContext = {
  tr: (key: string, params?: Record<string, string | number>) => string;
  date: (iso: string | null) => string;
  number: (n: number, digits?: number) => string;
  today: string;
  people: ReturnType<typeof createPeople>;
};

export function makeContext(locale: Locale, timezone: string, today: string, people: BuildContext["people"]): BuildContext {
  const intl = intlLocale(locale);
  const df = new Intl.DateTimeFormat(intl, { timeZone: timezone, day: "2-digit", month: "2-digit", year: "numeric" });
  return {
    tr: (key, params) => (params ? tFormat(locale, key, params) : t(locale, key)),
    date: (iso) => (iso ? df.format(new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso)) : "—"),
    number: (n, digits = 0) => new Intl.NumberFormat(intl, { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(n),
    today,
    people,
  };
}

const EMPTY_KEY: Record<EmptyReason, string> = {
  not_recorded: "rptEmptyNotRecorded",
  none_in_period: "rptEmptyNoneInPeriod",
  not_applicable: "rptEmptyNotApplicable",
};

export function emptyBlock(ctx: BuildContext, reason: EmptyReason, note?: string): EmptyBlock {
  return { kind: "empty", reason, text: note ? `${ctx.tr(EMPTY_KEY[reason])} — ${note}` : ctx.tr(EMPTY_KEY[reason]) };
}

export function emptyReason(allRows: number, inPeriodRows: number): EmptyReason | null {
  if (allRows === 0) return "not_recorded";
  if (inPeriodRows === 0) return "none_in_period";
  return null;
}
```
В фикстуре `tr` подменяется на ключ (контекст собирается вручную тем же типом).

- [ ] **Step 4: Сводка, водители, повреждения, пробег**

Написать четыре файла так, чтобы тесты шага 2 прошли, по правилам спека § 6.2–6.3:
- `buildSummary`: плитки `rptTileDrivers` (уникальные `employee_id` закреплений, пересекающихся с периодом), `rptTileDamage` (осмотры `status <> draft` в периоде; `note` = `ctx.tr("rptFaultSplit", {ours, third, unknown})`), `rptTileOdometer` (последнее показание ≤ `asOfDate` или `current_odometer`; `0` и нет строк → `rptNotRecorded`; `note` = пройдено за период, если есть два показания), `rptTileHandovers`, `rptTileRepairs` (только при `sections` с `repairs`: число и сумма `labor_cost + parts`), `rptTileConsumption` (только при `fuel`). Факты с метками-ключами `vin`, `year`, `location`, `status`, `driver`, `huUntil`, `registration`; пустые → `rptNotRecorded`; архивная машина → `status` = `ctx.tr("rptArchivedOn", { date: ctx.date(archived_at) })`. `factsAsOf` = `ctx.tr("rptFactsAsOf", { date: ctx.date(asOfDate(period, ctx.today)) })`.
- `buildDrivers`: таблица колонок `rptColDriver`, `rptColFrom`, `rptColTo`, `rptColNote`; закрепления, пересекающиеся с периодом (`stateIntersects(assigned_at, released_at)`); `start_known = false` → колонка «с» = `rptStartNotRecorded`; пересечение интервалов двух строк → `rptOverlap` в примечании; ниже — таблица передач (`rptColDate`, `rptColFrom`, `rptColTo`, `rptColOdometer`, `rptColReason`, `rptColFuel`) по `eventInPeriod(submitted_at)`; причина через `HANDOVER_REASON_KEY`; SHA-256 акта из `handoverHashes` в колонке `rptColHash`. Имена — только `ctx.people.name(id)`. Пусто → `emptyBlock(emptyReason(...))`.
- `buildDamage`: по каждому осмотру в периоде — kv-блок (дата, вина `FAULT_KEY`, виновник `people.name`, оценка ремонта; при `showNames` — `other_party_*`), таблица меток (`rptColView`, `rptColZone`, `rptColDamageType`, `rptColSeverity`, `rptColComment` через `VIEW_LABEL_KEYS`, `zoneLabelKey`, `DAMAGE_TYPE_LABEL_KEYS` из `src/lib/fleet/damage-marks.ts`), ремонты повреждений, SHA-256 из `damageHashes`; images: `attachments !== "none"` → по одному `{kind:"sketch", key:"sketch:<inspection>:<view>", view, markIds}` на вид с метками; `attachments === "all"` → `{kind:"photo", bucket:"damage-photos", key:"photo:<mark>", path: photo_url}`; подписи осмотра (`damageSignatures`) — только при `showNames` и не удалённому подписанту, `{kind:"signature", bucket:"signatures", key:"sig:<id>"}`, при `attachments !== "none"`. `ImageBlock` с ключами в секции.
- `buildOdometer`: колонки `rptColDate`, `rptColOdometer`, `rptColSource` (`rptSourceManual`, `rptSourceTelematics`, `rptSourceHandover`); в PDF строки телематики схлопываются в последнюю за календарный месяц (месяц — по поясу компании), ручные и передачи остаются все; в Excel — все; порядок по времени.

Run: `npx vitest run src/lib/reports/vehicle/build-part1.test.ts` → PASS.

- [ ] **Step 5: Ключи i18n части 1**

| key | de | ru |
|---|---|---|
| `rptNotRecorded` | nicht erfasst | не внесён |
| `rptEmptyNotRecorded` | In KEPwise nicht erfasst | В KEPwise не внесено |
| `rptEmptyNoneInPeriod` | Keine Einträge im Zeitraum | За период записей нет |
| `rptEmptyNotApplicable` | Nicht zutreffend | Не применимо |
| `rptTileDrivers` | Fahrer | Водителей |
| `rptTileDamage` | Schadensaufnahmen | Осмотры повреждений |
| `rptFaultSplit` | eigene {ours} · Gegenseite {third} · ungeklärt {unknown} | наша {ours} · не наша {third} · не установлена {unknown} |
| `rptTileOdometer` | Kilometerstand | Пробег |
| `rptTileHandovers` | Übergaben | Передач |
| `rptTileRepairs` | Reparaturen | Ремонтов |
| `rptTileConsumption` | Verbrauch / 100 km | Расход на 100 км |
| `rptFactsAsOf` | Stand: {date} | На {date} |
| `rptArchivedOn` | Ausgeflottet am {date} | Выведена из парка {date} |
| `rptStartNotRecorded` | Beginn nicht erfasst | Начало не записано |
| `rptOverlap` | überschneidet sich | пересечение |
| `rptColDriver`, `rptColFrom`, `rptColTo`, `rptColNote`, `rptColDate`, `rptColOdometer`, `rptColReason`, `rptColFuel`, `rptColHash`, `rptColView`, `rptColZone`, `rptColDamageType`, `rptColSeverity`, `rptColComment`, `rptColSource` | Fahrer / von / bis / Hinweis / Datum / Kilometerstand / Grund / Tank / SHA-256 / Ansicht / Bereich / Schadensart / Schwere / Kommentar / Quelle | Водитель / с / по / Примечание / Дата / Пробег / Причина / Бак / SHA-256 / Вид / Зона / Тип повреждения / Тяжесть / Комментарий / Источник |
| `rptSourceManual`, `rptSourceTelematics`, `rptSourceHandover` | manuell / Telematik / Übergabe | вручную / телематика / передача |
| `rptWordDriver`, `rptWordDeleted` | Fahrer / gelöschte Person | Водитель / сотрудник удалён |

Перед заведением проверить существующие ключи (`vin`, `year`, `status`, `driver`, `location`) — переиспользовать.

- [ ] **Step 6: Коммит**

```bash
git add src/lib/reports/vehicle/context.ts src/lib/reports/vehicle/build-summary.ts src/lib/reports/vehicle/build-drivers.ts src/lib/reports/vehicle/build-damage.ts src/lib/reports/vehicle/build-odometer.ts src/lib/reports/vehicle/fixtures.ts src/lib/reports/vehicle/build-part1.test.ts src/lib/i18n/messages.ts
git commit -m "feat(reports): досье — сводка, водители, повреждения, пробег

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---
### Task 10: Построители, часть 2 — ремонты, регламент, топливо, документы, страховки, проверки, статусы, хронология, документ целиком

Спек § 6.2–6.3.

**Files:**
- Create: `src/lib/reports/vehicle/build-repairs.ts`, `build-service-plan.ts`, `build-fuel.ts`, `build-documents.ts`, `build-insurance.ts`, `build-checks.ts`, `build-statuses.ts`, `build-timeline.ts`, `build.ts`
- Create: `src/lib/reports/vehicle/build-part2.test.ts`

**Interfaces:**
- Consumes: всё из задач 7–9; `dueFor`, `itemAppliesTo`, `rangedItemsWithoutYear` из `src/lib/workshop/service-plan.ts`; `displayStatus` из `src/lib/insurance/coverage.ts`; `insuranceKindKey`, `VEHICLE_DOC_KEY`, `VEHICLE_STATUS_KEY`.
- Produces:
  - `buildRepairs | buildServicePlan | buildFuel | buildDocuments | buildInsurance | buildChecks | buildStatuses (data, params, ctx): ReportSection`
  - `buildTimeline(data, params, ctx): ReportSection`
  - `buildVehicleDossier(data: VehicleDossierData, params: DossierParams, ctx: BuildContext): { document: ReportDocument; images: ImageRequest[] }`

- [ ] **Step 1: Падающие тесты**

```ts
// src/lib/reports/vehicle/build-part2.test.ts
import { describe, expect, it } from "vitest";
import { dossierFixture, ctxFixture } from "./fixtures";
import { buildFuel } from "./build-fuel";
import { buildInsurance } from "./build-insurance";
import { buildServicePlan } from "./build-service-plan";
import { buildTimeline } from "./build-timeline";
import { buildVehicleDossier } from "./build";

const base = { vehicleId: "veh", period: { from: null, to: null }, locale: "ru" as const, format: "pdf" as const, attachments: "none" as const, showNames: false, sections: [] as never[] };
const rowsOf = (sec: { blocks: { kind: string }[] }) => {
  const t = sec.blocks.find((b) => b.kind === "table") as { rows: unknown[][] } | undefined;
  return t?.rows ?? [];
};

describe("топливо", () => {
  it("итог месяца, расход первого месяца периода — от записи до периода", () => {
    const data = dossierFixture({
      fuel: [{ period_month: "2026-08-01", odometer: 12000, liters: 120 }],
      fuelBefore: { period_month: "2026-07-01", odometer: 11000, liters: 110 },
    });
    const rows = rowsOf(buildFuel(data, { ...base, period: { from: "2026-08-01", to: null }, sections: ["fuel"] }, ctxFixture()));
    expect(rows[0]).toContain("12"); // 120 л / 1000 км × 100 = 12,0
  });
  it("электро — кВт·ч, не литры", () => {
    const v = { ...dossierFixture().vehicle, fuel_type: "electric" as const };
    const sec = buildFuel(dossierFixture({ vehicle: v, fuel: [{ period_month: "2026-08-01", odometer: 1000, liters: 200 }] }), { ...base, sections: ["fuel"] }, ctxFixture());
    const table = sec.blocks.find((b) => b.kind === "table") as { columns: string[] };
    expect(table.columns).toContain("rptColKwh");
  });
});

describe("страховки", () => {
  it("полис машины — всегда; парка — блоком, если действовал и в локации машины; компании — никогда", () => {
    const policies = [
      { id: "p1", organization_id: "org-a", scope: "vehicle" as const, vehicle_id: "veh", kind: "kfz_vollkasko", insurer: "Allianz", policy_number: "1", starts_on: "2026-01-01", expires_on: "2026-12-31", status: "active" as const, coverage_amount: null, deductible: 500 },
      { id: "p2", organization_id: "org-a", scope: "fleet" as const, vehicle_id: null, kind: "kfz_haftpflicht", insurer: "HUK", policy_number: "2", starts_on: "2026-01-01", expires_on: null, status: "active" as const, coverage_amount: null, deductible: null },
      { id: "p3", organization_id: "org-other", scope: "fleet" as const, vehicle_id: null, kind: "kfz_haftpflicht", insurer: "Ergo", policy_number: "3", starts_on: "2026-01-01", expires_on: null, status: "active" as const, coverage_amount: null, deductible: null },
    ];
    const data = dossierFixture({ policies, vehicle: { ...dossierFixture().vehicle, organization_id: "org-a" } });
    const json = JSON.stringify(buildInsurance(data, { ...base, period: { from: "2026-08-03", to: "2026-08-03" }, sections: ["insurance"] }, ctxFixture()));
    expect(json).toContain("Allianz");
    expect(json).toContain("HUK");
    expect(json).not.toContain("Ergo");
  });
  it("истёкший по дате полис — статус по дате, а не по полю", () => {
    const policies = [{ id: "p1", organization_id: "org-a", scope: "vehicle" as const, vehicle_id: "veh", kind: "kfz_vollkasko", insurer: "Allianz", policy_number: "1", starts_on: "2025-01-01", expires_on: "2025-12-31", status: "active" as const, coverage_amount: null, deductible: null }];
    const json = JSON.stringify(buildInsurance(dossierFixture({ policies, vehicle: { ...dossierFixture().vehicle, organization_id: "org-a" } }), { ...base, sections: ["insurance"] }, ctxFixture()));
    expect(json).toContain("expired");
  });
});

describe("регламент", () => {
  it("модель без плана — «не применимо», а не «записей нет»", () => {
    const sec = buildServicePlan(dossierFixture(), { ...base, sections: ["service_plan"] }, ctxFixture());
    expect(sec.blocks[0]).toMatchObject({ kind: "empty", reason: "not_applicable" });
  });
});

describe("хронология", () => {
  it("внутренние события — только при отмеченном разделе", () => {
    const data = dossierFixture({
      repairs: [{ id: "r1", occurred_on: "2026-05-01", description: "Öl", status: "done", labor_cost: 100, odometer: null, invoice_number: "", is_external: false, service_name: "" }],
      fuel: [{ period_month: "2026-05-01", odometer: 1000, liters: 90 }],
    });
    const without = JSON.stringify(buildTimeline(data, { ...base, sections: ["timeline"] }, ctxFixture()));
    expect(without).not.toContain("Öl");
    const withRepairs = JSON.stringify(buildTimeline(data, { ...base, sections: ["timeline", "repairs"] }, ctxFixture()));
    expect(withRepairs).toContain("Öl");
  });
  it("события по возрастанию даты", () => {
    const data = dossierFixture({ odometer: [
      { odometer: 2000, recorded_at: "2026-09-01T10:00:00Z", source: "manual" },
      { odometer: 1000, recorded_at: "2026-02-01T10:00:00Z", source: "manual" },
    ] });
    const sec = buildTimeline(data, { ...base, sections: ["timeline"] }, ctxFixture());
    const tl = sec.blocks.find((b) => b.kind === "timeline") as { items: { date: string }[] };
    expect(tl.items.map((i) => i.date)).toEqual([...tl.items.map((i) => i.date)].sort());
  });
});

describe("документ целиком", () => {
  it("разделы в порядке реестра, у внутренних флаг internal", () => {
    const { document } = buildVehicleDossier(dossierFixture(), { ...base, sections: ["fuel", "drivers", "repairs"] }, ctxFixture());
    expect(document.sections.map((s) => [s.id, s.internal])).toEqual([["drivers", false], ["repairs", true], ["fuel", true]]);
  });
  it("ни один раздел не падает на пустой машине", () => {
    const all = ["timeline", "drivers", "damage", "odometer", "repairs", "service_plan", "fuel", "documents", "insurance", "inspections", "statuses"] as never[];
    expect(() => buildVehicleDossier(dossierFixture(), { ...base, sections: all, attachments: "all" }, ctxFixture())).not.toThrow();
  });
});
```
Run → FAIL.

- [ ] **Step 2: Реализация разделов**

Правила (спек § 6.2–6.3), каждое покрыто тестом шага 1 или проверяется ревью:
- `buildRepairs`: события по `occurred_on`; таблица `rptColDate`, `rptColWork`, `rptColOdometer`, `rptColParts` (сумма `repairParts` ремонта), `rptColLabor`, `rptColTotal`, `rptColInvoice`; итоговая строка суммы; `internal: true`.
- `buildServicePlan`: пункты, для которых `itemAppliesTo(item, vehicle)`; нет таких и `rangedItemsWithoutYear(items, vehicle) > 0` → `emptyBlock("not_applicable", ctx.tr("rptNoYear"))`; нет пунктов для модели → `emptyBlock("not_applicable", ctx.tr("rptNoPlanForModel"))`; иначе таблица `rptColItem`, `rptColLastDone` (пробег · дата), `rptColNext` (из `dueFor(item, point, vehicle.current_odometer, asOfDate)`: `not_set` → `rptNotRecorded`, `skipped` → `rptSkipped`, `ahead` → `rptAhead`, `due` → км/дни). Состояние, не событие: период не фильтрует пункты.
- `buildFuel`: одна строка на `period_month` в периоде; колонки `rptColMonth`, `rptColLiters`|`rptColKwh` (по `vehicle.fuel_type === "electric"`), `rptColDistance`, `rptColPer100`; расход = количество / (пробег − пробег предыдущей записи) × 100, предыдущая для первой строки — `fuelBefore`; нет предыдущей — `—`; `internal: true`. Заголовок раздела — `rptSecFuel` («Топливо — итоги по месяцам»).
- `buildDocuments`: состояние (`stateIntersects(issued_on, expires_on)`), таблица `rptColDocType` (`VEHICLE_DOC_KEY`), `rptColNumber`, `rptColIssued`, `rptColExpires`, `rptColStatus` (истёк по дате → `rptExpired`), `rptColFile` (`rptFileAttached` если `file_path`, сам файл не вшивается).
- `buildInsurance`: `scope = vehicle` и `vehicle_id = машина` → таблица полисов; `scope = fleet` и `organization_id = vehicle.organization_id` и `stateIntersects(starts_on, expires_on)` → отдельный kv/табличный блок с заголовком `rptFleetPolicy`; `scope = company` — не загружается сборщиком вовсе; статус — `displayStatus(policy, asOfDate)` → ключ `active`/`cancelled`/`expired`; вид — `insuranceKindKey`.
- `buildChecks`: события по `inspected_on`, таблица дата / пробег / оценка / заметки.
- `buildStatuses`: события `statusEvents` (`VEHICLE_STATUS_KEY` для `previous_status → new_status`) и `moves` (`locationNames.get(from)` → `locationNames.get(to)`), вместе по времени.
- `buildTimeline`: элементы из закреплений (начало/конец), передач (с `hash`; подпись — только при `showNames` и `attachments !== "none"`), осмотров повреждений (`tone: "alert"`, картинки по уровню вложений, как в `buildDamage`), ремонтов (`tone: "repair"`, только при `repairs` в `sections`), показаний пробега (ручные и передачи; телематика — последняя за месяц), топлива (только при `fuel`), документов (выдан / истёк), полисов (начат / истёк), проверок, статусов, переездов. Фильтр — `eventInPeriod(date)`. Сортировка по `date` по возрастанию. Имена — только `ctx.people.name`.

- [ ] **Step 3: Документ целиком**

```ts
// src/lib/reports/vehicle/build.ts
import type { ReportDocument, ReportSection } from "@/lib/reports/document";
import { VEHICLE_SECTIONS, type DossierParams, type VehicleSectionId } from "./params";
import type { VehicleDossierData } from "./data";
import type { BuildContext } from "./context";
import type { ImageRequest } from "./build-damage";
import { buildSummary } from "./build-summary";
import { buildDrivers } from "./build-drivers";
import { buildDamage } from "./build-damage";
import { buildOdometer } from "./build-odometer";
import { buildRepairs } from "./build-repairs";
import { buildServicePlan } from "./build-service-plan";
import { buildFuel } from "./build-fuel";
import { buildDocuments } from "./build-documents";
import { buildInsurance } from "./build-insurance";
import { buildChecks } from "./build-checks";
import { buildStatuses } from "./build-statuses";
import { buildTimeline } from "./build-timeline";

export function buildVehicleDossier(data: VehicleDossierData, params: DossierParams, ctx: BuildContext): { document: ReportDocument; images: ImageRequest[] } {
  const images: ImageRequest[] = [];
  const bySection: Record<VehicleSectionId, () => ReportSection> = {
    timeline: () => buildTimeline(data, params, ctx),
    drivers: () => buildDrivers(data, params, ctx),
    damage: () => { const r = buildDamage(data, params, ctx); images.push(...r.images); return r.section; },
    odometer: () => buildOdometer(data, params, ctx),
    repairs: () => buildRepairs(data, params, ctx),
    service_plan: () => buildServicePlan(data, params, ctx),
    fuel: () => buildFuel(data, params, ctx),
    documents: () => buildDocuments(data, params, ctx),
    insurance: () => buildInsurance(data, params, ctx),
    inspections: () => buildChecks(data, params, ctx),
    statuses: () => buildStatuses(data, params, ctx),
  };
  const sections = VEHICLE_SECTIONS.filter((s) => params.sections.includes(s.id)).map((s) => {
    const sec = bySection[s.id]();
    return { ...sec, id: s.id, title: ctx.tr(s.titleKey), internal: s.internal, personal: s.personal };
  });
  // Картинки хронологии тоже просятся: собрать уникальные ключи из TimelineBlock/ImageBlock.
  for (const sec of sections) for (const b of sec.blocks) {
    if (b.kind === "timeline") for (const it of b.items) {
      for (const img of it.images ?? []) images.push(requestFor(img.key, data));
      if (it.signature) images.push(requestFor(it.signature.key, data));
    }
  }
  const v = data.vehicle;
  const subject = [v.make, v.model, v.plate_number, `№ ${v.fleet_number}`].filter(Boolean).join(" · ");
  const firstDate = [v.created_at, ...data.assignments.map((a) => a.assigned_at)].sort()[0];
  const document: ReportDocument = {
    locale: params.locale,
    title: ctx.tr("rptVehicleDossier"),
    subject,
    period: params.period.from || params.period.to
      ? `${ctx.date(params.period.from ?? firstDate)} – ${ctx.date(params.period.to ?? ctx.today)}`
      : ctx.tr("rptWholeHistory", { from: ctx.date(firstDate), to: ctx.date(ctx.today) }),
    generatedAt: ctx.tr("rptGeneratedAt", { date: ctx.date(ctx.today) }),
    company: data.company.name,
    summary: buildSummary(data, params, ctx),
    contentsTitle: ctx.tr("rptContents"),
    internalMark: ctx.tr("rptInternalMark"),
    pageLabel: ctx.tr("rptPageOf"),
    sections,
  };
  return { document, images: dedupe(images) };
}

function dedupe(list: ImageRequest[]): ImageRequest[] {
  const seen = new Set<string>();
  return list.filter((r) => (seen.has(r.key) ? false : (seen.add(r.key), true)));
}
```
`requestFor(key, data)` — разбор ключа `photo:<markId>` / `hphoto:<photoId>` / `sig:<signatureId>` / `sketch:<inspectionId>:<view>` в `ImageRequest` по строкам `data` (фото передач — `bucket: "damage-photos"`, путь `photo_path`). Написать рядом в `build.ts`.

Ключи: `rptWholeHistory` (de «Gesamte Historie · {from} – {to}», ru «Вся история · {from} – {to}»), `rptGeneratedAt` («erstellt am {date}» / «сформировано {date}»), `rptContents` («Inhalt» / «Содержание»), `rptInternalMark` («INTERN — nicht zur Weitergabe» / «ВНУТРЕННЕЕ — не для передачи»), `rptPageOf` («Seite {n} von {total}» / «Стр. {n} из {total}»), заголовки и описания 11 разделов из `VEHICLE_SECTIONS` (тексты описаний — таблица спека § 6.2), колонки и слова шага 2 (`rptColWork`, `rptColParts`, `rptColLabor`, `rptColTotal`, `rptColInvoice`, `rptColItem`, `rptColLastDone`, `rptColNext`, `rptSkipped`, `rptAhead`, `rptNoYear`, `rptNoPlanForModel`, `rptColMonth`, `rptColLiters`, `rptColKwh`, `rptColDistance`, `rptColPer100`, `rptColDocType`, `rptColNumber`, `rptColIssued`, `rptColExpires`, `rptColStatus`, `rptExpired`, `rptColFile`, `rptFileAttached`, `rptFleetPolicy`).

- [ ] **Step 4: Проверка и коммит**

Run: `npx vitest run src/lib/reports` → PASS. `npx vitest run src/lib/i18n` → PASS.

```bash
git add src/lib/reports/vehicle src/lib/i18n/messages.ts
git commit -m "feat(reports): досье — ремонты, регламент, топливо, документы, страховки, хронология

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---
### Task 11: Вложения — эскизы, фото, подписи

Спек § 7.

**Files:**
- Create: `src/lib/reports/vehicle/attachments-server.ts`
- Create: `src/lib/reports/image-prep.ts`, `src/lib/reports/image-prep.test.ts`

**Interfaces:**
- Consumes: `ImageRequest` (задача 9), `ImageMap` (задача 7), `renderSketchSvg(view, marks)` из `src/lib/report/sketch-svg.ts`, `DamageMark` из `src/types/vehicle-inspection.ts`, `sharp`.
- Produces:
  - `export const MAX_PHOTOS = 200`
  - `downscalePhoto(input: Buffer): Promise<Buffer>` — JPEG, длинная сторона ≤ 1200, качество 70
  - `svgToPng(svg: string, width: number): Promise<Buffer>`
  - `loadDossierImages(db: AdminDb, companyOrgIds: string[], requests: ImageRequest[], marks: DamageMarkRow[]): Promise<{ images: ImageMap; shownPhotos: number; totalPhotos: number; failed: string[] }>`

- [ ] **Step 1: Падающие тесты подготовки картинок**

```ts
// src/lib/reports/image-prep.test.ts
import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { downscalePhoto, svgToPng } from "./image-prep";

describe("подготовка картинок", () => {
  it("фото 4000×3000 уменьшается до 1200 по длинной стороне, JPEG", async () => {
    const big = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: "#888" } }).jpeg().toBuffer();
    const out = await downscalePhoto(big);
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe("jpeg");
    expect(Math.max(meta.width!, meta.height!)).toBe(1200);
  });
  it("маленькое фото не растягивается", async () => {
    const small = await sharp({ create: { width: 640, height: 480, channels: 3, background: "#888" } }).png().toBuffer();
    const meta = await sharp(await downscalePhoto(small)).metadata();
    expect(meta.width).toBe(640);
  });
  it("SVG эскиза превращается в PNG заданной ширины", async () => {
    const png = await svgToPng('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="200" height="100" fill="#fff"/></svg>', 800);
    const meta = await sharp(png).metadata();
    expect(meta.format).toBe("png");
    expect(meta.width).toBe(800);
  });
});
```
Run → FAIL.

- [ ] **Step 2: Подготовка**

```ts
// src/lib/reports/image-prep.ts
import sharp from "sharp";

export const MAX_PHOTOS = 200;

/** Фото в досье: длинная сторона ≤ 1200 px, JPEG 70 % (спек § 7). */
export async function downscalePhoto(input: Buffer): Promise<Buffer> {
  return sharp(input).rotate().resize(1200, 1200, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 70 }).toBuffer();
}

/** Эскиз фургона: готовый SVG из renderSketchSvg → PNG для PDF. */
export async function svgToPng(svg: string, width: number): Promise<Buffer> {
  return sharp(Buffer.from(svg), { density: 200 }).resize({ width }).png().toBuffer();
}
```
Run → PASS.

- [ ] **Step 3: Загрузка вложений**

```ts
// src/lib/reports/vehicle/attachments-server.ts
// Вложения досье (спек § 7). Вызывается ПОСЛЕ гарда; пути фото и подписей уже
// выбраны сборщиком в границах организации машины. Не скачалось — ключ в failed,
// документ собирается дальше (рендер рисует плашку «фото недоступно»).
import { renderSketchSvg } from "@/lib/report/sketch-svg";
import type { DamageMark } from "@/types/vehicle-inspection";
import type { ImageMap } from "@/lib/reports/document";
import { downscalePhoto, MAX_PHOTOS, svgToPng } from "@/lib/reports/image-prep";
import type { AdminDb } from "./collect-server";
import type { DamageMarkRow } from "./data";
import type { ImageRequest } from "./build-damage";

export async function loadDossierImages(db: AdminDb, companyOrgIds: string[], requests: ImageRequest[], marks: DamageMarkRow[]) {
  const images: ImageMap = {};
  const failed: string[] = [];
  const photos = requests.filter((r) => r.kind === "photo");
  const totalPhotos = photos.length;
  const allowedPhotos = new Set(photos.slice(0, MAX_PHOTOS).map((p) => p.key));

  for (const r of requests) {
    try {
      if (r.kind === "sketch") {
        const ms = marks.filter((m) => r.markIds.includes(m.id)).map((m, i) => ({
          num: i + 1,
          mark: { view: m.view, zoneId: m.zone_id ?? "", label: m.label, markKind: m.mark_kind, damageType: m.damage_type ?? undefined, points: m.points, severity: m.severity ?? undefined } as unknown as DamageMark,
        }));
        images[r.key] = { mime: "image/png", data: await svgToPng(renderSketchSvg(r.view as DamageMark["view"], ms), 900) };
        continue;
      }
      if (r.kind === "photo" && !allowedPhotos.has(r.key)) continue;
      // Путь чужой компании не качаем. Префикс сверяется со ВСЕМИ локациями компании:
      // после переезда (132) строки уходят в новую локацию, файлы остаются под старым префиксом.
      if (!companyOrgIds.some((id) => r.path.startsWith(`${id}/`))) { failed.push(r.key); continue; }
      const { data, error } = await db.storage.from(r.bucket).download(r.path);
      if (error || !data) { failed.push(r.key); continue; }
      const buf = Buffer.from(await data.arrayBuffer());
      images[r.key] = r.kind === "signature"
        ? { mime: "image/png", data: buf }
        : { mime: "image/jpeg", data: await downscalePhoto(buf) };
    } catch {
      failed.push(r.key);
    }
  }
  return { images, shownPhotos: Math.min(totalPhotos, MAX_PHOTOS), totalPhotos, failed };
}
```
Проверка пути: разведка 15.09 — все пути фото и подписей начинаются с id организации, в которой их загрузили.

- [ ] **Step 4: Прогон на машине сида**

Скрипт в scratchpad: сборщик → `buildVehicleDossier` с `attachments: "all"` → `loadDossierImages` → вывести число картинок и `failed`. Expected: без исключений; у сидовой машины с осмотром — эскиз есть.

- [ ] **Step 5: Коммит**

```bash
git add src/lib/reports/image-prep.ts src/lib/reports/image-prep.test.ts src/lib/reports/vehicle/attachments-server.ts
git commit -m "feat(reports): вложения досье — эскизы, фото, подписи

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 12: Рендереры PDF и Excel

Спек § 5.3, § 5.4.

**Files:**
- Create: `src/lib/reports/render/fonts.ts`
- Create: `src/lib/reports/render/pdf.tsx`
- Create: `src/lib/reports/render/xlsx.ts`
- Create: `src/lib/reports/render/render.test.ts`
- Delete: `src/lib/reports/render/spike.test.ts`

**Interfaces:**
- Consumes: `ReportDocument`, `ImageMap` (задача 7), шрифты из задачи 1, `public/brand/logo/logo-light.svg`, `svgToPng`.
- Produces:
  - `renderPdf(doc: ReportDocument, images: ImageMap): Promise<Buffer>`
  - `renderXlsx(doc: ReportDocument): Promise<Buffer>`

- [ ] **Step 1: Падающие тесты**

```ts
// src/lib/reports/render/render.test.ts
import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { renderPdf } from "./pdf";
import { renderXlsx } from "./xlsx";
import type { ReportDocument } from "@/lib/reports/document";

function doc(locale: ReportDocument["locale"], title: string): ReportDocument {
  return {
    locale, title, subject: "Sprinter · B-KEP 1016", period: "2021 – 2026", generatedAt: "15.09.2026", company: "GLS Pilot",
    summary: { tiles: [{ label: "Km", value: "99 200" }], facts: [{ label: "VIN", value: "WDB906" }], factsAsOf: "Stand 15.09.2026" },
    contentsTitle: "Inhalt", internalMark: "INTERN", pageLabel: "Seite {n} von {total}",
    sections: [
      { id: "repairs", title: "Reparaturen", internal: true, personal: false, blocks: [
        { kind: "table", columns: ["Datum", "Arbeit", "Summe"], rows: Array.from({ length: 80 }, (_, i) => ["01.05.2026", `Arbeit ${i}`, 100 + i]), numeric: [false, false, true] },
      ] },
      { id: "fuel", title: "Kraftstoff", internal: true, personal: false, blocks: [{ kind: "empty", reason: "not_recorded", text: "In KEPwise nicht erfasst" }] },
    ],
  };
}

describe("PDF", () => {
  for (const [locale, title] of [["ru", "Досье машины"], ["ro", "Fișa vehiculului ș ț"], ["tr", "Araç dosyası ğ ş ı"], ["pl", "Akta pojazdu ą ł ż"], ["de", "Fahrzeugakte ä ß"], ["en", "Vehicle file"]] as const) {
    it(`собирается на ${locale}, длинная таблица переносится на страницы`, async () => {
      const buf = await renderPdf(doc(locale, title), {});
      expect(buf.subarray(0, 4).toString()).toBe("%PDF");
      const pages = (buf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;
      expect(pages).toBeGreaterThan(1);
    });
  }
});

describe("Excel", () => {
  it("лист «Сводка» и по листу на раздел, внутренний помечен", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await renderXlsx(doc("de", "Fahrzeugakte")));
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Überblick", "Reparaturen (intern)", "Kraftstoff (intern)"]);
    expect(wb.getWorksheet("Reparaturen (intern)")!.getCell("A1").value).toBe("INTERN");
    expect(typeof wb.getWorksheet("Reparaturen (intern)")!.getRow(3).getCell(3).value).toBe("number");
  });
});
```
Название листа сводки берётся из документа: добавить в `ReportDocument` поле `summaryTitle: string` (ключ `rptSummary`: «Überblick» / «Сводка») — обновить тип в `document.ts` и `build.ts`. Имя листа Excel обрезается до 31 символа (ограничение формата). Run → FAIL.

- [ ] **Step 2: Шрифты**

```ts
// src/lib/reports/render/fonts.ts
import path from "node:path";
import { Font } from "@react-pdf/renderer";

let registered = false;
export const REPORT_FONT = "Report";

/** Файлы — результат задачи 1 (spike-results.md). Встроенный шрифт нужен для кириллицы и диакритики. */
export function registerReportFonts(): void {
  if (registered) return;
  const dir = path.join(process.cwd(), "src/lib/reports/render/fonts");
  Font.register({
    family: REPORT_FONT,
    fonts: [
      { src: path.join(dir, "NotoSans-Regular.ttf") },
      { src: path.join(dir, "NotoSans-Bold.ttf"), fontWeight: 700 },
    ],
  });
  Font.registerHyphenationCallback((word) => [word]); // не рвать слова дефисами
  registered = true;
}
```
Если в задаче 1 выбран Geist — поменять имена файлов. На Vercel `process.cwd()` — корень проекта; проверить в задаче 15 на прод-сборке, что файлы шрифтов попадают в бандл функции (при необходимости — `outputFileTracingIncludes` в `next.config` для маршрута досье).

- [ ] **Step 3: PDF**

`src/lib/reports/render/pdf.tsx` — компонент документа на `@react-pdf/renderer`:
- `Document` → первая `Page size="A4"`: логотип (PNG из `svgToPng(logo-light.svg без c2pa, 300)`, кэш в модуле), `company` и `generatedAt` справа, `title` крупно, `subject`, `period`, синяя линейка, плитки `summary.tiles` сеткой по 3, `summary.facts` двумя колонками, `summary.factsAsOf` мелко, «Содержание» — список заголовков разделов.
- Каждый раздел — новая `Page` с `wrap`: заголовок; если `internal` — плашка `internalMark` под заголовком и **фиксированный колонтитул** `<Text fixed>` с `internalMark` на каждой странице раздела.
- Блоки: `kv` — две колонки; `table` — строка шапки с `fixed` внутри `View` таблицы (повтор шапки на новой странице), строки `wrap={false}`, числовые колонки вправо; `timeline` — дата слева, точка (`alert` — красная, `repair` — тёмная), тип, текст, картинки `images` (ширина 30 % для эскиза, 22 % для фото), `signature`, `hash` мелким моноширинным; `images` — сетка; отсутствующий ключ в `ImageMap` — серая плашка с текстом «—»; `empty` — одна строка курсивом.
- Нижний колонтитул каждой страницы: `KEPwise · {title}` слева, `render={({ pageNumber, totalPages }) => doc.pageLabel.replace("{n}", String(pageNumber)).replace("{total}", String(totalPages))}` справа.
- `export async function renderPdf(doc, images) { registerReportFonts(); return renderToBuffer(<ReportPdf doc={doc} images={images} />); }`

Стили — `StyleSheet.create`, цвета проекта: текст `#0f172a`, приглушённый `#5b6478`, акцент `#2563eb`, линии `#e3e8f0`, тревога `#b91c1c`. Шрифт `REPORT_FONT`.

- [ ] **Step 4: Excel**

```ts
// src/lib/reports/render/xlsx.ts
import ExcelJS from "exceljs";
import type { ReportDocument, ReportSection } from "@/lib/reports/document";

const sheetName = (s: string) => s.replace(/[\\/?*[\]:]/g, " ").slice(0, 31);

export async function renderXlsx(doc: ReportDocument): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const summary = wb.addWorksheet(sheetName(doc.summaryTitle));
  summary.addRow([doc.title]).font = { bold: true, size: 14 };
  summary.addRow([doc.subject]);
  summary.addRow([doc.period]);
  summary.addRow([]);
  for (const t of doc.summary.tiles) summary.addRow([t.label, t.value, t.note ?? ""]);
  summary.addRow([]);
  for (const f of doc.summary.facts) summary.addRow([f.label, f.value]);
  summary.addRow([doc.summary.factsAsOf]);
  for (const sec of doc.sections) addSection(wb, doc, sec);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function addSection(wb: ExcelJS.Workbook, doc: ReportDocument, sec: ReportSection) {
  const ws = wb.addWorksheet(sheetName(sec.internal ? `${sec.title} (intern)` : sec.title));
  if (sec.internal) ws.addRow([doc.internalMark]).font = { bold: true, color: { argb: "FFB45309" } };
  else ws.addRow([sec.title]).font = { bold: true };
  for (const b of sec.blocks) {
    if (b.kind === "empty") ws.addRow([b.text]);
    else if (b.kind === "kv") for (const r of b.rows) ws.addRow([r.label, r.value]);
    else if (b.kind === "table") {
      ws.addRow(b.columns).font = { bold: true };
      for (const r of b.rows) ws.addRow(r);
      ws.addRow([]);
    } else if (b.kind === "timeline") {
      ws.addRow(["date", "type", "text"]).font = { bold: true };
      for (const it of b.items) ws.addRow([it.date, it.kindLabel, it.text]);
    }
  }
  ws.columns.forEach((c) => { c.width = 22; });
}
```
Таблицы: значения — числа там, где `numeric[i]`, даты в построителях отдавать строкой уже в языке документа (Excel-даты ячейками — улучшение после первого выпуска; зафиксировать в `spike-results.md` как известное ограничение, если не успеваем). Для хронологии шапка — ключи `rptColDate`/`rptColType`/`rptColText` через документ: добавить в `ReportDocument` поле `timelineColumns: [string, string, string]` и заполнить в `build.ts`.

- [ ] **Step 5: Проверка глазами и коммит**

Run: `npx vitest run src/lib/reports/render` → PASS. Удалить `spike.test.ts`. Скрипт в scratchpad: PDF по машине сида со всеми разделами и `attachments: "all"` на русском и немецком → открыть файлы, одна проверка глазами (сводка, перенос таблицы, колонтитул «внутреннее», хронология с картинками). Найденное — одна правка.

```bash
git add src/lib/reports/render src/lib/reports/document.ts src/lib/reports/vehicle/build.ts src/lib/i18n/messages.ts
git rm src/lib/reports/render/spike.test.ts
git commit -m "feat(reports): рендеры PDF и Excel для документа отчёта

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---
### Task 13: Маршрут выгрузки досье

Спек § 8, § 9, § 11.

**Files:**
- Create: `src/app/api/reports/vehicle-dossier/route.ts`
- Create: `src/lib/reports/vehicle/file-name.ts`, `src/lib/reports/vehicle/file-name.test.ts`

**Interfaces:**
- Consumes: `canExportReports`, `allowedReportOrgIds` (4), `recordReportExport` (5), `parseDossierParams` (8), `collectVehicleDossier` (8), `makeContext`, `createPeople` (7, 9), `buildVehicleDossier` (10), `loadDossierImages` (11), `renderPdf`, `renderXlsx` (12), решение `delivery` из `spike-results.md` (1).
- Produces: `GET /api/reports/vehicle-dossier?vehicle=&from=&to=&locale=&format=&attachments=&names=&sections=` → файл или `{ url }` при `delivery = "storage-link"`; `dossierFileName(doc: { subject: string }, format: "pdf" | "xlsx", today: string): string`.

- [ ] **Step 1: Имя файла — тест и функция**

```ts
// src/lib/reports/vehicle/file-name.test.ts
import { describe, expect, it } from "vitest";
import { dossierFileName } from "./file-name";

describe("dossierFileName", () => {
  it("номер машины и дата, без пробелов и спецсимволов", () => {
    expect(dossierFileName({ subject: "Mercedes-Benz Sprinter · B-KEP 1016 · № 16" }, "pdf", "2026-09-15")).toBe("Fahrzeugakte_B-KEP-1016_2026-09-15.pdf");
  });
  it("Excel — .xlsx", () => {
    expect(dossierFileName({ subject: "B-KEP 1016" }, "xlsx", "2026-09-15").endsWith(".xlsx")).toBe(true);
  });
});
```

```ts
// src/lib/reports/vehicle/file-name.ts
/** Имя файла одно на всех языках: Fahrzeugakte — термин рынка, номер машины ищется глазами. */
export function dossierFileName(doc: { subject: string }, format: "pdf" | "xlsx", today: string): string {
  const plate = doc.subject.split("·").map((s) => s.trim()).find((s) => /\d/.test(s) && !s.startsWith("№")) ?? "vehicle";
  const safe = plate.replace(/[^A-Za-z0-9ÄÖÜäöüß-]+/g, "-").replace(/^-|-$/g, "");
  return `Fahrzeugakte_${safe}_${today}.${format}`;
}
```
Run → PASS.

- [ ] **Step 2: Маршрут**

```ts
// src/app/api/reports/vehicle-dossier/route.ts
// Досье машины (спек § 8–11). Порядок неизменен: гард → граница → сборка → журнал
// (fail-closed) → файл. Сервисный ключ только после гарда.
import { getSessionContext } from "@/lib/auth/session";
import { allowedReportOrgIds, canExportReports } from "@/lib/auth/report-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveLocale } from "@/lib/i18n/messages";
import { todayIn } from "@/lib/i18n/datetime";
import { parseDossierParams } from "@/lib/reports/vehicle/params";
import { collectVehicleDossier } from "@/lib/reports/vehicle/collect-server";
import { makeContext } from "@/lib/reports/vehicle/context";
import { createPeople } from "@/lib/reports/people";
import { buildVehicleDossier } from "@/lib/reports/vehicle/build";
import { loadDossierImages } from "@/lib/reports/vehicle/attachments-server";
import { renderPdf } from "@/lib/reports/render/pdf";
import { renderXlsx } from "@/lib/reports/render/xlsx";
import { recordReportExport } from "@/lib/reports/audit-server";
import { dossierFileName } from "@/lib/reports/vehicle/file-name";
import { t, tFormat } from "@/lib/i18n/messages";

export const runtime = "nodejs";
export const maxDuration = 300;

const fail = (status: number, code: string) =>
  new Response(JSON.stringify({ error: code }), { status, headers: { "content-type": "application/json" } });

export async function GET(request: Request) {
  const session = await getSessionContext();
  if (!session?.organization || !session.company) return fail(401, "errSessionExpired");
  if (!canExportReports(session)) return fail(403, "errNoRightsHere");

  const params = parseDossierParams(new URL(request.url).searchParams, resolveLocale(session.profile?.locale));
  if ("error" in params) return fail(400, "rptErrParams");

  const orgIds = allowedReportOrgIds(session);
  const db = createAdminClient();
  const data = await collectVehicleDossier(db, { orgIds, companyId: session.company.id }, params).catch((e) => {
    console.error("[reports/vehicle-dossier] collect", e instanceof Error ? e.message : e);
    return "error" as const;
  });
  if (data === "error") return fail(500, "rptErrBuild");
  if (!data) return fail(404, "notFound");

  const today = todayIn(data.company.timezone);
  const people = createPeople(data.people, {
    showNames: params.showNames,
    driverWord: t(params.locale, "rptWordDriver"),
    deletedWord: t(params.locale, "rptWordDeleted"),
    unknownWord: "—",
  });
  const ctx = makeContext(params.locale, data.company.timezone, today, people);
  const { document, images: requests } = buildVehicleDossier(data, params, ctx);

  const companyOrgIds = [...data.locationNames.keys()];
  const images = params.format === "pdf" && params.attachments !== "none"
    ? await loadDossierImages(db, companyOrgIds, requests, data.marks)
    : { images: {}, shownPhotos: 0, totalPhotos: 0, failed: [] as string[] };

  const logged = await recordReportExport(session, {
    organizationId: data.vehicle.organization_id,
    entityType: "vehicle",
    entityId: data.vehicle.id,
    report: "vehicle_dossier",
    details: {
      sections: params.sections, attachments: params.attachments, names: params.showNames,
      period: params.period, locale: params.locale, format: params.format,
      photos: `${images.shownPhotos}/${images.totalPhotos}`, failedImages: images.failed.length,
    },
  });
  if (!logged) return fail(503, "rptErrAudit");

  const file = params.format === "pdf" ? await renderPdf(document, images.images) : await renderXlsx(document);
  const name = dossierFileName(document, params.format, today);
  // delivery = "storage-link" (spike-results.md): положить file в bucket "reports"
  // по пути `${data.vehicle.organization_id}/dossier/${crypto.randomUUID()}.${params.format}`,
  // createSignedUrl на 10 минут с { download: name }, вернуть { url } — код ниже для "response".
  return new Response(new Uint8Array(file), {
    headers: {
      "content-type": params.format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "private, no-store",
    },
  });
}
```
Если задача 1 выбрала `storage-link` — заменить финальный `return` ровно на ветку из комментария (upload с `contentType`, `createSignedUrl(path, 600, { download: name })`, `Response.json({ url })`), а клиент (задача 14) открывает `url`. Фото сверх лимита: после `loadDossierImages`, перед рендером, если `images.totalPhotos > images.shownPhotos` — дописать в раздел ДТП строку:

```ts
if (images.totalPhotos > images.shownPhotos) {
  document.sections.find((s) => s.id === "damage")?.blocks.unshift({
    kind: "kv",
    rows: [{ label: t(params.locale, "rptPhotos"), value: tFormat(params.locale, "rptPhotosShown", { shown: images.shownPhotos, total: images.totalPhotos }) }],
  });
}
```
Импорт `tFormat` добавить рядом с `t`. `KeyValue` — `{ label, value }` из задачи 7; ключ `rptPhotos` («Fotos» / «Фото»).

Ключи: `rptErrParams` («Parameter ungültig — lade die Seite neu» / «Неверные параметры — обнови страницу»), `rptErrBuild` («Akte konnte nicht erstellt werden» / «Не удалось собрать досье»), `rptErrAudit` («Download nicht protokolliert — Datei wurde nicht erstellt. Versuch es noch einmal» / «Выгрузка не записалась в журнал — файл не создан. Попробуй ещё раз»), `rptPhotosShown` («{shown} von {total} Fotos gezeigt» / «Показано {shown} из {total} фото»). Добавить `rptErrParams`, `rptErrBuild`, `rptErrAudit` в `KNOWN_ACTION_ERRORS` (`src/lib/i18n/action-errors.ts`).

- [ ] **Step 3: Проверка маршрута на прод-сборке**

`npm run build && PORT=3100 npm run start`. Под `admin@kepwise.local` открыть `http://localhost:3100/api/reports/vehicle-dossier?vehicle=<id машины сида>&sections=timeline,drivers,damage,odometer&attachments=all&locale=de` → Expected: `200`, PDF. `?vehicle=<id машины другой компании>` → `404`. Без входа → `401`. Под аккаунтом без права `reports` → `403`. В `audit_log` — строка `report_exported` на каждый успешный запрос.

- [ ] **Step 4: Коммит**

```bash
git add src/app/api/reports/vehicle-dossier/route.ts src/lib/reports/vehicle/file-name.ts src/lib/reports/vehicle/file-name.test.ts src/lib/reports/vehicle/build.ts src/lib/i18n/messages.ts src/lib/i18n/action-errors.ts
git commit -m "feat(reports): выгрузка досье машины — гард, граница, журнал, файл

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 14: Экран сборки досье

Спек § 5.1, макет https://claude.ai/artifact/YGh2c5cMR9K9r2Whq5aheW (часть 2).

**Files:**
- Create: `src/lib/reports/vehicle/vehicles-server.ts`
- Create: `src/app/(app)/reports/vehicle/page.tsx`
- Create: `src/components/reports/vehicle-dossier-form.tsx`
- Create: `src/lib/reports/vehicle/summary-line.ts`, `src/lib/reports/vehicle/summary-line.test.ts`

**Interfaces:**
- Consumes: `canExportReports`, `allowedReportOrgIds`; `VEHICLE_SECTIONS`, `AttachmentLevel`; `localToday()` из `src/lib/i18n/local-date.ts`; `Select`, `Checkbox`, `Input`, `Label` из `src/components/ui/input.tsx`; `Button`; `FocusScreen`.
- Produces:
  - `type ReportVehicleOption = { id: string; label: string; search: string; archivedAt: string | null; importRolledBack: boolean }`
  - `loadReportVehicles(db: AdminDb, orgIds: string[]): Promise<ReportVehicleOption[]>`
  - `summaryLine(input: { sections: number; period: "all" | "range"; locale: string; attachments: AttachmentLevel; format: "pdf" | "xlsx"; names: boolean }, tr: (k: string, p?: Record<string, string | number>) => string): string`

- [ ] **Step 1: Строка над кнопкой — тест и функция**

```ts
// src/lib/reports/vehicle/summary-line.test.ts
import { describe, expect, it } from "vitest";
import { summaryLine } from "./summary-line";

const tr = (k: string, p?: Record<string, string | number>) => (p ? `${k}(${Object.values(p).join(",")})` : k);

describe("summaryLine", () => {
  it("PDF: разделы · период · язык · вложения · имена", () => {
    expect(summaryLine({ sections: 5, period: "all", locale: "Deutsch", attachments: "all", format: "pdf", names: false }, tr))
      .toBe("rptLineSections(5) · rptWholeHistoryShort · Deutsch · rptAttachAll · rptLineNoNames");
  });
  it("Excel: без вложений в строке", () => {
    expect(summaryLine({ sections: 2, period: "range", locale: "Русский", attachments: "none", format: "xlsx", names: true }, tr))
      .toBe("rptLineSections(2) · rptLinePeriod · Русский · rptLineNames");
  });
});
```

```ts
// src/lib/reports/vehicle/summary-line.ts
import type { AttachmentLevel } from "./params";

const ATTACH_KEY: Record<AttachmentLevel, string> = { none: "rptAttachNone", sketches: "rptAttachSketches", all: "rptAttachAll" };

/** Выбор словами над кнопкой: перед скачиванием видно, что уйдёт в файл (спек § 5.1). */
export function summaryLine(
  input: { sections: number; period: "all" | "range"; locale: string; attachments: AttachmentLevel; format: "pdf" | "xlsx"; names: boolean },
  tr: (k: string, p?: Record<string, string | number>) => string,
): string {
  const parts = [
    tr("rptLineSections", { n: input.sections }),
    tr(input.period === "all" ? "rptWholeHistoryShort" : "rptLinePeriod"),
    input.locale,
  ];
  if (input.format === "pdf") parts.push(tr(ATTACH_KEY[input.attachments]));
  parts.push(tr(input.names ? "rptLineNames" : "rptLineNoNames"));
  return parts.join(" · ");
}
```
Run → PASS.

- [ ] **Step 2: Список машин сервисным ключом**

```ts
// src/lib/reports/vehicle/vehicles-server.ts
import { readAll } from "@/lib/supabase/paged";
import type { AdminDb } from "./collect-server";

export type ReportVehicleOption = { id: string; label: string; search: string; archivedAt: string | null; importRolledBack: boolean };

/** Машины разрешённых локаций: активные сверху, архивные ниже с датой; откат импорта помечен. */
export async function loadReportVehicles(db: AdminDb, orgIds: string[]): Promise<ReportVehicleOption[]> {
  if (!orgIds.length) return [];
  const { data: vehicles, error } = await readAll<{ id: string; fleet_number: string; plate_number: string; make: string | null; model: string | null; archived_at: string | null }>((f, t) =>
    db.from("vehicles").select("id, fleet_number, plate_number, make, model, archived_at").in("organization_id", orgIds).order("fleet_number").order("id").range(f, t),
  );
  if (error) throw new Error(`report vehicles: ${error.message}`);
  const archived = (vehicles ?? []).filter((v) => v.archived_at).map((v) => v.id);
  const rolledBack = new Set<string>();
  if (archived.length) {
    const { data: snaps } = await readAll<{ record_id: string; run_id: string }>((f, t) =>
      db.from("import_row_snapshots").select("record_id, run_id").in("organization_id", orgIds).eq("table_name", "vehicles").is("before", null).in("record_id", archived).order("id").range(f, t),
    );
    const runIds = [...new Set((snaps ?? []).map((s) => s.run_id))];
    if (runIds.length) {
      const { data: runs } = await db.from("import_runs").select("id").in("id", runIds).not("rolled_back_at", "is", null);
      const rolled = new Set((runs ?? []).map((r) => r.id as string));
      for (const s of snaps ?? []) if (rolled.has(s.run_id)) rolledBack.add(s.record_id);
    }
  }
  return (vehicles ?? [])
    .map((v) => ({
      id: v.id,
      label: [`№ ${v.fleet_number}`, v.plate_number, [v.make, v.model].filter(Boolean).join(" ")].filter(Boolean).join(" · "),
      search: `${v.fleet_number} ${v.plate_number} ${v.make ?? ""} ${v.model ?? ""}`.toLowerCase(),
      archivedAt: v.archived_at,
      importRolledBack: rolledBack.has(v.id),
    }))
    .sort((a, b) => Number(Boolean(a.archivedAt)) - Number(Boolean(b.archivedAt)));
}
```

- [ ] **Step 3: Страница**

```tsx
// src/app/(app)/reports/vehicle/page.tsx
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { allowedReportOrgIds, canExportReports } from "@/lib/auth/report-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { FocusScreen } from "@/components/ui/focus-screen";
import { loadReportVehicles } from "@/lib/reports/vehicle/vehicles-server";
import { VehicleDossierForm } from "@/components/reports/vehicle-dossier-form";

export default async function VehicleDossierPage({ searchParams }: { searchParams: Promise<{ vehicle?: string }> }) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!canExportReports(session)) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const vehicles = await loadReportVehicles(createAdminClient(), allowedReportOrgIds(session));
  const sp = await searchParams;
  return (
    <FocusScreen title={t(locale, "rptVehicleDossier")}>
      <VehicleDossierForm vehicles={vehicles} initialVehicleId={sp.vehicle ?? null} interfaceLocale={locale} />
    </FocusScreen>
  );
}
```

- [ ] **Step 4: Форма (клиент)**

`src/components/reports/vehicle-dossier-form.tsx`, `"use client"`; тексты — `const { t, tError, locale } = useI18n()` из `@/lib/i18n/context`, подстановки — `tFormat(locale, key, params)` из `@/lib/i18n/messages` (образец — `src/components/locations/move-to-location.tsx`); для `summaryLine` передать `tr = (k, p) => p ? tFormat(locale, k, p) : t(k)`; ошибка ответа маршрута — `tError(json.error)`:
- Состояние: `vehicleId`, `query`, `periodMode: "all" | "range"`, `from`, `to` (по умолчанию пусто; максимум — `localToday()`), `docLocale` (по умолчанию `interfaceLocale`), `format`, `attachments`, `names`, `sections: Set<VehicleSectionId>`.
- Машина: поле поиска + список отфильтрованных `vehicles` по `search.includes(query.toLowerCase())`; у архивной — «в архиве с {date}», у откатанной — «откат импорта».
- Период: переключатель «Вся история» / «С… по…» (два `Input type="date"`); `from > to` — сообщение `errDatesConflict`, кнопка выключена.
- Язык: `Select` из шести с самоназваниями (Deutsch, Русский, Română, English, Türkçe, Polski).
- Формат: две кнопки-сегмента PDF / Excel.
- Вложения: три сегмента (скрыты при Excel); под «Схемы и фото» — `rptPhotosWarning`.
- Галочка «Имена водителей и подписи» (`Checkbox`), под ней пометка `rptPersonalMark`.
- Разделы: «Сводка» — выключенная отмеченная строка с описанием `rptSummaryAlways`; «Отметить всё» / «Снять всё»; для каждого `VEHICLE_SECTIONS`: `Checkbox` с `t(titleKey)`, описание `t(descKey)` под ней, бейдж `rptInternalBadge` при `internal`, бейдж `rptPersonalBadge` при `personal`.
- Низ: строка `summaryLine(...)`, кнопка «Скачать PDF» / «Скачать Excel»; выключена без машины. Нажатие: собрать `URLSearchParams`, `fetch("/api/reports/vehicle-dossier?" + qs)`; `ok` и тип файла → `blob` → `URL.createObjectURL` → временная ссылка `<a download>` → клик → `revokeObjectURL`; при `storage-link` — `window.location.href = json.url`; ошибка → `json.error` через `tError`. Во время сборки — спиннер и текст `rptBuilding` («Собираю досье…»), повторное нажатие заблокировано.

Ключи: `rptVehicleLabel`, `rptVehicleSearch`, `rptArchivedSince` (с `{date}`), `rptImportRolledBack`, `rptPeriodAll`, `rptPeriodRange`, `rptDocLanguage`, `rptFormat`, `rptAttachments`, `rptAttachNone`, `rptAttachSketches`, `rptAttachAll`, `rptPhotosWarning`, `rptNamesToggle`, `rptPersonalMark`, `rptSummaryAlways`, `rptSelectAll`, `rptSelectNone`, `rptInternalBadge`, `rptPersonalBadge`, `rptLineSections`, `rptWholeHistoryShort`, `rptLinePeriod`, `rptLineNames`, `rptLineNoNames`, `rptDownloadPdf`, `rptDownloadXlsx`, `rptBuilding`. Тексты — по макету (de и ru), остальные четыре языка — исполнитель.

- [ ] **Step 5: Визуальная проверка**

Прод-сборка, телефонная ширина (Playwright MCP — не менять размер окна пользователя, открыть отдельную вкладку и закрыть): экран досье под `admin@kepwise.local` — один скриншот; сверить с макетом: порядок полей, описания под галочками, бейджи, строка над кнопкой. Скачать PDF с тремя разделами — файл открывается. Скриншоты удалить.

- [ ] **Step 6: Коммит**

```bash
git add src/lib/reports/vehicle/vehicles-server.ts src/lib/reports/vehicle/summary-line.ts src/lib/reports/vehicle/summary-line.test.ts "src/app/(app)/reports/vehicle/page.tsx" src/components/reports/vehicle-dossier-form.tsx src/lib/i18n/messages.ts
git commit -m "feat(reports): экран сборки досье машины

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---
### Task 15: Сид, заплата истории, сверка читателей, справочник, полный прогон

Спек § 10, § 12, § 13.2. Задача закрывает срез: без неё фича «работает» только на богатых данных.

**Files:**
- Modify: `scripts/seed-pilot.ts` (голая машина из импорта — рядом с блоком `IMP01`, строка ~1720)
- Modify: `src/lib/fleet/history.ts:149-163` (убрать заплату «нет открытой записи — покажем текущего»)
- Modify: `src/lib/assistant/app-guide.ts` (раздел «Отчёты»)
- Create (scratchpad, не в репозиторий): `reader-parity.ts`

**Interfaces:**
- Consumes: всё из задач 1–14.
- Produces: машина сида `B-IMP 0001` без года, VIN, пробега и истории; строка справочника `ОТЧЁТЫ (/reports)`.

- [ ] **Step 1: Голая машина в сиде**

В `scripts/seed-pilot.ts` сразу после блока `IMP01`, по тому же правилу («заводится последней, отдельной вставкой»):

```ts
  // Голая машина: как пришла из импорта — без года, VIN, пробега, документов,
  // водителя и истории. Досье машины (спек § 10) должно показать «не внесён» и три
  // вида пустоты, а не упасть или написать «0 км».
  {
    const { count: bareVehicle } = await supabase
      .from("vehicles")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .eq("plate_number", "B-IMP 0001");

    if (!bareVehicle) {
      const { error: bareVehErr } = await supabase.from("vehicles").insert({
        organization_id: orgId,
        fleet_number: "990",
        plate_number: "B-IMP 0001",
      });
      if (bareVehErr) throw new Error(`bare vehicle insert failed: ${bareVehErr.message}`);
      console.log("Inserted bare vehicle (B-IMP 0001) — без года, VIN и истории");
    }
  }
```
Перед вставкой проверить, что `fleet_number` `990` в сиде свободен: `grep -n "fleet_number" scripts/seed-pilot.ts`. Затем `npm run db:reset && docker restart supabase_kong_kepwise && npm run seed`. Expected: строка «Inserted bare vehicle» в выводе.

- [ ] **Step 2: Убрать заплату в истории машины**

После миграции 150 у каждой машины с водителем есть открытая запись закрепления (разовая вставка с `start_known = false`), поэтому блок в `src/lib/fleet/history.ts` строки 149–163 («Если текущий водитель есть, но открытой записи назначения ещё нет…» до закрывающей `}` после `events.push`) удалить вместе с переменной `hasOpenAssignment`, если она больше нигде не читается (`grep -n hasOpenAssignment src/lib/fleet/history.ts`). Строке закрепления с `start_known = false` вместо даты начала вывести `t(locale, "rptStartNotRecorded")` — ключ добавлен в задаче 9 (подпись колонки «с» в разделе «Водители»); `select` закреплений в строке ~61 дополнить колонкой `start_known`.

Проверка: `npx vitest run src/lib/fleet` → PASS; в прод-сборке карточка машины сида с водителем → «История» показывает водителя одной строкой, без дубля «сейчас».

- [ ] **Step 3: Сверка читателей выгрузок (спек § 4, § 12)**

Цель — доказать на данных, что сервисный ключ по праву «Отчёты» отдаёт ровно те же строки, что обычный клиент по праву модуля. Скрипт в scratchpad, запуск `npx tsx <scratchpad>/reader-parity.ts`:

```ts
// reader-parity.ts — одноразовая сверка, в репозиторий не кладётся.
import { createClient } from "@supabase/supabase-js";
import { config } from "dotenv";
import { getFuelReport } from "@/lib/fuel/query";
import { getRepairs } from "@/lib/maintenance/query";
import { getComplaints } from "@/lib/complaints/query";
import { buildMarktzugangReport } from "@/lib/report/marktzugang-report-data";
import { loadWeek } from "@/lib/tourenplanung/load";
import { weekDays } from "@/lib/tourenplanung/week";

config({ path: ".env.local" });
const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const user = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
await user.auth.signInWithPassword({ email: "admin@kepwise.local", password: "kepwise-demo" });

const { data: { user: me } } = await user.auth.getUser();
const { data: member } = await admin.from("organization_members").select("organization_id").eq("user_id", me!.id).limit(1).single();
const orgId = member!.organization_id as string;
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date());

const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
const monday = d.toISOString().slice(0, 10); // полдень UTC от даты по Берлину — день недели не съезжает

const pairs: [string, (db: never) => Promise<unknown>][] = [
  ["fuel", (db) => getFuelReport(orgId, db)],
  ["repairs", (db) => getRepairs(orgId, null, db)],
  ["complaints", (db) => getComplaints(orgId, null, db)],
  ["marktzugang", (db) => buildMarktzugangReport(orgId, "pilot", today, db)],
  ["tourenplanung", (db) => loadWeek(db, orgId, weekDays(monday), today)],
];
for (const [name, read] of pairs) {
  const a = JSON.stringify(await read(user as never));
  const b = JSON.stringify(await read(admin as never));
  console.log(name, a === b ? "OK" : "DIFF", a.length, b.length);
}
```
Сигнатуры — из шага 4 задачи 5 (`db` последним). Вызов из `tsx` вне запроса Next: если импорт `next/headers` в модулях чтения падает, запустить скрипт через `npx vitest run <scratchpad>/reader-parity.test.ts` с тем же телом внутри `it` — окружение Vitest проекта это уже умеет. Для отпусков: `schedulingExportRows` под обычной сессией и под сессией провайдера — строки совпадают, кроме `kind = "sick"`, которых у провайдера нет. Expected: все `OK`; `DIFF` — **СТОП**, разбираться до конца: пустые строки у сервисного ключа значат пропущенный фильтр, лишние — утечку за границу локации. Скрипт после прогона удалить.

- [ ] **Step 4: Справочник ассистента**

В `src/lib/assistant/app-guide.ts` рядом с блоком `ИМПОРТ (/import)`:

```
ОТЧЁТЫ (/reports) — «Инструменты» → «Отчёты», рядом с «Импортом». Все выгрузки программы
в одном месте: досье, топливо, ремонты, жалобы заказчика, отпуска и отсутствия,
Tourenplanung, Marktzugang. Кнопки выгрузок в своих разделах остались.
- Кто видит: право «Отчёты» (только просмотр) открывает ВСЕ выгрузки своих локаций, даже
  без прав на сами модули — включая больничные. Без права «Отчёты» видны выгрузки модулей,
  на которые право есть. Провайдер видит строки, а скачивает только в сессии поддержки;
  больничных провайдер не получает никогда.
- Досье машины (/reports/vehicle): машина (активные сверху, архивные ниже, «откат
  импорта» помечен), период («вся история» или с… по…), язык документа (шесть), PDF или
  Excel, вложения (без / схемы / схемы и фото, до 200 фото), галочка «Имена водителей и
  подписи» — по умолчанию снята, тогда водители «Водитель 1, 2…». Разделы галочками:
  хронология, водители, повреждения, пробег, ремонты (внутреннее), регламент, топливо
  (внутреннее, итоги по месяцам, у электро — кВт·ч), документы, страховки, проверки,
  статусы. Сводка всегда в начале.
- Период: события (ДТП, ремонт, заправка) — только внутри периода; состояния (водитель,
  полис, документ) — если пересекаются с периодом.
- Пустой раздел пишет причину: «В KEPwise не внесено», «за период записей нет» или «не
  применимо» (например, регламент без года выпуска).
- Удалённый по DSGVO сотрудник в досье обезличен всегда, даже с галочкой имён.
- Каждая выгрузка пишется в журнал; не записалась — файл не создаётся, повтори.
- Файл отозвать нельзя: «внутренние» разделы помечены в документе, имена по умолчанию скрыты.
- Досье сотрудника — «скоро», пока неактивно.
```
Run: `npx vitest run src/lib/assistant` → PASS (сторож сверит `/reports` и `/reports/vehicle` с `qa/map.json` после шага 5).

- [ ] **Step 5: Сторожа целиком**

Локальный стек поднят, сид свежий (шаг 1). По порядку, упавший разбирать до конца:

```bash
npm run lint
npm run test:run
npm run build
npm run qa:map
npm run qa:grants
npm run qa:rls
kill $(lsof -tnP -iTCP:3100 -sTCP:LISTEN) 2>/dev/null; PORT=3100 npm run start &
npm run qa:routes
```
Expected: всё зелёное; в `qa/map.json` есть `/reports` и `/reports/vehicle`; `qa:routes` открывает обе страницы под ролью с правом и уводит без права (не 500 и не петля). Сверить время старта :3100 с `.next/BUILD_ID`.

- [ ] **Step 6: Три момента руками на прод-сборке**

Под **обычным сотрудником** с одним правом «Отчёты» (завести в «Команда и права» локального стека; не админ и не платформенный аккаунт — AGENTS.md). Каждый файл открыть и прочитать (PDF — инструментом Read по страницам, Excel — `exceljs` скриптом в scratchpad), а не только проверить код ответа:

| Случай | Что скачать | Что должно быть в файле |
|---|---|---|
| Пусто | `B-IMP 0001`, все разделы, PDF, de | сводка «nicht erfasst», разделы с причиной пустоты, регламент «nicht anwendbar», ни одного «0 km» |
| Богатая машина | машина сида с осмотром и передачей, все разделы, «схемы и фото», ru | эскиз, фото, подписи; водители «Водитель 1…»; пометка «внутреннее» у ремонтов и топлива |
| Имена | та же, галочка имён | живые имена; подписи с именами |
| Период | та же, с… по… на месяц с ДТП | ДТП месяца есть, ДТП вне периода нет; полис, действующий весь год, есть |
| Excel | та же, Excel, ro | листы по разделам, те же строки, что в PDF |
| Шесть языков | «Сводка» + «Водители» на de, ru, ro, en, tr, pl | нет квадратов вместо букв (ş, ț, ğ, ł, ё) |
| Через время | машину перевезти в другую локацию, водителя удалить по DSGVO (`deleteEmployeeData`), машину в архив | досье собирается, переезд один раз, водитель «сотрудник удалён», «выведена из парка» |
| Граница | подменить `vehicle=` на id машины чужой локации | 404 |
| Нет права | снять право «Отчёты» | `/reports/vehicle` уводит на `homePath`, маршрут — 403 |
| Журнал | `select action, payload from audit_log where action = 'report_exported' order by created_at desc limit 10` | строка на каждую выгрузку выше, параметры совпадают с выбором |

Экран сборки на телефонной ширине — отдельная вкладка Playwright, окно не менять, один скриншот, затем вкладку закрыть и скриншоты удалить.

- [ ] **Step 7: Агенты**

Параллельно, промпты на английском, каждому — `git diff --stat main` и этот план:
- `security-guard` — гард маршрута и страницы, сервисный ключ только после гарда, фильтр по `allowedReportOrgIds` в каждом запросе сборщика и списка машин, префикс путей Storage.
- `integration-seams` — стыки задач: имена полей `VehicleDossierData` в сборщике и построителях, `ImageRequest.key` в построителях, загрузчике и рендерере, коды ошибок маршрута в `KNOWN_ACTION_ERRORS` и в форме.
- `i18n-parity` — все `rpt*` во всех шести локалях, нет захардкоженных строк в форме и PDF.
- `migration-guard` — миграция 150 (если не прогонялся в задаче 2 после последних правок).

Каждую находку прогнать через `qa-verify`; подтверждённые чинить вместе со сторожем, который её держит, затем повторить шаг 5.

- [ ] **Step 8: Коммит**

```bash
git add scripts/seed-pilot.ts src/lib/fleet/history.ts src/lib/assistant/app-guide.ts qa/map.json
git commit -m "feat(reports): голая машина в сиде, история без заплаты, справочник ассистента

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

- [ ] **Step 9: Что остаётся владельцу до выпуска (не делать самому)**

1. Миграция 150 — полным текстом владельцу в SQL Editor, затем `npm run qa:cloud` и `pbpaste | npm run qa:cloud`. До этого не пушить (хук не даст).
2. Заметка «Что нового» и запись `CHANGELOG.md` — скилл `whats-new`, при команде на релиз.
3. Решение по § 13.1 спека: имя и подпись удалённого по ст. 17 в актах (`signer_name`, PNG) — обезличивать или хранить как доказательство по ст. 17(3). В этот план не входит.
4. Push — только по команде владельца.
