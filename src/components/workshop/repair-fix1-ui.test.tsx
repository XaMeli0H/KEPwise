// Fix round 1 к карточке ремонта: запчасти (неизвестная цена, убрать, внести цену), строки формы
// «выполненная работа», отмена без причины, список notReverted, количества по единицам.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import { repairActions } from "@/lib/workshop/repair-stage";
import type { StockPartOption } from "@/lib/workshop/repair-ui";
import { takeNotReverted } from "@/lib/workshop/not-reverted-flash";

const removeRepairPart = vi.fn<(id: string) => Promise<undefined>>(async () => undefined);
const setPartPrice = vi.fn<(i: unknown) => Promise<undefined>>(async () => undefined);
const cancelRepair = vi.fn<(i: unknown) => Promise<{ notReverted: unknown[] }>>(async () => ({ notReverted: [] }));
const recordDoneWork = vi.fn<(i: unknown) => Promise<{ id: string }>>(async () => ({ id: "new1" }));
const addStockPart = vi.fn<(i: unknown) => Promise<{ id: string }>>(async () => ({ id: "p" }));
const deleteRepair = vi.fn();
const push = vi.fn();
const replace = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: (u: string) => push(u), replace: (u: string) => replace(u) }),
}));
vi.mock("@/lib/actions/repairs", () => ({
  removeRepairPart: (i: string) => removeRepairPart(i),
  setPartPrice: (i: unknown) => setPartPrice(i),
  cancelRepair: (i: unknown) => cancelRepair(i),
  recordDoneWork: (i: unknown) => recordDoneWork(i),
  addStockPart: (i: unknown) => addStockPart(i),
  addOneOffPart: vi.fn(),
  deleteRepair: (i: unknown) => deleteRepair(i),
  setRepairStage: vi.fn(),
  updateRepair: vi.fn(),
  restoreRepair: vi.fn(),
}));

const { RepairParts } = await import("./repair-parts");
const { RecordDoneForm } = await import("./record-done-form");
const { RepairCancelDialog } = await import("./repair-cancel-dialog");
const { AddStockPartSheet } = await import("./add-stock-part-sheet");
const { RepairStageBar } = await import("./repair-stage-bar");
const { RepairDeletedBanner } = await import("./repair-deleted-banner");
const ru = messagesFor("ru");

const wrap = (node: React.ReactNode) => (
  <I18nProvider locale="ru" messages={ru}>
    {node}
  </I18nProvider>
);

beforeEach(() => {
  for (const f of [removeRepairPart, setPartPrice, cancelRepair, recordDoneWork, addStockPart, deleteRepair, push, replace]) f.mockClear();
  takeNotReverted();
});
afterEach(cleanup);

const unknown = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Лампа",
  source: "stock" as const,
  supplier: "",
  quantity: 1,
  unit: "pcs" as const,
  unitPrice: 0,
  lineTotal: 0,
  priceKnown: false,
  removedAt: null,
  segments: [],
};
const known = { ...unknown, id: "22222222-2222-4222-8222-222222222222", name: "Масло", unit: "liter" as const, quantity: 4.3, unitPrice: 10, lineTotal: 43, priceKnown: true };

