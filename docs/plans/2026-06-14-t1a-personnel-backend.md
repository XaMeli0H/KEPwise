# T1a — Personnel (M6): Data, Logic & Actions — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the backend of the Personnel/onboarding module (M6) — schema, pure logic, types, server actions, seed — so the UI (plan T1b) can consume it.

**Architecture:** Extend the existing `employees` table (employment type for PQ-KEP, archive fields, onboarding jsonb, updated_at) and add two child tables (`employee_documents`, `sick_leaves`). Pure, unit-tested helpers compute document-expiry status, onboarding progress, and sick-leave stats. Server actions mutate through the org-scoped RLS and record compliance events via the T0 `recordAuditEvent` helper. Deletion never happens — employees are archived (soft-delete) and restorable, per the roadmap decision.

**Tech Stack:** Next.js 16 (server actions), Supabase (Postgres + RLS), TypeScript, Vitest. Reuses T0: `recordAuditEvent` (`src/lib/audit/log.ts`), RLS helpers `current_user_is_active_member` / `current_user_is_org_admin` / `current_user_has_module`.

---

## File Structure

**New pure logic (unit-tested):**
- `src/lib/personnel/documents.ts` — `documentStatus()` + `DOCUMENT_EXPIRY_WARN_DAYS`
- `src/lib/personnel/onboarding.ts` — `ONBOARDING_ITEMS` + `onboardingProgress()`
- `src/lib/personnel/sick-leave.ts` — `sickLeaveStats()`

**New migration:**
- `supabase/migrations/20260614130000_010_personnel.sql`

**New server actions:**
- `src/lib/actions/personnel.ts` — documents CRUD, onboarding toggle, sick-leave add/end, employee archive/restore (all audited)

**Modified:**
- `src/types/database.ts` — `EmploymentType`, `DocumentType`, `EmployeeDocument`, `SickLeave`; extend `Employee`
- `scripts/seed-pilot.ts` — seed Ausweis docs, partial onboarding, one sick leave

**Out of scope (plan T1b):** all UI (`/employees/[id]` detail page, document/onboarding/sick-leave forms, archive UI, i18n keys).

**Conventions:** every table has `organization_id`; RLS via the helper functions; `updated_at` via `set_updated_at()` trigger; archive instead of delete. See `AGENTS.md`.

---

## Task 1: Document-expiry status (pure)

**Files:**
- Create: `src/lib/personnel/documents.ts`
- Test: `src/lib/personnel/documents.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/personnel/documents.test.ts
import { describe, expect, it } from "vitest";
import { DOCUMENT_EXPIRY_WARN_DAYS, documentStatus } from "./documents";

const TODAY = "2026-06-14";

describe("documentStatus", () => {
  it("returns no_expiry when there is no expiry date (e.g. GLS Ausweis)", () => {
    expect(documentStatus(null, TODAY)).toBe("no_expiry");
  });
  it("returns expired when the date is in the past", () => {
    expect(documentStatus("2026-06-13", TODAY)).toBe("expired");
  });
  it("returns expiring within the warn window (60 days, spec M9)", () => {
    expect(documentStatus("2026-06-14", TODAY)).toBe("expiring"); // 0 days
    expect(documentStatus("2026-08-13", TODAY)).toBe("expiring"); // 60 days
  });
  it("returns ok beyond the warn window", () => {
    expect(documentStatus("2026-08-14", TODAY)).toBe("ok"); // 61 days
  });
  it("respects a custom warn window", () => {
    expect(documentStatus("2026-06-20", TODAY, 3)).toBe("ok");
    expect(documentStatus("2026-06-16", TODAY, 3)).toBe("expiring");
  });
  it("exposes the default warn window", () => {
    expect(DOCUMENT_EXPIRY_WARN_DAYS).toBe(60);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test:run -- src/lib/personnel/documents.test.ts`
Expected: FAIL — `Failed to resolve import "./documents"`.

