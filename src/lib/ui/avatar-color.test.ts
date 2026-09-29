import { describe, expect, it } from "vitest";
import { AVATAR_COLORS, avatarColor, avatarInitials } from "./avatar-color";

/** Относительная яркость по WCAG. */
function luminance(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

describe("цветной аватар", () => {
  it("цвет стабилен для одного id и разный у соседей", () => {
    expect(avatarColor("user-1")).toBe(avatarColor("user-1"));
    const many = new Set(Array.from({ length: 40 }, (_, i) => avatarColor(`id-${i}`)));
    expect(many.size).toBeGreaterThan(6);
  });

  it("белые инициалы читаются на каждом фоне (≥ 4.5:1)", () => {
    for (const c of AVATAR_COLORS) {
      const ratio = (1 + 0.05) / (luminance(c) + 0.05);
      expect(ratio, c).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("инициалы — имя и фамилия, пустое — «?»", () => {
    expect(avatarInitials("Adrian Costea")).toBe("AC");
    expect(avatarInitials("Ion Ilie Popescu")).toBe("IP");
    expect(avatarInitials("  ")).toBe("?");
  });
});
