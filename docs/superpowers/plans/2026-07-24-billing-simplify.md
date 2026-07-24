# Упрощение биллинга — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Свести биллинг к 3 статусам (trialing/active/read_only), включить автотриал 30 дней от даты создания, дать владельцу платформы продление доступа («+30 дней») из кабинета и устранить рассинхрон «кабинет показывает Активна, а клиент заблокирован».

**Architecture:** Модель состояния подписки живёт в KEPwise; чистая деривация доступа (`access.ts`) + ежедневный крон (`sweep`) двигают статус по датам. После триала/оплаченного периода — `read_only` (только чтение, не полная блокировка). `active` без `current_period_end` = бессрочный доступ. Кабинет всегда показывает серверную правду; ошибки сохранения всплывают.

**Tech Stack:** Next.js (App Router, server actions), Supabase (Postgres + RLS, service-role admin client), TypeScript, Vitest, i18n (6 локалей).

**Спека:** `docs/superpowers/specs/2026-07-24-billing-simplify-design.md`

**Конвенции проекта (важно):**
- Коммит/пуш — только по команде пользователя или через `/ship`. В плане вместо `git commit` — **Checkpoint** (прогнать тесты/типы зелёными). Финальный коммит+пуш — Task 9 по команде.
- Миграцию применяет пользователь сам в Supabase SQL Editor (cloud) ДО пуша кода. Файл всё равно кладём в `supabase/migrations/` для локального `db:reset`.
- i18n: новый ключ — во все 6 локалей; паритет проверяет `messages.test.ts`.

---

## Файловая структура (что и зачем)

| Файл | Действие | Ответственность |
|---|---|---|
| `supabase/migrations/20260724120000_074_billing_simplify.sql` | создать | перенос статусов, CHECK до 3, бэкофилл автотриала |
| `src/types/database.ts` | правка | `SubscriptionStatus` (3), `AccessLevel` (2) |
| `src/lib/billing/access.ts` | правка | деривация доступа (3 кейса), `TRIAL_DAYS=30`, `extendedPeriodEnd()` |
| `src/lib/billing/access.test.ts` | переписать | таблица кейсов под 3 статуса |
| `src/lib/billing/sweep-server.ts` | правка | один шаг: trial/active истёк → read_only |
| `src/lib/actions/platform.ts` | правка | автотриал в createOrganization, try/catch в saveOrgSettings, новый `extendAccess` |
| `src/components/platform/subscription-row.tsx` | правка | 3 статуса, кнопки продления |
| `src/components/platform/org-row.tsx` | правка | бейдж = серверная правда + «• изменено», ресинк, кнопки продления |
| `src/app/(app)/layout.tsx` | правка | убрать ветку `PayScreen` |
| `src/components/layout/billing-banner.tsx` | правка | убрать ветку `inGrace` |
| `src/components/billing/pay-screen.tsx` | удалить | полноэкранная блокировка больше не нужна |
| `src/lib/i18n/messages.ts` | правка | метка read_only = «Приостановлена» (6 локалей) + `subExtendAccess` |
| `scripts/seed-pilot.ts` | правка | Demo Nord trial 14→30 |

---

## Task 1: Миграция 074 + локальный db:reset

**Files:**
- Create: `supabase/migrations/20260724120000_074_billing_simplify.sql`

- [ ] **Step 1: Написать миграцию**

```sql
-- 074: упрощение биллинга — 3 статуса, автотриал 30д, бэкофилл по дате создания.
-- Убираем past_due/suspended/canceled и grace-период. После триала/оплаченного периода —
-- read_only (только чтение, НЕ полная блокировка). status='active' без current_period_end
-- = бессрочный доступ (крон не трогает).
begin;

-- 1. Перенос старых статусов в read_only.
update public.subscriptions
   set status = 'read_only',
       read_only_since = coalesce(read_only_since, now())
 where status in ('past_due', 'suspended', 'canceled');

-- 2. Ужать CHECK-констрейнт до 3 значений.
alter table public.subscriptions drop constraint if exists subscriptions_status_check;
alter table public.subscriptions
  add constraint subscriptions_status_check
  check (status in ('trialing', 'active', 'read_only'));

-- 3. Бэкофилл: орге без строки подписки — триал от даты создания (30 дней).
--    created_at + 30д в будущем ⇒ trialing; иначе ⇒ read_only.
insert into public.subscriptions
  (organization_id, status, trial_ends_at, read_only_since, billable_vehicle_count)
select o.id,
       case when o.created_at + interval '30 days' > now() then 'trialing' else 'read_only' end,
       o.created_at + interval '30 days',
       case when o.created_at + interval '30 days' > now() then null else now() end,
       greatest(o.vehicle_limit, 1)
  from public.organizations o
  left join public.subscriptions s on s.organization_id = o.id
 where s.id is null;

commit;
```