describe("RepairParts", () => {
  const view = () =>
    render(
      wrap(<RepairParts repairId="r1" stage="in_progress" parts={[unknown, known]} labor={0} canChange canRemove stock={[]} vehicle={null} />),
    );

  it("неизвестная цена: «цена неизвестна» вместо 0,00 €, в итогах пометка; количество без хвостовых нулей", () => {
    view();
    const row = screen.getByText("Лампа").closest("li") as HTMLElement;
    expect(within(row).getByText(ru.repairPartPriceUnknown)).toBeInTheDocument();
    expect(within(row).queryByText(/0,00/)).toBeNull();
    expect(screen.getByText("Сумма без 1 поз. с неизвестной ценой")).toBeInTheDocument();
    const oil = screen.getByText("Масло").closest("li") as HTMLElement;
    expect(oil.textContent).toContain("4,3 литр");
    expect(oil.textContent).toContain("43,00");
  });

  it("«Убрать» зовёт removeRepairPart", async () => {
    view();
    const row = screen.getByText("Масло").closest("li") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: ru.repairPartRemove }));
    await waitFor(() => expect(removeRepairPart).toHaveBeenCalledWith(known.id));
  });

  it("«Внести цену» зовёт setPartPrice", async () => {
    view();
    fireEvent.click(screen.getByRole("button", { name: ru.repairPartSetPrice }));
    fireEvent.change(screen.getByLabelText(ru.wsUnitPrice), { target: { value: "12.5" } });
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    await waitFor(() => expect(setPartPrice).toHaveBeenCalledWith({ id: unknown.id, unitPrice: 12.5 }));
  });

  it("«Новый» ремонт с запчастями не тупик: добавить нельзя, а «Убрать» и «Внести цену» есть", async () => {
    const a = repairActions(
      { status: "new", kind: "repair", liveParts: 2, stockPartsEver: 1, isMine: false, vehicleArchived: false },
      { maintenanceEdit: true },
    );
    render(
      wrap(
        <RepairParts
          repairId="r1"
          stage="new"
          parts={[unknown, known]}
          labor={0}
          canChange={a.addParts}
          canRemove={a.removeParts}
          stock={[]}
          vehicle={null}
        />,
      ),
    );
    expect(screen.queryByRole("button", { name: ru.repairPartAddStock })).toBeNull();
    expect(screen.queryByRole("button", { name: ru.repairPartAddOneOff })).toBeNull();
    expect(screen.getByRole("button", { name: ru.repairPartSetPrice })).toBeInTheDocument();
    expect(screen.getByText(ru.repairPartsMistake)).toBeInTheDocument();
    const row = screen.getByText("Масло").closest("li") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: ru.repairPartRemove }));
    await waitFor(() => expect(removeRepairPart).toHaveBeenCalledWith(known.id));
  });

  it("отменённый ремонт: ни «Убрать», ни «Внести цену»", () => {
    const a = repairActions(
      { status: "cancelled", kind: "repair", liveParts: 0, stockPartsEver: 1, isMine: false, vehicleArchived: false },
      { maintenanceEdit: true },
    );
    render(
      wrap(
        <RepairParts repairId="r1" stage="cancelled" parts={[unknown, known]} labor={0} canChange={a.addParts} canRemove={a.removeParts} stock={[]} vehicle={null} />,
      ),
    );
    expect(screen.queryByRole("button", { name: ru.repairPartRemove })).toBeNull();
    expect(screen.queryByRole("button", { name: ru.repairPartSetPrice })).toBeNull();
  });

  it("итог — сумма напечатанных строк: 2 × (0,5 × 0,99) = 1,00 €, как в списке и статистике", () => {
    const half = { ...known, quantity: 0.5, unitPrice: 0.99, lineTotal: 0.5 };
    render(
      wrap(
        <RepairParts repairId="r1" stage="done" parts={[half, { ...half, id: "55555555-5555-4555-8555-555555555555" }]} labor={0} canChange canRemove stock={[]} vehicle={null} />,
      ),
    );
    const totalRow = screen.getByText(ru.repairTotalLabel).parentElement as HTMLElement;
    expect(totalRow.textContent).toContain("1,00");
  });
});

const oil: StockPartOption = {
  id: "33333333-3333-4333-8333-333333333333",
  name: "Масло 5W-30",
  partNumber: "",
  unit: "liter",
  category: "fluids",
  balance: 10,
  lastUnitPrice: 5,
  nextLot: { unitPrice: 5, remaining: 10 },
  nextLotAfter: null,
  compatibleModels: [],
};
const lamp: StockPartOption = { ...oil, id: "44444444-4444-4444-8444-444444444444", name: "Лампа H7", unit: "pcs" };

describe("количества в шторке склада", () => {
  it("4,3 литра принимаются", async () => {
    render(wrap(<AddStockPartSheet repairId="r1" items={[oil]} vehicle={null} onClose={() => {}} />));
    fireEvent.click(screen.getByRole("button", { name: /Масло 5W-30/ }));
    fireEvent.change(screen.getByLabelText(new RegExp(ru.wsMoveQuantity)), { target: { value: "4.3" } });
    fireEvent.click(screen.getByRole("button", { name: ru.repairStockBookOut }));
    await waitFor(() => expect(addStockPart).toHaveBeenCalled());
    expect((addStockPart.mock.calls[0][0] as { quantity: number }).quantity).toBe(4.3);
  });

  it("0,5 штуки отклоняются сообщением", async () => {
    render(wrap(<AddStockPartSheet repairId="r1" items={[lamp]} vehicle={null} onClose={() => {}} />));
    fireEvent.click(screen.getByRole("button", { name: /Лампа H7/ }));
    fireEvent.change(screen.getByLabelText(new RegExp(ru.wsMoveQuantity)), { target: { value: "0.5" } });
    fireEvent.click(screen.getByRole("button", { name: ru.repairStockBookOut }));
    expect(await screen.findByText(ru.repairQtyWhole)).toBeInTheDocument();
    expect(addStockPart).not.toHaveBeenCalled();
  });
});

