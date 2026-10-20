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
  it("ошибка входа: опечатка при сохранении — тихо, вход по Face ID или старая запись — с объяснением, прочие — ничего", () => {
    expect(afterLoginError({ error: "invalid_credentials", pending: "save", stored: true })).toBe("clear-silent");
    expect(afterLoginError({ error: "invalid_credentials", pending: "faceid", stored: true })).toBe("clear-and-tell");
    expect(afterLoginError({ error: "invalid_credentials", pending: null, stored: true })).toBe("clear-and-tell");
    expect(afterLoginError({ error: "invalid_credentials", pending: null, stored: false })).toBe("keep");
    expect(afterLoginError({ error: "generic", pending: "faceid", stored: true })).toBe("keep");
    expect(afterLoginError({ error: null, pending: null, stored: false })).toBe("keep");
  });
  it("коды плагина → ключи", () => {
    expect(biometricErrorKey("lockout")).toBe("faceIdLockout");
    expect(biometricErrorKey("failed")).toBe("faceIdFailed");
    expect(biometricErrorKey("cancelled")).toBeNull();
    expect(biometricErrorKey("notFound")).toBeNull();
    expect(biometricErrorKey("unavailable")).toBe("faceIdFailed");
    expect(biometricErrorKey("invalid")).toBe("faceIdFailed");
    expect(biometricErrorKey(undefined)).toBe("faceIdFailed");
  });
  it("подпись метода", () => {
    expect(methodLabel("faceId")).toBe("Face ID");
    expect(methodLabel("touchId")).toBe("Touch ID");
  });
});
