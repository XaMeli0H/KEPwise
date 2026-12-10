// История машины KEPgeo (11.10): «День · Неделя · Период» со стрелками вместо «Этот месяц»,
// лента «По порядку» из поездок и стоянок, нажатие на поездку оставляет на карте её отрезок.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";

const point = (fixTime: string) => ({ lat: 52.5, lon: 13.4, fixTime, speedKmh: 30, courseDeg: 0, ignition: true, moving: true });
const POINTS = [point("2026-10-01T05:30:00Z"), point("2026-10-01T06:00:00Z"), point("2026-10-01T07:30:00Z"), point("2026-10-01T08:00:00Z")];
const trip = (startTime: string, endTime: string, km: number) => ({
  startTime, endTime, durationS: 3000, distanceKm: km, averageSpeedKmh: 20, maxSpeedKmh: 0, spentFuelLiters: 3.9,
  startAddress: "Depot", endAddress: "Kunde", startLat: 52.5, startLon: 13.4, endLat: 52.6, endLon: 13.5,
});
type Call = (id: string, range: string) => Promise<unknown>;
const vehicleTrack = vi.fn<Call>(async () => ({ points: POINTS, clampedTo: null }));
const vehicleTrips = vi.fn<Call>(async () => ({
  trips: [trip("2026-10-01T07:17:00Z", "2026-10-01T08:14:00Z", 17.3), trip("2026-10-01T05:24:00Z", "2026-10-01T06:47:00Z", 27.2)],
  clampedTo: null,
}));
const vehicleStops = vi.fn<Call>(async () => ({
  stops: [{ startTime: "2026-10-01T06:47:00Z", endTime: "2026-10-01T07:17:00Z", durationS: 1800, address: "Musterstr. 5", lat: 52.55, lon: 13.45, engineHours: null, spentFuelLiters: null }],
  clampedTo: null,
}));
vi.mock("@/lib/actions/kepgeo-history", () => ({
  vehicleTrack: (id: string, r: string) => vehicleTrack(id, r),
  vehicleTrips: (id: string, r: string) => vehicleTrips(id, r),
  vehicleStops: (id: string, r: string) => vehicleStops(id, r),
  vehicleSummary: async () => ({ summary: null, clampedTo: null }),
  stopDriver: (id: string, at: string) => stopDriver(id, at),
}));
const stopDriver = vi.fn(async (_id: string, _at: string) => ({ name: "Ion Popescu", photoUrl: "/employees/e1/photo?v=1" }) as { name: string; photoUrl: string | null } | null);
const onPin = vi.fn();

const { HistoryPanel } = await import("./history-panel");
const ru = messagesFor("ru");
const onTrack = vi.fn();
const onFocus = vi.fn();

function show() {
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <HistoryPanel
        locale="ru"
        timezone="Europe/Berlin"
        externalId="veh_4"
        vehicle={{ plate: "KW BL 21", driverName: "Gheorghe Grecu", vehicleId: "v4", lat: 52.5, lon: 13.4, at: null, lastUpdateAt: null, online: true } as never}
        connected
        today="2026-10-01"
        canOpenVehicle={false}
        onBack={() => {}}
        onTrack={onTrack}
        onFocus={onFocus}
        onPin={onPin}
      />
    </I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("история машины: период", () => {
  it("«Этот месяц» нет; открывается днём, ‹ листает на вчера, «Неделя» — пн–сегодня", async () => {
    show();
    expect(screen.queryByRole("button", { name: ru.kgRepMonth })).toBeNull();
    expect(screen.getByRole("button", { name: ru.kgRepDay })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: ru.kgRepNext })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: ru.kgRepPrev }));
    await waitFor(() => expect(vehicleTrips).toHaveBeenCalledWith("veh_4", "d:2026-09-30:2026-09-30"));
    expect(vehicleTrack).toHaveBeenCalledWith("veh_4", "d:2026-09-30:2026-09-30");
    fireEvent.click(screen.getByRole("button", { name: ru.kgRepWeek }));
    // Неделя вокруг выбранного дня (30.09 — среда): пн 28.09 … вс 04.10, но не дальше сегодня.
    await waitFor(() => expect(vehicleTrips).toHaveBeenCalledWith("veh_4", "d:2026-09-28:2026-10-01"));
  });

  it("дату можно выбрать в календаре", async () => {
    show();
    fireEvent.change(screen.getByLabelText(ru.kgHistPickDate), { target: { value: "2026-09-15" } });
    await waitFor(() => expect(vehicleTrips).toHaveBeenCalledWith("veh_4", "d:2026-09-15:2026-09-15"));
    expect(vehicleStops).toHaveBeenCalledWith("veh_4", "d:2026-09-15:2026-09-15");
  });
});

describe("история машины: лента «По порядку»", () => {
  it("поездки и стоянки одной лентой по времени, с итогом дня", async () => {
    show();
    const rows = await screen.findAllByRole("button", { name: /Поездка|Стоянка/ });
    expect(rows.map((r) => r.textContent?.slice(0, 11))).toEqual(["07:24–08:47", "08:47–09:17", "09:17–10:14"]);
    expect(rows[1]).toHaveTextContent("Musterstr. 5");
    expect(screen.getByText(/Поездок: 2.*44,5/i)).toBeInTheDocument();
  });

  it("нажал на поездку — на карту уходит только её отрезок; «Показать весь трек» возвращает всё", async () => {
    show();
    const rows = await screen.findAllByRole("button", { name: /Поездка/ });
    await waitFor(() => expect(onTrack).toHaveBeenLastCalledWith(POINTS));
    fireEvent.click(rows[0]);
    await waitFor(() => expect(onTrack).toHaveBeenLastCalledWith([POINTS[0], POINTS[1]]));
    expect(rows[0]).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: ru.kgHistWholeTrack }));
    await waitFor(() => expect(onTrack).toHaveBeenLastCalledWith(POINTS));
  });

  it("нажал на стоянку — карта подъезжает к месту, трек остаётся целым", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: /Стоянка/ }));
    expect(onFocus).toHaveBeenCalledWith(52.55, 13.45);
    await waitFor(() => expect(onTrack).toHaveBeenLastCalledWith(POINTS));
  });

  it("нажал на стоянку — метка сразу с «P», потом с тем, кто отвечал в её начале (№670)", async () => {
    show();
    const stop = await screen.findByRole("button", { name: /Стоянка/ });
    fireEvent.click(stop);
    expect(onPin.mock.calls[0][0]).not.toHaveProperty("driver");
    await waitFor(() =>
      expect(onPin).toHaveBeenLastCalledWith(expect.objectContaining({ driver: { name: "Ion Popescu", photoUrl: "/employees/e1/photo?v=1" } })),
    );
    expect(stopDriver).toHaveBeenCalledWith("veh_4", expect.stringMatching(/^2026-/));
    // Сняли выбор — метки нет, второй раз про тот же момент сервер не спрашиваем.
    fireEvent.click(stop);
    expect(onPin).toHaveBeenLastCalledWith(null);
    fireEvent.click(stop);
    expect(onPin).toHaveBeenLastCalledWith(expect.objectContaining({ driver: expect.objectContaining({ name: "Ion Popescu" }) }));
    expect(stopDriver).toHaveBeenCalledTimes(1);
  });
});
