// След источника пробега в Check-up (спек 2026-10-17): пишется после вставки осмотра.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { table: string; op: string; payload?: unknown };
const calls: Call[] = [];

function fakeDb() {
  return {
    from(table: string) {
      const call: Call = { table, op: "select" };
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq", "is", "in", "order", "limit"]) b[m] = () => b;
      b.insert = (p: unknown) => { call.op = "insert"; call.payload = p; return b; };
      b.single = () => b;
      b.maybeSingle = () => b;
      b.then = (resolve: (r: { data: unknown; error: null }) => unknown) => {
        calls.push(call);
        return resolve({ data: call.op === "insert" ? { id: "insp1" } : { id: "v1" }, error: null });
      };
      return b;
    },
  };
}

const writeTrace = vi.fn(async () => null);
vi.mock("@/lib/fleet/odometer-trace-server", () => ({ writeOdometerTrace: writeTrace }));
vi.mock("@/lib/fleet/odometer-point", () => ({
  MAX_ODOMETER: 2_000_000,
  needsOdometerPoint: (o: unknown) => typeof o === "number" && o > 0,
  insertOdometerPoint: vi.fn(async () => null),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/activity/track-server", () => ({ trackAction: vi.fn() }));
vi.mock("@/lib/fuel-audit/findings-server", () => ({ halvesBetween: () => [], recomputeFindingsQuietly: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({
    userId: "u1",
    organization: { id: "org-1", timezone: "Europe/Berlin" },
    membership: { module_access: {} },
  }),
  hasOrgContext: () => true,
  canEditModule: () => true,
}));

const { addInspection } = await import("./inspection");
const { todayIn } = await import("@/lib/i18n/datetime");

beforeEach(() => {
  calls.length = 0;
  writeTrace.mockClear();
});

describe("addInspection: след пробега", () => {
  it("с пробегом пишет след по id осмотра", async () => {
    await addInspection({
      vehicleId: "v1",
      inspectedOn: todayIn("Europe/Berlin"),
      odometer: 12345,
      equipment: {},
      trackerToken: "tok",
      trackerFilled: true,
    });
    expect(writeTrace).toHaveBeenCalledTimes(1);
    expect(writeTrace).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: "org-1",
        vehicleId: "v1",
        process: "inspection",
        recordId: "insp1",
        odometer: 12345,
        token: "tok",
        filled: true,
        recordedBy: "u1",
      }),
    );
  });

  it("без пробега следа нет", async () => {
    await addInspection({ vehicleId: "v1", inspectedOn: todayIn("Europe/Berlin"), odometer: null, equipment: {} });
    expect(writeTrace).not.toHaveBeenCalled();
  });

  it("нулевой пробег — следа нет", async () => {
    await addInspection({ vehicleId: "v1", inspectedOn: todayIn("Europe/Berlin"), odometer: 0, equipment: {} });
    expect(writeTrace).not.toHaveBeenCalled();
  });

  it("сбой записи следа осмотр не ломает", async () => {
    writeTrace.mockRejectedValueOnce(new Error("boom"));
    await expect(
      addInspection({ vehicleId: "v1", inspectedOn: todayIn("Europe/Berlin"), odometer: 500, equipment: {} }),
    ).resolves.toBeUndefined();
  });
});
