# T1b — Personnel (M6): UI — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Build the Personnel module UI on top of the T1a backend — an employee detail page (overview, onboarding checklist, documents, sick leaves, archive) and an upgraded employee list — so the team can actually use M6.

**Architecture:** Next.js 16 server components with inline `"use server"` form actions calling the T1a `personnel.ts` actions. Display logic reuses the tested pure helpers (`documentStatus`, `onboardingProgress`, `sickLeaveStats`). No client components needed — every interaction is a small server-action form (no client JS). Async server components are not unit-tested (Vitest limitation); verification is `tsc` + `next build` + a Playwright drive.

**Tech Stack:** Next.js 16 App Router, Supabase, Tailwind, existing UI kit (`Button`, `Input`, `Label`, `Select`, `Checkbox`), i18n `t(locale, key)`.

---

## File Structure

**New components:**
- `src/components/personnel/onboarding-checklist.tsx` — progress bar + 8 toggle forms
- `src/components/personnel/documents-section.tsx` — document list (status badges) + add/delete forms
- `src/components/personnel/sick-leave-section.tsx` — stats + leave list + add/end forms

**New page:**
- `src/app/(app)/employees/[id]/page.tsx` — employee detail (header, employment type, sections, archive/restore)

**Modified:**
- `src/lib/i18n/messages.ts` — add personnel UI keys (de + ru)
- `src/app/(app)/employees/page.tsx` — link rows to detail, show onboarding % + expiring-doc dot, split archived

**Reuses (already exist):** `personnel.ts` actions, `src/lib/personnel/*` helpers, `src/types/database.ts` types.

**Conventions:** server components, inline `"use server"` actions, `t(locale, key)`, mobile-first Tailwind. Locale = `session.profile?.locale === "ru" ? "ru" : "de"`.

---

## Task 1: i18n keys for personnel UI

**Files:**
- Modify: `src/lib/i18n/messages.ts`

- [ ] **Step 1: Add the keys to BOTH the `de` and `ru` objects**

Add these key/value pairs inside the `de` object (before its closing `},`):

```ts
    documents: "Dokumente",
    onboarding: "Einarbeitung",
    sickLeaves: "Krankmeldungen",
    addDocument: "Dokument hinzufügen",
    documentType: "Dokumenttyp",
    provider: "Anbieter",
    docNumber: "Nummer",
    issuedOn: "Ausgestellt am",
    expiresOn: "Gültig bis",
    noExpiry: "Unbefristet",
    docExpired: "Abgelaufen",
    docExpiring: "Läuft bald ab",
    docValid: "Gültig",
    delete: "Löschen",
    employmentType: "Beschäftigung",
    fullTime: "Vollzeit",
    partTime: "Teilzeit",
    miniJob: "Minijob",
    unknownType: "Unbekannt",
    contractDoc: "Vertrag",
    ausweisDoc: "Ausweis",
    licenseDoc: "Führerschein",
    otherDoc: "Sonstige",
    addSickLeave: "Krankmeldung erfassen",
    endSickLeave: "Beenden",
    sickFrom: "Krank seit",
    sickUntil: "bis",
    ongoing: "laufend",
    currentlyOff: "Aktuell krank",
    note: "Notiz",
    archiveEmployee: "Archivieren",
    restoreEmployee: "Wiederherstellen",
    archivedLabel: "Archiviert",
    showArchived: "Archivierte anzeigen",
    back: "Zurück",
    obContract: "Vertrag",
    obId: "Ausweis",
    obClothing: "Kleidung",
    obScanner: "Scanner",
    obTraining: "Schulung",
    obVehicle: "Fahrzeug",
    obCard: "Tankkarte",
    obTour: "Tour",
```

Add the matching pairs inside the `ru` object (before its closing `},`):

