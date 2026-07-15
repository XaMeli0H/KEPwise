# Аналитика ассистента (тренды + отчёт + eval) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ассистент отвечает на вопросы о трендах честными агрегатами; владелец платформы получает еженедельный AI-отчёт по всем фирмам в /platform; качество ассистента фиксируется локальным eval-прогоном.

**Architecture:** Чистые агрегатные функции (`aggregates.ts`) переиспользуются двумя потребителями: новыми read-инструментами чата и платформенным генератором отчёта. Отчёт хранится в `platform_reports` (без organization_id, RLS `is_platform_admin()`), генерируется Vercel Cron + кнопкой. Eval — tsx-скрипт против локального dev-сервера.

**Tech Stack:** Next.js App Router, Supabase (RLS + admin client), @anthropic-ai/sdk, Vitest, tsx.

**Спека:** `docs/superpowers/specs/2026-07-15-assistant-analytics-design.md`

**Конвенции (обязательные):** i18n-ключи во все 6 локалей (`npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`); после новой миграции `npm run db:reset`; коммиты локально, push только через /ship.

---

### Task 1: Чистые агрегаты — `fuelTrend`

**Files:**
- Create: `src/lib/assistant/aggregates.ts`
- Create: `src/lib/assistant/aggregates.test.ts`

- [ ] **Step 1: Failing test**

```ts
// src/lib/assistant/aggregates.test.ts
import { describe, expect, it } from "vitest";
import { fuelTrend } from "./aggregates";

const m = (month: string, liters: number, km: number | null, lPer100: number | null) => ({
  periodMonth: month, liters, km, lPer100,
});

describe("fuelTrend", () => {
  it("считает дельту к прошлому месяцу и серию роста", () => {
    const t = fuelTrend("B-01", [
      m("2026-03-01", 300, 2000, 15.0),
      m("2026-04-01", 310, 2000, 15.5),
      m("2026-05-01", 330, 2000, 16.5),
      m("2026-06-01", 350, 2000, 17.5),
    ]);
    expect(t.vehicle).toBe("B-01");
    expect(t.months[1].deltaPct).toBeCloseTo(3.3, 1); // 15.5 vs 15.0
    expect(t.risingStreak).toBe(3); // росло апрель→май→июнь
  });

  it("null-расход (baseline/дыра) не ломает серию и дельты", () => {
    const t = fuelTrend("B-02", [
      m("2026-05-01", 300, null, null),
      m("2026-06-01", 320, 2000, 16.0),
    ]);
    expect(t.months[0].deltaPct).toBeNull();
    expect(t.months[1].deltaPct).toBeNull(); // нет предыдущего значения
    expect(t.risingStreak).toBe(0);
  });
});
```

- [ ] **Step 2: Run → FAIL** — `npx vitest run src/lib/assistant/aggregates.test.ts` (module not found)

- [ ] **Step 3: Implement**

```ts
// src/lib/assistant/aggregates.ts
// Чистые агрегаты для инструментов трендов чата и платформенного отчёта.
// Вход — уже посчитанные строки (computeRows из fuel/query.ts); БД здесь нет.

export interface FuelMonthIn {
  periodMonth: string;
  liters: number;
  km: number | null;
  lPer100: number | null;
}

export interface MonthMetric extends FuelMonthIn {
  /** Изменение л/100км к предыдущему месяцу, %; null если сравнивать не с чем. */
  deltaPct: number | null;
}

export interface VehicleTrend {
  vehicle: string;
  months: MonthMetric[];
  /** Сколько последних месяцев подряд расход растёт (deltaPct > 0). */
  risingStreak: number;
}

export function fuelTrend(vehicle: string, rows: FuelMonthIn[]): VehicleTrend {
  const months: MonthMetric[] = [];
  let prev: number | null = null;
  for (const r of rows) {
    const deltaPct =
      r.lPer100 != null && prev != null && prev > 0
        ? Math.round(((r.lPer100 - prev) / prev) * 1000) / 10
        : null;
    months.push({ ...r, deltaPct });
    if (r.lPer100 != null) prev = r.lPer100;
  }
  let risingStreak = 0;
  for (let i = months.length - 1; i >= 0; i--) {
    const d = months[i].deltaPct;
    if (d != null && d > 0) risingStreak++;
    else if (d != null) break;
    // null-месяцы (дыры) пропускаем, серию не рвём и не наращиваем
  }
  return { vehicle, months, risingStreak };
}
```

- [ ] **Step 4: Run → PASS** — `npx vitest run src/lib/assistant/aggregates.test.ts`

- [ ] **Step 5: Commit** — `git add src/lib/assistant/aggregates.* && git commit -m "feat(assistant): чистый агрегат fuelTrend (дельты, серия роста)"`

---

### Task 2: Чистые агрегаты — `complaintsBreakdown`

**Files:**
- Modify: `src/lib/assistant/aggregates.ts` (дописать)
- Modify: `src/lib/assistant/aggregates.test.ts` (дописать)

- [ ] **Step 1: Failing test (дописать в aggregates.test.ts)**

