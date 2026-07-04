# Damage Marks v2 Implementation Plan (Ф1 + прототип Ф2/Ф3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Заменить зонную отметку повреждений на точечные метки (пины/линии/рисование) с типами, новой «мордой» и заделом под ИИ; параллельно дать пользователю прототип сессий/ремонта (Ф2/Ф3) на локальном сервере.

**Architecture:** Данные скетча остаются в `van-sketch/paths.ts` (единый источник правды). Метка = `{view, zoneId, label, damageType, markKind, points[]}`; координаты в viewBox отображаемого вида, слой меток вне зеркалирующего трансформа. БД: append-only `vehicle_damage_marks` + новые nullable-колонки (миграция 043). Ф2/Ф3 (сессии, подписи, ремонт, email) реализуются отдельным планом после обкатки прототипа.

**Tech Stack:** Next.js App Router, Supabase (RLS), Vitest, vanilla SVG/pointer events, i18n 6 локалей.

**Specs:** `docs/superpowers/specs/2026-07-04-damage-marks-design.md`, `…-damage-sessions-repair-design.md`.

---

### Task 0: Прототип Ф2/Ф3 (scratchpad, вне репозитория)

**Files:**
- Modify: `<scratchpad>/final.html` (одноразовый прототип, НЕ коммитится)

Цель — дать пользователю пощупать флоу до реализации. Кода в репо нет, TDD не применяется, критерий приёмки — визуальная проверка в браузере + одобрение пользователя.

- [x] **Step 1: Хаб** — стартовый экран: схема с «открытыми» метками (read-only), кнопки «Добавить повреждения», «Кузовной ремонт» (disabled без открытых меток), история сессий.
- [x] **Step 2: Мастер осмотра, 4 шага** — (1) существующая разметка; (2) виновник: select из фейковых водителей + «не установлен» + комментарий; (3) подписи: канвасы «водитель» и «проверяющий» (обязательны), «+ свидетель» (имя + канвас, опционально), кнопка «очистить» у каждого; (4) оценка €: number input + комментарий; «Завершить» блокируется без обязательных подписей.
- [x] **Step 3: Подпись-канвас** — pointer events, `touch-action:none`, линия ~2.5px, экспорт dataURL (в прототипе просто хранится в памяти).
- [x] **Step 4: Мастер ремонта** — список открытых меток с чекбоксами (+ «выбрать все»), для выбранных резолюция «отремонтировано»/«замена», комментарий, «Провести ремонт» → метки закрываются, сессия в истории.
- [x] **Step 5: История + письмо** — карточка сессии раскрывается: все данные + блок «Письмо в бюро (превью)» — тот HTML, что реально уйдёт на email.
- [x] **Step 6: Визуальная проверка** (скриншоты каждого шага) и ссылка пользователю.

### Task 1: Миграция 043 — геометрия меток

**Files:**
- Create: `supabase/migrations/20260704120000_043_damage_mark_geometry.sql`

- [x] **Step 1: Написать миграцию**

```sql
-- Точечные метки повреждений: тип, вид метки, геометрия, источник (задел под ИИ).
-- Старые строки остаются зонными (mark_kind='zone'), append-only история не трогается.

alter table public.vehicle_damage_marks
  add column if not exists damage_type text
    check (damage_type in ('scratch','dent','chip','glass_crack','rust','other')),
  add column if not exists mark_kind text
    check (mark_kind in ('zone','point','line','stroke')),
  add column if not exists points jsonb,
  add column if not exists source text not null default 'manual'
    check (source in ('manual','ai'));

update public.vehicle_damage_marks set mark_kind = 'zone' where mark_kind is null;
```

- [x] **Step 2: Применить локально**

Run: `npm run db:reset`
Expected: все миграции применяются без ошибок, включая 043.

- [x] **Step 3: Commit**

```bash
git add supabase/migrations/20260704120000_043_damage_mark_geometry.sql
git commit -m "feat(fleet): migration 043 — damage mark geometry (type, kind, points, source)"
```

