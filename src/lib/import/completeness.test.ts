import { describe, expect, it } from "vitest";
import { markMissing } from "./completeness";
import type { AnalyzeResult } from "./schema";

const empty: AnalyzeResult = {
  vehicles: [],
  employees: [],
  leaves: [],
  damages: [],
  cards: [],
  inventory: [],
  fines: [],
  notes: "",
  confidence: 1,
};

const withEmployee = (r: Record<string, unknown>): AnalyzeResult => ({
  ...empty,
  employees: [{ full_name: "Пётр Новиков", ...r } as AnalyzeResult["employees"][number]],
});

describe("markMissing — что просим дозаполнить вручную", () => {
  it("пустые полезные поля попадают в список", () => {
    const out = markMissing(withEmployee({}));
    expect(out.employees[0].missing).toEqual(["phone", "employed_since"]);
  });

  it("заполненные поля в список не попадают", () => {
    const out = markMissing(withEmployee({ phone: "+49 170 1", employed_since: "2026-01-01" }));
    expect(out.employees[0].missing).toBeUndefined();
  });

  it("непонятая страна прав просит дозаполнения, а не роняет строку", () => {
    // «Rumänien» в базу не уедет: там хранится код ISO, а угадывать по названию
    // нельзя — «RU» это Россия. Но человек должен узнать об этом ДО импорта,
    // а не из отказа базы после.
    const out = markMissing(
      withEmployee({ phone: "+49 170 1", employed_since: "2026-01-01", licence_country: "Rumänien" }),
    );
    expect(out.employees[0].missing).toEqual(["licence_country"]);
  });

  it("готовый код страны вопросов не вызывает", () => {
    const out = markMissing(
      withEmployee({ phone: "+49 170 1", employed_since: "2026-01-01", licence_country: "RO" }),
    );
    expect(out.employees[0].missing).toBeUndefined();
  });
});