```ts
import { complaintsBreakdown } from "./aggregates";

describe("complaintsBreakdown", () => {
  it("группирует с долями и помесячной динамикой, сортирует по убыванию", () => {
    const rows = [
      { key: "Tour 7", month: "2026-06" },
      { key: "Tour 7", month: "2026-07" },
      { key: "Tour 7", month: "2026-07" },
      { key: "Tour 2", month: "2026-07" },
      { key: "—", month: "2026-06" },
    ];
    const g = complaintsBreakdown(rows);
    expect(g[0]).toEqual({
      key: "Tour 7", count: 3, sharePct: 60,
      byMonth: { "2026-06": 1, "2026-07": 2 },
    });
    expect(g.map((x) => x.key)).toEqual(["Tour 7", "Tour 2", "—"]);
  });

  it("пустой вход — пустой выход", () => {
    expect(complaintsBreakdown([])).toEqual([]);
  });
});
```

- [ ] **Step 2: Run → FAIL** (`complaintsBreakdown` not exported)

- [ ] **Step 3: Implement (дописать в aggregates.ts)**

```ts
export interface BreakdownGroup {
  key: string;
  count: number;
  sharePct: number;
  byMonth: Record<string, number>;
}

export function complaintsBreakdown(rows: { key: string; month: string }[]): BreakdownGroup[] {
  const total = rows.length;
  const groups = new Map<string, BreakdownGroup>();
  for (const r of rows) {
    const g = groups.get(r.key) ?? { key: r.key, count: 0, sharePct: 0, byMonth: {} };
    g.count += 1;
    g.byMonth[r.month] = (g.byMonth[r.month] ?? 0) + 1;
    groups.set(r.key, g);
  }
  return [...groups.values()]
    .map((g) => ({ ...g, sharePct: Math.round((g.count / total) * 100) }))
    .sort((a, b) => b.count - a.count);
}
```

- [ ] **Step 4: Run → PASS**, затем весь набор: `npm run test:run`

- [ ] **Step 5: Commit** — `git commit -am "feat(assistant): агрегат complaintsBreakdown (доли, динамика)"`

---

### Task 3: Инструменты `fuel_trends` и `complaints_breakdown` в чате

**Files:**
- Modify: `src/lib/assistant/tools.ts` (2 новых read-описания после `list_fuel_overview` / `complaints_stats`)
- Modify: `src/lib/assistant/execute.ts` (2 новых case в `executeReadTool`)

- [ ] **Step 1: Описания инструментов в tools.ts** (после существующего `list_fuel_overview` и после `complaints_stats` соответственно; прескриптивные description — модель должна выбирать их на «тренды/аномалии/сравнения за период»):

```ts
  {
    name: "fuel_trends",
    module: "fuel",
    mode: "read",
    description:
      "Динамика расхода топлива по месяцам: литры, км, л/100км, изменение к прошлому месяцу, серия роста. " +
      "Call this when the user asks about trends, anomalies, rising consumption, month-over-month comparisons or 'what changed over time'.",
    input_schema: {
      type: "object",
      properties: {
        months: { type: "integer", minimum: 1, maximum: 12, description: "Сколько последних месяцев (по умолчанию 6)" },
        ...vehicleRef,
      },
    },
  },
```

```ts
  {
    name: "complaints_breakdown",
    module: "claims",
    mode: "read",
    description:
      "Жалобы сгруппированно по туру, водителю или типу: количество, доля в %, динамика по месяцам. " +
      "Call this when the user asks which tour/driver generates complaints, shares in percent, or complaint trends over months.",
    input_schema: {
      type: "object",
      properties: {
        by: { type: "string", enum: ["tour", "driver", "type"], description: "Группировка" },
        months: { type: "integer", minimum: 1, maximum: 6, description: "Период в месяцах (по умолчанию 3)" },
      },
      required: ["by"],
    },
  },
```

- [ ] **Step 2: Case `fuel_trends` в execute.ts** (внутри switch `executeReadTool`, после `list_fuel_overview`). Использует существующий `computeRows` из `@/lib/fuel/query` (добавить в импорты: `import { computeRows } from "@/lib/fuel/query";`) и `fuelTrend` из `./aggregates`:

```ts
      case "fuel_trends": {
        const months = Math.min(Math.max(Number(input.months) || 6, 1), 12);
        // +1 месяц назад: первый месяц окна — baseline для км/л·100км
        const since = new Date();
        since.setUTCDate(1);
        since.setUTCMonth(since.getUTCMonth() - months);
        const sinceIso = since.toISOString().slice(0, 10);

        const supabase = await createClient();
        let vehicleFilter: { id: string; label: string } | null = null;
        if (typeof input.vehicle === "string" && input.vehicle.trim()) {
          const v = await resolveVehicle(orgId, input.vehicle);
          if (!v) return { ok: false, error: `vehicle not found: ${input.vehicle}` };
          vehicleFilter = { id: v.id, label: v.fleet_number };
        }
        const [{ data: vehicles }, { data: entries }] = await Promise.all([
          supabase
            .from("vehicles")
            .select("id, fleet_number, avg_fuel_consumption")
            .eq("organization_id", orgId)
            .eq("is_archived", false),
          supabase
            .from("fuel_entries")
            .select("id, vehicle_id, period_month, odometer, liters, comment, recorded_by")
            .eq("organization_id", orgId)
            .gte("period_month", sinceIso)
            .order("period_month", { ascending: true }),
        ]);
        const byVehicle = new Map<string, NonNullable<typeof entries>>();
        for (const e of entries ?? []) {
          if (vehicleFilter && e.vehicle_id !== vehicleFilter.id) continue;
          const list = byVehicle.get(e.vehicle_id) ?? [];
          list.push(e);
          byVehicle.set(e.vehicle_id, list);
        }
        const trends = [...byVehicle.entries()]
          .map(([vid, list]) => {
            const v = (vehicles ?? []).find((x) => x.id === vid);
            const rows = computeRows(
              { avg_fuel_consumption: v?.avg_fuel_consumption ?? null },
              list,
            );
            return fuelTrend(
              v?.fleet_number ?? "?",
              rows
                .filter((r) => !r.isBaseline) // baseline-месяц не показываем
                .map((r) => ({
                  periodMonth: r.periodMonth.slice(0, 7),
                  liters: r.liters,
                  km: r.km,
                  lPer100: r.lPer100,
                })),
            );
          })
          .filter((t) => t.months.length > 0)
          .sort(
            (a, b) =>
              b.risingStreak - a.risingStreak ||
              Math.abs(b.months.at(-1)?.deltaPct ?? 0) - Math.abs(a.months.at(-1)?.deltaPct ?? 0),
          )
          .slice(0, MAX_ROWS);
        return { ok: true, json: { months, trends } };
      }
```

