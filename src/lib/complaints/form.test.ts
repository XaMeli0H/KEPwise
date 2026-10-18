import { describe, expect, it } from "vitest";
import { decideDriver, isClosedStatus, isoToLocalMinute, matchSuggestions, sortComplaintPeople, tourSuggestions } from "./form";

describe("isoToLocalMinute", () => {
  it("момент UTC → минута в поясе фирмы (лето, Берлин +2)", () => {
    expect(isoToLocalMinute("2026-07-31T08:41:00.000Z", "Europe/Berlin")).toBe("2026-07-31T10:41");
  });
  it("около полуночи день берётся в поясе, не в UTC", () => {
    expect(isoToLocalMinute("2026-01-14T23:30:00Z", "Europe/Berlin")).toBe("2026-01-15T00:30");
  });
  it("пусто и мусор — пустая строка", () => {
    expect(isoToLocalMinute(null, "Europe/Berlin")).toBe("");
    expect(isoToLocalMinute("x", "Europe/Berlin")).toBe("");
  });
});

describe("sortComplaintPeople", () => {
  it("работавшие в день — первыми, уволенные не прячутся, внутри по имени", () => {
    const out = sortComplaintPeople([
      { id: "1", full_name: "Zed", is_active: true, worked_on_date: false },
      { id: "2", full_name: "Ann", is_active: false, worked_on_date: true },
      { id: "3", full_name: "Bob", is_active: true, worked_on_date: true },
      { id: "4", full_name: "Imp", is_active: true, worked_on_date: null },
    ]);
    expect(out.map((p) => p.id)).toEqual(["3", "2", "4", "1"]);
  });
});

describe("tourSuggestions", () => {
  it("действующие раньше архивных, по номеру, без повторов", () => {
    expect(
      tourSuggestions([
        { id: "a", tour_number: "6474", is_archived: false },
        { id: "b", tour_number: "6402", is_archived: true },
        { id: "c", tour_number: "6472", is_archived: false },
        { id: "d", tour_number: "6472", is_archived: true },
      ]),
    ).toEqual(["6472", "6474", "6402"]);
  });
});

describe("isClosedStatus / matchSuggestions", () => {
  it("«Ждут GLS» и открытая — не закрыты", () => {
    expect(isClosedStatus("open")).toBe(false);
    expect(isClosedStatus("waiting_client")).toBe(false);
    expect(isClosedStatus("resolved")).toBe(true);
    expect(isClosedStatus("lost")).toBe(true);
  });
  it("подсказки по подстроке, точное совпадение не повторяется", () => {
    expect(matchSuggestions(["6472", "6474", "6402"], "647")).toEqual(["6472", "6474"]);
    expect(matchSuggestions(["6472"], "6472")).toEqual([]);
    expect(matchSuggestions(["a", "b"], "")).toEqual(["a", "b"]);
  });
});

describe("decideDriver", () => {
  const found = { driverId: "e2", source: "plan" as const };
  const none = { driverId: null, source: null };
  it("новая жалоба: определённый подставляется, «не определён» снимает автоподстановку", () => {
    expect(decideDriver({ editing: false, manual: false, currentDriverId: "", resolution: found, hasDeliveredAt: false })).toEqual({
      action: "apply", driverId: "e2", source: "plan", byReceivedDate: true,
    });
    expect(decideDriver({ editing: false, manual: false, currentDriverId: "e2", resolution: none, hasDeliveredAt: true })).toMatchObject({
      action: "apply", driverId: "", source: null,
    });
  });
  it("новая жалоба: выбор человека не перезаписывается", () => {
    expect(decideDriver({ editing: false, manual: true, currentDriverId: "e1", resolution: found, hasDeliveredAt: true }).action).toBe("keep");
  });
  it("правка: «не определён» и кандидаты не стирают сохранённого водителя", () => {
    expect(decideDriver({ editing: true, manual: false, currentDriverId: "e1", resolution: none, hasDeliveredAt: true }).action).toBe("keep");
  });
  it("правка: другой определённый — только предложение, тот же — ничего", () => {
    expect(decideDriver({ editing: true, manual: true, currentDriverId: "e1", resolution: found, hasDeliveredAt: true })).toMatchObject({
      action: "suggest", driverId: "e2", source: "plan",
    });
    expect(decideDriver({ editing: true, manual: false, currentDriverId: "e2", resolution: found, hasDeliveredAt: true }).action).toBe("keep");
  });
  it("нет ответа — ничего", () => {
    expect(decideDriver({ editing: false, manual: false, currentDriverId: "", resolution: null, hasDeliveredAt: true }).action).toBe("keep");
  });
});