### Task 2: Новая «морда» + удаление боковых зеркал в paths.ts

**Files:**
- Modify: `src/components/fleet/van-sketch/paths.ts` (const FRONT: строки ~189–268; makeSide: decor «зеркало» ~строки 138–140, панель `mirror` ~строка 177)
- Test: `src/components/fleet/van-sketch/paths.test.ts`

- [x] **Step 1: Дописать в paths.test.ts падающий тест**

```ts
  it('side views have no mirror zone (mirrors live on the front view)', () => {
    expect(VAN_SKETCH.left.panels.some((p) => p.id === 'mirror')).toBe(false)
    expect(sketchForView('right').data.panels.some((p) => p.id === 'mirror')).toBe(false)
    expect(VAN_SKETCH.front.panels.some((p) => p.id === 'mirror-left')).toBe(true)
  })
```

- [x] **Step 2: Убедиться, что тест падает**

Run: `npm run test:run -- van-sketch`
Expected: FAIL — `mirror` пока есть на боковых видах.

- [x] **Step 3: paths.ts — удалить зеркало из makeSide**

Удалить из decor:
```ts
    // зеркало
    { tier: 'detail', shape: path('M 164 100 L 136 90') },
    { tier: 'detail', shape: rect(118, 78, 17, 30, 5) },
```
Удалить из panels:
```ts
    { id: 'mirror', labelKey: 'zoneMirror', shape: rect(112, 72, 30, 44, 6) },
```

- [x] **Step 4: paths.ts — заменить const FRONT целиком** (геометрия утверждена в прототипе, `front-v2.js`)

```ts
const FRONT: SketchViewData = {
  viewBox: '0 0 640 320',
  decor: [
    // кузов: высокий, почти прямоугольный, умеренно скруглённые верхние углы
    {
      tier: 'outline',
      shape: path(
        'M 222 280 L 222 70 Q 222 42 250 42 L 390 42 Q 418 42 418 70 ' +
          'L 418 280 Q 418 286 410 286 L 230 286 Q 222 286 222 280 Z',
      ),
    },
    // шов колпака высокой крыши
    { tier: 'detail', shape: path('M 223 86 Q 320 78 417 86') },
    // лобовое стекло: большое, почти вертикальное
    {
      tier: 'detail',
      glass: true,
      shape: path(
        'M 244 94 L 396 94 Q 406 94 407 104 L 411 166 Q 412 174 403 174 L 237 174 ' +
          'Q 228 174 229 166 L 233 104 Q 234 94 244 94 Z',
      ),
    },
    // дворники в парковке
    { tier: 'detail', shape: path('M 252 170 Q 284 156 314 152 M 332 170 Q 364 156 394 152') },
    // капот: кромка снизу + боковые линии разъёма
    { tier: 'detail', shape: path('M 227 204 L 413 204') },
    { tier: 'faint', shape: path('M 232 178 Q 228 191 227 203 M 408 178 Q 412 191 413 203') },
    // фары: чёткие блоки с лампой и разделителем
    { tier: 'detail', shape: rect(228, 208, 48, 24, 6) },
    { tier: 'detail', shape: circle(248, 220, 6.5) },
    { tier: 'faint', shape: path('M 262 212 L 262 228') },
    { tier: 'detail', shape: rect(364, 208, 48, 24, 6) },
    { tier: 'detail', shape: circle(392, 220, 6.5) },
    { tier: 'faint', shape: path('M 378 212 L 378 228') },
    // решётка: рамка + ламели
    { tier: 'detail', shape: rect(284, 206, 72, 28, 6) },
    { tier: 'faint', shape: path('M 290 215 L 350 215 M 290 222 L 350 222') },
    // бампер: верхняя кромка
    { tier: 'detail', shape: path('M 222 240 L 418 240') },
    // номерной знак
    { tier: 'detail', shape: rect(291, 248, 58, 16, 2) },
    // противотуманки
    { tier: 'detail', shape: rect(234, 252, 24, 12, 4) },
    { tier: 'detail', shape: rect(382, 252, 24, 12, 4) },
    // нижний воздухозаборник
    { tier: 'faint', shape: rect(276, 270, 88, 9, 4) },
    // зеркала: двойные ножки + корпус
    { tier: 'detail', shape: path('M 222 106 L 204 102 M 222 116 L 205 121') },
    { tier: 'detail', shape: rect(186, 92, 19, 40, 5) },
    { tier: 'detail', shape: path('M 418 106 L 436 102 M 418 116 L 435 121') },
    { tier: 'detail', shape: rect(435, 92, 19, 40, 5) },
    // колёса под кузовом
    { tier: 'detail', shape: path('M 234 286 L 234 301 Q 234 304 238 304 L 262 304 Q 266 304 266 301 L 266 286') },
    { tier: 'detail', shape: path('M 374 286 L 374 301 Q 374 304 378 304 L 402 304 Q 406 304 406 301 L 406 286') },
    // земля
    { tier: 'faint', shape: path('M 176 310 L 464 310') },
  ],
  panels: [
    {
      id: 'windshield',
      labelKey: 'zoneWindshield',
      shape: path(
        'M 244 94 L 396 94 Q 406 94 407 104 L 411 166 Q 412 174 403 174 L 237 174 ' +
          'Q 228 174 229 166 L 233 104 Q 234 94 244 94 Z',
      ),
    },
    { id: 'hood', labelKey: 'zoneHood', shape: path('M 229 176 L 411 176 L 413 206 L 227 206 Z') },
    { id: 'grille', labelKey: 'zoneGrille', shape: rect(284, 206, 72, 30, 6) },
    { id: 'headlight-left', labelKey: 'zoneHeadlightLeft', shape: rect(226, 206, 54, 30, 6) },
    { id: 'headlight-right', labelKey: 'zoneHeadlightRight', shape: rect(360, 206, 54, 30, 6) },
    {
      id: 'bumper-front',
      labelKey: 'zoneBumperFront',
      shape: path('M 222 236 L 418 236 L 418 280 Q 418 286 410 286 L 230 286 Q 222 286 222 280 Z'),
    },
    { id: 'mirror-left', labelKey: 'zoneMirrorLeft', shape: rect(182, 88, 27, 48, 6) },
    { id: 'mirror-right', labelKey: 'zoneMirrorRight', shape: rect(431, 88, 27, 48, 6) },
  ],
}
```