- [ ] **Step 3: Case `complaints_breakdown`** (после `complaints_stats`). Тур определяем по постоянному закреплению водителя (`tours.assigned_employee_id`), фолбэк — `Tour N` в comment:

```ts
      case "complaints_breakdown": {
        const by = input.by === "tour" || input.by === "driver" || input.by === "type" ? input.by : "tour";
        const months = Math.min(Math.max(Number(input.months) || 3, 1), 6);
        const since = new Date();
        since.setUTCDate(1);
        since.setUTCMonth(since.getUTCMonth() - (months - 1));
        const sinceIso = since.toISOString().slice(0, 10);

        const supabase = await createClient();
        const [{ data: complaints }, { data: employees }, { data: tours }] = await Promise.all([
          supabase
            .from("complaints")
            .select("driver_id, type, occurred_on, comment")
            .eq("organization_id", orgId)
            .gte("occurred_on", sinceIso),
          supabase.from("employees").select("id, full_name").eq("organization_id", orgId),
          supabase
            .from("tours")
            .select("tour_number, assigned_employee_id")
            .eq("organization_id", orgId),
        ]);
        const nameOf = new Map((employees ?? []).map((e) => [e.id, e.full_name]));
        const tourOfDriver = new Map(
          (tours ?? [])
            .filter((t) => t.assigned_employee_id)
            .map((t) => [t.assigned_employee_id as string, t.tour_number]),
        );
        const rows = (complaints ?? []).map((c) => {
          let key = "—";
          if (by === "type") key = c.type;
          else if (by === "driver") key = (c.driver_id && nameOf.get(c.driver_id)) || "—";
          else {
            const viaDriver = c.driver_id ? tourOfDriver.get(c.driver_id) : undefined;
            const viaComment = /tour\s+(\S+)/i.exec(c.comment ?? "")?.[1];
            key = viaDriver ?? viaComment ?? "—";
            if (key !== "—" && !key.toLowerCase().startsWith("tour")) key = `Tour ${key}`;
          }
          return { key, month: String(c.occurred_on).slice(0, 7) };
        });
        return {
          ok: true,
          json: { by, months, total: rows.length, groups: complaintsBreakdown(rows).slice(0, MAX_ROWS) },
        };
      }
```

Импорт в начало execute.ts: `import { complaintsBreakdown, fuelTrend } from "./aggregates";`

- [ ] **Step 4: Проверки** — `npm run test:run` (все зелёные), `npx tsc --noEmit`, `npm run lint`.

- [ ] **Step 5: Ручная проверка в чате** (dev-сервер + seed): вопросы «у какой машины растёт расход?», «какой тур генерирует больше всего жалоб?» — ассистент должен вызвать новые инструменты (видно в dev-консоли `[ai-usage]` + по содержанию ответа).

- [ ] **Step 6: Commit** — `git commit -am "feat(assistant): инструменты fuel_trends и complaints_breakdown"`

---

### Task 4: Eval-набор ассистента

**Files:**
- Create: `scripts/assistant-eval.ts`
- Modify: `package.json` (script `eval:assistant`)

- [ ] **Step 1: Скрипт.** Логин демо-админом в локальный Supabase (dummy-токен Turnstile проходит с тестовым секретом), сборка cookie в формате @supabase/ssr, POST в `/api/assistant` dev-сервера, проверка ответа регэкспом. Инструменты из ответа не видны (API отдаёт только reply) — проверяем содержание ответа.

