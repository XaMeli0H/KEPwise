// Карточка ремонта (Task 8): кнопки этапа рисуются строго по repairActions; шторка склада
// предупреждает о минусе числами «на складе X, списываешь Y» до списания.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import { repairActions, type RepairKind, type RepairStage } from "@/lib/workshop/repair-stage";
import type { StockPartOption } from "@/lib/workshop/repair-ui";

const addStockPart = vi.fn<(input: unknown) => Promise<{ id: string }>>(async () => ({ id: "p1" }));
const setRepairStage = vi.fn<(input: unknown) => Promise<{ notReverted: unknown[] }>>(async () => ({ notReverted: [] }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
}));
vi.mock("@/lib/actions/repairs", () => ({
  addStockPart: (i: unknown) => addStockPart(i),
  setRepairStage: (i: unknown) => setRepairStage(i),
  updateRepair: vi.fn(),
  cancelRepair: vi.fn(),
  restoreRepair: vi.fn(),
  deleteRepair: vi.fn(),
}));

const { AddStockPartSheet } = await import("./add-stock-part-sheet");
const { RepairStageBar } = await import("./repair-stage-bar");
const ru = messagesFor("ru");

const wrap = (node: React.ReactNode) => (
  <I18nProvider locale="ru" messages={ru}>
    {node}
  </I18nProvider>
);

beforeEach(() => {
  addStockPart.mockClear();
  setRepairStage.mockClear();
});
afterEach(cleanup);

const oil: StockPartOption = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Масло 5W-30",
  partNumber: "",
  unit: "liter",
  category: "fluids",
  balance: 3,
  lastUnitPrice: null,
  nextLot: null,
  nextLotAfter: null,
  compatibleModels: [],
};

describe("AddStockPartSheet", () => {
  it("минус: предупреждение с числами и кнопка «Всё равно списать», запись только после нажатия", async () => {
    render(wrap(<AddStockPartSheet repairId="r1" items={[oil]} vehicle={null} onClose={() => {}} />));
    fireEvent.click(screen.getByRole("button", { name: /Масло 5W-30/ }));
    fireEvent.change(screen.getByLabelText(new RegExp(ru.wsMoveQuantity)), { target: { value: "5" } });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("На складе 3 ");
    expect(alert.textContent).toContain("списываешь 5 ");
    expect(addStockPart).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: ru.repairStockNegativeConfirm }));
    await waitFor(() => expect(addStockPart).toHaveBeenCalledTimes(1));
    expect(addStockPart.mock.calls[0][0]).toEqual({ repairId: "r1", itemId: oil.id, quantity: 5 });
  });

  it("в пределах остатка предупреждения нет; нет цены прихода — подсказка", () => {
    render(wrap(<AddStockPartSheet repairId="r1" items={[oil]} vehicle={null} onClose={() => {}} />));
    fireEvent.click(screen.getByRole("button", { name: /Масло 5W-30/ }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(ru.repairStockNoPrice)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: ru.repairStockBookOut })).toBeInTheDocument();
  });

  it("пустой склад: сообщение и ссылка на склад", () => {
    render(wrap(<AddStockPartSheet repairId="r1" items={[]} vehicle={null} onClose={() => {}} />));
    expect(screen.getByText(ru.repairStockEmpty)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: new RegExp(ru.repairStockOpen) })).toHaveAttribute("href", "/workshop/stock");
  });
});

const complete = { odometer: 1, orgToday: "2026-10-11", choices: [], planState: "no_plan" as const };
const basics = { description: "x", odometer: 1, cause: "breakdown" as const };

function bar(status: RepairStage, kind: RepairKind, opts: { liveParts: number; stockPartsEver: number; isMine?: boolean; edit?: boolean }) {
  const actions = repairActions(
    { status, kind, liveParts: opts.liveParts, stockPartsEver: opts.stockPartsEver, isMine: opts.isMine ?? false, vehicleArchived: false },
    { maintenanceEdit: opts.edit ?? true },
  );
  return wrap(
    <RepairStageBar
      repairId="r1"
      status={status}
      kind={kind}
      actions={actions}
      canEditNew={(opts.edit ?? true) && status === "new"}
      basics={basics}
      complete={complete}
    />,
  );
}

const has = (name: string | RegExp) => screen.queryByRole("button", { name }) !== null;

describe("RepairStageBar — кнопки по repairActions", () => {
  it("новый пустой: в работу, отмена, удалить; назад нет", () => {
    render(bar("new", "repair", { liveParts: 0, stockPartsEver: 0 }));
    expect(has(ru.repairStart)).toBe(true);
    expect(has(ru.repairCancelBtn)).toBe(true);
    expect(has(ru.delete)).toBe(true);
    expect(has(/Шаг назад/)).toBe(false);
  });

  it("в работе со складской запчастью: удалить нельзя, отменить можно, назад — «Новый»", () => {
    render(bar("in_progress", "repair", { liveParts: 1, stockPartsEver: 1 }));
    expect(has(ru.delete)).toBe(false);
    expect(has(ru.repairCancelBtn)).toBe(true);
    expect(has(ru.repairComplete)).toBe(true);
    expect(has(/Шаг назад: «Новый»/)).toBe(true);
  });

  it("завершённый закрыт: только шаг назад и пояснение; записанная работа — правка на месте и отмена", () => {
    const { unmount } = render(bar("done", "repair", { liveParts: 0, stockPartsEver: 0 }));
    expect(has(ru.repairEditDone)).toBe(false);
    expect(screen.queryByText(ru.repairDoneClosedHint)).not.toBeNull();
    expect(has(/Шаг назад: «В работе»/)).toBe(true);
    expect(has(ru.repairCancelBtn)).toBe(false);
    unmount();
    render(bar("done", "recorded", { liveParts: 0, stockPartsEver: 0 }));
    expect(has(ru.repairEditDone)).toBe(true);
    expect(screen.queryByText(ru.repairDoneClosedHint)).toBeNull();
    expect(has(/Шаг назад/)).toBe(false);
    expect(has(ru.repairCancelBtn)).toBe(true);
  });

  it("отменённый: «Вернуть из отмены» только для настоящего ремонта", () => {
    const { unmount } = render(bar("cancelled", "repair", { liveParts: 0, stockPartsEver: 1 }));
    expect(has(ru.repairRestore)).toBe(true);
    expect(has(ru.delete)).toBe(false);
    unmount();
    render(bar("cancelled", "recorded", { liveParts: 0, stockPartsEver: 0 }));
    expect(has(ru.repairRestore)).toBe(false);
  });

  it("без права мастерской кнопок нет; автор может убрать свою пустую заготовку", () => {
    const { unmount } = render(bar("new", "repair", { liveParts: 0, stockPartsEver: 0, edit: false }));
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    unmount();
    render(bar("new", "repair", { liveParts: 0, stockPartsEver: 0, edit: false, isMine: true }));
    expect(has(ru.delete)).toBe(true);
    expect(has(ru.repairStart)).toBe(false);
  });

  it("«Взять в работу» зовёт setRepairStage один раз при двойном клике", async () => {
    render(bar("new", "repair", { liveParts: 0, stockPartsEver: 0 }));
    const b = screen.getByRole("button", { name: ru.repairStart });
    fireEvent.click(b);
    fireEvent.click(b);
    await waitFor(() => expect(setRepairStage).toHaveBeenCalled());
    expect(setRepairStage).toHaveBeenCalledTimes(1);
    expect(setRepairStage.mock.calls[0][0]).toEqual({ id: "r1", stage: "in_progress" });
  });
});
