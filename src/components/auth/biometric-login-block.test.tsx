// Вход по Face ID на /login в приложении (iOS): галочка «запомнить», кнопка, автозапуск.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

import { BiometricLoginBlock } from "./biometric-login-block";
import { PENDING_KEY } from "@/lib/native/biometric";

type Answer = (options?: Record<string, unknown>) => unknown;
let answers: Record<string, Answer> = {};
const nativePromise = vi.fn(async (_p: string, method: string, options?: Record<string, unknown>) => {
  const a = answers[method];
  return a ? a(options) : undefined;
});

function inApp(stored: boolean) {
  answers = {
    available: () => ({ available: true, kind: "faceId" }),
    has: () => ({ stored }),
    ...answers,
  };
  vi.stubGlobal("Capacitor", { isNativePlatform: () => true, isPluginAvailable: () => true, nativePromise });
}

const requestSubmit = vi.fn(function (this: HTMLFormElement, submitter?: HTMLElement | null) {
  // jsdom: как браузер — сначала проверка полей (провал = события нет), затем submit
  // с submitter, без настоящей отправки.
  if (!this.checkValidity()) return;
  const ev = new Event("submit", { bubbles: true, cancelable: true }) as SubmitEvent;
  Object.defineProperty(ev, "submitter", { value: submitter ?? null });
  this.dispatchEvent(ev);
});

beforeAll(() => {
  HTMLFormElement.prototype.requestSubmit = requestSubmit as unknown as HTMLFormElement["requestSubmit"];
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  answers = {};
  nativePromise.mockClear();
  requestSubmit.mockClear();
});

function calls(method: string) {
  return nativePromise.mock.calls.filter((c) => c[1] === method);
}

function page(props: { errorParam?: string | null; signoutParam?: boolean } = {}) {
  return render(
    <form data-testid="form">
      <input name="email" type="email" defaultValue="a@b.de" />
      <input name="password" type="password" defaultValue="geheim" />
      <BiometricLoginBlock
        errorParam={props.errorParam ?? null}
        signoutParam={props.signoutParam ?? false}
        locale="de"
        messages={{}}
      />
      <input type="checkbox" name="consent" />
      <button type="submit" data-testid="login">Login</button>
      <button type="submit" formAction="javascript:throw 1" formNoValidate data-testid="demo">Demo</button>
    </form>,
  );
}

async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

function submitWith(id: string) {
  const form = screen.getByTestId("form") as HTMLFormElement;
  const ev = new Event("submit", { bubbles: true, cancelable: true }) as SubmitEvent;
  Object.defineProperty(ev, "submitter", { value: screen.getByTestId(id) });
  form.dispatchEvent(ev);
  return ev;
}

