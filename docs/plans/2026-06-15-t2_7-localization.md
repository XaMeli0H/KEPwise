# T2.7 — UI Localization to 6 Languages — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Expand the UI from `de`/`ru` to all six interface languages (`de, ru, ro, en, tr, pl`), add a language switcher, and establish the parity discipline so every future module ships strings in all six.

**Architecture:** `messages.ts` gains four new locale objects (ro/en/tr/pl) with the full current key set, a `LOCALES` list, a `resolveLocale()` helper (replacing the scattered `=== "ru" ? "ru" : "de"` ternary), and `LOCALE_LABELS` for the switcher. A `setLocale` server action writes `profiles.locale`; a client switcher in the app shell calls it and the layout re-renders in the chosen language. A Vitest parity test guards that all six locales carry identical keys — this is the durable safeguard for all future i18n work. Voice localization is out of scope (AI track).

**Tech Stack:** Next.js 16 (server actions + client component for the switcher), TypeScript, Vitest. The DB already permits all six (`profiles.locale` check in migration 001).

---

## File Structure

**Modified:**
- `src/lib/i18n/messages.ts` — `Locale` → 6; add `ro/en/tr/pl` objects; `LOCALES`, `LOCALE_LABELS`, `resolveLocale()`
- 8 pages — replace the locale ternary with `resolveLocale(session.profile?.locale)`
- `src/components/layout/app-shell.tsx` — add the language switcher
- `AGENTS.md` — convention: i18n keys in all 6 locales

**New:**
- `src/lib/i18n/messages.test.ts` — locale key-parity + `resolveLocale` tests
- `src/lib/actions/locale.ts` — `setLocale` server action

**Out of scope:** voice (AI track); native-review of ro/tr/pl translations (before commercial).

---

## Task 1: Expand messages.ts to 6 languages + helper + parity test

**Files:**
- Modify: `src/lib/i18n/messages.ts`
- Create: `src/lib/i18n/messages.test.ts`

- [ ] **Step 1: Write the parity test FIRST**

```ts
// src/lib/i18n/messages.test.ts
import { describe, expect, it } from "vitest";
import { LOCALES, LOCALE_LABELS, messages, resolveLocale } from "./messages";

describe("locale parity", () => {
  it("defines all six interface languages", () => {
    expect([...LOCALES].sort()).toEqual(["de", "en", "pl", "ro", "ru", "tr"]);
  });
  it("every locale has the exact same key set as de (no missing/extra)", () => {
    const deKeys = Object.keys(messages.de).sort();
    for (const locale of LOCALES) {
      expect(Object.keys(messages[locale]).sort()).toEqual(deKeys);
    }
  });
  it("has a display label for every locale", () => {
    for (const locale of LOCALES) {
      expect(LOCALE_LABELS[locale]?.length).toBeGreaterThan(0);
    }
  });
});

describe("resolveLocale", () => {
  it("returns a supported locale unchanged", () => {
    expect(resolveLocale("pl")).toBe("pl");
    expect(resolveLocale("ro")).toBe("ro");
  });
  it("falls back to de for null/unknown", () => {
    expect(resolveLocale(null)).toBe("de");
    expect(resolveLocale(undefined)).toBe("de");
    expect(resolveLocale("xx")).toBe("de");
  });
});
```

