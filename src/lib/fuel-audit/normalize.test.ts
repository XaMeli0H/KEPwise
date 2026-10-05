import { describe, expect, it } from "vitest";
import { localToUtcIso, normalizeProduct, parseLocalDateTime, roundCents, txKey } from "./normalize";

describe("normalizeProduct", () => {
  it("maps Hoyer names", () => {
    expect(normalizeProduct("Diesel")).toBe("diesel");
    expect(normalizeProduct("Super E10")).toBe("petrol");
    expect(normalizeProduct("AdBlue")).toBe("adblue");
    expect(normalizeProduct("Strom AC")).toBe("electric");
    expect(normalizeProduct("Scheibenreiniger")).toBe("other");
  });

  it("maps additional real-world variants", () => {
    expect(normalizeProduct("Diesel B7")).toBe("diesel");
    expect(normalizeProduct("Super Plus")).toBe("petrol");
    // Счёт Hoyer D944824: HVO — парафиновый дизель (EN 15940) для того же мотора.
    expect(normalizeProduct("HVO100 (DIN EN15940")).toBe("diesel");
    expect(normalizeProduct("HVO 100")).toBe("diesel");
    expect(normalizeProduct("AdBlue(R)")).toBe("adblue");
  });
});

describe("parseLocalDateTime", () => {
  it("parses dd.mm.yyyy HH:MM", () => {
    expect(parseLocalDateTime("31.08.2026 17:16")).toBe("2026-08-31T17:16");
    expect(parseLocalDateTime("3.8.2026 4:10")).toBe("2026-08-03T04:10");
  });
  it("rejects garbage", () => {
    expect(parseLocalDateTime("2026-08-31")).toBeNull();
    expect(parseLocalDateTime("31.13.2026 10:00")).toBeNull();
  });
  it("rejects calendar-invalid dates", () => {
    expect(parseLocalDateTime("31.02.2026 10:00")).toBeNull();
    expect(parseLocalDateTime("31.04.2026 10:00")).toBeNull();
    expect(parseLocalDateTime("29.02.2026 10:00")).toBeNull(); // 2026 не високосный
    expect(parseLocalDateTime("29.02.2028 10:00")).toBe("2028-02-29T10:00"); // 2028 високосный
  });
});

describe("localToUtcIso", () => {
  it("Berlin summer is UTC+2", () => {
    expect(localToUtcIso("2026-08-31T17:16", "Europe/Berlin")).toBe("2026-08-31T15:16:00.000Z");
  });
  it("Berlin winter is UTC+1", () => {
    expect(localToUtcIso("2026-01-15T06:00", "Europe/Berlin")).toBe("2026-01-15T05:00:00.000Z");
  });
  it("handles the spring-forward DST switch day in Berlin", () => {
    expect(localToUtcIso("2026-03-29T04:10", "Europe/Berlin")).toBe("2026-03-29T02:10:00.000Z");
  });
  it("handles the fall-back DST switch day in Berlin", () => {
    expect(localToUtcIso("2026-10-25T06:00", "Europe/Berlin")).toBe("2026-10-25T05:00:00.000Z");
  });
});

describe("txKey", () => {
  it("prints liters with two decimals like numeric(8,2)::text", () => {
    expect(txKey("hoyer", "482682", "2026-08-31T17:16", 46.34)).toBe("hoyer:482682:2026-08-31T17:16:46.34");
    expect(txKey("hoyer", "482682", "2026-08-31T17:16", 75)).toBe("hoyer:482682:2026-08-31T17:16:75.00");
  });
});

describe("roundCents", () => {
  it("rounds half away from zero based on the decimal text", () => {
    expect(roundCents(1.005)).toBe(1.01);
    expect(roundCents("46,345")).toBe(46.35);
    expect(roundCents(-0.005)).toBe(-0.01);
  });
  it("accepts decimal comma and surrounding spaces", () => {
    expect(roundCents(" 46,34 ")).toBe(46.34);
    expect(roundCents("100,97")).toBe(100.97);
  });
  it("truncates below the half-cent threshold", () => {
    expect(roundCents(1.004)).toBe(1.0);
    expect(roundCents("46,344")).toBe(46.34);
  });
  it("returns null for non-finite input", () => {
    expect(roundCents(NaN)).toBeNull();
    expect(roundCents(Infinity)).toBeNull();
    expect(roundCents("abc")).toBeNull();
    expect(roundCents("")).toBeNull();
  });
});
