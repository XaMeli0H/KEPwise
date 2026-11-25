import { describe, expect, it } from "vitest";
import { comparePlates, liftServiceOverdue } from "./sort";

describe("сортировка по цифрам госномера", () => {
  it("по числу, а не по буквам района; без цифр — в конец", () => {
    const plates = ["KW BL 200", "KW BL 11", "B-KEP 7", "KW BL 10", "OHNE", "B-KEP 10", "KW BL 100E"];
    expect([...plates].sort(comparePlates)).toEqual([
      "B-KEP 7", "B-KEP 10", "KW BL 10", "KW BL 11", "KW BL 100E", "KW BL 200", "OHNE",
    ]);
  });
});

describe("просроченный сервис — в самом верху списка «Автопарк»", () => {
  const row = (plate: string, overdue = false) => ({ plate, overdue });
  const lift = (rows: { plate: string; overdue: boolean }[]) =>
    liftServiceOverdue(rows, (r) => r.overdue).map((r) => r.plate);

  it("просроченные поднимаются, порядок по госномеру сохраняется в обеих группах", () => {
    expect(
      lift([row("KW BL 10"), row("KW BL 11", true), row("KW BL 20"), row("KW BL 21", true), row("KW BL 30")]),
    ).toEqual(["KW BL 11", "KW BL 21", "KW BL 10", "KW BL 20", "KW BL 30"]);
  });

  it("ТО внесли — машина возвращается на своё место по госномеру", () => {
    expect(lift([row("KW BL 10"), row("KW BL 11"), row("KW BL 20")])).toEqual(["KW BL 10", "KW BL 11", "KW BL 20"]);
  });

  it("весь парк просрочен или пуст — порядок прежний; входной список не меняется", () => {
    const all = [row("KW BL 10", true), row("KW BL 11", true)];
    expect(lift(all)).toEqual(["KW BL 10", "KW BL 11"]);
    expect(lift([])).toEqual([]);
    const mixed = [row("KW BL 10"), row("KW BL 11", true)];
    lift(mixed);
    expect(mixed.map((r) => r.plate)).toEqual(["KW BL 10", "KW BL 11"]);
  });
});