- [ ] **Step 2: Run it — expect FAIL** (`LOCALES`/`resolveLocale`/locale objects don't exist yet)

Run: `npm run test:run -- src/lib/i18n/messages.test.ts`

- [ ] **Step 3: Edit `src/lib/i18n/messages.ts`**

(a) Change the type and add the lists/helper at the top:

```ts
export type Locale = "de" | "ru" | "ro" | "en" | "tr" | "pl";

export const LOCALES: Locale[] = ["de", "ru", "ro", "en", "tr", "pl"];

export const LOCALE_LABELS: Record<Locale, string> = {
  de: "Deutsch",
  ru: "Русский",
  ro: "Română",
  en: "English",
  tr: "Türkçe",
  pl: "Polski",
};

export function resolveLocale(value: string | null | undefined): Locale {
  return (LOCALES as string[]).includes(value ?? "") ? (value as Locale) : "de";
}
```

(b) The `messages` object currently has `de` and `ru`. Add four more locale objects — `ro`, `en`, `tr`, `pl` — each containing **every key present in `de`**, translated. Do NOT change `de`/`ru`. Keep the `messages` typed `Record<Locale, Record<string, string>>`.

Translate every key in the current `de` object into the four languages. Keys to translate include (read the file for the complete, current list — it is the source of truth; this is a reminder, not the full set): appName (keep "KEPwise"), tagline, login, logout, email, password, fleet, employees, settings, team, notifications, addVehicle, search, all, green, yellow, red, save, cancel, archive, confirmReplacement, odometer, equipment, warranty, driver, tour, postalCode, geoZone, fleetNumber, plateNumber, make, model, year, status, serviceInterval, avgConsumption, scanner, fireExtinguisher, cargoNet, blaueMappe, noVehicles, noEmployees, addEmployee, name, role, modules, active, inactive, atBase, inMaintenance, outOfService, reserved, recordOdometer, replacementSuggested, unreadNotifications, fuel, inspection, maintenance, claims, hr, scheduling, chat, reports, compliance, comingSoon, documents, onboarding, sickLeaves, addDocument, documentType, provider, docNumber, issuedOn, expiresOn, noExpiry, docExpired, docExpiring, docValid, delete, employmentType, fullTime, partTime, miniJob, unknownType, contractDoc, ausweisDoc, licenseDoc, otherDoc, addSickLeave, endSickLeave, sickFrom, sickUntil, ongoing, currentlyOff, note, archiveEmployee, restoreEmployee, archivedLabel, showArchived, back, obContract, obId, obClothing, obScanner, obTraining, obVehicle, obCard, obTour.

Guidance for translations:
- `appName` stays `"KEPwise"` in every locale. `blaueMappe` stays `"Blaue Mappe"` (a proper noun). `tour`/`compliance` keep "GLS"/"PQ-KEP" where the de/ru versions do.
- Use natural, concise domain terms for fleet/logistics in each language (ro/en/tr/pl).
- This is a generated first pass; ro/tr/pl get native review before commercial (note only — no action here).

- [ ] **Step 4: Run the parity test — expect PASS**

Run: `npm run test:run -- src/lib/i18n/messages.test.ts`
Expected: PASS. If it fails on key parity, a key is missing/extra in one locale — fix until every locale matches `de` exactly.

- [ ] **Step 5: Typecheck**

Run: `npx tsc --noEmit`
Expected: exit 0. (The existing `(... === "ru" ? "ru" : "de") as Locale` ternaries still compile — they produce `"ru"|"de"`, both valid `Locale`. They are migrated in Task 2.)

- [ ] **Step 6: Commit**

```bash
git add src/lib/i18n/messages.ts src/lib/i18n/messages.test.ts
git commit -m "feat(i18n): expand UI to 6 languages with parity test and resolveLocale

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 2: Use `resolveLocale` across all pages

**Files (8):** all under `src/app/(app)/` that currently do `const locale = (session.profile?.locale === "ru" ? "ru" : "de") as Locale;`:
`layout.tsx`, `settings/team/page.tsx`, `fleet/page.tsx`, `fleet/new/page.tsx`, `fleet/[id]/page.tsx`, `fleet/[id]/odometer/page.tsx`, `employees/page.tsx`, `employees/[id]/page.tsx`.

- [ ] **Step 1: In each file, replace the ternary line**

Replace:
```ts
  const locale = (session.profile?.locale === "ru" ? "ru" : "de") as Locale;
```
with:
```ts
  const locale = resolveLocale(session.profile?.locale);
```

And ensure each file's import from `@/lib/i18n/messages` includes `resolveLocale`. Two cases:
- If the file imports `{ t, type Locale }`, change to `{ t, resolveLocale, type Locale }`.
- If after the change `Locale` is no longer referenced in that file, drop `type Locale` from the import to avoid an unused-import lint error. (Check each file: some still use `Locale` in a cast elsewhere — keep it then.)

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: exit 0, no unused-import errors.

- [ ] **Step 3: Commit**

```bash
git add "src/app/(app)"
git commit -m "refactor(i18n): resolve locale via resolveLocale (supports all 6)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 3: Language switcher + setLocale action

**Files:**
- Create: `src/lib/actions/locale.ts`
- Modify: `src/components/layout/app-shell.tsx`
- Modify: `src/lib/i18n/messages.ts` (add a `language` label key, all 6 locales)

- [ ] **Step 1: Add the `language` i18n key to all six locale objects in `messages.ts`**

Add to each locale (parity!): `de: "Sprache"`, `ru: "Язык"`, `ro: "Limbă"`, `en: "Language"`, `tr: "Dil"`, `pl: "Język"`.

- [ ] **Step 2: Create the server action**

```ts
// src/lib/actions/locale.ts
"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext } from "@/lib/auth/session";
import { LOCALES, type Locale } from "@/lib/i18n/messages";

export async function setLocale(locale: Locale) {
  const session = await getSessionContext();
  if (!session) throw new Error("Unauthorized");
  if (!(LOCALES as string[]).includes(locale)) {
    throw new Error("Unsupported locale");
  }
  const supabase = await createClient();
  const { error } = await supabase
    .from("profiles")
    .update({ locale })
    .eq("id", session.userId);
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
}
```

- [ ] **Step 3: Read `src/components/layout/app-shell.tsx`** to see its current structure (it is a client component using `useI18n()`; it renders nav + a logout control around line 67).

- [ ] **Step 4: Add a language `<select>` to the shell**

Inside the shell, near the logout control, add a locale picker that calls `setLocale` on change. Because `app-shell` is a client component, import the action and the locale list:

```tsx
import { LOCALES, LOCALE_LABELS } from "@/lib/i18n/messages";
import { setLocale } from "@/lib/actions/locale";
```

Render (use `useI18n()` for the current locale and the label):

```tsx
<select
  aria-label={t("language")}
  defaultValue={locale}
  onChange={(e) => {
    void setLocale(e.target.value as (typeof LOCALES)[number]);
  }}
  className="min-h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs"
>
  {LOCALES.map((l) => (
    <option key={l} value={l}>
      {LOCALE_LABELS[l]}
    </option>
  ))}
</select>
```

Use the `locale` and `t` already available from `useI18n()` in the shell (the shell receives/derives the current locale). If the shell's `useI18n()` does not expose `locale`, use `LOCALE_LABELS` for option text and omit `defaultValue` binding to the current locale (fall back to an uncontrolled select). Do NOT introduce new client state libraries.

- [ ] **Step 5: Typecheck + build**

Run: `npx tsc --noEmit && npm run build`
Expected: tsc 0; build compiles (the `onChange` calling a server action from a client component is valid in Next 16).

- [ ] **Step 6: Commit**

```bash
git add src/lib/actions/locale.ts src/components/layout/app-shell.tsx src/lib/i18n/messages.ts
git commit -m "feat(i18n): add language switcher and setLocale action

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 4: Convention + verification

**Files:**
- Modify: `AGENTS.md`

- [ ] **Step 1: Add the i18n parity convention to AGENTS.md**

Under the conventions section, add a bullet:

```markdown
- **i18n parity:** UI strings live in `src/lib/i18n/messages.ts` for all 6 locales
  (`de, ru, ro, en, tr, pl`). Every new key MUST be added to ALL six locales —
  `src/lib/i18n/messages.test.ts` enforces parity. Derive the active locale with
  `resolveLocale(session.profile?.locale)`, never an ad-hoc ternary. Voice
  localization is separate (AI track).
```

(If `AGENTS.md` lists `de/ru` for i18n in the existing conventions block, update that line to all 6.)

- [ ] **Step 2: Commit the convention**

```bash
git add AGENTS.md
git commit -m "docs(agents): require i18n parity across all 6 locales

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

- [ ] **Step 3: Full verification (controller runs this, not a subagent)**

- `npm run test:run` → all suites pass incl. the parity test.
- `npx tsc --noEmit` → 0.
- `npm run build` → compiles.
- Drive (Playwright): log in, change the language switcher to Polish (`pl`), confirm the nav/headings render in Polish; switch to Romanian (`ro`), confirm; switch back to German. Capture a screenshot.

- [ ] **Step 4: Final commit**

```bash
git commit --allow-empty -m "chore(t2.7): verify 6-language UI

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Self-Review

**Spec coverage:** 6 interface languages (ro/de/ru/en/tr/pl) → Task 1; switcher persisting to `profiles.locale` → Task 3; parity guard → Task 1 test + Task 4 convention. Voice (6 langs) explicitly deferred to the AI track.

**Risk:** generated ro/tr/pl translations are a first pass — flagged for native review before commercial; not a blocker for the internal pilot. The parity test prevents the most common i18n bug (a key missing in one locale → silent fallback).

**Placeholders:** none — the only "read the file" step (Task 1 key list, Task 3 app-shell) is inherent to translating the live string set and wiring an existing component, with exact instructions for both.
