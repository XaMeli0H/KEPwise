// Карточка «Включить уведомления» первого экрана в приложении (203, iOS):
// «Не сейчас» — у каждого человека своё (общий планшет, § 3.7); состояние
// перечитывается по событию `kw:native-push` и при возврате в приложение.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

vi.mock("@/lib/actions/push", () => ({
  saveNativePushToken: vi.fn(),
  refreshNativePushToken: vi.fn(),
  removePushDevice: vi.fn(),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/fleet" }));

import { NativePushCard } from "./native-push-card";
import { NATIVE_PUSH_EVENT } from "@/lib/push/native-client";

let permission = "prompt";

function inApp() {
  vi.stubGlobal("Capacitor", {
    isNativePlatform: () => true,
    isPluginAvailable: () => true,
    nativePromise: vi.fn(async (_p: string, method: string) => (method === "checkPermissions" ? { receive: permission } : undefined)),
    Plugins: { PushNotifications: { addListener: () => ({ remove() {} }) }, Badge: {} },
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  permission = "prompt";
});

describe("NativePushCard", () => {
  it("«Не сейчас» у A не прячет карточку у B на том же телефоне", async () => {
    inApp();
    const a = render(<NativePushCard userId="a" available />);
    await screen.findByTestId("native-push-card");
    act(() => screen.getByText("pushCardLater").click());
    expect(screen.queryByTestId("native-push-card")).toBeNull();
    a.unmount();

    render(<NativePushCard userId="b" available />);
    expect(await screen.findByTestId("native-push-card")).toBeInTheDocument();
    // общий ключ браузерной карточки не тронут
    expect(localStorage.getItem("kw-push-card-dismissed")).toBeNull();
    expect(localStorage.getItem("kw-push-card-dismissed:a")).not.toBeNull();
  });

  it("отметку стёрли (refreshNativePush) — карточка появляется без перезагрузки", async () => {
    inApp();
    localStorage.setItem("kw-native-push:u1", "row-1");
    render(<NativePushCard userId="u1" available />);
    await act(async () => {});
    expect(screen.queryByTestId("native-push-card")).toBeNull();
    localStorage.removeItem("kw-native-push:u1");
    await act(async () => {
      window.dispatchEvent(new Event(NATIVE_PUSH_EVENT));
    });
    expect(await screen.findByTestId("native-push-card")).toBeInTheDocument();
  });

  it("включил в настройках iPhone и вернулся — вместо «запрещено» предложение включить", async () => {
    inApp();
    permission = "denied";
    render(<NativePushCard userId="u1" available />);
    expect(await screen.findByText("pushNativeDenied")).toBeInTheDocument();
    permission = "granted";
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(await screen.findByText("pushNativeEnable")).toBeInTheDocument();
  });
});