describe("BiometricLoginBlock", () => {
  it("вне приложения ничего не рендерит", async () => {
    const { container } = page();
    await settle();
    expect(container.querySelector('input[name="faceid"]')).toBeNull();
    expect(screen.queryByTestId("faceid-login")).toBeNull();
  });

  it("в приложении без записи — галочка включена, кнопки нет", async () => {
    inApp(false);
    const { container } = page();
    await settle();
    const box = container.querySelector<HTMLInputElement>('input[name="faceid"]');
    expect(box).not.toBeNull();
    expect(box!.checked).toBe(true);
    expect(screen.queryByTestId("faceid-login")).toBeNull();
  });

  it("с записью — кнопка есть и read зовётся сам один раз, при ?error= — не зовётся", async () => {
    answers.read = () => new Promise(() => {}); // окно Face ID открыто
    inApp(true);
    const first = page();
    await settle();
    expect(screen.getByTestId("faceid-login")).toBeInTheDocument();
    expect(calls("read")).toHaveLength(1);
    // перерисовка страницы (новые props) — окно второй раз само не открывается
    first.rerender(
      <form data-testid="form">
        <input name="email" type="email" defaultValue="a@b.de" />
        <input name="password" type="password" defaultValue="geheim" />
        <BiometricLoginBlock errorParam={null} signoutParam={false} locale="de" messages={{ x: "y" }} />
      </form>,
    );
    await settle();
    expect(calls("read")).toHaveLength(1);
    first.unmount();

    nativePromise.mockClear();
    page({ errorParam: "captcha" });
    await settle();
    expect(screen.getByTestId("faceid-login")).toBeInTheDocument();
    expect(calls("read")).toHaveLength(0);
  });

  it("после выхода (?signout=1) — окно само не открывается", async () => {
    inApp(true);
    page({ signoutParam: true });
    await settle();
    expect(screen.getByTestId("faceid-login")).toBeInTheDocument();
    expect(calls("read")).toHaveLength(0);
  });

  it("submit кнопкой «Войти» с галочкой зовёт save(email, password) и ставит pending; без галочки — clear", async () => {
    inApp(false);
    const { container } = page();
    await settle();
    let ev!: SubmitEvent;
    await act(async () => {
      ev = submitWith("login");
    });
    await settle();
    expect(ev.defaultPrevented).toBe(true);
    expect(calls("save")).toHaveLength(1);
    expect(calls("save")[0][2]).toEqual({ account: "a@b.de", secret: "geheim" });
    expect(localStorage.getItem(PENDING_KEY)).toBe("save");
    // форма ушла повторно той же кнопкой, и второй раз не перехвачена
    expect(requestSubmit).toHaveBeenCalledTimes(1);
    expect(requestSubmit.mock.calls[0][0]).toBe(screen.getByTestId("login"));
    expect(calls("save")).toHaveLength(1);

    const box = container.querySelector<HTMLInputElement>('input[name="faceid"]')!;
    act(() => box.click());
    expect(box.checked).toBe(false);
    await act(async () => {
      ev = submitWith("login");
    });
    await settle();
    expect(ev.defaultPrevented).toBe(false);
    expect(calls("clear")).toHaveLength(1);
    expect(calls("save")).toHaveLength(1);
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it("submit кнопкой с formAction (демо) save не зовёт", async () => {
    inApp(false);
    page();
    await settle();
    let ev!: SubmitEvent;
    await act(async () => {
      ev = submitWith("demo");
    });
    await settle();
    expect(ev.defaultPrevented).toBe(false);
    expect(calls("save")).toHaveLength(0);
    expect(calls("clear")).toHaveLength(0);
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it("?error=invalid_credentials: опечатка при сохранении → clear без текста; Face ID или старая запись → clear и faceIdCleared", async () => {
    inApp(true);
    localStorage.setItem(PENDING_KEY, "save");
    const a = page({ errorParam: "invalid_credentials" });
    await settle();
    expect(calls("clear")).toHaveLength(1);
    expect(calls("read")).toHaveLength(0);
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
    expect(screen.queryByText("faceIdCleared")).toBeNull();
    expect(screen.queryByTestId("faceid-login")).toBeNull();
    a.unmount();

    nativePromise.mockClear();
    const b = page({ errorParam: "invalid_credentials" });
    await settle();
    expect(calls("clear")).toHaveLength(1);
    expect(screen.getByText("faceIdCleared")).toBeInTheDocument();
    expect(screen.queryByTestId("faceid-login")).toBeNull();
    b.unmount();

    // пароль из Keychain не подошёл (сменили в другом месте) — тоже объясняем
    nativePromise.mockClear();
    localStorage.setItem(PENDING_KEY, "faceid");
    page({ errorParam: "invalid_credentials" });
    await settle();
    expect(calls("clear")).toHaveLength(1);
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
    expect(screen.getByText("faceIdCleared")).toBeInTheDocument();
  });

  it("двойной тап во время записи в Keychain — одна запись и одна отправка", async () => {
    let finish!: () => void;
    answers.save = () => new Promise<void>((r) => (finish = r));
    inApp(false);
    page();
    await settle();
    let second!: SubmitEvent;
    await act(async () => {
      submitWith("login");
      second = submitWith("login");
    });
    expect(second.defaultPrevented).toBe(true);
    await act(async () => finish());
    await settle();
    expect(calls("save")).toHaveLength(1);
    expect(requestSubmit).toHaveBeenCalledTimes(1);
  });

  it("отправка без кнопки (submitter = null) — как «Войти»", async () => {
    inApp(false);
    page();
    await settle();
    const form = screen.getByTestId("form") as HTMLFormElement;
    const ev = new Event("submit", { bubbles: true, cancelable: true }) as SubmitEvent;
    Object.defineProperty(ev, "submitter", { value: null });
    await act(async () => {
      form.dispatchEvent(ev);
    });
    await settle();
    expect(ev.defaultPrevented).toBe(true);
    expect(calls("save")).toHaveLength(1);
  });

  it("повторная отправка не прошла проверку полей — следующий «Войти» снова перехвачен", async () => {
    let finish!: () => void;
    answers.save = () => new Promise<void>((r) => (finish = r));
    inApp(false);
    render(
      <form data-testid="form">
        <input name="email" type="email" defaultValue="a@b.de" />
        <input name="password" type="password" defaultValue="geheim" />
        <BiometricLoginBlock errorParam={null} signoutParam={false} locale="de" messages={{}} />
        <input type="checkbox" name="consent" required defaultChecked />
        <button type="submit" data-testid="login">Login</button>
      </form>,
    );
    await settle();
    const consent = (screen.getByTestId("form") as HTMLFormElement).elements.namedItem("consent") as HTMLInputElement;
    await act(async () => {
      submitWith("login");
    });
    consent.checked = false; // сняли согласие, пока шла запись
    await act(async () => finish());
    await settle();
    expect(requestSubmit).toHaveBeenCalledTimes(1); // отправки не было: поле не прошло проверку

    consent.checked = true;
    answers.save = () => undefined;
    let again!: SubmitEvent;
    await act(async () => {
      again = submitWith("login");
    });
    await settle();
    expect(again.defaultPrevented).toBe(true);
    expect(calls("save")).toHaveLength(2);
  });

  it("read вернул данные → поля заполнены, consent отмечен, requestSubmit", async () => {
    answers.read = () => ({ account: "fahrer@firma.de", secret: "pw-123" });
    inApp(true);
    const { container } = page();
    await settle();
    await settle();
    const form = screen.getByTestId("form") as HTMLFormElement;
    expect((form.elements.namedItem("email") as HTMLInputElement).value).toBe("fahrer@firma.de");
    expect((form.elements.namedItem("password") as HTMLInputElement).value).toBe("pw-123");
    expect((form.elements.namedItem("consent") as HTMLInputElement).checked).toBe(true);
    expect(requestSubmit).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(PENDING_KEY)).toBe("faceid");
    // Turnstile не успел и человек жмёт «Войти» сам — галочка отмечена, запись не стирается
    expect(container.querySelector<HTMLInputElement>('input[name="faceid"]')!.checked).toBe(true);
    // запись уже в Keychain — повторно не сохраняем и не стираем
    expect(calls("save")).toHaveLength(0);
    expect(calls("clear")).toHaveLength(0);
    expect(container).toBeTruthy();
  });

  it("отмена — форма как есть; lockout — строка faceIdLockout; notFound — кнопка пропадает", async () => {
    answers.read = () => Promise.reject({ code: "cancelled" });
    inApp(true);
    const a = page();
    await settle();
    expect(requestSubmit).not.toHaveBeenCalled();
    expect(screen.queryByText("faceIdFailed")).toBeNull();
    expect(screen.getByTestId("faceid-login")).toBeInTheDocument();

    answers.read = () => Promise.reject({ code: "lockout" });
    await act(async () => screen.getByTestId("faceid-login").click());
    await settle();
    expect(screen.getByText("faceIdLockout")).toBeInTheDocument();

    answers.read = () => Promise.reject({ code: "notFound" });
    await act(async () => screen.getByTestId("faceid-login").click());
    await settle();
    expect(screen.queryByTestId("faceid-login")).toBeNull();
    a.unmount();
  });
});
