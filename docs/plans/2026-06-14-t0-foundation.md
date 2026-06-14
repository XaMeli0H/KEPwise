# T0 — Foundation Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lay the cross-cutting foundation (audit trail, storage, AI-usage skeleton) that every later KEPwise module depends on and that is painful to retrofit.

**Architecture:** Hybrid audit — one generic append-only `audit_log` for the org-wide compliance trail (HGB 10y), with typed per-entity event tables added later by their own modules. Four private storage buckets keyed by `organization_id`-first path so the existing RLS helpers gate access. AI-usage is structural only (table + pure threshold logic), wired into behaviour later in the AI track.

**Tech Stack:** Next.js 16 (App Router), Supabase (Postgres + Storage + RLS), TypeScript, Vitest. RLS helpers from `001_organizations_and_auth.sql`: `current_user_is_active_member`, `current_user_is_org_admin`.

---

## File Structure

**New pure logic (unit-tested with Vitest):**
- `src/lib/ai/usage.ts` — AI monthly-limit constants + `usageStatus()` / `usagePercent()`
- `src/lib/storage/paths.ts` — bucket constants + `buildStoragePath()` (org-id-first)
- `src/lib/audit/event.ts` — `buildAuditEvent()` (camelCase input → snake_case row)

**New server-only helpers (typecheck-verified, used by future actions):**
- `src/lib/audit/log.ts` — `recordAuditEvent()` inserts into `audit_log`
- `src/lib/storage/client.ts` — `uploadToBucket()` / `getSignedUrl()`
- `src/lib/ai/usage-server.ts` — `getUsageStatus()` reads current month's count

**New migrations:**
- `supabase/migrations/20260614120000_007_audit_log.sql`
- `supabase/migrations/20260614120100_008_storage_buckets.sql`
- `supabase/migrations/20260614120200_009_ai_usage.sql`

**Modified:**
- `src/types/database.ts` — add `AuditLog`, `AiUsage` interfaces

**Notes (no task — convention for later tranches):**
- `004` migration gap is historical; do not renumber. New migrations continue from `007`.
- `retention_until` lives on document tables created in T1 (M6); apply it there, not here.

---

## Task 1: AI usage threshold logic (pure)

**Files:**
- Create: `src/lib/ai/usage.ts`
- Test: `src/lib/ai/usage.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/ai/usage.test.ts
import { describe, expect, it } from "vitest";
import {
  AI_MONTHLY_LIMIT,
  AI_WARN_THRESHOLD,
  usagePercent,
  usageStatus,
} from "./usage";

describe("usageStatus (spec M8: 1500 limit, 80% warn)", () => {
  it("is ok below the warn threshold", () => {
    expect(usageStatus(0)).toBe("ok");
    expect(usageStatus(AI_WARN_THRESHOLD - 1)).toBe("ok");
  });
  it("warns from 80% (1200) up to the limit", () => {
    expect(usageStatus(AI_WARN_THRESHOLD)).toBe("warning");
    expect(usageStatus(AI_MONTHLY_LIMIT - 1)).toBe("warning");
  });
  it("blocks at and above the limit (1500)", () => {
    expect(usageStatus(AI_MONTHLY_LIMIT)).toBe("blocked");
    expect(usageStatus(99999)).toBe("blocked");
  });
});

describe("usagePercent", () => {
  it("is 0 at zero and caps at 100", () => {
    expect(usagePercent(0)).toBe(0);
    expect(usagePercent(750)).toBe(50);
    expect(usagePercent(99999)).toBe(100);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test:run -- src/lib/ai/usage.test.ts`
Expected: FAIL — `Failed to resolve import "./usage"`.

- [ ] **Step 3: Write minimal implementation**

