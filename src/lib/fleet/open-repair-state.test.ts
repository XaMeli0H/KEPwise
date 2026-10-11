import { describe, expect, it } from "vitest";
import { openRepairState } from "./open-repair-state";

describe("openRepairState", () => {
  it("есть ремонт: статус удержан, предупреждение включено, ошибки нет", () => {
    expect(openRepairState([{ id: "r1" }])).toEqual({ statusHeld: true, hasOpenRepair: true, showBlockError: false });
  });
  it("ремонтов нет: всё свободно", () => {
    expect(openRepairState([])).toEqual({ statusHeld: false, hasOpenRepair: false, showBlockError: false });
  });
  it("не загрузилось: статус считаем удержанным, hasOpenRepair не известен, строка ошибки", () => {
    expect(openRepairState(null)).toEqual({ statusHeld: true, hasOpenRepair: undefined, showBlockError: true });
  });
});