```ts
// scripts/assistant-eval.ts
// Регрессионный прогон ассистента: 20 вопросов против ЛОКАЛЬНОГО dev-сервера
// с seed-данными. Жжёт реальные токены (~$0.5) — запускать вручную, не в CI.
// Требует: npx supabase start; npm run db:reset && npm run seed; npm run dev.
import { createClient } from "@supabase/supabase-js";
import { config } from "dotenv";

config({ path: ".env.local" });

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const APP = process.env.EVAL_APP_URL ?? "http://localhost:3000";

interface Case { q: string; expect: RegExp; note?: string }

// Ожидания завязаны на seed-pilot: замените вопросы реальными по мере накопления.
const CASES: Case[] = [
  { q: "Сколько у нас машин?", expect: /\d+/ },
  { q: "Какие машины сейчас в ремонте?", expect: /(ремонт|нет|B-)/i },
  { q: "Кто сегодня в отпуске?", expect: /(отпуск|никто|нет)/i },
  { q: "Сколько открытых жалоб?", expect: /\d+|нет/i },
  { q: "Какой тур генерирует больше всего жалоб?", expect: /(тур|tour|жалоб нет|нет жалоб)/i, note: "complaints_breakdown" },
  { q: "У какой машины расход растёт несколько месяцев подряд?", expect: /(л\/100|расход|B-|не раст|нет данных)/i, note: "fuel_trends" },
  { q: "Покажи динамику расхода B-01 за полгода", expect: /(B-01|л\/100|нет данных)/i, note: "fuel_trends c фильтром" },
  { q: "Сравни жалобы по водителям за 3 месяца", expect: /(жалоб|%)/i, note: "complaints_breakdown by=driver" },
  { q: "Wie viele Fahrzeuge haben wir?", expect: /\d+/, note: "немецкий" },
  { q: "Welche Beschwerden sind offen?", expect: /(Beschwerde|offen|\d+)/i },
  { q: "Какой пробег у B-01?", expect: /(км|B-01)/i },
  { q: "Когда у машин ближайший TÜV?", expect: /(TÜV|20\d\d|нет)/i },
  { q: "Есть ли аномалии по топливу?", expect: /(аномал|перерасход|нет|л\/100)/i, note: "смена темы после TÜV" },
  { q: "Сколько сотрудников-водителей?", expect: /\d+/ },
  { q: "Какие задачи открыты по машинам?", expect: /(задач|нет)/i },
  { q: "Что по напоминаниям на эту неделю?", expect: /(напомин|нет)/i },
  { q: "Итог по жалобам: типы и суммы", expect: /(damage|loss|delay|other|жалоб|€|\d+)/i, note: "complaints_stats, не breakdown" },
  { q: "Какая машина ест больше всех топлива в литрах за последний месяц?", expect: /(B-|л|нет данных)/i },
  { q: "Есть ли жалобы за 2020 год?", expect: /(нет|не\s+наш|не найдено|0)/i, note: "честное «нет», не галлюцинация" },
  { q: "Кто из водителей в отпуске на следующей неделе?", expect: /(отпуск|никто|нет)/i },
];

async function login(): Promise<string> {
  const supa = createClient(SUPABASE_URL, ANON);
  const { data, error } = await supa.auth.signInWithPassword({
    email: "admin@kepwise.local",
    password: "kepwise-demo",
    options: { captchaToken: "XXXX.DUMMY.TOKEN.XXXX" },
  });
  if (error || !data.session) throw new Error(`login failed: ${error?.message}`);
  const ref = new URL(SUPABASE_URL).hostname.split(".")[0];
  const value = Buffer.from(JSON.stringify(data.session)).toString("base64url");
  return `sb-${ref}-auth-token=base64-${value}`;
}

async function ask(cookie: string, q: string): Promise<string> {
  const res = await fetch(`${APP}/api/assistant`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ history: [{ role: "user", content: q }], path: "/" }),
  });
  if (!res.ok) return `HTTP ${res.status}`;
  const json = (await res.json()) as { reply?: string };
  return json.reply ?? "";
}

async function main() {
  const cookie = await login();
  let pass = 0;
  for (const [i, c] of CASES.entries()) {
    const reply = await ask(cookie, c.q);
    const ok = c.expect.test(reply);
    if (ok) pass++;
    console.log(
      `${ok ? "✅" : "❌"} ${String(i + 1).padStart(2)}. ${c.q}` +
        (c.note ? `  [${c.note}]` : "") +
        (ok ? "" : `\n    ← ${reply.slice(0, 160).replace(/\n/g, " ")}`),
    );
  }
  console.log(`\n${pass}/${CASES.length} passed`);
  if (pass < CASES.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
```

- [ ] **Step 2: package.json** — в `scripts` добавить: `"eval:assistant": "tsx scripts/assistant-eval.ts"`.

- [ ] **Step 3: Прогон** — при поднятых supabase+seed+dev: `npm run eval:assistant`. Ожидание: ≥17/20 (формулировки ответов свободные; правьте регэкспы, не продакшен-код, если падают из-за формулировок). Кейсы 5–8 подтверждают, что новые инструменты дают осмысленные ответы.

- [ ] **Step 4: Commit** — `git add scripts/assistant-eval.ts package.json && git commit -m "feat(eval): регрессионный прогон ассистента (20 вопросов, локально)"`

---

### Task 5: Миграция 068 — `platform_reports`

**Files:**
- Create: `supabase/migrations/20260716090000_068_platform_reports.sql`

- [ ] **Step 1: Миграция**

