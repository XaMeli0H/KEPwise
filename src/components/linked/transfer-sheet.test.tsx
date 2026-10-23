import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import type { InventoryTransferPreview, VehicleTransferPreview } from "@/lib/linked/types";

const replace = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, refresh, push: () => {}, back: () => {} }) }));

const vehiclePreview = vi.fn<(...a: unknown[]) => Promise<VehicleTransferPreview>>();
const transferVehicle = vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => ({ targetId: "v2", isReturn: false, fleetNumber: "7" }));
const inventoryPreview = vi.fn<(...a: unknown[]) => Promise<InventoryTransferPreview>>();
const transferItem = vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => ({ targetId: "i2", isReturn: false, inventoryNumber: "B-12", qrCode: "QQ" }));
vi.mock("@/lib/actions/company-transfers", () => ({
  vehicleTransferPreview: (...a: unknown[]) => vehiclePreview(...a),
  transferVehicleToCompany: (...a: unknown[]) => transferVehicle(...a),
  inventoryTransferPreview: (...a: unknown[]) => inventoryPreview(...a),
  transferInventoryItemToCompany: (...a: unknown[]) => transferItem(...a),
}));
const transferOptions = vi.fn(async (orgId: string) => ({
  places: orgId === "org-b" ? [{ id: "pl1", name: "Büro 1" }] : [],
  stockItems: [{ id: "st1", name: "Papier A4", inventoryNumber: "B-3" }],
}));
vi.mock("@/lib/actions/company-transfer-options", () => ({
  inventoryTransferOptions: (orgId: string) => transferOptions(orgId),
}));
const switchCompany = vi.fn<(...a: unknown[]) => Promise<void>>(async () => {});
vi.mock("@/lib/actions/depots", () => ({ switchCompany: (...a: unknown[]) => switchCompany(...a) }));

const { TransferSheet } = await import("./transfer-sheet");
const ru = messagesFor("ru");

const TARGET = { orgId: "org-b", companyId: "org-b", companyName: "Beta GmbH", locationName: "", isHead: true };

function basePreview(): VehicleTransferPreview {
  return {
    goes: {
      plate_number: "KW-BL 21", vin: null, make: "Ford", model: "Transit", year: 2021, odometer: 120000,
      documents: [{ doc_type: "tuv_hu", expires_on: "2027-03-01", has_file: true }],
      service_points: 2, fire_extinguisher_due: null, damage_marks: 1,
    },
    stays: {
      fuel_entries: 14, repairs: 0, inspections: 3, damage_reports: 0, handovers: 2, accidents: 0, fines: 0,
      insurance_policies: 0, documents_staying: 1, tasks: 0,
    },
    changes: {
      fleet_number_before: "12", fleet_number_after: null, tour_cleared: true, day_marks_removed: [],
      service_points_unmatched: null, tracker_stays: true, marks_left_open: null,
    },
    blockers: [], is_return: false, target_org: "org-b", target_vehicle_id: null, documents_to_copy: [],
  };
}

function vehicleSheet() {
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <TransferSheet kind="vehicle" id="v1" name="KW-BL 21" fromName="Alpha GmbH" targets={[TARGET]} basePath="/fleet/v1" listPath="/fleet" />
    </I18nProvider>,
  );
}

const submitBtn = () => screen.getByRole("button", { name: "Передать" }) as HTMLButtonElement;

