import { describe, expect, it } from "vitest";
import { buildHandoverReport, type HandoverReportLabels, type ReportHandover, type ReportMove } from "./handover-report";

const labels: HandoverReportLabels = {
  t: (k) => k,
  tf: (k, p) => `${k}(${Object.values(p).join(",")})`,
  day: (iso) => iso.split("-").reverse().join("."),
  card: (id) => (id === "c1" ? { provider: "Hoyer", card_number: "7077 4821", label: "KURIER 7" } : undefined),
  employee: (id) => (id ? `emp:${id}` : ""),
  author: (id) => (id === "u-support" ? { name: "Anna", support: true } : id ? { name: `user:${id}`, support: false } : undefined),
};

const ho = (p: Partial<ReportHandover>): ReportHandover => ({
  id: "h",
  card_id: "c1",
  action: "issued",
  employee_id: "e1",
  occurred_on: "2026-09-03",
  created_at: "2026-09-03T08:00:00Z",
  signature_path: "s.png",
  company_signature_path: "c.png",
  company_signer_name: "Petrov",
  note: "",
  recorded_by: "u1",
  source: "human",
  operation_id: null,
  voided_at: null,
  void_reason: null,
  ...p,
});
const mv = (p: Partial<ReportMove>): ReportMove => ({
  id: "m",
  card_id: "c1",
  day: "2026-09-15",
  created_at: "2026-09-15T10:00:00Z",
  from_name: "",
  to_name: "Köln",
  moved_by: "u1",
  ...p,
});

describe("buildHandoverReport", () => {
  it("пустой период — заголовки и нулевая сводка", () => {
    const r = buildHandoverReport([], [], labels);
    expect(r.headers).toHaveLength(8);
    expect(r.rows).toEqual([]);
    expect(r.summary).toBe("fcRptSummary(0,0,0,0)");
    expect(r.anyVoided).toBe(false);
  });

  it("выдача — дата, карта, метка, событие, сотрудник, обе подписи, автор", () => {
    const [row] = buildHandoverReport([ho({ note: "с ключами" })], [], labels).rows;
    expect(row).toEqual([
      "03.09.2026",
      "Hoyer 7077 4821",
      "KURIER 7",
      "fcEvIssued",
      "emp:e1",
      "✓ handoverRoleDriver · ✓ Petrov",
      "user:u1",
      "с ключами",
    ]);
  });

  it("перенос — «Основная» вместо пустого имени, без сотрудника и подписей", () => {
    const [row] = buildHandoverReport([], [mv({})], labels).rows;
    expect(row[3]).toBe("fcEvMoved(depotHead,Köln)");
    expect(row.slice(4, 6)).toEqual(["", ""]);
  });

  it("порядок — по дню, внутри дня по моменту записи; передачи и переносы вперемешку", () => {
    const r = buildHandoverReport(
      [
        ho({ id: "late", action: "issued", occurred_on: "2026-09-12", created_at: "2026-09-12T15:00:00Z", employee_id: "e2" }),
        ho({ id: "early", action: "returned", occurred_on: "2026-09-12", created_at: "2026-09-12T09:00:00Z" }),
        ho({ id: "first", occurred_on: "2026-09-01" }),
      ],
      [mv({ day: "2026-09-05", created_at: "2026-09-05T10:00:00Z" })],
      labels,
    );
    expect(r.rows.map((x) => x[3])).toEqual(["fcEvIssued", "fcEvMoved(depotHead,Köln)", "fcEvReturned", "fcEvIssued"]);
  });

  it("замена карты помечена; системная запись — «автоматически», поддержка — «Поддержка KEPwise»", () => {
    const r = buildHandoverReport(
      [
        ho({ operation_id: "op1" }),
        ho({ source: "system", recorded_by: null, created_at: "2026-09-03T09:00:00Z" }),
        ho({ recorded_by: "u-support", created_at: "2026-09-03T10:00:00Z" }),
      ],
      [],
      labels,
    );
    expect(r.rows[0][3]).toBe("fcEvIssued · fcRptReplace");
    expect(r.rows[1][6]).toBe("cardHandoverBySystem");
    expect(r.rows[2][6]).toBe("authorKepwiseSupport");
  });

  it("отменённая запись остаётся строкой с причиной, зачёркнута в PDF и не входит в сводку", () => {
    const r = buildHandoverReport(
      [ho({}), ho({ id: "x", action: "returned", voided_at: "2026-09-04T00:00:00Z", void_reason: "не тот водитель", created_at: "2026-09-03T09:00:00Z" })],
      [],
      labels,
    );
    expect(r.rows[1][3]).toBe("fcEvReturned · fcEvVoided(не тот водитель)");
    expect(r.pdfRows[1][0]).toEqual({ text: "03.09.2026", strike: true });
    expect(r.pdfRows[0][0]).toBe("03.09.2026");
    expect(r.summary).toBe("fcRptSummary(1,0,0,1)");
    expect(r.anyVoided).toBe(true);
  });

  it("карта не найдена — «—», строка не теряется; сводка считает карты без повторов", () => {
    const r = buildHandoverReport([ho({ card_id: "gone" }), ho({ card_id: "gone", action: "returned" })], [mv({})], labels);
    expect(r.rows[0].slice(1, 3)).toEqual(["—", ""]);
    expect(r.summary).toBe("fcRptSummary(1,1,1,2)");
  });
});
