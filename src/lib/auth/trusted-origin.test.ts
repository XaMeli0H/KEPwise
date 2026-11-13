// Ссылка из письма ведёт только на свой сайт (проверка безопасности 12.11).
import { describe, expect, it } from "vitest";
import { trustedOrigin } from "./trusted-origin";

describe("trustedOrigin", () => {
  it("свой сайт и кабинет платформы проходят", () => {
    expect(trustedOrigin("https://kepwise.de", "production", "admin.kepwise.de")).toBe("https://kepwise.de");
    expect(trustedOrigin("https://admin.kepwise.de", "production", "admin.kepwise.de")).toBe("https://admin.kepwise.de");
  });

  it("чужой адрес, пустой и мусор заменяются сайтом", () => {
    for (const bad of ["https://evil.example", "https://kepwise.de.evil.example", "http://kepwise.de", "null", "", null, undefined, "javascript:alert(1)"]) {
      expect(trustedOrigin(bad, "production", "admin.kepwise.de")).toBe("https://kepwise.de");
    }
  });

  it("локальный стенд работает только вне прода", () => {
    expect(trustedOrigin("http://127.0.0.1:3000", "development", null)).toBe("http://127.0.0.1:3000");
    expect(trustedOrigin("http://admin.localhost:3100", "test", null)).toBe("http://admin.localhost:3100");
    expect(trustedOrigin("http://127.0.0.1:3000", "production", null)).toBe("https://kepwise.de");
  });

  it("без админского домена его адрес не проходит", () => {
    expect(trustedOrigin("https://admin.kepwise.de", "production", null)).toBe("https://kepwise.de");
  });
});
