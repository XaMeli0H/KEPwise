import { describe, expect, it } from "vitest";
import { buildHandoverReportFile } from "./handover-report-html";

const base = {
  orgName: "KEP Pilot",
  dateStr: "09.09.2026",
  kind: "issue" as const,
  plate: "B-KEP 1001",
  vehicleName: "Mercedes-Benz Sprinter",
  driverName: "Ute Berg",
  performedByName: "Admin",
  reason: "reassignment" as const,
  reasonNote: null,
  odometerKm: 120000,
  note: null,
  openMarks: [],
  photos: [],
  replacement: null,
  sessionId: "s-1",
};
const both = [
  { name: "Ute Berg", dataUrl: "", signedAtStr: "09.09.2026", roleKey: "handoverRoleDriver" },
  { name: "Admin", dataUrl: "", signedAtStr: "09.09.2026", roleKey: "handoverRoleCompany" },
];

describe("акт передачи", () => {
  it("печатает обе подписи и подписывает, кто есть кто", () => {
    const { html } = buildHandoverReportFile("de", { ...base, signatures: both });
    expect(html).toContain("Ute Berg");
    expect(html).toContain("Admin");
    // Без подписи роли две строки выглядят как две попытки расписаться.
    expect(html).toContain("Fahrer");
    expect(html).toContain("Übergeber");
  });

  it("одна подпись — у сдачи без водителя, и акт говорит об этом прямо", () => {
    const { html } = buildHandoverReportFile("de", {
      ...base,
      kind: "return",
      driverAbsent: true,
      signatures: [both[1]],
    });
    expect(html).toContain("Admin");
    expect(html).toContain("nicht anwesend");
  });

  it("выдача и возврат — разные документы с разными заголовками (23.10)", () => {
    const issue = buildHandoverReportFile("de", { ...base, signatures: both });
    const ret = buildHandoverReportFile("de", { ...base, kind: "return", signatures: both });
    expect(issue.html).toContain("<h1>Fahrzeugübergabeprotokoll — B-KEP 1001</h1>");
    expect(ret.html).toContain("<h1>Fahrzeugrückgabeprotokoll — B-KEP 1001</h1>");
    expect(issue.filename).toMatch(/^kepwise-handover-/);
    expect(ret.filename).toMatch(/^kepwise-return-/);
  });

  it("машина названа госномером, без номера парка; часть замены — строкой «откуда → куда»", () => {
    const { html } = buildHandoverReportFile("de", {
      ...base,
      replacement: { fromPlate: "B-KEP 1000", toPlate: "B-KEP 1001" },
      signatures: both,
    });
    expect(html).toContain("B-KEP 1001 · Mercedes-Benz Sprinter");
    expect(html).not.toContain("№");
    expect(html).toContain("Rückgabe B-KEP 1000 → Übergabe B-KEP 1001");
  });
});

describe("акт передачи: источник пробега", () => {
  const withTrace = (odometerTrace?: { source: "telematics" | "manual"; telematicsKm: number | null; telematicsAt: string | null }) =>
    buildHandoverReportFile("de", { ...base, odometerTrace, signatures: [] }).html;

  it("с трекера — пометка; вручную при известном показании — число трекера; без следа — ничего", () => {
    expect(withTrace({ source: "telematics", telematicsKm: 120000, telematicsAt: "2026-09-09T08:00:00Z" })).toContain("vom Tracker");
    expect(withTrace({ source: "manual", telematicsKm: 119000, telematicsAt: "2026-09-09T08:00:00Z" })).toContain("von Hand (Tracker:");
    const none = withTrace(undefined);
    expect(none).not.toContain("vom Tracker");
    expect(none).not.toContain("von Hand");
  });
});

describe("акт передачи: перевыпуск из общего акта замены", () => {
  it("внизу — когда и из чего составлен, и ссылка на подписанный оригинал", () => {
    const { html } = buildHandoverReportFile("de", {
      ...base,
      signatures: both,
      reissued: { reissuedOnStr: "23.10.26, 22:10", originalDateStr: "09.09.26, 14:02", originalHref: "/fleet/v1/handover-report/h1?original=1", from: "combined" },
    });
    expect(html).toContain("Neu erstellt am 23.10.26, 22:10 aus dem gemeinsamen Protokoll des Fahrzeugwechsels vom 09.09.26, 14:02");
    expect(html).toContain('href="/fleet/v1/handover-report/h1?original=1"');
    expect(html).toContain("Original öffnen");
  });

  it("одиночный акт на другом языке — пометка без слов про замену", () => {
    const { html } = buildHandoverReportFile("de", {
      ...base,
      signatures: both,
      reissued: { reissuedOnStr: "24.10.26, 01:00", originalDateStr: "09.09.26, 14:02", originalHref: null, from: "single" },
    });
    expect(html).toContain("Neu erstellt am 24.10.26, 01:00 aus dem am 09.09.26, 14:02 unterschriebenen Protokoll");
    expect(html).not.toContain("Fahrzeugwechsels vom");
  });

  it("обычный акт пометки не несёт", () => {
    const { html } = buildHandoverReportFile("de", { ...base, signatures: both });
    expect(html).not.toContain("Neu erstellt");
  });
});

describe("акт в приложении на iPhone", () => {
  it("не прячет заголовок под статус-бар: viewport-fit=cover и отступ по safe area", () => {
    // 25.10: на iPhone 18 Pro Max шапка акта уходила под часы и «остров» — WebView
    // приложения тянется под статус-бар (contentInset: never), а у акта отступ был 28px.
    const { html } = buildHandoverReportFile("de", { ...base, signatures: both });
    expect(html).toContain("viewport-fit=cover");
    expect(html).toMatch(/body\s*\{[^}]*env\(safe-area-inset-top\)/);
    expect(html).toMatch(/\.noprint\s*\{[^}]*env\(safe-area-inset-bottom\)/);
  });
});
