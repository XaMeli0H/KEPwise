# «Все локации» Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Read-only mode «Все локации» in the place switcher: fleet, employees, their desktop dashboards and selected exports show all of the user's depots at once; tapping a row jumps into that depot.

**Architecture:** A second cookie `kepwise-scope=all` sits next to the unchanged `kepwise-active-org`. `getSessionContext` turns it into `session.scope`; one helper `scopeOrgIds(session, module)` returns `[activeOrg]` in normal mode and the permitted depots in all-mode, so every scoped loader changes the same way (`.eq` → `.in`). Writes are blocked in two layers: `proxy.ts` lets only allowed paths through (others → `/locations/pick`), and `hasModuleEditRight`/`assertCanWrite` refuse first-line when `scope.all`.

**Tech Stack:** Next.js 16 App Router (proxy.ts, route handlers, server actions), Supabase (RLS unchanged), vitest.

**Spec:** `docs/superpowers/specs/2026-10-07-all-locations-design.md`

## Global Constraints

- No migration. RLS and DB functions are unchanged.
- Do not change signatures of `switchDepot(orgId, stayOn?)` / `switchCompany(orgId, stayOn?)` (agreement with «Связанные фирмы», § 2).
- i18n keys only via `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`, prefix `allLoc*`, terms per `docs/i18n-glossary.md`, tone «ты».
- Server-action refusals: `throw new ActionError("<code>")`, code listed in `KNOWN_ACTION_ERRORS` (`src/lib/i18n/action-errors.ts`); never `new Error`.
- Growing tables (leaves, sick leaves) read via `readAll` with `.order().range()`.
- «Today» = `todayIn(session.organization.timezone)`; client forms `localToday()`.
- Links to `/locations/open` are plain `<a href>` — never `<Link>`, `router.push`, or prefetch.
- Service-role reads in all-mode take org ids ONLY from `scopeOrgIds(session, module)`, never from the request.
- Commits: author `XaMeli0H <dizertot@gmail.com>`, trailer `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`; branch `feat/all-locations`; no push.
- Shared files with «Связанные фирмы» (`messages.ts`, `app-guide.ts`, `seed-pilot.ts`): point insertions only, own section/block.

## Review Focus

1. Stale cookie after the second depot was revoked → exactly one extra hop (`/locations/pick` → `/locations/pick/reset` → `next`), never a redirect loop — test in Task 3.
2. A server action POSTed from `/fleet` in all-mode (archive, move, add) → refused with `allLocPickToEdit`, nothing written to the hidden active depot — test in Task 2.
3. Platform admin with own memberships in two depots, in all-mode → no «Добавить», no bulk, no menu of transfers — test in Task 2 and Task 5.
4. Membership desync (no `fleet` right in depot B) → depot B rows absent everywhere, including service-role reads (roster plates, list export), and the gap line names depot B — tests in Tasks 1, 7, 9.
5. Company-level reminders (Marktzugang, service plan) returned by every depot → appear once in «Требует внимания» — test in Task 4.

---

### Task 1: Scope model and session

**Files:**
- Create: `src/lib/auth/scope.ts`, `src/lib/auth/scope.test.ts`
- Modify: `src/types/database.ts` (`SessionContext`, near line 1838), `src/lib/auth/session.ts` (build `scope` from the membership rows it already reads), the 17 test fixtures that build a `SessionContext` literal (`grep -rlE "observerMode: (true|false)" src | grep test`)

**Interfaces:**
- Produces (types in `src/types/database.ts`):
  - `type ScopeAccess = { is_owner: boolean; module_access: Record<string, unknown> | null }`
  - `type SessionScope = { all: false } | { all: true; orgIds: string[]; access: Record<string, ScopeAccess> }`
  - `SessionContext.scope: SessionScope` (required)
- Produces (`src/lib/auth/scope.ts`, no I/O):
  - `SCOPE_COOKIE = "kepwise-scope"`
  - `resolveScope(i: { cookie: string | null | undefined; depots: DepotInfo[]; observerMode: boolean; activeOrgId: string | null; memberships: { organization_id: string; is_owner: boolean; module_access: Record<string, unknown> | null }[] }): SessionScope`
  - `scopeOrgIds(session: SessionContext, module: string): string[]`
  - `scopeGaps(session: SessionContext, module: string): DepotInfo[]` — depots in `scope.orgIds` dropped by the module check
  - `isAllScope(session: SessionContext): boolean`

