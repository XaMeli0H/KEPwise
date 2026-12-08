import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { movedAwayWithoutAct } from "./move-history";

// №523: перевод до 291 снимал машину без акта — строка в истории машины только когда
// закрепление закрыто в ту же минуту, что записан перевод, и акта возврата нет.
describe("movedAwayWithoutAct", () => {
  const assignment = { employee_id: "emp-1", released_at: "2026-09-27T10:00:20.000Z" };
  const move = { employeeId: "emp-1", at: "2026-09-27T10:00:00.000Z", to: "org-hh" };

  it("закрепление закрыто в минуту перевода — строка есть", () => {
    expect(movedAwayWithoutAct([assignment], [move], [])).toEqual([
      { employeeId: "emp-1", at: assignment.released_at, to: "org-hh" },
    ]);
  });

  it("закрыто через два часа после перевода — не перевод сняли, строки нет", () => {
    expect(movedAwayWithoutAct([{ ...assignment, released_at: "2026-09-27T12:00:00.000Z" }], [move], [])).toEqual([]);
  });

  it("в ту же минуту есть акт возврата от этого водителя — строки нет", () => {
    expect(
      movedAwayWithoutAct([assignment], [move], [{ from_employee_id: "emp-1", submitted_at: "2026-09-27T10:00:10.000Z" }]),
    ).toEqual([]);
  });

  it("перевод другого человека и открытое закрепление — строки нет", () => {
    expect(movedAwayWithoutAct([{ employee_id: "emp-2", released_at: assignment.released_at }], [move], [])).toEqual([]);
    expect(movedAwayWithoutAct([{ employee_id: "emp-1", released_at: null }], [move], [])).toEqual([]);
  });
});
