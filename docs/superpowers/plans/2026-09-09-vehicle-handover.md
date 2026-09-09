# Передача авто: выдача и возврат — план реализации

> **Для агентов:** ОБЯЗАТЕЛЬНЫЙ СУБ-НАВЫК: `superpowers:subagent-driven-development`
> (рекомендуется) или `superpowers:executing-plans`. Шаги отмечаются чекбоксами.

**Цель:** дать выдачу машины водителю и приём машины обратно — рядом с
существующей заменой, одним меню и с показом подписанного акта выдачи в момент
возврата.

**Подход:** модель данных уже поддерживает оба случая (миграция 078: пустой
`from_employee_id` = выдача со стоянки, пустой `to_employee_id` = возврат на
базу). Строим один мастер на одну «ногу» с двумя режимами и общее меню; мастер
замены не трогаем до последней задачи.

**Технологии:** Next.js App Router (RSC + server actions), Supabase (RLS),
exceljs не нужен, Vitest, i18n на 6 локалей.

**Спецификация:** `docs/superpowers/specs/2026-09-09-vehicle-handover-design.md`

## Общие ограничения

- Мультиарендность: каждый запрос — с `.eq("organization_id", orgId)`.
- Гард в каждом server action: `getSessionContext()` + `canEditModule(session, "fleet")`.
- i18n: новый ключ добавляется во все 6 локалей через
  `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`.
- Миграции в облако применяет пользователь сам — файл кладём в
  `supabase/migrations/`, текст отдаём в чат ДО пуша зависимого кода.
- Никаких захардкоженных строк в UI: только `t(locale, key)`.
- Акт после `submitted` неизменяем; подписи и фото — append-only.

---

### Задача 1: Третья роль подписи

Сейчас подпись может быть только «сдал» или «принял». Для двух подписей на акте
нужен представитель фирмы.

**Файлы:**
- Создать: `supabase/migrations/20260909120000_090_handover_company_signature.sql`
- Изменить: `src/types/vehicle-handover.ts:8`
- Тест: `src/lib/fleet/handover.test.ts`

**Интерфейсы:**
- Отдаёт: тип `HandoverSignatureRole = 'driver_from' | 'driver_to' | 'company'`

- [ ] **Шаг 1: Написать падающий тест**

```ts
// src/lib/fleet/handover.test.ts — дописать
import { HANDOVER_SIGNATURE_ROLES } from "@/types/vehicle-handover";

it("знает роль представителя фирмы", () => {
  expect(HANDOVER_SIGNATURE_ROLES).toContain("company");
  expect(HANDOVER_SIGNATURE_ROLES).toHaveLength(3);
});
```

- [ ] **Шаг 2: Убедиться, что тест падает**

Запустить: `npx vitest run src/lib/fleet/handover.test.ts`
Ожидание: FAIL — `HANDOVER_SIGNATURE_ROLES` не экспортируется.

- [ ] **Шаг 3: Расширить тип**

```ts
// src/types/vehicle-handover.ts
export const HANDOVER_SIGNATURE_ROLES = ['driver_from', 'driver_to', 'company'] as const
export type HandoverSignatureRole = (typeof HANDOVER_SIGNATURE_ROLES)[number]
```

- [ ] **Шаг 4: Написать миграцию**

```sql
-- 090: подпись представителя фирмы на акте передачи.
--
-- В немецком Übergabeprotokoll расписываются обе стороны: водитель и тот, кто
-- машину выдаёт или принимает. Роли до сих пор описывали только водителей.
begin;

alter table public.vehicle_handover_signatures
  drop constraint if exists vehicle_handover_signatures_role_check;
alter table public.vehicle_handover_signatures
  add constraint vehicle_handover_signatures_role_check
  check (role in ('driver_from', 'driver_to', 'company'));

commit;
```

- [ ] **Шаг 5: Применить локально и проверить**

```bash
npm run db:reset && npm run seed
docker exec -i supabase_db_kepwise psql -U postgres -d postgres -c \
  "select pg_get_constraintdef(oid) from pg_constraint where conname='vehicle_handover_signatures_role_check';"
```
Ожидание: в определении есть `'company'`.

