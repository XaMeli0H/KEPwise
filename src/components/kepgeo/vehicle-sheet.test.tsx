// Лист машины KEPgeo глазами трёх людей (/qa 26.09):
//  T3 — фирма в read_only: крон её не тянет, сохранённое реле устарело. Раньше лист
//       утверждал «не заблокирована» и прятал «Разблокировать», хотя ночью график
//       снова запер машину. Теперь кнопка есть всегда, реле — «не обновляется».
//  U3 — в read_only доступны «убирающие» действия: «Разблокировать», «Убрать
//       график»; «Блокировать» и «Изменить» график — нет.
//  R1 — наблюдатель платформы без сессии поддержки: ни «Обновить», ни «Графика
//       блокировки» (это запросы от имени фирмы) — строка, почему.
//  30.09 (владелец) — команды и переходы живут в меню ⋯ справа вверху, «обновить» —
//       значком рядом; адреса, «как далеко» и ссылки клиенту в листе больше нет.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import type { MapPoint } from "@/lib/telematics/map";

const getSchedule = vi.fn(async () => ({
  schedule: { enabled: true, tz: "Europe/Berlin", workFrom: "06:00", workUntil: "20:00", workDays: [1, 2, 3, 4, 5] },
  running: true,
}));
vi.mock("@/lib/actions/kepgeo", () => ({
  blockVehicle: vi.fn(),
  refreshVehicle: vi.fn(),
  unblockVehicle: vi.fn(),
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
const onOpenActions = vi.fn();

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
        onOpenActions={onOpenActions}
        onOpenHistory={onOpenHistory}
      />
    </I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** Открыть меню ⋯ листа. */
function openMenu() {
  fireEvent.click(screen.getByRole("button", { name: ru.more }));
}
const menuItem = (name: string) => screen.queryByRole("menuitem", { name });

describe("T3: read_only — реле устарело, «Разблокировать» есть всегда", () => {
  it("сохранённое реле «опущено» — пункт всё равно есть, реле не утверждается", () => {
    show({ relay: false, canCommand: false, canUnblock: true, readOnly: true });
    expect(screen.getByText(ru.kgRelayReadOnlyStale)).toBeInTheDocument();
    expect(screen.queryByText(ru.kgRelayOpen)).toBeNull();
    openMenu();
    expect(menuItem(ru.kgUnblock)).toBeInTheDocument();
    expect(menuItem(ru.kgBlock)).toBeNull();
  });

  it("с пишущей подпиской всё как раньше: реле опущено — «Блокировать», без «Разблокировать»", () => {
    show({ relay: false, canCommand: true, canUnblock: true, readOnly: false });
    expect(screen.getByText(ru.kgRelayOpen)).toBeInTheDocument();
    openMenu();
    expect(menuItem(ru.kgBlock)).toBeInTheDocument();
    expect(menuItem(ru.kgUnblock)).toBeNull();
  });
});

describe("M1 (аудит 27.09): реле «нет данных» — «Разблокировать» рядом с «Блокировать»", () => {
  it("реле неизвестно, подписка пишет — видны оба пункта", () => {
    show({ relay: null, canCommand: true, canUnblock: true, readOnly: false });
    expect(screen.getByText(ru.kgRelayUnknown)).toBeInTheDocument();
    openMenu();
    expect(menuItem(ru.kgBlock)).toBeInTheDocument();
    expect(menuItem(ru.kgUnblock)).toBeInTheDocument();
  });

  it("реле заблокировано — только «Разблокировать»", () => {
    show({ relay: true, canCommand: true, canUnblock: true, readOnly: false });
    openMenu();
    expect(menuItem(ru.kgUnblock)).toBeInTheDocument();
    expect(menuItem(ru.kgBlock)).toBeNull();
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
    openMenu();
    fireEvent.click(menuItem(ru.kgBlock)!);
    fireEvent.click(screen.getByRole("button", { name: ru.kgConfirmSend }));
    await waitFor(() => expect(blockVehicle).toHaveBeenCalledTimes(1));
    vi.setSystemTime(new Date("2026-09-26T09:50:10Z"));
    openMenu();
    fireEvent.click(menuItem(ru.kgBlock)!);
    fireEvent.click(screen.getByRole("button", { name: ru.kgConfirmSend }));
    expect(await screen.findByText(ru.kgRepeatSoon)).toBeInTheDocument();
    expect(blockVehicle).toHaveBeenCalledTimes(1);
  });
});

describe("U3: read_only — убирающие действия доступны, добавляющие нет", () => {
  it("график блокировки из меню читается сразу: «Убрать график» есть, «Изменить» нет", async () => {
    show({ relay: false, canCommand: false, canUnblock: true, readOnly: true });
    openMenu();
    fireEvent.click(menuItem(ru.kgPlanTitle)!);
    expect(await screen.findByRole("button", { name: ru.kgPlanClear })).toBeInTheDocument();
    expect(getSchedule).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: ru.edit })).toBeNull();
  });

  it("без права «изменять» — ни команд, ни снятия графика; «обновить» не показан", async () => {
    show({ relay: false, canCommand: false, canUnblock: false, readOnly: true });
    expect(screen.queryByRole("button", { name: ru.kgRefreshPosition })).toBeNull();
    expect(screen.getByText(ru.kgCommandsNoRight)).toBeInTheDocument();
    openMenu();
    expect(menuItem(ru.kgBlock)).toBeNull();
    expect(menuItem(ru.kgUnblock)).toBeNull();
    fireEvent.click(menuItem(ru.kgPlanTitle)!);
    await waitFor(() => expect(getSchedule).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: ru.kgPlanClear })).toBeNull();
  });
});

