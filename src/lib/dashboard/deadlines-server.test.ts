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

function fakeClient() {
  return {
    from(table: string) {
      const filters: ((r: Row) => boolean)[] = [];
      const b: Record<string, unknown> = {};
      const pass = () => b;
      b.select = pass;
      b.order = pass;
      b.range = pass;
      b.eq = (c: string, v: unknown) => (filters.push((r) => r[c] === v), b);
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

  it("продлённый HU не горит «просрочено»: новая строка за окном вытесняет старую", async () => {
    const r = await loadDeadlines(session);
    expect(r.items).toEqual([]);
  });
});