- [ ] **Шаг 6: Тесты и коммит**

```bash
npm run test:run && npx tsc --noEmit
git add supabase/migrations/20260909120000_090_handover_company_signature.sql \
        src/types/vehicle-handover.ts src/lib/fleet/handover.test.ts
git commit -m "feat(fleet): подпись представителя фирмы на акте передачи"
```

---

### Задача 2: Какие подписи нужны в каждом режиме

Чистая логика без I/O — её зовут и мастер, и server action, поэтому решение о
подписях должно быть одно на двоих.

**Файлы:**
- Изменить: `src/lib/fleet/handover.ts`
- Тест: `src/lib/fleet/handover.test.ts`

**Интерфейсы:**
- Потребляет: `HandoverSignatureRole` из задачи 1
- Отдаёт: `type HandoverMode = 'issue' | 'return'`,
  `handoverSignatureRoles(mode: HandoverMode): { driver: HandoverSignatureRole; company: 'company' }`

- [ ] **Шаг 1: Написать падающий тест**

```ts
import { handoverSignatureRoles } from "./handover";

describe("handoverSignatureRoles", () => {
  it("при выдаче водитель расписывается как принимающий машину", () => {
    expect(handoverSignatureRoles("issue")).toEqual({ driver: "driver_to", company: "company" });
  });

  it("при возврате водитель расписывается как сдающий машину", () => {
    expect(handoverSignatureRoles("return")).toEqual({ driver: "driver_from", company: "company" });
  });
});
```

- [ ] **Шаг 2: Убедиться, что тест падает**

Запустить: `npx vitest run src/lib/fleet/handover.test.ts`
Ожидание: FAIL — `handoverSignatureRoles` не определена.

- [ ] **Шаг 3: Реализовать**

```ts
// src/lib/fleet/handover.ts — дописать
export type HandoverMode = 'issue' | 'return'

/**
 * Роли подписей для одной «ноги». Водитель расписывается по направлению:
 * принимает машину — driver_to, сдаёт — driver_from. Представитель фирмы
 * всегда company: это не сторона движения машины, а свидетель передачи.
 */
export function handoverSignatureRoles(mode: HandoverMode): {
  driver: HandoverSignatureRole
  company: 'company'
} {
  return { driver: mode === 'issue' ? 'driver_to' : 'driver_from', company: 'company' }
}
```

- [ ] **Шаг 4: Тесты проходят**

Запустить: `npx vitest run src/lib/fleet/handover.test.ts` → PASS

- [ ] **Шаг 5: Коммит**

```bash
git add src/lib/fleet/handover.ts src/lib/fleet/handover.test.ts
git commit -m "feat(fleet): роли подписей для выдачи и возврата"
```

---

### Задача 3: Меню «Передача авто»

**Файлы:**
- Создать: `src/components/fleet/handover-menu.tsx`
- Изменить: `src/app/(app)/fleet/page.tsx:227-232`
- Изменить: `src/lib/i18n/messages.ts` (через `npm run i18n:add`)

**Интерфейсы:**
- Отдаёт: компонент `<HandoverMenu locale={locale} />`

- [ ] **Шаг 1: Добавить ключи во все 6 локалей**

```bash
npm run i18n:add -- handoverMenuTitle "Fahrzeugübergabe" "Передача авто" "Predare vehicul" "Vehicle handover" "Araç teslimi" "Przekazanie pojazdu"
npm run i18n:add -- handoverIssue "Fahrzeug ausgeben" "Выдать авто" "Predă vehiculul" "Hand out vehicle" "Aracı teslim et" "Wydaj pojazd"
npm run i18n:add -- handoverReturn "Fahrzeug zurücknehmen" "Забрать авто" "Preia vehiculul" "Take vehicle back" "Aracı geri al" "Odbierz pojazd"
```

- [ ] **Шаг 2: Написать компонент меню**

