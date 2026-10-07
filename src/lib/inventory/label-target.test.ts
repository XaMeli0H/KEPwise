import { describe, expect, it } from "vitest";
import { parseLabelTarget, wantsPrinterForm } from "./label-target";

const ID = "3f2b8c1e-5a7d-4e90-8b1c-2d4f6a8c0e12";

describe("parseLabelTarget", () => {
  it("старое тело без target — лист из format/start/frame", () => {
    expect(parseLabelTarget({ ids: [], format: "70x37" })).toEqual({ kind: "sheet", format: "70x37", start: 1, frame: false });
    expect(parseLabelTarget({ format: "48x25", start: 5, frame: true })).toEqual({ kind: "sheet", format: "48x25", start: 5, frame: true });
  });

  it("явный target-лист читается так же", () => {
    expect(parseLabelTarget({ target: { kind: "sheet", format: "70x37", start: 3 } })).toEqual({
      kind: "sheet",
      format: "70x37",
      start: 3,
      frame: false,
    });
  });

  it("target-лента", () => {
    expect(parseLabelTarget({ target: { kind: "tape", profileId: ID, profileUpdatedAt: "2026-10-07T10:00:00Z" } })).toEqual({
      kind: "tape",
      profileId: ID,
      profileUpdatedAt: "2026-10-07T10:00:00Z",
    });
  });

  it("негодное тело — null", () => {
    expect(parseLabelTarget({ target: { kind: "tape", profileId: "nope", profileUpdatedAt: "2026-10-07T10:00:00Z" } })).toBeNull();
    expect(parseLabelTarget({ target: { kind: "tape" } })).toBeNull();
    expect(parseLabelTarget({ target: { kind: "tape", profileId: ID } })).toBeNull();
    expect(parseLabelTarget({ target: { kind: "tape", profileId: ID, profileUpdatedAt: "" } })).toBeNull();
    expect(parseLabelTarget({ target: { kind: "laser" } })).toBeNull();
    expect(parseLabelTarget({ format: "99x99" })).toBeNull();
    expect(parseLabelTarget({})).toBeNull();
    expect(parseLabelTarget(null)).toBeNull();
    expect(parseLabelTarget("x")).toBeNull();
  });

  it("start не целое — 1, frame только true", () => {
    expect(parseLabelTarget({ format: "70x37", start: 1.5, frame: "yes" })).toEqual({ kind: "sheet", format: "70x37", start: 1, frame: false });
  });
});

describe("wantsPrinterForm (?add=printer)", () => {
  const edit = { canEdit: true, observer: false };
  it("printer и право правки — форма открыта", () => {
    expect(wantsPrinterForm("printer", edit)).toBe(true);
  });
  it("без права правки или наблюдатель — параметр игнорируется", () => {
    expect(wantsPrinterForm("printer", { canEdit: false, observer: false })).toBe(false);
    expect(wantsPrinterForm("printer", { canEdit: true, observer: true })).toBe(false);
  });
  it("другое значение, массив или нет параметра — формы нет", () => {
    expect(wantsPrinterForm("1", edit)).toBe(false);
    expect(wantsPrinterForm(["printer", "printer"], edit)).toBe(false);
    expect(wantsPrinterForm(undefined, edit)).toBe(false);
  });
});
