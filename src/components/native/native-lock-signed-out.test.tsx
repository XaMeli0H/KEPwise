// /login в приложении: замка на экране входа нет; ?signout=1 завершает живую сессию.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";

import { NativeLockSignedOut } from "./native-lock-signed-out";

const nativePromise = vi.fn<(...args: unknown[]) => Promise<undefined>>(async () => undefined);
const submitted = vi.fn();

function inApp() {
  vi.stubGlobal("Capacitor", { isNativePlatform: () => true, isPluginAvailable: () => true, nativePromise });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  nativePromise.mockClear();
  submitted.mockClear();
});

function withSignoutForm(signout: boolean, guest = true) {
  return render(
    <>
      <form data-signout="" ref={(f) => { if (f) f.requestSubmit = () => submitted(); }} />
      <NativeLockSignedOut signout={signout} guest={guest} />
    </>,
  );
}

describe("NativeLockSignedOut", () => {
  it("в приложении снимает крышку и выключает замок, форму выхода не трогает", async () => {
    inApp();
    withSignoutForm(false);
    await act(async () => {});
    const methods = nativePromise.mock.calls.map((c) => (c as unknown[])[1]);
    expect(methods).toContain("unlock");
    expect(nativePromise.mock.calls.find((c) => (c as unknown[])[1] === "setLock")?.[2]).toEqual({ enabled: false });
    expect(submitted).not.toHaveBeenCalled();
  });

  it("?signout=1 — отправляет форму выхода один раз", async () => {
    inApp();
    const r = withSignoutForm(true, false);
    await act(async () => {});
    r.rerender(
      <>
        <form data-signout="" ref={(f) => { if (f) f.requestSubmit = () => submitted(); }} />
        <NativeLockSignedOut signout guest={false} />
      </>,
    );
    await act(async () => {});
    expect(submitted).toHaveBeenCalledTimes(1);
  });

  it("живая сессия (guest=false) — крышку не снимает и замок не выключает (№166)", async () => {
    inApp();
    withSignoutForm(true, false);
    await act(async () => {});
    const methods = nativePromise.mock.calls.map((c) => (c as unknown[])[1]);
    expect(methods).not.toContain("unlock");
    expect(methods).not.toContain("setLock");
    expect(submitted).toHaveBeenCalledTimes(1);
  });

  it("вне приложения ничего не делает", async () => {
    withSignoutForm(true);
    await act(async () => {});
    expect(nativePromise).not.toHaveBeenCalled();
    expect(submitted).not.toHaveBeenCalled();
  });
});
