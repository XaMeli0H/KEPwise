// /login в приложении (203): значок убирается, отметки «включено здесь» — нет
// (на /login попадают и по истёкшей сессии, push при этом приходит; устаревшую
// отметку сотрёт refreshNativePush). Тап без сессии — вход с next.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

vi.mock("@/lib/actions/push", () => ({
  saveNativePushToken: vi.fn(),
  refreshNativePushToken: vi.fn(),
  removePushDevice: vi.fn(),
}));
const routerPush = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: routerPush }) }));
vi.mock("@/lib/chat/live-client", () => ({
  chatClient: async () => ({ rpc: async () => ({ data: 0, error: null }) }),
  subscribeUnread: () => () => {},
}));

import { NativePushBoot, NativePushSignedOut } from "./native-push-boot";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("NativePushSignedOut", () => {
  it("в приложении: значок — clear, отметка устройства остаётся", async () => {
    const nativePromise = vi.fn(async () => undefined);
    vi.stubGlobal("Capacitor", {
      isNativePlatform: () => true,
      isPluginAvailable: () => true,
      nativePromise,
      Plugins: { PushNotifications: { addListener: () => ({ remove() {} }) }, Badge: {} },
    });
    localStorage.setItem("kw-native-push:u1", "row-1");
    render(<NativePushSignedOut />);
    await vi.waitFor(() => expect(nativePromise).toHaveBeenCalledWith("Badge", "clear", undefined));
    expect(localStorage.getItem("kw-native-push:u1")).toBe("row-1");
  });

  it("вне приложения — ничего не зовёт", () => {
    localStorage.setItem("kw-native-push:u1", "row-1");
    expect(() => render(<NativePushSignedOut />)).not.toThrow();
    expect(localStorage.getItem("kw-native-push:u1")).toBe("row-1");
  });
});

describe("NativePushBoot — тап по уведомлению", () => {
  it("полная загрузка адреса (как sw.js), не переход роутером", async () => {
    const listeners: Record<string, (d: unknown) => void> = {};
    vi.stubGlobal("Capacitor", {
      isNativePlatform: () => true,
      isPluginAvailable: () => true,
      nativePromise: vi.fn(async () => undefined),
      Plugins: {
        PushNotifications: {
          addListener: (event: string, cb: (d: unknown) => void) => {
            listeners[event] = cb;
            return { remove() {} };
          },
        },
        Badge: {},
      },
    });
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    render(<NativePushBoot userId="u1" />);
    await vi.waitFor(() => expect(listeners.pushNotificationActionPerformed).toBeDefined());
    listeners.pushNotificationActionPerformed({ notification: { data: { url: "/locations/open?id=d1&next=%2Freminders" } } });
    expect(assign).toHaveBeenCalledWith("/locations/open?id=d1&next=%2Freminders");
    expect(routerPush).not.toHaveBeenCalled();
  });
});