- [ ] **Step 3: Write minimal implementation**

```ts
// src/lib/personnel/documents.ts
export type DocumentStatus = "no_expiry" | "ok" | "expiring" | "expired";

export const DOCUMENT_EXPIRY_WARN_DAYS = 60;

// Whole days from `fromIso` to `toIso` (both "YYYY-MM-DD"), positive if to is later.
function daysBetween(fromIso: string, toIso: string): number {
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  const to = Date.parse(`${toIso}T00:00:00Z`);
  return Math.round((to - from) / 86_400_000);
}

export function documentStatus(
  expiresOn: string | null,
  today: string,
  warnDays: number = DOCUMENT_EXPIRY_WARN_DAYS,
): DocumentStatus {
  if (!expiresOn) return "no_expiry";
  const days = daysBetween(today, expiresOn);
  if (days < 0) return "expired";
  if (days <= warnDays) return "expiring";
  return "ok";
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test:run -- src/lib/personnel/documents.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/personnel/documents.ts src/lib/personnel/documents.test.ts
git commit -m "feat(personnel): add document expiry status logic

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 2: Onboarding progress (pure)

**Files:**
- Create: `src/lib/personnel/onboarding.ts`
- Test: `src/lib/personnel/onboarding.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/personnel/onboarding.test.ts
import { describe, expect, it } from "vitest";
import { ONBOARDING_ITEMS, onboardingProgress } from "./onboarding";

describe("ONBOARDING_ITEMS", () => {
  it("is the 8 checklist items from the spec", () => {
    expect(ONBOARDING_ITEMS).toEqual([
      "contract", "id", "clothing", "scanner",
      "training", "vehicle", "card", "tour",
    ]);
  });
});

