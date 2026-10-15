import { describe, expect, it } from "vitest";
import {
  isIos,
  isStandalone,
  isDismissed,
  shouldShowPrompt,
  installHintKind,
} from "./install";

const DAY_MS = 24 * 60 * 60 * 1000;

describe("isIos", () => {
  it("true for iPhone Safari", () => {
    const ua =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
    expect(isIos(ua)).toBe(true);
  });
  it("true for iOS Chrome (CriOS) — beforeinstallprompt там тоже не бывает", () => {
    const ua =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0 Mobile/15E148 Safari/604.1";
    expect(isIos(ua)).toBe(true);
  });
  it("true for iPadOS masquerading as Macintosh (touch points > 1)", () => {
    const ua =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
    expect(isIos(ua, 5)).toBe(true);
  });
  it("false for desktop Mac Safari (no touch)", () => {
    const ua =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
    expect(isIos(ua, 0)).toBe(false);
  });
  it("false for Android Chrome", () => {
    const ua =
      "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36";
    expect(isIos(ua)).toBe(false);
  });
});

describe("installHintKind", () => {
  it("ios for iPhone Safari", () => {
    const ua =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
    expect(installHintKind(ua)).toBe("ios");
  });
  it("ios for iPadOS masquerading as Macintosh (touch)", () => {
    const ua =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
    expect(installHintKind(ua, 5)).toBe("ios");
  });
  it("android for Android Chrome", () => {
    const ua =
      "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36";
    expect(installHintKind(ua)).toBe("android");
  });
  it("desktop for Windows Chrome", () => {
    const ua =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
    expect(installHintKind(ua)).toBe("desktop");
  });
  it("desktop for Mac Chrome (no touch)", () => {
    const ua =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
    expect(installHintKind(ua, 0)).toBe("desktop");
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

describe("isDismissed", () => {
  const now = 1_800_000_000_000;
  it("false when never dismissed", () => {
    expect(isDismissed(null, now)).toBe(false);
  });
  it("false for legacy flag \"1\" — показываем снова после редизайна", () => {
    expect(isDismissed("1", now)).toBe(false);
  });
  it("true within 14 days after dismiss", () => {
    expect(isDismissed(String(now - 3 * DAY_MS), now)).toBe(true);
  });
  it("false after 14 days — баннер возвращается", () => {
    expect(isDismissed(String(now - 15 * DAY_MS), now)).toBe(false);
  });
  it("false for garbage value", () => {
    expect(isDismissed("abc", now)).toBe(false);
  });
});

describe("shouldShowPrompt", () => {
  it("shows in a browser tab: not standalone, not installed, not dismissed", () => {
    expect(
      shouldShowPrompt({ standalone: false, installed: false, dismissed: false }),
    ).toBe(true);
  });
  it("hidden when running standalone (открыто установленное приложение)", () => {
    expect(
      shouldShowPrompt({ standalone: true, installed: false, dismissed: false }),
    ).toBe(false);
  });
  it("hidden when app already installed on this device", () => {
    expect(
      shouldShowPrompt({ standalone: false, installed: true, dismissed: false }),
    ).toBe(false);
  });
  it("hidden while dismissal is active", () => {
    expect(
      shouldShowPrompt({ standalone: false, installed: false, dismissed: true }),
    ).toBe(false);
  });
  it("hidden inside the KEPwise app (WKWebView не standalone, но «на экран Домой» там не нужен)", () => {
    expect(
      shouldShowPrompt({ standalone: false, installed: false, dismissed: false, nativeApp: true }),
    ).toBe(false);
  });
  it("Safari на iPhone вне приложения — подсказка как прежде", () => {
    expect(
      shouldShowPrompt({ standalone: false, installed: false, dismissed: false, nativeApp: false }),
    ).toBe(true);
  });
});
