// Раздел «Face ID» в Профиле (§ 7 спека Face ID): виден только в приложении с
// биометрией; источник правды — Keychain (`has`) и флаг замка (`getLock`).
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const checkOwnPassword = vi.fn<(pw: string) => Promise<{ ok: boolean; error?: string }>>(async () => ({ ok: true }));
vi.mock("@/lib/actions/auth", () => ({ checkOwnPassword: (pw: string) => checkOwnPassword(pw) }));

import { FaceIdSection } from "./face-id-section";

type Plugin = { available: boolean; kind: string; stored: boolean; lock: boolean };
let plugin: Plugin;
const calls: { method: string; options?: object }[] = [];

function inApp(p: Partial<Plugin> = {}) {
  plugin = { available: true, kind: "faceId", stored: false, lock: false, ...p };
  vi.stubGlobal("Capacitor", {
    isNativePlatform: () => true,
    isPluginAvailable: (name: string) => name === "BiometricLogin",
    nativePromise: vi.fn(async (_p: string, method: string, options?: object) => {
      calls.push({ method, options });
      if (method === "available") return { available: plugin.available, kind: plugin.kind };
      if (method === "has") return { stored: plugin.stored };
      if (method === "getLock") return { enabled: plugin.lock };
      if (method === "save") plugin.stored = true;
      if (method === "clear") plugin.stored = false;
      if (method === "setLock") plugin.lock = Boolean((options as { enabled?: boolean })?.enabled);
      return undefined;
    }),
    Plugins: { BiometricLogin: {} },
  });
}

const called = (m: string) => calls.filter((c) => c.method === m);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  calls.length = 0;
  checkOwnPassword.mockClear();
});

describe("FaceIdSection", () => {
  it("вне приложения — ничего", async () => {
    const { container } = render(<FaceIdSection email="me@firma.de" />);
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
  });

  it("телефон без биометрии (available:false) — ничего", async () => {
    inApp({ available: false });
    const { container } = render(<FaceIdSection email="me@firma.de" />);
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
  });

  it("вход и замок включены — оба «включён»; «Выключить» стирает запись и снимает замок", async () => {
    inApp({ stored: true, lock: true });
    render(<FaceIdSection email="me@firma.de" />);
    const disable = await screen.findByRole("button", { name: "faceIdDisable" });
    expect(screen.getAllByText("faceIdOn")).toHaveLength(2);
    expect(screen.getByRole("checkbox")).toBeChecked();
    await act(async () => {
      fireEvent.click(disable);
    });
    expect(called("clear")).toHaveLength(1);
    expect(called("setLock").at(-1)?.options).toEqual({ enabled: false });
    expect(await screen.findByRole("button", { name: "faceIdEnable" })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("переключатель замка — только при включённом входе и зовёт setLock", async () => {
    inApp({ stored: true, lock: false });
    render(<FaceIdSection email="me@firma.de" />);
    const box = await screen.findByRole("checkbox");
    expect(box).not.toBeChecked();
    await act(async () => {
      fireEvent.click(box);
    });
    expect(called("setLock").at(-1)?.options).toEqual({ enabled: true });
    expect(screen.getByRole("checkbox")).toBeChecked();
  });

  it("записи нет — «Включить» спрашивает пароль; верный → save(email, пароль) и замок", async () => {
    inApp({ stored: false });
    render(<FaceIdSection email="me@firma.de" />);
    expect(await screen.findByText("faceIdOff")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "faceIdEnable" }));
    const pw = screen.getByLabelText("faceIdEnterPassword");
    fireEvent.change(pw, { target: { value: "geheim123" } });
    await act(async () => {
      fireEvent.submit(pw.closest("form")!);
    });
    expect(checkOwnPassword).toHaveBeenCalledWith("geheim123");
    expect(called("save")[0]?.options).toEqual({ account: "me@firma.de", secret: "geheim123" });
    expect(called("setLock").at(-1)?.options).toEqual({ enabled: true });
    expect(await screen.findByRole("button", { name: "faceIdDisable" })).toBeInTheDocument();
  });

  it("неверный пароль — ошибка, в Keychain ничего не пишется", async () => {
    inApp({ stored: false });
    checkOwnPassword.mockResolvedValueOnce({ ok: false, error: "wrongPassword" });
    render(<FaceIdSection email="me@firma.de" />);
    fireEvent.click(await screen.findByRole("button", { name: "faceIdEnable" }));
    const pw = screen.getByLabelText("faceIdEnterPassword");
    fireEvent.change(pw, { target: { value: "falsch" } });
    await act(async () => {
      fireEvent.submit(pw.closest("form")!);
    });
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(called("save")).toHaveLength(0);
    expect(called("setLock")).toHaveLength(0);
  });
});
