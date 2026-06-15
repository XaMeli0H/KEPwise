# T2a — Scheduling (M7): Tours, Leaves & Absence Logic — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Build the backend of the Vacation/Shifts module (M7) — a `tours` reference entity, a `leaves` table (vacation/absence, distinct from the health-only `sick_leaves`), pure absence/day-status logic, audited actions, and seed — so the calendar UI (plan T2b) can answer "how many people are absent in week N".

**Architecture:** `tours` is the GLS route reference (number + zone). Vehicles gain an optional `tour_id` FK, backfilled from the existing `gls_tour_number` text (kept for now to avoid breaking the Fleet UI — deprecated later). `leaves` models planned/approved vacations and other non-health absences. "Absence" for the calendar is the UNION of `leaves` and the T1 `sick_leaves`. Pure helpers compute absence counts per date and a green/yellow/red day status. Actions are org-scoped, audited via the T0 helper.

**Tech Stack:** Next.js 16 server actions, Supabase + RLS, TypeScript, Vitest. Reuses T0 `recordAuditEvent`, the RLS helpers, and T1's `sick_leaves`.

---

## File Structure

**New pure logic (unit-tested):**
- `src/lib/scheduling/absence.ts` — `dayAbsenceStatus()`, `countAbsentOnDate()`, `absentEmployeesInRange()`

**New migration:**
- `supabase/migrations/20260614140000_011_scheduling.sql`

**New server actions:**
- `src/lib/actions/scheduling.ts` — tour CRUD, leave add/update/delete, vehicle tour assignment (audited where compliance-relevant)

**Modified:**
- `src/types/database.ts` — `Tour`, `LeaveType`, `LeaveStatus`, `Leave`; add `tour_id` to `Vehicle`
- `scripts/seed-pilot.ts` — seed tours, backfill vehicle tour_id, a few leaves

**Out of scope (plan T2b):** calendar UI, "who's absent" panel, weekly PDF/Excel export. Shift/coverage assignment (driver→tour→date) is deferred to a later sub-tranche — the M7 DoD ("how many absent in week N") needs only leaves + sick_leaves.

**Conventions:** org_id everywhere, RLS via helpers, `updated_at` trigger, archive-not-delete where it applies. See `AGENTS.md`.

---

## Task 1: Absence & day-status logic (pure)

**Files:**
- Create: `src/lib/scheduling/absence.ts`
- Test: `src/lib/scheduling/absence.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/scheduling/absence.test.ts
import { describe, expect, it } from "vitest";
import {
  ABSENCE_RED,
  ABSENCE_YELLOW,
  absentEmployeesInRange,
  countAbsentOnDate,
  dayAbsenceStatus,
} from "./absence";

describe("dayAbsenceStatus (spec M7: green ok, yellow 2-3, red critical)", () => {
  it("is green for 0 or 1 absent", () => {
    expect(dayAbsenceStatus(0)).toBe("green");
    expect(dayAbsenceStatus(1)).toBe("green");
  });
  it("is yellow at the yellow threshold up to red-1", () => {
    expect(dayAbsenceStatus(ABSENCE_YELLOW)).toBe("yellow");
    expect(dayAbsenceStatus(ABSENCE_RED - 1)).toBe("yellow");
  });
  it("is red at the red threshold and above", () => {
    expect(dayAbsenceStatus(ABSENCE_RED)).toBe("red");
    expect(dayAbsenceStatus(99)).toBe("red");
  });
});

describe("countAbsentOnDate", () => {
  const absences = [
    { employee_id: "a", starts_on: "2026-06-10", ends_on: "2026-06-15" },
    { employee_id: "b", starts_on: "2026-06-14", ends_on: null }, // open
    { employee_id: "c", starts_on: "2026-06-01", ends_on: "2026-06-05" }, // past
  ];
  it("counts absences that span the date (inclusive, open = ongoing)", () => {
    expect(countAbsentOnDate(absences, "2026-06-14")).toBe(2); // a + b
    expect(countAbsentOnDate(absences, "2026-06-03")).toBe(1); // c
    expect(countAbsentOnDate(absences, "2026-06-20")).toBe(1); // b still open
  });
  it("counts each employee once even with overlapping absences", () => {
    const dup = [
      { employee_id: "a", starts_on: "2026-06-10", ends_on: "2026-06-15" },
      { employee_id: "a", starts_on: "2026-06-12", ends_on: "2026-06-13" },
    ];
    expect(countAbsentOnDate(dup, "2026-06-13")).toBe(1);
  });
});

describe("absentEmployeesInRange", () => {
  it("returns the distinct employee ids absent on any day in [from,to]", () => {
    const absences = [
      { employee_id: "a", starts_on: "2026-06-10", ends_on: "2026-06-11" },
      { employee_id: "b", starts_on: "2026-06-20", ends_on: "2026-06-21" },
    ];
    const ids = absentEmployeesInRange(absences, "2026-06-08", "2026-06-14");
    expect([...ids].sort()).toEqual(["a"]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test:run -- src/lib/scheduling/absence.test.ts`