describe("RecordDoneForm", () => {
  const vehicle = { vehicleId: "55555555-5555-4555-8555-555555555555", plateNumber: "B-XX 1", make: "Ford", model: "Transit", year: 2020, currentOdometer: 1000 };
  const form = () =>
    render(wrap(<RecordDoneForm orgToday="2026-10-11" vehicles={[vehicle]} planItems={[]} points={[]} stock={[oil]} onDone={() => {}} />));
  const fillBase = () => {
    fireEvent.change(screen.getByLabelText(ru.repairDescription), { target: { value: "Лампа" } });
    // Причина обязательна (264) — без неё до строк запчастей проверка не доходит.
    fireEvent.change(screen.getByLabelText(ru.repairCause), { target: { value: "maintenance" } });
  };
  const submit = () => fireEvent.click(screen.getByRole("button", { name: ru.repairRecordedSubmit }));

  it("разовая запчасть без цены уходит без цены, с единицей; пустая строка игнорируется", async () => {
    form();
    fillBase();
    fireEvent.click(screen.getByRole("button", { name: ru.repairPartAddOneOff }));
    fireEvent.change(screen.getByLabelText(ru.partName), { target: { value: "Масло в бочке" } });
    fireEvent.change(screen.getByLabelText(ru.wsMoveQuantity), { target: { value: "2.5" } });
    fireEvent.change(screen.getByLabelText(ru.wsUnit), { target: { value: "liter" } });
    // вторая строка совсем пустая
    fireEvent.click(screen.getByRole("button", { name: ru.repairPartAddStock }));
    submit();
    await waitFor(() => expect(recordDoneWork).toHaveBeenCalled());
    const arg = recordDoneWork.mock.calls[0][0] as { parts: Record<string, unknown>[]; vehicleId: string; cause: string };
    expect(arg.vehicleId).toBe(vehicle.vehicleId);
    expect(arg.cause).toBe("maintenance");
    expect(arg.parts).toEqual([
      { source: "one_off", name: "Масло в бочке", quantity: 2.5, unit: "liter", unitPrice: null, supplier: "" },
    ]);
  });

  it("складская строка без позиции — ошибка у строки, на сервер не уходит", async () => {
    form();
    fillBase();
    fireEvent.click(screen.getByRole("button", { name: ru.repairPartAddStock }));
    fireEvent.change(screen.getByLabelText(ru.wsMoveQuantity), { target: { value: "2" } });
    submit();
    const alerts = await screen.findAllByText(ru.repairRowNeedItem);
    expect(alerts.length).toBeGreaterThan(0);
    expect(recordDoneWork).not.toHaveBeenCalled();
  });

  it("разовая строка с количеством, но без названия — ошибка у строки", async () => {
    form();
    fillBase();
    fireEvent.click(screen.getByRole("button", { name: ru.repairPartAddOneOff }));
    fireEvent.change(screen.getByLabelText(ru.wsMoveQuantity), { target: { value: "1" } });
    submit();
    expect((await screen.findAllByText(ru.repairRowNeedName)).length).toBeGreaterThan(0);
    expect(recordDoneWork).not.toHaveBeenCalled();
  });

  it("позиция склада ищется по любой части названия и артикула и уходит на сервер", async () => {
    const pads: StockPartOption = { ...lamp, id: "66666666-6666-4666-8666-666666666666", name: "Bremsbelagsatz Vorderachse – febi", partNumber: "16955" };
    render(wrap(<RecordDoneForm orgToday="2026-10-11" vehicles={[vehicle]} planItems={[]} points={[]} stock={[oil, lamp, pads]} onDone={() => {}} />));
    fillBase();
    fireEvent.click(screen.getByRole("button", { name: ru.repairPartAddStock }));
    const search = screen.getByPlaceholderText(ru.repairStockSearch);
    // середина слова — находит; чужие позиции в списке не остаются
    fireEvent.change(search, { target: { value: "VORDER" } });
    expect(screen.queryByRole("button", { name: /Лампа H7/ })).toBeNull();
    fireEvent.change(search, { target: { value: "955" } });
    fireEvent.click(screen.getByRole("button", { name: /Bremsbelagsatz Vorderachse/ }));
    fireEvent.change(screen.getByLabelText(ru.wsMoveQuantity), { target: { value: "1" } });
    submit();
    await waitFor(() => expect(recordDoneWork).toHaveBeenCalled());
    const arg = recordDoneWork.mock.calls[0][0] as { parts: Record<string, unknown>[] };
    expect(arg.parts).toEqual([{ source: "stock", itemId: pads.id, quantity: 1 }]);
  });
});