- [x] **Step 5: Тесты зелёные**

Run: `npm run test:run -- van-sketch`
Expected: PASS (в т.ч. legacy zone ids переда — все 8 на месте).

- [x] **Step 6: Перегенерировать печатный бланк**

Run: `npx tsx scripts/generate-damage-sketch.ts`
Затем PNG пересъёмкой SVG (headless-браузером открыть `public/damage-sketch.svg`, скриншот в `public/damage-sketch.png` с прежними размерами).

- [x] **Step 7: Commit**

```bash
git add src/components/fleet/van-sketch/ public/damage-sketch.svg public/damage-sketch.png
git commit -m "feat(fleet): front view redrawn (van proportions, clear elements), side mirrors removed from side views"
```

### Task 3: Типы + чистая логика меток (TDD)

**Files:**
- Modify: `src/types/vehicle-inspection.ts`
- Create: `src/lib/fleet/damage-marks.ts`
- Test: `src/lib/fleet/damage-marks.test.ts`

- [x] **Step 1: Обновить типы** (`vehicle-inspection.ts` — заменить DamageMark, дополнить Row)

```ts
export type DamageType = 'scratch' | 'dent' | 'chip' | 'glass_crack' | 'rust' | 'other'

export type MarkKind = 'zone' | 'point' | 'line' | 'stroke'

export interface SketchPoint {
  x: number
  y: number
}

export interface DamageMark {
  view: VehicleView
  zoneId: string
  label: string
  markKind: MarkKind
  damageType?: DamageType | null
  points?: SketchPoint[] | null
  severity?: DamageSeverity | null
  comment?: string | null
  photoUrl?: string | null
}
```

