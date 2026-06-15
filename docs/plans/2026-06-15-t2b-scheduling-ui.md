# T2b — Scheduling (M7): UI — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Build the Vacation/Shifts UI (M7) on the T2a backend — a `/scheduling` page with a month absence calendar (green/yellow/red), a "who's absent this/next week" panel, and leave management (add / approve / delete) — so Petru can instantly answer "how many people are out next week".

**Architecture:** Server-component page reads `leaves` + `sick_leaves` + `employees`, unions them into `AbsencePeriod[]`, and feeds the tested helpers (`countAbsentOnDate`, `dayAbsenceStatus`, `absentEmployeesInRange`) to color a month grid and compute weekly absence. Inline `"use server"` forms call the T2a `scheduling.ts` actions. Month/weekday names use `Intl` with the **explicit app locale** (hydration-safe, like the T2.8 number fix). A nav entry appears for users with scheduling access.

**Tech Stack:** Next.js 16 server components + server-action forms, Tailwind, the T2a absence helpers + actions, i18n (`t`/`tFormat`). Export to PDF/Excel is deferred to M10/Reports (needs SheetJS/react-pdf) — not required for the M7 DoD.

---

## File Structure

**New:**
- `src/app/(app)/scheduling/page.tsx` — the scheduling page (data + calendar + week panel + leave manager)
- `src/components/scheduling/month-absence-calendar.tsx` — month grid colored by absence
- `src/components/scheduling/leave-manager.tsx` — add-leave form + leaves list (approve/delete)

**Modified:**
- `src/lib/i18n/messages.ts` — scheduling UI keys (all 6 locales)
- `src/app/(app)/layout.tsx` — pass `canSchedule` to `AppShell`
- `src/components/layout/app-shell.tsx` — add the "Scheduling" nav entry when `canSchedule`

**Reuses:** `src/lib/scheduling/absence.ts` (helpers), `src/lib/actions/scheduling.ts` (addLeave/setLeaveStatus/deleteLeave), `Leave`/`SickLeave`/`Employee` types.

**Conventions:** i18n parity (all 6), `resolveLocale`, explicit-locale Intl/number formatting (no hydration mismatch). See `AGENTS.md`.

---

## Task 1: i18n keys + nav entry

**Files:**
- Modify: `src/lib/i18n/messages.ts`
- Modify: `src/app/(app)/layout.tsx`
- Modify: `src/components/layout/app-shell.tsx`

- [ ] **Step 1: Add these keys to ALL 6 locales** (parity test will enforce). `scheduling` already exists (nav/heading label) — do NOT re-add.

```
addLeave:       de "Urlaub erfassen" | ru "Добавить отпуск" | ro "Adaugă concediu" | en "Add leave" | tr "İzin ekle" | pl "Dodaj urlop"
leaveType:      de "Art" | ru "Тип" | ro "Tip" | en "Type" | tr "Tür" | pl "Typ"
vacation:       de "Urlaub" | ru "Отпуск" | ro "Concediu" | en "Vacation" | tr "İzin" | pl "Urlop"
unpaid:         de "Unbezahlt" | ru "Без оплаты" | ro "Neplătit" | en "Unpaid" | tr "Ücretsiz" | pl "Bezpłatny"
otherLeave:     de "Sonstiges" | ru "Другое" | ro "Altele" | en "Other" | tr "Diğer" | pl "Inne"
statusPlanned:  de "Geplant" | ru "План" | ro "Planificat" | en "Planned" | tr "Planlandı" | pl "Zaplanowany"
statusApproved: de "Genehmigt" | ru "Утверждён" | ro "Aprobat" | en "Approved" | tr "Onaylandı" | pl "Zatwierdzony"
approve:        de "Genehmigen" | ru "Утвердить" | ro "Aprobă" | en "Approve" | tr "Onayla" | pl "Zatwierdź"
leaveFrom:      de "Von" | ru "С" | ro "De la" | en "From" | tr "Başlangıç" | pl "Od"
leaveUntil:     de "Bis" | ru "По" | ro "Până la" | en "Until" | tr "Bitiş" | pl "Do"
noLeaves:       de "Keine Einträge" | ru "Нет записей" | ro "Nicio înregistrare" | en "No entries" | tr "Kayıt yok" | pl "Brak wpisów"
thisWeek:       de "Diese Woche" | ru "Эта неделя" | ro "Săptămâna aceasta" | en "This week" | tr "Bu hafta" | pl "Ten tydzień"
nextWeek:       de "Nächste Woche" | ru "Следующая неделя" | ro "Săptămâna viitoare" | en "Next week" | tr "Gelecek hafta" | pl "Następny tydzień"
absentCount:    de "{n} abwesend" | ru "отсутствуют: {n}" | ro "{n} absenți" | en "{n} absent" | tr "{n} kişi yok" | pl "nieobecni: {n}"
nobodyAbsent:   de "Niemand abwesend" | ru "Никто не отсутствует" | ro "Nimeni absent" | en "Nobody absent" | tr "Kimse yok değil" | pl "Nikt nieobecny"
```

