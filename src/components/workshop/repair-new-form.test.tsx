// Причина нового ремонта обязательна (решение владельца 16.10, миграция 263): форма не
// подставляет её молча — иначе каждый ремонт тихо становился бы «Ремонтом».
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";

const createRepair = vi.fn<(input: unknown) => Promise<{ id: string }>>(async () => ({ id: "r-new" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
}));
vi.mock("@/lib/actions/repairs", () => ({ createRepair: (i: unknown) => createRepair(i) }));

const { RepairNewForm } = await import("./repair-new-form");
const ru = messagesFor("ru");

const van = { vehicleId: "v1", plateNumber: "B-KP 12", make: "Ford", model: "Transit", year: 2021, currentOdometer: 84000 };

const wrap = (node: React.ReactNode) => (
  <I18nProvider locale="ru" messages={ru}>
    {node}
  </I18nProvider>
);

beforeEach(() => createRepair.mockClear());
afterEach(cleanup);

function fillBasics() {
  render(wrap(<RepairNewForm vehicles={[van]} vehicleId="v1" onDone={() => {}} />));
  fireEvent.change(screen.getByLabelText(ru.repairDescription), { target: { value: "Стучит подвеска" } });
}

describe("RepairNewForm — причина", () => {
  it("четыре причины в порядке владельца, по умолчанию не выбрана ни одна", () => {
    fillBasics();
    const select = screen.getByLabelText(ru.repairCause) as HTMLSelectElement;
    expect(select.value).toBe("");
    expect([...select.options].map((o) => o.textContent)).toEqual([
      ru.repairCausePick,
      "Ремонт",
      "Обслуживание",
      "Износ",
      "Авария",
    ]);
  });

  it("без выбора — понятное сообщение, ремонт не заводится", async () => {
    fillBasics();
    fireEvent.submit(screen.getByRole("button", { name: ru.repairCreate }).closest("form")!);
    expect(await screen.findByText(ru.repairPickCause)).toBeInTheDocument();
    expect(createRepair).not.toHaveBeenCalled();
  });

  it("выбранная причина уходит в действие как есть", async () => {
    fillBasics();
    fireEvent.change(screen.getByLabelText(ru.repairCause), { target: { value: "wear" } });
    fireEvent.submit(screen.getByRole("button", { name: ru.repairCreate }).closest("form")!);
    await waitFor(() => expect(createRepair).toHaveBeenCalled());
    expect(createRepair.mock.calls[0][0]).toMatchObject({ vehicleId: "v1", odometer: 84000, cause: "wear" });
  });
});
