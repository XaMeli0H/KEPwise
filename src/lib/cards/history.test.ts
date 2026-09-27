import { describe, expect, it } from "vitest";
import { cardMenuMode, mergeCardHistory, type HandoverHistoryInput, type PinHistoryInput } from "./history";

const handover = (id: string, occurred_on: string, created_at: string, extra: Partial<HandoverHistoryInput> = {}): HandoverHistoryInput => ({
  id,
  organization_id: "o",
  card_id: "c",
  action: "issued",
  employee_id: "e",
  occurred_on,
  signature_path: null,
  company_signature_path: null,
  company_signer_name: null,
  note: "",
  recorded_by: "u",
  source: "human",
  created_at,
  operation_id: null,
  voided_at: null,
  voided_by: null,
  void_reason: null,
  employeeName: "Ion",
  authorName: "Admin",
  ...extra,
});
const pin = (id: string, occurred_at: string): PinHistoryInput => ({
  id,
  organization_id: "o",
  card_id: "c",
  user_id: "u",
  occurred_at,
  userName: "Ana",
});

describe("mergeCardHistory", () => {
  it("пустые источники — пустая лента", () => {
    expect(mergeCardHistory([], [], "Europe/Berlin")).toEqual([]);
  });

  it("сливает передачи и просмотры PIN, новые сверху", () => {
    const ev = mergeCardHistory(
      [handover("h1", "2026-09-01", "2026-09-01T08:00:00Z"), handover("h2", "2026-09-10", "2026-09-10T08:00:00Z")],
      [pin("p1", "2026-09-05T10:00:00Z"), pin("p2", "2026-09-12T10:00:00Z")],
      "Europe/Berlin",
    );
    expect(ev.map((e) => e.id)).toEqual(["p2", "h2", "p1", "h1"]);
  });

  it("передача задним числом встаёт по дате на бумаге, а не по дате ввода", () => {
    // Выдача от 01.09 внесена 03.09; PIN смотрели 02.09 — выдача ниже просмотра.
    const ev = mergeCardHistory(
      [handover("h", "2026-09-01", "2026-09-03T12:00:00Z")],
      [pin("p", "2026-09-02T09:00:00Z")],
      "Europe/Berlin",
    );
    expect(ev.map((e) => e.id)).toEqual(["p", "h"]);
  });

  it("день просмотра PIN — по календарю компании, не по UTC", () => {
    // 22:30 UTC 01.09 — это уже 02.09 в Берлине.
    const [e] = mergeCardHistory([], [pin("p", "2026-09-01T22:30:00Z")], "Europe/Berlin");
    expect(e.day).toBe("2026-09-02");
  });

  it("внутри одного дня — по моменту записи", () => {
    const ev = mergeCardHistory(
      [handover("h", "2026-09-02", "2026-09-02T07:00:00Z")],
      [pin("p", "2026-09-02T06:00:00Z")],
      "Europe/Berlin",
    );
    expect(ev.map((e) => e.id)).toEqual(["h", "p"]);
  });

  it("переносит подписи и системный источник", () => {
    const [e] = mergeCardHistory(
      [
        handover("h", "2026-09-02", "2026-09-02T07:00:00Z", {
          action: "returned",
          signature_path: "a.png",
          company_signature_path: "b.png",
          company_signer_name: "Petru",
          source: "system",
          recorded_by: null,
          authorName: "",
        }),
      ],
      [],
      "Europe/Berlin",
    );
    expect(e).toMatchObject({
      kind: "handover",
      action: "returned",
      driverSigned: true,
      companySigned: true,
      companySignerName: "Petru",
      source: "system",
    });
  });
});

describe("cardMenuMode", () => {
  it("право записи — меню", () => {
    expect(cardMenuMode(true, true)).toBe("menu");
  });
  it("право есть, но подписка только на чтение — пометка вместо пустого меню", () => {
    expect(cardMenuMode(false, true)).toBe("readOnly");
  });
  it("только просмотр — ничего", () => {
    expect(cardMenuMode(false, false)).toBe("none");
  });
});