```tsx
// src/components/fleet/handover-menu.tsx
"use client";

// Компактное меню из кнопки: выдать, забрать, заменить. Не модальное окно —
// раскрывается прямо под кнопкой и закрывается тапом вне или по Esc.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { AppIcon } from "@/components/ui/app-icon";
import { t, type Locale } from "@/lib/i18n/messages";

export function HandoverMenu({ locale }: { locale: Locale }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const item =
    "flex min-h-11 items-center gap-2 rounded-xl px-3 py-2 text-sm hover:bg-muted";

  return (
    <div ref={box} className="relative col-span-2">
      <Button
        variant="secondary"
        className="w-full px-3"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
      >
        <AppIcon name="key" className="inline size-4 -translate-y-px" />{" "}
        {t(locale, "handoverMenuTitle")}
      </Button>
      {open && (
        <div
          role="menu"
          className="absolute left-0 right-0 top-full z-20 mt-1 rounded-2xl border border-border bg-card p-1.5 shadow-lg"
        >
          <Link role="menuitem" className={item} href="/fleet/handover?mode=issue">
            {t(locale, "handoverIssue")}
          </Link>
          <Link role="menuitem" className={item} href="/fleet/handover?mode=return">
            {t(locale, "handoverReturn")}
          </Link>
          <Link role="menuitem" className={item} href="/fleet/replace">
            {t(locale, "replaceVehicleTitle")}
          </Link>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Шаг 3: Заменить кнопку на странице автопарка**

В `src/app/(app)/fleet/page.tsx` заменить блок со ссылкой `/fleet/replace`
(строки 227–232) на:

```tsx
{canEdit && <HandoverMenu locale={locale} />}
```

и добавить импорт:

```tsx
import { HandoverMenu } from "@/components/fleet/handover-menu";
```

- [ ] **Шаг 4: Проверить глазами**

```bash
npm run dev
```
Открыть `/fleet`, нажать «Передача авто»: меню раскрывается под кнопкой, три
пункта, закрывается по тапу вне и по Esc. Ссылки на `/fleet/handover?mode=...`
пока дают 404 — это нормально, страница появится в задаче 6.

- [ ] **Шаг 5: Проверки и коммит**

```bash
npm run lint && npm run test:run && npx tsc --noEmit
git add src/components/fleet/handover-menu.tsx "src/app/(app)/fleet/page.tsx" src/lib/i18n/messages.ts
git commit -m "feat(fleet): меню «Передача авто» вместо кнопки замены"
```

---

### Задача 4: Отчёт с несколькими подписями

Генератор отчёта принимает одну подпись. Для двух нужен список. Замена при этом
продолжает передавать одну — её поведение не меняется.

**Файлы:**
- Изменить: `src/lib/report/handover-report-html.ts:40-90`
- Изменить: `src/lib/actions/vehicle-handover-actions.ts:478-490`
- Тест: `src/lib/report/handover-report-html.test.ts`

**Интерфейсы:**
- Отдаёт: поле `signatures: { name: string; dataUrl: string; signedAtStr: string; roleKey: string }[]`
  вместо `signature` в `ReplacementReportFile`

- [ ] **Шаг 1: Написать падающий тест**

```ts
// src/lib/report/handover-report-html.test.ts
import { describe, expect, it } from "vitest";
import { buildReplacementReportFile } from "./handover-report-html";

const base = {
  orgName: "GLS Pilot",
  dateStr: "09.09.2026",
  driverName: "Ute Berg",
  donorName: null,
  performedByName: "Admin",
  reason: "reassignment" as const,
  reasonNote: null,
  legs: [
    { kind: "receive" as const, vehicleLabel: "B-KEP 1001", odometerKm: 120000, note: null, openMarks: [], photos: [] },
  ],
  sessionId: "s-1",
};

