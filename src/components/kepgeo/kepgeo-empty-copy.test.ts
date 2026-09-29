// Пустая карта у депо (аудит 27.09): текст советовал «переключи локацию в
// шапке», а на /kepgeo шапки нет (весь экран под карту, 27.09). Совет обязан
// вести туда, где переключатель есть: «Инструменты» или шапка другого раздела.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LOCALES, messages } from "@/lib/i18n/messages";

describe("пустая карта депо — совет, который можно выполнить", () => {
  it("экран берёт новый текст", () => {
    const src = readFileSync(join(process.cwd(), "src/components/kepgeo/kepgeo-screen.tsx"), "utf8");
    expect(src).toMatch(/"kgNoPointsHereSwitch"/);
    expect(src).not.toMatch(/"kgNoPointsHere"/);
  });

  it.each(LOCALES)("%s: текст не шлёт в «Инструменты» — переключателя там больше нет", (loc) => {
    const text = messages[loc].kgNoPointsHereSwitch;
    const tools = messages[loc].toolsNav;
    // Основа слова: в ru/pl «Инструментах», «Narzędziach» — падеж.
    expect(text).not.toContain(tools.slice(0, Math.min(tools.length, 7)));
  });
});
