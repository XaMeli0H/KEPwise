# T4 — Топливо (помесячный учёт расхода) — Design

> Транш T4, часть A (учёт) из `docs/ROADMAP.md`. OCR счетов и стоимость в € — отложено
> (AI-трек / позже). Цель: ответственный за топливо раз в месяц вносит по каждому авто
> новый одометр и литры за месяц; приложение показывает фактический расход (л/100км) и
> динамику к прошлому месяцу.

## Контекст и переиспользование
- `vehicles` уже содержит `current_odometer` и `assigned_employee_id` (водитель).
- Поле `vehicles.avg_fuel_consumption` используется для **флага аномалии** (факт vs теория
  км×расход > 10%, правило ТЗ). Основной индикатор тренда — месяц-к-месяцу.
- Паттерн append-only `vehicle_odometer_entries` — образец стиля, но топливо **редактируемое**
  (см. ниже), это не аудит-данные.
- Модульный доступ — через `organization_members.module_access` + RLS-хелпер
  `current_user_has_module(org, '<key>')` + гард в server action с admin-bypass
  (образец `requireFleetAccess` в `src/lib/actions/fleet.ts`).

## Решения (зафиксировано с заказчиком)
- Учёт **помесячный, на авто** (не по каждой заправке). Один ответственный человек.
- Вводятся только **одометр** (на конец месяца) и **литры** за месяц. **Без € и без топливных карт.**
- **Основной показатель — л/100км.** **Второстепенный — %Δ к прошлому месяцу** (🔴 если расход
  вырос, 🟢 если снизился). У первого месяца %Δ нет.
- **Флаг аномалии (правило ТЗ):** теор. литры = `км/100 × avg_fuel_consumption`; если факт
  превышает теорию более чем на **10%** (порог) → ⚠️ ВНИМАНИЕ. (Если у авто нет
  `avg_fuel_consumption` — флаг не считаем.)
- Экспорт — **CSV** (открывается в Excel; настоящий `.xlsx` потребовал бы библиотеку — отложено).
- Записи **редактируемые** (исправить опечатку одометра/литров).

## Архитектура (вертикальный срез)

### 1. Миграция `supabase/migrations/<timestamp>_013_fuel.sql`
> (Зазор миграции `004` остаётся историческим; используем следующий номер 013.)

Таблица **`public.fuel_entries`**:
- `id uuid pk default gen_random_uuid()`
- `organization_id uuid not null references organizations on delete cascade`
- `vehicle_id uuid not null references vehicles on delete cascade`
- `period_month date not null` — первое число месяца (нормализуется в server action)
- `odometer integer not null check (odometer >= 0)` — показание на конец месяца
- `liters numeric(8,2) not null check (liters >= 0)`
- `recorded_by uuid not null references auth.users on delete restrict`
- `recorded_at timestamptz not null default now()`
- `comment text not null default ''`
- `updated_at timestamptz not null default now()` (триггер `set_updated_at`)
- `unique (vehicle_id, period_month)`

Индексы: `(organization_id, vehicle_id, period_month desc)`.

RLS (`enable row level security`), ключ модуля **`fuel`**:
- select: `current_user_is_active_member(org) and current_user_has_module(org,'fuel')` (admin
  проходит через хелперы как в остальных таблицах).
- insert/update/delete: то же + `current_user_has_module(org,'fuel')`; для insert `recorded_by = auth.uid()`.

> Примечание: ключ `fuel` — новый модуль доступа. В UI выдачи прав (`settings/team`) добавить
> переключатель `fuel`. Admin всегда имеет доступ (bypass в гардe и в RLS-хелперах).

### 2. Чистая логика `src/lib/fuel/calc.ts` (+ `calc.test.ts`)
Без I/O, колокейт-тесты Vitest:
- `kmDriven(currentOdo: number, previousOdo: number): number | null` — `current - previous`,
  `null` если `previous == null` или результат `<= 0` (некорректно/нет базы).
- `litersPer100(liters: number, km: number): number | null` — `liters / km * 100`, `null` при `km <= 0`.
- `consumptionTrend(current: number | null, previous: number | null): { deltaPct: number; direction: "up" | "down" | "flat" } | null`
  — `null` если нет одного из значений; `deltaPct = (current - previous) / previous * 100`;
  `direction`: `up` (🔴) если `current > previous`, `down` (🟢) если меньше, иначе `flat`.
