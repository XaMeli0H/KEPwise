// Карточка push в чате, ветка приложения KEPwise (203, iOS): «Не сейчас» — у
// каждого человека своё (§ 3.7), смена отметки «включено здесь» видна сразу.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

vi.mock("@/lib/actions/push", () => ({
  saveNativePushToken: vi.fn(),
  refreshNativePushToken: vi.fn(),
  removePushDevice: vi.fn(),
}));
vi.mock("@/lib/actions/depots", () => ({ switchCompany: vi.fn() }));
vi.mock("@/lib/chat/live-client", () => ({ chatClient: vi.fn() }));

import { ChatPushCard } from "./chat-push";
import { NATIVE_PUSH_EVENT } from "@/lib/push/native-client";

function inApp() {
  vi.stubGlobal("Capacitor", {
    isNativePlatform: () => true,
    isPluginAvailable: () => true,
    nativePromise: vi.fn(async (_p: string, method: string) => (method === "checkPermissions" ? { receive: "prompt" } : undefined)),
    Plugins: { PushNotifications: { addListener: () => ({ remove() {} }) }, Badge: {} },
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("ChatPushCard в приложении", () => {
  it("«Не сейчас» у A не прячет карточку у B", async () => {
    inApp();
    const a = render(<ChatPushCard pushKey={null} nativeOn userId="a" />);
    await screen.findByTestId("chat-push-card");
    act(() => screen.getByText("pushCardLater").click());
    expect(screen.queryByTestId("chat-push-card")).toBeNull();
    a.unmount();

    render(<ChatPushCard pushKey={null} nativeOn userId="b" />);
    expect(await screen.findByTestId("chat-push-card")).toBeInTheDocument();
    expect(localStorage.getItem("kw-push-card-dismissed")).toBeNull();
  });

  it("старый общий ключ браузера карточку приложения не прячет", async () => {
    inApp();
    localStorage.setItem("kw-push-card-dismissed", String(Date.now()));
    render(<ChatPushCard pushKey={null} nativeOn userId="b" />);
    expect(await screen.findByTestId("chat-push-card")).toBeInTheDocument();
  });

  it("отметку стёрли — карточка появляется без перезагрузки", async () => {
    inApp();
    localStorage.setItem("kw-native-push:u1", "row-1");
    render(<ChatPushCard pushKey={null} nativeOn userId="u1" />);
    await act(async () => {});
    expect(screen.queryByTestId("chat-push-card")).toBeNull();
    localStorage.removeItem("kw-native-push:u1");
    await act(async () => {
      window.dispatchEvent(new Event(NATIVE_PUSH_EVENT));
    });
    expect(await screen.findByTestId("chat-push-card")).toBeInTheDocument();
  });
});
