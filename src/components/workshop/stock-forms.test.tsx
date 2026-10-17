// Склад на фирме (Task 10): форма позиции шлёт модели с годами, свободное списание
// требует причину и не предлагает машину — на машину запчасть уходит внутри ремонта.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import type { CompatibleModel } from "@/types/database";

const addStockItem = vi.fn<(input: unknown) => Promise<{ ok: boolean }>>(async () => ({ ok: true }));
const updateStockItem = vi.fn<(id: string, input: unknown) => Promise<{ ok: boolean }>>(async () => ({ ok: true }));
const addMovement = vi.fn<(input: unknown) => Promise<{ ok: boolean }>>(async () => ({ ok: true }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
}));
vi.mock("@/lib/actions/workshop", () => ({
  addStockItem: (i: unknown) => addStockItem(i),
  updateStockItem: (id: string, i: unknown) => updateStockItem(id, i),
  addMovement: (i: unknown) => addMovement(i),
}));

const { StockItemForm } = await import("./stock-item-form");
const { MovementForm } = await import("./movement-form");
const { StockQuickSheet } = await import("./stock-quick-sheet");
const ru = messagesFor("ru");

const transit: CompatibleModel = { make: "Ford", model: "Transit", make_key: "ford", model_key: "transit" };

const wrap = (node: React.ReactNode) => (
  <I18nProvider locale="ru" messages={ru}>
    {node}
  </I18nProvider>
);

beforeEach(() => {
  addStockItem.mockClear();
  updateStockItem.mockClear();
  addMovement.mockClear();
});
afterEach(cleanup);

