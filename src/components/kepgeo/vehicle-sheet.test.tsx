// Лист машины KEPgeo глазами трёх людей (/qa 26.09):
//  T3 — фирма в read_only: крон её не тянет, сохранённое реле устарело. Раньше лист
//       утверждал «не заблокирована» и прятал «Разблокировать», хотя ночью график
//       снова запер машину. Теперь кнопка есть всегда, реле — «не обновляется».
//  U3 — в read_only доступны «убирающие» действия: список и отзыв ссылок клиенту,
//       «Убрать график»; выпуск новой ссылки и «Изменить» график — нет.
//  R1 — наблюдатель платформы без сессии поддержки: ни «Адреса», ни «Как далеко»,
//       ни «Ночного графика» (это запросы от имени фирмы) — строка, почему.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import type { MapPoint } from "@/lib/telematics/map";

const listVehicleShares = vi.fn(async () => [{ key: "s1", url: "https://kepgeo.de/s/s1", expiresAt: "2026-09-26T12:00:00Z" }]);
const getSchedule = vi.fn(async () => ({
  schedule: { enabled: true, tz: "Europe/Berlin", workFrom: "06:00", workUntil: "20:00", workDays: [1, 2, 3, 4, 5] },
  running: true,
}));
vi.mock("@/lib/actions/kepgeo", () => ({
  blockVehicle: vi.fn(),
  createVehicleShare: vi.fn(),
  listVehicleShares: (...a: unknown[]) => listVehicleShares(...(a as [])),
  refreshVehicle: vi.fn(),
  revokeVehicleShare: vi.fn(),
  unblockVehicle: vi.fn(),
  vehicleAddress: vi.fn(),
  vehicleEta: vi.fn(),
}));
vi.mock("@/lib/actions/kepgeo-events", () => ({
  clearSchedule: vi.fn(),
  getSchedule: (...a: unknown[]) => getSchedule(...(a as [])),
  saveSchedule: vi.fn(),
}));

const { VehicleSheet } = await import("./vehicle-sheet");
const ru = messagesFor("ru");

const point = (relay: boolean | null): MapPoint => ({
  vehicleId: "v1", externalId: "veh_1", plate: "B-KW 1", fleetNumber: null, driverName: null,
  lat: 52.5, lon: 13.4, courseDeg: null, speedKmh: 0, state: "parked", silentLong: false,
  at: "2026-09-26T09:00:00Z", ageMin: 60, unmatched: null, ignition: false,
  telemetry: { relay, powerV: null, fuelPercent: null, chargePercent: null, charging: null, online: true, lastUpdateAt: null, odometerKm: null, blockedByScheduleAt: null, can: null },
});

const onOpenEvents = vi.fn();
const onOpenHistory = vi.fn();

function show(props: { relay?: boolean | null; canCommand: boolean; canUnblock: boolean; readOnly: boolean; canQuery?: boolean }) {
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <VehicleSheet
        p={point(props.relay === undefined ? false : props.relay)}
        now={Date.parse("2026-09-26T10:00:00Z")}
        time={(iso) => iso ?? "—"}
        canCommand={props.canCommand}
        canUnblock={props.canUnblock}
        readOnly={props.readOnly}
        canQuery={props.canQuery}
        canOpenVehicle={false}
        onOpenEvents={onOpenEvents}
        onOpenHistory={onOpenHistory}
      />
    </I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("T3: read_only — реле устарело, «Разблокировать» есть всегда", () => {
  it("сохранённое реле «опущено» — кнопка всё равно есть, реле не утверждается", () => {
    show({ relay: false, canCommand: false, canUnblock: true, readOnly: true });
    expect(screen.getByRole("button", { name: ru.kgUnblock })).toBeInTheDocument();
    expect(screen.getByText(ru.kgRelayReadOnlyStale)).toBeInTheDocument();
    expect(screen.queryByText(ru.kgRelayOpen)).toBeNull();
    expect(screen.queryByRole("button", { name: ru.kgBlock })).toBeNull();
  });

  it("с пишущей подпиской всё как раньше: реле опущено — «Блокировать», без «Разблокировать»", () => {
    show({ relay: false, canCommand: true, canUnblock: true, readOnly: false });
    expect(screen.getByText(ru.kgRelayOpen)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: ru.kgBlock })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: ru.kgUnblock })).toBeNull();
  });
});

