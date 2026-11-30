import { describe, it, expect } from "vitest";
import { safeNextPath } from "./safe-next";

describe("safeNextPath", () => {
  it("пропускает обычные внутренние пути", () => {
    expect(safeNextPath("/fleet")).toBe("/fleet");
    expect(safeNextPath("/chat?company=abc")).toBe("/chat?company=abc");
    expect(safeNextPath("/fleet/123?tab=x#h")).toBe("/fleet/123?tab=x#h");
    expect(safeNextPath("/settings/team")).toBe("/settings/team");
  });

  it("откатывает на fallback для protocol-relative //", () => {
    expect(safeNextPath("//evil.com")).toBe("/start");
    expect(safeNextPath("//evil.com/phish")).toBe("/start");
  });

  it("откатывает для backslash-обхода /\\ (нормализуется браузером в //)", () => {
    expect(safeNextPath("/\\evil.com/phish")).toBe("/start");
    expect(safeNextPath("/\\/evil.com")).toBe("/start");
    expect(safeNextPath("/\\\\evil.com")).toBe("/start");
  });

  it("откатывает для абсолютных и scheme-URL", () => {
    expect(safeNextPath("https://evil.com")).toBe("/start");
    expect(safeNextPath("http://evil.com")).toBe("/start");
    expect(safeNextPath("javascript:alert(1)")).toBe("/start");
    expect(safeNextPath("fleet")).toBe("/start"); // без ведущего слэша
  });

  it("откатывает для пустого/невалидного ввода", () => {
    expect(safeNextPath("")).toBe("/start");
    expect(safeNextPath(undefined)).toBe("/start");
    expect(safeNextPath(null)).toBe("/start");
    expect(safeNextPath(123 as unknown)).toBe("/start");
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

  it("проверяет путь ПОСЛЕ нормализации: `/./`, `/a/../`, `%2e` не дают `//чужой-хост` (08.10)", () => {
    // До фикса: safeNextPath("/.//evil.com//attacker.example/x") === "//evil.com//attacker.example/x",
    // и браузер уходил на evil.com.
    for (const raw of ["/.//evil.com//attacker.example/x", "/a/..//evil.com", "/%2e//evil.com", "/%2e%2e//evil.com", "/./\\evil.com"]) {
      expect(safeNextPath(raw), raw).toBe("/start");
    }
    // Закодированный слэш браузер не раскодирует: это обычный путь своего сайта.
    const encoded = safeNextPath("/.%2F/evil.com");
    expect(encoded.startsWith("//")).toBe(false);
    expect(new URL(encoded, "https://kepwise.internal").origin).toBe("https://kepwise.internal");
    // Обычные пути с точками по-прежнему нормализуются и проходят.
    expect(safeNextPath("/fleet/./123")).toBe("/fleet/123");
    expect(safeNextPath("/a/../fleet?x=1")).toBe("/fleet?x=1");
  });
});