describe("дата работы — по часам фирмы, а не устройства", () => {
  afterEach(() => vi.useRealTimers());
  const vehicle = { vehicleId: "55555555-5555-4555-8555-555555555555", plateNumber: "B-XX 1", make: "Ford", model: "Transit", year: 2020, currentOdometer: 1000 };

  it("по умолчанию orgToday, даже когда устройство уже в завтра; позже «сегодня» фирмы — отказ", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // 22:30 UTC 11.10: у фирмы в Лондоне ещё 11.10 (23:30), а устройство в Берлине уже в 12.10.
    vi.setSystemTime(new Date("2026-10-11T22:30:00Z"));
    render(wrap(<RecordDoneForm orgToday="2026-10-11" timezone="Europe/London" vehicles={[vehicle]} planItems={[]} points={[]} stock={[]} onDone={() => {}} />));
    const date = screen.getByLabelText(ru.repairWorkDate).parentElement!.querySelector('input[type="date"]') as HTMLInputElement;
    expect(date.value).toBe("2026-10-11");
    expect(date.max).toBe("2026-10-11");
    fireEvent.change(screen.getByLabelText(ru.repairDescription), { target: { value: "Лампа" } });
    fireEvent.change(date, { target: { value: "2026-10-12" } });
    fireEvent.click(screen.getByRole("button", { name: ru.repairRecordedSubmit }));
    expect(await screen.findByText(/позже сегодняшней \(2026-10-11/)).toBeInTheDocument();
    expect(recordDoneWork).not.toHaveBeenCalled();
  });

  it("форма открыта до полуночи, отправлена после — сегодняшняя дата принимается без перезагрузки", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // Сервер прислал 11.10, а по Берлину уже 00:30 12.10.
    vi.setSystemTime(new Date("2026-10-11T22:30:00Z"));
    render(wrap(<RecordDoneForm orgToday="2026-10-11" timezone="Europe/Berlin" vehicles={[vehicle]} planItems={[]} points={[]} stock={[]} onDone={() => {}} />));
    const date = screen.getByLabelText(ru.repairWorkDate).parentElement!.querySelector('input[type="date"]') as HTMLInputElement;
    fireEvent.change(screen.getByLabelText(ru.repairDescription), { target: { value: "Лампа" } });
    fireEvent.change(screen.getByLabelText(ru.repairCause), { target: { value: "maintenance" } });
    fireEvent.change(date, { target: { value: "2026-10-12" } });
    fireEvent.click(screen.getByRole("button", { name: ru.repairRecordedSubmit }));
    await waitFor(() => expect(recordDoneWork).toHaveBeenCalled());
    expect(recordDoneWork).toHaveBeenCalledWith(expect.objectContaining({ occurredOn: "2026-10-12" }));
  });

  it("дата раньше года выпуска машины — понятный отказ до сервера", async () => {
    render(wrap(<RecordDoneForm orgToday="2026-10-11" vehicles={[vehicle]} planItems={[]} points={[]} stock={[]} onDone={() => {}} />));
    const date = screen.getByLabelText(ru.repairWorkDate).parentElement!.querySelector('input[type="date"]') as HTMLInputElement;
    fireEvent.change(screen.getByLabelText(ru.repairDescription), { target: { value: "Лампа" } });
    fireEvent.change(screen.getByLabelText(ru.repairCause), { target: { value: "maintenance" } });
    fireEvent.change(date, { target: { value: "2006-10-11" } });
    fireEvent.click(screen.getByRole("button", { name: ru.repairRecordedSubmit }));
    expect(await screen.findByText(/раньше года выпуска машины \(2020\)/)).toBeInTheDocument();
    expect(recordDoneWork).not.toHaveBeenCalled();
  });
});

