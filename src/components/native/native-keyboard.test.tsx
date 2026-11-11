import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { NativeKeyboard } from "./native-keyboard";

type Listener = (data: unknown) => void;
const flag = () => document.documentElement.hasAttribute("data-keyboard");

function inApp() {
  const listeners: Record<string, Listener> = {};
  vi.stubGlobal("Capacitor", {
    isNativePlatform: () => true,
    Plugins: { Keyboard: { addListener: async (event: string, cb: Listener) => ((listeners[event] = cb), { remove: () => delete listeners[event] }) } },
  });
  return listeners;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("NativeKeyboard — метка «клавиатура открыта» в приложении", () => {
  it("в браузере ничего не ставит", async () => {
    await act(async () => void render(<NativeKeyboard />));
    expect(flag()).toBe(false);
  });
  it("клавиатура открылась — метка есть, скрылась — нет", async () => {
    const listeners = inApp();
    await act(async () => void render(<NativeKeyboard />));
    act(() => listeners.keyboardWillShow?.({}));
    expect(flag()).toBe(true);
    act(() => listeners.keyboardWillHide?.({}));
    expect(flag()).toBe(false);
  });
  it("событие «скрылась» не пришло, а курсор из поля ушёл — метку снимаем, меню не пропадает насовсем", async () => {
    const listeners = inApp();
    await act(async () => void render(<NativeKeyboard />));
    vi.useFakeTimers();
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    act(() => listeners.keyboardWillShow?.({}));
    expect(flag()).toBe(true);
    input.blur();
    act(() => vi.advanceTimersByTime(500));
    expect(flag()).toBe(false);
  });
});