- [ ] **Step 1: Write failing tests in `scope.test.ts`**

```ts
const depots = [{ id: "H", name: "", isHead: true, federal_state: null }, { id: "S", name: "Depot Süd", isHead: false, federal_state: "BY" }];
const m = (id: string, access: Record<string, unknown>) => ({ organization_id: id, is_owner: false, module_access: access });

it("all-mode with two depots and fleet right", () => {
  const s = resolveScope({ cookie: "all", depots, observerMode: false, activeOrgId: "H", memberships: [m("H", { fleet: "view" }), m("S", { fleet: "view" })] });
  expect(s).toEqual({ all: true, orgIds: ["H", "S"], access: expect.any(Object) });
});
it("ignored: one depot", () => expect(resolveScope({ cookie: "all", depots: [depots[0]], observerMode: false, activeOrgId: "H", memberships: [m("H", { fleet: "view" })] }).all).toBe(false));
it("ignored: observer", () => expect(resolveScope({ cookie: "all", depots, observerMode: true, activeOrgId: "H", memberships: [] }).all).toBe(false));
it("ignored: no fleet and no hr anywhere", () => expect(resolveScope({ cookie: "all", depots, observerMode: false, activeOrgId: "H", memberships: [m("H", { inspection: "edit" }), m("S", { inspection: "edit" })] }).all).toBe(false));
it("ignored: cookie other than 'all'", () => expect(resolveScope({ cookie: "x", depots, observerMode: false, activeOrgId: "H", memberships: [m("H", { fleet: "view" }), m("S", { fleet: "view" })] }).all).toBe(false));
it("scopeOrgIds: normal mode = active org", () => expect(scopeOrgIds(sessionWith({ all: false }, "H"), "fleet")).toEqual(["H"]));
it("scopeOrgIds: desync drops depot without the module, scopeGaps names it", () => {
  const s = sessionWith(resolveScope({ cookie: "all", depots, observerMode: false, activeOrgId: "H", memberships: [m("H", { fleet: "view" }), m("S", { hr: "view" })] }), "H");
  expect(scopeOrgIds(s, "fleet")).toEqual(["H"]);
  expect(scopeGaps(s, "fleet").map((d) => d.id)).toEqual(["S"]);
});
it("owner and admin=edit grant every module", () => { /* is_owner true / module_access.admin "edit" → included */ });
```

(`sessionWith(scope, activeOrgId)` — local fixture builder in the test file with `depots` above.)

