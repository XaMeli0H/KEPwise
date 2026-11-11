import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import { InstallMenuItem } from "./InstallMenuItem";

const show = () =>
  render(
    <I18nProvider locale="de" messages={messagesFor("de")}>
      <InstallMenuItem closeSheet={() => {}} />
    </I18nProvider>,
  );

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("InstallMenuItem — «Установить приложение» в меню", () => {
  it("в браузере пункт есть", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    expect(show().container.textContent).toContain(messagesFor("de").pwaInstall);
  });
  it("в приложении из App Store пункта нет: оно уже установлено", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
    expect(show().container.textContent).not.toContain(messagesFor("de").pwaInstall);
  });
});