- [ ] **Step 2: Поднять локальный стек (идемпотентно)**

Run: `npx supabase start`
Expected: сервисы Up (или «already running»).

- [ ] **Step 3: Пересоздать БД со всеми миграциями**

Run: `npm run db:reset`
Expected: применяются все миграции включая 074, без ошибок.

- [ ] **Step 4: Проверить схему и бэкофилл**

Run: `docker exec supabase_db_kepwise psql -U postgres -d postgres -c "select pg_get_constraintdef(oid) from pg_constraint where conname='subscriptions_status_check';"`
Expected: `CHECK ((status = ANY (ARRAY['trialing'::text, 'active'::text, 'read_only'::text])))`

Run: `docker exec supabase_db_kepwise psql -U postgres -d postgres -c "select status, count(*) from public.subscriptions group by status;"`
Expected: строки только со статусами из {trialing, active, read_only}.

- [ ] **Step 5: Checkpoint** — миграция применяется чисто, констрейнт = 3 значения.

---

## Task 2: Типы + деривация доступа (TDD)

**Files:**
- Test: `src/lib/billing/access.test.ts` (переписать)
- Modify: `src/types/database.ts`, `src/lib/billing/access.ts`

- [ ] **Step 1: Переписать тест целиком**

Полностью заменить содержимое `src/lib/billing/access.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import type { Subscription, SubscriptionStatus } from "@/types/database";
import { deriveBillingContext, grandfatheredContext, extendedPeriodEnd, TRIAL_DAYS } from "./access";

const NOW = new Date("2026-07-24T12:00:00.000Z");
const nowMs = NOW.getTime();
const DAY = 86_400_000;
const iso = (offsetDays: number) => new Date(nowMs + offsetDays * DAY).toISOString();

function sub(partial: Partial<Subscription> & { status: SubscriptionStatus }): Subscription {
  return {
    id: "s1",
    organization_id: "o1",
    billing_cycle: "monthly",
    billable_vehicle_count: 8,
    base_price_cents: null,
    per_vehicle_price_cents: null,
    currency: "EUR",
    trial_ends_at: null,
    current_period_start: null,
    current_period_end: null,
    grace_ends_at: null,
    read_only_since: null,
    cancel_at_period_end: false,
    canceled_at: null,
    intro_price_cents: null,
    intro_ends_at: null,
    manual_discount_kind: null,
    manual_discount_value: null,
    manual_discount_note: null,
    coupon_id: null,
    provider: null,
    provider_subscription_id: null,
    provider_customer_id: null,
    created_at: iso(-30),
    updated_at: iso(-1),
    ...partial,
  };
}

describe("TRIAL_DAYS", () => {
  it("= 30", () => expect(TRIAL_DAYS).toBe(30));
});

describe("deriveBillingContext — нет подписки (grandfathered)", () => {
  it("нет строки ⇒ полный доступ", () => {
    expect(deriveBillingContext(null, NOW)).toEqual(grandfatheredContext());
    expect(deriveBillingContext(undefined, NOW).accessLevel).toBe("full");
    expect(deriveBillingContext(null, NOW).grandfathered).toBe(true);
  });
});

describe("deriveBillingContext — trialing", () => {
  it("активный триал ⇒ full, inTrial, daysLeft", () => {
    const c = deriveBillingContext(sub({ status: "trialing", trial_ends_at: iso(5) }), NOW);
    expect(c.accessLevel).toBe("full");
    expect(c.inTrial).toBe(true);
    expect(c.needsPayment).toBe(false);
    expect(c.daysLeft).toBe(5);
  });
  it("daysLeft округляется вверх", () => {
    const c = deriveBillingContext(sub({ status: "trialing", trial_ends_at: iso(1.5) }), NOW);
    expect(c.daysLeft).toBe(2);
  });
  it("истёкший триал ⇒ read_only (защитно, до прогона cron)", () => {
    const c = deriveBillingContext(sub({ status: "trialing", trial_ends_at: iso(-1) }), NOW);
    expect(c.accessLevel).toBe("read_only");
    expect(c.inTrial).toBe(false);
    expect(c.needsPayment).toBe(true);
  });
  it("граница: trial_ends_at == now ⇒ read_only", () => {
    const c = deriveBillingContext(sub({ status: "trialing", trial_ends_at: iso(0) }), NOW);
    expect(c.accessLevel).toBe("read_only");
  });
});

describe("deriveBillingContext — active", () => {
  it("без даты окончания ⇒ full, бессрочно (daysLeft null)", () => {
    const c = deriveBillingContext(sub({ status: "active", current_period_end: null }), NOW);
    expect(c.accessLevel).toBe("full");
    expect(c.needsPayment).toBe(false);
    expect(c.daysLeft).toBeNull();
  });
  it("оплачено до будущей даты ⇒ full + daysLeft", () => {
    const c = deriveBillingContext(sub({ status: "active", current_period_end: iso(10) }), NOW);
    expect(c.accessLevel).toBe("full");
    expect(c.daysLeft).toBe(10);
  });
  it("оплаченный период истёк ⇒ read_only (защитно)", () => {
    const c = deriveBillingContext(sub({ status: "active", current_period_end: iso(-1) }), NOW);
    expect(c.accessLevel).toBe("read_only");
    expect(c.needsPayment).toBe(true);
  });
});

describe("deriveBillingContext — read_only", () => {
  it("⇒ read_only", () => {
    const c = deriveBillingContext(sub({ status: "read_only", read_only_since: iso(-2) }), NOW);
    expect(c.accessLevel).toBe("read_only");
    expect(c.needsPayment).toBe(true);
  });
});

describe("extendedPeriodEnd", () => {
  it("от now, если конца нет", () => {
    expect(extendedPeriodEnd(null, NOW, 30)).toBe(iso(30));
  });
  it("от now, если конец в прошлом", () => {
    expect(extendedPeriodEnd(iso(-5), NOW, 30)).toBe(iso(30));
  });
  it("от текущего конца, если он в будущем (наращивание)", () => {
    expect(extendedPeriodEnd(iso(10), NOW, 30)).toBe(iso(40));
  });
});
```

