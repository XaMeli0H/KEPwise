import { describe, expect, it } from "vitest";
import { vehicleCaption } from "./vehicle-caption";

describe("vehicleCaption", () => {
  it("госномер и водитель периода", () => {
    expect(vehicleCaption("KW BL 400", "Ion Popescu")).toBe("KW BL 400 · Ion Popescu");
  });
  it("водителя нет — один госномер, без разделителя", () => {
    for (const d of [null, undefined, "", "  "]) expect(vehicleCaption("KW BL 400", d)).toBe("KW BL 400");
  });
});
