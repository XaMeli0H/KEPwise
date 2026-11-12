import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messages } from "@/lib/i18n/messages";

const actions = vi.hoisted(() => ({ resendMonthSummaryMail: vi.fn() }));
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("@/lib/actions/fuel-month", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: nav.refresh, push: vi.fn() }) }));

import { SummaryMailResend } from "./summary-mail-resend";

afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

const wrap = () =>
  render(
    <I18nProvider locale="ru" messages={messages.ru}>
      <SummaryMailResend month="2026-10" />
    </I18nProvider>,
  );

/** Раскрыть вопрос и подтвердить. */
async function confirm() {
  fireEvent.click(screen.getByRole("button", { name: "Отправить ещё раз" }));
  fireEvent.click(screen.getByRole("button", { name: "Отправить" }));
  await waitFor(() => expect(actions.resendMonthSummaryMail).toHaveBeenCalled());
}

describe("SummaryMailResend", () => {
  it("тихая строка: подпись и кнопка, вопроса и адресов нет", () => {
    const { container } = wrap();
    expect(container.textContent).toContain("Письмо владельцам фирмы");
    expect(screen.getByRole("button", { name: "Отправить ещё раз" })).toBeTruthy();
    expect(container.textContent).not.toContain("ещё раз?");
    expect(container.textContent).not.toContain("@");
  });

  it("нажатие раскрывает вопрос и пояснение; «Отмена» сворачивает без вызова", () => {
    const { container } = wrap();
    fireEvent.click(screen.getByRole("button", { name: "Отправить ещё раз" }));
    expect(container.textContent).toContain("Отправить письмо с итогом владельцам фирмы ещё раз?");
    expect(container.textContent).toContain("Месяц не открывается и не пересчитывается.");
    fireEvent.click(screen.getByRole("button", { name: "Отмена" }));
    expect(container.textContent).not.toContain("ещё раз?");
    expect(actions.resendMonthSummaryMail).not.toHaveBeenCalled();
  });

  it("ушли все: строка под рядом, страница не перечитывается, кнопка неактивна", async () => {
    actions.resendMonthSummaryMail.mockResolvedValue({ ok: true, mail: "sent", delivered: 2, total: 2 });
    const { container } = wrap();
    await confirm();
    expect(actions.resendMonthSummaryMail).toHaveBeenCalledWith("2026-10");
    await waitFor(() => expect(container.textContent).toContain("Письмо отправлено владельцам фирмы."));
    expect(nav.refresh).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "Отправить ещё раз" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("ушла часть: числа в строке, кнопку можно нажать снова", async () => {
    actions.resendMonthSummaryMail.mockResolvedValue({ ok: true, mail: "partial", delivered: 1, total: 2 });
    const { container } = wrap();
    await confirm();
    await waitFor(() => expect(container.textContent).toContain("Письмо ушло не всем владельцам: 1 из 2."));
    expect((screen.getByRole("button", { name: "Отправить ещё раз" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it.each([
    ["skipped", "Письмо некому отправить"],
    ["failed", "Письмо не ушло."],
    ["late", "Отправка идёт дольше обычного"],
  ] as const)("исход %s — своя строка, повторное нажатие возможно", async (mail, text) => {
    actions.resendMonthSummaryMail.mockResolvedValue({ ok: true, mail });
    const { container } = wrap();
    await confirm();
    await waitFor(() => expect(container.textContent).toContain(text));
    expect((screen.getByRole("button", { name: "Отправить ещё раз" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("у месяца уже нет итога — текст отказа действия", async () => {
    actions.resendMonthSummaryMail.mockResolvedValue({ ok: false, error: "fuelSumPdfNone" });
    const { container } = wrap();
    await confirm();
    await waitFor(() => expect(container.textContent).toContain("У этого месяца сейчас нет итога"));
  });

  it("отказ гарда (исключение с кодом) — словами, не «Ошибка»", async () => {
    actions.resendMonthSummaryMail.mockRejectedValue(Object.assign(new Error("x"), { digest: "subscription_read_only" }));
    const { container } = wrap();
    await confirm();
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(container.textContent).toContain(messages.ru["billingReadOnlyBanner"] as string);
  });
});
