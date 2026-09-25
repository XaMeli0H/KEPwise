import { describe, expect, it } from "vitest";
import { LOCALES, t } from "@/lib/i18n/messages";
import { FALLBACK_ERROR_TEXT, fallbackErrorText } from "./fallback-text";

// Копия пяти фраз для корневой границы ошибок обязана совпадать со словарём.
const KEYS = { title: "errorBoundaryTitle", hint: "errorBoundaryHint", retry: "errorBoundaryRetry", back: "back", code: "errorBoundaryCode" } as const;

describe("тексты корневой границы ошибок совпадают со словарём", () => {
  it("каждая фраза на каждом языке — как в messages.ts", () => {
    const want = Object.fromEntries(
      LOCALES.map((l) => [l, Object.fromEntries(Object.entries(KEYS).map(([f, k]) => [f, t(l, k)]))]),
    );
    expect(FALLBACK_ERROR_TEXT, "fallback-text.ts разошёлся со словарём — перенеси новые переводы").toEqual(want);
  });

  it("незнакомый язык — немецкий, а не пустой экран", () => {
    expect(fallbackErrorText("xx")).toEqual(FALLBACK_ERROR_TEXT.de);
    expect(fallbackErrorText(null)).toEqual(FALLBACK_ERROR_TEXT.de);
  });
});
