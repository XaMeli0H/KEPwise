import { describe, expect, it } from "vitest";
import { isIosSafari, isStandalone, shouldShowPrompt } from "./install";

describe("isIosSafari", () => {
  it("true for iPhone Safari", () => {
    const ua =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
    expect(isIosSafari(ua)).toBe(true);
  });
  it("false for iOS Chrome (CriOS)", () => {
    const ua =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0 Mobile/15E148 Safari/604.1";
    expect(isIosSafari(ua)).toBe(false);
  });
  it("false for Android Chrome", () => {
    const ua =
      "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36";
    expect(isIosSafari(ua)).toBe(false);
  });
});

describe("isStandalone", () => {
  it("true when display-mode matches", () => {
    expect(isStandalone(true)).toBe(true);
  });
  it("true when navigator.standalone (iOS)", () => {
    expect(isStandalone(false, true)).toBe(true);
  });
  it("false otherwise", () => {
    expect(isStandalone(false, false)).toBe(false);
    expect(isStandalone(false)).toBe(false);
  });
});

describe("shouldShowPrompt", () => {
  it("shows when not standalone and not dismissed", () => {
    expect(shouldShowPrompt({ standalone: false, dismissed: false })).toBe(true);
  });
  it("hidden when standalone", () => {
    expect(shouldShowPrompt({ standalone: true, dismissed: false })).toBe(false);
  });
  it("hidden when dismissed", () => {
    expect(shouldShowPrompt({ standalone: false, dismissed: true })).toBe(false);
  });
});