```ts
    documents: "Документы",
    onboarding: "Онбординг",
    sickLeaves: "Больничные",
    addDocument: "Добавить документ",
    documentType: "Тип документа",
    provider: "Провайдер",
    docNumber: "Номер",
    issuedOn: "Выдан",
    expiresOn: "Действует до",
    noExpiry: "Бессрочно",
    docExpired: "Истёк",
    docExpiring: "Скоро истекает",
    docValid: "Действителен",
    delete: "Удалить",
    employmentType: "Занятость",
    fullTime: "Полная",
    partTime: "Частичная",
    miniJob: "Мини-джоб",
    unknownType: "Не указано",
    contractDoc: "Контракт",
    ausweisDoc: "Удостоверение",
    licenseDoc: "Права",
    otherDoc: "Прочее",
    addSickLeave: "Внести больничный",
    endSickLeave: "Закрыть",
    sickFrom: "Болеет с",
    sickUntil: "по",
    ongoing: "продолжается",
    currentlyOff: "Сейчас на больничном",
    note: "Заметка",
    archiveEmployee: "В архив",
    restoreEmployee: "Восстановить",
    archivedLabel: "В архиве",
    showArchived: "Показать архив",
    back: "Назад",
    obContract: "Контракт",
    obId: "Удостоверение",
    obClothing: "Одежда",
    obScanner: "Сканер",
    obTraining: "Обучение",
    obVehicle: "Авто",
    obCard: "Топл. карта",
    obTour: "Тур",
```

- [ ] **Step 2: Verify typecheck**

Run: `npx tsc --noEmit`
Expected: exit 0.

- [ ] **Step 3: Commit**

```bash
git add src/lib/i18n/messages.ts
git commit -m "feat(i18n): add personnel UI strings (de, ru)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 2: Onboarding checklist component

**Files:**
- Create: `src/components/personnel/onboarding-checklist.tsx`

- [ ] **Step 1: Write the component**

```tsx
// src/components/personnel/onboarding-checklist.tsx
import { setOnboardingItem } from "@/lib/actions/personnel";
import { ONBOARDING_ITEMS, onboardingProgress } from "@/lib/personnel/onboarding";
import { t, type Locale } from "@/lib/i18n/messages";

const ITEM_LABEL_KEY: Record<string, string> = {
  contract: "obContract",
  id: "obId",
  clothing: "obClothing",
  scanner: "obScanner",
  training: "obTraining",
  vehicle: "obVehicle",
  card: "obCard",
  tour: "obTour",
};

