// «Добавить ремонт» с галочкой «Работа уже сделана» (решение владельца 17.10, вариант B):
// галочка только у того, кто вправе записать работу; с ней — форма уже сделанной работы
// (recordDoneWork, причина обязательна), без неё — обычный новый ремонт (createRepair).
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";

const createRepair = vi.fn<(input: unknown) => Promise<{ id: string }>>(async () => ({ id: "r-new" }));
const recordDoneWork = vi.fn<(input: unknown) => Promise<{ id: string }>>(async () => ({ id: "r-done" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
}));
vi.mock("@/lib/actions/repairs", () => ({
  createRepair: (i: unknown) => createRepair(i),
  recordDoneWork: (i: unknown) => recordDoneWork(i),
}));

const { RepairAddForm } = await import("./repair-add-form");
const ru = messagesFor("ru");

const van = { vehicleId: "v1", plateNumber: "B-KP 12", make: "Ford", model: "Transit", year: 2021, currentOdometer: 84000 };
const sprinter = { vehicleId: "v2", plateNumber: "B-KP 99", make: "Mercedes", model: "Sprinter", year: 2022, currentOdometer: 51000 };

const wrap = (node: React.ReactNode) => (
  <I18nProvider locale="ru" messages={ru}>
    {node}
  </I18nProvider>
);

const onDone = vi.fn();

function renderForm(props: { canRecordWork: boolean; vehicleId?: string; vehicles?: (typeof van)[] }) {
  return render(
    wrap(
      <RepairAddForm
        vehicleId={props.vehicleId}
        vehicles={props.vehicles ?? [van]}
        canRecordWork={props.canRecordWork}
        planItems={[]}
        points={[]}
        stock={[]}
        orgToday="2026-10-17"
        onDone={onDone}
      />,
    ),
  );
}

const toggle = () => screen.queryByRole("checkbox", { name: new RegExp(ru.repairAlreadyDone) });

beforeEach(() => {
  createRepair.mockClear();
  recordDoneWork.mockClear();
  onDone.mockClear();
});
afterEach(cleanup);

describe("RepairAddForm — галочка «Работа уже сделана»", () => {
  it("без права записать работу (только автопарк) — обычная форма, галочки нет", () => {
    renderForm({ canRecordWork: false, vehicleId: "v1" });
    expect(toggle()).toBeNull();
    expect(screen.getByRole("button", { name: ru.repairCreate })).toBeInTheDocument();
    expect(screen.queryByText(ru.repairAlreadyDoneHint)).toBeNull();
  });

  it("с правом: по умолчанию снята, форма — новый ремонт; пояснение под галочкой", () => {
    renderForm({ canRecordWork: true, vehicleId: "v1" });
    expect(toggle()).not.toBeChecked();
    expect(screen.getByText(ru.repairAlreadyDoneHint)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: ru.repairCreate })).toBeInTheDocument();
    expect(screen.queryByLabelText(ru.repairWorkDate)).toBeNull();
  });

  it("отметили — форма уже сделанной работы: дата, запчасти, кнопка «Записать»; заголовок общий «Добавить ремонт»", () => {
    renderForm({ canRecordWork: true, vehicleId: "v1" });
    fireEvent.click(toggle()!);
    expect(toggle()).toBeChecked();
    expect(screen.getByRole("heading", { name: ru.repairAdd })).toBeInTheDocument();
    expect(screen.getByLabelText(ru.repairWorkDate)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: ru.repairRecordedSubmit })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: ru.repairCreate })).toBeNull();
  });

  it("уже сделанная работа без причины не сохраняется — сообщение «выбери причину»", async () => {
    renderForm({ canRecordWork: true, vehicleId: "v1" });
    fireEvent.click(toggle()!);
    const select = screen.getByLabelText(ru.repairCause) as HTMLSelectElement;
    expect(select.value).toBe("");
    fireEvent.change(screen.getByLabelText(ru.repairDescription), { target: { value: "Ölwechsel" } });
    fireEvent.submit(screen.getByRole("button", { name: ru.repairRecordedSubmit }).closest("form")!);
    expect(await screen.findByText(ru.repairPickCause)).toBeInTheDocument();
    expect(recordDoneWork).not.toHaveBeenCalled();
  });

  it("с причиной и прошлой датой и пробегом ниже текущего — recordDoneWork, а не createRepair", async () => {
    renderForm({ canRecordWork: true, vehicleId: "v1" });
    fireEvent.click(toggle()!);
    fireEvent.change(screen.getByLabelText(ru.repairDescription), { target: { value: "Ölwechsel" } });
    fireEvent.change(screen.getByLabelText(ru.repairCause), { target: { value: "maintenance" } });
    fireEvent.change(screen.getByLabelText(`${ru.odometer} (km)`), { target: { value: "80000" } });
    const date = screen.getByLabelText(ru.repairWorkDate).parentElement!.querySelector('input[type="date"]') as HTMLInputElement;
    fireEvent.change(date, { target: { value: "2026-09-20" } });
    fireEvent.submit(screen.getByRole("button", { name: ru.repairRecordedSubmit }).closest("form")!);
    await waitFor(() => expect(recordDoneWork).toHaveBeenCalled());
    expect(recordDoneWork.mock.calls[0][0]).toMatchObject({
      vehicleId: "v1",
      cause: "maintenance",
      occurredOn: "2026-09-20",
      odometer: 80000,
    });
    expect(createRepair).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledWith("r-done");
  });

  it("выбранная машина сохраняется при переключении режима туда и обратно", () => {
    renderForm({ canRecordWork: true, vehicles: [van, sprinter] });
    fireEvent.focus(screen.getByPlaceholderText(ru.repairVehicleSearch));
    fireEvent.click(screen.getByRole("button", { name: /B-KP 99/ }));
    fireEvent.click(toggle()!);
    expect((screen.getByPlaceholderText(ru.repairVehicleSearch) as HTMLInputElement).value).toMatch(/B-KP 99/);
    fireEvent.click(toggle()!);
    expect((screen.getByPlaceholderText(ru.repairVehicleSearch) as HTMLInputElement).value).toMatch(/B-KP 99/);
  });
});