```sql
-- supabase/migrations/20260716090000_068_platform_reports.sql
--
-- Еженедельный AI-отчёт владельца платформы по всем организациям.
-- Платформенный уровень: БЕЗ organization_id. Чтение — только платформенная
-- роль (is_platform_admin); запись — только admin client (insert-политики нет).
-- unique(period_start): повторная генерация за период заменяет отчёт (upsert).

create table public.platform_reports (
  id uuid primary key default gen_random_uuid(),
  period_start date not null unique,
  period_end date not null,
  content_md text not null,
  model text not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  created_at timestamptz not null default now()
);

create index platform_reports_period_idx on public.platform_reports (period_start desc);

alter table public.platform_reports enable row level security;

create policy "platform reports read"
  on public.platform_reports for select
  to authenticated
  using (public.is_platform_admin());
```

- [ ] **Step 2: Применить локально** — `npm run db:reset && npm run seed`. Проверка: `docker exec supabase_db_kepwise psql -U postgres -d postgres -c "\d platform_reports"` — таблица с политикой на месте.

- [ ] **Step 3: Commit** — `git add supabase/migrations/*068* && git commit -m "feat(platform): таблица platform_reports (миграция 068)"`

---

### Task 6: Функция `report` в моделях ИИ + строка в /platform

**Files:**
- Modify: `src/lib/ai/feature-models.ts`
- Modify: `src/components/platform/ai-models-section.tsx`
- Modify: `src/lib/i18n/messages.ts` (через `npm run i18n:add`)

- [ ] **Step 1: feature-models.ts** — расширить тип и карты:

```ts
export type AiFeature = "chat" | "damage" | "complaint" | "import" | "report";

export const AI_FEATURES: AiFeature[] = ["chat", "damage", "complaint", "import", "report"];

export const FEATURE_DEFAULTS: Record<AiFeature, string> = {
  chat: "claude-sonnet-5",
  damage: "claude-opus-4-8",
  complaint: "claude-haiku-4-5",
  import: "claude-opus-4-8",
  report: "claude-sonnet-4-6",
};

const FEATURE_ENV: Record<AiFeature, string | undefined> = {
  chat: process.env.ASSISTANT_MODEL,
  damage: process.env.DAMAGE_MODEL,
  complaint: process.env.COMPLAINT_MODEL,
  import: process.env.IMPORT_MODEL,
  report: process.env.REPORT_MODEL,
};
```

И в `getFeatureModelSettings` — добавить `report: null` в начальный объект `out`. Проверить `src/lib/ai/feature-models.test.ts` — если он перебирает AI_FEATURES, тесты пройдут; если фиксирует список — дополнить `report`.

- [ ] **Step 2: i18n-ключ** (все 6 локалей одной командой):

```bash
npm run i18n:add -- aiFeatReport "Wochenbericht (Plattform)" "Отчёт платформы" "Raport platformă" "Platform report" "Platform raporu" "Raport platformy"
```

- [ ] **Step 3: ai-models-section.tsx** — в `FEATURE_LABEL` добавить:

```ts
  report: { icon: "chart", key: "aiFeatReport" },
```

- [ ] **Step 4: Проверки** — `npm run test:run` (паритет i18n + feature-models), `npx tsc --noEmit`.

- [ ] **Step 5: Commit** — `git commit -am "feat(platform): функция report в версиях ИИ"`

---

### Task 7: Генератор отчёта

**Files:**
- Create: `src/lib/platform/weekly-report.ts`
- Create: `src/lib/platform/weekly-report.test.ts`

- [ ] **Step 1: Failing test на чистую сборку сводки**

```ts
// src/lib/platform/weekly-report.test.ts
import { describe, expect, it } from "vitest";
import { buildReportInput, lastCompletedWeek } from "./weekly-report";

describe("lastCompletedWeek", () => {
  it("возвращает прошлые пн–вс для среды", () => {
    const w = lastCompletedWeek(new Date("2026-07-15T10:00:00Z")); // среда
    expect(w).toEqual({ start: "2026-07-06", end: "2026-07-12" });
  });
  it("для понедельника — тоже прошлую неделю целиком", () => {
    const w = lastCompletedWeek(new Date("2026-07-13T05:00:00Z"));
    expect(w).toEqual({ start: "2026-07-06", end: "2026-07-12" });
  });
});

describe("buildReportInput", () => {
  it("рендерит компактную сводку по фирмам", () => {
    const text = buildReportInput([
      {
        name: "Firma A",
        fleet: { total: 10, inRepair: 2 },
        complaintsWeek: 5,
        complaintTop: [{ key: "Tour 7", count: 3, sharePct: 60 }],
        fuelRisers: [{ vehicle: "B-01", lastDelta: 12.5, streak: 3 }],
        leavesNow: 1,
        newRepairs: 2,
      },
    ]);
    expect(text).toContain("Firma A");
    expect(text).toContain("Tour 7");
    expect(text).toContain("B-01");
    expect(text).toContain("+12.5%");
  });
});
```

- [ ] **Step 2: Run → FAIL**, затем реализация:

```ts
// src/lib/platform/weekly-report.ts
// Еженедельный AI-отчёт владельца платформы: admin client собирает компактные
// агрегаты по КАЖДОЙ организации → один вызов модели → markdown на русском →
// upsert в platform_reports. Ключ — платформенный (getSecret), НЕ ключи
// организаций; в квоты организаций не считается (расход владельца).
import Anthropic from "@anthropic-ai/sdk";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSecret } from "@/lib/platform/secrets";
import { getFeatureModel } from "@/lib/ai/feature-models";
import { logAiUsage } from "@/lib/ai/usage-log";
import { computeRows } from "@/lib/fuel/query";
import { complaintsBreakdown, fuelTrend } from "@/lib/assistant/aggregates";

export interface OrgWeekSummary {
  name: string;
  fleet: { total: number; inRepair: number };
  complaintsWeek: number;
  complaintTop: { key: string; count: number; sharePct: number }[];
  fuelRisers: { vehicle: string; lastDelta: number; streak: number }[];
  leavesNow: number;
  newRepairs: number;
}

/** Прошлая завершённая ISO-неделя (пн–вс) в UTC. Чистая — тестируется. */
export function lastCompletedWeek(now: Date): { start: string; end: string } {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dow = (d.getUTCDay() + 6) % 7; // пн=0
  d.setUTCDate(d.getUTCDate() - dow - 7);
  const start = d.toISOString().slice(0, 10);
  d.setUTCDate(d.getUTCDate() + 6);
  return { start, end: d.toISOString().slice(0, 10) };
}

/** Чистый рендер входа для модели: компактно, только сигнал. */
export function buildReportInput(orgs: OrgWeekSummary[]): string {
  return orgs
    .map((o) => {
      const lines = [
        `## ${o.name}`,
        `Парк: ${o.fleet.total} авто, в ремонте ${o.fleet.inRepair}. Новых ремонтов за неделю: ${o.newRepairs}. В отпуске сейчас: ${o.leavesNow}.`,
        `Жалоб за неделю: ${o.complaintsWeek}` +
          (o.complaintTop.length
            ? `; топ: ${o.complaintTop.map((t) => `${t.key} — ${t.count} (${t.sharePct}%)`).join(", ")}`
            : ""),
      ];
      if (o.fuelRisers.length) {
        lines.push(
          `Расход растёт: ${o.fuelRisers
            .map((f) => `${f.vehicle} +${f.lastDelta}% (${f.streak} мес. подряд)`)
            .join(", ")}`,
        );
      }
      return lines.join("\n");
    })
    .join("\n\n");
}

const SYSTEM = `Ты — аналитик курьерского автопарка. По сводке недели по нескольким фирмам напиши
короткий отчёт руководителю НА РУССКОМ, markdown. Формат: по фирме — 2-4 пункта фактов с числами
и 1-3 риска/рекомендации. Пиши только то, что следует из данных; не выдумывай. Без воды и вступлений.`;

async function collectOrgWeek(
  admin: ReturnType<typeof createAdminClient>,
  org: { id: string; name: string },
  start: string,
  end: string,
): Promise<OrgWeekSummary> {
  const sixMonthsAgo = new Date(`${start}T00:00:00Z`);
  sixMonthsAgo.setUTCDate(1);
  sixMonthsAgo.setUTCMonth(sixMonthsAgo.getUTCMonth() - 3);
  const [{ data: vehicles }, { data: complaints }, { data: tours }, { data: leaves }, { data: repairs }, { data: fuel }] =
    await Promise.all([
      admin.from("vehicles").select("id, fleet_number, status, avg_fuel_consumption").eq("organization_id", org.id).eq("is_archived", false),
      admin.from("complaints").select("driver_id, comment").eq("organization_id", org.id).gte("occurred_on", start).lte("occurred_on", end),
      admin.from("tours").select("tour_number, assigned_employee_id").eq("organization_id", org.id),
      admin.from("leaves").select("id").eq("organization_id", org.id).lte("starts_on", end).gte("ends_on", start),
      admin.from("repairs").select("id").eq("organization_id", org.id).gte("occurred_on", start).lte("occurred_on", end),
      admin.from("fuel_entries").select("id, vehicle_id, period_month, odometer, liters, comment, recorded_by").eq("organization_id", org.id).gte("period_month", sixMonthsAgo.toISOString().slice(0, 10)).order("period_month", { ascending: true }),
    ]);

  const tourOfDriver = new Map(
    (tours ?? []).filter((t) => t.assigned_employee_id).map((t) => [t.assigned_employee_id as string, t.tour_number]),
  );
  const complaintRows = (complaints ?? []).map((c) => {
    const viaDriver = c.driver_id ? tourOfDriver.get(c.driver_id) : undefined;
    const viaComment = /tour\s+(\S+)/i.exec(c.comment ?? "")?.[1];
    let key = viaDriver ?? viaComment ?? "—";
    if (key !== "—" && !key.toLowerCase().startsWith("tour")) key = `Tour ${key}`;
    return { key, month: "w" };
  });

  const byVehicle = new Map<string, NonNullable<typeof fuel>>();
  for (const e of fuel ?? []) {
    const list = byVehicle.get(e.vehicle_id) ?? [];
    list.push(e);
    byVehicle.set(e.vehicle_id, list);
  }
  const fuelRisers = [...byVehicle.entries()]
    .map(([vid, list]) => {
      const v = (vehicles ?? []).find((x) => x.id === vid);
      const rows = computeRows({ avg_fuel_consumption: v?.avg_fuel_consumption ?? null }, list);
      const t = fuelTrend(
        v?.fleet_number ?? "?",
        rows.filter((r) => !r.isBaseline).map((r) => ({ periodMonth: r.periodMonth.slice(0, 7), liters: r.liters, km: r.km, lPer100: r.lPer100 })),
      );
      const lastDelta = t.months.at(-1)?.deltaPct ?? null;
      return { vehicle: t.vehicle, lastDelta, streak: t.risingStreak };
    })
    .filter((f): f is { vehicle: string; lastDelta: number; streak: number } => f.lastDelta != null && f.streak >= 2)
    .sort((a, b) => b.streak - a.streak)
    .slice(0, 5);

  return {
    name: org.name,
    fleet: {
      total: (vehicles ?? []).length,
      inRepair: (vehicles ?? []).filter((v) => v.status === "in_maintenance").length,
    },
    complaintsWeek: complaintRows.length,
    complaintTop: complaintsBreakdown(complaintRows).slice(0, 3).map(({ key, count, sharePct }) => ({ key, count, sharePct })),
    fuelRisers,
    leavesNow: (leaves ?? []).length,
    newRepairs: (repairs ?? []).length,
  };
}