describe("onboardingProgress", () => {
  it("is 0% for an empty state", () => {
    const p = onboardingProgress({});
    expect(p).toEqual({ done: 0, total: 8, percent: 0, missing: [...ONBOARDING_ITEMS] });
  });
  it("counts only truthy items and lists the missing ones", () => {
    const p = onboardingProgress({ contract: "2026-06-01", id: true, clothing: null });
    expect(p.done).toBe(2);
    expect(p.percent).toBe(25);
    expect(p.missing).toEqual(["clothing", "scanner", "training", "vehicle", "card", "tour"]);
  });
  it("is 100% when every item is set", () => {
    const full = Object.fromEntries(ONBOARDING_ITEMS.map((i) => [i, true]));
    expect(onboardingProgress(full)).toMatchObject({ done: 8, percent: 100, missing: [] });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test:run -- src/lib/personnel/onboarding.test.ts`
Expected: FAIL — `Failed to resolve import "./onboarding"`.

- [ ] **Step 3: Write minimal implementation**

```ts
// src/lib/personnel/onboarding.ts
export const ONBOARDING_ITEMS = [
  "contract", "id", "clothing", "scanner",
  "training", "vehicle", "card", "tour",
] as const;

export type OnboardingItem = (typeof ONBOARDING_ITEMS)[number];

export interface OnboardingProgress {
  done: number;
  total: number;
  percent: number;
  missing: OnboardingItem[];
}

export function onboardingProgress(
  state: Record<string, unknown>,
): OnboardingProgress {
  const missing = ONBOARDING_ITEMS.filter((item) => !state[item]);
  const total = ONBOARDING_ITEMS.length;
  const done = total - missing.length;
  return { done, total, percent: Math.round((done / total) * 100), missing };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test:run -- src/lib/personnel/onboarding.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/personnel/onboarding.ts src/lib/personnel/onboarding.test.ts
git commit -m "feat(personnel): add onboarding progress logic

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 3: Sick-leave stats (pure)

**Files:**
- Create: `src/lib/personnel/sick-leave.ts`
- Test: `src/lib/personnel/sick-leave.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/personnel/sick-leave.test.ts
import { describe, expect, it } from "vitest";
import { sickLeaveStats } from "./sick-leave";

const TODAY = "2026-06-14";

describe("sickLeaveStats", () => {
  it("is empty for no leaves", () => {
    expect(sickLeaveStats([], TODAY)).toEqual({
      episodes: 0, totalDays: 0, currentlyOff: false,
    });
  });
  it("counts inclusive days of closed leaves", () => {
    // 2026-06-01..2026-06-03 = 3 days inclusive
    const stats = sickLeaveStats([{ starts_on: "2026-06-01", ends_on: "2026-06-03" }], TODAY);
    expect(stats).toEqual({ episodes: 1, totalDays: 3, currentlyOff: false });
  });
  it("treats an open leave as running until today and flags currentlyOff", () => {
    // 2026-06-12..(open) → counted to TODAY 2026-06-14 = 3 days inclusive
    const stats = sickLeaveStats([{ starts_on: "2026-06-12", ends_on: null }], TODAY);
    expect(stats).toEqual({ episodes: 1, totalDays: 3, currentlyOff: true });
  });
  it("sums multiple episodes", () => {
    const stats = sickLeaveStats(
      [
        { starts_on: "2026-05-01", ends_on: "2026-05-02" }, // 2
        { starts_on: "2026-06-10", ends_on: "2026-06-14" }, // 5, includes today
      ],
      TODAY,
    );
    expect(stats.episodes).toBe(2);
    expect(stats.totalDays).toBe(7);
    expect(stats.currentlyOff).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test:run -- src/lib/personnel/sick-leave.test.ts`
Expected: FAIL — `Failed to resolve import "./sick-leave"`.

- [ ] **Step 3: Write minimal implementation**

```ts
// src/lib/personnel/sick-leave.ts
export interface SickLeavePeriod {
  starts_on: string;
  ends_on: string | null;
}

export interface SickLeaveStats {
  episodes: number;
  totalDays: number;
  currentlyOff: boolean;
}

function daysInclusive(fromIso: string, toIso: string): number {
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  const to = Date.parse(`${toIso}T00:00:00Z`);
  return Math.floor((to - from) / 86_400_000) + 1;
}

export function sickLeaveStats(
  leaves: SickLeavePeriod[],
  today: string,
): SickLeaveStats {
  let totalDays = 0;
  let currentlyOff = false;
  for (const leave of leaves) {
    const end = leave.ends_on ?? today;
    totalDays += Math.max(0, daysInclusive(leave.starts_on, end));
    // ISO YYYY-MM-DD compares correctly as plain strings.
    if (leave.starts_on <= today && (leave.ends_on === null || leave.ends_on >= today)) {
      currentlyOff = true;
    }
  }
  return { episodes: leaves.length, totalDays, currentlyOff };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test:run -- src/lib/personnel/sick-leave.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/personnel/sick-leave.ts src/lib/personnel/sick-leave.test.ts
git commit -m "feat(personnel): add sick-leave stats logic

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 4: Migration — personnel schema

**Files:**
- Create: `supabase/migrations/20260614130000_010_personnel.sql`

- [ ] **Step 1: Write the migration**

```sql
-- supabase/migrations/20260614130000_010_personnel.sql

-- Employment type feeds PQ-KEP head-counts by category (T7).
create type public.employment_type as enum ('full_time', 'part_time', 'mini_job', 'unknown');
create type public.document_type as enum ('contract', 'ausweis', 'drivers_license', 'other');

-- Extend employees: PQ-KEP category, onboarding checklist (jsonb item->done_at),
-- soft-delete archive fields, and updated_at.
alter table public.employees
  add column employment_type public.employment_type not null default 'unknown',
  add column onboarding jsonb not null default '{}'::jsonb,
  add column archived_at timestamptz,
  add column archived_by uuid references auth.users (id) on delete set null,
  add column archive_reason text,
  add column updated_at timestamptz not null default now();

create trigger employees_set_updated_at
  before update on public.employees
  for each row execute function public.set_updated_at();

create index employees_org_active_idx
  on public.employees (organization_id)
  where archived_at is null;

-- Documents (contract, Ausweis [GLS no expiry / DPD with expiry], license, other).
create table public.employee_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  doc_type public.document_type not null,
  provider text,
  number text,
  issued_on date,
  expires_on date,        -- null => no expiry (e.g. GLS Ausweis)
  file_path text,         -- storage key in the 'documents' bucket
  retention_until date,   -- GDPR retention clock (auto-purge handled later)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index employee_documents_employee_idx on public.employee_documents (employee_id);
create index employee_documents_org_idx on public.employee_documents (organization_id);

create trigger employee_documents_set_updated_at
  before update on public.employee_documents
  for each row execute function public.set_updated_at();

-- Sick leaves. GDPR: factual only — period and an optional note, NEVER a diagnosis.
create table public.sick_leaves (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  starts_on date not null,
  ends_on date,           -- null => ongoing
  note text not null default '',
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null
);

create index sick_leaves_employee_idx on public.sick_leaves (employee_id);
create index sick_leaves_org_idx on public.sick_leaves (organization_id);

alter table public.employee_documents enable row level security;
alter table public.sick_leaves enable row level security;

-- Documents: read for admin/fleet/hr/scheduling; manage for admin/fleet/hr.
create policy "personnel can read employee documents"
  on public.employee_documents for select
  to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet')
      or public.current_user_has_module(organization_id, 'hr')
      or public.current_user_has_module(organization_id, 'scheduling')
    )
  );

create policy "personnel can manage employee documents"
  on public.employee_documents for all
  to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet')
      or public.current_user_has_module(organization_id, 'hr')
    )
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'fleet')
      or public.current_user_has_module(organization_id, 'hr')
    )
  );

