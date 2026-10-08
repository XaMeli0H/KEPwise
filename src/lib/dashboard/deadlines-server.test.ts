// Загрузчик шкалы: документы читаются ВСЕ датированные, без отсечки по окну.
// Продлённый HU — новая строка со сроком через два года, за окном; отсеки её
// запрос по `expires_on <= конец окна` — и старая строка горела бы «просрочено»
// (QA 05.10). Подставная база применяет фильтры, поэтому возврат отсечки уронит тест.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/fleet/fleet-view", () => ({ fleetListRight: () => true }));
vi.mock("@/lib/inspection/extinguisher-query", () => ({ getFxDuesByVehicle: async () => new Map() }));

type Row = Record<string, unknown>;
let tables: Record<string, Row[]> = {};
/** Фильтры по организации, как их задал загрузчик: «таблица:in:H,S». */
let orgFilters: string[] = [];

function fakeClient() {
  return {
    from(table: string) {
      const filters: ((r: Row) => boolean)[] = [];
      const b: Record<string, unknown> = {};
      const pass = () => b;
      b.select = pass;
      b.order = pass;
      b.range = pass;
      b.eq = (c: string, v: unknown) => {
        if (c === "organization_id") orgFilters.push(`${table}:eq:${String(v)}`);
        filters.push((r) => r[c] === v);
        return b;
      };
      b.in = (c: string, v: unknown[]) => {
        if (c === "organization_id") orgFilters.push(`${table}:in:${v.join(",")}`);
        filters.push((r) => v.includes(r[c]));
        return b;
      };
      b.not = (c: string, _op: string, v: unknown) => (filters.push((r) => (r[c] ?? null) !== v), b);
      b.lte = (c: string, v: string) => (filters.push((r) => String(r[c]) <= v), b);
      b.gte = (c: string, v: string) => (filters.push((r) => String(r[c]) >= v), b);
      b.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ data: (tables[table] ?? []).filter((r) => filters.every((f) => f(r))), error: null }).then(resolve);
      return b;
    },
  };
}
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeClient() }));

import { loadDeadlines } from "./deadlines-server";

const session = {
  isPlatformAdmin: false,
  organization: { id: "org", timezone: "Europe/Berlin" },
  membership: { is_owner: true, module_access: {} },
  scope: { all: false, eligible: false },
} as unknown as SessionContext;

describe("loadDeadlines", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-05T10:00:00Z"));
    tables = {
      vehicles: [{ id: "v1", plate_number: "KW BL 43", organization_id: "org", is_archived: false }],
      insurance_policies: [],
      vehicle_documents: [
        { vehicle_id: "v1", doc_type: "tuv_hu", expires_on: "2026-09-30", organization_id: "org" },
        // Продление: новая строка, срок за окном шкалы.
        { vehicle_id: "v1", doc_type: "tuv_hu", expires_on: "2028-09-30", organization_id: "org" },
      ],
    };
  });
  afterEach(() => vi.useRealTimers());

  it("обычный режим: читает ровно активную локацию, сроки несут её id", async () => {
    orgFilters = [];
    tables.vehicle_documents = [{ vehicle_id: "v1", doc_type: "tuv_hu", expires_on: "2026-10-20", organization_id: "org" }];
    const r = await loadDeadlines(session);
    expect(orgFilters.sort()).toEqual(["insurance_policies:in:org", "vehicle_documents:in:org", "vehicles:in:org"]);
    expect(r.items).toEqual([expect.objectContaining({ vehicleId: "v1", orgId: "org" })]);
  });

  it("продлённый HU не горит «просрочено»: новая строка за окном вытесняет старую", async () => {
    const r = await loadDeadlines(session);
    expect(r.items).toEqual([]);
  });
});

describe("loadDeadlines — «Все локации»", () => {
  const access = (m: Record<string, string>) => ({ is_owner: false, module_access: m });
  // Активная — H; права: H — автопарк и страхование, S — только автопарк, N — только кадры.
  const allSession = {
    isPlatformAdmin: false,
    organization: { id: "H", timezone: "Europe/Berlin" },
    membership: { is_owner: false, module_access: { fleet: "view", insurance: "view" } },
    depots: [
      { id: "H", name: "", isHead: true, federal_state: null },
      { id: "S", name: "Süd", isHead: false, federal_state: null },
      { id: "N", name: "Nord", isHead: false, federal_state: null },
    ],
    scope: {
      all: true,
      eligible: true,
      orgIds: ["H", "S", "N"],
      access: { H: access({ fleet: "view", insurance: "view" }), S: access({ fleet: "view" }), N: access({ hr: "edit" }) },
    },
  } as unknown as SessionContext;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-05T10:00:00Z"));
    orgFilters = [];
    tables = {
      vehicles: [
        { id: "h1", plate_number: "B-HH 1", organization_id: "H", is_archived: false },
        { id: "s1", plate_number: "B-SS 1", organization_id: "S", is_archived: false },
        { id: "n1", plate_number: "B-NN 1", organization_id: "N", is_archived: false },
      ],
      vehicle_documents: [
        { vehicle_id: "h1", doc_type: "tuv_hu", expires_on: "2026-10-20", organization_id: "H" },
        { vehicle_id: "s1", doc_type: "tuv_hu", expires_on: "2026-10-21", organization_id: "S" },
        { vehicle_id: "n1", doc_type: "tuv_hu", expires_on: "2026-10-22", organization_id: "N" },
      ],
      insurance_policies: [
        // Полис фирмы без машины — своя локация.
        { vehicle_id: null, kind: "fleet", insurer: "Allianz", expires_on: "2026-11-30", main_due_on: null, notice_months: null, status: "active", organization_id: "H" },
        { vehicle_id: "s1", kind: "kasko", insurer: "HUK", expires_on: "2026-11-15", main_due_on: null, notice_months: null, status: "active", organization_id: "S" },
      ],
    };
  });
  afterEach(() => vi.useRealTimers());

  it("сроки всех депо с правом на автопарк, у каждого — своя локация; депо без права не читается", async () => {
    const r = await loadDeadlines(allSession);
    expect(orgFilters).toEqual(expect.arrayContaining(["vehicle_documents:in:H,S", "vehicles:in:H,S"]));
    expect(r.items.filter((i) => i.kind === "hu").map((i) => [i.vehicleId, i.orgId])).toEqual([
      ["h1", "H"],
      ["s1", "S"],
    ]);
  });

  it("полисы — только из депо с правом на страхование; полис без машины несёт свою локацию", async () => {
    const r = await loadDeadlines(allSession);
    expect(orgFilters).toContain("insurance_policies:in:H");
    expect(r.items.filter((i) => i.kind === "policyEnd").map((i) => [i.vehicleId, i.orgId, i.label])).toEqual([[null, "H", "Allianz"]]);
    expect(r.policiesHidden).toBe(false);
  });
});
