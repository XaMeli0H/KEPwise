import { describe, expect, it } from "vitest";
import { runMatchesPayload, runSheetFor } from "./run-sheet";

const rights = (...modules: string[]) => (m: string) => modules.includes(m);

describe("runSheetFor — имя загрузки по листам, которые человек пишет", () => {
  it("только кадры + книга «сотрудники + машины» → загрузка employees, файл хранится, как до 225", () => {
    expect(runSheetFor(["employees", "vehicles"], rights("hr"))).toEqual({ sheet: "employees", storeFile: true });
  });

  it("кадры + автопарк + выгрузка админа с Inventar → загрузка без inventory, откат сохраняется", () => {
    expect(runSheetFor(["employees", "vehicles", "inventory"], rights("hr", "fleet"))).toEqual({
      sheet: "mixed_employees_vehicles",
      storeFile: true,
    });
  });

  it("все листы файла — свои → составное имя по алфавиту", () => {
    expect(runSheetFor(["vehicles", "inventory"], rights("fleet", "inventory"))).toEqual({
      sheet: "mixed_inventory_vehicles",
      storeFile: true,
    });
  });

  it("автопарк без кадров + книга с сотрудниками → откат есть, исходник с кадровыми данными не хранится", () => {
    expect(runSheetFor(["employees", "vehicles"], rights("fleet"))).toEqual({ sheet: "vehicles", storeFile: false });
  });

  it("только «Инвентарь» → inventory", () => {
    expect(runSheetFor(["inventory"], rights("inventory"))).toEqual({ sheet: "inventory", storeFile: true });
  });

  it("только «Bußgelder» → fines, файл хранится", () => {
    expect(runSheetFor(["fines"], rights("incidents"))).toEqual({ sheet: "fines", storeFile: true });
  });

  it("кадры + штрафы у человека с одним правом «ДТП и штрафы» → fines, кадровый исходник не хранится", () => {
    expect(runSheetFor(["employees", "fines"], rights("incidents"))).toEqual({ sheet: "fines", storeFile: false });
  });

  it("штрафы в составном имени — по алфавиту", () => {
    expect(runSheetFor(["vehicles", "fines"], rights("fleet", "incidents"))).toEqual({
      sheet: "mixed_fines_vehicles",
      storeFile: true,
    });
  });

  it("писать нечего — загрузки нет", () => {
    expect(runSheetFor(["employees"], rights("fleet"))).toEqual({ sheet: null, storeFile: false });
    expect(runSheetFor([], rights("hr"))).toEqual({ sheet: null, storeFile: false });
  });
});

describe("runMatchesPayload", () => {
  it("листы без права не отнимают откат у остальных", () => {
    // payload несёт и машины, но человек пишет только сотрудников
    expect(runMatchesPayload("employees", ["employees"])).toBe(true);
  });

  it("свой лист, которого нет в имени загрузки, — не подходит", () => {
    expect(runMatchesPayload("employees", ["employees", "inventory"])).toBe(false);
    expect(runMatchesPayload("mixed_employees_vehicles", ["vehicles", "employees"])).toBe(true);
  });

  it("составное имя со штрафами принимает payload со штрафами", () => {
    expect(runMatchesPayload("mixed_fines_vehicles", ["fines"])).toBe(true);
    expect(runMatchesPayload("fines", ["fines", "vehicles"])).toBe(false);
  });

  it("старый mixed (до 225) не принимает снимки инвентаря", () => {
    expect(runMatchesPayload("mixed", ["employees", "vehicles"])).toBe(true);
    expect(runMatchesPayload("mixed", ["inventory"])).toBe(false);
  });
});