describe("M1 (аудит 27.09): реле «нет данных» — «Разблокировать» рядом с «Блокировать»", () => {
  it("реле неизвестно, подписка пишет — видны обе кнопки", () => {
    show({ relay: null, canCommand: true, canUnblock: true, readOnly: false });
    expect(screen.getByText(ru.kgRelayUnknown)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: ru.kgBlock })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: ru.kgUnblock })).toBeInTheDocument();
  });

  it("реле заблокировано — только «Разблокировать»", () => {
    show({ relay: true, canCommand: true, canUnblock: true, readOnly: false });
    expect(screen.getByRole("button", { name: ru.kgUnblock })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: ru.kgBlock })).toBeNull();
  });
});

describe("повтор команды — интервал по одним часам (аудит 27.09)", () => {
  afterEach(() => vi.useRealTimers());

  it("телефон отстаёт от сервера на 10 минут — повтор через секунды всё равно предупреждается", async () => {
    const { blockVehicle } = await import("@/lib/actions/kepgeo");
    vi.mocked(blockVehicle).mockResolvedValue({ outcome: "ok", relay: true, confirmedAt: null });
    vi.useFakeTimers({ toFake: ["Date"] });
    // Сервер (проп `now`) — 10:00, телефон — 09:50.
    vi.setSystemTime(new Date("2026-09-26T09:50:00Z"));
    show({ relay: false, canCommand: true, canUnblock: true, readOnly: false });
    fireEvent.click(screen.getByRole("button", { name: ru.kgBlock }));
    fireEvent.click(screen.getByRole("button", { name: ru.kgConfirmSend }));
    await waitFor(() => expect(blockVehicle).toHaveBeenCalledTimes(1));
    vi.setSystemTime(new Date("2026-09-26T09:50:10Z"));
    fireEvent.click(screen.getByRole("button", { name: ru.kgBlock }));
    fireEvent.click(screen.getByRole("button", { name: ru.kgConfirmSend }));
    expect(await screen.findByText(ru.kgRepeatSoon)).toBeInTheDocument();
    expect(blockVehicle).toHaveBeenCalledTimes(1);
  });
});

describe("U3: read_only — убирающие действия доступны, добавляющие нет", () => {
  it("ссылки клиенту: список и «Отозвать» есть, выпуска новой нет", async () => {
    show({ relay: false, canCommand: false, canUnblock: true, readOnly: true });
    fireEvent.click(screen.getByRole("button", { name: ru.kgShare }));
    expect(await screen.findByRole("button", { name: ru.kgShareRevoke })).toBeInTheDocument();
    expect(listVehicleShares).toHaveBeenCalledWith("veh_1");
    expect(screen.queryByText(ru.kgShareFor)).toBeNull();
  });

  it("ночной график: «Убрать график» есть, «Изменить» нет", async () => {
    show({ relay: false, canCommand: false, canUnblock: true, readOnly: true });
    fireEvent.click(screen.getByRole("button", { name: ru.kgPlanTitle }));
    expect(await screen.findByRole("button", { name: ru.kgPlanClear })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: ru.edit })).toBeNull();
  });

  it("без права «изменять» — ни ссылок, ни снятия графика", async () => {
    show({ relay: false, canCommand: false, canUnblock: false, readOnly: true });
    expect(screen.queryByRole("button", { name: ru.kgShare })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: ru.kgPlanTitle }));
    await waitFor(() => expect(getSchedule).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: ru.kgPlanClear })).toBeNull();
  });
});

describe("R1: наблюдатель без сессии поддержки", () => {
  it("нет «Адреса», «Как далеко» и «Ночного графика» — строка «открой режим поддержки»", () => {
    show({ relay: false, canCommand: false, canUnblock: false, readOnly: false, canQuery: false });
    expect(screen.queryByRole("button", { name: ru.kgAddress })).toBeNull();
    expect(screen.queryByRole("button", { name: ru.kgEta })).toBeNull();
    expect(screen.queryByRole("button", { name: ru.kgPlanTitle })).toBeNull();
    expect(screen.getByText(ru.kgObserverSupportOnly)).toBeInTheDocument();
  });
});

describe("27.09: события и история машины — в той же шторке, без перехода", () => {
  it("«События» и «История» — кнопки, отдают veh_N экрану", () => {
    show({ relay: false, canCommand: false, canUnblock: false, readOnly: false });
    expect(screen.queryByRole("link", { name: ru.kgEventsTitle })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: ru.kgEventsTitle }));
    expect(onOpenEvents).toHaveBeenCalledWith("veh_1");
    fireEvent.click(screen.getByRole("button", { name: ru.kgHistTitle }));
    expect(onOpenHistory).toHaveBeenCalledWith("veh_1");
  });
});
