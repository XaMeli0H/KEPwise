import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

// Подставной сервисный клиент: вставка возвращает столько строк, сколько задано.
let inserted: unknown[] = [];
let returned = Infinity;
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      insert: (rows: unknown) => {
        const list = Array.isArray(rows) ? rows : [rows];
        inserted.push(rows);
        return {
          select: async () => ({ data: list.slice(0, returned).map((_, i) => ({ id: `a${i}` })), error: null }),
        };
      },
    }),
  }),
}));

const { buildReportAuditEvent, recordReportExport } = await import("./audit-server");

describe("buildReportAuditEvent", () => {
  it("пишет актёра сессии, организацию машины и параметры выгрузки", () => {
    const row = buildReportAuditEvent("user-1", {
      organizationId: "d-sud", entityType: "vehicle", entityId: "veh-1",
      report: "vehicle_dossier", details: { sections: ["drivers"], attachments: "all", names: false },
    });
    expect(row).toEqual({
      organization_id: "d-sud", actor_id: "user-1", entity_type: "vehicle", entity_id: "veh-1",
      action: "report_exported",
      payload: { report: "vehicle_dossier", sections: ["drivers"], attachments: "all", names: false },
    });
  });
});

describe("recordReportExport", () => {
  const session = { userId: "u1" } as SessionContext;
  const input = (org: string) => ({
    organizationId: org, entityType: "organization" as const, entityId: org, report: "scheduling_export", details: { format: "xlsx" },
  });
  beforeEach(() => {
    inserted = [];
    returned = Infinity;
  });

  it("одно событие — одна строка, как всегда", async () => {
    expect(await recordReportExport(session, input("H"))).toBe(true);
    expect(inserted).toHaveLength(1);
    expect(Array.isArray(inserted[0])).toBe(false);
  });

  it("«Все локации»: события всех депо — одной вставкой (всё или ничего)", async () => {
    expect(await recordReportExport(session, [input("H"), input("S")])).toBe(true);
    expect(inserted).toHaveLength(1);
    expect((inserted[0] as { organization_id: string }[]).map((r) => r.organization_id)).toEqual(["H", "S"]);
  });

  it("записалось меньше строк, чем депо, — не записано (файла не будет)", async () => {
    returned = 1;
    expect(await recordReportExport(session, [input("H"), input("S")])).toBe(false);
  });

  it("пустой список — не записано", async () => {
    expect(await recordReportExport(session, [])).toBe(false);
    expect(inserted).toHaveLength(0);
  });
});