Expected: FAIL — `Failed to resolve import "./absence"`.

- [ ] **Step 3: Write minimal implementation**

```ts
// src/lib/scheduling/absence.ts
export type AbsenceStatus = "green" | "yellow" | "red";

export const ABSENCE_YELLOW = 2; // 2-3 absent → caution
export const ABSENCE_RED = 4; // 4+ absent → critical

export interface AbsencePeriod {
  employee_id: string;
  starts_on: string;
  ends_on: string | null;
}

export function dayAbsenceStatus(count: number): AbsenceStatus {
  if (count >= ABSENCE_RED) return "red";
  if (count >= ABSENCE_YELLOW) return "yellow";
  return "green";
}

// ISO YYYY-MM-DD strings compare correctly with <= / >=.
function spansDate(period: AbsencePeriod, date: string): boolean {
  return (
    period.starts_on <= date &&
    (period.ends_on === null || period.ends_on >= date)
  );
}

export function countAbsentOnDate(
  absences: AbsencePeriod[],
  date: string,
): number {
  const ids = new Set<string>();
  for (const a of absences) {
    if (spansDate(a, date)) ids.add(a.employee_id);
  }
  return ids.size;
}

export function absentEmployeesInRange(
  absences: AbsencePeriod[],
  from: string,
  to: string,
): Set<string> {
  const ids = new Set<string>();
  for (const a of absences) {
    // Overlap test: period starts on/before `to` and ends on/after `from`.
    const endsOk = a.ends_on === null || a.ends_on >= from;
    if (a.starts_on <= to && endsOk) ids.add(a.employee_id);
  }
  return ids;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test:run -- src/lib/scheduling/absence.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/scheduling/absence.ts src/lib/scheduling/absence.test.ts
git commit -m "feat(scheduling): add absence and day-status logic

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 2: Migration — scheduling schema

**Files:**
- Create: `supabase/migrations/20260614140000_011_scheduling.sql`

- [ ] **Step 1: Write the migration**

```sql
-- supabase/migrations/20260614140000_011_scheduling.sql

create type public.leave_type as enum ('vacation', 'unpaid', 'other');
create type public.leave_status as enum ('planned', 'approved');

-- GLS route reference.
create table public.tours (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  tour_number text not null,
  zone text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, tour_number)
);

create index tours_org_idx on public.tours (organization_id);

create trigger tours_set_updated_at
  before update on public.tours
  for each row execute function public.set_updated_at();

-- Vehicles reference a tour. The legacy text column gls_tour_number stays for now
-- (the Fleet UI still reads it); tour_id is the structured replacement, backfilled
-- by the seed. A later migration can drop gls_tour_number once the UI moves over.
alter table public.vehicles
  add column tour_id uuid references public.tours (id) on delete set null;

create index vehicles_tour_id_idx on public.vehicles (tour_id);

-- Non-health absences (vacation, unpaid, other). Health absence lives in sick_leaves (T1).
create table public.leaves (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  leave_type public.leave_type not null default 'vacation',
  starts_on date not null,
  ends_on date not null,
  status public.leave_status not null default 'planned',
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null
);

