// Правка закупки (279): форма открывается с текущими значениями, предупреждает, если новое
// количество ниже уже списанного, и отправляет payload в editPurchase, а не в addMovement.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";

const addMovement = vi.fn<(input: unknown) => Promise<{ ok: boolean }>>(async () => ({ ok: true }));
const editPurchase = vi.fn<(input: unknown) => Promise<{ ok: true; id: string }>>(async () => ({ ok: true, id: "new" }));
const back = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
}));
vi.mock("@/components/layout/use-leave", () => ({
  useLeave: () => ({ back: (href: string, o?: unknown) => back(href, o), backTo: () => {} }),
}));
vi.mock("@/lib/actions/workshop", () => ({
  addMovement: (i: unknown) => addMovement(i),
  editPurchase: (i: unknown) => editPurchase(i),
}));

const { PurchaseForm } = await import("./purchase-form");
const ru = messagesFor("ru");
const wrap = (node: React.ReactNode) => (
  <I18nProvider locale="ru" messages={ru}>
    {node}
  </I18nProvider>
);

const edit = {
  movementId: "m1",
  itemName: "Motoröl 5W-30",
  unit: "liter" as const,
  quantity: 60,
  unitPrice: 6.8,
  occurredOn: "2026-07-05",
  supplier: "Reifen Müller",
  isAdjustment: false,
  note: "Rechnung 17",
  takenQty: 55.5,
  takenRepairs: ["B-KEP 1021 (28.10.2026)"],
};

beforeEach(() => {
  addMovement.mockClear();
  editPurchase.mockClear();
  back.mockClear();
});
afterEach(cleanup);

describe("PurchaseForm — правка", () => {
  it("показывает текущие значения и позицию текстом", () => {
    render(wrap(<PurchaseForm items={[]} orgToday="2026-10-28" suppliers={[]} closeHref="/workshop/purchases" edit={edit} />));
    expect(screen.getByText(ru.wsPurchaseEditTitle)).toBeTruthy();
    expect(screen.getByText("Motoröl 5W-30")).toBeTruthy();
    expect((screen.getByLabelText(/Количество/) as HTMLInputElement).value).toBe("60");
    expect((screen.getByLabelText(ru.wsUnitPrice) as HTMLInputElement).value).toBe("6.8");
    expect((screen.getByLabelText(ru.wsSupplier) as HTMLInputElement).value).toBe("Reifen Müller");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("количество ниже уже списанного — предупреждение с ремонтом, не отказ", () => {
    render(wrap(<PurchaseForm items={[]} orgToday="2026-10-28" suppliers={[]} closeHref="/workshop/purchases" edit={edit} />));
    fireEvent.change(screen.getByLabelText(/Количество/), { target: { value: "50" } });
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("5,5");
    expect(alert.textContent).toContain("B-KEP 1021");
  });

  it("сохранение зовёт editPurchase с новой ценой и возвращает к списку", async () => {
    render(wrap(<PurchaseForm items={[]} orgToday="2026-10-28" suppliers={[]} closeHref="/workshop/purchases?year=2026" edit={edit} />));
    fireEvent.change(screen.getByLabelText(ru.wsUnitPrice), { target: { value: "6.9" } });
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    await waitFor(() => expect(editPurchase).toHaveBeenCalled());
    expect(editPurchase.mock.calls[0][0]).toMatchObject({ movementId: "m1", quantity: 60, unitPrice: 6.9, occurredOn: "2026-07-05", supplier: "Reifen Müller", isAdjustment: false });
    expect(addMovement).not.toHaveBeenCalled();
    await waitFor(() => expect(back).toHaveBeenCalledWith("/workshop/purchases?year=2026", { refresh: true }));
  });
});

describe("PurchaseForm — «Из счёта»", () => {
  const item = { id: "i1", name: "Öl", partNumber: "", unit: "liter" as const, lastSupplier: "" };
  const form = (aiInvoice?: boolean) =>
    wrap(<PurchaseForm items={[item]} orgToday="2026-11-17" suppliers={[]} closeHref="/workshop/purchases" companyId="c1" aiInvoice={aiInvoice} />);

  it("без права ИИ / ключа фирмы кнопки нет (17.11.2026)", () => {
    render(form(false));
    expect(screen.queryByRole("button", { name: ru.wsInvoiceFromInvoice })).toBeNull();
  });

  it("с флагом кнопка есть", () => {
    render(form(true));
    expect(screen.getByRole("button", { name: ru.wsInvoiceFromInvoice })).toBeInTheDocument();
  });

  it("пустой склад без флага: кнопки тоже нет", () => {
    render(wrap(<PurchaseForm items={[]} orgToday="2026-11-17" suppliers={[]} closeHref="/x" companyId="c1" />));
    expect(screen.queryByRole("button", { name: ru.wsInvoiceFromInvoice })).toBeNull();
  });
});