- [ ] **Step 2: Parity + tsc**

Run: `npm run test:run -- src/lib/i18n/messages.test.ts` → PASS (parity holds).
Run: `npx tsc --noEmit` → 0.

- [ ] **Step 3: `layout.tsx` — pass `canSchedule`**

Add `hasModuleAccess` to the session import:
```ts
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
```
Compute and pass it:
```ts
  const canSchedule = isAdmin(session) || hasModuleAccess(session, "scheduling");
```
```tsx
      <AppShell unreadCount={unreadCount} isAdmin={isAdmin(session)} canSchedule={canSchedule}>
```

- [ ] **Step 4: `app-shell.tsx` — add the nav entry**

Add `canSchedule` to the props type/destructure (default false), and add a nav item:
```tsx
export function AppShell({
  children,
  unreadCount = 0,
  isAdmin = false,
  canSchedule = false,
}: {
  children: React.ReactNode;
  unreadCount?: number;
  isAdmin?: boolean;
  canSchedule?: boolean;
}) {
```
In the `nav` array, insert the scheduling link after employees:
```tsx
  const nav = [
    { href: "/fleet", label: t("fleet") },
    { href: "/employees", label: t("employees") },
    ...(canSchedule ? [{ href: "/scheduling", label: t("scheduling") }] : []),
    ...(isAdmin ? [{ href: "/settings/team", label: t("team") }] : []),
  ];
```

- [ ] **Step 5: tsc + commit**

Run: `npx tsc --noEmit` → 0.
```bash
git add src/lib/i18n/messages.ts "src/app/(app)/layout.tsx" src/components/layout/app-shell.tsx
git commit -m "feat(scheduling): add scheduling i18n keys + nav entry

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 2: Month absence calendar + week panel + page shell

**Files:**
- Create: `src/components/scheduling/month-absence-calendar.tsx`
- Create: `src/app/(app)/scheduling/page.tsx`

- [ ] **Step 1: Create the calendar component**

```tsx
// src/components/scheduling/month-absence-calendar.tsx
import {
  type AbsencePeriod,
  countAbsentOnDate,
  dayAbsenceStatus,
} from "@/lib/scheduling/absence";
import type { Locale } from "@/lib/i18n/messages";