```ts
// src/lib/ai/usage.ts
export const AI_MONTHLY_LIMIT = 1500;
export const AI_WARN_THRESHOLD = 1200; // 80% of the limit

export type UsageStatus = "ok" | "warning" | "blocked";

export function usageStatus(count: number): UsageStatus {
  if (count >= AI_MONTHLY_LIMIT) return "blocked";
  if (count >= AI_WARN_THRESHOLD) return "warning";
  return "ok";
}

export function usagePercent(count: number): number {
  return Math.min(100, Math.round((count / AI_MONTHLY_LIMIT) * 100));
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test:run -- src/lib/ai/usage.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/ai/usage.ts src/lib/ai/usage.test.ts
git commit -m "feat(ai): add AI monthly-usage threshold logic"
```

---

## Task 2: Storage path builder (pure)

**Files:**
- Create: `src/lib/storage/paths.ts`
- Test: `src/lib/storage/paths.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/storage/paths.test.ts
import { describe, expect, it } from "vitest";
import { STORAGE_BUCKETS, buildStoragePath } from "./paths";

describe("buildStoragePath", () => {
  const org = "11111111-1111-1111-1111-111111111111";
  const entity = "22222222-2222-2222-2222-222222222222";

  it("puts organization id first so RLS (foldername[1]) matches", () => {
    const path = buildStoragePath(org, entity, "photo.jpg");
    expect(path).toBe(`${org}/${entity}/photo.jpg`);
    expect(path.split("/")[0]).toBe(org);
  });

  it("sanitizes unsafe characters but keeps the extension", () => {
    expect(buildStoragePath(org, entity, "Schaden Bild (1).png")).toBe(
      `${org}/${entity}/Schaden_Bild__1_.png`,
    );
  });
});

describe("STORAGE_BUCKETS", () => {
  it("exposes the four private buckets", () => {
    expect(Object.values(STORAGE_BUCKETS)).toEqual([
      "vehicle-photos",
      "damage-photos",
      "documents",
      "invoices",
    ]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test:run -- src/lib/storage/paths.test.ts`
Expected: FAIL — `Failed to resolve import "./paths"`.

- [ ] **Step 3: Write minimal implementation**

```ts
// src/lib/storage/paths.ts
export const STORAGE_BUCKETS = {
  vehiclePhotos: "vehicle-photos",
  damagePhotos: "damage-photos",
  documents: "documents",
  invoices: "invoices",
} as const;

export type StorageBucket =
  (typeof STORAGE_BUCKETS)[keyof typeof STORAGE_BUCKETS];

// The organization id MUST be the first path segment: the storage.objects RLS
// policy authorizes on (storage.foldername(name))[1] == caller's org.
export function buildStoragePath(
  organizationId: string,
  entityId: string,
  filename: string,
): string {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "_");
  return `${organizationId}/${entityId}/${safeName}`;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test:run -- src/lib/storage/paths.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/storage/paths.ts src/lib/storage/paths.test.ts
git commit -m "feat(storage): add org-scoped storage path builder"
```

---

## Task 3: Audit event builder (pure)

**Files:**
- Create: `src/lib/audit/event.ts`
- Test: `src/lib/audit/event.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/audit/event.test.ts
import { describe, expect, it } from "vitest";
import { buildAuditEvent } from "./event";

describe("buildAuditEvent", () => {
  it("maps camelCase input to the snake_case audit_log row", () => {
    const row = buildAuditEvent({
      organizationId: "org-1",
      actorId: "user-1",
      entityType: "vehicle",
      entityId: "veh-1",
      action: "archived",
      payload: { reason: "out of service" },
    });
    expect(row).toEqual({
      organization_id: "org-1",
      actor_id: "user-1",
      entity_type: "vehicle",
      entity_id: "veh-1",
      action: "archived",
      payload: { reason: "out of service" },
    });
  });

  it("defaults entity_id to null and payload to {}", () => {
    const row = buildAuditEvent({
      organizationId: "org-1",
      actorId: "user-1",
      entityType: "organization",
      action: "created",
    });
    expect(row.entity_id).toBeNull();
    expect(row.payload).toEqual({});
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test:run -- src/lib/audit/event.test.ts`
Expected: FAIL — `Failed to resolve import "./event"`.

