// «Настройки → Уведомления на этом устройстве» в приложении KEPwise (203, iOS):
// подпись строки приложения из user agent, без членства «Включить» не
// предлагаем, смена отметки «включено здесь» видна без перезагрузки.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

vi.mock("@/lib/actions/push", () => ({
  saveNativePushToken: vi.fn(),
  refreshNativePushToken: vi.fn(),
  removePushDevice: vi.fn(),
  setChatMuted: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { PushSettingsSection } from "./push-settings-section";
import { NATIVE_PUSH_EVENT } from "@/lib/push/native-client";

function inApp() {
  vi.stubGlobal("Capacitor", {
    isNativePlatform: () => true,
    isPluginAvailable: () => true,
    nativePromise: vi.fn(async (_p: string, method: string) => (method === "checkPermissions" ? { receive: "granted" } : undefined)),
    Plugins: { PushNotifications: { addListener: () => ({ remove() {} }) }, Badge: {} },
  });
}

const base = {
  userId: "u1",
  pushKey: "",
  nativeEnabled: true,
  nativeCanEnable: true,
  thisDeviceId: null,
  companies: [],
};
const ipad = { id: "row-1", user_agent: "KEPwise App · iPad", created_at: "2026-10-15T10:00:00Z", kind: "apns" };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("PushSettingsSection в приложении", () => {
  it("строка приложения подписана сохранённым user agent; пустой — запасное имя", async () => {
    inApp();
    render(<PushSettingsSection {...base} devices={[ipad, { ...ipad, id: "row-2", user_agent: "" }]} />);
    expect(await screen.findByText("KEPwise App · iPad")).toBeInTheDocument();
    expect(screen.getByText("KEPwise App · iPhone")).toBeInTheDocument();
  });

  it("без членства (платформенный аккаунт) — «Включить» не предлагаем", async () => {
    inApp();
    render(<PushSettingsSection {...base} nativeCanEnable={false} devices={[]} />);
    expect(await screen.findByText("pushStateUnsupported")).toBeInTheDocument();
    expect(screen.queryByText("pushNativeEnable")).toBeNull();
  });

  it("с членством — «Включить» есть", async () => {
    inApp();
    render(<PushSettingsSection {...base} devices={[]} />);
    expect(await screen.findByText("pushNativeEnable")).toBeInTheDocument();
  });

  it("отметку стёрли (refreshNativePush) — «включено» сменяется на «выключено» без перезагрузки", async () => {
    inApp();
    localStorage.setItem("kw-native-push:u1", "row-1");
    render(<PushSettingsSection {...base} devices={[ipad]} />);
    expect(await screen.findByText("pushNativeOn")).toBeInTheDocument();
    localStorage.removeItem("kw-native-push:u1");
    await act(async () => {
      window.dispatchEvent(new Event(NATIVE_PUSH_EVENT));
    });
    expect(await screen.findByText("pushNativeOff")).toBeInTheDocument();
  });
});