- [ ] **Step 2: Run** `npx vitest run src/lib/auth/scope.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement `scope.ts`.** Module grant rule = same as `hasModuleAccess`: `is_owner || admin === "edit" || level ∈ {view, edit}`. `resolveScope` requires: `cookie === "all"`, `!observerMode`, `activeOrgId`, `depots.length > 1`, and `fleet` or `hr` granted in at least one depot. `orgIds` = `depots.map(d => d.id)` (head first, already sorted by `depotsFor`); `access` only for those ids.
- [ ] **Step 4: Wire into `session.ts`.** Read `SCOPE_COOKIE` from the same `cookieStore`; compute after `depots` and `observerMode`; pass `memberships` (already loaded rows). Platform admin without membership → `{ all: false }`. Add `scope` to the returned object.
- [ ] **Step 5: Add `scope: { all: false }` to every `SessionContext` fixture**; run `npx tsc --noEmit -p .` — Expected: no errors.
- [ ] **Step 6: Run** `npx vitest run src/lib/auth` — Expected: PASS.
- [ ] **Step 7: Commit** `feat(locations): модель «Все локации» в сессии`.

---

### Task 2: Write guards

**Files:**
- Modify: `src/lib/auth/session.ts` (`hasModuleEditRight`, `assertCanWrite`), `src/lib/i18n/action-errors.ts`, `src/lib/personnel/roster-view.tsx:213`
- Test: `src/lib/auth/session-helpers.test.ts`

**Interfaces:**
- Consumes: `isAllScope` (Task 1).
- Produces:
  - `moduleEditRightIgnoringScope(session, module): boolean` — the current body of `hasModuleEditRight`
  - `hasModuleEditRight` = `isAllScope(session) ? false : moduleEditRightIgnoringScope(...)` (scope check FIRST, before the platform bypass)
  - `assertCanWrite` throws `new ActionError("allLocPickToEdit")` when `isAllScope`, before the billing check
  - `canWrite` unchanged

- [ ] **Step 1: Failing tests:** all-mode → `hasModuleEditRight(s,"fleet") === false` and `canEditModule(s,"fleet") === false` for owner, admin, and `isPlatformAdmin` with own membership; `assertCanWrite` throws with `digest === "allLocPickToEdit"`; `canWrite(s) === true` with full billing in all-mode; `moduleEditRightIgnoringScope(owner in all-mode) === true`.
- [ ] **Step 2: Run** `npx vitest run src/lib/auth/session-helpers.test.ts` — FAIL.
- [ ] **Step 3: Implement**; add `"allLocPickToEdit"` to `KNOWN_ACTION_ERRORS`; add key: `npm run i18n:add -- allLocPickToEdit "Wähle einen Standort, um etwas zu ändern" "Выбери локацию, чтобы изменить" …` (ro/en/tr/pl per glossary).
- [ ] **Step 4:** `roster-view.tsx`: `canSeeDismissal = moduleEditRightIgnoringScope(session, "hr")` (visibility, not a write).
- [ ] **Step 5: Audit `canEditModule` / `hasModuleEditRight` calls** in the all-mode loaders and pages (`fleet-view.tsx`, `roster-view.tsx`, `src/app/(app)/fleet/page.tsx`, `src/app/(app)/employees/page.tsx`, `src/components/dashboard/*`): mark each as write or visibility; visibility ones switch to `moduleEditRightIgnoringScope`. Write the list into the commit message body.
- [ ] **Step 6: Run** `npx vitest run src/lib/auth src/lib/personnel` and `npm run test:run -- src/lib/i18n` — PASS.
- [ ] **Step 7: Commit** `feat(locations): в общем режиме правка закрыта первой строкой`.

---

### Task 3: Cookie lifecycle, routes, proxy

**Files:**
- Modify: `src/lib/auth/scope.ts` (path rules), `src/lib/auth/place-switch.ts` (`stayPathAfterSwitch`), `src/lib/actions/depots.ts`, `src/lib/actions/auth.ts`, `src/lib/actions/demo-auth.ts`, `src/lib/actions/platform.ts`, `src/proxy.ts`, `src/app/datenschutz/page.tsx` (cookie list, line ~187)
- Create: `src/app/(app)/locations/open/route.ts`, `src/app/(app)/locations/pick/page.tsx`, `src/app/(app)/locations/pick/reset/route.ts`
- Test: `src/lib/auth/scope.test.ts`, `src/lib/auth/place-switch.test.ts`

**Interfaces:**
- Produces (`scope.ts`):
  - `allScopePathAllowed(pathname: string): boolean`
  - `locationsOpenHref(orgId: string, to: string): string` → `/locations/open?org=<id>&to=<encoded>`
  - `pickHref(next: string): string` → `/locations/pick?next=<encoded>`
- Produces (`depots.ts`): `switchToAllLocations(stayOn?: string): Promise<never>`; internal `setActiveOrgCookie(store, orgId, observer)` shared by `switchDepot` and `/locations/open`; `switchDepot` and `switchCompany` delete `SCOPE_COOKIE` (signatures unchanged).

- [ ] **Step 1: Failing tests** for `allScopePathAllowed`: true for `/fleet`, `/employees`, `/reports`, `/reports/headcount`, `/reports/fuel`, `/reports/vehicle`, `/reports/employee`, `/tools`, `/settings`, `/chat`, `/reminders`, `/locations/pick`, `/locations/open`, `/platform`, `/platform/x`; false for `/fleet/<uuid>`, `/fleet/usage`, `/employees/<uuid>`, `/worktime`, `/tools/x`, `/settings/team`, `/settings/depots`, `/scheduling`, `/inventory`, `/cards`, `/workshop`, `/kepgeo`, `/daily/tours`. And `stayPathAfterSwitch("/locations/pick") === null`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement path rules** (exact-path set + prefix set `/reports/`, `/locations/`, `/platform/`, `/chat/`).
- [ ] **Step 4: proxy.ts.** After the auth check: if cookie `kepwise-scope` === `"all"`, method is `GET`/`HEAD`, and `!allScopePathAllowed(pathname)` → redirect to `pickHref(pathname + search)`. Other methods pass (Task 2 guards them).
- [ ] **Step 5: `/locations/open` route handler.** `getSessionContext`; no session → `/login`; observer → 404; `org` not in `session.depots` → 404; `to` via `safeNextPath` (keep query; fallback `homePath(session)`); delete `kepwise-scope`, `setActiveOrgCookie`, `revalidatePath("/", "layout")`, `NextResponse.redirect(new URL(to, request.url), 303)`.
- [ ] **Step 6: `/locations/pick` page.** If `!session.scope.all` → `redirect("/locations/pick/reset?next=…")`. Else heading `allLocPickTitle`, one `<a>` per depot to `locationsOpenHref(d.id, next ?? homePath(session))`, label `depotLabel(d, t("depotHead"))`.
- [ ] **Step 7: `/locations/pick/reset` route handler** deletes `kepwise-scope`, redirects to `safeNextPath(next) ?? "/tools"`.
- [ ] **Step 8: `switchToAllLocations(stayOn)`:** session required; refuse `ActionError("Forbidden")` unless `resolveScope` would accept (`session.depots.length > 1`, not observer, fleet or hr right); set cookie (httpOnly, lax, `/`, maxAge 400 days); `revalidatePath("/", "layout")`; redirect to `stayOn` if `allScopePathAllowed(stayOn path)` else `/fleet` (fleet right) or `/employees`.
- [ ] **Step 9: Delete `kepwise-scope`** wherever `kepwise-active-org` is deleted or set on login/logout (`auth.ts`, `demo-auth.ts`, `platform.ts`); add the cookie with its purpose to the list in `datenschutz/page.tsx`.
- [ ] **Step 10: i18n:** `allLocTitle` «Все локации», `allLocPickTitle` «Этот раздел работает по одной локации», `allLocPickHint` «Выбери, в какой открыть:».
- [ ] **Step 11: Run** `npx vitest run src/lib/auth` and `npm run qa:routes` — PASS.
- [ ] **Step 12: Manual (dev):** with cookie `all` and only one depot membership open `/tools` → lands on `/tools` after exactly one reset hop (Network tab). Commit `feat(locations): метка «все», выбор локации и вход в депо`.

---

### Task 4: Merged reminders for «Требует внимания»

**Files:**
- Create: `src/lib/dashboard/scoped-reminders.ts`, `src/lib/dashboard/scoped-reminders.test.ts`
- Modify: `src/lib/dashboard/attention-server.ts` (`engineReminders`, `fleetAttentionGroups`, `employeeAttentionGroups`)

**Interfaces:**
- Consumes: `scopeOrgIds`, `locationsOpenHref`, `pickHref`.
- Produces:
  - `mergeReminders(perOrg: { orgId: string; reminders: Reminder[] }[]): (Reminder & { orgId: string })[]` — dedup by `key`, first depot wins
  - `scopeAttentionLinks(groups: AttentionGroup[], hrefOrg: Map<string, string>, depotName: (orgId: string) => string): AttentionGroup[]` — item `href` `/fleet/<id>` or `/employees/<id>` → `locationsOpenHref(org, href)` and `note` prefixed with the depot name; group `href` → `pickHref(href)`

- [ ] **Step 1: Failing tests:** two depots each return `{ key: "ma:company" }` → one item; distinct keys kept with their `orgId`; link rewrite turns `/fleet/v1` from depot S into `/locations/open?org=S&to=%2Ffleet%2Fv1`; group href `/inspection` → `/locations/pick?next=%2Finspection`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** In all-mode `engineReminders` calls `getReminders(orgId, tz, companyId, ...engineFlagArgs(session))` per `scopeOrgIds(session, "fleet" | "hr")` in `Promise.all`, then `mergeReminders`; normal mode unchanged. The groups apply `scopeAttentionLinks` only in all-mode.
- [ ] **Step 4: Run** `npx vitest run src/lib/dashboard` — PASS. **Step 5: Commit** `feat(locations): «Требует внимания» по всем депо без дублей`.

---

### Task 5: Fleet list in all-mode

**Files:**
- Modify: `src/lib/fleet/fleet-view.tsx` (`loadFleetRoster`, `ArchivedVehicleLink`), `src/lib/fleet/driver-away-server.ts`, `src/lib/inspection/extinguisher-query.ts` (`getFxDuesByVehicle` accepts `orgIds: string[]`), `src/components/fleet/vehicle-card.tsx`, `src/app/(app)/fleet/page.tsx`, `src/app/(app)/fleet/@list/default.tsx`
- Create: `src/lib/locations/scope-chips.ts` + test
- Test: `src/lib/fleet/fleet-view.test.ts` (or nearest existing)

**Interfaces:**
- Consumes: `scopeOrgIds`, `scopeGaps`, `isAllScope`, `locationsOpenHref`.
- Produces:
  - `FleetRosterCard` gains `orgId: string`; tag `loc:<orgId>` added to `tags` in all-mode
  - `VehicleCard` props `href?: string` (default `/fleet/${id}`, rendered as `<a>` when it starts with `/locations/open`) and `locationLabel?: string`
  - `scopeChips(depots: DepotInfo[], counts: Map<string, number>, headLabel: string): { id: string; label: string; n: number }[]` — every depot, including zero
  - `FleetRoster.gaps: string[]` (depot labels from `scopeGaps`)

- [ ] **Step 1: Failing tests:** `scopeChips` keeps a depot with 0; roster in all-mode returns cards of both seed-like depots with `orgId` and `loc:` tags; `bulk` is `undefined` in all-mode even for platform admin.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** Every query `.in("organization_id", scopeOrgIds(session, "fleet"))`; `photoUrls` per employee's org; card `href` = `locationsOpenHref(v.organization_id, /fleet/<id>)` in all-mode; `locationLabel` shown on the card and included in `haystack`; archived rows the same. Page: chips row (filter via `fleetFilterHref` + `loc` param), gap line `allLocNoAccess` «В локации {name} нет доступа к разделу», hide «Добавить», import, bulk entry, «Использование машин» menu item → `pickHref("/fleet/usage")`. `@list` slot `key` includes `scope.all`.
- [ ] **Step 4: Run** `npx vitest run src/lib/fleet src/lib/locations` — PASS.
- [ ] **Step 5: Commit** `feat(locations): автопарк по всем депо`.

---

### Task 6: Fleet desktop dashboard in all-mode

**Files:**
- Modify: `src/lib/dashboard/deadlines-server.ts`, `src/lib/dashboard/free-vehicles-server.ts`, `src/components/dashboard/fleet-dashboard.tsx`, `src/components/dashboard/deadline-strip.tsx`
- Test: `src/lib/dashboard/deadlines-server.test.ts`, `src/lib/dashboard/free-vehicles.test.ts`

**Interfaces:**
- Consumes: Task 4 (attention), Task 5 (`roster.cards[].orgId`, `roster.stages`).
- Produces: `DeadlineItem` gains `orgId`; `loadFreeVehiclesDaily` holidays by each vehicle's depot land (`depot.federal_state ?? company.federal_state`).

- [ ] **Step 1: Failing tests:** deadlines read `.in` over scope ids and items carry `orgId`; free-vehicles: a holiday in BY only is a holiday for the S vehicle and not for H.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement**; links in free-vehicles, deadline strip → `locationsOpenHref(orgId, …)` as `<a>`.
- [ ] **Step 4: Run** `npx vitest run src/lib/dashboard` — PASS. **Step 5: Commit** `feat(locations): сводка автопарка по всем депо`.

---

### Task 7: Employees list in all-mode

**Files:**
- Modify: `src/lib/personnel/roster-view.tsx`, onboarding loaders used there (`getOnboardingItems`, `getOnboardingGroupRoles`), `src/app/(app)/employees/page.tsx`, `src/app/(app)/employees/@list/default.tsx`
- Test: `src/lib/personnel/roster-view.test.ts` (or nearest existing)

**Interfaces:**
- Consumes: Task 1 helpers, `scopeChips` (Task 5).
- Produces: `RosterCard` gains `orgId`; `EmployeeRoster.gaps: string[]`; employee card `href` / `locationLabel` like `VehicleCard`.

- [ ] **Step 1: Failing tests:** onboarding progress of an S employee computed with S's template (union of templates would give a different %); roster plates via admin client limited to `scopeOrgIds(session, "fleet")` — desync depot excluded; `bulk` undefined in all-mode.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** Module for the list = `hr` if granted else `fleet` (same as `employeesListRight`); queries `.in`; onboarding per org (map by employee `organization_id`); leaves and sick leaves via `readAll`; docList/obList links → `locationsOpenHref`; chips, gap line, hide «Добавить», import, bulk. `@list` key includes `scope.all`.
- [ ] **Step 4: Run** `npx vitest run src/lib/personnel` — PASS. **Step 5: Commit** `feat(locations): сотрудники по всем депо`.

---

### Task 8: Employees desktop dashboard in all-mode

**Files:**
- Modify: `src/lib/dashboard/absences-server.ts` (`loadAbsenceDaily`, `loadUpcomingEvents`), `src/lib/dashboard/headcount-server.ts`, `src/components/dashboard/employees-dashboard.tsx`
- Test: `src/lib/dashboard/absences.test.ts`, `src/lib/dashboard/headcount.test.ts`

- [ ] **Step 1: Failing tests:** absences per day over two depots with land per employee's depot; headcount trend sums both depots; birthday link → `locationsOpenHref`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** (`.in` over `scopeOrgIds(session, "hr")`, `readAll`). **Step 4: Run** — PASS. **Step 5: Commit** `feat(locations): сводка сотрудников по всем депо`.

---

### Task 9: Reports and exports

**Files:**
- Modify: `src/lib/reports/registry.ts`, the hub page `src/app/(app)/reports/page.tsx`, `src/lib/reports/export-db-server.ts` (`beginReportExport`), `src/app/api/lists/[kind]/route.ts`, `src/app/api/scheduling/export/route.ts`, `src/lib/reports/headcount/load-server.ts`, `/reports/headcount` page and `api/reports/headcount`, `src/lib/fleet-usage/load-server.ts`
- Test: `src/lib/reports/registry.test.ts`, `src/lib/reports/export-db-server.test.ts`, `src/lib/reports/headcount/*.test.ts`, `src/lib/fleet-usage/*.test.ts`

**Interfaces:**
- Produces:
  - `ReportEntry.allScope?: true` on: `vehicle_dossier`, `employee_dossier`, all `fuel_*`, `scheduling_export`, `headcount_export`
  - `ReportAvailability` gains `"pick_location"` (all-mode and `!row.allScope`); hub renders it grey with `allLocReportPick` «Выбери локацию», link `pickHref("/reports")`
  - `beginReportExport` ok-result gains `orgIds: string[]` = `scopeOrgIds(session, opts.module)`; in all-mode `recordReportExport` once per org in `orgIds` (audit lands in each depot whose data left)
  - `loadHeadcountEmployees(orgIds: string[], timezone: string)` — internal head-expands-to-company removed (decision 6)
  - fleet-usage `scopeOrgIds` → always `{ orgIds: [org.id], companyScope: false }` (decision 6); remove dead company branch

- [ ] **Step 1: Failing tests:** registry availability `pick_location` for `maintenance_export` in all-mode, `open` for `headcount_export`; `beginReportExport` in all-mode returns both ids and logs twice; desync depot excluded from `orgIds`; headcount from the head org in normal mode counts only head employees (decision 6); fleet-usage from head = head only.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** Lists and scheduling export read `.in("organization_id", start.orgIds)` and, when `orgIds.length > 1`, add first column `allLocColumn` «Локация» (`depotLabel`); scheduling column header `allLocAbsenceColumn` «Локация (сейчас)». Dossiers unchanged (already multi-depot).
- [ ] **Step 4: Run** `npx vitest run src/lib/reports src/lib/fleet-usage` — PASS. **Step 5: Commit** `feat(locations): отчёты и выгрузки в общем режиме; «Основная» = только она`.

---

### Task 10: Switcher, header, settings, bell, assistant

**Files:**
- Modify: `src/lib/auth/place-switch.ts` (+ test), `src/components/layout/place-switcher.tsx` (+ test), `src/components/layout/app-shell.tsx` (header label), `src/app/(app)/settings/page.tsx`, reminder bell popover and `/reminders` page header, assistant input area
- Test: `src/lib/auth/place-switch.test.ts`, `src/components/layout/place-switcher.test.tsx`

**Interfaces:**
- Produces: `PlaceSwitchOptions` gains `all: boolean` (true when `depots` section shows and `resolveScope` would accept); `PlaceSwitcher` props gain `allActive: boolean`, `allAllowed: boolean`.

- [ ] **Step 1: Failing tests:** `placeSwitchOptions(...).all` false for observer, one depot, no fleet/hr; switcher renders «Все локации» first, marked selected when `allActive`, calls `switchToAllLocations(pathname)`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** Header shows `allLocTitle` instead of the depot name in all-mode. Settings in all-mode renders only personal sections (language, theme, push, 2FA, «Что нового»); company/depot sections and links behind `!session.scope.all`. Bell popover, `/reminders` header and assistant show `allLocByLocation` «По локации {name}» / `allLocAssistantNote` «Отвечаю по локации {name}» with the active depot label.
- [ ] **Step 4: Run** `npx vitest run src/lib/auth src/components/layout` — PASS. **Step 5: Commit** `feat(locations): пункт «Все локации» в переключателе`.

---

### Task 11: Bulk bar action slot (for «Связанные фирмы»)

**Files:**
- Modify: `src/components/locations/bulk-move-bar.tsx`
- Test: `src/components/locations/bulk-move-bar.test.tsx` (create if absent)

**Interfaces:**
- Produces: `BulkMoveBar` prop `extraActions?: { key: string; label: string; onRun: (ids: string[]) => void }[]`, rendered as buttons in the bar next to «Переместить», disabled when `ids` is empty.

- [ ] **Step 1: Failing test** renders two extra buttons and calls `onRun` with the selected ids. **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS. **Step 5: Commit** `feat(locations): слот действий в панели массового выбора`; send `sydney-75` a one-line note with the prop signature.

---

### Task 12: Guards, guide, seed, verification

**Files:**
- Create: `src/lib/qa/all-scope-loaders.test.ts`, `src/lib/qa/locations-open-links.test.ts`
- Modify: `src/lib/assistant/app-guide.ts` (own section «Все локации»), `scripts/seed-pilot.ts` only if the check below fails (own block), `qa/map.json` via `npm run qa:map`

- [ ] **Step 1: Guard tests.** (a) Files `fleet-view.tsx`, `roster-view.tsx`, `deadlines-server.ts`, `free-vehicles-server.ts`, `absences-server.ts`, `headcount-server.ts`, `driver-away-server.ts`, `extinguisher-query.ts`, `attention-server.ts`, onboarding loaders, `api/lists/[kind]/route.ts`, `api/scheduling/export/route.ts` contain no `.eq("organization_id", ` (all go through scope ids). (b) No file under `src/` contains `/locations/open` inside a `<Link` element, `router.push(`, or `router.replace(`. Failure text explains why.
- [ ] **Step 2: Run** — PASS (after Tasks 5–9).
- [ ] **Step 3: app-guide section:** what «Все локации» is, who sees it, read-only, tap jumps into the depot, which sections ask to pick a location, bell/assistant answer for the active depot, «Основная» reports cover only it. Run `npx vitest run src/lib/assistant` — PASS.
- [ ] **Step 4: Seed check:** after `npm run db:reset && docker restart supabase_kong_kepwise && npm run seed`, Eval Bot is a member of GLS Pilot head and Depot Süd with fleet+hr, petru only head; else add to own seed block.
- [ ] **Step 5: Full checks:** `npm run lint`, `npm run test:run`, `npm run build`, `npm run qa:map`, `npm run qa:routes`, `npm run qa:rls`, `npm run qa:grants`, `npm run qa:timing` (fleet/employees desktop vs main baseline).
- [ ] **Step 6: Browser check on prod build** (`next build && next start`): eval — switch to «Все локации», fleet chips 2 depots, tap S vehicle → header shows Depot Süd and card opens, browser Back shows depot list; try `/worktime` → pick screen → choose → worktime of that depot; `/tools` → «Выйти» visible; reports hub greys; Excel list has «Локация». petru — no item. Phone width and desktop. Screenshots only where they prove the result; delete artifacts after.
- [ ] **Step 7: Agents:** `integration-seams` over the branch, `security-guard` on `/locations/*` and `depots.ts`, `i18n-parity`.
- [ ] **Step 8: Commit** `test(locations): сторожа общего режима, справочник ассистента`.
