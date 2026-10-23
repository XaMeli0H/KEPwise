import { describe, expect, it } from "vitest";
import { combinedGroups, marksOpenAt, planLegs } from "./split-combined-acts";

const row = (handover: string, sha: string, at = "2026-10-01T10:00:00Z", org = "org-1") => ({
  handover_id: handover,
  organization_id: org,
  report_html_sha256: sha,
  created_at: at,
});

describe("разбор старых общих актов замены", () => {
  it("общий акт — один sha256 у двух и более ног одной организации", () => {
    const { groups, skipped } = combinedGroups([
      row("ret", "aaa", "2026-10-01T10:00:00Z"),
      row("iss", "aaa", "2026-10-01T10:00:01Z"),
      row("single", "bbb"),
      // Тот же хэш в другой организации — другой файл (пути по org), не одна группа.
      row("other", "aaa", "2026-10-01T10:00:00Z", "org-2"),
    ]);
    expect(groups).toEqual([
      { orgId: "org-1", sha256: "aaa", handoverIds: ["ret", "iss"], snapshotAt: "2026-10-01T10:00:01Z" },
    ]);
    expect(skipped).toEqual([]);
  });

  it("акт с двумя строками в журнале уже перевыпускали — его не трогаем", () => {
    const { groups, skipped } = combinedGroups([
      row("ret", "aaa"),
      row("iss", "aaa"),
      row("iss", "ccc", "2026-10-23T10:00:00Z"),
    ]);
    expect(groups).toEqual([]);
    expect(skipped).toEqual(["iss"]);
  });

  it("ноги: возврат водителя, сдача донором без его подписи, выдача — со строкой замены у двух своих", () => {
    const plan = planLegs([
      { id: "ret", vehicleId: "v1", plate: "B-KEP 1001", fromEmployeeId: "anna", toEmployeeId: null, signatureRoles: ["driver_from", "company"] },
      { id: "donor", vehicleId: "v2", plate: "B-KEP 1002", fromEmployeeId: "max", toEmployeeId: null, signatureRoles: ["company"] },
      { id: "iss", vehicleId: "v2", plate: "B-KEP 1002", fromEmployeeId: "max", toEmployeeId: "anna", signatureRoles: ["driver_to", "company"] },
    ]);
    const link = { fromPlate: "B-KEP 1001", toPlate: "B-KEP 1002" };
    expect(plan).toEqual([
      { id: "ret", kind: "return", driverEmployeeId: "anna", driverAbsent: false, replacement: link },
      { id: "donor", kind: "return", driverEmployeeId: "max", driverAbsent: true, replacement: null },
      { id: "iss", kind: "issue", driverEmployeeId: "anna", driverAbsent: false, replacement: link },
    ]);
  });

  it("водитель без прежней машины: одна выдача, строки замены нет", () => {
    const plan = planLegs([
      { id: "iss", vehicleId: "v2", plate: "B-KEP 1002", fromEmployeeId: null, toEmployeeId: "anna", signatureRoles: ["driver_to", "company"] },
    ]);
    expect(plan[0]).toMatchObject({ kind: "issue", replacement: null, driverAbsent: false });
  });

  it("открытые повреждения на момент акта: позже найденные и раньше починенные не входят", () => {
    const m = (id: string, createdAt: string, inspectionSubmitted = true) => ({ id, mark: id, createdAt, inspectionSubmitted });
    const open = marksOpenAt(
      [m("old", "2026-09-01T00:00:00Z"), m("fixed", "2026-09-02T00:00:00Z"), m("later", "2026-10-05T00:00:00Z"), m("draft", "2026-09-03T00:00:00Z", false), m("fixedLater", "2026-09-04T00:00:00Z")],
      [
        { markId: "fixed", closedAt: "2026-09-20T00:00:00Z" },
        { markId: "fixedLater", closedAt: "2026-10-10T00:00:00Z" },
      ],
      "2026-10-01T10:00:00Z",
    );
    expect(open).toEqual(["old", "fixedLater"]);
  });
});