describe("StockItemForm — совместимость", () => {
  it("отправляет отмеченную модель без годов: полей «С года / По год» в форме нет", async () => {
    render(wrap(<StockItemForm models={[transit]} />));
    fireEvent.change(screen.getByLabelText(ru.wsItemName), { target: { value: "Фильтр" } });
    fireEvent.click(screen.getByRole("button", { name: "Ford Transit" }));
    expect(screen.queryByLabelText(ru.wsYearFrom)).toBeNull();
    expect(screen.queryByLabelText(ru.wsYearTo)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    await waitFor(() => expect(addStockItem).toHaveBeenCalled());
    const input = addStockItem.mock.calls[0][0] as { compatibleModels: Record<string, unknown>[] };
    expect(input.compatibleModels).toEqual([{ make: "Ford", model: "Transit" }]);
  });

  it("модель позиции, которой уже нет в парке, остаётся выбранной при правке, и записанные годы не теряются", async () => {
    const item = {
      id: "i1",
      name: "Ремень",
      category: "consumables",
      unit: "pcs",
      part_number: "",
      min_quantity: 0,
      note: "",
      compatible_models: [{ make: "Opel", model: "Movano", make_key: "opel", model_key: "movano", year_to: 2021 }],
    } as never;
    render(wrap(<StockItemForm models={[transit]} item={item} />));
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    await waitFor(() => expect(updateStockItem).toHaveBeenCalled());
    const input = updateStockItem.mock.calls[0][1] as { compatibleModels: unknown[]; category: string };
    expect(input.compatibleModels).toEqual([{ make: "Opel", model: "Movano", year_to: 2021 }]);
    // Снятая «Расходники» (263) показывается и сохраняется как «Прочее».
    expect(input.category).toBe("other");
  });
});

describe("StockItemForm — категории и артикул по умолчанию (16.10)", () => {
  const next = { tires: "REI-0004", brakes: "BRE-0001", other: "SON-0012", electrical: "ELK-0001" };
  const category = () => screen.getByLabelText(ru.wsCategory) as HTMLSelectElement;
  const part = () => screen.getByLabelText(ru.partNumber) as HTMLInputElement;

  it("восемь категорий в порядке владельца, «Расходники» нет", () => {
    render(wrap(<StockItemForm models={[]} nextPartNumbers={next} />));
    expect([...category().options].map((o) => o.textContent)).toEqual([
      "Шины",
      "Колодки и тормоза",
      "Масла и жидкости",
      "Фильтры",
      "Ходовая часть",
      "Двигатель",
      "Электрика",
      "Прочее",
    ]);
  });

  it("новая позиция: номер категории подставлен и меняется вместе с ней", () => {
    render(wrap(<StockItemForm models={[]} nextPartNumbers={next} />));
    expect(category().value).toBe("other");
    expect(part().value).toBe("SON-0012");
    fireEvent.change(category(), { target: { value: "tires" } });
    expect(part().value).toBe("REI-0004");
  });

  it("свой номер поставщика смена категории не трогает", () => {
    render(wrap(<StockItemForm models={[]} nextPartNumbers={next} />));
    fireEvent.change(part(), { target: { value: "0 986 494 123" } });
    fireEvent.change(category(), { target: { value: "brakes" } });
    expect(part().value).toBe("0 986 494 123");
  });

  it("подставленный номер уходит в сохранение", async () => {
    render(wrap(<StockItemForm models={[]} nextPartNumbers={next} />));
    fireEvent.change(screen.getByLabelText(ru.wsItemName), { target: { value: "Лампа H7" } });
    fireEvent.change(category(), { target: { value: "electrical" } });
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    await waitFor(() => expect(addStockItem).toHaveBeenCalled());
    expect(addStockItem.mock.calls[0][0]).toMatchObject({ category: "electrical", partNumber: "ELK-0001" });
  });

  it("правка позиции артикул не перенумеровывает", () => {
    const item = {
      id: "i1", name: "Шина", category: "tires", unit: "pcs", part_number: "",
      min_quantity: 0, note: "", compatible_models: [],
    } as never;
    render(wrap(<StockItemForm models={[]} item={item} nextPartNumbers={next} />));
    expect(part().value).toBe("");
    fireEvent.change(category(), { target: { value: "brakes" } });
    expect(part().value).toBe("");
  });
});

describe("MovementForm — списание без ремонта", () => {
  const openWriteOff = () => fireEvent.click(screen.getByRole("button", { name: ru.wsWriteOffTitle }));

  it("у списания нет поля «машина», причина обязательна", async () => {
    render(wrap(<MovementForm itemId="i1" unit="pcs" orgToday="2026-10-11" />));
    openWriteOff();
    expect(screen.queryByText(ru.wsMoveVehicle)).toBeNull();
    fireEvent.change(screen.getByLabelText(ru.wsMoveQuantity), { target: { value: "2" } });
    fireEvent.submit(screen.getByRole("button", { name: ru.save }).closest("form")!);
    expect(await screen.findByText(ru.wsErrReasonRequired)).toBeInTheDocument();
    expect(addMovement).not.toHaveBeenCalled();
  });

  it("с причиной уходит расход без машины", async () => {
    render(wrap(<MovementForm itemId="i1" unit="pcs" orgToday="2026-10-11" />));
    openWriteOff();
    fireEvent.change(screen.getByLabelText(ru.wsMoveQuantity), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText(ru.wsWriteOffReason), { target: { value: "разлили" } });
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    await waitFor(() => expect(addMovement).toHaveBeenCalled());
    const input = addMovement.mock.calls[0][0] as Record<string, unknown>;
    expect(input).toMatchObject({ itemId: "i1", kind: "out", quantity: 2, reason: "разлили" });
    expect("vehicleId" in input).toBe(false);
  });

  it("количество 0 — сообщение, а не тихий возврат", async () => {
    render(wrap(<MovementForm itemId="i1" unit="pcs" orgToday="2026-10-11" />));
    fireEvent.change(screen.getByLabelText(ru.wsMoveQuantity), { target: { value: "0" } });
    fireEvent.submit(screen.getByRole("button", { name: ru.save }).closest("form")!);
    expect(await screen.findByText(ru.wsErrQuantity)).toBeInTheDocument();
    expect(addMovement).not.toHaveBeenCalled();
  });

  it("дата по умолчанию — «сегодня» организации, даже если часы устройства ушли вперёд", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-12T00:30:00"));
    try {
      render(wrap(<MovementForm itemId="i1" unit="pcs" orgToday="2026-10-11" />));
      const date = screen.getByLabelText(ru.repairDate).parentElement!.querySelector('input[type="date"]') as HTMLInputElement;
      expect(date.value).toBe("2026-10-11");
      expect(date.max).toBe("2026-10-11");
    } finally {
      vi.useRealTimers();
    }
  });

  it("дата позже сегодняшней отвергается с причиной", async () => {
    render(wrap(<MovementForm itemId="i1" unit="pcs" orgToday="2026-10-11" />));
    fireEvent.change(screen.getByLabelText(ru.wsMoveQuantity), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText(ru.repairDate), { target: { value: "2026-10-12" } });
    fireEvent.submit(screen.getByRole("button", { name: ru.save }).closest("form")!);
    expect(await screen.findByText(/2026-10-11/)).toBeInTheDocument();
    expect(addMovement).not.toHaveBeenCalled();
  });

  it("приход причину не требует", async () => {
    render(wrap(<MovementForm itemId="i1" unit="pcs" orgToday="2026-10-11" />));
    fireEvent.change(screen.getByLabelText(ru.wsMoveQuantity), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    await waitFor(() => expect(addMovement).toHaveBeenCalled());
    expect(addMovement.mock.calls[0][0]).toMatchObject({ kind: "in", quantity: 5 });
  });
});

describe("количество на складе — как в ремонте: литры до сотых, штуки целые", () => {
  it("литры: шаг 0,01, остаток 0,3 л списывается ровно", async () => {
    render(wrap(<MovementForm itemId="i1" unit="liter" orgToday="2026-10-11" />));
    fireEvent.click(screen.getByRole("button", { name: ru.wsWriteOffTitle }));
    const qty = screen.getByLabelText(ru.wsMoveQuantity) as HTMLInputElement;
    expect(qty.step).toBe("0.01");
    fireEvent.change(qty, { target: { value: "0.3" } });
    fireEvent.change(screen.getByLabelText(ru.wsWriteOffReason), { target: { value: "пересчёт" } });
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    await waitFor(() => expect(addMovement).toHaveBeenCalled());
    expect(addMovement.mock.calls[0][0]).toMatchObject({ kind: "out", quantity: 0.3 });
  });

  it("штуки: шаг 1, полштуки отвергаются с причиной", async () => {
    render(wrap(<MovementForm itemId="i1" unit="pcs" orgToday="2026-10-11" />));
    const qty = screen.getByLabelText(ru.wsMoveQuantity) as HTMLInputElement;
    expect(qty.step).toBe("1");
    fireEvent.change(qty, { target: { value: "0.5" } });
    fireEvent.submit(screen.getByRole("button", { name: ru.save }).closest("form")!);
    expect(await screen.findByText(ru.repairQtyWhole)).toBeInTheDocument();
    expect(addMovement).not.toHaveBeenCalled();
  });

  const row = (unit: "liter" | "pcs", balance: number) =>
    ({
      id: "i1",
      name: "Масло 5W-30",
      category: "fluids",
      unit,
      part_number: "",
      min_quantity: 0,
      note: "",
      compatible_models: [],
      archived_at: null,
      balance,
      lastUnitPrice: null,
    }) as never;

  it("шторка: остаток −0,3 л печатается до сотых и исправляется приходом 0,3", async () => {
    render(wrap(<StockQuickSheet item={row("liter", -0.3)} orgToday="2026-10-11" onClose={() => {}} />));
    expect(document.body.textContent).toContain("-0,3");
    fireEvent.click(screen.getAllByRole("button", { name: ru.wsAddStock })[0]);
    const qty = screen.getByLabelText(ru.wsMoveQuantity) as HTMLInputElement;
    expect(qty.step).toBe("0.01");
    fireEvent.change(qty, { target: { value: "0.3" } });
    fireEvent.submit(qty.closest("form")!);
    await waitFor(() => expect(addMovement).toHaveBeenCalled());
    expect(addMovement.mock.calls[0][0]).toMatchObject({ kind: "in", quantity: 0.3 });
  });

  it("шторка: полкомплекта не уходит", async () => {
    render(wrap(<StockQuickSheet item={row("pcs", 4)} orgToday="2026-10-11" onClose={() => {}} />));
    const qty = screen.getByLabelText(ru.wsMoveQuantity) as HTMLInputElement;
    expect(qty.step).toBe("1");
    fireEvent.change(qty, { target: { value: "1.5" } });
    fireEvent.change(screen.getByLabelText(ru.wsWriteOffReason), { target: { value: "потеряли" } });
    fireEvent.submit(qty.closest("form")!);
    expect(await screen.findByText(ru.repairQtyWhole)).toBeInTheDocument();
    expect(addMovement).not.toHaveBeenCalled();
  });
});
