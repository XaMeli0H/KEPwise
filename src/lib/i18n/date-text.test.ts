// Свое поле даты: текст «ДД.ММ.ГГГГ» ↔ ISO, которая уходит в форму.
import { describe, expect, it } from "vitest";
import { dateTextToIso, isoToDateText, maskDateText } from "./date-text";

describe("isoToDateText", () => {
  it("ISO → ДД.ММ.ГГГГ, мусор и пусто — пусто", () => {
    expect(isoToDateText("2026-10-05")).toBe("05.10.2026");
    expect(isoToDateText("")).toBe("");
    expect(isoToDateText(null)).toBe("");
    expect(isoToDateText("05.10.2026")).toBe("");
  });
});

describe("dateTextToIso", () => {
  it("полная дата — ISO, пусто — пусто", () => {
    expect(dateTextToIso("05.10.2026")).toBe("2026-10-05");
    expect(dateTextToIso("5.1.2026")).toBe("2026-01-05");
    expect(dateTextToIso("2026-10-05")).toBe("2026-10-05");
    expect(dateTextToIso("  ")).toBe("");
  });
  it("недописанная и несуществующая дата — null, а не пусто", () => {
    expect(dateTextToIso("05.10.")).toBeNull();
    expect(dateTextToIso("05.10.20")).toBeNull();
    expect(dateTextToIso("31.02.2026")).toBeNull();
    expect(dateTextToIso("29.02.2026")).toBeNull();
    expect(dateTextToIso("29.02.2028")).toBe("2028-02-29");
    expect(dateTextToIso("05.10.0202")).toBeNull();
    expect(dateTextToIso("вчера")).toBeNull();
  });
});

describe("maskDateText", () => {
  it("цифры сами раскладываются по точкам, хвостовой точки нет", () => {
    expect(maskDateText("0")).toBe("0");
    expect(maskDateText("05")).toBe("05");
    expect(maskDateText("051")).toBe("05.1");
    expect(maskDateText("05102026")).toBe("05.10.2026");
    expect(maskDateText("051020269")).toBe("05.10.2026");
  });
  it("свои точки и вставленная ISO остаются смыслом", () => {
    expect(maskDateText("1.2.2026")).toBe("1.2.2026");
    expect(maskDateText("2026-10-05")).toBe("05.10.2026");
    expect(maskDateText("05/10")).toBe("05.10");
  });
  it("набор продолжается после точки, которую поставила маска", () => {
    expect(maskDateText("05.102")).toBe("05.10.2");
    expect(maskDateText("05.10.20265")).toBe("05.10.2026");
    expect(maskDateText("05.")).toBe("05.");
  });
});