describe("RepairCancelDialog", () => {
  it("без причины отмены не бывает", () => {
    render(wrap(<RepairCancelDialog repairId="r1" kind="repair" onClose={() => {}} />));
    const btn = screen.getByRole("button", { name: ru.repairCancelConfirm });
    expect(btn).toBeDisabled();
    fireEvent.submit(btn.closest("form") as HTMLFormElement);
    expect(cancelRepair).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(ru.repairCancelReason), { target: { value: "ошиблись машиной" } });
    expect(btn).not.toBeDisabled();
  });

  it("записанной работе не обещают возврат из отмены — у неё свой текст", () => {
    render(wrap(<RepairCancelDialog repairId="r1" kind="recorded" onClose={() => {}} />));
    expect(screen.getByText(ru.repairCancelRecordedHint)).toBeInTheDocument();
    expect(screen.queryByText(ru.repairCancelHint)).toBeNull();
    cleanup();
    render(wrap(<RepairCancelDialog repairId="r1" kind="repair" onClose={() => {}} />));
    expect(screen.getByText(ru.repairCancelHint)).toBeInTheDocument();
  });
});

describe("RepairStageBar — отменённая записанная работа", () => {
  it("вернуть нельзя, но удалить можно: тупика нет", () => {
    const actions = repairActions(
      { status: "cancelled", kind: "recorded", liveParts: 0, stockPartsEver: 0, isMine: false, vehicleArchived: false },
      { maintenanceEdit: true },
    );
    render(
      wrap(
        <RepairStageBar
          repairId="r1"
          status="cancelled"
          kind="recorded"
          actions={actions}
          canEditNew={false}
          basics={{ description: "x", odometer: 1, cause: "breakdown" }}
          complete={{ odometer: 1, orgToday: "2026-10-11", choices: [], planState: "ok" }}
        />,
      ),
    );
    expect(screen.getByRole("button", { name: ru.delete })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: ru.repairRestore })).toBeNull();
  });
});

describe("удаление из карточки ремонта", () => {
  const recordedDone = () => {
    const actions = repairActions({ status: "done", kind: "recorded", liveParts: 0, stockPartsEver: 0, isMine: false, vehicleArchived: false }, { maintenanceEdit: true });
    return wrap(
      <RepairStageBar
        repairId="r1"
        status="done"
        kind="recorded"
        actions={actions}
        canEditNew={false}
        basics={{ description: "x", odometer: 1, cause: "breakdown" }}
        complete={{ odometer: 1, orgToday: "2026-10-11", choices: [], planState: "no_plan" }}
      />,
    );
  };
  const confirmDelete = async () => {
    fireEvent.click(screen.getByRole("button", { name: ru.delete }));
    const confirmBtns = await screen.findAllByRole("button", { name: ru.delete });
    fireEvent.click(confirmBtns[confirmBtns.length - 1]);
  };

  it("что не откатилось — уходит к списку: карточки удалённого ремонта больше нет", async () => {
    deleteRepair.mockResolvedValueOnce({
      notReverted: [
        { itemId: null, kind: "counter", title: "", why: "counter_changed" },
        { itemId: "i1", kind: "plan_item", title: "Ремень", why: "moved_by_other" },
      ],
    });
    render(recordedDone());
    await confirmDelete();
    // Уходим сразу и без записи в историю: «назад» не ведёт на удалённый ремонт.
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/workshop/repairs"));
    expect(push).not.toHaveBeenCalled();
    // В карточке список не рисуется — его показывает баннер списка ремонтов.
    expect(screen.queryByText(/Ремень/)).toBeNull();
    cleanup();
    render(wrap(<RepairDeletedBanner />));
    expect(await screen.findByText(ru.repairDeletedTitle)).toBeInTheDocument();
    expect(screen.getByText(/Ремень/)).toBeInTheDocument();
    expect(screen.getByText(/Общее ТО — /)).toBeInTheDocument();
    // Прочитано один раз: «Понятно» убирает баннер, новый показ его не возвращает.
    fireEvent.click(screen.getByRole("button", { name: ru.repairNotRevertedOk }));
    expect(screen.queryByText(ru.repairDeletedTitle)).toBeNull();
    cleanup();
    render(wrap(<RepairDeletedBanner />));
    expect(screen.queryByText(ru.repairDeletedTitle)).toBeNull();
  });

  it("всё откатилось — просто переход к списку, баннера нет", async () => {
    deleteRepair.mockResolvedValueOnce({ notReverted: [] });
    render(recordedDone());
    await confirmDelete();
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/workshop/repairs"));
    cleanup();
    const { container } = render(wrap(<RepairDeletedBanner />));
    expect(container.textContent).toBe("");
  });

  it("отказ базы — остаёмся в карточке с причиной, никуда не уходим", async () => {
    deleteRepair.mockRejectedValueOnce(new Error("repair_not_empty"));
    render(recordedDone());
    await confirmDelete();
    expect(await screen.findByText(ru.repairErrNotEmpty)).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });
});
