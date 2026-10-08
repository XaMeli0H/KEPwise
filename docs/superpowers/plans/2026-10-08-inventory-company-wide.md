# Company-wide Inventory Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One inventory per company: every inventory row lives on the head org, each company location is an auto-created "location place" with rooms under it, shared places sit at top level, and a person sees a location place (and its rooms and items) only if they are a member of that location.

**Architecture:** Four migrations (240 schema + data + RLS, 241 item/place functions + storage, 242 counts, 243 linked-company transfers) move all new inventory rows to the head org and replace per-org checks with place-visibility helpers (`inventory_visible_place_ids()` / `inventory_editable_place_ids()`). Old counts stay on their location because the seal hashes `organization_id` and `count_no`. On the TypeScript side one helper `inventoryOrgId(session)` replaces `session.organization.id` in every inventory read/write, a pure `place-tree.ts` builds labels and the tree, and the inventory guard stops refusing in «Все локации».

**Tech Stack:** Supabase Postgres (plpgsql, RLS, Storage policies), Next.js 16 App Router (server actions, route handlers, proxy.ts), vitest, psql smoke scripts.

**Spec:** `docs/superpowers/specs/2026-10-08-inventory-company-wide-design.md` — read it in full before any task; decisions there are numbered and referenced below as «spec §N / decision N».

## Global Constraints

- Migration numbers **240, 241, 242, 243**, timestamps `20261008130000`, `…131000`, `…132000`, `…133000`. Before creating, run `git fetch && git ls-tree --name-only origin/main supabase/migrations | tail -3` and `ls supabase/migrations | tail -3`; if 240+ is taken, stop and ask.
- Redefinitions start from the **latest** body: 224 for count/item functions, **238** for `inventory_dispose_item`, `inventory_restore_item`, `inventory_resolve_item`, `inventory_resolve_code`, transfer functions (`docs/superpowers/coordination/2026-10-07-linked-companies-vs-locations.md` § 2); `delete_organization_cascade` from 232:2303; `create_depot` is NOT touched (the trigger on `organizations` replaces it).
- Every new security-definer function: `set search_path = public`, «who am I» = `public.verified_uid()` (197), `revoke all … from public, anon, authenticated` then explicit `grant execute … to authenticated` only for client-callable ones.
- Helper `inventory_org_label(p_org)` (224:249) is THE label rule for a location (decision 8): head → `location_name`, else company name; depot → name. Never a translated «Основная» in DB snapshots or exports.
- Snapshot label of a place (`place_name` in events / count lines / entries): `"<location label> · <room>"` when the company has >1 location at that moment, else `"<room>"`; location place → `<location label>`; shared → its name. Separator is ` · ` (U+00B7 with spaces).
- Server-action refusals: `throw new ActionError("<code>")`, code in `KNOWN_ACTION_ERRORS` (`src/lib/i18n/action-errors.ts`). DB error codes map via `src/lib/actions/explain-error.ts`.
- Growing tables via `readAll` (`src/lib/supabase/paged.ts`) with `.order().range()`; never a bare select on items/events/lines.
- i18n only via `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`, prefix `inv*`, tone «ты», terms per `docs/i18n-glossary.md` (DE: «Ort» for place, «Standort» for location).
- `.delete()` where the result matters → `.select("id")` and check the count.
- Commits: author `XaMeli0H <dizertot@gmail.com>`, trailer `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`; commit by explicit file list (never `git add -A`); **no push**.
- After each migration task: `npm run db:reset` → `docker restart supabase_kong_kepwise` → `npm run seed` (skill `local-stack`).

## Review Focus

1. **Depot-only member** (member of Berlin only, inventory edit, not head member) uploads an item photo, signs/leads nothing, counts a Berlin line in a company count → every step succeeds; no silent zero-row writes. Tests: Task 2 smoke `depot_only_photo_policy`, Task 3 smoke `depot_counter_records_own_line`.
2. **Hidden place leaks** — a Berlin item's number typed in a Potsdam-only user's form, import, count «add found item», QR scan → «номер занят в фирме» / «вещь в локации, где ты не состоишь», never the place or item name. Tests: Task 2 smoke `hidden_number_no_label`, Task 7 `inventory-rows.test.ts` `hidden number is a row error`.
3. **Import rollback of a pre-240 run** (run on depot org, items now on head) → items and places removed, counts reported. Test: Task 7 `import-archive` test `rollback finds items by company`.
4. **Company with one location** → flat place list, no «Firma · » prefix on screens or in new snapshots. Tests: Task 4 `place-tree.test.ts` `single location is flat`; Task 1 smoke `single_location_snapshot`.
5. **Room created during an open count** in a counted location → appended to `place_ids`, item can be added there; room in a non-counted location → not appended. Test: Task 3 smoke `room_appended_to_open_count`.

---

### Task 1: Migration 240 — schema, data move, visibility helpers, table RLS, location places, depot deletion

**Files:**
- Create: `supabase/migrations/20261008130000_240_inventory_company_wide.sql`
- Modify: `src/types/inventory.ts` (`InventoryPlace`), `src/types/database.ts` if it mirrors the table
- Modify: `scripts/inventory-smoke.sql` (scene + new sections), `src/lib/inventory/immutability.guard.test.ts`
- Modify: `src/lib/actions/platform.ts:462` (map `depot_has_inventory`)