describe("акт передачи", () => {
  it("печатает обе подписи и подписывает, кто есть кто", () => {
    const { html } = buildReplacementReportFile("de", {
      ...base,
      signatures: [
        { name: "Ute Berg", dataUrl: "", signedAtStr: "09.09.2026", roleKey: "handoverRoleDriver" },
        { name: "Admin", dataUrl: "", signedAtStr: "09.09.2026", roleKey: "handoverRoleCompany" },
      ],
    });
    expect(html).toContain("Ute Berg");
    expect(html).toContain("Admin");
  });

  it("одна подпись — как было у замены", () => {
    const { html } = buildReplacementReportFile("de", {
      ...base,
      signatures: [{ name: "Ute Berg", dataUrl: "", signedAtStr: "09.09.2026", roleKey: "handoverRoleDriver" }],
    });
    expect(html).toContain("Ute Berg");
  });
});
```

- [ ] **Шаг 2: Убедиться, что тест падает**

Запустить: `npx vitest run src/lib/report/handover-report-html.test.ts`
Ожидание: FAIL — поле `signatures` не существует.

- [ ] **Шаг 3: Добавить ключи ролей**

```bash
npm run i18n:add -- handoverRoleDriver "Fahrer" "Водитель" "Șofer" "Driver" "Sürücü" "Kierowca"
npm run i18n:add -- handoverRoleCompany "Übergeber" "Принимающий" "Predător" "Handed by" "Teslim eden" "Przekazujący"
```

- [ ] **Шаг 4: Обобщить генератор**

В `ReplacementReportFile` заменить

```ts
  signature: { name: string; dataUrl: string; signedAtStr: string }
```

на

```ts
  /** Подписи по порядку: водитель, затем представитель фирмы (если есть). */
  signatures: { name: string; dataUrl: string; signedAtStr: string; roleKey: string }[]
```

и блок подписей в `buildReplacementReportFile` на

```ts
    `<h2>${t(locale, 'handoverStepSignatures')}</h2>` +
    d.signatures
      .map(
        (s) =>
          `<div class="sig">${s.dataUrl ? `<img src="${s.dataUrl}" alt="">` : ''}` +
          `<span>${esc(t(locale, s.roleKey))}: ${esc(s.name)} · ${esc(s.signedAtStr)}</span></div>`,
      )
      .join('')
```

- [ ] **Шаг 5: Поправить вызов в замене**

В `src/lib/actions/vehicle-handover-actions.ts` заменить

```ts
      signature: { name: signature.name.trim(), dataUrl: signature.dataUrl, signedAtStr: stamp },
```

на

```ts
      signatures: [
        {
          name: signature.name.trim(),
          dataUrl: signature.dataUrl,
          signedAtStr: stamp,
          roleKey: "handoverRoleDriver",
        },
      ],
```

- [ ] **Шаг 6: Тесты проходят, замена не сломана**

```bash
npx vitest run src/lib/report && npm run test:run && npx tsc --noEmit
```

- [ ] **Шаг 7: Коммит**

```bash
git add src/lib/report/handover-report-html.ts src/lib/report/handover-report-html.test.ts \
        src/lib/actions/vehicle-handover-actions.ts src/lib/i18n/messages.ts
git commit -m "feat(fleet): акт передачи печатает несколько подписей"
```

---

### Задача 5: Server action выдачи и возврата

**Файлы:**
- Изменить: `src/types/vehicle-handover.ts`
- Изменить: `src/lib/actions/vehicle-handover-actions.ts`

**Интерфейсы:**
- Потребляет: `handoverSignatureRoles` (задача 2), `signatures` в отчёте (задача 4)
- Отдаёт:

```ts
export interface HandoverVehiclePayload {
  mode: HandoverMode
  employeeId: string
  vehicleId: string
  reason: HandoverReason
  reasonNote?: string | null
  leg: HandoverVehicleLegInput
  driverSignature: { name: string; dataUrl: string }
  /** Подпись принимающего необязательна: его может не быть рядом. */
  companySignature?: { name: string; dataUrl: string } | null
}

export interface HandoverVehicleResult {
  success: boolean
  handoverId?: string
  error?: string
}