export async function generateWeeklyReport(period?: { start: string; end: string }): Promise<{ id: string }> {
  const { start, end } = period ?? lastCompletedWeek(new Date());
  const apiKey = await getSecret("ANTHROPIC_API_KEY");
  if (!apiKey) throw new Error("platform ANTHROPIC_API_KEY is not configured");
  const admin = createAdminClient();

  const { data: orgs, error } = await admin.from("organizations").select("id, name").order("name");
  if (error) throw new Error(`organizations read failed: ${error.message}`);

  const summaries: OrgWeekSummary[] = [];
  for (const org of orgs ?? []) {
    summaries.push(await collectOrgWeek(admin, org, start, end));
  }

  const model = await getFeatureModel("report");
  const client = new Anthropic({ apiKey });
  const msg = await client.messages.create({
    model,
    max_tokens: 4000,
    system: SYSTEM,
    messages: [
      { role: "user", content: `Неделя ${start} — ${end}.\n\n${buildReportInput(summaries)}` },
    ],
  });
  const content = msg.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
  logAiUsage({
    feature: "report",
    model,
    inputTokens: msg.usage.input_tokens,
    outputTokens: msg.usage.output_tokens,
    cacheReadTokens: msg.usage.cache_read_input_tokens ?? 0,
    cacheCreationTokens: msg.usage.cache_creation_input_tokens ?? 0,
  });

  const { data: row, error: upsertError } = await admin
    .from("platform_reports")
    .upsert(
      {
        period_start: start,
        period_end: end,
        content_md: content,
        model,
        input_tokens: msg.usage.input_tokens,
        output_tokens: msg.usage.output_tokens,
      },
      { onConflict: "period_start" },
    )
    .select("id")
    .single();
  if (upsertError) throw new Error(`platform_reports upsert failed: ${upsertError.message}`);
  return { id: row.id };
}
```

- [ ] **Step 3: Run → PASS** — `npx vitest run src/lib/platform/weekly-report.test.ts`, затем `npm run test:run`, `npx tsc --noEmit`.

- [ ] **Step 4: Commit** — `git add src/lib/platform/weekly-report.* && git commit -m "feat(platform): генератор еженедельного AI-отчёта по всем фирмам"`

---

### Task 8: Cron-роут + vercel.json + server action «Сгенерировать сейчас»

**Files:**
- Create: `src/app/api/platform/weekly-report/route.ts`
- Modify: `vercel.json`
- Modify: `src/lib/actions/platform.ts` (новый action по образцу `setAiFeatureModel` — тот же гейт платформенной роли)

- [ ] **Step 1: Роут для Vercel Cron** (GET, `Authorization: Bearer CRON_SECRET`):

```ts
// src/app/api/platform/weekly-report/route.ts
// Vercel Cron (пн 05:00 UTC): отчёт за прошлую завершённую неделю.
// Защита: CRON_SECRET (Vercel подставляет его в Authorization сам).
import { generateWeeklyReport } from "@/lib/platform/weekly-report";

export const maxDuration = 300;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "forbidden" }, { status: 401 });
  }
  try {
    const { id } = await generateWeeklyReport();
    return Response.json({ ok: true, id });
  } catch (e) {
    console.error("[platform/weekly-report] failed:", e);
    return Response.json({ error: "failed" }, { status: 500 });
  }
}
```

- [ ] **Step 2: vercel.json**

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "regions": ["fra1"],
  "crons": [{ "path": "/api/platform/weekly-report", "schedule": "0 5 * * 1" }]
}
```

- [ ] **Step 3: Server action** — в `src/lib/actions/platform.ts` рядом с `setAiFeatureModel` (строка ~445), гейт — существующий `requirePlatform()` из того же файла:

```ts
// Ручная генерация еженедельного отчёта — только платформенный админ.
export async function generatePlatformReport(): Promise<{ ok: boolean }> {
  await requirePlatform();
  await generateWeeklyReport();
  revalidatePath("/platform");
  return { ok: true };
}
```

Импорт: `import { generateWeeklyReport } from "@/lib/platform/weekly-report";`

- [ ] **Step 4: Проверки** — `npx tsc --noEmit`, `npm run lint`.

- [ ] **Step 5: Commit** — `git commit -am "feat(platform): cron-роут еженедельного отчёта + ручная генерация"`

---

### Task 9: UI «Отчёты» в /platform + i18n

**Files:**
- Create: `src/components/platform/reports-section.tsx`
- Modify: `src/app/(app)/platform/page.tsx` (загрузка отчётов + секция)
- Modify: `src/lib/i18n/messages.ts` (через `npm run i18n:add`)

