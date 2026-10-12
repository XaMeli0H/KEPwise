// Формы оборудования: отказ сервера приходит и кодом в ответе, и брошенным ActionError
// (гард, дата из будущего, битый id). Брошенное без catch роняло экран в общую ошибку.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActionError } from "@/lib/actions/action-error";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";

const addEquipmentCheck = vi.fn<(input: unknown) => Promise<{ ok: boolean; error?: string }>>(async () => ({ ok: true }));
const setEquipmentStatus = vi.fn<(id: string, s: string) => Promise<{ ok: boolean; error?: string }>>(async () => ({ ok: true }));
const addEquipment = vi.fn<(input: unknown) => Promise<{ ok: boolean; error?: string }>>(async () => ({ ok: true }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
}));
vi.mock("@/lib/actions/workshop", () => ({
  addEquipmentCheck: (i: unknown) => addEquipmentCheck(i),
  setEquipmentStatus: (id: string, s: string) => setEquipmentStatus(id, s),
  addEquipment: (i: unknown) => addEquipment(i),
  updateEquipment: async () => ({ ok: true }),
}));

const { EquipmentCheckForm, RetireEquipmentButton } = await import("./equipment-check-form");
const { EquipmentForm } = await import("./equipment-form");
const ru = messagesFor("ru");

const wrap = (node: React.ReactNode) => (
  <I18nProvider locale="ru" messages={ru}>
    {node}
  </I18nProvider>
);

beforeEach(() => {
  addEquipmentCheck.mockClear();
  setEquipmentStatus.mockClear();
  addEquipment.mockClear();
});
afterEach(cleanup);

describe("EquipmentCheckForm — дата проверки", () => {
  const date = () => screen.getByLabelText(ru.repairDate).parentElement!.querySelector('input[type="date"]') as HTMLInputElement;

  it("по умолчанию — «сегодня» фирмы, позже него выбрать нельзя", () => {
    render(wrap(<EquipmentCheckForm equipmentId="e1" orgToday="2026-10-11" />));
    expect(date().value).toBe("2026-10-11");
    expect(date().max).toBe("2026-10-11");
  });

  it("дата из будущего — отказ с причиной, на сервер не уходит", async () => {
    render(wrap(<EquipmentCheckForm equipmentId="e1" orgToday="2026-10-11" />));
    fireEvent.change(date(), { target: { value: "2026-10-12" } });
    // Отправка мимо встроенной проверки `max` (её соблюдают не все клавиатуры и вставка).
    fireEvent.submit(date().form!);
    expect(await screen.findByText(ru.wsDateFuture.replace("{date}", "2026-10-11"))).toBeInTheDocument();
    expect(addEquipmentCheck).not.toHaveBeenCalled();
  });

  it("сервер бросил date_in_future — причина словами, а не падение экрана", async () => {
    addEquipmentCheck.mockRejectedValueOnce(new ActionError("date_in_future"));
    render(wrap(<EquipmentCheckForm equipmentId="e1" orgToday="2026-10-11" />));
    fireEvent.click(screen.getByRole("button", { name: ru.wsRecordCheck }));
    expect(await screen.findByText(ru.errDateInFuture)).toBeInTheDocument();
  });

  it("обычная проверка уходит с выбранной датой", async () => {
    render(wrap(<EquipmentCheckForm equipmentId="e1" orgToday="2026-10-11" />));
    fireEvent.change(date(), { target: { value: "2026-10-01" } });
    fireEvent.click(screen.getByRole("button", { name: ru.wsRecordCheck }));
    await waitFor(() => expect(addEquipmentCheck).toHaveBeenCalled());
    expect(addEquipmentCheck.mock.calls[0][0]).toMatchObject({ equipmentId: "e1", checkedOn: "2026-10-01", result: "passed" });
  });
});

describe("оборудование — брошенный отказ гарда", () => {
  it("«Списать»: отказ подписки показан словами", async () => {
    setEquipmentStatus.mockRejectedValueOnce(new ActionError("subscription_read_only"));
    const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(wrap(<RetireEquipmentButton equipmentId="e1" retired={false} />));
    fireEvent.click(screen.getByRole("button", { name: ru.wsRetire }));
    await waitFor(() => expect(alert).toHaveBeenCalled());
    expect(alert.mock.calls[0][0]).not.toBe(ru.error);
  });

  it("форма оборудования: отказ прав показан в форме", async () => {
    addEquipment.mockRejectedValueOnce(new ActionError("forbidden"));
    render(wrap(<EquipmentForm />));
    fireEvent.change(screen.getByLabelText(ru.wsItemName), { target: { value: "Домкрат" } });
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    await waitFor(() => expect(addEquipment).toHaveBeenCalled());
    expect(await screen.findByText(ru.errNoRightsHere)).toBeInTheDocument();
  });
});