-- Sick leaves: read for admin/hr/scheduling/fleet; manage for admin/hr/scheduling
-- (Petru, the operations coordinator with the scheduling module, enters them).
create policy "personnel can read sick leaves"
  on public.sick_leaves for select
  to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'hr')
      or public.current_user_has_module(organization_id, 'scheduling')
      or public.current_user_has_module(organization_id, 'fleet')
    )
  );

create policy "personnel can manage sick leaves"
  on public.sick_leaves for all
  to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'hr')
      or public.current_user_has_module(organization_id, 'scheduling')
    )
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (
      public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'hr')
      or public.current_user_has_module(organization_id, 'scheduling')
    )
  );
```

- [ ] **Step 2: Apply migrations and verify they run cleanly**

Run: `npm run db:reset`
Expected: `Applying migration 20260614130000_010_personnel.sql...` with no error, ends `Finished supabase db reset`.

- [ ] **Step 3: Verify schema + RLS against the live DB**

Run:
```bash
docker exec supabase_db_kepwise psql -U postgres -d postgres \
  -c "\d public.employee_documents" \
  -c "\d public.sick_leaves" \
  -c "select column_name from information_schema.columns where table_name='employees' and column_name in ('employment_type','onboarding','archived_at','archived_by','archive_reason','updated_at') order by column_name;" \
  -c "select tablename, count(*) from pg_policies where tablename in ('employee_documents','sick_leaves') group by tablename;"
```
Expected: both tables print with their columns/indexes/triggers; the employees query lists all 6 new columns; each of `employee_documents` and `sick_leaves` has 2 policies.

- [ ] **Step 4: Verify seed still applies**

Run: `npm run seed`
Expected: ends `Pilot seed complete.`

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20260614130000_010_personnel.sql
git commit -m "feat(db): add personnel schema (employee docs, sick leaves, archive)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 5: Database types

**Files:**
- Modify: `src/types/database.ts`

- [ ] **Step 1: Add the new types and extend `Employee`**

Add these type aliases near the top, after `VehicleType` (~line 17):

```ts
export type EmploymentType = "full_time" | "part_time" | "mini_job" | "unknown";

