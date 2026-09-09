import { describe, expect, it } from "vitest";
import {
  pickPersonalIds,
  formatIban,
  formatTaxId,
  parsePersonalIds,
  formatSvNumber,
  isValidBic,
  isValidIban,
  isValidSvNumber,
  isValidTaxId,
  normalizeBic,
  normalizeIban,
  normalizeSvNumber,
  normalizeTaxId,
} from "./ids";

describe("normalizeTaxId", () => {
  it("keeps digits only", () => {
    expect(normalizeTaxId(" 12 345 678 901 ")).toBe("12345678901");
    expect(normalizeTaxId("12/345.678-901")).toBe("12345678901");
    expect(normalizeTaxId("")).toBe("");
  });
});

describe("isValidTaxId", () => {
  it("wants exactly eleven digits", () => {
    expect(isValidTaxId("12345678901")).toBe(true);
    expect(isValidTaxId("1234567890")).toBe(false);
    expect(isValidTaxId("123456789012")).toBe(false);
  });
  it("treats an empty field as «not filled», not as an error", () => {
    expect(isValidTaxId("")).toBe(true);
  });
});

describe("formatTaxId", () => {
  it("groups the way the German tax id is written", () => {
    expect(formatTaxId("12345678901")).toBe("12 345 678 901");
    expect(formatTaxId("")).toBe("");
  });
  it("leaves an unexpected length untouched", () => {
    expect(formatTaxId("12345")).toBe("12345");
  });
});

describe("normalizeSvNumber", () => {
  it("strips separators and upper-cases the surname letter", () => {
    expect(normalizeSvNumber("12 190555 m 123")).toBe("12190555M123");
    expect(normalizeSvNumber("")).toBe("");
  });
});

describe("isValidSvNumber", () => {
  it("wants eight digits, a letter, then three digits", () => {
    expect(isValidSvNumber("12190555M123")).toBe(true);
    expect(isValidSvNumber("12190555123")).toBe(false);
    expect(isValidSvNumber("12190555MM12")).toBe(false);
    expect(isValidSvNumber("1219055M123")).toBe(false);
  });
  it("treats an empty field as «not filled»", () => {
    expect(isValidSvNumber("")).toBe(true);
  });
});

describe("formatSvNumber", () => {
  it("groups as area / birth date / letter / serial", () => {
    expect(formatSvNumber("12190555M123")).toBe("12 190555 M 123");
  });
  it("returns anything unparseable untouched", () => {
    expect(formatSvNumber("12190")).toBe("12190");
  });
});

describe("normalizeIban", () => {
  it("upper-cases and drops every space", () => {
    expect(normalizeIban(" de89 3704 0044 0532 0130 00 ")).toBe("DE89370400440532013000");
    expect(normalizeIban("")).toBe("");
  });
});

describe("isValidIban", () => {
  it("accepts real IBANs of different countries", () => {
    expect(isValidIban("DE89370400440532013000")).toBe(true);
    expect(isValidIban("AT611904300234573201")).toBe(true);
    expect(isValidIban("PL61109010140000071219812874")).toBe(true);
    expect(isValidIban("GB82WEST12345698765432")).toBe(true);
  });
  it("rejects a single mistyped digit — that is the whole point of mod-97", () => {
    expect(isValidIban("DE89370400440532013001")).toBe(false);
    expect(isValidIban("AT611904300234573202")).toBe(false);
  });
  it("rejects the wrong length for a known country", () => {
    expect(isValidIban("DE8937040044053201300")).toBe(false);
  });
  it("rejects malformed input", () => {
    expect(isValidIban("XX")).toBe(false);
    expect(isValidIban("1289370400440532013000")).toBe(false);
  });
  it("treats an empty field as «not filled»", () => {
    expect(isValidIban("")).toBe(true);
  });
});

describe("formatIban", () => {
  it("groups by four for reading", () => {
    expect(formatIban("DE89370400440532013000")).toBe("DE89 3704 0044 0532 0130 00");
    expect(formatIban("")).toBe("");
  });
});

