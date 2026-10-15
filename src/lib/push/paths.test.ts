// Те же случаи, что у `sameOriginPath` в public/sw.js (sw-push.test.ts):
// тап по нативному push не должен открыть чужой адрес из payload.
import { describe, expect, it } from "vitest";
import { sameOriginPath } from "./paths";

describe("sameOriginPath", () => {
  it("свой путь — как есть", () => {
    expect(sameOriginPath("/chat?company=c1")).toBe("/chat?company=c1");
    expect(sameOriginPath("/reminders")).toBe("/reminders");
  });

  it("чужой адрес или не строка — только свой /chat", () => {
    expect(sameOriginPath("https://evil.example/phish")).toBe("/chat");
    expect(sameOriginPath("//evil.example/phish")).toBe("/chat");
    expect(sameOriginPath("/\\evil.example/phish")).toBe("/chat");
    expect(sameOriginPath(undefined)).toBe("/chat");
    expect(sameOriginPath(42)).toBe("/chat");
    expect(sameOriginPath("")).toBe("/chat");
  });
});
