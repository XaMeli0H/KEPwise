import { describe, expect, it, vi } from "vitest";
import { planOpen } from "./open-plan";

describe("planOpen — окно или запасной путь", () => {
  it("в оболочке попап не пробуется вовсе (иначе Safari открыл бы документ дважды)", () => {
    const tryPopup = vi.fn(() => true);
    expect(planOpen({ native: true, tryPopup })).toBe("fallback");
    expect(tryPopup).not.toHaveBeenCalled();
  });

  it("в браузере окно открылось — им и пользуемся", () => {
    const tryPopup = vi.fn(() => true);
    expect(planOpen({ native: false, tryPopup })).toBe("popup");
    expect(tryPopup).toHaveBeenCalledOnce();
  });

  it("в браузере попап заблокирован — запасной путь", () => {
    expect(planOpen({ native: false, tryPopup: () => false })).toBe("fallback");
  });
});