describe("R1: наблюдатель без сессии поддержки", () => {
  it("нет «Обновить» и «Графика блокировки» — строка «открой режим поддержки»", () => {
    show({ relay: false, canCommand: false, canUnblock: false, readOnly: false, canQuery: false });
    expect(screen.queryByRole("button", { name: ru.kgRefreshPosition })).toBeNull();
    expect(screen.getByText(ru.kgObserverSupportOnly)).toBeInTheDocument();
    openMenu();
    expect(menuItem(ru.kgPlanTitle)).toBeNull();
  });
});

describe("30.09 (владелец): лист — «обновить» значком, остальное в ⋯", () => {
  it("«Обновить позицию» — значок; адреса, «как далеко», ссылки клиенту и «последнего замера» нет", () => {
    show({ relay: false, canCommand: true, canUnblock: true, readOnly: false });
    expect(screen.getByRole("button", { name: ru.kgRefreshPosition })).toBeInTheDocument();
    expect(screen.getByText(ru.kgRowUpdated)).toBeInTheDocument();
    expect(screen.queryByText(ru.kgRowFix)).toBeNull();
    for (const gone of [ru.kgAddress, ru.kgEta, ru.kgShare, ru.kgRefreshVehicle]) expect(screen.queryByRole("button", { name: gone })).toBeNull();
    openMenu();
    for (const gone of [ru.kgAddress, ru.kgEta, ru.kgShare]) expect(menuItem(gone)).toBeNull();
  });

  it("«Проложить маршрут» — Apple, Google и Waze к точке машины", () => {
    show({ relay: false, canCommand: false, canUnblock: false, readOnly: false });
    openMenu();
    fireEvent.click(menuItem(ru.kgRouteBuild)!);
    expect(menuItem(ru.kgRouteApple)).toHaveAttribute("href", "https://maps.apple.com/?daddr=52.500000,13.400000");
    expect(menuItem(ru.kgRouteGoogle)).toHaveAttribute("href", expect.stringContaining("google.com/maps/dir"));
    expect(menuItem(ru.kgRouteWaze)).toHaveAttribute("href", expect.stringContaining("waze.com/ul"));
  });

  it("«События», «Действия» и «История» — пункты меню, отдают veh_N экрану", () => {
    show({ relay: false, canCommand: false, canUnblock: false, readOnly: false });
    openMenu();
    fireEvent.click(menuItem(ru.kgEventsTitle)!);
    expect(onOpenEvents).toHaveBeenCalledWith("veh_1");
    openMenu();
    fireEvent.click(menuItem(ru.kgActionsTitle)!);
    expect(onOpenActions).toHaveBeenCalledWith("veh_1");
    openMenu();
    fireEvent.click(menuItem(ru.kgHistTitle)!);
    expect(onOpenHistory).toHaveBeenCalledWith("veh_1");
  });
});