export function OnboardingChecklist({
  employeeId,
  onboarding,
  locale,
}: {
  employeeId: string;
  onboarding: Record<string, unknown>;
  locale: Locale;
}) {
  const progress = onboardingProgress(onboarding);

  return (
    <section className="rounded-2xl bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm font-semibold">{t(locale, "onboarding")}</p>
        <span className="text-xs text-slate-500">
          {progress.done}/{progress.total} · {progress.percent}%
        </span>
      </div>
      <div className="mb-3 h-2 rounded-full bg-slate-100">
        <div
          className="h-2 rounded-full bg-emerald-500 transition-all"
          style={{ width: `${progress.percent}%` }}
        />
      </div>
      <ul className="space-y-1">
        {ONBOARDING_ITEMS.map((item) => {
          const done = Boolean(onboarding[item]);
          return (
            <li key={item}>
              <form
                action={async () => {
                  "use server";
                  await setOnboardingItem({
                    employee_id: employeeId,
                    item,
                    done: !done,
                  });
                }}
              >
                <button
                  type="submit"
                  className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left text-sm hover:bg-slate-50"
                >
                  <span
                    className={`flex size-5 items-center justify-center rounded-full border text-xs ${
                      done
                        ? "border-emerald-500 bg-emerald-500 text-white"
                        : "border-slate-300 text-transparent"
                    }`}
                  >
                    ✓
                  </span>
                  <span className={done ? "text-slate-900" : "text-slate-500"}>
                    {t(locale, ITEM_LABEL_KEY[item])}
                  </span>
                </button>
              </form>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
```

- [ ] **Step 2: Verify typecheck**

Run: `npx tsc --noEmit`
Expected: exit 0. (Component is not yet imported anywhere; that's fine — tsc still checks it.)

- [ ] **Step 3: Commit**

```bash
git add src/components/personnel/onboarding-checklist.tsx
git commit -m "feat(personnel): add onboarding checklist component

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 3: Documents section component

**Files:**
- Create: `src/components/personnel/documents-section.tsx`

- [ ] **Step 1: Write the component**

```tsx
// src/components/personnel/documents-section.tsx
import { addEmployeeDocument, deleteEmployeeDocument } from "@/lib/actions/personnel";
import { documentStatus, type DocumentStatus } from "@/lib/personnel/documents";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { t, type Locale } from "@/lib/i18n/messages";
import type { DocumentType, EmployeeDocument } from "@/types/database";

const STATUS_KEY: Record<DocumentStatus, string> = {
  ok: "docValid",
  expiring: "docExpiring",
  expired: "docExpired",
  no_expiry: "noExpiry",
};

const DOC_TYPE_KEY: Record<DocumentType, string> = {
  contract: "contractDoc",
  ausweis: "ausweisDoc",
  drivers_license: "licenseDoc",
  other: "otherDoc",
};

const STATUS_BADGE: Record<DocumentStatus, string> = {
  ok: "bg-emerald-100 text-emerald-700",
  expiring: "bg-amber-100 text-amber-700",
  expired: "bg-red-100 text-red-700",
  no_expiry: "bg-slate-100 text-slate-600",
};

export function DocumentsSection({
  employeeId,
  documents,
  today,
  locale,
}: {
  employeeId: string;
  documents: EmployeeDocument[];
  today: string;
  locale: Locale;
}) {
  async function addDoc(formData: FormData) {
    "use server";
    await addEmployeeDocument({
      employee_id: employeeId,
      doc_type: String(formData.get("doc_type")) as DocumentType,
      provider: String(formData.get("provider") ?? "") || null,
      number: String(formData.get("number") ?? "") || null,
      issued_on: String(formData.get("issued_on") ?? "") || null,
      expires_on: String(formData.get("expires_on") ?? "") || null,
    });
  }

  return (
    <section className="rounded-2xl bg-white p-4 shadow-sm">
      <p className="mb-3 text-sm font-semibold">{t(locale, "documents")}</p>

      <ul className="mb-4 space-y-2">
        {documents.length === 0 && (
          <li className="text-sm text-slate-400">—</li>
        )}
        {documents.map((doc) => {
          const status = documentStatus(doc.expires_on, today);
          return (
            <li
              key={doc.id}
              className="flex items-center justify-between rounded-xl border border-slate-200 p-3 text-sm"
            >
              <div>
                <p className="font-medium">
                  {t(locale, DOC_TYPE_KEY[doc.doc_type])}
                  {doc.provider ? ` · ${doc.provider}` : ""}
                </p>
                <p className="text-xs text-slate-500">
                  {doc.expires_on ?? t(locale, "noExpiry")}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`rounded-full px-2 py-0.5 text-xs ${STATUS_BADGE[status]}`}
                >
                  {t(locale, STATUS_KEY[status])}
                </span>
                <form
                  action={async () => {
                    "use server";
                    await deleteEmployeeDocument({ id: doc.id, employee_id: employeeId });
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
          );
        })}
      </ul>

      <form action={addDoc} className="space-y-3 border-t border-slate-100 pt-3">
        <p className="text-xs font-semibold text-slate-500">
          {t(locale, "addDocument")}
        </p>
        <div>
          <Label htmlFor="doc_type">{t(locale, "documentType")}</Label>
          <Select id="doc_type" name="doc_type" defaultValue="ausweis">
            <option value="contract">{t(locale, "contractDoc")}</option>
            <option value="ausweis">{t(locale, "ausweisDoc")}</option>
            <option value="drivers_license">{t(locale, "licenseDoc")}</option>
            <option value="other">{t(locale, "otherDoc")}</option>
          </Select>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor="provider">{t(locale, "provider")}</Label>
            <Input id="provider" name="provider" placeholder="GLS / DPD" />
          </div>
          <div>
            <Label htmlFor="number">{t(locale, "docNumber")}</Label>
            <Input id="number" name="number" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor="issued_on">{t(locale, "issuedOn")}</Label>
            <Input id="issued_on" name="issued_on" type="date" />
          </div>
          <div>
            <Label htmlFor="expires_on">{t(locale, "expiresOn")}</Label>
            <Input id="expires_on" name="expires_on" type="date" />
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

- [ ] **Step 2: Verify typecheck**

Run: `npx tsc --noEmit`
Expected: exit 0.

- [ ] **Step 3: Commit**

```bash
git add src/components/personnel/documents-section.tsx
git commit -m "feat(personnel): add documents section component

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 4: Sick-leave section component

**Files:**
- Create: `src/components/personnel/sick-leave-section.tsx`

- [ ] **Step 1: Write the component**

```tsx
// src/components/personnel/sick-leave-section.tsx
import { addSickLeave, endSickLeave } from "@/lib/actions/personnel";
import { sickLeaveStats } from "@/lib/personnel/sick-leave";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { t, type Locale } from "@/lib/i18n/messages";
import type { SickLeave } from "@/types/database";

export function SickLeaveSection({
  employeeId,
  leaves,
  today,
  locale,
}: {
  employeeId: string;
  leaves: SickLeave[];
  today: string;
  locale: Locale;
}) {
  const stats = sickLeaveStats(
    leaves.map((l) => ({ starts_on: l.starts_on, ends_on: l.ends_on })),
    today,
  );

  async function add(formData: FormData) {
    "use server";
    await addSickLeave({
      employee_id: employeeId,
      starts_on: String(formData.get("starts_on")),
      ends_on: String(formData.get("ends_on") ?? "") || null,
      note: String(formData.get("note") ?? ""),
    });
  }

  return (
    <section className="rounded-2xl bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm font-semibold">{t(locale, "sickLeaves")}</p>
        <span className="text-xs text-slate-500">
          {stats.episodes} · {stats.totalDays}d
          {stats.currentlyOff ? ` · ${t(locale, "currentlyOff")}` : ""}
        </span>
      </div>

      <ul className="mb-4 space-y-2">
        {leaves.length === 0 && <li className="text-sm text-slate-400">—</li>}
        {leaves.map((leave) => (
          <li
            key={leave.id}
            className="flex items-center justify-between rounded-xl border border-slate-200 p-3 text-sm"
          >
            <span>
              {t(locale, "sickFrom")} {leave.starts_on}{" "}
              {leave.ends_on
                ? `${t(locale, "sickUntil")} ${leave.ends_on}`
                : `(${t(locale, "ongoing")})`}
            </span>
            {!leave.ends_on && (
              <form
                action={async () => {
                  "use server";
                  await endSickLeave({
                    id: leave.id,
                    employee_id: employeeId,
                    ends_on: today,
                  });
                }}
              >
                <button
                  type="submit"
                  className="text-xs text-blue-600 hover:underline"
                >
                  {t(locale, "endSickLeave")}
                </button>
              </form>
            )}
          </li>
        ))}
      </ul>

      <form action={add} className="space-y-3 border-t border-slate-100 pt-3">
        <p className="text-xs font-semibold text-slate-500">
          {t(locale, "addSickLeave")}
        </p>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor="starts_on">{t(locale, "sickFrom")}</Label>
            <Input id="starts_on" name="starts_on" type="date" required />
          </div>
          <div>
            <Label htmlFor="ends_on">{t(locale, "sickUntil")}</Label>
            <Input id="ends_on" name="ends_on" type="date" />
          </div>
        </div>
        <div>
          <Label htmlFor="note">{t(locale, "note")}</Label>
          <Input id="note" name="note" />
        </div>
        <Button type="submit" className="w-full">
          {t(locale, "save")}
        </Button>
      </form>
    </section>
  );
}
```

- [ ] **Step 2: Verify typecheck**

Run: `npx tsc --noEmit`
Expected: exit 0.

- [ ] **Step 3: Commit**

```bash
git add src/components/personnel/sick-leave-section.tsx
git commit -m "feat(personnel): add sick-leave section component

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 5: Employee detail page

**Files:**
- Create: `src/app/(app)/employees/[id]/page.tsx`

- [ ] **Step 1: Write the page**

```tsx
// src/app/(app)/employees/[id]/page.tsx
import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { archiveEmployee, restoreEmployee, setEmploymentType } from "@/lib/actions/personnel";
import { OnboardingChecklist } from "@/components/personnel/onboarding-checklist";
import { DocumentsSection } from "@/components/personnel/documents-section";
import { SickLeaveSection } from "@/components/personnel/sick-leave-section";
import { Button } from "@/components/ui/button";
import { Label, Select } from "@/components/ui/input";
import { t, type Locale } from "@/lib/i18n/messages";
import type { Employee, EmployeeDocument, EmploymentType, SickLeave } from "@/types/database";

export default async function EmployeeDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");

  const canAccess =
    isAdmin(session) ||
    hasModuleAccess(session, "hr") ||
    hasModuleAccess(session, "fleet");
  if (!canAccess) redirect("/fleet");

  const supabase = await createClient();
  const orgId = session.organization.id;

  const [{ data: employee }, { data: documents }, { data: leaves }] = await Promise.all([
    supabase.from("employees").select("*").eq("id", id).eq("organization_id", orgId).single(),
    supabase
      .from("employee_documents")
      .select("*")
      .eq("employee_id", id)
      .eq("organization_id", orgId)
      .order("created_at"),
    supabase
      .from("sick_leaves")
      .select("*")
      .eq("employee_id", id)
      .eq("organization_id", orgId)
      .order("starts_on", { ascending: false }),
  ]);

  if (!employee) notFound();

  const e = employee as Employee;
  const locale = (session.profile?.locale === "ru" ? "ru" : "de") as Locale;
  const today = new Date().toISOString().slice(0, 10);

  async function updateType(formData: FormData) {
    "use server";
    await setEmploymentType({
      employee_id: id,
      employment_type: String(formData.get("employment_type")) as EmploymentType,
    });
  }

  return (
    <div className="space-y-4">
      <Link href="/employees" className="text-sm text-slate-500 hover:underline">
        ← {t(locale, "back")}
      </Link>

      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">{e.full_name}</h1>
          {e.employee_code && (
            <p className="text-sm text-slate-500">{e.employee_code}</p>
          )}
        </div>
        {e.archived_at && (
          <span className="rounded-full bg-slate-200 px-2 py-0.5 text-xs text-slate-600">
            {t(locale, "archivedLabel")}
          </span>
        )}
      </div>

      <section className="rounded-2xl bg-white p-4 shadow-sm">
        <form action={updateType} className="space-y-2">
          <Label htmlFor="employment_type">{t(locale, "employmentType")}</Label>
          <div className="flex gap-2">
            <Select
              id="employment_type"
              name="employment_type"
              defaultValue={e.employment_type}
              className="flex-1"
            >
              <option value="full_time">{t(locale, "fullTime")}</option>
              <option value="part_time">{t(locale, "partTime")}</option>
              <option value="mini_job">{t(locale, "miniJob")}</option>
              <option value="unknown">{t(locale, "unknownType")}</option>
            </Select>
            <Button type="submit" variant="secondary">
              {t(locale, "save")}
            </Button>
          </div>
        </form>
      </section>

      <OnboardingChecklist employeeId={id} onboarding={e.onboarding} locale={locale} />

      <DocumentsSection
        employeeId={id}
        documents={(documents as EmployeeDocument[]) ?? []}
        today={today}
        locale={locale}
      />

      <SickLeaveSection
        employeeId={id}
        leaves={(leaves as SickLeave[]) ?? []}
        today={today}
        locale={locale}
      />

      <section className="rounded-2xl bg-white p-4 shadow-sm">
        {e.archived_at ? (
          <form
            action={async () => {
              "use server";
              await restoreEmployee({ id });
            }}
          >
            <Button type="submit" variant="secondary" className="w-full">
              {t(locale, "restoreEmployee")}
            </Button>
          </form>
        ) : (
          <form
            action={async () => {
              "use server";
              await archiveEmployee({ id });
            }}
          >
            <Button type="submit" variant="danger" className="w-full">
              {t(locale, "archiveEmployee")}
            </Button>
          </form>
        )}
      </section>
    </div>
  );
}
```

- [ ] **Step 2: Verify typecheck**

Run: `npx tsc --noEmit`
Expected: exit 0.

- [ ] **Step 3: Commit**

```bash
git add "src/app/(app)/employees/[id]/page.tsx"
git commit -m "feat(personnel): add employee detail page

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 6: Upgrade the employee list page

**Files:**
- Modify: `src/app/(app)/employees/page.tsx`

- [ ] **Step 1: Replace the page with the upgraded version**

Replace the ENTIRE contents of `src/app/(app)/employees/page.tsx` with:

```tsx
// src/app/(app)/employees/page.tsx
import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { createEmployee } from "@/lib/actions/employees";
import { onboardingProgress } from "@/lib/personnel/onboarding";
import { documentStatus } from "@/lib/personnel/documents";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { t, type Locale } from "@/lib/i18n/messages";
import type { Employee, EmployeeDocument } from "@/types/database";

export default async function EmployeesPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");

  const canAccess =
    isAdmin(session) ||
    hasModuleAccess(session, "fleet") ||
    hasModuleAccess(session, "hr");
  if (!canAccess) redirect("/fleet");

  const supabase = await createClient();
  const orgId = session.organization.id;
  const today = new Date().toISOString().slice(0, 10);

  const [{ data: employees }, { data: documents }] = await Promise.all([
    supabase.from("employees").select("*").eq("organization_id", orgId).order("full_name"),
    supabase.from("employee_documents").select("*").eq("organization_id", orgId),
  ]);

  const locale = (session.profile?.locale === "ru" ? "ru" : "de") as Locale;

  // Map employee_id -> true when it has at least one expired/expiring document.
  const docsByEmployee = new Map<string, boolean>();
  for (const doc of (documents as EmployeeDocument[] | null) ?? []) {
    const status = documentStatus(doc.expires_on, today);
    if (status === "expired" || status === "expiring") {
      docsByEmployee.set(doc.employee_id, true);
    }
  }

  const all = (employees as Employee[] | null) ?? [];
  const active = all.filter((e) => !e.archived_at);
  const archived = all.filter((e) => e.archived_at);

  async function addEmployee(formData: FormData) {
    "use server";
    await createEmployee({
      full_name: String(formData.get("full_name")),
      employee_code: String(formData.get("employee_code") ?? "") || undefined,
    });
  }

  function row(e: Employee) {
    const progress = onboardingProgress(e.onboarding);
    const docWarning = docsByEmployee.get(e.id);
    return (
      <Link
        key={e.id}
        href={`/employees/${e.id}`}
        className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-4 text-sm hover:border-blue-300"
      >
        <div>
          <p className="font-medium">{e.full_name}</p>
          {e.employee_code && <p className="text-slate-500">{e.employee_code}</p>}
        </div>
        <div className="flex items-center gap-2">
          {docWarning && (
            <span className="size-2 rounded-full bg-amber-500" title={t(locale, "docExpiring")} />
          )}
          <span className="text-xs text-slate-400">{progress.percent}%</span>
        </div>
      </Link>
    );
  }

  return (
    <div>
      <h1 className="mb-4 text-xl font-semibold">{t(locale, "employees")}</h1>

      <form action={addEmployee} className="mb-6 space-y-3 rounded-2xl bg-white p-4 shadow-sm">
        <p className="text-sm font-semibold">{t(locale, "addEmployee")}</p>
        <div>
          <Label htmlFor="full_name">{t(locale, "name")}</Label>
          <Input id="full_name" name="full_name" required />
        </div>
        <div>
          <Label htmlFor="employee_code">Code</Label>
          <Input id="employee_code" name="employee_code" />
        </div>
        <Button type="submit" className="w-full">
          {t(locale, "save")}
        </Button>
      </form>

      <div className="space-y-2">
        {active.length ? (
          active.map(row)
        ) : (
          <p className="rounded-2xl bg-white p-6 text-center text-sm text-slate-500">
            {t(locale, "noEmployees")}
          </p>
        )}
      </div>

      {archived.length > 0 && (
        <details className="mt-6">
          <summary className="cursor-pointer text-sm text-slate-500">
            {t(locale, "showArchived")} ({archived.length})
          </summary>
          <div className="mt-2 space-y-2 opacity-60">{archived.map(row)}</div>
        </details>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Verify typecheck**

Run: `npx tsc --noEmit`
Expected: exit 0.

- [ ] **Step 3: Commit**

```bash
git add "src/app/(app)/employees/page.tsx"
git commit -m "feat(personnel): link employee rows to detail, show onboarding + doc warnings

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 7: Build + drive verification

- [ ] **Step 1: Typecheck + production build**

Run: `npx tsc --noEmit && npm run build`
Expected: tsc exit 0; `next build` completes without errors (it compiles the new `/employees/[id]` route and the upgraded `/employees` page).

- [ ] **Step 2: Ensure DB is seeded**

Run: `npm run db:reset && npm run seed`
Expected: ends `Pilot seed complete.` (gives 15 employees, 15 Ausweis docs, 3 onboarded, 1 sick leave).

- [ ] **Step 3: Drive the UI (manual or Playwright)**

Start the dev server (`npm run dev`), then in a browser (or via Playwright):
1. Log in `admin@kepwise.local` / `kepwise-demo`.
2. Open `/employees` — confirm rows show onboarding % and that drivers with a DPD Ausweis expiring within 60 days show the amber dot.
3. Click the first employee → detail page renders: employment type, onboarding checklist (5/8 for the first three), documents list with status badges, sick-leave section (the first employee has one closed leave).
4. Toggle an onboarding item — the progress updates after the action.
5. Confirm the archive button is present.

Expected: all sections render with seeded data; toggling onboarding persists.

- [ ] **Step 4: Final commit**

```bash
git commit --allow-empty -m "chore(t1b): verify personnel UI builds and renders

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Self-Review

**Spec coverage (M6 UI):**
- Employee detail page with employment type, onboarding, documents, sick leaves, archive → Task 5.
- Onboarding 8-item checklist with progress → Task 2.
- Documents with GLS/DPD + expiry status badges + add/delete → Task 3.
- Sick leaves list + stats + add/end → Task 4.
- List page: link to detail, onboarding %, expiring-doc warning, archived split → Task 6.
- i18n (de+ru) → Task 1.

**Consistency:** every form uses the inline `"use server"` pattern from the fleet detail page; components reuse `Button`/`Input`/`Label`/`Select`; display reuses the tested pure helpers (`documentStatus`, `onboardingProgress`, `sickLeaveStats`).

**Known limitation:** async server components aren't unit-tested (Vitest constraint) — verified via `next build` + a Playwright drive instead. Document upload to the storage bucket (T0 `uploadToBucket`) is intentionally deferred; documents are metadata-only here (no file picker yet).

**Placeholders:** none — every component and page has complete code; the one conditional cleanup (unused `STATUS_STYLE`) is called out in Task 3 Step 2.
