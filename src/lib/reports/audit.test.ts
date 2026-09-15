import { describe, expect, it } from "vitest";
import { buildReportAuditEvent } from "./audit-server";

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
