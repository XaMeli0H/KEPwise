import { describe, expect, it } from "vitest";
import { buildReplacementReportFile } from "./handover-report-html";

const base = {
  orgName: "GLS Pilot",
  dateStr: "09.09.2026",
  driverName: "Ute Berg",
  donorName: null,
  performedByName: "Admin",
  reason: "reassignment" as const,
  reasonNote: null,
  legs: [
    {
      kind: "receive" as const,
      vehicleLabel: "B-KEP 1001",
      odometerKm: 120000,
      note: null,
      openMarks: [],
      photos: [],
    },
  ],
  sessionId: "s-1",
};

describe("акт передачи", () => {
  it("печатает обе подписи и подписывает, кто есть кто", () => {
    const { html } = buildReplacementReportFile("de", {
      ...base,
      signatures: [
        { name: "Ute Berg", dataUrl: "", signedAtStr: "09.09.2026", roleKey: "handoverRoleDriver" },
        { name: "Admin", dataUrl: "", signedAtStr: "09.09.2026", roleKey: "handoverRoleCompany" },
      ],
    });
    expect(html).toContain("Ute Berg");
    expect(html).toContain("Admin");
    // Без подписи роли две строки выглядят как две попытки расписаться.
    expect(html).toContain("Fahrer");
    expect(html).toContain("Übergeber");
  });

  it("одна подпись — как было у замены", () => {
    const { html } = buildReplacementReportFile("de", {
      ...base,
      signatures: [
        { name: "Ute Berg", dataUrl: "", signedAtStr: "09.09.2026", roleKey: "handoverRoleDriver" },
      ],
    });
    expect(html).toContain("Ute Berg");
    expect(html).not.toContain("Übergeber");
  });
});

describe("акт передачи: источник пробега", () => {
  const withTrace = (odometerTrace?: { source: "telematics" | "manual"; telematicsKm: number | null; telematicsAt: string | null }) =>
    buildReplacementReportFile("de", {
      ...base,
      legs: [{ ...base.legs[0], odometerTrace }],
      signatures: [],
    }).html;

  it("с трекера — пометка; вручную при известном показании — число трекера; без следа — ничего", () => {
    expect(withTrace({ source: "telematics", telematicsKm: 120000, telematicsAt: "2026-09-09T08:00:00Z" })).toContain("vom Tracker");
    expect(withTrace({ source: "manual", telematicsKm: 119000, telematicsAt: "2026-09-09T08:00:00Z" })).toContain("von Hand (Tracker:");
    const none = withTrace(undefined);
    expect(none).not.toContain("vom Tracker");
    expect(none).not.toContain("von Hand");
  });
});
