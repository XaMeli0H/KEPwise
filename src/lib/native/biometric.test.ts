import { describe, expect, it } from "vitest";
import { afterLoginError, biometricErrorKey, checkboxDefault, methodLabel, shouldAutoStart } from "./biometric";

describe("biometric rules", () => {
  it("галочка по умолчанию — есть биометрия и нет записи", () => {
    expect(checkboxDefault({ available: true, stored: false })).toBe(true);
    expect(checkboxDefault({ available: true, stored: true })).toBe(false);
    expect(checkboxDefault({ available: false, stored: false })).toBe(false);
  });
  it("автозапуск — только с записью, без ?error и ?signout, один раз", () => {
    expect(shouldAutoStart({ stored: true, hasErrorParam: false, hasSignoutParam: false, alreadyTried: false })).toBe(true);
    for (const f of [{ stored: false }, { hasErrorParam: true }, { hasSignoutParam: true }, { alreadyTried: true }])
      expect(shouldAutoStart({ stored: true, hasErrorParam: false, hasSignoutParam: false, alreadyTried: false, ...f })).toBe(false);
  });
  it("ошибка входа: pending — тихо, запись — с объяснением, прочие — ничего", () => {
    expect(afterLoginError({ error: "invalid_credentials", pending: true, stored: true })).toBe("clear-silent");
    expect(afterLoginError({ error: "invalid_credentials", pending: false, stored: true })).toBe("clear-and-tell");
    expect(afterLoginError({ error: "generic", pending: true, stored: true })).toBe("keep");
    expect(afterLoginError({ error: null, pending: false, stored: false })).toBe("keep");
  });
  it("коды плагина → ключи", () => {
    expect(biometricErrorKey("lockout")).toBe("faceIdLockout");
    expect(biometricErrorKey("failed")).toBe("faceIdFailed");
    expect(biometricErrorKey("cancelled")).toBeNull();
  });
  it("подпись метода", () => {
    expect(methodLabel("faceId")).toBe("Face ID");
    expect(methodLabel("touchId")).toBe("Touch ID");
  });
});