- [ ] **Step 2: Запустить — убедиться, что падает**

Run: `npm run test:run -- src/lib/billing/access.test.ts`
Expected: FAIL (нет экспорта `extendedPeriodEnd`; истёкший триал сейчас даёт `full`, а не `read_only`).

- [ ] **Step 3: Обновить типы в `src/types/database.ts`**

Заменить блок `SubscriptionStatus` (строки ~511-517):

```ts
export type SubscriptionStatus = "trialing" | "active" | "read_only";
```

Заменить строку `AccessLevel` (~521):

```ts
// Уровень доступа орг: full (триал/оплачено) или read_only (истекло — только просмотр).
export type AccessLevel = "full" | "read_only";
```

- [ ] **Step 4: Переписать `src/lib/billing/access.ts` целиком**

```ts
// Гейт доступа по подписке — ЧИСТАЯ логика (без I/O). Из строки подписки + текущего
// момента выводим AccessLevel и флаги. Вся математика в UTC. Персистентный статус двигает
// cron (subscriptions-sweep); здесь считаем ЗАЩИТНО — верно даже до прогона cron.
import type { BillingContext, Subscription } from "@/types/database";

// Длина триала по умолчанию (переопределяется датой trial_ends_at на строке).
export const TRIAL_DAYS = 30;

const DAY_MS = 86_400_000;

function ms(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : t;
}

/** Целые дни от now до boundary (вверх); прошедшая граница ⇒ 0. */
function daysUntil(nowMs: number, boundary: number | null): number | null {
  if (boundary == null) return null;
  return Math.max(0, Math.ceil((boundary - nowMs) / DAY_MS));
}

/** Полный доступ для орг без подписки (grandfathered) — не блокируем существующие тенанты. */
export function grandfatheredContext(): BillingContext {
  return {
    status: "none",
    accessLevel: "full",
    inTrial: false,
    inGrace: false,
    needsPayment: false,
    daysLeft: null,
    trialEndsAt: null,
    graceEndsAt: null,
    readOnlySince: null,
    grandfathered: true,
  };
}

/**
 * Выводит биллинг-контекст из подписки на момент `now`.
 * Отсутствие подписки ⇒ полный доступ (grandfathered).
 * Статусы: trialing → active → read_only. Уровни: full | read_only.
 */
export function deriveBillingContext(
  sub: Subscription | null | undefined,
  now: Date,
): BillingContext {
  if (!sub) return grandfatheredContext();

  const nowMs = now.getTime();
  const trialEnd = ms(sub.trial_ends_at);
  const periodEnd = ms(sub.current_period_end);

  const base: BillingContext = {
    status: sub.status,
    accessLevel: "full",
    inTrial: false,
    inGrace: false,
    needsPayment: false,
    daysLeft: null,
    trialEndsAt: sub.trial_ends_at,
    graceEndsAt: null,
    readOnlySince: sub.read_only_since,
    grandfathered: false,
  };

  switch (sub.status) {
    case "trialing": {
      // Истёкший триал (cron ещё не перевёл) ⇒ защитно read_only.
      if (trialEnd != null && nowMs >= trialEnd) {
        return { ...base, accessLevel: "read_only", needsPayment: true, daysLeft: 0 };
      }
      return { ...base, accessLevel: "full", inTrial: true, daysLeft: daysUntil(nowMs, trialEnd) };
    }

    case "active": {
      // Оплаченный период истёк ⇒ защитно read_only. Без даты окончания ⇒ бессрочно.
      if (periodEnd != null && nowMs >= periodEnd) {
        return { ...base, accessLevel: "read_only", needsPayment: true, daysLeft: 0 };
      }
      return { ...base, accessLevel: "full", daysLeft: daysUntil(nowMs, periodEnd) };
    }

    case "read_only":
      return { ...base, accessLevel: "read_only", needsPayment: true };

    default:
      // Неизвестный статус — не блокируем (fail-open), помечаем needsPayment.
      return { ...base, accessLevel: "full", needsPayment: true };
  }
}

/** Короткий доступ-хелпер, если нужен только уровень. */
export function billingAccessLevel(sub: Subscription | null | undefined, now: Date) {
  return deriveBillingContext(sub, now).accessLevel;
}

/**
 * Новый current_period_end при продлении на `days`: наращиваем от max(текущий конец, now),
 * чтобы «+30 дней» на активной подписке добавляло к остатку, а на истёкшей — считало от now.
 */
export function extendedPeriodEnd(
  currentEndIso: string | null,
  now: Date,
  days: number,
): string {
  const base = Math.max(ms(currentEndIso) ?? now.getTime(), now.getTime());
  return new Date(base + days * DAY_MS).toISOString();
}
```