- [ ] **Step 3: Write minimal implementation**

```ts
// src/lib/audit/event.ts
export interface AuditEventInput {
  organizationId: string;
  actorId: string;
  entityType: string;
  entityId?: string | null;
  action: string;
  payload?: Record<string, unknown>;
}

export interface AuditEventRow {
  organization_id: string;
  actor_id: string;
  entity_type: string;
  entity_id: string | null;
  action: string;
  payload: Record<string, unknown>;
}

export function buildAuditEvent(input: AuditEventInput): AuditEventRow {
  return {
    organization_id: input.organizationId,
    actor_id: input.actorId,
    entity_type: input.entityType,
    entity_id: input.entityId ?? null,
    action: input.action,
    payload: input.payload ?? {},
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test:run -- src/lib/audit/event.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/audit/event.ts src/lib/audit/event.test.ts
git commit -m "feat(audit): add audit event row builder"
```

---

## Task 4: Migration — `audit_log` table (append-only, RLS)

**Files:**
- Create: `supabase/migrations/20260614120000_007_audit_log.sql`

- [ ] **Step 1: Write the migration**

```sql
-- supabase/migrations/20260614120000_007_audit_log.sql
create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  entity_type text not null,
  entity_id uuid,
  action text not null,
  actor_id uuid references auth.users (id) on delete set null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index audit_log_org_entity_idx
  on public.audit_log (organization_id, entity_type, entity_id);
create index audit_log_org_created_idx
  on public.audit_log (organization_id, created_at desc);

alter table public.audit_log enable row level security;

-- Read: any active member of the organization (compliance trail).
create policy "members can read audit log"
  on public.audit_log for select
  to authenticated
  using (public.current_user_is_active_member(organization_id));

-- Append: active members, only as themselves. No update/delete policies exist,
-- so RLS denies them by default => the table is append-only for app users.
create policy "members can append audit log"
  on public.audit_log for insert
  to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and actor_id = auth.uid()
  );
```

- [ ] **Step 2: Apply migrations and verify they run cleanly**

Run: `npm run db:reset`
Expected: output lists `Applying migration 20260614120000_007_audit_log.sql...` with no error, ends `Finished supabase db reset`.

- [ ] **Step 3: Verify the table exists and is append-only**

Run:
```bash
docker exec supabase_db_kepwise psql -U postgres -d postgres -c "\d+ public.audit_log" -c "select polcmd from pg_policy join pg_class on pg_class.oid = pg_policy.polrelid where relname = 'audit_log' order by polcmd;"
```
Expected: table description prints all columns; policy commands show only `r` (select) and `a` (insert) — **no `w` (update) or `d` (delete)**, confirming append-only.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/20260614120000_007_audit_log.sql
git commit -m "feat(db): add append-only audit_log with org-scoped RLS"
```

---

## Task 5: Migration — storage buckets + policies

**Files:**
- Create: `supabase/migrations/20260614120100_008_storage_buckets.sql`

- [ ] **Step 1: Write the migration**

```sql
-- supabase/migrations/20260614120100_008_storage_buckets.sql
insert into storage.buckets (id, name, public)
values
  ('vehicle-photos', 'vehicle-photos', false),
  ('damage-photos', 'damage-photos', false),
  ('documents', 'documents', false),
  ('invoices', 'invoices', false)
on conflict (id) do nothing;

-- Files are stored as "<organization_id>/<entity_id>/<filename>".
-- Authorize on the first path segment == caller's active organization.
create policy "org members read their files"
  on storage.objects for select
  to authenticated
  using (
    bucket_id in ('vehicle-photos', 'damage-photos', 'documents', 'invoices')
    and public.current_user_is_active_member(
      ((storage.foldername(name))[1])::uuid
    )
  );

create policy "org members upload their files"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id in ('vehicle-photos', 'damage-photos', 'documents', 'invoices')
    and public.current_user_is_active_member(
      ((storage.foldername(name))[1])::uuid
    )
  );