export type DocumentType = "contract" | "ausweis" | "drivers_license" | "other";
```

Replace the existing `Employee` interface with the extended version:

```ts
export interface Employee {
  id: string;
  organization_id: string;
  full_name: string;
  employee_code: string | null;
  is_driver: boolean;
  is_active: boolean;
  employment_type: EmploymentType;
  onboarding: Record<string, unknown>;
  archived_at: string | null;
  archived_by: string | null;
  archive_reason: string | null;
  created_at: string;
  updated_at: string;
}
```

Add these interfaces after `Employee`:

```ts
export interface EmployeeDocument {
  id: string;
  organization_id: string;
  employee_id: string;
  doc_type: DocumentType;
  provider: string | null;
  number: string | null;
  issued_on: string | null;
  expires_on: string | null;
  file_path: string | null;
  retention_until: string | null;
  created_at: string;
  updated_at: string;
}

export interface SickLeave {
  id: string;
  organization_id: string;
  employee_id: string;
  starts_on: string;
  ends_on: string | null;
  note: string;
  created_at: string;
  created_by: string | null;
}
```

- [ ] **Step 2: Verify it typechecks**

Run: `npx tsc --noEmit`
Expected: no output, exit 0. (The existing `employees` page only reads `full_name`/`employee_code`/`is_active`, so the extended interface stays compatible.)

- [ ] **Step 3: Commit**

```bash
git add src/types/database.ts
git commit -m "feat(types): add personnel row types and extend Employee

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 6: Server actions — personnel

**Files:**
- Create: `src/lib/actions/personnel.ts`

These mutate documents, onboarding, sick leaves, and employee archive state. Each compliance-relevant mutation records an audit event via the T0 helper. Verified by typecheck here; behaviour is exercised by the UI plan (T1b).

- [ ] **Step 1: Write the actions file**

