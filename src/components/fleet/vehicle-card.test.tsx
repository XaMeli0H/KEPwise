// Строка автопарка: метка просроченного сервиса (владелец 24.11).
//
// «Когда ТО просрочено, машина просто в списке, и мы даже не знаем, что там ТО
// просроченное» — у машины в ремонте и у сломанной метка стадии про сервис молчит
// («In Reparatur» / «Defekt»), поэтому рядом ставится вторая, сервисная. У доступной
// машины метка стадии сама говорит «Wartung überfällig» — дубль не нужен.
// Порядок строк проверяет `src/lib/fleet/fleet-view.test.ts`; здесь — что нарисовано.
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { VehicleCard } from "./vehicle-card";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import type { Vehicle, VehicleHealth, VehicleStatus, HealthStatus } from "@/types/database";

const de = messagesFor("de");
const OVERDUE = de.vehicleStageServiceOverdue;

afterEach(cleanup);

function show(o: { status: VehicleStatus; health: HealthStatus; km: number; lastService?: number }) {
  const vehicle = {
    id: "v1",
    organization_id: "org",
    plate_number: "B-DT 2001",
    make: "Mercedes-Benz",
    model: "Sprinter",
    year: 2022,
    status: o.status,
    fuel_type: "diesel",
    assigned_employee_id: null,
    last_service_odometer: o.lastService ?? 20_000,
    current_odometer: 40_186,
  } as unknown as Vehicle;
  const health = { id: "v1", organization_id: "org", health_status: o.health, km_until_service: o.km } as unknown as VehicleHealth;
  const { container } = render(
    <I18nProvider locale="de" messages={de}>
      <VehicleCard vehicle={vehicle} health={health} locale="de" />
    </I18nProvider>,
  );
  const text = container.textContent ?? "";
  return { text, overdueMarks: text.split(OVERDUE).length - 1 };
}

describe("строка автопарка: просроченный сервис", () => {
  it("доступная машина — одна метка «Wartung überfällig», это сама метка стадии", () => {
    const r = show({ status: "active", health: "red", km: -400 });
    expect(r.overdueMarks).toBe(1);
  });

  it("машина в ремонте с просроченным ТО — метка «In Reparatur» и рядом сервисная", () => {
    const r = show({ status: "in_maintenance", health: "red", km: -900 });
    expect(r.text).toContain(de.vehicleStageInRepair);
    expect(r.overdueMarks).toBe(1);
  });

  it("сломанная машина с просроченным ТО — метка «Defekt» и рядом сервисная", () => {
    const r = show({ status: "out_of_service", health: "red", km: 300 });
    expect(r.text).toContain(de.vehicleStageBroken);
    expect(r.overdueMarks).toBe(1);
  });

  it("в ремонте, но сервис не просрочен — сервисной метки нет", () => {
    expect(show({ status: "in_maintenance", health: "yellow", km: 1500 }).overdueMarks).toBe(0);
    expect(show({ status: "in_maintenance", health: "green", km: 9000 }).overdueMarks).toBe(0);
  });

  // 173: пока первое ТО не внесено, про сервис сказать нечего — ни метки, ни счётчика.
  it("первое ТО не внесено — ни сервисной метки, ни счётчика «до ТО»", () => {
    const r = show({ status: "in_maintenance", health: "red", km: -134_000, lastService: 0 });
    expect(r.overdueMarks).toBe(0);
    expect(r.text).not.toContain(de.untilService);
  });

  it("сервисная метка стоит в шапке строки, рядом с меткой стадии", () => {
    const vehicle = {
      id: "v1", organization_id: "org", plate_number: "B-DT 2001", make: "Ford", model: "Transit", year: 2021,
      status: "in_maintenance", fuel_type: "diesel", assigned_employee_id: null,
      last_service_odometer: 20_000, current_odometer: 49_063,
    } as unknown as Vehicle;
    const health = { id: "v1", organization_id: "org", health_status: "red", km_until_service: -900 } as unknown as VehicleHealth;
    const { getByText } = render(
      <I18nProvider locale="de" messages={de}>
        <VehicleCard vehicle={vehicle} health={health} locale="de" />
      </I18nProvider>,
    );
    const stage = getByText(de.vehicleStageInRepair);
    const service = getByText(OVERDUE);
    // Обе метки — в одной колонке шапки (одна под другой), а не в разных частях строки.
    expect(stage.closest("div")).toBe(service.closest("div"));
    // И у сервисной — та же красная точка, что у стадии «Wartung überfällig».
    expect(service.querySelector("span")?.className).toContain("bg-red-500");
  });
});