describe("normalizeBic", () => {
  it("upper-cases and trims", () => {
    expect(normalizeBic(" cobadeffxxx ")).toBe("COBADEFFXXX");
  });
});

describe("isValidBic", () => {
  it("accepts eight and eleven character codes", () => {
    expect(isValidBic("COBADEFF")).toBe(true);
    expect(isValidBic("COBADEFFXXX")).toBe(true);
  });
  it("rejects other lengths and stray digits in the bank code", () => {
    expect(isValidBic("COBADEF")).toBe(false);
    expect(isValidBic("COBADEFFXX")).toBe(false);
    expect(isValidBic("C0BADEFF")).toBe(false);
  });
  it("treats an empty field as «not filled»", () => {
    expect(isValidBic("")).toBe(true);
  });
});

describe("parsePersonalIds", () => {
  const form = (entries: Record<string, string>) => {
    const data = new FormData();
    for (const [key, value] of Object.entries(entries)) data.append(key, value);
    return data;
  };

  it("normalizes every field the way it is stored", () => {
    const { values } = parsePersonalIds(
      form({
        tax_id: "12 345 678 901",
        social_security_number: "12 190555 m 123",
        health_insurance: "  AOK Bayern ",
        iban: "de89 3704 0044 0532 0130 00",
        bic: " cobadeffxxx ",
      }),
    );
    expect(values).toEqual({
      tax_id: "12345678901",
      social_security_number: "12190555M123",
      health_insurance: "AOK Bayern",
      iban: "DE89370400440532013000",
      bic: "COBADEFFXXX",
    });
  });

  it("accepts a form where the block was left empty", () => {
    const { values, valid } = parsePersonalIds(form({}));
    expect(valid).toBe(true);
    expect(values.iban).toBe("");
  });

  it("refuses an IBAN with a mistyped digit", () => {
    expect(parsePersonalIds(form({ iban: "DE89 3704 0044 0532 0130 01" })).valid).toBe(false);
  });

  it("refuses a tax id of the wrong length", () => {
    expect(parsePersonalIds(form({ tax_id: "12345" })).valid).toBe(false);
  });

  it("does not judge the health insurance name", () => {
    expect(parsePersonalIds(form({ health_insurance: "Techniker Krankenkasse" })).valid).toBe(true);
  });
});

describe("pickPersonalIds — фильтр на границе server action", () => {
  it("оставляет ровно пять известных полей", () => {
    const out = pickPersonalIds({
      tax_id: "12345678901",
      social_security_number: "12190555M123",
      health_insurance: "AOK",
      iban: "DE89370400440532013000",
      bic: "COBADEFFXXX",
    });
    expect(Object.keys(out!).sort()).toEqual([
      "bic",
      "health_insurance",
      "iban",
      "social_security_number",
      "tax_id",
    ]);
  });

  it("выбрасывает всё постороннее — action вызывают и мимо формы", () => {
    // Именно так подделанный запрос перевешивал бы связку сотрудник↔аккаунт,
    // минуя админский гард с 2FA.
    const out = pickPersonalIds({
      tax_id: "12345678901",
      user_id: "00000000-0000-0000-0000-000000000000",
      archived_at: "2020-01-01",
      is_active: false,
      organization_id: "чужая",
    });
    expect(out).not.toHaveProperty("user_id");
    expect(out).not.toHaveProperty("archived_at");
    expect(out).not.toHaveProperty("is_active");
    expect(out).not.toHaveProperty("organization_id");
    expect(out!.tax_id).toBe("12345678901");
  });

  it("нестроковое значение отбрасывается, а не приводится к строке", () => {
    const out = pickPersonalIds({ tax_id: 12345678901, iban: null, bic: { a: 1 } });
    expect(out).toEqual({});
  });

  it("не объект — значит нечего писать", () => {
    expect(pickPersonalIds(undefined)).toBeUndefined();
    expect(pickPersonalIds(null)).toBeUndefined();
    expect(pickPersonalIds("tax_id=1")).toBeUndefined();
  });
});
