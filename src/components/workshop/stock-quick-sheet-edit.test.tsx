// Шторка позиции склада (29.10, владелец): «Изменить» открывает форму позиции на месте
// шторки, «Удалить» — только при остатке 0 (иначе неактивна и объясняет почему);
// подтверждение — внутри шторки, а не окном под ней.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";

const updateStockItem = vi.fn<(id: string, input: unknown) => Promise<{ ok: boolean }>>(async () => ({ ok: true }));
const deleteStockItem = vi.fn<(id: string) => Promise<{ ok: boolean; error?: string }>>(async () => ({ ok: true }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {}, back: () => {} }),
}));
vi.mock("@/lib/actions/workshop", () => ({
  addStockItem: async () => ({ ok: true }),
  updateStockItem: (id: string, i: unknown) => updateStockItem(id, i),
  addMovement: async () => ({ ok: true }),
  deleteStockItem: (id: string) => deleteStockItem(id),
}));

const { StockQuickSheet } = await import("./stock-quick-sheet");
const ru = messagesFor("ru");

const row = (balance: number) =>
  ({
    id: "i1",
    name: "Масло 5W-30",
    category: "fluids",
    unit: "pcs",
    part_number: "OEL-0001",
    min_quantity: 0,
    note: "",
    compatible_models: [],
    archived_at: null,
    balance,
    lastUnitPrice: null,
    lastSupplier: "",
  }) as never;

const wrap = (node: React.ReactNode) => (
  <I18nProvider locale="ru" messages={ru}>
    {node}
  </I18nProvider>
);

beforeEach(() => {
  updateStockItem.mockClear();
  deleteStockItem.mockClear();
});
afterEach(cleanup);

describe("шторка позиции: «Изменить» и «Удалить»", () => {
  it("«Изменить» — форма позиции с текущими значениями; «Отмена» возвращает к действиям", async () => {
    render(wrap(<StockQuickSheet item={row(3)} orgToday="2026-10-29" onClose={() => {}} />));
    fireEvent.click(screen.getByRole("button", { name: ru.edit }));
    expect(screen.getByText(ru.wsEditItemTitle)).toBeInTheDocument();
    expect((screen.getByLabelText(ru.wsItemName) as HTMLInputElement).value).toBe("Масло 5W-30");
    fireEvent.click(screen.getByRole("button", { name: ru.cancel }));
    expect(screen.getAllByRole("button", { name: ru.wsWriteOff }).length).toBeGreaterThan(0);
    expect(screen.queryByText(ru.wsEditItemTitle)).toBeNull();
  });

  it("сохранение правки закрывает шторку", async () => {
    const onClose = vi.fn();
    render(wrap(<StockQuickSheet item={row(3)} orgToday="2026-10-29" onClose={onClose} />));
    fireEvent.click(screen.getByRole("button", { name: ru.edit }));
    fireEvent.change(screen.getByLabelText(ru.wsItemName), { target: { value: "Масло 5W-40" } });
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(updateStockItem.mock.calls[0]).toMatchObject(["i1", { name: "Масло 5W-40" }]);
  });

  it("остаток не 0 — «Удалить» неактивна и говорит почему", () => {
    render(wrap(<StockQuickSheet item={row(3)} orgToday="2026-10-29" onClose={() => {}} />));
    expect(screen.getByRole("button", { name: ru.delete })).toBeDisabled();
    expect(screen.getByText(ru.wsDeleteItemNeedZero)).toBeInTheDocument();
  });

  it("остаток 0 — подтверждение в шторке, потом удаление и закрытие", async () => {
    const onClose = vi.fn();
    render(wrap(<StockQuickSheet item={row(0)} orgToday="2026-10-29" onClose={onClose} />));
    fireEvent.click(screen.getByRole("button", { name: ru.delete }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Масло 5W-30");
    expect(deleteStockItem).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: ru.delete }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(deleteStockItem).toHaveBeenCalledWith("i1");
  });

  it("отказ сервера (остаток успел появиться) — словами, шторка остаётся", async () => {
    deleteStockItem.mockResolvedValueOnce({ ok: false, error: "wsErrItemNotEmpty" });
    const onClose = vi.fn();
    render(wrap(<StockQuickSheet item={row(0)} orgToday="2026-10-29" onClose={onClose} />));
    fireEvent.click(screen.getByRole("button", { name: ru.delete }));
    fireEvent.click(screen.getByRole("button", { name: ru.delete }));
    expect(await screen.findByText(ru.wsErrItemNotEmpty)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