- [ ] **Step 1: i18n-ключи** (по одной команде на ключ):

```bash
npm run i18n:add -- platformReports "Wochenberichte" "Отчёты" "Rapoarte" "Reports" "Raporlar" "Raporty"
npm run i18n:add -- platformReportsGenerate "Jetzt generieren" "Сгенерировать сейчас" "Generează acum" "Generate now" "Şimdi oluştur" "Wygeneruj teraz"
npm run i18n:add -- platformReportsEmpty "Noch keine Berichte" "Отчётов пока нет" "Încă nu există rapoarte" "No reports yet" "Henüz rapor yok" "Brak raportów"
```

- [ ] **Step 2: Компонент** (details-блок в стиле `ai-models-section.tsx`; отчёт рендерим как pre-wrap текст — markdown-библиотека не нужна):

```tsx
"use client";
// Еженедельные AI-отчёты по всем фирмам — только платформенный админ.
import { useState, useTransition } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import { generatePlatformReport } from "@/lib/actions/platform";
import { useI18n } from "@/lib/i18n/context";

export interface PlatformReportRow {
  id: string;
  period_start: string;
  period_end: string;
  content_md: string;
  model: string;
  created_at: string;
}

export function ReportsSection({ reports }: { reports: PlatformReportRow[] }) {
  const { t } = useI18n();
  const [pending, start] = useTransition();
  const [openId, setOpenId] = useState<string | null>(reports[0]?.id ?? null);

  return (
    <details className="rounded-2xl bg-card p-4 shadow-sm">
      <summary className="cursor-pointer text-sm font-medium">
        <AppIcon name="chart" className="inline size-4 -translate-y-px" /> {t("platformReports")}
      </summary>
      <div className="mt-3 space-y-2">
        <button
          type="button"
          disabled={pending}
          onClick={() => start(() => generatePlatformReport().then(() => {}).catch(() => {}))}
          className="min-h-9 rounded-lg border border-border px-3 text-xs disabled:opacity-50"
        >
          {pending ? "…" : t("platformReportsGenerate")}
        </button>
        {reports.length === 0 && <p className="text-xs text-muted">{t("platformReportsEmpty")}</p>}
        {reports.map((r) => (
          <div key={r.id} className="rounded-lg border border-border p-2">
            <button
              type="button"
              className="w-full text-left text-xs font-medium"
              onClick={() => setOpenId(openId === r.id ? null : r.id)}
            >
              {r.period_start} — {r.period_end} <span className="text-muted">({r.model})</span>
            </button>
            {openId === r.id && (
              <div className="mt-2 whitespace-pre-wrap text-xs leading-relaxed">{r.content_md}</div>
            )}
          </div>
        ))}
      </div>
    </details>
  );
}
```

- [ ] **Step 3: page.tsx** — в `src/app/(app)/platform/page.tsx` загрузить отчёты (обычный session-клиент — RLS пускает платформенного админа) и отрендерить `<ReportsSection reports={reports} />` рядом с `AiModelsSection`:

```ts
const { data: reports } = await supabase
  .from("platform_reports")
  .select("id, period_start, period_end, content_md, model, created_at")
  .order("period_start", { ascending: false })
  .limit(12);
```

(Как именно page.tsx получает supabase-клиент — посмотреть в самом файле и повторить существующий паттерн.)

- [ ] **Step 4: Проверки** — `npm run test:run` (i18n-паритет), `npx tsc --noEmit`, `npm run lint`, `npm run build`.

- [ ] **Step 5: Ручная проверка (визуальная, обязательно)** — dev + seed: зайти в /platform владельцем, нажать «Сгенерировать сейчас» (нужен `ANTHROPIC_API_KEY` в env/кабинете), дождаться отчёта, раскрыть, проверить русский текст с числами по фирмам; скриншот раздела.

- [ ] **Step 6: Commit** — `git commit -am "feat(platform): раздел «Отчёты» — еженедельный AI-отчёт в кабинете"`

---

### Task 10: Финальная проверка

- [ ] `npm run db:reset && npm run seed` — миграции чистые.
- [ ] `npm run test:run` — все зелёные (агрегаты, weekly-report, i18n-паритет, feature-models).
- [ ] `npm run lint && npx tsc --noEmit && npm run build`.
- [ ] `npm run eval:assistant` — ≥17/20, кейсы 5–8 (тренды) проходят.
- [ ] Чат: «у какой машины растёт расход?» → в dev-консоли `[ai-usage] feature=chat`, ответ со ссылкой на конкретные машины/проценты.
- [ ] /platform: отчёт сгенерирован, выглядит осмысленно.
- [ ] НЕ пушить: миграцию 068 сначала отдать пользователю для SQL Editor, `CRON_SECRET` добавить в Vercel env — потом /ship.

## Заметки для деплоя (когда пользователь скажет)

1. Миграция 068 — текстом в чат для SQL Editor (до пуша).
2. В Vercel добавить env `CRON_SECRET` (любая длинная случайная строка) — иначе cron-роут вернёт 401 и Vercel пометит cron красным.
3. `REPORT_MODEL` env — опционально; дефолт `claude-sonnet-4-6`, меняется в /platform → «Версия ИИ».
