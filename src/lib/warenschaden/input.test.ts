import { describe, expect, it } from "vitest";
import {
  claimKeyOf,
  extraParcelsOf,
  fileKindsOf,
  monthStart,
  optionalAmount,
  optionalDate,
  optionalInstant,
  parcelBasesOf,
  requireOwnPaths,
  splitOf,
  unionPaths,
} from "./input";

const ORG = "org-1";
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as { digest?: string }).digest;
  }
  return "no error";
};

describe("разбор входа Warenschaden", () => {
  it("сумма: пусто — null, NaN/бесконечность/минус/строка — invalid_payload, копейки округляются", () => {
    expect(optionalAmount(undefined)).toBeNull();
    expect(optionalAmount(null)).toBeNull();
    expect(optionalAmount(419.754)).toBe(419.75);
    for (const bad of [NaN, Infinity, -1, "419,75"]) expect(code(() => optionalAmount(bad))).toBe("invalid_payload");
  });

  it("даты: пусто — null, несуществующая — invalid_date", () => {
    expect(optionalDate("")).toBeNull();
    expect(optionalDate("2026-09-04")).toBe("2026-09-04");
    expect(code(() => optionalDate("2026-02-31"))).toBe("invalid_date");
  });

  it("момент доставки: ISO с поясом и местная минута в поясе фирмы", () => {
    expect(optionalInstant("2026-10-08T12:30:00.000Z", "Europe/Berlin")).toBe("2026-10-08T12:30:00.000Z");
    expect(optionalInstant("2026-10-08T14:30", "Europe/Berlin")).toBe("2026-10-08T12:30:00.000Z");
    expect(code(() => optionalInstant("gestern", "Europe/Berlin"))).toBe("invalid_date");
  });

  it("доп. посылки: без пустых, повторов и основной; ключи связки — 11 цифр", () => {
    expect(extraParcelsOf(["922091465031", " 92209146503 ", "", "555"], "92209146503")).toEqual(["555"]);
    expect(parcelBasesOf(["922091465031", "555", "555"])).toEqual(["92209146503", "555"]);
  });

  it("ключ дубля бумаги — без пробелов и в верхнем регистре", () => {
    expect(claimKeyOf(" de 0000 551299 ")).toBe("DE0000551299");
  });

  it("пути: только своя папка warenschaden, иначе invalid_file_path", () => {
    expect(requireOwnPaths([`${ORG}/warenschaden/a.pdf`], ORG)).toEqual([`${ORG}/warenschaden/a.pdf`]);
    expect(code(() => requireOwnPaths([`${ORG}/complaints/a.pdf`], ORG))).toBe("invalid_file_path");
    expect(code(() => requireOwnPaths([`${ORG}/warenschaden/../x/a.pdf`], ORG))).toBe("invalid_file_path");
    expect(code(() => requireOwnPaths("x", ORG))).toBe("invalid_file_path");
  });

  it("метки бумаг: только для своих путей и известных типов", () => {
    const p = `${ORG}/warenschaden/a.pdf`;
    expect(fileKindsOf({ [p]: "uhb", "other/x.pdf": "rve" }, [p])).toEqual({ [p]: "uhb" });
    expect(code(() => fileKindsOf({ [p]: "letter" }, [p]))).toBe("invalid_payload");
  });

  it("доли: неизвестный пресет и NaN — invalid_payload; степень вины из списка", () => {
    expect(splitOf({ preset: "half", faultLevel: "gross" }, ORG)).toMatchObject({ preset: "half", faultLevel: "gross", filePaths: [] });
    expect(code(() => splitOf({ preset: "all" }, ORG))).toBe("invalid_payload");
    expect(code(() => splitOf({ preset: "custom", companyEur: NaN }, ORG))).toBe("invalid_payload");
    expect(code(() => splitOf({ preset: "half", faultLevel: "huge" }, ORG))).toBe("invalid_payload");
  });

  it("месяц: YYYY-MM → первое число, иначе invalid_month", () => {
    expect(monthStart("2026-10")).toBe("2026-10-01");
    for (const bad of ["2026-13", "2026-10-01", "", 202610]) expect(code(() => monthStart(bad))).toBe("invalid_month");
  });

  it("объединение путей без повторов", () => {
    expect(unionPaths(["a", "b"], ["b", "c"])).toEqual(["a", "b", "c"]);
    expect(unionPaths(null, ["c"])).toEqual(["c"]);
  });
});
