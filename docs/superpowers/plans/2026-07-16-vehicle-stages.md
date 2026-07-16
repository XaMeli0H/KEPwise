# Понятные стадии техники — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Заменить два путающихся индикатора (операционный статус + здоровье по ТО) одним понятным чипом «стадия», вычисляемым из существующих полей.

**Architecture:** Вариант A из спеки — стадия НЕ хранится в БД. Чистая функция `resolveVehicleStage(status, health)` схлопывает `VehicleStatus` + `HealthStatus` в одну из 6 стадий по приоритету (для фильтров две «сервисных» стадии объединяются в одну → 5 понятных фильтров). Никаких миграций, типов БД или server actions не трогаем.

**Tech Stack:** Next.js (App Router), TypeScript, Vitest (колокейт-тесты), Tailwind, i18n через `src/lib/i18n/messages.ts` (паритет 6 локалей).

**Спека:** `docs/superpowers/specs/2026-07-16-vehicle-stages-design.md`

---

## Карта файлов

- **Создать** `src/lib/fleet/stage.ts` — чистая логика стадии: тип, `resolveVehicleStage`, цвета, i18n-ключи, фильтр-группировка. Единственный источник правды.
- **Создать** `src/lib/fleet/stage.test.ts` — таблица `(status, health) → stage` + приоритеты.
- **Создать** `src/components/fleet/stage-badge.tsx` — клиентский чип стадии (по образцу `health-badge.tsx`).
- **Изменить** `src/lib/i18n/messages.ts` — 6 новых ключей во всех 6 локалях (через скрипт).
- **Изменить** `src/components/fleet/vehicle-card.tsx` — `HealthBadge` → `StageBadge`.
- **Изменить** `src/app/(app)/fleet/[id]/page.tsx` — `HealthBadge` → `StageBadge`, строка «Статус» показывает стадию, убрать `STATUS_KEY`.
- **Изменить** `src/app/(app)/fleet/page.tsx` — два ряда фильтров (health + state) → один ряд из 5 стадий.
- **Изменить** `src/components/fleet/breakdown-dialog.tsx` — понятные ярлыки вариантов.
- **Удалить** `src/components/ui/health-badge.tsx` — после переезда на `StageBadge` не используется.

---

## Task 1: Чистая логика стадии + тесты

**Files:**
- Create: `src/lib/fleet/stage.ts`
- Test: `src/lib/fleet/stage.test.ts`

- [ ] **Step 1: Написать падающий тест**

Create `src/lib/fleet/stage.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { resolveVehicleStage, stageToFilter } from "./stage";

describe("resolveVehicleStage — приоритет операционка > сервис", () => {
  it("out_of_service → broken даже при просроченном сервисе", () => {
    expect(resolveVehicleStage("out_of_service", "red")).toBe("broken");
  });
  it("in_maintenance → in_repair даже при жёлтом сервисе", () => {
    expect(resolveVehicleStage("in_maintenance", "yellow")).toBe("in_repair");
  });
  it("доступна + red → service_overdue", () => {
    expect(resolveVehicleStage("active", "red")).toBe("service_overdue");
    expect(resolveVehicleStage("at_base", "red")).toBe("service_overdue");
  });
  it("доступна + yellow → service_soon", () => {
    expect(resolveVehicleStage("active", "yellow")).toBe("service_soon");
    expect(resolveVehicleStage("reserved", "yellow")).toBe("service_soon");
  });
  it("active + green → working", () => {
    expect(resolveVehicleStage("active", "green")).toBe("working");
  });
  it("at_base / reserved + green → free", () => {
    expect(resolveVehicleStage("at_base", "green")).toBe("free");
    expect(resolveVehicleStage("reserved", "green")).toBe("free");
  });
});

describe("stageToFilter — две сервисных стадии в один фильтр", () => {
  it("service_soon и service_overdue → service", () => {
    expect(stageToFilter("service_soon")).toBe("service");
    expect(stageToFilter("service_overdue")).toBe("service");
  });
  it("остальные стадии маппятся 1:1", () => {
    expect(stageToFilter("broken")).toBe("broken");
    expect(stageToFilter("in_repair")).toBe("in_repair");
    expect(stageToFilter("working")).toBe("working");
    expect(stageToFilter("free")).toBe("free");
  });
});
```

- [ ] **Step 2: Запустить тест — убедиться, что падает**