export async function handOverVehicle(
  payload: HandoverVehiclePayload,
): Promise<HandoverVehicleResult>
```

- [ ] **Шаг 1: Добавить типы**

Дописать в `src/types/vehicle-handover.ts` объявления из блока «Интерфейсы» выше.

- [ ] **Шаг 2: Реализовать действие**

В `src/lib/actions/vehicle-handover-actions.ts` добавить функцию. Порядок
действий внутри — как в `replaceDriverVehicle`, но с одной «ногой»:

1. Гард: `getSessionContext()`, `canEditModule(session, "fleet")`.
2. Проверить `mode`, `reason`, `legOk(orgId, payload.leg)`, подпись водителя.
3. Проверить, что машина и сотрудник принадлежат организации
   (`.eq("organization_id", orgId)` в обоих запросах).
4. Для `issue`: машина должна быть свободна (`assigned_employee_id is null`),
   у сотрудника не должно быть другой машины.
   Для `return`: машина должна быть закреплена именно за этим сотрудником.
   Иначе `{ success: false, error: "invalid_payload" }`.
5. Вставить запись в `vehicle_handovers`:
   - `issue`: `from_employee_id: null`, `to_employee_id: employeeId`
   - `return`: `from_employee_id: employeeId`, `to_employee_id: null`
   - `odometer_km`, `note`, `reason`, `reason_note`, `status: "submitted"`,
     `submitted_at: new Date().toISOString()`, `created_by: session.userId`.
6. Записать подписи: роль водителя из `handoverSignatureRoles(mode).driver`,
   и `company`, если подпись принимающего передана. Файлы — тем же способом,
   что в замене.
7. Обновить машину:
   - `issue`: `assigned_employee_id = employeeId`, `status = "active"`
   - `return`: `assigned_employee_id = null`, `status = "at_base"`
   Оба запроса — с `.eq("organization_id", orgId)`.
8. Записать пробег в `vehicle_odometer_entries` (append-only), как делает замена.
9. Собрать отчёт `buildReplacementReportFile` с одной «ногой»
   (`kind: mode === "issue" ? "receive" : "return"`) и обеими подписями,
   сохранить через `storeReportSnapshotForAll`.
10. `revalidatePath("/fleet")`, `/fleet/${vehicleId}`, `/employees/${employeeId}`.

- [ ] **Шаг 3: Проверить типы и линт**

```bash
npx tsc --noEmit && npm run lint
```

- [ ] **Шаг 4: Проверить гарды сабагентом**

Запустить агента `security-guard` на `src/lib/actions/vehicle-handover-actions.ts`:
привязка к организации в каждом запросе, невозможность выдать чужую машину или
закрепить машину за сотрудником другой организации.

- [ ] **Шаг 5: Коммит**

```bash
git add src/types/vehicle-handover.ts src/lib/actions/vehicle-handover-actions.ts
git commit -m "feat(fleet): выдача и возврат авто одним действием"
```

---

### Задача 6: Мастер выдачи и возврата

**Файлы:**
- Создать: `src/app/(app)/fleet/handover/page.tsx`
- Создать: `src/components/fleet/handover-wizard.tsx`

**Интерфейсы:**
- Потребляет: `handOverVehicle` (задача 5), `getFreeVehicles` из
  `src/lib/fleet/replacement.ts`, `SignaturePad` из
  `src/components/fleet/signature-pad.tsx`
- Отдаёт: страницу `/fleet/handover?mode=issue|return`

- [ ] **Шаг 1: Страница**

Серверный компонент: гард `canEditModule(session, "fleet")` (иначе
`redirect("/fleet")`), читает `mode` из `searchParams` (значение не из списка →
`issue`), грузит списки:
- `issue`: сотрудники без закреплённой машины + свободные машины
  (`getFreeVehicles`)
- `return`: сотрудники с закреплённой машиной + их машины

и отдаёт их в `<HandoverWizard />`.

- [ ] **Шаг 2: Мастер**

Клиентский компонент по образцу `src/components/fleet/vehicle-replace-wizard.tsx`:
выбор сотрудника → выбор машины → пробег → предложение осмотреть (кнопка
«Осмотреть» открывает разметку повреждений, кнопка «Пропустить» идёт дальше) →
заметка и фото → подпись водителя (обязательна) и подпись принимающего
(необязательна, имя подставляется из профиля) → отправка `handOverVehicle`.

- [ ] **Шаг 3: Проверить оба режима глазами**

```bash
npm run dev
```
`/fleet/handover?mode=issue`: выдать свободную машину водителю без машины.
Проверить в базе:

```bash
docker exec -i supabase_db_kepwise psql -U postgres -d postgres -c \
  "select h.id, h.from_employee_id, h.to_employee_id, h.status, count(s.id) as подписей
   from public.vehicle_handovers h left join public.vehicle_handover_signatures s on s.handover_id=h.id
   group by h.id order by h.created_at desc limit 3;"
