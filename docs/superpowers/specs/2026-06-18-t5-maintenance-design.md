# T5 — Ремонт и запчасти (M4) — Design

> Транш T5 из `docs/ROADMAP.md`. Георге заносит ремонты текстом; история по авто мгновенно;
> месячный отчёт для бухгалтерии. Модуль доступа: `maintenance`. Маршрут `/maintenance`.

## Решения
- **В объёме:** записи ремонтов (классификация незначит./серьёзный, внутренний/внешний сервис,
  статус, гарантия, стоимость, номер счёта), запчасти (название/номер/поставщик/стоимость/пробег),
  гарантийный баннер «вези к дилеру», история по авто, месячный CSV-отчёт бухгалтерии.
- **Отложено в T8 (Напоминания):** авто-оповещения по пробегу (масло/фильтр/ремни) — это логика
  напоминаний, отдельно от учёта ремонтов.
- Нейминг/паттерны — как в T4/fleet (organization_id, RLS-паттерн admin OR has_module).

## Данные (миграция `<ts>_016_maintenance.sql`)
Enum `repair_severity`: `minor` | `major`. Enum `repair_status`: `open` | `in_progress` | `done`.

Таблица **`repairs`**:
- `id`, `organization_id`, `vehicle_id`
- `occurred_on date not null`
- `severity repair_severity not null default 'minor'`
- `description text not null` (дефект)
- `is_external boolean not null default false` (внешний сервис)
- `service_name text not null default ''` (кто чинил, если внешний)
- `under_warranty boolean not null default false`
- `status repair_status not null default 'open'`
- `labor_cost numeric(10,2) not null default 0` (работа; запчасти — в `repair_parts`)
- `invoice_number text not null default ''` (для бухгалтерии)
- `odometer integer` (пробег на момент ремонта, nullable)
- `comment text not null default ''`
- `recorded_by`, `recorded_at`, `updated_at` (триггер)

Таблица **`repair_parts`** (1 ремонт → N запчастей):
- `id`, `organization_id`, `repair_id references repairs on delete cascade`
- `name text not null`, `part_number text not null default ''`, `supplier text not null default ''`
- `cost numeric(10,2) not null default 0`
- `install_odometer integer` (пробег установки, nullable)

Индексы: `repairs (organization_id, vehicle_id, occurred_on desc)`, `repair_parts (repair_id)`.
RLS на обеих: модуль `maintenance` по паттерну fleet (`is_active_member AND (is_org_admin OR has_module(org,'maintenance'))`), insert — `recorded_by = auth.uid()` (для repairs). Записи редактируемые.

## Чистая логика `src/lib/maintenance/calc.ts` (+ тесты)
- `repairTotal(laborCost: number, parts: {cost:number}[]): number` — работа + сумма запчастей.
- `isUnderWarranty(warrantyExpiresAt: string | null, today: string): boolean` — дата окончания ≥ сегодня.

## Server actions `src/lib/actions/maintenance.ts`
`requireMaintenanceAccess()` (модуль `maintenance` + admin). `addRepair`/`updateRepair`/`deleteRepair`,
`addRepairPart`/`deleteRepairPart`. insert с `organization_id`, `revalidatePath("/maintenance","layout")`.

## Чтение `src/lib/maintenance/query.ts`
- `getRepairs(orgId)` — все ремонты (newest first) + имя авто + сумма (labor + parts) + кол-во частей.
- `getRepair(orgId, id)` — ремонт + его запчасти + авто (с warranty-полями для баннера).
- `getMaintenanceReport(orgId, monthFilter?)` — плоские строки для CSV (авто, дата, дефект,
  сервис, гарантия, статус, работа, запчасти, итог, № счёта).

## UI `src/app/(app)/maintenance/` + `src/components/maintenance/`
- **Список** (`page.tsx`): ремонты (авто · дата · тяжесть · статус · итог €), кнопка «Добавить ремонт»,
  «Экспорт CSV». Цвет статуса (open/в работе/готово) и тяжести (minor/major) через токены.
- **Новый ремонт** (`new/page.tsx` + форма): авто (select), дата, дефект, тяжесть, внутр./внешний +
  сервис, гарантия, статус, работа €, № счёта, коммент. При выборе авто на гарантии — баннер
  «вези к дилеру: <warranty_dealer_name>».
- **Карточка** (`[id]/page.tsx`): данные ремонта + список запчастей + форма добавить запчасть + итог.
- Навигация: пункт «Ремонт» (по доступу `maintenance`/admin) — попадёт в «Ещё», т.к. это 5-й+ модуль.
- i18n во все 6 локалей.

## Экспорт CSV `/api/maintenance/export`
Плоский отчёт (как `/api/fuel/export`): авто, дата, дефект, сервис, гарантия, статус, работа,
запчасти(сумма), итог, № счёта. BOM + `;`.

## Тесты/верификация
`npm run test:run` (calc + i18n parity), `lint`, `build`, `migration up`. Ручная: добавить ремонт
с запчастью на авто на гарантии → виден баннер, итог = работа+запчасти, в списке и CSV.

## DoD
Георге заносит ремонт текстом с запчастями; история по авто мгновенна; гарантийный баннер;
месячный CSV-отчёт с номерами счетов.