Run: `npm run test:run -- src/lib/fleet/stage.test.ts`
Expected: FAIL — `Failed to resolve import "./stage"` (файла ещё нет).

- [ ] **Step 3: Реализовать `stage.ts`**

Create `src/lib/fleet/stage.ts`:

```ts
import type { VehicleStatus, HealthStatus } from "@/types/database";

// Единая «стадия» машины — производная, в БД не хранится (вариант A).
export type VehicleStage =
  | "broken"
  | "in_repair"
  | "service_overdue"
  | "service_soon"
  | "working"
  | "free";

// Схлопываем операционный статус + здоровье по ТО в одну стадию по приоритету:
// сломана > на ремонте > просрочен сервис > скоро сервис > в работе > свободна.
export function resolveVehicleStage(
  status: VehicleStatus,
  health: HealthStatus,
): VehicleStage {
  if (status === "out_of_service") return "broken";
  if (status === "in_maintenance") return "in_repair";
  // Доступна по статусу (active | at_base | reserved) — смотрим на сервис.
  if (health === "red") return "service_overdue";
  if (health === "yellow") return "service_soon";
  if (status === "active") return "working";
  return "free"; // at_base | reserved при зелёном сервисе
}

// Цвет точки чипа (Tailwind-классы).
export const STAGE_COLOR: Record<VehicleStage, string> = {
  broken: "bg-slate-400",
  in_repair: "bg-amber-500",
  service_overdue: "bg-red-500",
  service_soon: "bg-yellow-400",
  working: "bg-emerald-500",
  free: "bg-sky-500",
};

// i18n-ключ ярлыка стадии (см. messages.ts).
export const STAGE_LABEL_KEY: Record<VehicleStage, string> = {
  broken: "vehicleStageBroken",
  in_repair: "vehicleStageInRepair",
  service_overdue: "vehicleStageServiceOverdue",
  service_soon: "vehicleStageServiceSoon",
  working: "vehicleStageWorking",
  free: "vehicleStageFree",
};

// Фильтры списка флота: 5 понятных стадий (обе «сервисных» — один фильтр).
export type VehicleStageFilter =
  | "free"
  | "working"
  | "service"
  | "in_repair"
  | "broken";

export const VEHICLE_STAGE_FILTERS: VehicleStageFilter[] = [
  "free",
  "working",
  "service",
  "in_repair",
  "broken",
];

export function stageToFilter(stage: VehicleStage): VehicleStageFilter {
  if (stage === "service_soon" || stage === "service_overdue") return "service";
  return stage; // broken | in_repair | working | free совпадают 1:1
}

export const STAGE_FILTER_LABEL_KEY: Record<VehicleStageFilter, string> = {
  free: "vehicleStageFree",
  working: "vehicleStageWorking",
  service: "vehicleStageServiceSoon",
  in_repair: "vehicleStageInRepair",
  broken: "vehicleStageBroken",
};
```

- [ ] **Step 4: Запустить тест — убедиться, что проходит**

Run: `npm run test:run -- src/lib/fleet/stage.test.ts`
Expected: PASS (2 describe-блока, 8 тестов зелёные).

- [ ] **Step 5: Коммит**

```bash
git add src/lib/fleet/stage.ts src/lib/fleet/stage.test.ts
git commit -m "feat(fleet): чистая логика стадии техники + тесты"
```

---

## Task 2: i18n — 6 ключей во всех 6 локалях

**Files:**
- Modify: `src/lib/i18n/messages.ts` (через скрипт `npm run i18n:add`)

Порядок значений: `de, ru, ro, en, tr, pl`.

- [ ] **Step 1: Добавить ключи**

Выполнить по одной команде на ключ:

```bash
npm run i18n:add -- vehicleStageBroken "Defekt · wartet auf Reparatur" "Сломана · ждёт ремонта" "Defect · așteaptă reparație" "Broken · awaiting repair" "Arızalı · tamir bekliyor" "Uszkodzony · czeka na naprawę"
npm run i18n:add -- vehicleStageInRepair "In Reparatur" "На ремонте" "În reparație" "In repair" "Tamirde" "W naprawie"
npm run i18n:add -- vehicleStageServiceOverdue "Service überfällig" "Просрочен сервис" "Service depășit" "Service overdue" "Servis gecikti" "Serwis zaległy"
npm run i18n:add -- vehicleStageServiceSoon "Bald Service" "Скоро сервис" "Service curând" "Service soon" "Servis yakında" "Serwis wkrótce"
npm run i18n:add -- vehicleStageWorking "Im Einsatz" "В работе" "În lucru" "Working" "Çalışıyor" "W pracy"
npm run i18n:add -- vehicleStageFree "Frei" "Свободна" "Liberă" "Free" "Boşta" "Wolny"
```

