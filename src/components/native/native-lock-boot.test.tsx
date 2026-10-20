// Замок приложения (Face ID): включается после входа, «Выйти» с крышки завершает сессию.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";

const signOut = vi.fn();
vi.mock("@/lib/actions/auth", () => ({ signOut: (...a: unknown[]) => signOut(...a) }));

import { NativeLockBoot } from "./native-lock-boot";
import { PENDING_KEY } from "@/lib/native/biometric";

let handler: ((d: unknown) => void) | null = null;
const removed = vi.fn();
const nativePromise = vi.fn(async () => undefined);

function inApp() {
  vi.stubGlobal("Capacitor", {
    isNativePlatform: () => true,
    isPluginAvailable: () => true,
    nativePromise,
    Plugins: {
      BiometricLogin: {
        addListener: (_e: string, cb: (d: unknown) => void) => {
          handler = cb;
          return { remove: removed };
        },
      },
    },
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  signOut.mockClear();
  nativePromise.mockClear();
  removed.mockClear();
  handler = null;
});

describe("NativeLockBoot", () => {
  it("pending в localStorage: замок включён, отметка стёрта", async () => {
    inApp();
    localStorage.setItem(PENDING_KEY, "1");
    render(<NativeLockBoot />);
    await act(async () => {});
    expect(nativePromise).toHaveBeenCalledWith("BiometricLogin", "setLock", { enabled: true });
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it("без pending setLock не вызывается", async () => {
    inApp();
    render(<NativeLockBoot />);
    await act(async () => {});
    expect(nativePromise).not.toHaveBeenCalledWith("BiometricLogin", "setLock", expect.anything());
  });

  it("lockSignOut завершает сессию, размонтирование отписывает", async () => {
    inApp();
    const r = render(<NativeLockBoot />);
    await act(async () => {});
    handler?.({});
    expect(signOut).toHaveBeenCalledTimes(1);
    r.unmount();
    expect(removed).toHaveBeenCalled();
  });

  it("вне приложения ничего не делает", async () => {
    localStorage.setItem(PENDING_KEY, "1");
    render(<NativeLockBoot />);
    await act(async () => {});
    expect(localStorage.getItem(PENDING_KEY)).toBe("1");
  });
});
