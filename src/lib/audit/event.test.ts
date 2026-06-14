import { describe, expect, it } from "vitest";
import { buildAuditEvent } from "./event";

describe("buildAuditEvent", () => {
  it("maps camelCase input to the snake_case audit_log row", () => {
    const row = buildAuditEvent({
      organizationId: "org-1",
      actorId: "user-1",
      entityType: "vehicle",
      entityId: "veh-1",
      action: "archived",
      payload: { reason: "out of service" },
    });
    expect(row).toEqual({
      organization_id: "org-1",
      actor_id: "user-1",
      entity_type: "vehicle",
      entity_id: "veh-1",
      action: "archived",
      payload: { reason: "out of service" },
    });
  });

  it("defaults entity_id to null and payload to {} while mapping the rest", () => {
    const row = buildAuditEvent({
      organizationId: "org-1",
      actorId: "user-1",
      entityType: "organization",
      action: "created",
    });
    expect(row).toEqual({
      organization_id: "org-1",
      actor_id: "user-1",
      entity_type: "organization",
      entity_id: null,
      action: "created",
      payload: {},
    });
  });
});