В `VehicleInspectionDamageRow` добавить: `damage_type: DamageType | null; mark_kind: MarkKind; points: SketchPoint[] | null; source: 'manual' | 'ai'`.

- [x] **Step 2: Написать падающие тесты** `src/lib/fleet/damage-marks.test.ts`

```ts
import { describe, expect, it } from 'vitest'
import { decimatePoints, isValidMarkGeometry, MAX_STROKE_POINTS } from './damage-marks'

describe('decimatePoints', () => {
  it('drops points closer than minDist but keeps first and last', () => {
    const pts = [
      { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 10, y: 0 }, { x: 10.5, y: 0 },
    ]
    expect(decimatePoints(pts, 3)).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10.5, y: 0 }])
  })
  it('caps stroke length at MAX_STROKE_POINTS', () => {
    const pts = Array.from({ length: MAX_STROKE_POINTS * 2 }, (_, i) => ({ x: i * 100, y: 0 }))
    expect(decimatePoints(pts, 1).length).toBeLessThanOrEqual(MAX_STROKE_POINTS)
  })
})

describe('isValidMarkGeometry', () => {
  it('point needs exactly 1 point', () => {
    expect(isValidMarkGeometry('point', [{ x: 1, y: 2 }])).toBe(true)
    expect(isValidMarkGeometry('point', [{ x: 1, y: 2 }, { x: 3, y: 4 }])).toBe(false)
  })
  it('line needs exactly 2 points', () => {
    expect(isValidMarkGeometry('line', [{ x: 1, y: 2 }, { x: 3, y: 4 }])).toBe(true)
    expect(isValidMarkGeometry('line', [{ x: 1, y: 2 }])).toBe(false)
  })
  it('stroke needs 2..MAX points', () => {
    expect(isValidMarkGeometry('stroke', [{ x: 1, y: 2 }, { x: 3, y: 4 }])).toBe(true)
    expect(isValidMarkGeometry('stroke', [{ x: 1, y: 2 }])).toBe(false)
  })
  it('zone must have no points', () => {
    expect(isValidMarkGeometry('zone', null)).toBe(true)
    expect(isValidMarkGeometry('zone', [{ x: 1, y: 2 }])).toBe(false)
  })
  it('rejects non-finite coordinates', () => {
    expect(isValidMarkGeometry('point', [{ x: Number.NaN, y: 2 }])).toBe(false)
  })
})
```

- [x] **Step 3: Убедиться, что падают** — `npm run test:run -- damage-marks` → FAIL (модуля нет).

- [x] **Step 4: Реализовать** `src/lib/fleet/damage-marks.ts` (чистая логика, без I/O)

```ts
// Чистая логика точечных меток повреждений: декимация штриха и валидация геометрии.
// Используется и клиентом (карандаш), и server action (проверка входа).

import type { MarkKind, SketchPoint } from '@/types/vehicle-inspection'

/** Максимум точек в одном штрихе (ограничивает размер jsonb). */
export const MAX_STROKE_POINTS = 200

/** Прореживание точек штриха: сосед ближе minDist отбрасывается, первая/последняя остаются. */
export function decimatePoints(points: SketchPoint[], minDist: number): SketchPoint[] {
  if (points.length <= 2) return points.slice(0, MAX_STROKE_POINTS)
  const result: SketchPoint[] = [points[0]]
  for (let i = 1; i < points.length - 1; i++) {
    const prev = result[result.length - 1]
    if (Math.hypot(points[i].x - prev.x, points[i].y - prev.y) >= minDist) {
      result.push(points[i])
      if (result.length >= MAX_STROKE_POINTS - 1) break
    }
  }
  result.push(points[points.length - 1])
  return result
}

function isFinitePoint(p: unknown): p is SketchPoint {
  return (
    typeof p === 'object' && p !== null &&
    Number.isFinite((p as SketchPoint).x) && Number.isFinite((p as SketchPoint).y)
  )
}

/** Соответствие числа точек виду метки (и валидность самих координат). */
export function isValidMarkGeometry(kind: MarkKind, points: SketchPoint[] | null | undefined): boolean {
  if (kind === 'zone') return points == null || points.length === 0
  if (!Array.isArray(points) || !points.every(isFinitePoint)) return false
  if (kind === 'point') return points.length === 1
  if (kind === 'line') return points.length === 2
  return points.length >= 2 && points.length <= MAX_STROKE_POINTS
}
```