**Interfaces:**
- Produces (SQL):
  - columns `inventory_places.kind text not null check (kind in ('location','room','shared'))`, `location_org_id uuid references organizations(id)`, `parent_place_id uuid references inventory_places(id)` (both FK default `no action`); `name` nullable with CHECKs per spec §3.1.
  - `public.inventory_company_of(p_org uuid) returns uuid` — `coalesce(parent_id, id)`.
  - `public.inventory_visible_place_ids() returns setof uuid`, `public.inventory_editable_place_ids() returns setof uuid` (spec §3.3), granted to `authenticated`.
  - `public.inventory_place_label(p_place uuid) returns text` — snapshot label rule (Global Constraints).
  - `public.inventory_location_count(p_company uuid) returns integer` — orgs in the company.
  - trigger `inventory_data_head_only` on places, items, events, counts, count_lines, count_entries, count_signatures, count_report_hashes: on INSERT and UPDATE OF `organization_id` raise `inventory_head_only` unless `organization_id` is a head org. Old counts are closed or annulled after step 1, so nothing new is ever inserted under a depot; existing depot rows are untouched (trigger doesn't fire on other updates).
  - trigger `organizations_inventory_location_place` AFTER INSERT on `organizations`: insert `(organization_id = company head, kind 'location', location_org_id = new.id)`.
  - `delete_organization_cascade` refuses a depot with `depot_has_inventory` (errcode `2BP01`) per spec §4, with a `DETAIL` of `items` or `records` so the UI can pick the text.

- [ ] **Step 1: Extend the smoke scene.** In `scripts/inventory-smoke.sql` add a third org «Smoke Ost» (depot) and user **B — Bea**: inventory edit in Smoke Süd only (not head). Add sections (each `do $$ … raise exception 'SMOKE FAIL [label]: …' $$`) that FAIL now:
  - `location_places_exist` — each of Zentrale, Süd, Ost has exactly one `kind='location'` place, all with `organization_id` = head.
  - `old_places_became_rooms` — as postgres, with `session_replication_role = replica` insert a pre-240-shaped place + item on Süd (`organization_id = Süd`), reset the role, call `inventory_240_move_org_data(Süd)` (Step 3); assert the place is `kind='room'` under Süd's location place with head org, the item is on head with the same `place_id`, and a second call changes nothing.
  - `bea_sees_sued_not_zentrale` — as B: `select count(*) from inventory_places where kind='location'` = 1 (Süd); items in a Zentrale room invisible; items in a shared place visible.
  - `head_only_trigger` — as L: inserting a place with `organization_id = Süd` raises `inventory_head_only`.
  - `single_location_snapshot` — in Fremd GmbH (one location) `inventory_place_label(room)` = room name without prefix; in Smoke `= 'Zentrale · Lager'`.
  - `depot_has_inventory` — `delete_organization_cascade(Ost)` with an item in an Ost room raises `depot_has_inventory`; with only an empty room it succeeds and removes the location place and room.

- [ ] **Step 2: Run smoke to verify it fails**

Run: `PGPASSWORD=postgres psql -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 54322 -U postgres -f scripts/inventory-smoke.sql`
Expected: `SMOKE FAIL [location_places_exist]` (or a missing-column error).

- [ ] **Step 3: Write migration 240** in this order (spec §8):
  1. Annul open counts of all companies: `status='annulled'`, `annul_reason='Umstellung auf firmenweites Inventar (240)'`, `annulled_at=now()`, `annulled_by=null` under the flags the 224 guard requires; `audit_log` row per count (actor null).
  2. `drop index inventory_places_name_key`.
  3. Columns + CHECKs (add `kind` with default `'room'` for the backfill, then drop the default).
  4. Data step as `inventory_240_move_org_data(p_org uuid)` (security definer, revoked from everyone, kept for the smoke): for org `p_org` — create its location place if missing; set its existing places `kind='room'`, `parent_place_id` = that location place, `location_org_id = p_org`, `organization_id` = head; move its items and their events to head (`company_id` unchanged). Call it for every organization (heads first). Idempotent: places already `kind in ('location','room','shared')` with head org are skipped.
  5. New unique indexes: rooms `(parent_place_id, lower(btrim(name))) where kind='room' and archived_at is null`; shared `(organization_id, lower(btrim(name))) where kind='shared' and archived_at is null`; location `(location_org_id) where kind='location'`; index `(organization_id, location_org_id)`.
  6. `inventory_places_guard` extended: shape (parent is `location` of the same `location_org_id`; for `room` copy `location_org_id` from the parent on INSERT), `location_org_id` in the same company, location place: refuse UPDATE of `name/archived_at` and DELETE unless `kepwise.org_delete` is set (raise `place_is_location`); `kind/location_org_id/parent_place_id` immutable unless `kepwise.inventory_rpc` is set.
  7. Helpers (Interfaces), `inventory_data_head_only`, organizations trigger.
  8. Column `inventory_counts.company_wide boolean not null default false` (old rows keep `false`; 242's `inventory_start_count` sets `true`; immutable in `inventory_counts_guard`). Policies: drop and recreate table policies of `inventory_places`, `inventory_items`, `inventory_events`, `inventory_counts`, `inventory_count_lines`, `inventory_count_entries`, `inventory_count_signatures`, `inventory_count_report_hashes` per the spec §3.3 table, branching «new/old» on the count's `company_wide`. Column grants: places INSERT gets `kind, parent_place_id`; UPDATE stays `name, note, archived_at`.
  9. `delete_organization_cascade` (body from 232:2303) + `depot_has_inventory` check: items in places with `location_org_id = depot`, rows in the five count tables with `organization_id = depot`, count lines/entries referencing the depot's places, items whose `photo_path`/`receipt_path` starts with `<depot>/`. Under `kepwise.org_delete` delete the depot's empty rooms and location place.

- [ ] **Step 4: Run reset + smoke to verify it passes**

Run: `npm run db:reset && docker restart supabase_kong_kepwise && PGPASSWORD=postgres psql -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 54322 -U postgres -f scripts/inventory-smoke.sql`
Expected: new sections pass; sections that exercise 224 functions on depot orgs fail — mark them `-- TODO 241/242` only if they are rewritten in Tasks 2–3 (list them in the commit message).

- [ ] **Step 5: Update guard test** `immutability.guard.test.ts`: assert 240 defines `inventory_data_head_only`, `organizations_inventory_location_place`, `depot_has_inventory`, and that places UPDATE grant is still exactly `(name, note, archived_at)`. Run `npx vitest run src/lib/inventory/immutability.guard.test.ts` → PASS.

- [ ] **Step 6: Types + platform.** `InventoryPlace` gets `kind: "location" | "room" | "shared"`, `location_org_id: string | null`, `parent_place_id: string | null`, `name: string | null`; `InventoryCount` gets `company_wide: boolean`. In `platform.ts` `deleteOrganization` map `depot_has_inventory` → `ActionError("errDepotHasInventory")` (key added in Task 10). `npx tsc --noEmit` → only errors in files owned by later tasks (note them).

- [ ] **Step 7: Run `migration-guard` agent on 240, fix findings, commit**

```bash
git add supabase/migrations/20261008130000_240_inventory_company_wide.sql scripts/inventory-smoke.sql src/types/inventory.ts src/lib/inventory/immutability.guard.test.ts src/lib/actions/platform.ts
git commit -m "feat(inventory): 240 — инвентарь на голове, места-локации, видимость по членству"
```

---

### Task 2: Migration 241 — item and place functions, storage for item files

**Files:**
- Create: `supabase/migrations/20261008131000_241_inventory_company_functions.sql`
- Modify: `scripts/inventory-smoke.sql`, `src/lib/inventory/immutability.guard.test.ts`, `src/lib/qa/linked-companies-db.test.ts:257-266`

**Interfaces:**
- Consumes: Task 1 helpers.
- Produces (SQL, client-callable unless noted):
  - `inventory_require_place(p_place uuid, p_level text) returns uuid` (internal) — returns the head id; `'view'` → place in visible ids else `not_found`; `'edit'` → in editable ids else `no_right`; `'direct'` → also direct member of some location of the company else `support_session_forbidden`.
  - `inventory_item_for_write(p_item uuid)` (internal, from 224:316) → checks via the item's place.
  - `inventory_move_item(p_item uuid, p_place uuid, p_detail text, p_note text)` — signature from 224:492 unchanged; both places editable; event `moved` with `inventory_place_label` snapshots and, when `location_org_id` differs, `from_org_id/to_org_id` + `inventory_org_label` names.
  - `inventory_relocate_place(p_place uuid, p_kind text, p_location_org uuid) returns void` — `p_kind in ('room','shared')`; place not `location`; editable before; target location place editable (for `room`); refuse `place_in_count` if the place or any of its items is in an open count; refuse `place_name_taken`; under `kepwise.inventory_rpc` update `kind/parent_place_id/location_org_id`; one `moved` event per item (same place id, labels before/after).
  - `inventory_book_quantity`, `inventory_set_missing`, `inventory_dispose_item` (238 body), `inventory_restore_item` (238 body; place must be editable instead of «same org»), `inventory_delete_item` — signatures unchanged, rights via the item's place.
  - `inventory_resolve_item` / `inventory_resolve_code` (238 bodies) — return `can_open` = item's place visible; `organization_id` = head; `location_label` = label of the place's location when not visible and the caller is a member of some company location; else `null`.
  - `inventory_import_numbers(p_org uuid, p_numbers text[])` — returns numbers taken in the company in places **not visible** to the caller (label always null).
  - `drop function inventory_move_item_to_location(uuid, uuid, uuid, text)`.
  - Storage (`documents`): permissive INSERT/DELETE for `<head>/inventory/<item>/…` when `<item>` exists with `place_id in inventory_editable_place_ids()` and `<head>` is its org; replace restrictive policy 223:1382 so it accepts either the old rule or this one.

- [ ] **Step 1: Smoke sections that fail now:** `bea_moves_sued_to_shared` (B moves an item from a Süd room to a shared place → event has `to_place_name` = shared name), `bea_cannot_move_into_zentrale` (`no_right`), `relocate_place_room_to_shared` (L; all items get a `moved` event; place `kind='shared'`), `relocate_place_blocked_in_count`, `hidden_number_no_label` (B: `inventory_import_numbers(Süd, [Zentrale item number])` returns the number with null label; `inventory_resolve_code` for a Zentrale item returns `can_open=false`, `location_label='Zentrale'`), `depot_only_photo_policy` (as B with storage claims: insert object `<head>/inventory/<Süd item>/p.jpg` succeeds; `<head>/inventory/<Zentrale item>/p.jpg` refused), `move_to_location_gone` (`to_regprocedure('public.inventory_move_item_to_location(uuid,uuid,uuid,text)') is null`).
- [ ] **Step 2: Run smoke** → `SMOKE FAIL [bea_moves_sued_to_shared]`.
- [ ] **Step 3: Write 241** (bodies from 224/238 as listed; only the rights lines, the place-org lines and snapshot labels change).
- [ ] **Step 4: Reset + smoke** → item/place sections PASS.
- [ ] **Step 5: Tests.** `immutability.guard.test.ts`: replace `inventory_move_item_to_location` expectations with «dropped in 241»; add `inventory_relocate_place` to the RPC-flag list. `linked-companies-db.test.ts:257-266`: the «238 doesn't redefine move_item_to_location» assertion becomes «241 drops it». `npx vitest run src/lib/inventory src/lib/qa/linked-companies-db.test.ts` → PASS.
- [ ] **Step 6: `migration-guard` on 241, commit** (`feat(inventory): 241 — права по месту, «Изменить, где место», файлы на голове`).

---

### Task 3: Migration 242 — counts on the company

**Files:**
- Create: `supabase/migrations/20261008132000_242_inventory_company_counts.sql`
- Modify: `scripts/inventory-smoke.sql`, `src/lib/inventory/immutability.guard.test.ts`

**Interfaces:**
- Consumes: Tasks 1–2.
- Produces (SQL):
  - `inventory_count_full_view(p_count uuid) returns boolean`, `inventory_count_leader(p_count uuid) returns boolean`, `inventory_count_counter(p_count uuid, p_place uuid) returns boolean` (spec §3.3), granted to `authenticated` (used by policies and TS).
  - `inventory_start_count(p_org, p_title, p_method, p_reference_date, p_place_ids, p_blind, p_instruction)` — same signature; `p_org` = any company org → head; `p_place_ids` required non-empty (`places_required`); expands location places to their non-archived rooms; every place must be editable; advisory lock `'inventory_counts:'||head`; `count_no = max over all orgs of the company + 1`; `company_wide = true`.
  - Counter functions (`inventory_record_entry`, `inventory_add_item_during_count`, `inventory_move_item_here`, `inventory_withdraw_added_line`, `inventory_link_same_item`) → `inventory_count_counter(count, line place)`; found place must be in `place_ids` and visible.
  - Leader functions (`inventory_mark_rest_missing`, `inventory_set_count_status`, `inventory_set_line_resolution`, `inventory_add_signature`, `inventory_mark_signature_unable`, `inventory_void_signature`, `inventory_close_count`, `inventory_annul_count`) → `inventory_count_leader`. Signer: active member of any company location. Signature path `<head>/inventur/<count>/…`. In `inventory_close_count` drop the `snapshot_changed` org check (224:1810), keep place checks.
  - All of the above keep the 224 behaviour for rows with `company_wide = false` (old counts can only be read — they are closed or annulled after 240).
  - `inventory_counts_guard`: while `status in ('counting','review')` allow UPDATE of `place_ids` only as an append of rooms whose parent is in `place_ids`.
  - Trigger AFTER INSERT on `inventory_places` (`kind='room'`): append to the open company count if the parent location place is in its `place_ids`.
  - Policies on lines/entries/signatures/report_hashes branch on the count's `company_wide` (spec §3.3); storage `signatures`: replace restrictive 223:1395 and add permissive for `<head>/inventur/<count>/` with `inventory_count_leader`; read → `inventory_count_full_view`.

- [ ] **Step 1: Smoke sections that fail now:** `one_open_per_company` (L starts in Zentrale; D cannot start in Süd → `count_open`), `depot_counter_records_own_line` (B records an entry on a Süd line; on a Zentrale line → `no_right`; B's `select` of lines sees only Süd lines), `leader_needs_full_view` (B `inventory_close_count` → `no_right`; L closes → ok), `room_appended_to_open_count` (L creates a room in Süd while the count includes the Süd location place → `place_ids` contains it; a room created in Ost (not counted) is not appended), `numbering_continues` (new count_no = old max + 1), `old_count_readable_by_location` (an old closed count on Süd readable by D, not by C), `signature_path_head` (L uploads `<head>/inventur/<count>/leader-….png`; B refused).
- [ ] **Step 2: Run smoke** → fails at `one_open_per_company` or `depot_counter_records_own_line`.
- [ ] **Step 3: Write 242.**
- [ ] **Step 4: Reset + full smoke** → `INVENTORY SMOKE OK`.
- [ ] **Step 5: Guard test** — signer membership rule and `company_wide` branch asserted; `npx vitest run src/lib/inventory` → PASS.
- [ ] **Step 6: `migration-guard` on 242, commit** (`feat(inventory): 242 — пересчёт фирмы, считающий и руководитель`).

---

### Task 4: Session helpers, place tree, guard, «Все локации»

**Files:**
- Create: `src/lib/inventory/org.ts`, `src/lib/inventory/place-tree.ts`, `src/lib/inventory/place-tree.test.ts`
- Modify: `src/lib/inventory/require-server.ts`, `src/lib/inventory/label-profiles-server.ts:11-13`, `src/lib/auth/scope.ts:105-124`, `src/lib/auth/scope.test.ts:294,309`, `src/lib/actions/all-scope-refusal.test.ts:144`

**Interfaces:**
- Produces:
  - `inventoryOrgId(session: OrgSessionContext): string` in `org.ts` — `session.company?.id ?? companyIdOf(session.organization)`; `labelProfileOrgId` becomes a re-export of it.
  - `canEditInventory(session: SessionContext): boolean` in `org.ts` — `moduleEditRightIgnoringScope(session, "inventory") && canWrite(session)`.
  - `requireInventoryEdit()` — same signature; uses `canEditInventory`; refusal: no right → `refuseEdit(session, "errNoRightsHere")` without the all-scope branch; read-only billing → `SubscriptionReadOnlyError`.
  - `place-tree.ts`:
    ```ts
    export type PlaceRow = Pick<InventoryPlace, "id" | "kind" | "name" | "note" | "archived_at" | "location_org_id" | "parent_place_id">;
    export type LocationInfo = { orgId: string; label: string };     // label = inventory_org_label rule
    export type PlaceNode = PlaceRow & { label: string; fullLabel: string; children: PlaceNode[] };
    export function buildPlaceTree(places: PlaceRow[], locations: LocationInfo[]): { multiLocation: boolean; roots: PlaceNode[] };
    export function placeFullLabel(place: PlaceRow, byId: Map<string, PlaceRow>, locations: LocationInfo[], multiLocation: boolean): string;
    export function expandPlaceIds(selected: string[], places: PlaceRow[]): string[]; // location → + its non-archived rooms
    ```
    `multiLocation` = `locations.length > 1` where `locations` are ALL company locations (not only visible ones). Single location → `roots` = rooms of the head location place + shared places + the location place itself only if it holds items (label = company label). Order: location places by label, then shared by name; children by name.
  - `allScopePathAllowed` admits `/inventory` and `/inventory/*`.
  - `locationLabelsForCompany(session): Promise<LocationInfo[]>` in a new `src/lib/inventory/locations-server.ts` — all company orgs via the admin client (`company_org_ids`) mapped with the label rule; ids only from `inventoryOrgId(session)`.

- [ ] **Step 1: Write failing tests** `place-tree.test.ts`: `single location is flat` (rooms + shared at root, labels without prefix), `multi location nests rooms` (`fullLabel` = `"Potsdam · Склад"`), `head label is company name` (location label passed through untouched — no «Основная»), `expandPlaceIds adds rooms but not archived ones`, `invisible location places absent` (tree built only from given rows). `scope.test.ts`: `/inventory` and `/inventory/places` allowed in all-scope.
- [ ] **Step 2: Run** `npx vitest run src/lib/inventory/place-tree.test.ts src/lib/auth/scope.test.ts` → FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same → PASS; `npx vitest run src/lib/actions/all-scope-refusal.test.ts` updated so inventory actions are no longer expected to refuse → PASS.
- [ ] **Step 5: Commit** (`feat(inventory): дерево мест, орг инвентаря, «Все локации» для инвентаря`).

---

### Task 5: Registry, places and items — queries, actions, files, QR

**Files:**
- Modify: `src/lib/inventory/query.ts`, `src/lib/actions/inventory.ts`, `src/lib/actions/uploads.ts:110-169`, `src/lib/inventory/paths.ts`, `src/lib/inventory/files-server.ts`, `src/lib/inventory/resolve.ts`, `src/app/(app)/i/[id]/page.tsx`, `src/lib/inventory/labels.ts`, `src/lib/linked/history-server.ts:88-119`
- Delete: `src/lib/inventory/relocate-targets.ts`, `src/lib/actions/inventory-qr.ts`, `src/components/inventory/relocate-dialog.tsx` (and their tests)
- Test: `src/lib/inventory/resolve.test.ts`, `src/app/(app)/i/[id]/page.test.ts`, `src/lib/inventory/paths.test.ts`, new `src/lib/actions/inventory-places.test.ts`

**Interfaces:**
- Consumes: Task 4 (`inventoryOrgId`, `buildPlaceTree`, `locationLabelsForCompany`), Task 2 RPCs.
- Produces:
  - `loadPlaces(session): Promise<{ tree: ReturnType<typeof buildPlaceTree>; counts: Map<string, { active: number; total: number }> }>` — the `orgId?` parameter is removed. Every query in `query.ts` uses `.eq("organization_id", inventoryOrgId(session))` and relies on RLS for visibility.
  - `createPlace(input: { kind: "room" | "shared"; parentPlaceId?: string; name: string; note?: string })` — inserts `organization_id = inventoryOrgId(session)`.
  - `relocatePlace(placeId: string, target: { kind: "shared" } | { kind: "room"; locationOrgId: string })` → RPC `inventory_relocate_place`.
  - `moveItem` unchanged signature; `moveItemToLocation` removed.
  - `inventoryItemFolder(orgId, itemId)` unchanged; callers pass `inventoryOrgId(session)` (new uploads → head).
  - `resolveDecision(r, …)` returns `"open" | "hidden" | "foreign" | "none"`; no `"switch"`.

- [ ] **Step 1: Failing tests:** `inventory-places.test.ts` (mock supabase like neighbouring action tests): `createPlace room inserts head org and parent`, `relocatePlace maps place_in_count to invErrPlaceInCount`; `resolve.test.ts`: `hidden item gives location label, no switch`; `paths.test.ts`: head folder accepted for upload ref check.
- [ ] **Step 2: Run** `npx vitest run src/lib/actions/inventory-places.test.ts src/lib/inventory` → FAIL.
- [ ] **Step 3: Implement.** In `uploads.ts` target `inventory_file`: folder `<inventoryOrgId>/inventory/<id>/`, owner check `.eq("organization_id", inventoryOrgId(session))`. `files-server.ts` row read by head org. `history-server.ts` `findRecordOrg` for inventory items returns the head and place label via `inventory_place_label` semantics (use `placeFullLabel`). Remove `relocated` only from action menus, keep in `labels.ts`.
- [ ] **Step 4: Run** → PASS; `npx tsc --noEmit` → no errors in these files.
- [ ] **Step 5: Commit** (`feat(inventory): реестр и места фирмы, перемещение между локациями`).

---

### Task 6: Places and item UI

**Files:**
- Modify: `src/app/(app)/inventory/places/page.tsx`, `src/components/inventory/places-manager.tsx`, `src/components/inventory/place-picker.tsx`, `src/components/inventory/move-dialog.tsx`, `src/components/inventory/item-form.tsx:236`, `src/components/inventory/item-files.tsx:62`, `src/app/(app)/inventory/page.tsx`, `src/app/(app)/inventory/new/page.tsx`, `src/app/(app)/inventory/[id]/page.tsx` (drop `relocate` sheet 130-144, 333, 437; `canEdit` → `canEditInventory`), `src/app/(app)/inventory/[id]/edit/page.tsx`
- Create: `src/components/inventory/relocate-place-dialog.tsx`

**Interfaces:**
- Consumes: Task 5 `loadPlaces`, `createPlace`, `relocatePlace`; Task 4 `PlaceNode`, `canEditInventory`.
- Produces: `PlacePicker` props `{ tree: { multiLocation: boolean; roots: PlaceNode[] }; value: string | null; onChange(id: string): void; allowCreate?: { locations: LocationInfo[] } }` — rows show `fullLabel` when `multiLocation`.

- [ ] **Step 1:** Places page renders the tree (spec §4): location places with 📍 and their rooms, «Добавить комнату» per location place, «Добавить общее место» below, «Изменить, где место» in the menu of rooms/shared places (dialog: radio «Общее место фирмы» / «Комната локации» + location select of locations where the user is a member). Location place: no rename/archive/delete. Single location: flat list and «Добавить место» creates a room of the head location place.
- [ ] **Step 2:** Item page: remove «В другую локацию»; «Переместить» uses the tree picker across all visible places; «Передать в фирму» keeps its menu position.
- [ ] **Step 3: Visual check** under a depot-only user (seed from Task 9 or a temporary member) on the dev server — places tree, picker, move across locations, all-locations mode shows edit buttons. Screenshot to `.context/inventory-places.png`.
- [ ] **Step 4:** `npm run lint && npx tsc --noEmit` → clean for these files.
- [ ] **Step 5: Commit** (`feat(inventory): дерево мест, «Изменить, где место» в интерфейсе`).

---

### Task 7: Counts — TS and UI

**Files:**
- Modify: `src/lib/inventory/count-query.ts`, `src/lib/actions/inventory-counts.ts`, `src/app/(app)/inventory/counts/**` (list, new, `[id]`, `[id]/count`, `[id]/close`, `count-data.ts`), `src/lib/inventory/count-screen-data.ts`, `src/components/inventory/count-screen.tsx`, `src/components/inventory/count-review.tsx`, `src/lib/inventory/seal-server.ts`, `src/app/api/inventory/counts/[id]/protocol/route.ts`, `src/lib/inventory/protocol-doc.ts:43,684`
- Test: `src/lib/inventory/protocol-doc.test.ts`, `src/lib/inventory/seal-server.test.ts`, new `src/lib/inventory/count-roles.test.ts`

**Interfaces:**
- Consumes: Task 3 RPCs and `inventory_count_full_view/leader/counter`; Task 4 `expandPlaceIds`.
- Produces:
  - `loadCounts(session)` — new counts by head org + old counts by `session.depots` org ids (RLS filters), merged by `started_at desc`; each row carries `locationLabel: string | null` (old only).
  - `loadCount(session, id)` — reads by the count's own `organization_id` (fetched first), not by the session org; returns `role: "leader" | "counter" | "viewer"` from the two RPCs.
  - `countRoleView(role, lines)` pure in `count-roles.ts`: counter sees lines of visible places only, no close/sign/annul buttons.
  - Start form: «Все мои места» preselects location places of `session.depots`; shared places in a separate block; sends `expandPlaceIds(selected, places)`.
  - Protocol: «Standort» fact → distinct `place_name` snapshots of lines; `inventurSignatureFolder(count.organization_id, id)` (head for new, depot for old); seal unchanged.
  - Open-count banner: number, `started_by_name`, date, visible place labels + «и ещё N мест».

- [ ] **Step 1: Failing tests:** `count-roles.test.ts` (`counter cannot close`, `viewer of all places opens protocol`), `protocol-doc.test.ts` (`places fact from line snapshots`), `seal-server.test.ts` (`old count seal unchanged` — seal of a fixture with depot org id equals the stored hash).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** `npx vitest run src/lib/inventory` → PASS.
- [ ] **Step 5: Visual check:** as office (leader) start a company count, as depot-only member count own line, see no close button; close as office; open protocol PDF. Screenshot `.context/inventory-count-depot.png`.
- [ ] **Step 6: Commit** (`feat(inventory): пересчёт фирмы — роли считающего и руководителя`).

---

### Task 8: Import, rollback, template, Steuerberater export, reminders

**Files:**
- Modify: `src/lib/actions/import.ts:1483-1602`, `src/lib/import/inventory-server.ts`, `src/lib/import/inventory-rows.ts`, `src/app/api/import/analyze/route.ts:282,336-340`, `src/app/api/import/template/route.ts`, `src/lib/import/export-rows.ts:187-240`, `src/lib/actions/import-archive.ts:138,314,553-633`, `src/lib/inventory/export-rows-server.ts`, `src/lib/inventory/export-rows.ts`, `src/lib/inventory/export-rows-document.ts`, `src/app/api/inventory/{export,labels}/route.ts`, `src/lib/reminders/query.ts:272,320,348,493-501,686-787`, `src/lib/reminders/inventory-block.ts`, `src/lib/dashboard/scoped-reminders.ts:42`
- Test: `src/lib/import/inventory-rows.test.ts`, `src/lib/import/inventory-round-trip.test.ts`, `src/lib/actions/import-archive.test.ts` (or nearest), `src/lib/inventory/export-rows*.test.ts`, `src/lib/reminders/inventory-block.test.ts`, `src/lib/dashboard/scoped-reminders.test.ts`

**Interfaces:**
- Consumes: Task 4 `buildPlaceTree`, `placeFullLabel`, `inventoryOrgId`; Task 2 `inventory_import_numbers`.
- Produces:
  - `resolveImportPlace(cell: string, tree): { placeId } | { createRoom: { locationOrgId; name } } | { error: "invImpErrPlaceAmbiguous" | "invImpErrLocationUnknown" }` in `inventory-rows.ts` (spec §7 import rules; single location → unknown word creates a head room).
  - Hidden-number row error `invImpErrNumberTakenCompany`; prefix logic and `*TakenOther*` removed.
  - Rollback: items/places looked up by `inventoryOrgId(session)` + ids recorded in the run, not by the run's org.
  - Export: column «Ort» = full label; header lists location places without access; last count per item from lines across old and new counts.
  - Reminders: below-minimum one row per company, key `inventory-min`, details grouped by place full label; «пересчёт открыт дольше 7 дней» — one row per company, shown only when `inventory_count_leader(count)` is true for the viewer; `scoped-reminders` treats `inventory-` keys as company-level.

- [ ] **Step 1: Failing tests:** `inventory-rows.test.ts`: `one word matching a room in exactly one location`, `ambiguous word is a row error`, `hidden number is a row error`, `single location unknown word creates head room`; rollback test `rollback finds items by company`; `export-rows.test.ts`: `Ort column uses full label`, `last count from lines of old and new counts`; `inventory-block.test.ts`: `one row per company`; `scoped-reminders.test.ts`: `inventory reminder appears once across depots`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** `npx vitest run src/lib/import src/lib/inventory src/lib/reminders src/lib/dashboard src/lib/actions` → PASS.
- [ ] **Step 5: Commit** (`feat(inventory): импорт, откат, выгрузка и напоминания по фирме`).

---

### Task 9: Migration 243 + TS — linked-company transfers

**Files:**
- Create: `supabase/migrations/20261008133000_243_inventory_company_transfers.sql`
- Modify: `src/lib/actions/company-transfers.ts:83-98,398-449,469-524`, `src/lib/actions/company-transfer-options.ts:36-68`, `src/lib/linked/transfer-paths.ts`, `src/components/linked/transfer-sheet.tsx`, `scripts/linked-companies-smoke.sql`, `docs/superpowers/coordination/2026-10-07-linked-companies-vs-locations.md`
- Test: `src/lib/actions/company-transfers.test.ts`, `company-transfer-options.test.ts`, `src/components/linked/transfer-sheet.test.tsx`

**Interfaces:**
- Produces (SQL): `inventory_transfer_preview(p_item uuid, p_target uuid, p_place uuid, …)` and `transfer_inventory_item_to_company(…)` — signatures from 238 unchanged; `p_target` = any org of the receiving company → head; rights: source item's place editable; target place in the receiver's `inventory_editable_place_ids()`; landing org = receiver head; copied-file prefix `<receiver head>/inventory/<dest>/`. `company_transfers` SELECT policy for inventory rows: item (source or dest) visible to the caller.
- Produces (TS): `transferTargets` lists **companies** (one entry per linked company where the user has inventory edit in some location) instead of locations; target places come from the receiver's tree.

- [ ] **Step 1:** Smoke sections in `linked-companies-smoke.sql` fail: depot-only member of company B receives an item into a B depot room; history visible to that member.
- [ ] **Step 2: Run** `PGPASSWORD=postgres psql -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 54322 -U postgres -f scripts/linked-companies-smoke.sql` → FAIL.
- [ ] **Step 3: Write 243 + TS**; append a § to the coordination doc: «240–243 redefine 238 inventory transfer functions; next change starts from 243».
- [ ] **Step 4:** reset + both smokes OK; `npx vitest run src/lib/actions/company-transfers.test.ts src/lib/actions/company-transfer-options.test.ts src/components/linked` → PASS.
- [ ] **Step 5: `migration-guard` on 243, commit** (`feat(inventory): 243 — передача вещи в связанную фирму по местам`).

---

### Task 10: Seeds, texts, assistant guide, QA map

**Files:**
- Modify: `src/lib/demo/seed.ts:1139-1192`, `scripts/seed-pilot.ts:4546-4910,5270-5290`, `scripts/qa-demo.ts:158,164`, `src/lib/i18n/messages.ts` (via `i18n:add` and removal of dead keys in all 6 locales), `docs/i18n-glossary.md` + `src/lib/i18n/glossary.ts` if a term changes, `src/lib/assistant/app-guide.ts` (2146, 2191, 2213-2218, 2231-2253, 2394-2433, 3362), `qa/map.json` (regenerate)

- [ ] **Step 1: Seeds.** Demo: places as rooms of the location places (head «KEPwise Demo» and depot Potsdam), one shared place «Garage», items on head; a room in a depot where the demo employee is not a member. Pilot seed: same shape, one company count created via `inventory_start_count` with places of two locations, signatures under `<head>/inventur/…`, an old-shape closed count is not needed. Run `npm run db:reset && docker restart supabase_kong_kepwise && npm run seed` → no errors; demo reset path (`src/lib/demo/reset.ts`) exercised by its test.
- [ ] **Step 2: Texts.** Add keys (6 locales, glossary terms): `invPlacesSubtitle` (rewrite), `invPlaceAddRoom`, `invPlaceAddShared`, `invPlaceRelocate`, `invPlaceRelocateShared`, `invPlaceRelocateRoom`, `invPlaceIsLocation`, `invErrPlaceInCount`, `invErrPlaceNameTaken`, `invErrPlaceIsLocation`, `invImpErrPlaceAmbiguous`, `invImpErrLocationUnknown`, `invImpErrNumberTakenCompany`, `invErrNumberTakenCompany`, `invCountMyPlaces`, `invCountSharedPlaces`, `invCountRoleCounter`, `invCountMorePlaces`, `invQrHiddenLocation`, `errDepotHasInventory`, `errDepotHasInventoryRecords`; rewrite `invCountAllHint`, `invCountScopeAll`, `invCountAlreadyOpen`, `invErrCountOpen`, `invOpenCountBanner`, `invProtoScopeAll`, `invProtoFactLocation`, `invErrNotCompanyMember`, `invExpHint`, `remInvBelowMinTitle`, `remInvBelowMinTitleShort`, `lnkTrNoPlaces`, `lnkTrPickTarget`; delete `invActRelocate`, `invRelocate*`, `invMovedDone`, `invCountOtherLoc*`, `invErrPlaceOtherLocation`, `invErrNumberTakenOther`, `invImpErrTakenOther*`, `invImpPrefix*`, `invQrOtherLocation`, `invQrSwitch` (keep `invEvRelocated`). Map new DB codes in `explain-error.ts` and `KNOWN_ACTION_ERRORS`.
- [ ] **Step 3: Assistant guide** rewritten per spec §7 «Ассистент».
- [ ] **Step 4:** `node scripts/qa-map.mjs` (or `npm run qa:map`), then `npm run test:run` → PASS (messages parity, keys-exist, glossary, app-guide, whats-new untouched).
- [ ] **Step 5: Commit** (`feat(inventory): сиды, тексты и справочник ассистента для общего инвентаря`).

---

### Task 11: Whole-branch verification

- [ ] **Step 1:** `npm run db:reset && docker restart supabase_kong_kepwise && npm run seed`; both smoke scripts → `INVENTORY SMOKE OK` and the linked smoke OK.
- [ ] **Step 2:** `npm run qa:rls && npm run qa:grants && npm run lint && npm run test:run && npm run build` → all green.
- [ ] **Step 3:** Agents: `integration-seams` (plan of 10 tasks), `security-guard`, `i18n-parity`, `slice-check`; fix confirmed findings.
- [ ] **Step 4:** Visual pass in the browser under (a) depot-only employee with inventory edit, (b) office admin, (c) single-location company, (d) «Все локации» — three moments each (empty, mistake, over time) per spec §10. Screenshots in `.context/`.
- [ ] **Step 5:** Prepare release notes with skill `whats-new` (version from `CHANGELOG.md`), but do not ship: hand migrations 240–243 to the owner with the prod pre-check query (counts of items, places, open counts per company) and the «one daytime window» note (spec §8).
