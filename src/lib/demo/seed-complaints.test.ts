// @vitest-environment node
// 257: демо-жалобы пишут kind / status / due_at явно (не через вывод триггера из старых
// колонок). Срок есть только у открытой жалобы; закрытые и ждущие GLS его не имеют.
import { describe, expect, it, vi } from "vitest";

vi.mock("sharp", () => ({
  default: () => ({
    png: () => ({ toBuffer: async () => Buffer.from("") }),
    jpeg: () => ({ toBuffer: async () => Buffer.from("") }),
  }),
}));

const { seedDemoCompany } = await import("./seed");
const { fakeAdmin } = await import("./fake-admin");

describe("демо-сид: жалобы GLS", () => {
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
      expect(["open", "waiting_gls", "resolved"]).toContain(r.status);
      expect(r.due_at !== null).toBe(r.status === "open");
    }
    expect(rows.some((r) => r.status === "open")).toBe(true);
  });
});