- [x] **Step 5: Тесты зелёные** — `npm run test:run -- damage-marks` → PASS.

- [x] **Step 6: Commit**

```bash
git add src/types/vehicle-inspection.ts src/lib/fleet/damage-marks.ts src/lib/fleet/damage-marks.test.ts
git commit -m "feat(fleet): damage mark types v2 + pure geometry logic (decimation, validation)"
```

### Task 4: i18n — ключи типов/инструментов (6 локалей)

**Files:**
- Modify: `src/lib/i18n/messages.ts` (через `npm run i18n:add`)

- [x] **Step 1: Добавить ключи** (каждая команда добавляет ключ во все 6 локалей)

```bash
npm run i18n:add -- damageTypeScratch "Kratzer" "Царапина" "Zgârietură" "Scratch" "Çizik" "Rysa"
npm run i18n:add -- damageTypeDent "Delle" "Вмятина" "Îndoitură" "Dent" "Göçük" "Wgniecenie"
npm run i18n:add -- damageTypeChip "Steinschlag" "Скол" "Ciobitură" "Chip" "Çentik" "Odprysk"
npm run i18n:add -- damageTypeGlassCrack "Glasriss" "Трещина стекла" "Fisură geam" "Glass crack" "Cam çatlağı" "Pęknięcie szyby"
npm run i18n:add -- damageTypeRust "Rost" "Ржавчина" "Rugină" "Rust" "Pas" "Rdza"
npm run i18n:add -- damageTypeOther "Sonstiges" "Другое" "Altele" "Other" "Diğer" "Inne"
npm run i18n:add -- damageToolPoint "Punkt" "Точка" "Punct" "Point" "Nokta" "Punkt"
npm run i18n:add -- damageToolLine "Linie" "Линия" "Linie" "Line" "Çizgi" "Linia"
npm run i18n:add -- damageToolDraw "Stift" "Карандаш" "Creion" "Pencil" "Kalem" "Ołówek"
npm run i18n:add -- damageMarkKindLine "Linie" "линия" "linie" "line" "çizgi" "linia"
npm run i18n:add -- damageMarkKindStroke "Zeichnung" "рисунок" "desen" "drawing" "çizim" "rysunek"
npm run i18n:add -- damageLineTapEnd "Endpunkt antippen" "Тапни конец линии" "Atinge capătul liniei" "Tap the end of the line" "Çizginin ucuna dokunun" "Stuknij koniec linii"
npm run i18n:add -- damageMarkHint "Schäden auf der Skizze markieren." "Отметь повреждения на схеме." "Marchează daunele pe schiță." "Mark the damage on the sketch." "Hasarları kroki üzerinde işaretleyin." "Zaznacz uszkodzenia na szkicu."
```

- [x] **Step 2: Паритет** — `npm run test:run -- messages` → PASS.

- [x] **Step 3: Commit** — `git add src/lib/i18n/messages.ts && git commit -m "i18n: damage mark types and tools (6 locales)"`.

### Task 5: Server action — новые поля + серверная валидация

**Files:**
- Modify: `src/lib/actions/vehicle-inspection-actions.ts`

- [x] **Step 1: Обновить `saveVehicleInspection`** — маппинг rows и валидация:

```ts
import { isValidMarkGeometry } from "@/lib/fleet/damage-marks";

const VIEWS = new Set(["front", "rear", "left", "right", "top"]);
const DAMAGE_TYPES = new Set(["scratch", "dent", "chip", "glass_crack", "rust", "other"]);
const MARK_KINDS = new Set(["zone", "point", "line", "stroke"]);

// внутри saveVehicleInspection, до insert осмотра:
for (const d of damages) {
  if (
    !VIEWS.has(d.view) ||
    !MARK_KINDS.has(d.markKind) ||
    (d.damageType != null && !DAMAGE_TYPES.has(d.damageType)) ||
    !isValidMarkGeometry(d.markKind, d.points ?? null) ||
    typeof d.zoneId !== "string" || d.zoneId.length === 0 || d.zoneId.length > 64 ||
    typeof d.label !== "string" || d.label.length === 0 || d.label.length > 200
  ) {
    return { success: false, error: "invalid_mark" };
  }
}

// маппинг rows — добавить поля:
      damage_type: damage.damageType ?? null,
      mark_kind: damage.markKind,
      points: damage.points ?? null,
```

- [x] **Step 2: Commit** — `git add src/lib/actions/vehicle-inspection-actions.ts && git commit -m "feat(fleet): save mark geometry with server-side validation"`.

### Task 6: UI — инспектор пины/линии/карандаш

**Files:**
- Modify: `src/components/fleet/van-damage-inspector.tsx` (переписывается основная часть; структура и поведение — как в утверждённом прототипе `final.html`, перенесённые на React)

- [x] **Step 1: Переписать компонент.** Ключевые элементы (полный код — в прототипе, порт 1:1):
  - `DAMAGE_TYPES: {id: DamageType; labelKey; color}[]` (6 шт., цвета: scratch #e11d48, dent #d97706, chip #7c3aed, glass_crack #0284c7, rust #a16207, other #64748b) и `TOOLS: point|line|stroke`.
  - Состояние: `marks: DamageMark[]`, `activeType`, `tool`, `pendingLineStart`, `activeView`.
  - Панели рендерятся с `data-zone`/`data-zonelabel`, обработчики на `<svg>`:
    `onClick` (point/line: `svgPointFromEvent` через `getScreenCTM().inverse()`, зона через `closest('[data-zone]')`), `onPointerDown/Move/Up` (stroke: сбор точек → `decimatePoints(pts, 3)`).
  - Слой меток — ПОСЛЕ зеркалирующего `<g>`: пин = круг r12 с номером, линия = line + пин на середине, штрих = polyline + мини-пин у начала. `data-mark={index}` → тап удаляет.
  - `touch-action: none` на svg только при `tool === 'stroke'`.
  - Список: номер в цвете типа, `t(labelKey типа)`, бейдж `damageMarkKindLine/Stroke`, зона, вид, ✕.
  - Сохранение: `saveVehicleInspection(vehicleId, marks)` как раньше.
  - A11y: кнопки типов/инструментов — `aria-pressed`; у svg `role="img"` + подсказка `damageMarkHint`.

- [x] **Step 2: Тесты и линт** — `npm run test:run && npm run lint` → PASS.

- [x] **Step 3: Визуальная проверка в реальном приложении** — `npm run dev`, залогиниться сид-админом (`admin@kepwise.local` / `kepwise-demo`), `/fleet/<id>/damage`: точка/линия/карандаш на разных видах (включая зеркальный правый), удаление, сохранение; проверить строки в БД (`vehicle_damage_marks`: `mark_kind`, `points`, `damage_type`). Скриншот.

- [x] **Step 4: Commit** — `git add src/components/fleet/van-damage-inspector.tsx && git commit -m "feat(fleet): pins/lines/freehand damage inspector"`.

### Task 7: Финальная верификация Ф1

- [x] **Step 1:** `npm run db:reset && npm run seed && npm run test:run && npm run lint && npm run build` → всё зелёное.
- [x] **Step 2:** Смоук в браузере на прод-сборке (`npm run build && npm start`) — полный цикл отметки и сохранения.
- [ ] **Step 3:** Доложить пользователю; миграцию 043 на облако — только после его OK (как обычно, через session pooler).

### После Ф1

Ф2 (сессии: виновник/подписи/оценка/email) и Ф3 (кузовной ремонт) — отдельный план `2026-07-XX-damage-sessions.md` после одобрения прототипа из Task 0 пользователем. Миграция 044 и структура уже зафиксированы в спеке.