- `theoreticalLiters(km: number, consumption: number | null): number | null` — `km/100 * consumption`,
  `null` если `consumption` пуст или `km <= 0`.
- `isOverConsumption(actualLiters: number, theoreticalLiters: number | null, thresholdPct = 10): boolean`
  — `theoreticalLiters != null && actualLiters > theoreticalLiters * (1 + thresholdPct/100)`.

### 3. Server actions `src/lib/actions/fuel.ts`
`"use server"`, `requireFuelAccess(session)` (module `fuel` + admin bypass), `createClient()`:
- `addFuelEntry({ vehicleId, periodMonth, odometer, liters, comment })` — нормализует
  `periodMonth` к 1-му числу; insert с `organization_id`, `recorded_by`; `revalidatePath`.
- `updateFuelEntry({ id, odometer, liters, comment })`.
- `deleteFuelEntry({ id })`.
«Предыдущий одометр» для подсказки в форме и для расчёта берётся из последней записи топлива
этого авто (по `period_month`), а при её отсутствии — из `vehicles.current_odometer`.

### 4. Чтение/агрегация для UI
Серверная функция (в actions или `src/lib/fuel/query.ts`) собирает по авто список месяцев,
упорядоченных по `period_month`, и для каждого считает `km`, `л/100км`, `%Δ` к предыдущему
месяцу через чистую логику (§2). Локаль — `resolveLocale(session.profile?.locale)`.

### 5. UI `src/app/(app)/fuel/` + `src/components/fuel/` (mobile-first)
- **Список авто** (`fuel/page.tsx`): по каждому авто — крупно текущий **л/100км** + цветной
  **%Δ** (🔴/🟢) к прошлому месяцу; кнопка «Внести за месяц».
- **Форма ввода** (компонент): месяц, одометр (предыдущий показан для справки), литры, коммент.
  Используется и для добавления, и для правки.
- **История авто** (`fuel/[vehicleId]/page.tsx`): строки по месяцам — месяц · одометр · км ·
  литры · л/100км · %Δ (🔴/🟢).
- Пункт навигации «Топливо» (по доступу `fuel`/admin) в `app-shell`.
- Кнопка **Экспорт CSV** на странице списка.

### 6. Экспорт CSV
Серверный route/action отдаёт CSV: `авто, месяц, одометр, км, литры, л/100км, %Δ`. Без новых
зависимостей. (`.xlsx` — позже при необходимости.)

### 7. i18n (паритет 6 локалей)
Новые ключи во ВСЕ 6 (`de, ru, ro, en, tr, pl`) в `src/lib/i18n/messages.ts`: пункт навигации,
заголовки, поля формы (месяц/одометр/литры), «л/100км», «расход вырос/снизился», «Внести за
месяц», «Экспорт CSV», статусы. Паритет проверяет `messages.test.ts`.

### 8. Seed
`scripts/seed-pilot.ts`: 2–3 месяца `fuel_entries` для нескольких пилотных авто (с реалистичными
одометрами/литрами, чтобы был виден тренд 🔴/🟢). Выдать модуль `fuel` админу/ответственному.

## Тестирование и верификация
- `npm run test:run` — зелёный (вкл. `src/lib/fuel/calc.test.ts` и паритет i18n).
- `npm run lint`, `npm run build`.
- `npm run db:reset && npm run seed` — миграция применяется на чистой БД, RLS покрывает `fuel_entries`.
- Ручная проверка: внести месяц для авто → виден л/100км; внести следующий → виден %Δ 🔴/🟢;
  CSV скачивается и открывается таблицей.

## Out of scope (отложено)
- Стоимость в € и отчёт бухгалтерии по деньгам.
- Топливные карты (номер/провайдер Hoyer/DKV/UTA).
- Пер-заправочный ввод; OCR счетов (Excel/PDF) — AI-трек.
- Фиксация уровня бака при передаче авто — относится к T3 (передача), который отложен.
- Настоящий `.xlsx` экспорт.

## DoD
Ответственный вносит за месяц одометр + литры по авто; приложение показывает л/100км и динамику
к прошлому месяцу (🔴/🟢); отчёт выгружается в CSV.
