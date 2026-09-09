import { describe, expect, it } from "vitest";
import { insuranceFields, parseAmount, pickInsurance } from "./insurance";

describe("parseAmount", () => {
  it("reads a plain number", () => {
    expect(parseAmount("450")).toBe(450);
    expect(parseAmount("450.5")).toBe(450.5);
  });

  it("reads the German notation people copy from an insurance letter", () => {
    expect(parseAmount("1.234,56")).toBe(1234.56);
    expect(parseAmount("1 234,50")).toBe(1234.5);
    expect(parseAmount("89,90 €")).toBe(89.9);
  });

  it("returns null for empty or unparseable input", () => {
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("   ")).toBeNull();
    expect(parseAmount("keine Angabe")).toBeNull();
  });

  it("refuses a negative amount — the database rejects it too", () => {
    expect(parseAmount("-100")).toBeNull();
  });
});

describe("insuranceFields", () => {
  const raw = {
    insurance_kind: "vollkasko",
    deductible: "500",
    premium: "89,90",
    premium_period: "month",
  };

  it("keeps the insurance details on an insurance document", () => {
    expect(insuranceFields("insurance", raw)).toEqual({
      insurance_kind: "vollkasko",
      deductible: 500,
      premium: 89.9,
      premium_period: "month",
    });
  });

  it("clears them when the document is not an insurance one", () => {
    // Человек сменил тип документа со «Страховка» на «Лизинг» — старые суммы
    // остаться не должны, иначе в базе живут данные без владельца.
    expect(insuranceFields("leasing", raw)).toEqual({
      insurance_kind: null,
      deductible: null,
      premium: null,
      premium_period: null,
    });
  });

  it("rejects an unknown policy kind instead of writing it", () => {
    expect(insuranceFields("insurance", { ...raw, insurance_kind: "kasko" }).insurance_kind).toBeNull();
  });

  it("defaults the period to a year when a price is given without one", () => {
    const out = insuranceFields("insurance", { ...raw, premium_period: "" });
    expect(out.premium_period).toBe("year");
  });

  it("leaves no period when there is no price", () => {
    const out = insuranceFields("insurance", { ...raw, premium: "", premium_period: "" });
    expect(out.premium).toBeNull();
    expect(out.premium_period).toBeNull();
  });
});

describe("суммы из писем страховщиков", () => {
  it("тысячи без копеек по-немецки", () => {
    // «1.234» в немецком письме — тысяча двести тридцать четыре, а не 1,234.
    expect(parseAmount("1.234")).toBe(1234);
  });

  it("тысячи с копейками в обеих записях", () => {
    expect(parseAmount("1.234,56")).toBe(1234.56);
    expect(parseAmount("1,234.56")).toBe(1234.56);
  });

  it("ноль — это ноль, а не пустота", () => {
    // Франшиза 0 € бывает и означает «без франшизы».
    expect(parseAmount("0")).toBe(0);
    expect(parseAmount("0,00")).toBe(0);
  });

  it("минус ноль не проходит как отрицательное", () => {
    expect(parseAmount("-0")).toBe(0);
  });

  it("неразрывный пробел из письма не мешает", () => {
    expect(parseAmount("1\u00a0234,50")).toBe(1234.5);
  });

  it("мусор вместо числа даёт пустоту, а не NaN", () => {
    expect(parseAmount("nach Absprache")).toBeNull();
    expect(parseAmount("—")).toBeNull();
    expect(parseAmount("1.2.3.4")).toBeNull();
  });

  it("отрицательная сумма не проходит — база её тоже не примет", () => {
    expect(parseAmount("-500")).toBeNull();
    expect(parseAmount("-1.234,56")).toBeNull();
  });
});

describe("страховые поля при смене типа документа", () => {
  it("чистятся все четыре поля разом", () => {
    const out = insuranceFields("registration", {
      insurance_kind: "vollkasko",
      deductible: "500",
      premium: "89,90",
      premium_period: "month",
    });
    expect(Object.values(out).every((v) => v === null)).toBe(true);
  });

  it("франшиза без цены сохраняется, период при этом не появляется", () => {
    const out = insuranceFields("insurance", { deductible: "1000", premium: "" });
    expect(out.deductible).toBe(1000);
    expect(out.premium).toBeNull();
    expect(out.premium_period).toBeNull();
  });

  it("нулевая франшиза сохраняется, а не пропадает", () => {
    expect(insuranceFields("insurance", { deductible: "0" }).deductible).toBe(0);
  });
});

describe("pickInsurance — фильтр на границе server action", () => {
  it("оставляет только четыре страховых поля", () => {
    const out = pickInsurance({
      insurance_kind: "vollkasko",
      deductible: 500,
      premium: 89.9,
      premium_period: "month",
    });
    expect(out).toEqual({
      insurance_kind: "vollkasko",
      deductible: 500,
      premium: 89.9,
      premium_period: "month",
    });
  });

  it("выбрасывает попытку перевесить документ на чужую машину", () => {
    // Действие зовут и мимо формы: раньше объект расплющивался в insert
    // ПОСЛЕ organization_id, то есть перекрывал проверенные гардом поля.
    const out = pickInsurance({
      insurance_kind: "teilkasko",
      organization_id: "чужая",
      vehicle_id: "чужая машина",
      file_path: "orgB/secret.pdf",
      id: "подменённый",
    });
    expect(Object.keys(out).sort()).toEqual([
      "deductible",
      "insurance_kind",
      "premium",
      "premium_period",
    ]);
    expect(out.insurance_kind).toBe("teilkasko");
  });

  it("неизвестный вид полиса и мусорные суммы не проходят", () => {
    const out = pickInsurance({
      insurance_kind: "kasko",
      deductible: "пятьсот",
      premium: Number.NaN,
      premium_period: "неделя",
    });
    expect(out.insurance_kind).toBeNull();
    expect(out.deductible).toBeNull();
    expect(out.premium).toBeNull();
    expect(out.premium_period).toBeNull();
  });

  it("не объект — значит все четыре поля пустые", () => {
    expect(pickInsurance(undefined)).toEqual({
      insurance_kind: null,
      deductible: null,
      premium: null,
      premium_period: null,
    });
  });

  it("отрицательные суммы отбрасываются, как и в разборе формы", () => {
    expect(pickInsurance({ deductible: -100, premium: -1 })).toMatchObject({
      deductible: null,
      premium: null,
    });
  });
});
