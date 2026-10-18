// @vitest-environment node
// 257: демо-жалобы пишут kind / status / due_at явно (не через вывод триггера из старых
// колонок). Срок есть только у открытой жалобы; закрытые и ждущие Auftraggeber его не имеют.
import { describe, expect, it, vi } from "vitest";

vi.mock("sharp", () => ({
  default: () => ({
    png: () => ({ toBuffer: async () => Buffer.from("") }),
    jpeg: () => ({ toBuffer: async () => Buffer.from("") }),
  }),
}));

const { seedDemoCompany } = await import("./seed");
const { fakeAdmin } = await import("./fake-admin");

describe("демо-сид: жалобы Auftraggeber", () => {
  it("kind и status заданы, due_at только у открытых", async () => {
    const { admin, tables } = fakeAdmin();
    await seedDemoCompany(admin as never, {
      companyId: "c0000000-0000-4000-8000-000000000001",
      depotId: "d0000000-0000-4000-8000-000000000002",
      hiddenDepotId: "d0000000-0000-4000-8000-000000000005",
      visitorUserId: "u0000000-0000-4000-8000-000000000003",
      ownerUserId: "u0000000-0000-4000-8000-000000000004",
      now: new Date("2026-10-14T10:00:00Z"),
    });
    const rows = tables.get("complaints") ?? [];
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.kind).toBeTruthy();
      expect(["open", "waiting_client", "resolved", "lost"]).toContain(r.status);
      expect(r.due_at !== null).toBe(r.status === "open");
      if (r.status === "lost") expect(r.resolution).toBe("lost");
    }
    expect(rows.some((r) => r.status === "open")).toBe(true);
  });

  it("Warenschaden: «ожидается» из потерянной жалобы и «в поиске» — моложе срока крона", async () => {
    const now = new Date("2026-10-14T10:00:00Z");
    const { admin, tables } = fakeAdmin();
    await seedDemoCompany(admin as never, {
      companyId: "c0000000-0000-4000-8000-000000000001",
      depotId: "d0000000-0000-4000-8000-000000000002",
      hiddenDepotId: "d0000000-0000-4000-8000-000000000005",
      visitorUserId: "u0000000-0000-4000-8000-000000000003",
      ownerUserId: "u0000000-0000-4000-8000-000000000004",
      now,
    });
    const ws = tables.get("warenschaden_claims") ?? [];
    const lost = (tables.get("complaints") ?? []).find((c) => c.status === "lost");
    const expected = ws.find((w) => w.status === "expected");
    const open = ws.find((w) => w.status === "open");
    expect(expected?.complaint_id).toBe(lost?.id);
    expect(expected?.created_at).toBe(now.toISOString());
    // 14.10.2026 — среда: срок поиска — пятница 16.10 (через 2 р.д.), бумага пришла 13.10.
    expect(open).toMatchObject({ received_on: "2026-10-13", search_due_at: "2026-10-16T21:59:59.000Z" });
  });
});