create index leaves_employee_idx on public.leaves (employee_id);
create index leaves_org_range_idx on public.leaves (organization_id, starts_on, ends_on);

create trigger leaves_set_updated_at
  before update on public.leaves
  for each row execute function public.set_updated_at();

alter table public.tours enable row level security;
alter table public.leaves enable row level security;

-- Tours: read for admin/fleet/scheduling; manage for admin/fleet/scheduling.
create policy "scheduling can read tours"
  on public.tours for select
  to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet')
      or public.current_user_has_module(organization_id, 'scheduling')
    )
  );

create policy "scheduling can manage tours"
  on public.tours for all
  to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet')
      or public.current_user_has_module(organization_id, 'scheduling')
    )
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet')
      or public.current_user_has_module(organization_id, 'scheduling')
    )
  );

-- Leaves: read for admin/scheduling/hr/fleet; manage for admin/scheduling/hr
-- (Petru, the operations coordinator with the scheduling module, plans them).
create policy "scheduling can read leaves"
  on public.leaves for select
  to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'scheduling')
      or public.current_user_has_module(organization_id, 'hr')
      or public.current_user_has_module(organization_id, 'fleet')
    )
  );

create policy "scheduling can manage leaves"
  on public.leaves for all
  to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'scheduling')
      or public.current_user_has_module(organization_id, 'hr')
    )
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'scheduling')
      or public.current_user_has_module(organization_id, 'hr')
    )
  );
```

- [ ] **Step 2: Apply migrations cleanly**

Run: `npm run db:reset`
Expected: `Applying migration 20260614140000_011_scheduling.sql...` with no error, ends `Finished supabase db reset`.

- [ ] **Step 3: Verify schema + RLS**

Run:
```bash
docker exec supabase_db_kepwise psql -U postgres -d postgres \
  -c "\d public.tours" \
  -c "\d public.leaves" \
  -c "select column_name from information_schema.columns where table_name='vehicles' and column_name='tour_id';" \
  -c "select tablename, count(*) from pg_policies where tablename in ('tours','leaves') group by tablename;"
```
Expected: both tables print; `vehicles.tour_id` exists; each of `tours`/`leaves` has 2 policies.

- [ ] **Step 4: Verify seed still applies**

Run: `npm run seed`
Expected: ends `Pilot seed complete.`

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20260614140000_011_scheduling.sql
git commit -m "feat(db): add scheduling schema (tours, leaves, vehicle tour_id)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 3: Database types

**Files:**
- Modify: `src/types/database.ts`

- [ ] **Step 1: Add types and extend `Vehicle`**

Add after `DocumentType` (the T1 additions):

```ts
export type LeaveType = "vacation" | "unpaid" | "other";

export type LeaveStatus = "planned" | "approved";