const STATUS_CELL: Record<"green" | "yellow" | "red", string> = {
  green: "bg-emerald-50 text-emerald-700",
  yellow: "bg-amber-100 text-amber-800",
  red: "bg-red-100 text-red-800",
};

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function MonthAbsenceCalendar({
  year,
  month, // 0-based
  absences,
  locale,
}: {
  year: number;
  month: number;
  absences: AbsencePeriod[];
  locale: Locale;
}) {
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  // Monday-first leading blank count.
  const firstDow = new Date(Date.UTC(year, month, 1)).getUTCDay(); // 0=Sun..6=Sat
  const leading = (firstDow + 6) % 7;

  const monthLabel = new Date(Date.UTC(year, month, 1)).toLocaleDateString(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

  // Localized Monday-first weekday short names (deterministic via explicit locale).
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    new Date(Date.UTC(2024, 0, 1 + i)) // 2024-01-01 is a Monday
      .toLocaleDateString(locale, { weekday: "short", timeZone: "UTC" }),
  );

  const cells: ({ day: number; iso: string; count: number } | null)[] = [];
  for (let i = 0; i < leading; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${year}-${pad(month + 1)}-${pad(d)}`;
    cells.push({ day: d, iso, count: countAbsentOnDate(absences, iso) });
  }

  return (
    <section className="rounded-2xl bg-white p-4 shadow-sm">
      <p className="mb-3 text-sm font-semibold capitalize">{monthLabel}</p>
      <div className="grid grid-cols-7 gap-1 text-center text-xs">
        {weekdays.map((w) => (
          <div key={w} className="py-1 font-medium text-slate-400">
            {w}
          </div>
        ))}
        {cells.map((c, i) =>
          c === null ? (
            <div key={`b${i}`} />
          ) : (
            <div
              key={c.iso}
              className={`flex min-h-9 flex-col items-center justify-center rounded-lg ${
                c.count === 0
                  ? "bg-slate-50 text-slate-600"
                  : STATUS_CELL[dayAbsenceStatus(c.count)]
              }`}
            >
              <span>{c.day}</span>
              {c.count > 0 && <span className="text-[10px]">{c.count}</span>}
            </div>
          ),
        )}
      </div>
    </section>
  );
}
```

- [ ] **Step 2: Create the page (calendar + week panel; leave-manager added in Task 3)**

```tsx
// src/app/(app)/scheduling/page.tsx
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import {
  type AbsencePeriod,
  absentEmployeesInRange,
} from "@/lib/scheduling/absence";
import { MonthAbsenceCalendar } from "@/components/scheduling/month-absence-calendar";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import type { Employee, Leave, SickLeave } from "@/types/database";

function pad(n: number): string {
  return String(n).padStart(2, "0");
}
function iso(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
function addDays(d: Date, n: number): Date {
  return new Date(d.getTime() + n * 86400000);
}

export default async function SchedulingPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "scheduling")) {
    redirect("/fleet");
  }

  const supabase = await createClient();
  const orgId = session.organization.id;

  const [{ data: employees }, { data: leaves }, { data: sick }] = await Promise.all([
    supabase.from("employees").select("*").eq("organization_id", orgId).order("full_name"),
    supabase.from("leaves").select("*").eq("organization_id", orgId),
    supabase.from("sick_leaves").select("*").eq("organization_id", orgId),
  ]);

  const locale = resolveLocale(session.profile?.locale);

  const empList = (employees as Employee[] | null) ?? [];
  const nameById = new Map(empList.map((e) => [e.id, e.full_name]));

  const absences: AbsencePeriod[] = [
    ...((leaves as Leave[] | null) ?? []).map((l) => ({
      employee_id: l.employee_id,
      starts_on: l.starts_on,
      ends_on: l.ends_on,
    })),
    ...((sick as SickLeave[] | null) ?? []).map((s) => ({
      employee_id: s.employee_id,
      starts_on: s.starts_on,
      ends_on: s.ends_on,
    })),
  ];

  const today = new Date();
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();

  function weekNames(from: Date): string[] {
    const ids = absentEmployeesInRange(absences, iso(from), iso(addDays(from, 6)));
    return [...ids].map((id) => nameById.get(id) ?? id);
  }
  const thisWeekNames = weekNames(today);
  const nextWeekNames = weekNames(addDays(today, 7));

  function weekBlock(titleKey: string, names: string[]) {
    return (
      <div className="flex-1 rounded-2xl bg-white p-4 shadow-sm">
        <p className="text-sm font-semibold">{t(locale, titleKey)}</p>
        <p className="mt-1 text-xs text-slate-500">
          {names.length === 0
            ? t(locale, "nobodyAbsent")
            : tFormat(locale, "absentCount", { n: names.length })}
        </p>
        {names.length > 0 && (
          <ul className="mt-2 space-y-0.5 text-sm">
            {names.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t(locale, "scheduling")}</h1>
      <div className="flex gap-3">
        {weekBlock("thisWeek", thisWeekNames)}
        {weekBlock("nextWeek", nextWeekNames)}
      </div>
      <MonthAbsenceCalendar year={y} month={m} absences={absences} locale={locale} />
    </div>
  );
}
```

- [ ] **Step 3: tsc + build**

Run: `npx tsc --noEmit && npm run build`
Expected: tsc 0; build shows the `/scheduling` route.

- [ ] **Step 4: Commit**

```bash
git add "src/components/scheduling/month-absence-calendar.tsx" "src/app/(app)/scheduling/page.tsx"
git commit -m "feat(scheduling): month absence calendar + weekly absence panel

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 3: Leave manager (add / approve / delete)

**Files:**
- Create: `src/components/scheduling/leave-manager.tsx`
- Modify: `src/app/(app)/scheduling/page.tsx` (mount it, pass data)

- [ ] **Step 1: Create the leave-manager component (server component with inline actions)**

```tsx
// src/components/scheduling/leave-manager.tsx
import { addLeave, deleteLeave, setLeaveStatus } from "@/lib/actions/scheduling";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { t, type Locale } from "@/lib/i18n/messages";
import type { Employee, Leave, LeaveType } from "@/types/database";

const TYPE_KEY: Record<LeaveType, string> = {
  vacation: "vacation",
  unpaid: "unpaid",
  other: "otherLeave",
};

export function LeaveManager({
  employees,
  leaves,
  locale,
}: {
  employees: Employee[];
  leaves: Leave[];
  locale: Locale;
}) {
  const nameById = new Map(employees.map((e) => [e.id, e.full_name]));

  async function add(formData: FormData) {
    "use server";
    await addLeave({
      employee_id: String(formData.get("employee_id")),
      leave_type: String(formData.get("leave_type")) as LeaveType,
      starts_on: String(formData.get("starts_on")),
      ends_on: String(formData.get("ends_on")),
      status: "approved",
    });
  }

  return (
    <section className="rounded-2xl bg-white p-4 shadow-sm">
      <p className="mb-3 text-sm font-semibold">{t(locale, "scheduling")}</p>

      <ul className="mb-4 space-y-2">
        {leaves.length === 0 && <li className="text-sm text-slate-400">{t(locale, "noLeaves")}</li>}
        {leaves.map((l) => (
          <li
            key={l.id}
            className="flex items-center justify-between rounded-xl border border-slate-200 p-3 text-sm"
          >
            <div>
              <p className="font-medium">{nameById.get(l.employee_id) ?? l.employee_id}</p>
              <p className="text-xs text-slate-500">
                {t(locale, TYPE_KEY[l.leave_type])} · {l.starts_on} – {l.ends_on} ·{" "}
                {t(locale, l.status === "approved" ? "statusApproved" : "statusPlanned")}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {l.status !== "approved" && (
                <form
                  action={async () => {
                    "use server";
                    await setLeaveStatus({ id: l.id, status: "approved" });
                  }}
                >
                  <button type="submit" className="text-xs text-blue-600 hover:underline">
                    {t(locale, "approve")}
                  </button>
                </form>
              )}
              <form
                action={async () => {
                  "use server";
                  await deleteLeave({ id: l.id });
                }}
              >
                <button
                  type="submit"
                  className="text-xs text-slate-400 hover:text-red-600"
                  aria-label={t(locale, "delete")}
                >
                  ✕
                </button>
              </form>
            </div>
          </li>
        ))}
      </ul>

      <form action={add} className="space-y-3 border-t border-slate-100 pt-3">
        <p className="text-xs font-semibold text-slate-500">{t(locale, "addLeave")}</p>
        <div>
          <Label htmlFor="employee_id">{t(locale, "name")}</Label>
          <Select id="employee_id" name="employee_id" required>
            {employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.full_name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="leave_type">{t(locale, "leaveType")}</Label>
          <Select id="leave_type" name="leave_type" defaultValue="vacation">
            <option value="vacation">{t(locale, "vacation")}</option>
            <option value="unpaid">{t(locale, "unpaid")}</option>
            <option value="other">{t(locale, "otherLeave")}</option>
          </Select>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor="starts_on">{t(locale, "leaveFrom")}</Label>
            <Input id="starts_on" name="starts_on" type="date" required />
          </div>
          <div>
            <Label htmlFor="ends_on">{t(locale, "leaveUntil")}</Label>
            <Input id="ends_on" name="ends_on" type="date" required />
          </div>
        </div>
        <Button type="submit" className="w-full">
          {t(locale, "save")}
        </Button>
      </form>
    </section>
  );
}
```

- [ ] **Step 2: Mount it on the page**

In `src/app/(app)/scheduling/page.tsx`:
- import it: `import { LeaveManager } from "@/components/scheduling/leave-manager";`
- import the `Leave` type if not already (it is imported).
- after the `<MonthAbsenceCalendar .../>` add:
```tsx
      <LeaveManager
        employees={empList}
        leaves={(leaves as Leave[]) ?? []}
        locale={locale}
      />
```

- [ ] **Step 3: tsc + build**

Run: `npx tsc --noEmit && npm run build`
Expected: tsc 0; build clean.

- [ ] **Step 4: Commit**

```bash
git add "src/components/scheduling/leave-manager.tsx" "src/app/(app)/scheduling/page.tsx"
git commit -m "feat(scheduling): leave manager (add/approve/delete) on the scheduling page

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 4: Verification (controller)

- [ ] `npm run db:reset && npm run seed` → migrations apply; seed adds 2 sample leaves + sick leaves.
- [ ] `npm run test:run` → all suites pass (parity included).
- [ ] `npx tsc --noEmit && npm run build` → clean; `/scheduling` route present.
- [ ] Drive (Playwright): log in; confirm a "Scheduling/Urlaub" nav entry appears; open `/scheduling`; confirm the month calendar renders with colored days where the seeded leaves/sick fall, and the "this week / next week" panel shows absent counts/names; add a leave via the form for an employee next week and confirm it appears in the list and recolors the calendar; approve/delete works. Switch language and confirm the page localizes. Screenshot. Confirm 0 console errors (watch for hydration — month/weekday names use explicit-locale Intl).
- [ ] Final commit: `git commit --allow-empty -m "chore(t2b): verify scheduling UI"`.

---

## Self-Review

**Spec coverage (M7 DoD):** "how many absent next week" → week panel via `absentEmployeesInRange` (Task 2); visual calendar green/yellow/red → `MonthAbsenceCalendar` using `dayAbsenceStatus`/`countAbsentOnDate` (Task 2); annual leave entry + approve → `LeaveManager` via `addLeave`/`setLeaveStatus`/`deleteLeave` (Task 3); nav entry for scheduling users (Task 1). Absence = leaves ∪ sick_leaves. **Deferred:** PDF/Excel export → M10/Reports (needs SheetJS/react-pdf); shift/coverage (driver→tour→date) → later sub-tranche; neither is required for the M7 DoD.

**Hydration safety:** month/weekday names use `toLocaleDateString(locale, …, {timeZone:'UTC'})` with the explicit app locale — deterministic server/client (same lesson as the T2.8 number fix). All dates handled as UTC `YYYY-MM-DD` strings, consistent with the absence helpers.

**Type consistency:** `AbsencePeriod` is satisfied by both `Leave` and `SickLeave` rows. `LeaveType`/`Leave`/`Employee` from `@/types/database`. Calendar `status` keys map to the three `dayAbsenceStatus` values.

**Placeholders:** none — complete code for all components/page; the "read & insert" steps (layout/app-shell nav, mounting LeaveManager) give exact target text.
