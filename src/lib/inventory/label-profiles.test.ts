import { describe, expect, it } from "vitest";
import { labelProfileInputError, type LabelProfileInput } from "./label-profiles";

const ok: LabelProfileInput = { name: "Lager P750W", model: "PT-P750W", tapeMm: 24, showName: true };

describe("labelProfileInputError", () => {
  it("годный профиль — null, галочка имени на узкой ленте просто не действует", () => {
    expect(labelProfileInputError(ok)).toBeNull();
    expect(labelProfileInputError({ ...ok, tapeMm: 12, showName: true })).toBeNull();
  });

  it("пустое, пробельное и слишком длинное имя", () => {
    expect(labelProfileInputError({ ...ok, name: "" })).toBe("invLblErrName");
    expect(labelProfileInputError({ ...ok, name: "   " })).toBe("invLblErrName");
    expect(labelProfileInputError({ ...ok, name: "a".repeat(61) })).toBe("invLblErrName");
    expect(labelProfileInputError({ ...ok, name: "a".repeat(60) })).toBeNull();
    // Длина считается после обрезки пробелов — как при записи.
    expect(labelProfileInputError({ ...ok, name: ` ${"a".repeat(60)} ` })).toBeNull();
  });

  it("не строка в имени — ошибка имени, а не исключение", () => {
    expect(labelProfileInputError({ ...ok, name: undefined as unknown as string })).toBe("invLblErrName");
  });

  it("модель вне каталога", () => {
    expect(labelProfileInputError({ ...ok, model: "PT-X" })).toBe("invLblErrModel");
  });

  it("лента вне модели и слишком узкая для QR", () => {
    expect(labelProfileInputError({ ...ok, tapeMm: 36 })).toBe("invLblErrTape");
    expect(labelProfileInputError({ ...ok, tapeMm: 6 })).toBe("invLblErrTapeNoQr");
    expect(labelProfileInputError({ ...ok, tapeMm: 7 })).toBe("invLblErrTape");
  });
});
