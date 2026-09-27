// Сбой провайдера на вкладках KEPgeo — не тупик (аудит 27.09): список зон и
// упавший кусок истории получают «Повторить». Раньше зоны оставались пустыми до
// перезагрузки страницы, а кусок истории — с ошибкой до смены машины.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";

const listZones = vi.fn();
vi.mock("@/lib/actions/kepgeo-zones", () => ({
  createZone: vi.fn(),
  deleteZone: vi.fn(),
  listZones: (...a: unknown[]) => listZones(...a),
  updateZone: vi.fn(),
}));
const vehicleTrips = vi.fn();
vi.mock("@/lib/actions/kepgeo-history", () => ({
  vehicleStops: vi.fn(async () => ({ stops: [], clampedTo: null })),
  vehicleSummary: vi.fn(async () => ({ summary: null, clampedTo: null })),
  vehicleTrack: vi.fn(async () => ({ points: [], clampedTo: null })),
  vehicleTrips: (...a: unknown[]) => vehicleTrips(...a),
}));

const { ZonesPanel } = await import("./zones-panel");
const { HistoryPanel } = await import("./history-panel");
const ru = messagesFor("ru");
const wrap = (node: React.ReactNode) => render(<I18nProvider locale="ru" messages={ru}>{node}</I18nProvider>);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("зоны: список не загрузился — «Повторить»", () => {
  it("отказ, затем повтор — список пришёл, кнопки больше нет", async () => {
    listZones.mockRejectedValueOnce(new Error("kgErrProvider")).mockResolvedValueOnce([]);
    wrap(
      <ZonesPanel locale="ru" hasEditRight={false} canEdit={false} readOnly={false} pickedAt={null} onOverlay={() => {}} onFocusZone={() => {}} />,
    );
    const retry = await screen.findByRole("button", { name: ru.errorBoundaryRetry });
    fireEvent.click(retry);
    await waitFor(() => expect(listZones).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(ru.kgZonesEmpty)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: ru.errorBoundaryRetry })).toBeNull();
  });
});

describe("история: упавший кусок — «Повторить»", () => {
  it("поездки не пришли — повтор перезапрашивает именно их", async () => {
    vehicleTrips.mockRejectedValueOnce(new Error("kgErrProvider")).mockResolvedValueOnce({ trips: [], clampedTo: null });
    wrap(
      <HistoryPanel
        locale="ru"
        timezone="Europe/Berlin"
        externalId="veh_1"
        vehicle={{ plate: "B-KW 1", fleetNumber: null, driverName: null, vehicleId: null, lat: 52.5, lon: 13.4, at: null, lastUpdateAt: null, online: true }}
        connected
        today="2026-09-27"
        canOpenVehicle={false}
        onBack={() => {}}
        onTrack={() => {}}
        onFocus={() => {}}
      />,
    );
    const retry = await screen.findByRole("button", { name: ru.errorBoundaryRetry });
    fireEvent.click(retry);
    await waitFor(() => expect(vehicleTrips).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("button", { name: ru.errorBoundaryRetry })).toBeNull());
  });
});

describe("зоны — для всех машин компании (28.09)", () => {
  it("у зоны строка «Все машины компании», выбора машин нет", async () => {
    listZones.mockResolvedValueOnce([{ id: "7", name: "Депо", lat: 52.5, lon: 13.4, radiusM: 300, vehicleIds: ["veh_1"] }]);
    wrap(<ZonesPanel locale="ru" hasEditRight canEdit readOnly={false} pickedAt={null} onOverlay={() => {}} onFocusZone={() => {}} />);
    expect(await screen.findByText("Депо")).toBeInTheDocument();
    expect(screen.getByText(ru.kgZoneAllVehicles)).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).toBeNull();
    // Правка и удаление зоны остаются.
    expect(screen.getByRole("button", { name: ru.edit })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: ru.delete })).toBeInTheDocument();
  });
});