-- Deletion is an admin action (GDPR cleanup is handled separately later).
create policy "org admins delete their files"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id in ('vehicle-photos', 'damage-photos', 'documents', 'invoices')
    and public.current_user_is_org_admin(
      ((storage.foldername(name))[1])::uuid
    )
  );
```

- [ ] **Step 2: Apply migrations and verify they run cleanly**

Run: `npm run db:reset`
Expected: `Applying migration 20260614120100_008_storage_buckets.sql...` with no error.

- [ ] **Step 3: Verify buckets exist**

Run:
```bash
docker exec supabase_db_kepwise psql -U postgres -d postgres -c "select id, public from storage.buckets order by id;"
```
Expected: four rows — `damage-photos`, `documents`, `invoices`, `vehicle-photos`, all `public = f`.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/20260614120100_008_storage_buckets.sql
git commit -m "feat(db): add private storage buckets with org-path RLS"
```

---

## Task 6: Migration — `ai_usage` skeleton

**Files:**
- Create: `supabase/migrations/20260614120200_009_ai_usage.sql`

- [ ] **Step 1: Write the migration**

```sql
-- supabase/migrations/20260614120200_009_ai_usage.sql
create table public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  period_month date not null, -- first day of the month, e.g. 2026-06-01
  conversation_count integer not null default 0 check (conversation_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, period_month)
);

create trigger ai_usage_set_updated_at
  before update on public.ai_usage
  for each row execute function public.set_updated_at();

alter table public.ai_usage enable row level security;

create policy "members can read ai usage"
  on public.ai_usage for select
  to authenticated
  using (public.current_user_is_active_member(organization_id));

create policy "admins can manage ai usage"
  on public.ai_usage for all
  to authenticated
  using (public.current_user_is_org_admin(organization_id))
  with check (public.current_user_is_org_admin(organization_id));
```

- [ ] **Step 2: Apply migrations and verify they run cleanly**

Run: `npm run db:reset`
Expected: `Applying migration 20260614120200_009_ai_usage.sql...` with no error, then `npm run seed` still works:
Run: `npm run seed`
Expected: ends `Pilot seed complete.`

- [ ] **Step 3: Verify the table exists**

Run:
```bash
docker exec supabase_db_kepwise psql -U postgres -d postgres -c "\d public.ai_usage"
```
Expected: columns `organization_id`, `period_month`, `conversation_count`, unique constraint on `(organization_id, period_month)`.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/20260614120200_009_ai_usage.sql
git commit -m "feat(db): add ai_usage skeleton table"
```

---

## Task 7: Database types for new tables

**Files:**
- Modify: `src/types/database.ts` (append after the `Notification` interface, ~line 149)

- [ ] **Step 1: Add the interfaces**

```ts
export interface AuditLog {
  id: string;
  organization_id: string;
  entity_type: string;
  entity_id: string | null;
  action: string;
  actor_id: string | null;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface AiUsage {
  id: string;
  organization_id: string;
  period_month: string;
  conversation_count: number;
  created_at: string;
  updated_at: string;
}
```

- [ ] **Step 2: Verify it typechecks**

Run: `npx tsc --noEmit`
Expected: no output, exit 0.

- [ ] **Step 3: Commit**

```bash
git add src/types/database.ts
git commit -m "feat(types): add AuditLog and AiUsage row types"
```

---

## Task 8: Server helpers (audit / storage / usage)

**Files:**
- Create: `src/lib/audit/log.ts`
- Create: `src/lib/storage/client.ts`
- Create: `src/lib/ai/usage-server.ts`

These are server-only modules (they import `@/lib/supabase/server`) consumed by future server actions. They are verified by typecheck here; behavioural tests come with the first module that uses them.

- [ ] **Step 1: Write `src/lib/audit/log.ts`**

```ts
// src/lib/audit/log.ts
import { createClient } from "@/lib/supabase/server";
import { buildAuditEvent, type AuditEventInput } from "./event";

export async function recordAuditEvent(input: AuditEventInput): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase
    .from("audit_log")
    .insert(buildAuditEvent(input));
  if (error) {
    throw new Error(`audit_log insert failed: ${error.message}`);
  }
}
```

- [ ] **Step 2: Write `src/lib/storage/client.ts`**

```ts
// src/lib/storage/client.ts
import { createClient } from "@/lib/supabase/server";
import { buildStoragePath, type StorageBucket } from "./paths";

