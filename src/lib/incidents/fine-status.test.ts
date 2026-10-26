import { describe, expect, it } from "vitest";
import { fineStatus, fineBucket, fineNeedsAmount } from "./fine-status";

const base = {
  voided_at: null,
  paid_on: null,
  appealed_on: null,
  forwarded_on: null,
  driver_id: null,
  driver_unresolved: false,
  driver_name: "",
};

describe("fineStatus", () => {
  it("ошибочный перебивает всё — даже оплату", () => {
    expect(
      fineStatus({ ...base, voided_at: "2026-09-01T10:00:00Z", paid_on: "2026-08-01" }),
    ).toBe("voided");
  });
  it("оплачен важнее обжалования: обжаловали, проиграли, заплатили", () => {
    expect(fineStatus({ ...base, appealed_on: "2026-08-01", paid_on: "2026-09-01" })).toBe("paid");
  });
  it("передан в орган — когда исхода ещё нет", () => {
    expect(fineStatus({ ...base, forwarded_on: "2026-09-01", driver_id: "e1" })).toBe("forwarded");
  });
  it("водитель определён", () => {
    expect(fineStatus({ ...base, driver_id: "e1" })).toBe("driver_known");
  });
  it("водитель не установлен — отдельный исход, не «получен»", () => {
    expect(fineStatus({ ...base, driver_unresolved: true })).toBe("driver_unresolved");
  });
  it("получен — по умолчанию", () => {
    expect(fineStatus(base)).toBe("received");
  });
});

describe("fineBucket (чипы списка)", () => {
  it("фирма в driver_name при driver_unresolved — «не установлен», а не «водитель известен»", () => {
    const company = { ...base, driver_unresolved: true, driver_name: "Sigma Logistik" };
    expect(fineStatus(company)).toBe("driver_unresolved");
    expect(fineBucket(company)).toBe("to_pay");
  });

  it("«нужен водитель» исключает driver_unresolved", () => {
    expect(fineBucket({ ...base, driver_unresolved: true })).not.toBe("needs_driver");
  });
  it("«нужен водитель» исключает forwarded_on: ответ органу уже отправлен", () => {
    expect(fineBucket({ ...base, forwarded_on: "2026-09-01" })).toBe("awaiting_authority");
  });
  it("оплаченный и ошибочный — закрыты", () => {
    expect(fineBucket({ ...base, paid_on: "2026-09-01" })).toBe("closed");
    expect(fineBucket({ ...base, voided_at: "2026-09-01T00:00:00Z" })).toBe("closed");
  });
  it("водитель назван, ответ не отправлен — к оплате", () => {
    expect(fineBucket({ ...base, driver_id: "e1" })).toBe("to_pay");
  });
  it("чипы не пересекаются: сумма по корзинам равна числу строк", () => {
    const rows = [
      base,
      { ...base, driver_id: "e1" },
      { ...base, forwarded_on: "2026-09-01" },
      { ...base, paid_on: "2026-09-01" },
    ];
    const counts = rows.map(fineBucket);
    expect(new Set(counts).size).toBe(4);
  });
});

describe("текстовый водитель и «нужна сумма»", () => {
  it("водитель только текстом считается названным", () => {
    expect(fineStatus({ ...base, driver_name: "Deutzer R." })).toBe("driver_known");
    expect(fineBucket({ ...base, driver_name: "Deutzer R." })).toBe("to_pay");
    expect(fineBucket({ ...base })).toBe("needs_driver");
  });
  it("нужна сумма — только в корзине «к оплате»", () => {
    expect(fineNeedsAmount({ ...base, driver_name: "X", amount: null })).toBe(true);
    expect(fineNeedsAmount({ ...base, driver_name: "X", forwarded_on: "2026-01-01", amount: null })).toBe(false);
    expect(fineNeedsAmount({ ...base, amount: null })).toBe(false);
    expect(fineNeedsAmount({ ...base, driver_name: "X", amount: 10 })).toBe(false);
  });
});