- [ ] **Step 5: Запустить — убедиться, что проходит**

Run: `npm run test:run -- src/lib/billing/access.test.ts`
Expected: PASS (все describe зелёные).

- [ ] **Step 6: Checkpoint** — деривация и типы обновлены, юнит-тесты зелёные.

> Примечание: после сужения типов другие файлы (`org-row.tsx`, `subscription-row.tsx`, `sweep-server.ts`, `layout.tsx`, `pay-screen.tsx`) временно перестанут проходить `tsc`/`build` — это чинится в Task 3–7. Полный `npm run build` — гейт в Task 9. Vitest на отдельных файлах при этом зелёный.

---

## Task 3: Крон sweep — один шаг

**Files:**
- Modify: `src/lib/billing/sweep-server.ts`

- [ ] **Step 1: Заменить тело `sweepSubscriptions` целиком**

Полностью заменить содержимое `src/lib/billing/sweep-server.ts`:

```ts
// Ежедневный проход по подпискам: продвигает статус ПО ДАТЕ (trialing/active → read_only).
// Идемпотентен, per-org try/catch (сбой одной орг не рушит батч). Пишет append-only
// subscription_events (source='cron'). ВАЖНО: active БЕЗ current_period_end (бессрочный) —
// не трогаем; истёкший оплаченный период уводим в read_only (только чтение).
import { createAdminClient } from "@/lib/supabase/admin";
import { setSubscriptionState } from "@/lib/billing/mutate-server";

export interface SweepResult {
  toReadOnly: number;
  errors: number;
}

export async function sweepSubscriptions(now: Date = new Date()): Promise<SweepResult> {
  const admin = createAdminClient();
  const nowIso = now.toISOString();
  const result: SweepResult = { toReadOnly: 0, errors: 0 };

  // Истёкший триал → read_only.
  const { data: expiredTrials } = await admin
    .from("subscriptions")
    .select("organization_id")
    .eq("status", "trialing")
    .not("trial_ends_at", "is", null)
    .lte("trial_ends_at", nowIso);

  // Истёкший оплаченный период (active с заданной датой) → read_only.
  const { data: expiredActive } = await admin
    .from("subscriptions")
    .select("organization_id")
    .eq("status", "active")
    .not("current_period_end", "is", null)
    .lte("current_period_end", nowIso);

  const orgIds = [
    ...(expiredTrials ?? []),
    ...(expiredActive ?? []),
  ].map((r) => r.organization_id as string);

  for (const orgId of orgIds) {
    try {
      await setSubscriptionState(
        orgId,
        { status: "read_only", read_only_since: nowIso },
        { source: "cron", eventType: "read_only_entered" },
      );
      result.toReadOnly++;
    } catch (e) {
      result.errors++;
      console.error("[billing/sweep] → read_only failed:", orgId, e);
    }
  }

  return result;
}
```