export interface Tour {
  id: string;
  organization_id: string;
  tour_number: string;
  zone: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface Leave {
  id: string;
  organization_id: string;
  employee_id: string;
  leave_type: LeaveType;
  starts_on: string;
  ends_on: string;
  status: LeaveStatus;
  note: string;
  created_at: string;
  updated_at: string;
  created_by: string | null;
}
```

In the `Vehicle` interface, add this field after `gls_tour_number`:

```ts
  tour_id: string | null;
```

- [ ] **Step 2: Verify typecheck**

Run: `npx tsc --noEmit`
Expected: exit 0.

- [ ] **Step 3: Commit**

```bash
git add src/types/database.ts
git commit -m "feat(types): add Tour, Leave types and vehicle tour_id

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 4: Server actions — scheduling

**Files:**
- Create: `src/lib/actions/scheduling.ts`

- [ ] **Step 1: Write the actions file**

```ts
// src/lib/actions/scheduling.ts
"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { recordAuditEvent } from "@/lib/audit/log";
import type { LeaveStatus, LeaveType } from "@/types/database";

async function requireSchedulingAccess() {
  const session = await getSessionContext();
  if (!session?.membership || !session.organization) {
    throw new Error("Unauthorized");
  }
  const canAccess =
    session.membership.role === "admin" ||
    hasModuleAccess(session, "scheduling") ||
    hasModuleAccess(session, "hr");
  if (!canAccess) throw new Error("Forbidden");
  return session;
}

export async function createTour(input: {
  tour_number: string;
  zone?: string | null;
}) {
  const session = await requireSchedulingAccess();
  const supabase = await createClient();
  const { error } = await supabase.from("tours").insert({
    organization_id: session.organization!.id,
    tour_number: input.tour_number,
    zone: input.zone ?? null,
  });
  if (error) throw new Error(error.message);
  revalidatePath("/scheduling");
}

export async function assignVehicleTour(input: {
  vehicle_id: string;
  tour_id: string | null;
}) {
  const session = await requireSchedulingAccess();
  const supabase = await createClient();
  const { error } = await supabase
    .from("vehicles")
    .update({ tour_id: input.tour_id })
    .eq("id", input.vehicle_id)
    .eq("organization_id", session.organization!.id);
  if (error) throw new Error(error.message);
  revalidatePath("/scheduling");
  revalidatePath(`/fleet/${input.vehicle_id}`);
}

export async function addLeave(input: {
  employee_id: string;
  leave_type: LeaveType;
  starts_on: string;
  ends_on: string;
  status?: LeaveStatus;
  note?: string;
}) {
  const session = await requireSchedulingAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { data, error } = await supabase
    .from("leaves")
    .insert({
      organization_id: orgId,
      employee_id: input.employee_id,
      leave_type: input.leave_type,
      starts_on: input.starts_on,
      ends_on: input.ends_on,
      status: input.status ?? "planned",
      note: input.note ?? "",
      created_by: session.userId,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "leave",
    entityId: data.id,
    action: "created",
    payload: {
      employee_id: input.employee_id,
      leave_type: input.leave_type,
      starts_on: input.starts_on,
      ends_on: input.ends_on,
    },
  });
  revalidatePath("/scheduling");
}

export async function setLeaveStatus(input: {
  id: string;
  status: LeaveStatus;
}) {
  const session = await requireSchedulingAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { error } = await supabase
    .from("leaves")
    .update({ status: input.status })
    .eq("id", input.id)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "leave",
    entityId: input.id,
    action: input.status === "approved" ? "approved" : "status_changed",
    payload: { status: input.status },
  });
  revalidatePath("/scheduling");
}

export async function deleteLeave(input: { id: string }) {
  const session = await requireSchedulingAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { error } = await supabase
    .from("leaves")
    .delete()
    .eq("id", input.id)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "leave",
    entityId: input.id,
    action: "deleted",
    payload: {},
  });
  revalidatePath("/scheduling");
}
```

- [ ] **Step 2: Verify typecheck**

Run: `npx tsc --noEmit`
Expected: exit 0.

- [ ] **Step 3: Commit**

```bash
git add src/lib/actions/scheduling.ts
git commit -m "feat(scheduling): add audited tour + leave server actions

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 5: Seed tours, backfill vehicle tour_id, sample leaves

**Files:**
- Modify: `scripts/seed-pilot.ts`

- [ ] **Step 1: Add a scheduling seed block**

Insert this block INSIDE `main()`, AFTER the vehicles-insert block (after its `console.log("Inserted 35 vehicles");` and closing `}`) and BEFORE the final `console.log("\nPilot seed complete.")`. It is idempotent (guards on existing tours):

```ts
  // Scheduling: tours from distinct gls_tour_number, backfill vehicle tour_id, sample leaves.
  const { count: tourCount } = await supabase
    .from("tours")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!tourCount) {
    const { data: vehicleRows } = await supabase
      .from("vehicles")
      .select("id, gls_tour_number")
      .eq("organization_id", orgId);

    const tourNumbers = [
      ...new Set((vehicleRows ?? []).map((v) => v.gls_tour_number).filter(Boolean)),
    ] as string[];

    if (tourNumbers.length) {
      const { data: insertedTours, error: tourError } = await supabase
        .from("tours")
        .insert(
          tourNumbers.map((n, i) => ({
            organization_id: orgId,
            tour_number: n,
            zone: i % 2 === 0 ? "Berlin" : "Brandenburg",
          })),
        )
        .select("id, tour_number");
      if (tourError) throw tourError;

      const tourByNumber = new Map(
        (insertedTours ?? []).map((t) => [t.tour_number, t.id]),
      );
      for (const v of vehicleRows ?? []) {
        const tourId = v.gls_tour_number ? tourByNumber.get(v.gls_tour_number) : null;
        if (tourId) {
          const { error } = await supabase
            .from("vehicles")
            .update({ tour_id: tourId })
            .eq("id", v.id);
          if (error) throw error;
        }
      }
      console.log("Inserted", tourNumbers.length, "tours and backfilled vehicle tour_id");
    }

    // Sample leaves: a couple of approved vacations next week so the calendar has data.
    const { data: someEmployees } = await supabase
      .from("employees")
      .select("id")
      .eq("organization_id", orgId)
      .order("employee_code")
      .limit(2);

    const today = new Date();
    const plusDays = (n: number) =>
      new Date(today.getTime() + n * 86400000).toISOString().slice(0, 10);

    if (someEmployees?.length) {
      const { error: leaveError } = await supabase.from("leaves").insert(
        someEmployees.map((e, i) => ({
          organization_id: orgId,
          employee_id: e.id,
          leave_type: "vacation" as const,
          starts_on: plusDays(7 + i),
          ends_on: plusDays(11 + i),
          status: "approved" as const,
        })),
      );
      if (leaveError) throw leaveError;
      console.log("Inserted sample leaves");
    }
  }
