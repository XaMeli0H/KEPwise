// Связки Face ID в Профиле (§ 7): смена пароля перекладывает новый пароль в Keychain,
// смена своей почты входа ждёт ссылки и Face ID не трогает (выключает, только если адрес
// сменился сразу), чужая почта его не трогает.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const changeOwnPassword = vi.fn(async () => ({ ok: true }) as { ok: boolean; error?: string });
vi.mock("@/lib/actions/auth", () => ({ changeOwnPassword: () => changeOwnPassword() }));

import { ChangePasswordForm } from "./change-password-form";
import { CredentialField } from "./credential-field";

let stored = true;
const calls: { method: string; options?: object }[] = [];

function inApp() {
  vi.stubGlobal("Capacitor", {
    isNativePlatform: () => true,
    isPluginAvailable: (name: string) => name === "BiometricLogin",
    nativePromise: vi.fn(async (_p: string, method: string, options?: object) => {
      calls.push({ method, options });
      if (method === "available") return { available: true, kind: "faceId" };
      if (method === "has") return { stored };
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
  stored = true;
});

async function changePassword() {
  render(<ChangePasswordForm email="me@firma.de" />);
  fireEvent.click(screen.getByRole("button", { name: /changePassword/ }));
  fireEvent.change(screen.getByPlaceholderText("currentPassword"), { target: { value: "alt123" } });
  fireEvent.change(screen.getByPlaceholderText("newPassword"), { target: { value: "neu12345" } });
  fireEvent.change(screen.getByPlaceholderText("repeatPassword"), { target: { value: "neu12345" } });
  await act(async () => {
    fireEvent.submit(screen.getByPlaceholderText("newPassword").closest("form")!);
  });
}

describe("ChangePasswordForm + Face ID", () => {
  it("вход по Face ID включён — новый пароль в Keychain и строка faceIdUpdated", async () => {
    inApp();
    await changePassword();
    expect(called("save")[0]?.options).toEqual({ account: "me@firma.de", secret: "neu12345" });
    expect(await screen.findByText("faceIdUpdated")).toBeInTheDocument();
  });

  it("записи нет — Keychain не трогаем, строки нет", async () => {
    inApp();
    stored = false;
    await changePassword();
    expect(called("save")).toHaveLength(0);
    expect(screen.queryByText("faceIdUpdated")).toBeNull();
  });
});

describe("CredentialField + Face ID", () => {
  async function changeEmail(ownLogin: boolean, to = "neu@firma.de", answer: { ok: boolean; pending?: boolean } = { ok: true }) {
    const action = vi.fn(async () => answer);
    render(<CredentialField label="E-Mail" type="email" initial="me@firma.de" ownLogin={ownLogin} action={action} />);
    fireEvent.change(screen.getByDisplayValue("me@firma.de"), { target: { value: to } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "save" }));
    });
    expect(action).toHaveBeenCalled();
  }

  it("своя почта ждёт подтверждения (pending) — Face ID не трогаем, поле с прежним адресом, строка «письмо ушло»", async () => {
    // С 13.11 адрес меняется только по ссылке: прежний адрес ещё действует, запись Face ID — тоже.
    inApp();
    await changeEmail(true, "neu@firma.de", { ok: true, pending: true });
    expect(called("clear")).toHaveLength(0);
    expect(called("setLock")).toHaveLength(0);
    expect(screen.queryByText("faceIdOffEmailChanged")).toBeNull();
    expect(screen.getByDisplayValue("me@firma.de")).toBeInTheDocument();
    expect(await screen.findByText("emailChangePending")).toBeInTheDocument();
  });

  it("своя почта сменилась сразу (подтверждение в Supabase выключено) — запись стёрта, замок снят, сказано почему", async () => {
    inApp();
    await changeEmail(true);
    expect(called("clear")).toHaveLength(1);
    expect(called("setLock").at(-1)?.options).toEqual({ enabled: false });
    expect(await screen.findByText("faceIdOffEmailChanged")).toBeInTheDocument();
  });

  it("«Сохранить» без изменения адреса (регистр, пробелы) — Face ID не трогаем", async () => {
    inApp();
    await changeEmail(true, " Me@Firma.de ");
    expect(called("clear")).toHaveLength(0);
    expect(called("setLock")).toHaveLength(0);
    expect(screen.queryByText("faceIdOffEmailChanged")).toBeNull();
  });

  it("чужая почта (команда, платформа) — Face ID не трогаем", async () => {
    inApp();
    await changeEmail(false);
    expect(called("clear")).toHaveLength(0);
    expect(called("setLock")).toHaveLength(0);
  });

  it("чужая почта — `pending` не меняет поведения: новый адрес в поле и «✓»", async () => {
    inApp();
    await changeEmail(false, "neu@firma.de", { ok: true, pending: true });
    expect(screen.getByDisplayValue("neu@firma.de")).toBeInTheDocument();
    expect(screen.getByText("✓")).toBeInTheDocument();
    expect(screen.queryByText("emailChangePending")).toBeNull();
  });
});
