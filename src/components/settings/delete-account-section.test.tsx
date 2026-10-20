// Удаление аккаунта и Face ID (§ 7): запись в Keychain стирается только после
// подтверждённого удаления (redirect сервера), а не при отказе.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const deleteOwnAccount = vi.fn<(pw: string) => Promise<{ ok: false; error: string } | undefined>>();
vi.mock("@/lib/actions/account", () => ({ deleteOwnAccount: (pw: string) => deleteOwnAccount(pw) }));
vi.mock("@/components/layout/modal-inert", () => ({ ModalInert: () => null }));

import { DeleteAccountButton } from "./delete-account-section";

const calls: string[] = [];

function inApp() {
  vi.stubGlobal("Capacitor", {
    isNativePlatform: () => true,
    isPluginAvailable: (name: string) => name === "BiometricLogin",
    nativePromise: vi.fn(async (_p: string, method: string) => {
      calls.push(method);
      return undefined;
    }),
    Plugins: { BiometricLogin: {} },
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  calls.length = 0;
  deleteOwnAccount.mockReset();
});

async function submit() {
  render(<DeleteAccountButton />);
  fireEvent.click(screen.getByRole("button", { name: "deleteAccountBtn" }));
  const pw = screen.getByPlaceholderText("password");
  fireEvent.change(pw, { target: { value: "geheim" } });
  await act(async () => {
    fireEvent.submit(pw.closest("form")!);
  });
}

describe("DeleteAccountButton + Face ID", () => {
  it("удаление подтверждено (NEXT_REDIRECT) — запись Face ID стёрта", async () => {
    inApp();
    deleteOwnAccount.mockRejectedValueOnce(Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/login;307;" }));
    const onError = vi.fn((e: ErrorEvent) => e.preventDefault());
    window.addEventListener("error", onError);
    await submit().catch(() => {});
    window.removeEventListener("error", onError);
    expect(calls).toContain("clear");
  });

  it("неверный пароль ({ok:false}) — запись не трогаем", async () => {
    inApp();
    deleteOwnAccount.mockResolvedValueOnce({ ok: false, error: "wrongPassword" });
    await submit();
    expect(calls).not.toContain("clear");
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("ошибка не-redirect — запись не трогаем", async () => {
    inApp();
    deleteOwnAccount.mockRejectedValueOnce(new Error("boom"));
    await submit();
    expect(calls).not.toContain("clear");
  });
});
