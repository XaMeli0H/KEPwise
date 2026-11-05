// Галочки экрана входа (05.11): ИИ — отдельная и необязательная; обе запоминаются ПО ПОЧТЕ,
// чтобы на общем планшете у следующего человека они не стояли нажатыми.
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LoginConsents } from "./login-consents";
import { CONSENT_MEMORY_KEY, forgetAiConsents, rememberConsents } from "@/lib/auth/consent-memory";

function form() {
  render(
    <form>
      <input id="email" name="email" type="email" />
      <LoginConsents avvLabel="AVV" aiLabel="KI" />
    </form>,
  );
  const f = document.querySelector("form")!;
  return {
    f,
    email: document.getElementById("email") as HTMLInputElement,
    avv: f.querySelector('input[name="consent"]') as HTMLInputElement,
    ai: f.querySelector('input[name="aiConsent"]') as HTMLInputElement,
    auto: f.querySelector('input[name="aiAuto"]') as HTMLInputElement,
  };
}

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("LoginConsents", () => {
  it("AVV обязательна, ИИ — нет; по умолчанию обе пустые", () => {
    const { avv, ai } = form();
    expect(avv.required).toBe(true);
    expect(ai.required).toBe(false);
    expect(avv.checked).toBe(false);
    expect(ai.checked).toBe(false);
  });

  it("та же почта — галочки восстановлены, ИИ помечена как поставленная памятью", async () => {
    await rememberConsents("Ion@Firma.de", { avv: true, ai: true });
    const { email, avv, ai, auto } = form();
    fireEvent.input(email, { target: { value: " ion@firma.de " } });
    await waitFor(() => expect(avv.checked).toBe(true));
    expect(ai.checked).toBe(true);
    expect(auto.value).toBe("1");
    // Человек сам снял и снова поставил — это уже его действие, не память.
    fireEvent.click(ai);
    fireEvent.click(ai);
    expect(auto.value).toBe("0");
  });

  it("другая почта на том же устройстве — галочки пустые (общий планшет)", async () => {
    await rememberConsents("ion@firma.de", { avv: true, ai: true });
    const { email, avv, ai } = form();
    fireEvent.input(email, { target: { value: "vasile@firma.de" } });
    await waitFor(() => expect(avv.checked).toBe(false));
    expect(ai.checked).toBe(false);
  });

  it("почта не лежит открытым текстом", async () => {
    await rememberConsents("ion@firma.de", { avv: true, ai: false });
    expect(localStorage.getItem(CONSENT_MEMORY_KEY)).not.toContain("ion@firma.de");
  });

  it("отзыв в профиле — галочка ИИ сама больше не ставится, AVV остаётся", async () => {
    await rememberConsents("ion@firma.de", { avv: true, ai: true });
    forgetAiConsents();
    const { email, avv, ai } = form();
    fireEvent.input(email, { target: { value: "ion@firma.de" } });
    await waitFor(() => expect(avv.checked).toBe(true));
    expect(ai.checked).toBe(false);
  });

  it("на отправке запоминает то, с чем вошли", async () => {
    const { f, email, avv } = form();
    fireEvent.input(email, { target: { value: "ion@firma.de" } });
    fireEvent.click(avv);
    fireEvent.submit(f);
    await waitFor(() => expect(localStorage.getItem(CONSENT_MEMORY_KEY)).toContain('"avv":true'));
  });
});
