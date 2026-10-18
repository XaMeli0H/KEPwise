import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ClaimHistory } from "./claim-history";
import type { EntityEvent } from "@/lib/audit/entity-events";

const ev = (payload: Record<string, unknown>): EntityEvent =>
  ({ id: "e1", action: "warenschaden_status_changed", created_at: "2026-10-18T01:30:00Z", payload }) as EntityEvent;

describe("ClaimHistory — ночной крон", () => {
  it("source = sweep: «закрыто автоматически … за N дней», слово sweep не показывается", () => {
    const html = renderToStaticMarkup(
      <ClaimHistory
        events={[ev({ from: "expected", to: "no_consequence", source: "sweep", days: 60 })]}
        locale="ru"
        timeZone="Europe/Berlin"
        driverNames={new Map()}
      />,
    );
    expect(html).toContain("закрыто автоматически: бумага не пришла за 60 дней");
    expect(html).not.toContain("sweep");
  });

  it("заметка человека по-прежнему видна", () => {
    const html = renderToStaticMarkup(
      <ClaimHistory events={[ev({ from: "open", to: "rejected", note: "Kunde bestätigt" })]} locale="ru" timeZone="Europe/Berlin" driverNames={new Map()} />,
    );
    expect(html).toContain("Kunde bestätigt");
  });
});
