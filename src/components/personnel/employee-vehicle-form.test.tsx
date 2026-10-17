// Машина в карточке сотрудника (16.10): снять её выбором «—» больше нельзя —
// только актом возврата или замены, с дорогой обратно в карточку.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { push, release } = vi.hoisted(() => ({ push: vi.fn(), release: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
// Экшен снятия UI больше не зовёт вовсе — ловим, если кто-то вернёт вызов.
vi.mock("@/lib/actions/fleet", () => ({ releaseVehicleFromEmployee: release }));

import { EmployeeVehicleForm } from "./employee-vehicle-form";

afterEach(() => {
  cleanup();
  push.mockReset();
  release.mockReset();
});

const vehicles = [
  { id: "v1", label: "7 · B-KP 7", occupiedBy: null },
  { id: "v2", label: "8 · B-KP 8", occupiedBy: "Olga" },
];
const back = encodeURIComponent("/employees/e1");

describe("EmployeeVehicleForm", () => {
  it("машина закреплена: нет списка с «—», есть возврат и замена актом с дорогой назад", () => {
    const { container } = render(<EmployeeVehicleForm employeeId="e1" vehicles={vehicles} currentVehicleId="v1" />);
    expect(container.querySelector("select")).toBeNull();
    expect(screen.getByText("7 · B-KP 7").closest("a")?.getAttribute("href")).toBe("/fleet/v1");
    expect(screen.getByText("handoverReturn").closest("a")?.getAttribute("href")).toBe(
      `/fleet/handover?mode=return&employee=e1&back=${back}`,
    );
    expect(screen.getByText("replaceVehicleTitle").closest("a")?.getAttribute("href")).toBe(
      `/fleet/replace?employee=e1&back=${back}`,
    );
    expect(screen.getByText("empVehicleActHint")).toBeInTheDocument();
  });

  it("машины нет: выбор ведёт в мастер с актом, а пустой вариант не выбирается", () => {
    const { container } = render(<EmployeeVehicleForm employeeId="e1" vehicles={vehicles} currentVehicleId={null} />);
    const select = container.querySelector("select")!;
    const placeholder = select.querySelector('option[value=""]') as HTMLOptionElement;
    expect(placeholder.disabled).toBe(true);
    expect(placeholder.textContent).toBe("empIssueVehiclePick");
    expect(screen.getByText("8 · B-KP 8 · Olga")).toBeInTheDocument();

    fireEvent.change(select, { target: { value: "v2" } });
    expect(push).toHaveBeenCalledWith(`/fleet/replace?employee=e1&vehicle=v2&back=${back}`);
    expect(release).not.toHaveBeenCalled();
  });

  it("машин в парке нет: подсказка и неактивный список", () => {
    const { container } = render(<EmployeeVehicleForm employeeId="e1" vehicles={[]} currentVehicleId={null} />);
    expect(screen.getByText("emptyNoVehiclesHint")).toBeInTheDocument();
    expect(container.querySelector("select")!.disabled).toBe(true);
  });
});