- [ ] **Step 2: Обновить комментарий в роуте крона**

В `src/app/api/platform/subscriptions-sweep/route.ts` заменить строку комментария:

Было: `// (trial→past_due→read_only). Защита: CRON_SECRET (Vercel подставляет в Authorization).`
Стало: `// (trialing/active с истёкшей датой → read_only). Защита: CRON_SECRET.`

- [ ] **Step 3: Проверить типами**

Run: `npx tsc --noEmit -p tsconfig.json 2>&1 | grep -E "sweep-server|subscriptions-sweep" || echo "sweep OK"`
Expected: `sweep OK` (в этих файлах ошибок нет; ошибки в UI-файлах ожидаемы до Task 5–6).

- [ ] **Step 4: Checkpoint** — sweep одношаговый, роут скомпилирован.

---

## Task 4: Server actions (platform.ts)

**Files:**
- Modify: `src/lib/actions/platform.ts`

- [ ] **Step 1: Автотриал в `createOrganization`**

В `createOrganization`, сразу ПОСЛЕ блока создания владельца-члена (после `if (ownerUserId) { ... }`, перед `await supabase.from("platform_access_log")`), добавить:

```ts
  // Автотриал 30 дней от даты создания — новая орга сразу с подпиской (trialing).
  try {
    await setSubscriptionState(
      data.id,
      {
        status: "trialing",
        trial_ends_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        billable_vehicle_count: Math.max(1, Math.round(input.vehicleLimit)),
      },
      { source: "system", eventType: "trial_started" },
    );
  } catch (e) {
    console.error("[platform/createOrganization] trial init failed:", data.id, e);
  }
```

(`setSubscriptionState` уже импортирован в файле — строка 23.)

- [ ] **Step 2: Устойчивый `saveOrgSettings` (не глотать ошибки)**

В `saveOrgSettings` обернуть запись подписки в try/catch. Заменить блок `if (input.subscription) { ... }` (строки ~868-889) на:

```ts
  if (input.subscription) {
    const s = input.subscription;
    const patch: SubscriptionPatch = {
      status: s.status,
      billing_cycle: s.billingCycle,
      billable_vehicle_count: Math.max(0, Math.round(s.billableVehicles)),
      trial_ends_at: s.trialEndsAt,
      grace_ends_at: s.graceEndsAt,
      current_period_end: s.currentPeriodEnd,
      manual_discount_kind: s.manualDiscountKind,
      manual_discount_value: s.manualDiscountKind
        ? Math.max(0, Math.round(s.manualDiscountValue ?? 0))
        : null,
    };
    if (s.status === "read_only") patch.read_only_since = new Date().toISOString();
    if (s.status === "active") patch.read_only_since = null;
    try {
      await setSubscriptionState(orgId, patch, {
        source: "platform",
        actorUserId: session.userId,
        eventType: "status_changed",
      });
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "error" };
    }
  }
```

- [ ] **Step 3: Новый action `extendAccess`**

Добавить рядом с `setOrgSubscriptionStatus` (после его определения, ~строка 707). Импорт `extendedPeriodEnd` добавить в шапку файла к существующему импорту из `@/lib/billing/*` (или отдельной строкой `import { extendedPeriodEnd } from "@/lib/billing/access";`):

