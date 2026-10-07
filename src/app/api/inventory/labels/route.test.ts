// Маршрут PDF-наклеек печатает только лист A4 (решение владельца 07.10): тело с целью
// «лента» — 400 до журнала и без чтения профиля; лента — картинками (маршрут png).
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

const PID = "3f2b8c1e-5a7d-4e90-8b1c-2d4f6a8c0e12";
const IID = "7a1b8c1e-5a7d-4e90-8b1c-2d4f6a8c0e99";

let session: Partial<SessionContext> | null = null;
let observer = false;
const logged: unknown[] = [];
const sheetCalls: unknown[] = [];
const dbTables: string[] = [];

vi.mock("@/lib/auth/session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/auth/session")>();
  return { ...real, getSessionContext: async () => session };
});
vi.mock("@/lib/auth/report-access", () => ({ isObserverWithoutSupport: () => observer }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      dbTables.push(table);
      throw new Error(`unexpected read ${table}`);
    },
  }),
}));
vi.mock("@/lib/reports/audit-server", () => ({
  recordReportExport: async (_s: unknown, row: unknown) => {
    logged.push(row);
    return true;
  },
}));
vi.mock("@/lib/inventory/export-rows-server", () => ({
  loadLabelItems: async () => [{ id: IID, inventory_number: "INV-1", name: "Bohrer", qr_code: "abc" }],
  storeInventoryFile: async () => "https://signed/x.pdf",
}));
vi.mock("@/lib/inventory/label-sheet-pdf", () => ({
  renderLabelSheet: async (o: unknown) => {
    sheetCalls.push(o);
    return Buffer.from("pdf");
  },
}));

const { POST } = await import("./route");

const member = (): Partial<SessionContext> => ({
  userId: "u1",
  organization: { id: "org-1", parent_id: null, name: "Depot", timezone: "Europe/Berlin" } as SessionContext["organization"],
  company: null,
  isPlatformAdmin: false,
  membership: { is_owner: false, module_access: { inventory: "view" } } as unknown as SessionContext["membership"],
  billing: { accessLevel: "full" } as SessionContext["billing"],
});

const call = (body: unknown) =>
  POST(new Request("http://localhost/api/inventory/labels", { method: "POST", body: JSON.stringify(body) }));
const errorOf = async (r: Response) => ((await r.json()) as { error: string }).error;

describe("/api/inventory/labels — только лист A4", () => {
  beforeEach(() => {
    session = member();
    observer = false;
    logged.length = 0;
    sheetCalls.length = 0;
    dbTables.length = 0;
  });

  it("цель «лента» — 400 rptErrParams: без журнала, без профиля, без сборки", async () => {
    const r = await call({ ids: [IID], target: { kind: "tape", profileId: PID, profileUpdatedAt: "2026-10-07T10:00:00Z" } });
    expect(r.status).toBe(400);
    expect(await errorOf(r)).toBe("rptErrParams");
    expect(logged).toHaveLength(0);
    expect(dbTables).toHaveLength(0);
    expect(sheetCalls).toHaveLength(0);
  });

  it("явная цель «лист» — PDF листа, журнал с форматом", async () => {
    const r = await call({ ids: [IID], target: { kind: "sheet", format: "48x25", start: 3, frame: true } });
    expect(r.status).toBe(200);
    expect(sheetCalls[0]).toMatchObject({ format: "48x25", start: 3, frame: true });
    expect(logged[0]).toMatchObject({ details: { format: "48x25", start: 3, count: 1, frame: true } });
  });

  it("прежнее тело { ids, format } печатает лист", async () => {
    const r = await call({ ids: [IID], format: "70x37" });
    expect(r.status).toBe(200);
    expect(logged[0]).toMatchObject({ details: { format: "70x37", start: 1, count: 1, frame: false } });
  });

  it("негодный формат или пустые ids — 400", async () => {
    expect((await call({ ids: [IID], format: "99x99" })).status).toBe(400);
    expect((await call({ ids: [], format: "70x37" })).status).toBe(400);
  });

  it("наблюдатель без поддержки — 403, журнал пуст", async () => {
    observer = true;
    const r = await call({ ids: [IID], format: "70x37" });
    expect(r.status).toBe(403);
    expect(await errorOf(r)).toBe("rptSupportOnly");
    expect(logged).toHaveLength(0);
  });
});
