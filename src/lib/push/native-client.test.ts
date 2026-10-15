// Нативный push на клиенте (203, iOS): включить, тихо обновить токен, выключить,
// тап по уведомлению. Оболочка подменена: `window.Capacitor` с nativePromise и
// прокси плагинов, server actions — заглушки.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({
  saveNativePushToken: vi.fn(async (token: string) => ({ id: token ? "row-1" : "" })),
  refreshNativePushToken: vi.fn(async (id: string, token: string): Promise<{ id: string | null }> => ({ id: token ? id : null })),
  removePushDevice: vi.fn(async (id: string) => {
    void id;
    return { ok: true as const };
  }),
}));
vi.mock("@/lib/actions/push", () => actions);

import {
  NATIVE_PUSH_EVENT,
  disableNativePush,
  enableNativePush,
  nativeDeviceLabel,
  nativePushEnabledHere,
  refreshNativePush,
  setAppBadge,
  startNativePushListeners,
} from "./native-client";

const USER = "u1";
const MARK = `kw-native-push:${USER}`;

type Listener = (data: unknown) => void;

function shell(opts: { receive?: string; check?: string; token?: string | null; badge?: boolean } = {}) {
  const listeners: Record<string, Listener[]> = {};
  const calls: { plugin: string; method: string; options?: object }[] = [];
  const addListener = (event: string, cb: Listener) => {
    (listeners[event] ??= []).push(cb);
    return {
      remove: () => {
        listeners[event] = (listeners[event] ?? []).filter((l) => l !== cb);
      },
    };
  };
  const emit = (event: string, data: unknown) => {
    for (const l of [...(listeners[event] ?? [])]) l(data);
  };
  const nativePromise = vi.fn(async (plugin: string, method: string, options?: object) => {
    calls.push({ plugin, method, options });
    if (plugin === "PushNotifications") {
      if (method === "requestPermissions") return { receive: opts.receive ?? "granted" };
      if (method === "checkPermissions") return { receive: opts.check ?? "granted" };
      if (method === "register") {
        const token = opts.token === undefined ? "a".repeat(64) : opts.token;
        if (token) setTimeout(() => emit("registration", { value: token }), 0);
        return undefined;
      }
    }
    return undefined;
  });
  const plugins: Record<string, unknown> = { PushNotifications: { addListener } };
  if (opts.badge !== false) plugins.Badge = { addListener };
  vi.stubGlobal("Capacitor", {
    isNativePlatform: () => true,
    isPluginAvailable: (n: string) => n in plugins,
    nativePromise,
    Plugins: plugins,
  });
  const called = (method: string) => calls.filter((c) => c.method === method);
  return { emit, calls, called, listeners };
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

describe("enableNativePush", () => {
  it("отказ в системном окне — denied, токен не сохраняется", async () => {
    const s = shell({ receive: "denied" });
    await expect(enableNativePush(USER)).resolves.toBe("denied");
    expect(s.called("register")).toHaveLength(0);
    expect(actions.saveNativePushToken).not.toHaveBeenCalled();
    expect(nativePushEnabledHere(USER)).toBe(false);
  });

  it("разрешил — register, токен из события registration сохранён, отметка устройства есть", async () => {
    const s = shell();
    await expect(enableNativePush(USER)).resolves.toBe("ok");
    expect(s.called("register")).toHaveLength(1);
    expect(actions.saveNativePushToken).toHaveBeenCalledWith("a".repeat(64));
    expect(localStorage.getItem(MARK)).toBe("row-1");
    expect(nativePushEnabledHere(USER)).toBe(true);
    // слушатели регистрации сняты
    expect(s.listeners.registration ?? []).toHaveLength(0);
  });

  it("токен из registration заглавными (%02X оболочки) — уходит в нижнем регистре", async () => {
    shell({ token: "AB".repeat(32) });
    await expect(enableNativePush(USER)).resolves.toBe("ok");
    expect(actions.saveNativePushToken).toHaveBeenCalledWith("ab".repeat(32));
  });

  it("сервер отказал — error, отметки нет", async () => {
    shell();
    actions.saveNativePushToken.mockRejectedValueOnce(new Error("pushNotConfigured"));
    await expect(enableNativePush(USER)).resolves.toBe("error");
    expect(nativePushEnabledHere(USER)).toBe(false);
  });

  it("registrationError — error", async () => {
    const s = shell({ token: null });
    const p = enableNativePush(USER);
    await vi.waitFor(() => expect(s.called("register")).toHaveLength(1));
    s.emit("registrationError", { error: "no aps-environment" });
    await expect(p).resolves.toBe("error");
  });
});

describe("refreshNativePush", () => {
  it("без отметки устройства — ничего, register не зовём", async () => {
    const s = shell();
    await refreshNativePush(USER);
    expect(s.called("register")).toHaveLength(0);
    expect(actions.refreshNativePushToken).not.toHaveBeenCalled();
  });

  it("разрешение отозвано в настройках iPhone — ничего", async () => {
    const s = shell({ check: "denied" });
    localStorage.setItem(MARK, "row-1");
    await refreshNativePush(USER);
    expect(s.called("register")).toHaveLength(0);
  });

  it("свежий токен уходит на сервер по id строки", async () => {
    shell();
    localStorage.setItem(MARK, "row-1");
    await refreshNativePush(USER);
    expect(actions.refreshNativePushToken).toHaveBeenCalledWith("row-1", "a".repeat(64));
    expect(localStorage.getItem(MARK)).toBe("row-1");
  });

  it("строку убрали с другого устройства ({id:null}) — отметка стёрта", async () => {
    shell();
    localStorage.setItem(MARK, "row-1");
    actions.refreshNativePushToken.mockResolvedValueOnce({ id: null });
    await refreshNativePush(USER);
    expect(localStorage.getItem(MARK)).toBeNull();
  });

  it("ошибка сервера (APNs выключен) проглатывается", async () => {
    shell();
    localStorage.setItem(MARK, "row-1");
    actions.refreshNativePushToken.mockRejectedValueOnce(new Error("pushNotConfigured"));
    await expect(refreshNativePush(USER)).resolves.toBeUndefined();
    expect(localStorage.getItem(MARK)).toBe("row-1");
  });
});

describe("disableNativePush", () => {
  it("убирает строку, стирает отметку, отписывает телефон и гасит значок", async () => {
    const s = shell();
    localStorage.setItem(MARK, "row-1");
    await disableNativePush(USER);
    expect(actions.removePushDevice).toHaveBeenCalledWith("row-1");
    expect(localStorage.getItem(MARK)).toBeNull();
    expect(s.called("unregister")).toHaveLength(1);
    expect(s.calls.some((c) => c.plugin === "Badge" && c.method === "clear")).toBe(true);
  });
});

describe("значок", () => {
  it("setAppBadge: число — set, ноль — clear; без плагина — тихо ничего", async () => {
    const s = shell();
    await setAppBadge(3);
    await setAppBadge(0);
    expect(s.calls.filter((c) => c.plugin === "Badge").map((c) => [c.method, c.options])).toEqual([
      ["set", { count: 3 }],
      ["clear", undefined],
    ]);
    const old = shell({ badge: false });
    await expect(setAppBadge(2)).resolves.toBeUndefined();
    expect(old.calls).toHaveLength(0);
  });

});

describe("startNativePushListeners — тап по уведомлению", () => {
  it("свой путь — туда; чужой адрес — только /chat; отписка снимает слушателя", async () => {
    const s = shell();
    const navigate = vi.fn();
    const off = await startNativePushListeners(navigate);
    s.emit("pushNotificationActionPerformed", { notification: { data: { url: "/chat?company=1", companyId: "1" } } });
    s.emit("pushNotificationActionPerformed", { notification: { data: { url: "https://evil.com/x" } } });
    s.emit("pushNotificationActionPerformed", {});
    expect(navigate.mock.calls).toEqual([["/chat?company=1"], ["/chat"], ["/chat"]]);
    off();
    expect(s.listeners.pushNotificationActionPerformed ?? []).toHaveLength(0);
  });

  it("вне приложения — пустая отписка, без ошибок", async () => {
    const navigate = vi.fn();
    const off = await startNativePushListeners(navigate);
    expect(() => off()).not.toThrow();
  });
});

describe("событие kw:native-push", () => {
  it("ставится при включении и при стирании отметки тихим обновлением", async () => {
    shell();
    const seen = vi.fn();
    window.addEventListener(NATIVE_PUSH_EVENT, seen);
    await enableNativePush(USER);
    expect(seen).toHaveBeenCalledTimes(1);
    actions.refreshNativePushToken.mockResolvedValueOnce({ id: null });
    await refreshNativePush(USER);
    expect(seen).toHaveBeenCalledTimes(2);
    window.removeEventListener(NATIVE_PUSH_EVENT, seen);
  });
});

describe("nativeDeviceLabel", () => {
  it("сохранённый user agent, пустой — запасное имя", () => {
    expect(nativeDeviceLabel("KEPwise App · iPad")).toBe("KEPwise App · iPad");
    expect(nativeDeviceLabel("  ")).toBe("KEPwise App · iPhone");
    expect(nativeDeviceLabel(null)).toBe("KEPwise App · iPhone");
  });
});