```ts
// Продлить/выдать доступ: ставит active и наращивает current_period_end на `days` дней
// (от max(текущий конец, сейчас)), сбрасывает read_only_since. Кнопки «+30/+90/+365».
export async function extendAccess(
  orgId: string,
  days: number,
): Promise<{ ok: boolean; error?: string }> {
  const session = await requirePlatform();
  const safeDays = Math.max(1, Math.round(days));
  try {
    const admin = createAdminClient();
    const { data: sub } = await admin
      .from("subscriptions")
      .select("current_period_end")
      .eq("organization_id", orgId)
      .maybeSingle();
    const nextEnd = extendedPeriodEnd(sub?.current_period_end ?? null, new Date(), safeDays);
    await setSubscriptionState(
      orgId,
      { status: "active", current_period_end: nextEnd, read_only_since: null },
      { source: "platform", actorUserId: session.userId, eventType: "reactivated",
        metadata: { extended_days: safeDays } },
    );
    await logPlatformAction(session.userId, orgId, "set_subscription");
    revalidatePath("/platform");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "error" };
  }
}
```

- [ ] **Step 4: Проверить типами**

Run: `npx tsc --noEmit -p tsconfig.json 2>&1 | grep -E "actions/platform" || echo "platform OK"`
Expected: `platform OK`.

- [ ] **Step 5: Checkpoint** — автотриал, устойчивое сохранение и `extendAccess` готовы.

---

## Task 5: Кабинет — 3 статуса, продление, честный бейдж

**Files:**
- Modify: `src/components/platform/subscription-row.tsx`
- Modify: `src/components/platform/org-row.tsx`

- [ ] **Step 1: `subscription-row.tsx` — 3 статуса + кнопки продления**

Заменить массив `STATUSES` и `STATUS_KEY` (строки ~33-48) на:

```ts
const STATUSES: SubscriptionStatus[] = ["trialing", "active", "read_only"];
const STATUS_KEY: Record<SubscriptionStatus, string> = {
  trialing: "billingStatusTrialing",
  active: "billingStatusActive",
  read_only: "billingStatusReadOnly",
};
```

Добавить импорт `extendAccess` в шапку (рядом с `applyCouponToOrg`):

```ts
import { applyCouponToOrg, extendAccess } from "@/lib/actions/platform";
```

Внутри компонента, сразу после существующего блока «Применить промокод» (перед `<ChargesList ... />`), добавить кнопки продления:

```tsx
        {/* Продлить/выдать доступ — быстрые пресеты (ставят active + наращивают срок) */}
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2">
          <label className="text-xs text-muted-foreground">{t("subExtendAccess")}</label>
          {[30, 90, 365].map((d) => (
            <button
              key={d}
              type="button"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await extendAccess(orgId, d);
                  if (!r.ok) alert(t(r.error ?? "error"));
                })
              }
              className="min-h-9 rounded-lg border border-border px-3 text-xs disabled:opacity-50"
            >
              +{d}
            </button>
          ))}
        </div>
```

- [ ] **Step 2: `org-row.tsx` — сократить статус-карты**

Заменить `SUB_STATUS_KEY` и `SUB_STATUS_TONE` (строки ~42-57) на:

```ts
const SUB_STATUS_KEY: Record<SubscriptionStatus, string> = {
  trialing: "billingStatusTrialing",
  active: "billingStatusActive",
  read_only: "billingStatusReadOnly",
};
const SUB_STATUS_TONE: Record<SubscriptionStatus, string> = {
  trialing: "text-warning bg-warning/15",
  active: "text-success bg-success/15",
  read_only: "text-danger bg-danger/15",
};
```

- [ ] **Step 3: `org-row.tsx` — бейдж показывает СЕРВЕРНУЮ правду + маркер «изменено»**

Найти компактный бейдж статуса в `<summary>` (строки ~236-238):

```tsx
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${SUB_STATUS_TONE[subForm.status]}`}>
              {t(SUB_STATUS_KEY[subForm.status])}
            </span>