beforeEach(() => {
  vehiclePreview.mockResolvedValue(basePreview());
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("TransferSheet — машина", () => {
  it("кнопка неактивна без галочки; галочка называет фирму; с ней передача уходит", async () => {
    vehicleSheet();
    // Превью пришло: раздел «Передаётся вместе» на месте.
    expect(await screen.findByText("Передаётся вместе")).toBeTruthy();
    expect(submitBtn().disabled).toBe(true);
    const box = screen.getByRole("checkbox");
    expect(box.closest("label")?.textContent).toContain("Beta GmbH");
    expect(box.closest("label")?.textContent).toContain("Я понимаю, что передаю эти данные в фирму");
    fireEvent.click(box);
    expect(submitBtn().disabled).toBe(false);
    fireEvent.click(submitBtn());
    await waitFor(() => expect(transferVehicle).toHaveBeenCalledWith("v1", "org-b", true));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/fleet"));
  });

  it("показывает «Останется у фирмы А» со счётчиками и «Что изменится»", async () => {
    vehicleSheet();
    expect(await screen.findByText("Останется у фирмы «Alpha GmbH»")).toBeTruthy();
    expect(screen.getByText("Заправки: 14")).toBeTruthy();
    // Нули не показываем.
    expect(screen.queryByText(/Ремонты:/)).toBeNull();
    expect(screen.getByText(/Тур машины снимается/)).toBeTruthy();
    expect(screen.getByText(/Трекер остаётся в KEPgeo/)).toBeTruthy();
  });

  it("перенумерацию парка людям не называем (23.10): ни «1 → 1», ни «остаётся прежним»", async () => {
    vehiclePreview.mockResolvedValue({
      ...basePreview(),
      changes: { ...basePreview().changes, fleet_number_before: "1", fleet_number_after: "5" },
    });
    vehicleSheet();
    expect(await screen.findByText(/Я понимаю, что передаю/)).toBeTruthy();
    expect(screen.queryByText(/Номер в парке/)).toBeNull();
    expect(screen.queryByText(/1 → 5/)).toBeNull();
  });

  it("при отказах — текст «что сделать», кнопка закрыта даже с галочкой", async () => {
    vehiclePreview.mockResolvedValue({ ...basePreview(), blockers: ["handed_out", "plate_taken:KW-BL 21"] });
    vehicleSheet();
    expect(await screen.findByText("Почему нельзя")).toBeTruthy();
    expect(screen.getByText(/Сначала оформи возврат машины от водителя/)).toBeTruthy();
    expect(screen.getByText(/госномером KW-BL 21/)).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(submitBtn().disabled).toBe(true);
  });

  it("возврат: говорит, что прежняя карточка оживёт, и называет открытые отметки", async () => {
    vehiclePreview.mockResolvedValue({
      ...basePreview(),
      is_return: true,
      target_vehicle_id: "v0",
      changes: { ...basePreview().changes, fleet_number_after: "5", tour_cleared: false, marks_left_open: 2 },
    });
    vehicleSheet();
    expect(await screen.findByText(/прежняя карточка машины оживёт/)).toBeTruthy();
    // Номер парка людям не показываем (23.10) — и при возврате о нём ни слова.
    expect(screen.queryByText(/Номер в парке/)).toBeNull();
    expect(screen.getByText(/снова открыты: 2/)).toBeTruthy();
    // Тур и отметки дней не обещаем.
    expect(screen.queryByText(/восстанов/i)).toBeNull();
  });

  it("неподписанный акт: дата словами языка и ссылка в «Повреждения» этой машины", async () => {
    vehiclePreview.mockResolvedValue({ ...basePreview(), blockers: ["unsigned_damage:2026-09-30"] });
    vehicleSheet();
    expect(await screen.findByText(/неподписанный акт повреждений от 30\.09\.2026/)).toBeTruthy();
    const link = screen.getByRole("link", { name: "Открыть «Повреждения»" });
    expect(link.getAttribute("href")).toBe("/fleet/v1/damage");
  });

  it("отказ действия с пропавшим файлом называет документ, а не код", async () => {
    transferVehicle.mockRejectedValueOnce(Object.assign(new Error("x"), { digest: "lnkErr_source_file_missing:warranty" }));
    vehicleSheet();
    await screen.findByText("Передаётся вместе");
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(submitBtn());
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Werksgarantie");
    expect(alert.textContent).not.toContain("warranty");
  });
});

describe("TransferSheet — вещь", () => {
  const stockPreview = (over: Partial<InventoryTransferPreview> = {}): InventoryTransferPreview => ({
    kind: "stock",
    goes: {
      name: "Papier A4", inventory_number: "A-7", category: "office", manufacturer: null, model: null, serial_number: null,
      condition: null, unit: "ream", quantity: 10, purchased_on: null, unit_cost_net: null, warranty_until: null,
      has_photo: false, has_receipt: false,
    },
    stays: { events: 4 },
    changes: {
      inventory_number_before: "A-7", inventory_number_after: null, new_qr: null, place_after: null,
      quantity_after_source: 6, quantity_after_target: 4,
    },
    blockers: [], is_return: false, target_org: "org-b", target_item_id: null, target_place_id: null, files_to_copy: [],
    ...over,
  });

  function stockSheet() {
    return render(
      <I18nProvider locale="ru" messages={ru}>
        <TransferSheet
          kind="inventory_item" id="i1" name="A-7 · Papier A4" fromName="Alpha GmbH" targets={[TARGET]}
          basePath="/inventory/i1" listPath="/inventory" item={{ kind: "stock", unit: "ream", quantity: 10 }}
        />
      </I18nProvider>,
    );
  }

  it("количество и место: место обязательно, количество уходит числом", async () => {
    inventoryPreview.mockResolvedValue(stockPreview({ blockers: ["place_required"] }));
    stockSheet();
    fireEvent.change(await screen.findByLabelText("Сколько передать"), { target: { value: "4" } });
    // Пока место не выбрано, «выбери место» — подсказка у поля, а не красный упрёк.
    await screen.findByText(/Количество: у тебя останется/);
    expect(screen.queryByText("Почему нельзя")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(submitBtn().disabled).toBe(true);

    inventoryPreview.mockResolvedValue(stockPreview());
    fireEvent.change(await screen.findByLabelText("Место у получателя"), { target: { value: "pl1" } });
    await waitFor(() => expect(submitBtn().disabled).toBe(false));
    fireEvent.click(submitBtn());
    await waitFor(() => expect(transferItem).toHaveBeenCalledWith("i1", "org-b", "pl1", 4, null, true));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/inventory"));
  });

  it("остаток вещи скрыт слепым счётом — строки «у тебя останется» нет", async () => {
    inventoryPreview.mockResolvedValue(stockPreview());
    render(
      <I18nProvider locale="ru" messages={ru}>
        <TransferSheet
          kind="inventory_item" id="i1" name="A-7 · Papier A4" fromName="Alpha GmbH" targets={[TARGET]}
          basePath="/inventory/i1" listPath="/inventory" item={{ kind: "stock", unit: "ream", quantity: null }}
        />
      </I18nProvider>,
    );
    fireEvent.change(await screen.findByLabelText("Сколько передать"), { target: { value: "4" } });
    await screen.findByText("Передаётся вместе");
    expect(screen.queryByText(/у тебя останется/)).toBeNull();
  });

  it("получатель вещи — фирма: в списке только название фирмы, без «Основная» и локации", async () => {
    inventoryPreview.mockResolvedValue(stockPreview());
    render(
      <I18nProvider locale="ru" messages={ru}>
        <TransferSheet
          kind="inventory_item" id="i1" name="A-7 · Papier A4" fromName="Alpha GmbH"
          targets={[TARGET, { ...TARGET, orgId: "org-c", companyId: "org-c", companyName: "Gamma GmbH" }]}
          basePath="/inventory/i1" listPath="/inventory" item={{ kind: "stock", unit: "ream", quantity: 10 }}
        />
      </I18nProvider>,
    );
    const select = screen.getByLabelText("Куда передать") as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(["Выбери фирму", "Beta GmbH", "Gamma GmbH"]);
  });

  it("место получателя без правки — причина словами, кнопка закрыта", async () => {
    inventoryPreview.mockResolvedValue(stockPreview({ kind: "piece", blockers: ["place_no_right"] }));
    render(
      <I18nProvider locale="ru" messages={ru}>
        <TransferSheet
          kind="inventory_item" id="i1" name="A-7 · Laptop" fromName="Alpha GmbH" targets={[TARGET]}
          basePath="/inventory/i1" listPath="/inventory" item={{ kind: "piece", unit: "pcs", quantity: null }}
        />
      </I18nProvider>,
    );
    fireEvent.change(await screen.findByLabelText("Место у получателя"), { target: { value: "pl1" } });
    expect(await screen.findByText(/ты не состоишь в его локации/)).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(submitBtn().disabled).toBe(true);
  });

  it("возврат, прежнее место в архиве или без правки: место выбирают из мест фирмы-получателя", async () => {
    const piece = (over: Partial<InventoryTransferPreview>) =>
      stockPreview({
        kind: "piece",
        is_return: true,
        target_org: "org-b",
        target_item_id: "i0",
        changes: { ...stockPreview().changes, new_qr: false, quantity_after_source: null, quantity_after_target: null },
        ...over,
      });
    inventoryPreview.mockResolvedValue(piece({ blockers: ["place_required"] }));
    render(
      <I18nProvider locale="ru" messages={ru}>
        <TransferSheet
          kind="inventory_item" id="i1" name="A-7 · Laptop" fromName="Alpha GmbH" targets={[TARGET]}
          basePath="/inventory/i1" listPath="/inventory" item={{ kind: "piece", unit: "pcs", quantity: null }}
        />
      </I18nProvider>,
    );
    expect(await screen.findByText(/Прежнее место вещи в архиве или тебе недоступно/)).toBeTruthy();
    // Вещь — на головной получателя (243): места — той же фирмы, что выбрана в списке.
    await waitFor(() => expect(transferOptions).toHaveBeenCalledWith("org-b"));
    expect(transferOptions).not.toHaveBeenCalledWith("org-b2");
    const select = (await screen.findByLabelText("Место у получателя")) as HTMLSelectElement;
    await waitFor(() => expect(select.querySelector('option[value="pl1"]')).toBeTruthy());
    fireEvent.click(screen.getByRole("checkbox"));
    expect(submitBtn().disabled).toBe(true);

    inventoryPreview.mockResolvedValue(piece({ blockers: [], changes: { ...piece({}).changes, place_after: "Beta GmbH · Büro 1" } }));
    fireEvent.change(select, { target: { value: "pl1" } });
    await waitFor(() => expect(inventoryPreview).toHaveBeenLastCalledWith("i1", "org-b", "pl1", null, null));
    await waitFor(() => expect(submitBtn().disabled).toBe(false));
    fireEvent.click(submitBtn());
    await waitFor(() => expect(transferItem).toHaveBeenCalledWith("i1", "org-b", "pl1", null, null, true));
  });

  it("возврат в живое прежнее место: поля места нет, место не передаётся", async () => {
    inventoryPreview.mockResolvedValue(
      stockPreview({
        kind: "piece", is_return: true, target_org: "org-b", target_item_id: "i0",
        changes: { ...stockPreview().changes, new_qr: false, place_after: "Büro 1", quantity_after_source: null, quantity_after_target: null },
      }),
    );
    render(
      <I18nProvider locale="ru" messages={ru}>
        <TransferSheet
          kind="inventory_item" id="i1" name="A-7 · Laptop" fromName="Alpha GmbH" targets={[TARGET]}
          basePath="/inventory/i1" listPath="/inventory" item={{ kind: "piece", unit: "pcs", quantity: null }}
        />
      </I18nProvider>,
    );
    expect(await screen.findByText(/прежняя карточка вещи оживёт/)).toBeTruthy();
    expect(screen.queryByLabelText("Место у получателя")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox"));
    await waitFor(() => expect(submitBtn().disabled).toBe(false));
    fireEvent.click(submitBtn());
    await waitFor(() => expect(transferItem).toHaveBeenCalledWith("i1", "org-b", null, null, null, true));
  });

  it("штучная вещь: после успеха предлагает напечатать наклейку у получателя", async () => {
    inventoryPreview.mockResolvedValue(
      stockPreview({ kind: "piece", changes: { ...stockPreview().changes, new_qr: true, quantity_after_source: null, quantity_after_target: null } }),
    );
    render(
      <I18nProvider locale="ru" messages={ru}>
        <TransferSheet
          kind="inventory_item" id="i1" name="A-7 · Laptop" fromName="Alpha GmbH" targets={[TARGET]}
          basePath="/inventory/i1" listPath="/inventory" item={{ kind: "piece", unit: "pcs", quantity: null }}
        />
      </I18nProvider>,
    );
    fireEvent.change(await screen.findByLabelText("Место у получателя"), { target: { value: "pl1" } });
    await screen.findByText(/Новый QR-код/);
    fireEvent.click(screen.getByRole("checkbox"));
    await waitFor(() => expect(submitBtn().disabled).toBe(false));
    fireEvent.click(submitBtn());
    expect(await screen.findByText(/Инвентарный номер там: B-12/)).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Напечатать наклейку" }));
    await waitFor(() => expect(switchCompany).toHaveBeenCalledWith("org-b", "/inventory/labels"));
  });
});
