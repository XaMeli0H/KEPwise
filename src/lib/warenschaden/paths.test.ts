import { describe, expect, it } from "vitest";
import { deletableWarenschadenPaths, ownWarenschadenPaths, warenschadenPrefix } from "./paths";

describe("warenschaden paths", () => {
  it("префикс", () => {
    expect(warenschadenPrefix("o")).toBe("o/warenschaden/");
  });
  it("own — только своя папка", () => {
    expect(ownWarenschadenPaths(["o/warenschaden/a.pdf", "x/warenschaden/b.pdf"], "o")).toEqual(["o/warenschaden/a.pdf"]);
  });
  it("own — отбрасывает «..»", () => {
    expect(ownWarenschadenPaths(["o/warenschaden/../x/a.pdf"], "o")).toEqual([]);
  });
  it("deletable — папка любой локации компании, но не чужой фирмы", () => {
    expect(
      deletableWarenschadenPaths(["o/warenschaden/a.pdf", "p/warenschaden/b.pdf", "z/warenschaden/c.pdf", "o/warenschaden/../z/d.pdf"], ["o", "p"]),
    ).toEqual(["o/warenschaden/a.pdf", "p/warenschaden/b.pdf"]);
  });
});