```
Ожидание: `from_employee_id` пуст, `to_employee_id` заполнен, статус
`submitted`, подписей 2.

- [ ] **Шаг 4: Проверки и коммит**

```bash
npm run lint && npm run test:run && npm run build
git add "src/app/(app)/fleet/handover" src/components/fleet/handover-wizard.tsx
git commit -m "feat(fleet): мастер выдачи и возврата авто"
```

---

### Задача 7: Акт выдачи при возврате

**Файлы:**
- Создать: `src/lib/fleet/last-handover.ts`
- Создать: `src/lib/fleet/last-handover.test.ts`
- Создать: `src/components/fleet/issue-act-block.tsx`
- Изменить: `src/app/(app)/fleet/handover/page.tsx`

**Интерфейсы:**
- Отдаёт:

```ts
export interface IssueActSummary {
  handoverId: string
  issuedOn: string        // YYYY-MM-DD
  odometerKm: number
  note: string | null
  signerNames: string[]
  /** Подписанный HTML акта; null — файл не сохранился. */
  reportUrl: string | null
}

export async function getIssueActForReturn(
  orgId: string,
  vehicleId: string,
  employeeId: string,
): Promise<IssueActSummary | null>
```

- [ ] **Шаг 1: Написать падающий тест на выбор акта**

Чистую часть — «какой из актов показывать» — вынести в функцию без I/O:

```ts
// src/lib/fleet/last-handover.test.ts
import { pickIssueAct } from "./last-handover";

const act = (id: string, submitted_at: string, to: string | null) => ({
  id, submitted_at, to_employee_id: to, status: "submitted" as const,
});

describe("pickIssueAct", () => {
  it("берёт последний акт, которым машину выдали именно этому водителю", () => {
    const rows = [act("a", "2026-01-01T10:00:00Z", "emp-1"), act("b", "2026-05-01T10:00:00Z", "emp-1")];
    expect(pickIssueAct(rows, "emp-1")?.id).toBe("b");
  });

  it("не берёт акт возврата — там водитель сдавал, а не получал", () => {
    expect(pickIssueAct([act("a", "2026-05-01T10:00:00Z", null)], "emp-1")).toBeNull();
  });

  it("не берёт акт другого водителя", () => {
    expect(pickIssueAct([act("a", "2026-05-01T10:00:00Z", "emp-2")], "emp-1")).toBeNull();
  });

  it("нет актов — нечего показывать", () => {
    expect(pickIssueAct([], "emp-1")).toBeNull();
  });
});
```

- [ ] **Шаг 2: Убедиться, что тест падает**

Запустить: `npx vitest run src/lib/fleet/last-handover.test.ts`
Ожидание: FAIL — `pickIssueAct` не определена.

- [ ] **Шаг 3: Реализовать выбор и загрузку**

```ts
// src/lib/fleet/last-handover.ts
type ActRow = { id: string; submitted_at: string | null; to_employee_id: string | null; status: string }

/**
 * Какой акт показывать при возврате: последний, которым машину ВЫДАЛИ именно
 * этому водителю. Акты возврата (to_employee_id пуст) пропускаем — там он
 * сдавал, а не получал.
 */