export async function uploadToBucket(
  bucket: StorageBucket,
  organizationId: string,
  entityId: string,
  file: File,
): Promise<string> {
  const supabase = await createClient();
  const path = buildStoragePath(organizationId, entityId, file.name);
  const { error } = await supabase.storage
    .from(bucket)
    .upload(path, file, { upsert: false });
  if (error) {
    throw new Error(`storage upload failed: ${error.message}`);
  }
  return path;
}

export async function getSignedUrl(
  bucket: StorageBucket,
  path: string,
  expiresInSeconds = 3600,
): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(path, expiresInSeconds);
  if (error || !data) {
    throw new Error(`signed url failed: ${error?.message ?? "no data"}`);
  }
  return data.signedUrl;
}
```

- [ ] **Step 3: Write `src/lib/ai/usage-server.ts`**

```ts
// src/lib/ai/usage-server.ts
import { createClient } from "@/lib/supabase/server";
import { usageStatus, type UsageStatus } from "./usage";

function currentPeriodMonth(): string {
  return `${new Date().toISOString().slice(0, 7)}-01`; // e.g. "2026-06-01"
}

export async function getUsageStatus(
  organizationId: string,
): Promise<{ count: number; status: UsageStatus }> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("ai_usage")
    .select("conversation_count")
    .eq("organization_id", organizationId)
    .eq("period_month", currentPeriodMonth())
    .maybeSingle();

  const count = data?.conversation_count ?? 0;
  return { count, status: usageStatus(count) };
}
```

- [ ] **Step 4: Verify it typechecks**

Run: `npx tsc --noEmit`
Expected: no output, exit 0.

- [ ] **Step 5: Commit**

```bash
git add src/lib/audit/log.ts src/lib/storage/client.ts src/lib/ai/usage-server.ts
git commit -m "feat: add server helpers for audit, storage and ai usage"
```

---

## Task 9: Full-stack verification

- [ ] **Step 1: Clean rebuild of the database**

Run: `npm run db:reset && npm run seed`
Expected: all migrations `007`–`009` apply; `Pilot seed complete.`

- [ ] **Step 2: Run the whole unit suite**

Run: `npm run test:run`
Expected: all test files pass (health + usage + paths + event), 0 failures.

- [ ] **Step 3: Typecheck the project**

Run: `npx tsc --noEmit`
Expected: no output, exit 0.

- [ ] **Step 4: Final commit**

```bash
git add -A
git commit -m "chore(t0): verify foundation hardening green" --allow-empty
```

---

## Self-Review

**Spec coverage (T0 scope from `docs/ROADMAP.md`):**
- Audit / append-only history → Tasks 3, 4, 8 (generic `audit_log` + builder + writer). Typed per-entity tables intentionally deferred to their modules (hybrid decision).
- Storage buckets + RLS + signed URLs → Tasks 2, 5, 8.
- AI usage skeleton → Tasks 1, 6, 8.
- `004` gap / no renumbering → documented in File Structure notes; migrations continue at `007`.
- `retention_until` → noted as deferred to T1 (lives on document tables that do not exist yet).

**Type consistency:** `AuditEventInput`/`AuditEventRow` (Task 3) match `recordAuditEvent` usage (Task 8). `StorageBucket` (Task 2) matches `uploadToBucket`/`getSignedUrl` params (Task 8). `UsageStatus` (Task 1) matches `getUsageStatus` return (Task 8). `AuditLog`/`AiUsage` row types (Task 7) mirror migration columns (Tasks 4, 6).

**Placeholders:** none — every code/SQL step is complete and runnable.