- [ ] **Step 2: Проверить паритет локалей**

Run: `npm run test:run -- src/lib/i18n/messages.test.ts`
Expected: PASS — тест паритета видит новые ключи во всех 6 блоках.

- [ ] **Step 3: Коммит**

```bash
git add src/lib/i18n/messages.ts
git commit -m "i18n: ключи стадий техники (6 локалей)"
```

---

## Task 3: Компонент StageBadge

**Files:**
- Create: `src/components/fleet/stage-badge.tsx`

- [ ] **Step 1: Написать компонент**

Create `src/components/fleet/stage-badge.tsx` (по образцу существующего `health-badge.tsx` — клиентский, локаль через `useI18n`):

```tsx
"use client";

import type { VehicleStatus, HealthStatus } from "@/types/database";
import {
  resolveVehicleStage,
  STAGE_COLOR,
  STAGE_LABEL_KEY,
} from "@/lib/fleet/stage";
import { useI18n } from "@/lib/i18n/context";

// Единый чип стадии — заменяет показ статуса + health одновременно.
export function StageBadge({
  status,
  health,
}: {
  status: VehicleStatus;
  health: HealthStatus;
}) {
  const { t } = useI18n();
  const stage = resolveVehicleStage(status, health);
  return (
    <span className="inline-flex items-center gap-2 text-xs font-medium">
      <span className={`size-2.5 rounded-full ${STAGE_COLOR[stage]}`} />
      {t(STAGE_LABEL_KEY[stage])}
    </span>
  );
}
```

- [ ] **Step 2: Проверить, что собирается (типы)**

Run: `npx tsc --noEmit`
Expected: без ошибок в `stage-badge.tsx` (компонент пока нигде не используется — это ок).

- [ ] **Step 3: Коммит**

```bash
git add src/components/fleet/stage-badge.tsx
git commit -m "feat(fleet): компонент StageBadge"
```

---

## Task 4: Переезд карточки и детальной страницы на StageBadge

**Files:**
- Modify: `src/components/fleet/vehicle-card.tsx:3` (импорт), `:60` (бейдж)
- Modify: `src/app/(app)/fleet/[id]/page.tsx:9` (импорт), `:105-111` (убрать STATUS_KEY), `:141` (строка «Статус»), `:376` (бейдж)
- Delete: `src/components/ui/health-badge.tsx`

- [ ] **Step 1: `vehicle-card.tsx` — заменить импорт и бейдж**

Заменить импорт на строке 3:

```tsx
import { StageBadge } from "@/components/fleet/stage-badge";
```

Заменить строку 60 (`{health && <HealthBadge ... />}`) на:

```tsx
<StageBadge status={vehicle.status} health={health?.health_status ?? "green"} />
```

(Показываем стадию всегда, даже без строки health — по умолчанию сервис «green».)

- [ ] **Step 2: `fleet/[id]/page.tsx` — импорт, строка «Статус», бейдж, удалить STATUS_KEY**

Заменить импорт на строке 9:

```tsx
import { StageBadge } from "@/components/fleet/stage-badge";
```

Добавить импорт логики стадии (рядом с прочими импортами `@/lib/fleet/...`):

```tsx
import { resolveVehicleStage, STAGE_LABEL_KEY } from "@/lib/fleet/stage";
```

Удалить блок `STATUS_KEY` (строки 105-111):

```tsx
  const STATUS_KEY: Record<VehicleStatus, string> = {
    active: "active",
    at_base: "atBase",
    in_maintenance: "inMaintenance",
    out_of_service: "outOfService",
    reserved: "reserved",
  };
```

Заменить строку «Статус» (141) — теперь показывает стадию:

```tsx
    {
      label: t(locale, "status"),
      value: t(
        locale,
        STAGE_LABEL_KEY[resolveVehicleStage(v.status, h?.health_status ?? "green")],
      ),
    },
```

Заменить бейдж (376):

```tsx
            <StageBadge status={v.status} health={h?.health_status ?? "green"} />
```

