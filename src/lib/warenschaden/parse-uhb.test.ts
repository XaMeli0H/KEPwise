import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isUhbText, parseUhbText } from "./parse-uhb";

const load = (name: string) =>
  readFileSync(join(__dirname, "__fixtures__", name), "utf8").split("\n").filter(Boolean);

describe("parseUhbText", () => {
  it("июньская редакция: все поля", () => {
    expect(parseUhbText(load("uhb-2026-06.txt"))).toEqual({
      parcelNumber: "11111111111",
      glsClaimNo: "DE0000523080",
      deliveryAddress: "Beispielstraße 7, 07743 Jena, Deutschland",
      invoiceNote: "",
      aplDate: "2026-05-05",
      weightKg: 0.2,
      amountEur: 74.99,
      withheldEur: 74.99,
      amountMismatch: false,
      kind: "lost",
      letterDate: "2026-06-11",
      addressee: "Muster Spedition, Max Mustermann, Musterweg 1, 12345 Musterstadt, Deutschland",
      creditorNo: "1234567890",
      depotCode: "DE 160",
    });
  });

  it("сентябрьская редакция: повреждение и другая сумма", () => {
    const r = parseUhbText(load("uhb-2026-09.txt"));
    expect(r.kind).toBe("damaged");
    expect(r.amountEur).toBe(419.75);
    expect(r.withheldEur).toBe(419.75);
    expect(r.parcelNumber).toBe("22222222222");
    expect(r.glsClaimNo).toBe("DE0000551299");
    expect(r.amountMismatch).toBe(false);
  });

  it("порядок строк не важен (кроме адресата)", () => {
    const lines = load("uhb-2026-06.txt");
    const expected = parseUhbText(lines);
    const reversed = parseUhbText([...lines].reverse());
    expect({ ...reversed, addressee: undefined }).toEqual({ ...expected, addressee: undefined });
  });

  it("сумма удержания расходится с требованием", () => {
    const lines = load("uhb-2026-09.txt").map((l) => (l === "Euro 419,75" ? "Euro 420,00" : l));
    const r = parseUhbText(lines);
    expect(r.amountEur).toBe(419.75);
    expect(r.withheldEur).toBe(420);
    expect(r.amountMismatch).toBe(true);
  });

  it("пустой текст: ничего не выдумываем", () => {
    const r = parseUhbText([]);
    expect(r.amountMismatch).toBe(false);
    expect(r.parcelNumber).toBeUndefined();
    expect(r.kind).toBeUndefined();
  });
});

describe("isUhbText", () => {
  it("настоящее письмо — да", () => {
    expect(isUhbText(load("uhb-2026-06.txt"))).toBe(true);
  });
  it("Task Report — нет", () => {
    expect(isUhbText(["Task Report", "Paketnummer: 11111111111"])).toBe(false);
  });
});
