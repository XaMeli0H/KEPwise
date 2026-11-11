import { describe, expect, it } from "vitest";
import { byTourNumber } from "./query";

describe("byTourNumber — порядок туров в списках", () => {
  it("номер — как число: T2 раньше T10", () => {
    const tours = ["T1", "T10", "T11", "T12", "T2", "T3", "FLEX", "t4"].map((tour_number) => ({ tour_number }));
    expect(tours.sort(byTourNumber).map((t) => t.tour_number)).toEqual(["FLEX", "T1", "T2", "T3", "t4", "T10", "T11", "T12"]);
  });
});
