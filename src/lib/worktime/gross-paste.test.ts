import { describe, expect, it } from "vitest";
import { parseGrossPaste, parseAmountCents, type PasteEmployee } from "./gross-paste";

const emps: PasteEmployee[] = [
  { id: "e1", name: "Frank Ziegel", code: "6434" },
  { id: "e2", name: "Imp Eins", code: "IMP01" },
  { id: "e3", name: "Anna Müller", code: null },
];

describe("parseAmountCents", () => {
  it.each([
    ["2.502,00", 250200],
    ["1 234,56", 123456],
    ["2502", 250200],
    ["2502.5", 250250],
    ["2502.50", 250250],
    ["2.502", 250200],
    ["1.234.567", 123456700],
    ["1.234.567,8", 123456780],
    ["0,5", 50],
    ["€ 2.502,00", 250200],
    ["2502,00 EUR", 250200],
    ["0", 0],
  ])("%s -> %d", (s, c) => expect(parseAmountCents(s)).toBe(c));

  it.each(["abc", "", "-5", "12,345", "1,2,3", "12.34.56", "6434 250", "1.2345", "2.502,000"])("rejects %s", (s) =>
    expect(parseAmountCents(s)).toBeNull(),
  );
});

describe("parseGrossPaste", () => {
  it("parses tab, semicolon and whitespace layouts in German and plain formats", () => {
    const r = parseGrossPaste("6434\t2.502,00\nFrank Ziegel;2502\nIMP01 1 234,56", emps);
    expect(r.matched).toEqual([
      { employeeId: "e1", cents: 250200, line: 1 },
      { employeeId: "e2", cents: 123456, line: 3 },
    ]);
    // line 2 is the same person as line 1 (code 6434 == Frank Ziegel)
    expect(r.unmatched).toEqual([{ line: 2, text: "Frank Ziegel;2502", reason: "duplicate" }]);
  });

  it("matches code first, then name (case- and order-insensitive)", () => {
    const r = parseGrossPaste("6434\t2.502,00\nziegel frank;2502\nIMP01 1 234,56\nMÜLLER, anna\t100", emps);
    expect(r.matched).toEqual([
      { employeeId: "e1", cents: 250200, line: 1 },
      { employeeId: "e2", cents: 123456, line: 3 },
      { employeeId: "e3", cents: 10000, line: 4 },
    ]);
    expect(r.unmatched).toEqual([{ line: 2, text: "ziegel frank;2502", reason: "duplicate" }]);
  });

  it("name order-insensitive for a single line", () => {
    expect(parseGrossPaste("Ziegel Frank 2502", emps).matched).toEqual([{ employeeId: "e1", cents: 250200, line: 1 }]);
    expect(parseGrossPaste("Frank Ziegel;2502", emps).matched).toEqual([{ employeeId: "e1", cents: 250200, line: 1 }]);
  });

  it("reports no_employee, bad_amount, duplicate with 1-based lines and ignores empty lines", () => {
    const r = parseGrossPaste("\nNobody Here\t100\n\n6434\tabc\n6434\t100\n6434\t200\r\n", emps);
    expect(r.matched).toEqual([{ employeeId: "e1", cents: 10000, line: 5 }]);
    expect(r.unmatched).toEqual([
      { line: 2, text: "Nobody Here\t100", reason: "no_employee" },
      { line: 4, text: "6434\tabc", reason: "bad_amount" },
      { line: 6, text: "6434\t200", reason: "duplicate" },
    ]);
  });

  it("a name shared by two employees is not guessed", () => {
    const twins: PasteEmployee[] = [
      { id: "a", name: "Max Mustermann", code: null },
      { id: "b", name: "Mustermann Max", code: null },
    ];
    expect(parseGrossPaste("Max Mustermann 100", twins).unmatched[0].reason).toBe("no_employee");
  });

  it("a line with only one field is bad_amount or no_employee, never a crash", () => {
    const r = parseGrossPaste("6434\n2502", emps);
    expect(r.matched).toEqual([]);
    expect(r.unmatched).toHaveLength(2);
  });

  it("whitespace layout: a multi-token amount needs a decimal comma", () => {
    const r = parseGrossPaste("6434 160 250\nIMP01 1 234,56", emps);
    expect(r.matched).toEqual([{ employeeId: "e2", cents: 123456, line: 2 }]);
    expect(r.unmatched).toEqual([{ line: 1, text: "6434 160 250", reason: "bad_amount" }]);
  });

  it("case-insensitive code collisions are ambiguous", () => {
    const dup: PasteEmployee[] = [
      { id: "a", name: "Aaa Aaa", code: "AB1" },
      { id: "b", name: "Bbb Bbb", code: "ab1" },
    ];
    const r = parseGrossPaste("AB1\t100\nab1;200", dup);
    expect(r.matched).toEqual([]);
    expect(r.unmatched.map((u) => u.reason)).toEqual(["no_employee", "no_employee"]);
  });

  it("three columns: code + name + amount resolve to the same employee", () => {
    const r = parseGrossPaste("6434\tFrank Ziegel\t2.502,00\nIMP01;Imp Eins;100", emps);
    expect(r.matched).toEqual([
      { employeeId: "e1", cents: 250200, line: 1 },
      { employeeId: "e2", cents: 10000, line: 2 },
    ]);
    expect(r.unmatched).toEqual([]);
  });

  it("three columns resolving to different employees are not guessed", () => {
    const r = parseGrossPaste("6434\tImp Eins\t100\nFrank Ziegel;IMP01;100", emps);
    expect(r.matched).toEqual([]);
    expect(r.unmatched.map((u) => u.reason)).toEqual(["no_employee", "no_employee"]);
  });

  it("amounts above 10,000,000 EUR are bad_amount", () => {
    expect(parseAmountCents("10000000")).toBe(1_000_000_000);
    expect(parseAmountCents("10000000,01")).toBeNull();
    expect(parseAmountCents("99999999999999999999")).toBeNull();
    const r = parseGrossPaste("6434\t10.000.001,00", emps);
    expect(r.unmatched).toEqual([{ line: 1, text: "6434\t10.000.001,00", reason: "bad_amount" }]);
  });
});
