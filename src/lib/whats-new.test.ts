import { describe, expect, it } from "vitest";
import { WHATS_NEW_ITEMS, WHATS_NEW_VERSION, shouldShowWhatsNew } from "./whats-new";
import { messages } from "./i18n/messages";

describe("заметка «Что нового»", () => {
  it("показывается тому, кто её ещё не закрывал", () => {
    expect(shouldShowWhatsNew("")).toBe(true);
    expect(shouldShowWhatsNew(null)).toBe(true);
    expect(shouldShowWhatsNew(undefined)).toBe(true);
  });

  it("не показывается тому, кто закрыл именно эту версию", () => {
    expect(shouldShowWhatsNew(WHATS_NEW_VERSION)).toBe(false);
  });

  it("возвращается, когда заметку обновили", () => {
    // Человек закрыл прошлую — новую должен увидеть.
    expect(shouldShowWhatsNew("0.27.0")).toBe(true);
  });

  it("каждый пункт есть во всех шести локалях", () => {
    for (const key of [...WHATS_NEW_ITEMS, "whatsNewTitle"]) {
      for (const locale of Object.keys(messages) as (keyof typeof messages)[]) {
        expect(messages[locale][key], `${key} / ${locale}`).toBeTruthy();
      }
    }
  });

  it("пунктов немного — это заметка, а не журнал", () => {
    expect(WHATS_NEW_ITEMS.length).toBeGreaterThan(0);
    expect(WHATS_NEW_ITEMS.length).toBeLessThanOrEqual(8);
  });
});