```ts
// src/lib/actions/personnel.ts
"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { recordAuditEvent } from "@/lib/audit/log";
import type { DocumentType, EmploymentType } from "@/types/database";

async function requirePersonnelAccess() {
  const session = await getSessionContext();
  if (!session?.membership || !session.organization) {
    throw new Error("Unauthorized");
  }
  const canAccess =
    session.membership.role === "admin" ||
    hasModuleAccess(session, "hr") ||
    hasModuleAccess(session, "fleet");
  if (!canAccess) throw new Error("Forbidden");
  return session;
}

export async function addEmployeeDocument(input: {
  employee_id: string;
  doc_type: DocumentType;
  provider?: string | null;
  number?: string | null;
  issued_on?: string | null;
  expires_on?: string | null;
  file_path?: string | null;
  retention_until?: string | null;
}) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { data, error } = await supabase
    .from("employee_documents")
    .insert({
      organization_id: orgId,
      employee_id: input.employee_id,
      doc_type: input.doc_type,
      provider: input.provider ?? null,
      number: input.number ?? null,
      issued_on: input.issued_on ?? null,
      expires_on: input.expires_on ?? null,
      file_path: input.file_path ?? null,
      retention_until: input.retention_until ?? null,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "employee_document",
    entityId: data.id,
    action: "created",
    payload: { employee_id: input.employee_id, doc_type: input.doc_type },
  });
  revalidatePath(`/employees/${input.employee_id}`);
}

export async function deleteEmployeeDocument(input: {
  id: string;
  employee_id: string;
}) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { error } = await supabase
    .from("employee_documents")
    .delete()
    .eq("id", input.id)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "employee_document",
    entityId: input.id,
    action: "deleted",
    payload: { employee_id: input.employee_id },
  });
  revalidatePath(`/employees/${input.employee_id}`);
}

export async function setOnboardingItem(input: {
  employee_id: string;
  item: string;
  done: boolean;
}) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { data: employee, error: readError } = await supabase
    .from("employees")
    .select("onboarding")
    .eq("id", input.employee_id)
    .eq("organization_id", orgId)
    .single();
  if (readError) throw new Error(readError.message);

  const onboarding: Record<string, unknown> = { ...(employee.onboarding ?? {}) };
  if (input.done) {
    onboarding[input.item] = new Date().toISOString();
  } else {
    delete onboarding[input.item];
  }

  const { error } = await supabase
    .from("employees")
    .update({ onboarding })
    .eq("id", input.employee_id)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);

  revalidatePath(`/employees/${input.employee_id}`);
}

export async function setEmploymentType(input: {
  employee_id: string;
  employment_type: EmploymentType;
}) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { error } = await supabase
    .from("employees")
    .update({ employment_type: input.employment_type })
    .eq("id", input.employee_id)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);
  revalidatePath(`/employees/${input.employee_id}`);
}

export async function addSickLeave(input: {
  employee_id: string;
  starts_on: string;
  ends_on?: string | null;
  note?: string;
}) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { data, error } = await supabase
    .from("sick_leaves")
    .insert({
      organization_id: orgId,
      employee_id: input.employee_id,
      starts_on: input.starts_on,
      ends_on: input.ends_on ?? null,
      note: input.note ?? "",
      created_by: session.userId,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "sick_leave",
    entityId: data.id,
    action: "created",
    payload: { employee_id: input.employee_id, starts_on: input.starts_on },
  });
  revalidatePath(`/employees/${input.employee_id}`);
}

export async function endSickLeave(input: {
  id: string;
  employee_id: string;
  ends_on: string;
}) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { error } = await supabase
    .from("sick_leaves")
    .update({ ends_on: input.ends_on })
    .eq("id", input.id)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);
  revalidatePath(`/employees/${input.employee_id}`);
}

export async function archiveEmployee(input: {
  id: string;
  reason?: string;
}) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { error } = await supabase
    .from("employees")
    .update({
      archived_at: new Date().toISOString(),
      archived_by: session.userId,
      archive_reason: input.reason ?? null,
    })
    .eq("id", input.id)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "employee",
    entityId: input.id,
    action: "archived",
    payload: { reason: input.reason ?? null },
  });
  revalidatePath("/employees");
}

export async function restoreEmployee(input: { id: string }) {
  const session = await requirePersonnelAccess();
  const supabase = await createClient();
  const orgId = session.organization!.id;

  const { error } = await supabase
    .from("employees")
    .update({ archived_at: null, archived_by: null, archive_reason: null })
    .eq("id", input.id)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "employee",
    entityId: input.id,
    action: "restored",
    payload: {},
  });
  revalidatePath("/employees");
}
```

- [ ] **Step 2: Verify it typechecks**

Run: `npx tsc --noEmit`
Expected: no output, exit 0.

- [ ] **Step 3: Commit**

