import { describe, expect, it } from "vitest";
import { accidentBucket, accidentStatus, type AccidentStatusInput } from "./accident-status";

const acc = (over: Partial<AccidentStatusInput> = {}): AccidentStatusInput => ({
  voided_at: null, settled_on: null, insurer_reported_on: null, report_path: null, ...over,
});

describe("статус ДТП", () => {
  it("помеченное ошибочным перебивает всё", () => {
    expect(accidentStatus(acc({ voided_at: "2026-09-20T10:00:00Z", settled_on: "2026-09-19" }))).toBe("voided");
  });
  it("урегулировано важнее «сообщено»", () => {
    expect(accidentStatus(acc({ insurer_reported_on: "2026-09-10", settled_on: "2026-09-19" }))).toBe("settled");
  });
  it("сообщено страховой", () => {
    expect(accidentStatus(acc({ insurer_reported_on: "2026-09-10" }))).toBe("reported");
  });
  it("бланк собран, но страховой ещё не сообщили", () => {
    expect(accidentStatus(acc({ report_path: "org/incidents/accidents/1/u.pdf" }))).toBe("ready");
  });
  it("только заведено", () => expect(accidentStatus(acc())).toBe("draft"));
});

describe("корзина чипа", () => {
  it("корзина ровно одна — числа чипов складываются в общее число строк", () => {
    const rows = [acc(), acc({ report_path: "p" }), acc({ insurer_reported_on: "2026-09-10" }), acc({ settled_on: "2026-09-19", insurer_reported_on: "2026-09-10" }), acc({ voided_at: "2026-09-20T10:00:00Z" })];
    const counts = rows.map(accidentBucket);
    expect(counts).toEqual(["to_report", "to_report", "in_progress", "closed", "closed"]);
  });
});
