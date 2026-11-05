import { describe, expect, it } from "vitest";
import { guessLocale } from "./language-guess";

describe("guessLocale", () => {
  it.each([
    ["RO", "ro"], ["TR", "tr"], ["PL", "pl"], ["RU", "ru"], ["UA", "ru"], ["BY", "ru"],
    ["MD", "ru"], ["KZ", "ru"], ["ro", "ro"], ["DE", "de"], ["XX", "de"], [null, "de"],
  ] as const)("%s -> %s", (input, out) => expect(guessLocale(input)).toBe(out));
});