- [ ] **Step 3: Проверить, что `VehicleStatus` больше не импортируется впустую**

Run: `npx tsc --noEmit`
Expected: если `VehicleStatus` в `[id]/page.tsx` стал неиспользуемым — убрать его из импорта типов, чтобы линт не ругался. Ошибок компиляции быть не должно.

- [ ] **Step 4: Удалить неиспользуемый HealthBadge**

Проверить, что больше нет ссылок:

Run: `grep -rn "health-badge\|HealthBadge" src/`
Expected: пусто.

```bash
git rm src/components/ui/health-badge.tsx
```

- [ ] **Step 5: Линт + типы**

Run: `npm run lint && npx tsc --noEmit`
Expected: без ошибок.

- [ ] **Step 6: Коммит**

```bash
git add -A
git commit -m "feat(fleet): стадия вместо статуса+health на карточке и детали авто"
```

---

## Task 5: Один ряд фильтров-стадий в списке флота

**Files:**
- Modify: `src/app/(app)/fleet/page.tsx`

Цель: убрать два ряда (health `green/yellow/red` + state `free/repair/busy`), поставить один ряд из 5 стадий. Один URL-параметр `stage`.

- [ ] **Step 1: Импорты и удаление старых state-хелперов**

В шапке файла заменить локальные типы состояния. Удалить строки 21-28:

```tsx
// Операционное состояние машины для фильтра: свободна / в ремонте / занята.
type VehicleState = "free" | "repair" | "busy";
const VEHICLE_STATES: VehicleState[] = ["free", "repair", "busy"];
const STATE_KEY: Record<VehicleState, string> = {
  free: "freeVehicles",
  repair: "filterInRepair",
  busy: "filterBusy",
};
```

Добавить импорт логики стадии (рядом с `import { compareFleetNumbers } ...`):

```tsx
import {
  resolveVehicleStage,
  stageToFilter,
  VEHICLE_STAGE_FILTERS,
  STAGE_FILTER_LABEL_KEY,
  type VehicleStageFilter,
} from "@/lib/fleet/stage";
```

- [ ] **Step 2: searchParams — один параметр `stage`**

Заменить сигнатуру (строка 33):

```tsx
  searchParams: Promise<{ stage?: string }>;
```

- [ ] **Step 3: Заменить логику фильтрации/счётчиков**

Удалить блок строк 93-127 (stateFilter, AVAILABLE/isFree/REPAIR/stateOf, filtered, counts, stateCounts) и поставить:

```tsx
  const stageFilter = VEHICLE_STAGE_FILTERS.includes(
    params.stage as VehicleStageFilter,
  )
    ? (params.stage as VehicleStageFilter)
    : null;

  // Стадия-фильтр машины = схлопнутая стадия (обе сервисных → «service»).
  const stageOf = (v: Vehicle): VehicleStageFilter =>
    stageToFilter(
      resolveVehicleStage(v.status, healthMap.get(v.id)?.health_status ?? "green"),
    );

  // Номера числовые (миграция 063) — сортируем численно, не по алфавиту.
  const allVehicles = ((vehicles as Vehicle[] | null) ?? []).sort((a, b) =>
    compareFleetNumbers(a.fleet_number, b.fleet_number),
  );
  const filtered = stageFilter
    ? allVehicles.filter((v) => stageOf(v) === stageFilter)
    : allVehicles;

  const stageCounts: Record<VehicleStageFilter, number> = {
    free: 0,
    working: 0,
    service: 0,
    in_repair: 0,
    broken: 0,
  };
  for (const v of allVehicles) stageCounts[stageOf(v)]++;
```

- [ ] **Step 4: `hrefWith` — только `stage`**

Заменить `hrefWith` (строки 188-196) на:

```tsx
  // Build a /fleet URL toggling the stage filter.
  const hrefWith = (nextStage: string | null) => {
    const qs = nextStage ? `?stage=${nextStage}` : "";
    return `/fleet${qs}`;
  };
```

- [ ] **Step 5: Заменить два ряда чипов на один**

Удалить оба блока фильтров (строки 223-261: ряд health-счётчиков и ряд state). Вместо них вставить один ряд из 5 стадий:

```tsx
      {/* Фильтр по стадии техники — тап по активному чипу сбрасывает фильтр. */}
      <div className="mb-4 grid grid-cols-3 gap-2 text-center text-xs">
        {VEHICLE_STAGE_FILTERS.map((stage) => {
          const active = stageFilter === stage;
          return (
            <Link
              key={stage}
              href={hrefWith(active ? null : stage)}
              aria-pressed={active}
              className={`rounded-xl p-2 shadow-sm ${
                active ? "bg-accent/15 ring-1 ring-accent" : "bg-card"
              }`}
            >
              <p className="font-semibold">{stageCounts[stage]}</p>
              <p className="text-muted-foreground">
                {t(locale, STAGE_FILTER_LABEL_KEY[stage])}
              </p>
            </Link>
          );
        })}
      </div>
```

- [ ] **Step 6: Убрать осиротевшие импорты типов**

Проверить: `VehicleHealth` всё ещё используется (`healthMap`), оставить. Если `VehicleState`-остатков нет — ок.

Run: `npm run lint && npx tsc --noEmit`
Expected: без ошибок, без предупреждений о неиспользуемых импортах.

- [ ] **Step 7: Коммит**

```bash
git add src/app/\(app\)/fleet/page.tsx
git commit -m "feat(fleet): один ряд фильтров по стадиям вместо health+state"
```

---

## Task 6: Понятные ярлыки в диалоге поломки

**Files:**
- Modify: `src/components/fleet/breakdown-dialog.tsx:75-76`

Значения статусов в БД не меняются (`out_of_service` / `in_maintenance`) — только текст.

- [ ] **Step 1: Заменить ярлыки опций**

Заменить строки 75-76:

```tsx
          <option value="out_of_service">{t("vehicleStageBroken")}</option>
          <option value="in_maintenance">{t("vehicleStageInRepair")}</option>
```

- [ ] **Step 2: Линт + типы**

Run: `npm run lint && npx tsc --noEmit`
Expected: без ошибок.

- [ ] **Step 3: Коммит**

```bash
git add src/components/fleet/breakdown-dialog.tsx
git commit -m "feat(fleet): понятные ярлыки исхода поломки (сломана / на ремонте)"
```

---

## Task 7: Полная проверка + визуальный контроль

**Files:** нет изменений (верификация).

- [ ] **Step 1: Прогнать весь набор**

Run: `npm run lint && npm run test:run && npm run build`
Expected: всё зелёное. Тесты `stage.test.ts` и `messages.test.ts` — PASS.

- [ ] **Step 2: Визуальная проверка (по конвенции проекта — реальный скрин для UI)**

Поднять прод-сборку и глазами проверить:
- `/fleet`: один ряд из 5 чипов-стадий, счётчики сходятся, тап фильтрует, повторный тап сбрасывает.
- Карточка машины: чип стадии показывает корректную стадию/цвет (сломанная — серый, скоро сервис — жёлтый, просрочен — красный).
- `/fleet/[id]`: строка «Статус» и бейдж — оба показывают стадию, без «Простой».
- Диалог поломки: варианты «Сломана · ждёт ремонта» / «На ремонте».

```bash
npm run build && npm run start
```

Открыть в браузере (Playwright MCP или вручную), снять скрин `/fleet` и карточки. Убрать временный скрин после проверки.

- [ ] **Step 3: Финальный коммит (если правки после визуалки)**

Только если что-то поправили:

```bash
git add -A
git commit -m "fix(fleet): правки после визуальной проверки стадий"
```

---

## Self-Review (выполнено при написании)

- **Покрытие спеки:** модель 6 стадий + приоритеты → Task 1; i18n 6 локалей → Task 2; `resolveVehicleStage` источник правды → Task 1; StageBadge + список/карточка/деталь → Task 3-5; диалог поломки → Task 6; БД/миграции/типы не трогаем → нигде нет миграций; удаление HealthBadge → Task 4. `reserved → free` и «просрочен как вариант скоро-сервис» зашиты в `resolveVehicleStage`/`stageToFilter`.
- **Плейсхолдеров нет:** весь код приведён целиком.
- **Согласованность имён:** `resolveVehicleStage`, `stageToFilter`, `VEHICLE_STAGE_FILTERS`, `STAGE_LABEL_KEY`, `STAGE_FILTER_LABEL_KEY`, `STAGE_COLOR`, `VehicleStage`, `VehicleStageFilter` — используются одинаково во всех задачах. i18n-ключи `vehicleStage*` совпадают между Task 2 и потребителями.