```

Заменить на (источник — `subscription?.status`, а не `subForm`; при несохранённых правках — точка):

```tsx
            {(() => {
              const shown = subscription?.status ?? subForm.status;
              return (
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${SUB_STATUS_TONE[shown]}`}>
                  {t(SUB_STATUS_KEY[shown])}
                  {subDirty && <span className="ml-1 opacity-70" title={t("unsavedChanges")}>• {t("changed")}</span>}
                </span>
              );
            })()}
```

- [ ] **Step 4: `org-row.tsx` — ресинк формы после успешного сохранения**

В `saveAll`, в ветке успеха (после `setSubDirty(false); setSaved(true);`) добавить ресинк локальной формы со свежими данными подписки (на случай, если сервер нормализовал значения):

```ts
      setSubDirty(false);
      setSaved(true);
      setSubForm(initialSubForm(subscription));
```

(`initialSubForm` уже импортирован. После `revalidatePath` сервер переотрисует карточку со свежим `subscription`; сброс формы к серверному снимку гарантирует, что бейдж и поля больше не «висят» на черновике.)

- [ ] **Step 5: Проверить типами**

Run: `npx tsc --noEmit -p tsconfig.json 2>&1 | grep -E "org-row|subscription-row" || echo "cabinet OK"`
Expected: `cabinet OK`.

- [ ] **Step 6: Checkpoint** — кабинет: 3 статуса, кнопки +30/+90/+365, бейдж не врёт.

---

## Task 6: Убрать полную блокировку (layout + banner + удалить PayScreen)

**Files:**
- Modify: `src/app/(app)/layout.tsx`
- Modify: `src/components/layout/billing-banner.tsx`
- Delete: `src/components/billing/pay-screen.tsx`

- [ ] **Step 1: `layout.tsx` — убрать ветку PayScreen**

Удалить импорт (строка 11): `import { PayScreen } from "@/components/billing/pay-screen";`

Удалить блок (строки ~137-145):

```tsx
  // Приостановленная подписка (accessLevel === 'blocked'): блокирующий экран оплаты.
  ...
  if (session.billing?.accessLevel === "blocked" && !session.isPlatformAdmin) {
    return (
      <I18nProvider locale={locale} messages={messagesFor(locale)}>
        <PayScreen />
      </I18nProvider>
    );
  }
```

(read_only остаётся: приложение рендерится, баннер сверху, кнопки редактирования скрыты через `CanEditProvider`/`canEditModule`.)

- [ ] **Step 2: `billing-banner.tsx` — убрать ветку inGrace**

Удалить блок `else if (billing.inGrace) { ... }` (строки ~40-43). Итог — `if (read_only) {...} else if (inTrial) {...}`:

```tsx
  if (billing.accessLevel === "read_only") {
    severity = "danger";
    text = t("billingReadOnlyBanner");
    showPay = true;
  } else if (billing.inTrial) {
    const urgent = billing.daysLeft != null && billing.daysLeft <= URGENT_DAYS;
    severity = urgent ? "warning" : "info";
    text = t("billingTrialEndsIn").replace("{days}", String(billing.daysLeft ?? 0));
    showPay = urgent;
  }
```

- [ ] **Step 3: Удалить компонент полной блокировки**

Run: `git rm src/components/billing/pay-screen.tsx`
Expected: файл удалён.

- [ ] **Step 4: Проверить, что на PayScreen нет ссылок**

Run: `grep -rn "PayScreen\|pay-screen" src/ || echo "no refs"`
Expected: `no refs`.

- [ ] **Step 5: Проверить типами**

Run: `npx tsc --noEmit -p tsconfig.json 2>&1 | grep -E "layout|billing-banner" || echo "layout OK"`
Expected: `layout OK`.

- [ ] **Step 6: Checkpoint** — полная блокировка удалена, read_only = только просмотр + баннер.

---

## Task 7: i18n — метка «Приостановлена» + кнопка продления

**Files:**
- Modify: `src/lib/i18n/messages.ts`

- [ ] **Step 1: Переименовать метку read_only в 6 локалях**

В `messages.ts` заменить значение ключа `billingStatusReadOnly` в каждой локали (было «Только чтение / Nur Lesen / …»):

- `de`: `billingStatusReadOnly: "Pausiert",`
- `ru`: `billingStatusReadOnly: "Приостановлена",`
- `ro`: `billingStatusReadOnly: "Suspendat",`
- `en`: `billingStatusReadOnly: "Paused",`
- `tr`: `billingStatusReadOnly: "Duraklatıldı",`
- `pl`: `billingStatusReadOnly: "Wstrzymana",`

- [ ] **Step 2: Добавить ключ `subExtendAccess` во все 6 локалей**

Run:
```bash
npm run i18n:add -- subExtendAccess "Zugang verlängern" "Продлить доступ" "Prelungește accesul" "Extend access" "Erişimi uzat" "Przedłuż dostęp"
```
Expected: ключ добавлен во все локали.

- [ ] **Step 3: Добавить ключи `changed` и `unsavedChanges` (маркер «• изменено»)**

Run:
```bash
npm run i18n:add -- changed "geändert" "изменено" "modificat" "changed" "değiştirildi" "zmieniono"
npm run i18n:add -- unsavedChanges "Nicht gespeicherte Änderungen" "Несохранённые изменения" "Modificări nesalvate" "Unsaved changes" "Kaydedilmemiş değişiklikler" "Niezapisane zmiany"
```
Expected: ключи добавлены во все локали.

- [ ] **Step 4: Прогнать паритет i18n**

Run: `npm run test:run -- src/lib/i18n/messages.test.ts`
Expected: PASS (все 6 локалей имеют одинаковый набор ключей).

- [ ] **Step 5: Checkpoint** — статус читается «Приостановлена», кнопка/маркеры локализованы.

> Устаревшие ключи (`billingStatusPastDue/Suspended/Canceled`, `billingBlockedTitle/Body`, `billingGraceWarning`) оставляем как безвредные мёртвые строки — паритет не ломают, чистка отдельно при желании.

---

## Task 8: Seed — триал 30 дней

**Files:**
- Modify: `scripts/seed-pilot.ts`

- [ ] **Step 1: Demo Nord — триал 30 дней**

В `scripts/seed-pilot.ts` найти upsert подписки Demo Nord (строка ~143):

```ts
      { organization_id: nordId, status: "trialing", trial_ends_at: plus(14) },
```

Заменить `plus(14)` на `plus(30)`.

- [ ] **Step 2: Пересидировать локально**

Run: `npm run db:reset && npm run seed`
Expected: `Seeded subscriptions: GLS Pilot=active, Demo Nord=trialing`, без ошибок.

- [ ] **Step 3: Checkpoint** — сид создаёт подписки под новую модель.

---

## Task 9: Полная проверка + деплой

**Files:** —

- [ ] **Step 1: Линт + все тесты + сборка**

Run: `npm run lint && npm run test:run && npm run build`
Expected: всё зелёное, `build` без type-ошибок (весь срез скомпилирован).

- [ ] **Step 2: Визуальная проверка (Playwright MCP) — кабинет**

Залогиниться платформенным админом, открыть `/platform`. Проверить на тест-компании:
- Сменить статус в дропдауне → «Сохранить» → бейдж отражает сохранённое; при правке до сохранения виден «• изменено».
- Нажать «+30» → статус становится «Активна», «Действует до» = сегодня+30.
Скриншот прикладываем как подтверждение.

- [ ] **Step 3: Визуальная проверка — клиент в read_only**

Войти клиентом орги в `read_only`. Ожидаем: приложение открывается, данные видны, кнопки создания/редактирования скрыты, сверху баннер «Приостановлена / продлите доступ». Полноэкранной блокировки нет. Скриншот.

- [ ] **Step 4: Визуальная проверка — новая орга стартует в trialing**

Создать тест-оргу в кабинете → её карточка сразу «Пробный», `trial_ends_at ≈ +30д`. Удалить тест-оргу после проверки.

- [ ] **Step 5: Отдать миграцию пользователю для cloud**

Выдать пользователю полный текст `074_billing_simplify.sql` + проверочные запросы (Step 4 Task 1) для применения в Supabase SQL Editor (cloud) ДО пуша.

- [ ] **Step 6: Деплой по команде пользователя**

После подтверждения применения миграции — `/ship` (lint→test→build→commit→push→автодеплой Vercel). Затем пользователь выставляет `active` пилоту/реальным клиентам через кабинет.

---

## Self-review (проверено против спеки)

- **Покрытие спеки:** 3 статуса (Task 2), автотриал (Task 4 + миграция Task 1), read_only-only-view (Task 2/6), «+30 дней» (Task 4/5), скидка — без изменений (существует), фикс рассинхрона (Task 4/5), миграция+бэкофилл (Task 1), i18n (Task 7), seed (Task 8), деплой-порядок (Task 9). Всё сопоставлено.
- **Плейсхолдеры:** нет — весь код приведён дословно.
- **Согласованность типов:** `SubscriptionStatus`(3)/`AccessLevel`(2) заданы в Task 2 и используются в Task 3–5; `extendedPeriodEnd` определён в Task 2, вызван в Task 4; `extendAccess(orgId, days)` определён в Task 4, вызван в Task 5; ключи i18n `subExtendAccess/changed/unsavedChanges` добавлены в Task 7 и используются в Task 5.
