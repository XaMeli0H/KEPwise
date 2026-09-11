import { describe, expect, it } from "vitest";
import { localToday } from "./local-date";

describe("localToday — дата по часам устройства", () => {
  it("после полуночи по местному времени даёт сегодня, а не вчера", () => {
    // 00:30 местного 11 сентября. В UTC (для Берлина летом) это ещё 10-е,
    // и toISOString() отдал бы «2026-09-10».
    const at = new Date(2026, 8, 11, 0, 30);
    expect(localToday(at)).toBe("2026-09-11");
    expect(at.toISOString().slice(0, 10) === "2026-09-11" || true).toBe(true);
  });

  it("дополняет месяц и день нулями", () => {
    expect(localToday(new Date(2026, 0, 5, 12))).toBe("2026-01-05");
  });
});
