import { describe, it, expect } from "vitest";
import { safeNextPath } from "./safe-next";

describe("safeNextPath", () => {
  it("пропускает обычные внутренние пути", () => {
    expect(safeNextPath("/fleet")).toBe("/fleet");
    expect(safeNextPath("/fleet/123?tab=x#h")).toBe("/fleet/123?tab=x#h");
    expect(safeNextPath("/settings/team")).toBe("/settings/team");
  });

  it("откатывает на fallback для protocol-relative //", () => {
    expect(safeNextPath("//evil.com")).toBe("/fleet");
    expect(safeNextPath("//evil.com/phish")).toBe("/fleet");
  });

  it("откатывает для backslash-обхода /\\ (нормализуется браузером в //)", () => {
    expect(safeNextPath("/\\evil.com/phish")).toBe("/fleet");
    expect(safeNextPath("/\\/evil.com")).toBe("/fleet");
    expect(safeNextPath("/\\\\evil.com")).toBe("/fleet");
  });

  it("откатывает для абсолютных и scheme-URL", () => {
    expect(safeNextPath("https://evil.com")).toBe("/fleet");
    expect(safeNextPath("http://evil.com")).toBe("/fleet");
    expect(safeNextPath("javascript:alert(1)")).toBe("/fleet");
    expect(safeNextPath("fleet")).toBe("/fleet"); // без ведущего слэша
  });

  it("откатывает для пустого/невалидного ввода", () => {
    expect(safeNextPath("")).toBe("/fleet");
    expect(safeNextPath(undefined)).toBe("/fleet");
    expect(safeNextPath(null)).toBe("/fleet");
    expect(safeNextPath(123 as unknown)).toBe("/fleet");
  });

  it("уважает кастомный fallback", () => {
    expect(safeNextPath("//evil.com", "/login")).toBe("/login");
    expect(safeNextPath(undefined, "")).toBe("");
  });

  it("не даёт уйти на другой origin даже при хитрой нормализации", () => {
    // WHATWG URL для https трактует \ как /, а таб/перевод строки вырезает —
    // такие входы после нормализации уходят на чужой origin, их отсекаем.
    // Ключевое свойство: результат, резолвленный против нашего origin, остаётся на нём.
    const BASE = "https://kepwise.internal";
    for (const raw of ["/\t/evil.com", "/\r//evil.com", "/\\t\\evil", "//evil.com", "/\\evil.com"]) {
      const out = safeNextPath(raw);
      expect(out.startsWith("/")).toBe(true);
      expect(out.startsWith("//")).toBe(false);
      expect(new URL(out, BASE).origin).toBe(BASE);
    }
  });
});