export function pickIssueAct<T extends ActRow>(rows: T[], employeeId: string): T | null {
  const mine = rows.filter(
    (r) => r.status === "submitted" && r.to_employee_id === employeeId && r.submitted_at,
  )
  if (!mine.length) return null
  return mine.reduce((a, b) => (a.submitted_at! > b.submitted_at! ? a : b))
}
```

Рядом — `getIssueActForReturn`: выбирает акты машины с
`.eq("organization_id", orgId)`, зовёт `pickIssueAct`, подтягивает имена
подписавших из `vehicle_handover_signatures` и подписанную ссылку на
`reports/<orgId>/<handoverId>.html` через `getSignedUrl`.

- [ ] **Шаг 4: Тесты проходят**

Запустить: `npx vitest run src/lib/fleet/last-handover.test.ts` → PASS

- [ ] **Шаг 5: Блок в мастере**

`issue-act-block.tsx` — серверный компонент: `<details>` с заголовком «Акт
выдачи», внутри дата, пробег на момент выдачи, заметка, имена подписавших и
ссылка «открыть акт». Если акта нет — строка «машину выдавали без акта».

Ключи:

```bash
npm run i18n:add -- handoverIssueAct "Übergabeprotokoll" "Акт выдачи" "Proces-verbal de predare" "Handover act" "Teslim tutanağı" "Protokół przekazania"
npm run i18n:add -- handoverIssueActNone "Ohne Protokoll ausgegeben" "Машину выдавали без акта" "Predat fără proces-verbal" "Handed out without an act" "Tutanaksız teslim edilmiş" "Wydano bez protokołu"
npm run i18n:add -- handoverOpenAct "Protokoll öffnen" "Открыть акт" "Deschide procesul-verbal" "Open the act" "Tutanağı aç" "Otwórz protokół"
```

- [ ] **Шаг 6: Проверить глазами весь круг**

Выдать машину водителю, затем открыть `/fleet/handover?mode=return` и выбрать
его: блок «Акт выдачи» показывает дату, пробег и подписи; ссылка открывает
сохранённый HTML.

- [ ] **Шаг 7: Проверки и коммит**

```bash
npm run lint && npm run test:run && npm run build
git add src/lib/fleet/last-handover.ts src/lib/fleet/last-handover.test.ts \
        src/components/fleet/issue-act-block.tsx "src/app/(app)/fleet/handover/page.tsx" \
        src/lib/i18n/messages.ts
git commit -m "feat(fleet): акт выдачи виден при возврате машины"
```

---

### Задача 8: Связать акты с карточками

Акт должен быть виден не только в момент передачи.

**Файлы:**
- Изменить: `src/app/(app)/fleet/[id]/page.tsx`
- Изменить: `src/app/(app)/employees/[id]/page.tsx`

- [ ] **Шаг 1: Список актов в карточке машины**

Добавить раздел «Передачи»: дата, направление (выдана / возвращена / замена),
водитель, пробег, ссылка на акт. Данные — `vehicle_handovers` по `vehicle_id` с
`.eq("organization_id", orgId)`, свежие сверху.

- [ ] **Шаг 2: То же в карточке сотрудника**

Тот же раздел по `from_employee_id`/`to_employee_id`.

- [ ] **Шаг 3: Проверки и коммит**

```bash
npm run lint && npm run test:run && npm run build
git add "src/app/(app)/fleet/[id]/page.tsx" "src/app/(app)/employees/[id]/page.tsx"
git commit -m "feat(fleet): история передач в карточках машины и сотрудника"
```

---

## Проверка перед сдачей

- [ ] Выдача: машина закрепляется, статус «Активна», акт с двумя подписями.
- [ ] Возврат: машина освобождается, статус «На базе», акт выдачи виден и
      открывается.
- [ ] Замена работает ровно как раньше — её мастер не менялся.
- [ ] Осмотр можно пропустить, и в акте это видно.
- [ ] `npm run lint` — 0 ошибок, `npm run test:run` — всё зелёное,
      `npm run build` — проходит.
- [ ] Миграция 090 отдана пользователю текстом ДО пуша.
