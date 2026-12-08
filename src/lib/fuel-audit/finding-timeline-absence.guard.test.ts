import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: () => ({}) }));

import { canSeeAbsences } from "@/lib/fuel-audit/finding-details-server";
import type { OrgSessionContext } from "@/lib/auth/session";

/**
 * Отпуска и больничные в хронологии читаются служебным клиентом (RLS не работает), поэтому
 * право — в коде: топливо их не открывает, нужен «Персонал», «Отпуска» или админ (08.12.2026).
 */
const session = (module_access: Record<string, string>, is_owner = false) =>
  ({ isPlatformAdmin: false, membership: { is_owner, module_access }, organization: { id: "o" } }) as unknown as OrgSessionContext;

describe("отсутствия в хронологии находки", () => {
  it("только топливо — без отсутствий", () => {
    expect(canSeeAbsences(session({ fuel: "view" }))).toBe(false);
    expect(canSeeAbsences(session({ fuel: "edit", fleet: "edit" }))).toBe(false);
  });

  it("«Персонал», «Отпуска» или админ — с отсутствиями", () => {
    expect(canSeeAbsences(session({ fuel: "view", hr: "view" }))).toBe(true);
    expect(canSeeAbsences(session({ fuel: "view", scheduling: "view" }))).toBe(true);
    expect(canSeeAbsences(session({ admin: "edit" }))).toBe(true);
    expect(canSeeAbsences(session({}, true))).toBe(true);
  });

  it("без права запрос отпусков и больничных не уходит вовсе", () => {
    const src = readFileSync("src/lib/fuel-audit/finding-details-server.ts", "utf8");
    expect(src).toContain("absences: canSeeAbsences(s)");
    expect(src).toContain("const people = !who.absences ? [] :");
  });
});