```

- [ ] **Step 2: Clean rebuild + seed**

Run: `npm run db:reset && npm run seed`
Expected: ends `Pilot seed complete.`, with `Inserted N tours and backfilled vehicle tour_id` and `Inserted sample leaves`.

- [ ] **Step 3: Verify counts + backfill**

Run:
```bash
docker exec supabase_db_kepwise psql -U postgres -d postgres \
  -c "select count(*) as tours from tours;" \
  -c "select count(*) as leaves from leaves;" \
  -c "select count(*) as vehicles_with_tour from vehicles where tour_id is not null;"
```
Expected: tours > 0 (one per distinct gls_tour_number, the seed uses T1..T10 so ~10), leaves = 2, vehicles_with_tour = 35.

- [ ] **Step 4: Commit**

```bash
git add scripts/seed-pilot.ts
git commit -m "feat(seed): seed tours, backfill vehicle tour_id, sample leaves

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 6: Full-stack verification

- [ ] **Step 1: Clean rebuild + seed**

Run: `npm run db:reset && npm run seed`
Expected: migration `011` applies; `Pilot seed complete.`

- [ ] **Step 2: Whole unit suite**

Run: `npm run test:run`
Expected: all test files pass (T0 + T1 + scheduling absence), 0 failures.

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit`
Expected: exit 0.

- [ ] **Step 4: Final commit**

```bash
git commit --allow-empty -m "chore(t2a): verify scheduling backend green

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Self-Review

**Spec coverage (M7 backend slice):**
- `tours` reference entity + vehicle `tour_id` (backfilled) → Tasks 2, 3, 5.
- `leaves` (vacation/unpaid/other, planned/approved) → Task 2; actions Task 4; audited.
- Absence union (leaves + sick_leaves) day-status green/yellow/red + "absent in range" → Task 1 logic (the calendar UI in T2b feeds both tables into these helpers).
- Annual plan entry = adding approved leaves → Task 4 `addLeave`/`setLeaveStatus`.
- Deferred to T2b (UI): calendar, "who's absent in week N" panel, weekly PDF/Excel export. Shift/coverage (driver→tour→date) deferred to a later sub-tranche — not required for the M7 DoD.

**Type consistency:** `LeaveType`/`LeaveStatus` (Task 3) match the enums (Task 2) and action inputs (Task 4). `Tour`/`Leave` row types mirror the columns. `AbsencePeriod` (Task 1) is satisfied structurally by both `Leave` and `SickLeave` rows (both have `employee_id`/`starts_on`/`ends_on`), so the calendar can pass either into the helpers.

**Placeholders:** none — every step has complete code/SQL and exact commands.
