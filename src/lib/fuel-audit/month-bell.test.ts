import { describe, expect, it } from "vitest";
import { fuelBellLine, type BellMonth } from "./month-bell";

const sep = (over: Partial<BellMonth> = {}): BellMonth => ({
  month: "2026-09", closed: false, hasBothInvoices: false, deadline: null, hasData: true, ...over,
});

describe("fuelBellLine — колокольчик месяцев топлива", () => {
  it("все закрыты — строки нет", () => {
    expect(fuelBellLine([sep({ closed: true }), sep({ month: "2026-08", closed: true })], "2026-10-20", true)).toBeNull();
  });
  it("нет месяцев — строки нет", () => {
    expect(fuelBellLine([], "2026-10-20", true)).toBeNull();
  });
  it("сентябрь не закрыт, счетов нет, 5 октября — ждём счёт, строки нет", () => {
    expect(fuelBellLine([sep()], "2026-10-05", true)).toBeNull();
  });
  it("10 октября ещё тихо, с 11-го — строка", () => {
    expect(fuelBellLine([sep()], "2026-10-10", true)).toBeNull();
    expect(fuelBellLine([sep()], "2026-10-11", true)).toEqual({ count: 1, firstMonth: "2026-09", tone: "info" });
  });
  it("счета на месте — строка сразу после конца месяца", () => {
    expect(fuelBellLine([sep({ hasBothInvoices: true })], "2026-10-01", true)).toEqual({ count: 1, firstMonth: "2026-09", tone: "info" });
  });
  it("срок возражения через 6 дней — жёлтая", () => {
    expect(fuelBellLine([sep({ hasBothInvoices: true, deadline: "2026-10-30" })], "2026-10-24", true)?.tone).toBe("warn");
  });
  it("граница срока: -8 дней info, -7 warn, 0 warn, +1 warn, +30 warn", () => {
    const m = sep({ hasBothInvoices: true, deadline: "2026-12-15" });
    expect(fuelBellLine([m], "2026-12-07", true)?.tone).toBe("info");
    expect(fuelBellLine([m], "2026-12-08", true)?.tone).toBe("warn");
    expect(fuelBellLine([m], "2026-12-15", true)?.tone).toBe("warn");
    expect(fuelBellLine([m], "2026-12-16", true)?.tone).toBe("warn");
    expect(fuelBellLine([m], "2027-01-14", true)?.tone).toBe("warn");
  });
  it("закрытый месяц после срока молчит", () => {
    expect(fuelBellLine([sep({ closed: true, hasBothInvoices: true, deadline: "2026-12-15" })], "2026-12-20", true)).toBeNull();
  });
  it("«счета не сверяем» — строка сразу, без ожидания счёта", () => {
    expect(fuelBellLine([sep()], "2026-10-02", false)).toEqual({ count: 1, firstMonth: "2026-09", tone: "info" });
  });
  it("несколько месяцев: счёт и самый ранний; ждущий счёт месяц не считается", () => {
    const line = fuelBellLine(
      [sep({ month: "2026-09" }), sep({ month: "2026-08", hasBothInvoices: true }), sep({ month: "2026-07", hasBothInvoices: true })],
      "2026-10-05", true,
    );
    expect(line).toEqual({ count: 2, firstMonth: "2026-07", tone: "info" });
  });
  it("месяц без заправок и счетов (hasData=false) строки не даёт", () => {
    expect(fuelBellLine([sep({ hasData: false })], "2026-10-20", true)).toBeNull();
    expect(fuelBellLine([sep({ hasData: false }), sep({ month: "2026-08" })], "2026-10-20", false)?.count).toBe(1);
  });
});
