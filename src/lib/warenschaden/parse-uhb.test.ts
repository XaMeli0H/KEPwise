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
      clientClaimNo: "DE0000000001",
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
    expect(r.clientClaimNo).toBe("DE0000000002");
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

  it("нестандартный вес не обнуляет остальные колонки", () => {
    const lines = load("uhb-2026-06.txt").map((l) => l.replace("0,20 74,99", "0,205 74,99"));
    const r = parseUhbText(lines);
    expect(r.weightKg).toBe(0.205);
    expect(r.aplDate).toBe("2026-05-05");
    expect(r.amountEur).toBe(74.99);
    const r2 = parseUhbText(load("uhb-2026-06.txt").map((l) => l.replace("0,20 74,99", "12,5 74,99")));
    expect(r2.weightKg).toBe(12.5);
    expect(r2.amountEur).toBe(74.99);
  });

  it("номер посылки из 13 цифр не обрезается до 12", () => {
    const lines = load("uhb-2026-06.txt").map((l) => l.replace("11111111111", "1111111111111"));
    expect(parseUhbText(lines).parcelNumber).toBeUndefined();
  });

  it.each([
    ["оба крестика", "[XX] in Verlust geraten [XX] beschädigt worden."],
    ["ни одного", "[ ] in Verlust geraten [ ] beschädigt worden."],
  ])("kind не угадывается: %s", (_n, line) => {
    const lines = load("uhb-2026-06.txt").map((l) => (l.includes("in Verlust geraten") ? line : l));
    expect(parseUhbText(lines).kind).toBeUndefined();
  });

  it("несуществующая дата — undefined", () => {
    const lines = load("uhb-2026-06.txt").map((l) => l.replace("Neuenstein, 11.06.2026", "Neuenstein, 99.99.2026"));
    expect(parseUhbText(lines).letterDate).toBeUndefined();
  });

  it("настоящая раскладка pdfjs: адресат без правой колонки, код депо отдельной строкой", () => {
    const lines = [
      "General Logistics Systems Germany • GLS Germany Straße 1-7 • 36286 Neuenstein",
      "General Logistics Systems",
      "Germany GmbH & Co. OHG",
      "Muster Spedition",
      "Gls-pakete.de",
      "Max Mustermann",
      "Schadencenter",
      "Musterweg 1",
      "GLS Germany Straße 1-7",
      "36286 Neuenstein | Deutschland",
      "12345 Musterstadt",
      "Deutschland",
      "Ihr Ansprechpartner:",
      "Erika Beispiel",
      "Neuenstein, 11.06.2026",
      "Durch das Depot auszufüllen:",
      "DE 160",
    ];
    const r = parseUhbText(lines);
    expect(r.addressee).toBe("Muster Spedition, Max Mustermann, Musterweg 1, 12345 Musterstadt, Deutschland");
    expect(r.depotCode).toBe("DE 160");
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
