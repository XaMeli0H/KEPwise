// Ночная задача назначенных увольнений и машина за человеком (решение владельца 17.10):
// машину снимает только акт возврата, поэтому человека с машиной задача НЕ архивирует,
// ничего с него не снимает и вход не закрывает — следующая ночь попробует снова.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Write = { table: string; op: "update" | "insert"; body: unknown };
const writes: Write[] = [];

function fakeDb() {
  return {
    rpc: async () => ({ data: ["org-1"], error: null }),
    from(table: string) {
      let op: "select" | "update" | "insert" = "select";
      let body: unknown = null;
      const b: Record<string, unknown> = {
        select: () => b,
        eq: () => b,
        is: () => b,
        not: () => b,
        in: () => b,
        order: () => b,
        limit: () => b,
        // Компания (решение о входе ищется по ней) и журнал назначения — пусто.
        maybeSingle: async () =>
          table === "organizations" ? { data: { id: "org-1", parent_id: null }, error: null } : { data: null, error: null },
        update: (p: unknown) => {
          op = "update";
          body = p;
          return b;
        },
        insert: (p: unknown) => {
          op = "insert";
          body = p;
          return b;
        },
        then: (resolve: (r: unknown) => unknown) => {
          if (op !== "select") writes.push({ table, op, body });
          if (table === "organizations") return resolve({ data: [{ id: "org-1", timezone: "Europe/Berlin" }], error: null });
          if (table === "employees" && op === "update") return resolve({ data: [{ id: "x" }], error: null });
          return resolve({ data: [], error: null });
        },
      };
      return b;
    },
  };
}

const people = [
  { id: "emp-car", organization_id: "org-1", employed_until: "2026-10-10", termination_type: "employer", archived_at: null },
  { id: "emp-free", organization_id: "org-1", employed_until: "2026-10-10", termination_type: "employer", archived_at: null },
];
const held: Record<string, { plates: string[]; error: string | null }> = {};

const releaseEmployeeHoldings = vi.fn();
const closeDismissalAccess = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb() }));
vi.mock("@/lib/supabase/paged", () => ({ readAll: async () => ({ data: people, error: null }) }));
vi.mock("./release-server", () => ({ releaseEmployeeHoldings: (...a: unknown[]) => releaseEmployeeHoldings(...a) }));
vi.mock("./held-vehicles-server", () => ({
  vehiclesHeldBy: async (_db: unknown, _org: string, id: string) => held[id] ?? { plates: [], error: null },
}));
vi.mock("./dismissal-access-server", () => ({
  accessLeftOpen: () => false,
  closeDismissalAccess: (...a: unknown[]) => closeDismissalAccess(...a),
}));

const { sweepDueDismissals } = await import("./dismissal-sweep-server");

const NOW = new Date("2026-10-17T02:00:00Z");

beforeEach(() => {
  writes.length = 0;
  for (const k of Object.keys(held)) delete held[k];
  releaseEmployeeHoldings.mockReset().mockResolvedValue({ tours: 0, cards: 0, failed: [] });
  closeDismissalAccess.mockReset().mockResolvedValue("closed");
  vi.spyOn(console, "error").mockImplementation(() => {});
});

/** Записи, которые касаются человека: архив — по id в фильтре не видно, считаем по событию журнала. */
const archivedIds = () =>
  writes
    .filter((w) => w.table === "audit_log" && w.op === "insert")
    .map((w) => (w.body as { entity_id: string }).entity_id);

describe("sweepDueDismissals: машина за человеком", () => {
  it("с машиной — не архивирует, не освобождает и вход не закрывает; без машины — как раньше", async () => {
    held["emp-car"] = { plates: ["B-KW 101"], error: null };
    const out = await sweepDueDismissals(NOW);
    expect(out).toMatchObject({ archived: 1, waitingVehicle: 1, failed: 0, notReleased: 0 });
    expect(archivedIds()).toEqual(["emp-free"]);
    expect(writes.filter((w) => w.table === "employees")).toHaveLength(1);
    expect(releaseEmployeeHoldings).toHaveBeenCalledTimes(1);
    expect(releaseEmployeeHoldings.mock.calls[0][2]).toBe("emp-free");
    expect(closeDismissalAccess).toHaveBeenCalledTimes(1);
    expect(closeDismissalAccess.mock.calls[0][1]).toBe("emp-free");
  });

  it("машины не прочитались — не архивирует, это сбой прогона", async () => {
    held["emp-car"] = { plates: [], error: "down" };
    const out = await sweepDueDismissals(NOW);
    expect(out).toMatchObject({ archived: 1, waitingVehicle: 0, failed: 1 });
    expect(archivedIds()).toEqual(["emp-free"]);
  });

  it("ожидание машины — не провал для здоровья крона (имя счётчика не из списка провалов)", async () => {
    held["emp-car"] = { plates: ["B-KW 101"], error: null };
    held["emp-free"] = { plates: ["B-KW 102"], error: null };
    const out = await sweepDueDismissals(NOW);
    const { cronTrailersOk } = await import("@/lib/activity/cron-health");
    expect(out.archived).toBe(0);
    expect(out.waitingVehicle).toBe(2);
    expect(writes).toEqual([]);
    expect(
      cronTrailersOk({ dismissals: out } as unknown as Parameters<typeof cronTrailersOk>[0]),
    ).toBe(true);
  });
});
