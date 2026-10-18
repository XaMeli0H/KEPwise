import { describe, it, expect } from "vitest";
import { historyEventText } from "./complaint-history";
import type { EntityEvent } from "@/lib/audit/entity-events";

const ev = (payload: Record<string, unknown>): EntityEvent =>
  ({ id: "e1", action: "complaint_status_changed", payload, created_at: "2026-10-01T10:00:00Z" });

describe("история жалобы — старые значения до 270", () => {
  it("запись со статусом waiting_gls подписана так же, как waiting_client", () => {
    const legacy = historyEventText(ev({ from: "open", to: "waiting_gls" }), "de", "Europe/Berlin", new Map());
    const current = historyEventText(ev({ from: "open", to: "waiting_client" }), "de", "Europe/Berlin", new Map());
    expect(current).not.toBeNull();
    expect(legacy).toBe(current);
  });

  it("waiting_gls в поле from тоже читается", () => {
    const legacy = historyEventText(ev({ from: "waiting_gls", to: "open" }), "ru", "Europe/Berlin", new Map());
    const current = historyEventText(ev({ from: "waiting_client", to: "open" }), "ru", "Europe/Berlin", new Map());
    expect(legacy).toBe(current);
  });
});
