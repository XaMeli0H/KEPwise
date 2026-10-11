// Выбор машины в формах ремонта: одно поле, под ним сразу список парка; печатаешь — список сужается.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";

vi.mock("@/lib/actions/repairs", () => ({ createRepair: vi.fn() }));

const { VehiclePicker } = await import("./repair-new-form");
const ru = messagesFor("ru");

const vehicles = [
  { vehicleId: "v1", plateNumber: "B-KEP 1016", make: "Mercedes-Benz", model: "Sprinter", year: 2021, currentOdometer: 99200 },
  { vehicleId: "v2", plateNumber: "B-KEP 1017", make: "Ford", model: "Transit", year: 2022, currentOdometer: 100400 },
];

const show = (onChange = vi.fn()) => {
  render(
    <I18nProvider locale="ru" messages={ru}>
      <VehiclePicker vehicles={vehicles} value="" onChange={onChange} locked={false} />
    </I18nProvider>,
  );
  return onChange;
};

afterEach(cleanup);

describe("VehiclePicker", () => {
  it("по фокусу показывает весь парк, отдельного списка-селекта нет", () => {
    show();
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.focus(screen.getByPlaceholderText(ru.repairVehicleSearch));
    expect(screen.getByRole("button", { name: /B-KEP 1016/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /B-KEP 1017/ })).toBeInTheDocument();
  });

  it("сужает список по набранному, госномер находится и слитно; клик выбирает машину", () => {
    const onChange = show();
    const field = screen.getByPlaceholderText(ru.repairVehicleSearch);
    fireEvent.change(field, { target: { value: "bkep1017" } });
    expect(screen.queryByRole("button", { name: /B-KEP 1016/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Ford Transit/ }));
    expect(onChange).toHaveBeenCalledWith("v2");
  });

  it("ничего не нашлось — так и сказано", () => {
    show();
    fireEvent.change(screen.getByPlaceholderText(ru.repairVehicleSearch), { target: { value: "zzz" } });
    expect(screen.getByText(ru.nothingFound)).toBeInTheDocument();
  });
});
