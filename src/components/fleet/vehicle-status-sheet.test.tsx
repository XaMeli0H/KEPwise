// Панель «Статус»: пока открытый ремонт держит статус, выбор и «Сохранить» выключены и названа причина.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => {}, refresh: () => {} }) }));
vi.mock("@/lib/actions/fleet", () => ({ setVehicleStatus: vi.fn() }));

const { VehicleStatusSheet } = await import("./vehicle-status-sheet");
const ru = messagesFor("ru");

const show = (statusHeld: boolean) =>
  render(
    <I18nProvider locale="ru" messages={ru}>
      <VehicleStatusSheet vehicleId="v1" current="out_of_service" basePath="/fleet/v1" statusHeld={statusHeld} />
    </I18nProvider>,
  );

afterEach(cleanup);

describe("VehicleStatusSheet и ремонт", () => {
  it("ремонт держит статус: выбор и сохранение выключены, текст есть", () => {
    show(true);
    expect((screen.getByLabelText(ru.status) as HTMLSelectElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: ru.save }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(ru.repairStatusHeld)).toBeTruthy();
  });

  it("ремонта нет: всё доступно, текста нет", () => {
    show(false);
    expect((screen.getByLabelText(ru.status) as HTMLSelectElement).disabled).toBe(false);
    expect((screen.getByRole("button", { name: ru.save }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText(ru.repairStatusHeld)).toBeNull();
  });
});
