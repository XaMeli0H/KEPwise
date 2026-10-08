import { describe, expect, it } from "vitest";
import { canVoidSource, monthBounds, shiftMonth, sourceLabelKey } from "./odometer-journal";

describe("соседний месяц и границы", () => {
  it("переносит год в обе стороны", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
  });

  it("последний день считает по календарю, включая февраль високосного года", () => {
    expect(monthBounds("2026-02")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(monthBounds("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(monthBounds("2026-09")).toEqual({ from: "2026-09-01", to: "2026-09-30" });
  });
});

describe("что можно аннулировать (решение 31)", () => {
  it("своё — можно", () => {
    // `monthly_round` — исторический источник закрытого экрана обхода одометра:
    // строки с ним лежат на проде, и опечатку в них чинят так же, как в новых.
    expect(canVoidSource("monthly_round")).toBe(true);
    expect(canVoidSource("manual")).toBe(true);
  });

  it("акт передачи и телематику — нельзя", () => {
    expect(canVoidSource("handover")).toBe(false);
    expect(canVoidSource("telematics")).toBe(false);
  });
});

describe("подпись источника", () => {
  it("исторический месячный обход не превращается в «вручную»", () => {
    expect(sourceLabelKey("monthly_round")).toBe("odoSourceRound");
  });

  it("показание с обхода машины — это «вручную»: число назвал человек", () => {
    expect(sourceLabelKey("manual")).toBe("rptSourceManual");
  });

  it("прибор и акт передачи названы своими словами", () => {
    expect(sourceLabelKey("telematics")).toBe("rptSourceTelematics");
    expect(sourceLabelKey("handover")).toBe("rptSourceHandover");
  });

  it("точка передачи между связанными фирмами — своей подписью, не «вручную»", () => {
    expect(sourceLabelKey("transfer")).toBe("lnkOdoSourceTransfer");
    expect(canVoidSource("transfer")).toBe(false);
  });

  it("незнакомый источник не притворяется прибором", () => {
    expect(sourceLabelKey("from_mars")).toBe("rptSourceManual");
  });
});
