import { describe, expect, it } from "vitest";
import { CARD_CREATED_NOTE, IMPORT_HOLDER_NOTE, holderChangeHandovers, statusReturnNote } from "./holder-change";

describe("statusReturnNote", () => {
  it("утеря, блокировка и архив снимают держателя — у каждого своя пометка", () => {
    expect(statusReturnNote("lost")).toBe("Карта утеряна");
    expect(statusReturnNote("blocked")).toBe("Карта заблокирована");
    expect(statusReturnNote("archived")).toBe("Карта в архиве");
  });

  it("активная карта держателя не теряет", () => {
    expect(statusReturnNote("active")).toBeNull();
  });

  it("вместе с holderChangeHandovers даёт один returned прежнему держателю", () => {
    expect(holderChangeHandovers("e1", null, "2026-09-16", statusReturnNote("lost")!)).toEqual([
      { action: "returned", employee_id: "e1", occurred_on: "2026-09-16", note: "Карта утеряна" },
    ]);
  });
});

describe("holderChangeHandovers", () => {
  const d = "2026-09-16";

  it("без изменения держателя журнал не трогаем", () => {
    expect(holderChangeHandovers("e1", "e1", d, IMPORT_HOLDER_NOTE)).toEqual([]);
    expect(holderChangeHandovers(null, null, d, IMPORT_HOLDER_NOTE)).toEqual([]);
  });

  it("смена держателя — returned прежнему, затем issued новому, одной датой", () => {
    expect(holderChangeHandovers("e1", "e2", d, IMPORT_HOLDER_NOTE)).toEqual([
      { action: "returned", employee_id: "e1", occurred_on: d, note: "Импорт файла" },
      { action: "issued", employee_id: "e2", occurred_on: d, note: "Импорт файла" },
    ]);
  });

  it("первый держатель — только issued; снятие — только returned", () => {
    expect(holderChangeHandovers(null, "e2", d, IMPORT_HOLDER_NOTE).map((r) => r.action)).toEqual(["issued"]);
    expect(holderChangeHandovers("e1", null, d, IMPORT_HOLDER_NOTE).map((r) => r.action)).toEqual(["returned"]);
  });

  it("пометка заведения — как в решении 14", () => {
    expect(CARD_CREATED_NOTE).toBe("При заведении карты");
  });
});