```bash
git add src/lib/actions/personnel.ts
git commit -m "feat(personnel): add audited server actions (docs, onboarding, sick leave, archive)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 7: Seed personnel data

**Files:**
- Modify: `scripts/seed-pilot.ts`

- [ ] **Step 1: Add a personnel seed block**

Insert this block after the employees-insert block (after the `console.log("Inserted", employees.length, "employees");` line, still inside `main()`), and BEFORE the `employeeRows` query. It is idempotent (guards on existing documents):

```ts
  // Personnel: Ausweis documents + partial onboarding + one sick leave.
  const { data: allEmployees } = await supabase
    .from("employees")
    .select("id")
    .eq("organization_id", orgId)
    .order("employee_code");

  const { count: docCount } = await supabase
    .from("employee_documents")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId);

  if (!docCount && allEmployees?.length) {
    const today = new Date();
    const plusDays = (n: number) =>
      new Date(today.getTime() + n * 86400000).toISOString().slice(0, 10);

    const docs = allEmployees.map((e, i) => ({
      organization_id: orgId,
      employee_id: e.id,
      doc_type: "ausweis" as const,
      // Most are GLS Ausweis (no expiry); every 4th is a DPD Ausweis with an expiry,
      // and one of those expires within 60 days to exercise the "expiring" status.
      provider: i % 4 === 0 ? "DPD" : "GLS",
      expires_on: i % 4 === 0 ? plusDays(i === 0 ? 30 : 200) : null,
    }));
    await supabase.from("employee_documents").insert(docs);

    // First three drivers: partial onboarding (5 of 8 items done).
    for (const e of allEmployees.slice(0, 3)) {
      await supabase
        .from("employees")
        .update({
          employment_type: "full_time",
          onboarding: {
            contract: plusDays(-20),
            id: plusDays(-20),
            clothing: plusDays(-15),
            scanner: plusDays(-15),
            card: plusDays(-10),
          },
        })
        .eq("id", e.id);
    }

    // One closed sick leave on the first employee.
    await supabase.from("sick_leaves").insert({
      organization_id: orgId,
      employee_id: allEmployees[0].id,
      starts_on: plusDays(-10),
      ends_on: plusDays(-7),
      note: "",
    });

    console.log("Inserted personnel docs, onboarding and a sick leave");
  }
```

- [ ] **Step 2: Verify seed runs on a clean DB**

Run: `npm run db:reset && npm run seed`
Expected: ends `Pilot seed complete.` and prints `Inserted personnel docs, onboarding and a sick leave`.

- [ ] **Step 3: Verify the rows landed**

Run:
```bash
docker exec supabase_db_kepwise psql -U postgres -d postgres \
  -c "select count(*) as docs from employee_documents;" \
  -c "select count(*) as sick from sick_leaves;" \
  -c "select count(*) as onboarded from employees where onboarding <> '{}'::jsonb;"
```
Expected: docs = 15, sick = 1, onboarded = 3.

- [ ] **Step 4: Commit**

```bash
git add scripts/seed-pilot.ts
git commit -m "feat(seed): seed personnel documents, onboarding and a sick leave

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 8: Full-stack verification

- [ ] **Step 1: Clean rebuild + seed**

Run: `npm run db:reset && npm run seed`
Expected: migration `010` applies; `Pilot seed complete.`

- [ ] **Step 2: Whole unit suite**

Run: `npm run test:run`
Expected: all test files pass (T0 suites + documents + onboarding + sick-leave), 0 failures.

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit`
Expected: no output, exit 0.

- [ ] **Step 4: Final commit**

```bash
git commit --allow-empty -m "chore(t1a): verify personnel backend green

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Self-Review

**Spec coverage (T1 backend slice):**
- Employee documents incl. Ausweis GLS (no expiry) / DPD (expiry) → Task 4 schema, Task 1 status logic, Task 6 actions.
- Onboarding 8-item checklist → Task 2 logic, Task 4 (`onboarding` jsonb), Task 6 toggle.
- Sick leaves, factual only (no diagnosis) → Task 4 (`note`, no diagnosis column), Task 3 stats, Task 6 actions.
- Employment type for PQ-KEP → Task 4 enum, Task 6 setter.
- Archive instead of delete + restore → Task 4 columns, Task 6 archive/restore (audited).
- Audit trail on compliance mutations → Task 6 via `recordAuditEvent`.
- Deferred to T1b (UI): all screens, forms, i18n keys. Document file upload uses the T0 `uploadToBucket` helper and is wired in T1b.

**Type consistency:** `EmploymentType`/`DocumentType` (Task 5) match the enums (Task 4) and the action inputs (Task 6). `EmployeeDocument`/`SickLeave` row types (Task 5) mirror the table columns (Task 4). Pure-logic shapes (`SickLeavePeriod`, `OnboardingProgress`) are independent of the DB row types by design.

**Placeholders:** none — every step has complete code/SQL and exact commands.
