// «Восстановить» удалённую закупку (280): одна кнопка, зовёт restorePurchase и обновляет страницу;
// отказ базы показывается словами, не кодом.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";

const restorePurchase = vi.fn<(id: string) => Promise<{ ok: boolean; error?: string }>>(async () => ({ ok: true }));
const refresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => refresh(), push: () => {}, replace: () => {} }),
}));
vi.mock("@/lib/actions/workshop", () => ({
  restorePurchase: (id: string) => restorePurchase(id),
}));

const { RestorePurchaseButton } = await import("./restore-purchase-button");
const ru = messagesFor("ru");
const wrap = (node: React.ReactNode) => (
  <I18nProvider locale="ru" messages={ru}>
    {node}
  </I18nProvider>
);

beforeEach(() => {
  restorePurchase.mockClear();
  refresh.mockClear();
});
afterEach(cleanup);

describe("RestorePurchaseButton", () => {
  it("зовёт restorePurchase с id и обновляет страницу", async () => {
    render(wrap(<RestorePurchaseButton movementId="m1" />));
    fireEvent.click(screen.getByRole("button", { name: ru.wsRestore }));
    await waitFor(() => expect(restorePurchase).toHaveBeenCalledWith("m1"));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("отказ базы — текст из словаря, страница не обновляется", async () => {
    restorePurchase.mockResolvedValueOnce({ ok: false, error: "wsErrItemArchived" });
    render(wrap(<RestorePurchaseButton movementId="m1" />));
    fireEvent.click(screen.getByRole("button", { name: ru.wsRestore }));
    await waitFor(() => expect(screen.getByText(ru.wsErrItemArchived)).toBeTruthy());
    expect(refresh).not.toHaveBeenCalled();
  });
});
