// Лист машины KEPgeo глазами трёх людей (/qa 26.09):
//  T3 — фирма в read_only: крон её не тянет, сохранённое реле устарело. Раньше лист
//       утверждал «не заблокирована» и прятал «Разблокировать», хотя ночью график
//       снова запер машину. Теперь кнопка есть всегда, реле — «не обновляется».
//  U3 — в read_only доступно «убирающее» действие «Разблокировать»; «Блокировать» — нет.
//  R1 — наблюдатель платформы без сессии поддержки: «Обновить» нет (это запрос
//       от имени фирмы) — строка, почему.
//  30.09 (владелец) — команды и переходы живут в меню ⋯ справа вверху, «обновить» —
//       значком рядом; адреса, «как далеко» и ссылки клиенту в листе больше нет.
//  12.10 (владелец) — «Ночного графика» в листе нет: он задаётся только во вкладке
//       «Блокировки». Лист график не читает; что машина заперта по графику, говорит
//       строка реле по пометке трекера.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import type { MapPoint } from "@/lib/telematics/map";

vi.mock("@/lib/actions/kepgeo", () => ({
  blockVehicle: vi.fn(),
  refreshVehicle: vi.fn(),
  unblockVehicle: vi.fn(),
}));

const { VehicleSheet } = await import("./vehicle-sheet");
const ru = messagesFor("ru");

const point = (relay: boolean | null, blockedByScheduleAt: string | null = null): MapPoint => ({
  vehicleId: "v1", externalId: "veh_1", plate: "B-KW 1", driverName: null,
  lat: 52.5, lon: 13.4, courseDeg: null, speedKmh: 0, state: "parked", silentLong: false,
  at: "2026-09-26T09:00:00Z", ageMin: 60, unmatched: null, ignition: false,
  telemetry: { relay, powerV: null, fuelPercent: null, chargePercent: null, charging: null, online: true, lastUpdateAt: null, odometerKm: null, blockedByScheduleAt, can: null },
});

const onOpenEvents = vi.fn();
const onOpenHistory = vi.fn();
const onOpenActions = vi.fn();

function show(props: { relay?: boolean | null; scheduledAt?: string; canCommand: boolean; canUnblock: boolean; readOnly: boolean; canQuery?: boolean }) {
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <VehicleSheet
        p={point(props.relay === undefined ? false : props.relay, props.scheduledAt ?? null)}
        zone={null}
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
  it("без права «изменять» — команд нет; «обновить» не показан", () => {
    show({ relay: false, canCommand: false, canUnblock: false, readOnly: true });
    expect(screen.queryByRole("button", { name: ru.kgRefreshPosition })).toBeNull();
    expect(screen.getByText(ru.kgCommandsNoRight)).toBeInTheDocument();
    openMenu();
    expect(menuItem(ru.kgBlock)).toBeNull();
    expect(menuItem(ru.kgUnblock)).toBeNull();
  });
});

describe("R1: наблюдатель без сессии поддержки", () => {
  it("нет «Обновить» — строка «открой режим поддержки»", () => {
    show({ relay: false, canCommand: false, canUnblock: false, readOnly: false, canQuery: false });
    expect(screen.queryByRole("button", { name: ru.kgRefreshPosition })).toBeNull();
    expect(screen.getByText(ru.kgObserverSupportOnly)).toBeInTheDocument();
  });
});

describe("12.10 (владелец): ночной график — только во вкладке «Блокировки»", () => {
  it("пункта «Ночной график» в меню нет ни у кого, провайдера о графике лист не спрашивает", () => {
    for (const props of [
      { canCommand: true, canUnblock: true, readOnly: false },
      { canCommand: false, canUnblock: true, readOnly: true },
      { canCommand: false, canUnblock: false, readOnly: false },
    ]) {
      show({ relay: false, ...props });
      openMenu();
      expect(menuItem(ru.kgPlanTitle)).toBeNull();
      expect(screen.queryByRole("button", { name: ru.kgPlanTitle })).toBeNull();
      cleanup();
    }
  });

  it("запертая по графику машина по-прежнему названа строкой реле; после разблокировки — «ночью запрёт снова»", async () => {
    const { unblockVehicle } = await import("@/lib/actions/kepgeo");
    vi.mocked(unblockVehicle).mockResolvedValue({ outcome: "ok", relay: false, confirmedAt: null });
    show({ relay: true, scheduledAt: "2026-09-25T20:00:00Z", canCommand: true, canUnblock: true, readOnly: false });
    expect(screen.getByText(ru.kgRelayScheduled.replace("{time}", "2026-09-25T20:00:00Z"))).toBeInTheDocument();
    openMenu();
    fireEvent.click(menuItem(ru.kgUnblock)!);
    fireEvent.click(screen.getByRole("button", { name: ru.kgConfirmSend }));
    expect(await screen.findByText(ru.kgUnblockedNight)).toBeInTheDocument();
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

// 12.10 — объём бака: литры по проценту считает KEPgeo; не знает объём — лист
// говорит причину, а в правку карточки зовёт только того, кто править может.
describe("топливо: расчётные литры и «не указан объём бака»", () => {
  function showFuel(can: MapPoint["telemetry"]["can"], rights: { canOpenVehicle: boolean; canEditVehicle?: boolean }, unmatched: MapPoint["unmatched"] = null) {
    const base = point(false);
    return render(
      <I18nProvider locale="ru" messages={ru}>
        <VehicleSheet
          p={{ ...base, unmatched, telemetry: { ...base.telemetry, fuelPercent: can?.fuelPercent ?? null, can } }}
          zone={null}
        time={(iso) => iso ?? "—"}
          canCommand={false}
          canUnblock={false}
          readOnly={false}
          canOpenVehicle={rights.canOpenVehicle}
          canEditVehicle={rights.canEditVehicle}
          onOpenEvents={onOpenEvents}
          onOpenActions={onOpenActions}
          onOpenHistory={onOpenHistory}
        />
      </I18nProvider>,
    );
  }
  const fix = () => screen.queryByRole("link", { name: ru.kgFuelNoTankFix });

  it("расчётные литры идут со знаком «≈», пояснения про бак нет", () => {
    showFuel({ fuelPercent: 60, fuelLitersEstimated: 43 }, { canOpenVehicle: true, canEditVehicle: true });
    expect(screen.getByText("≈ 43 л · 60 %")).toBeInTheDocument();
    expect(screen.queryByText(ru.kgFuelNoTank)).toBeNull();
  });

  it("процент есть, литров нет — причина сказана; кто правит машину, получает ссылку сразу в правку", () => {
    showFuel({ fuelPercent: 60 }, { canOpenVehicle: true, canEditVehicle: true });
    expect(screen.getByText(ru.kgFuelNoTank)).toBeInTheDocument();
    expect(fix()).toHaveAttribute("href", "/fleet/v1?edit=1");
  });

  it("кто машину только видит — причину читает, но в тупик правки его не зовут", () => {
    showFuel({ fuelPercent: 60 }, { canOpenVehicle: true, canEditVehicle: false });
    expect(screen.getByText(ru.kgFuelNoTank)).toBeInTheDocument();
    expect(fix()).toBeNull();
  });

  it("точка не сшита с машиной автопарка — ссылаться некуда", () => {
    showFuel({ fuelPercent: 60 }, { canOpenVehicle: true, canEditVehicle: true }, "none" as MapPoint["unmatched"]);
    expect(fix()).toBeNull();
  });

  it("литры пришли с шины — пояснения нет", () => {
    showFuel({ fuelPercent: 60, fuelLiters: 42 }, { canOpenVehicle: true, canEditVehicle: true });
    expect(screen.queryByText(ru.kgFuelNoTank)).toBeNull();
  });
});


// 29.10 (владелец) — карта «Hauptstandort» собрана из всех депо: лист называет локацию
// машины, а карточку машины другого депо открывает входом в это депо (карточка
// принадлежит одной локации; прямой `/fleet/<id>` из головной её не найдёт).
describe("карта «Hauptstandort»: машина другого депо", () => {
  function showDepot(orgId: string | null, depotName: string | null) {
    return render(
      <I18nProvider locale="ru" messages={ru}>
        <VehicleSheet
          p={{ ...point(false), orgId }}
          zone={null}
          time={(iso) => iso ?? "—"}
          canCommand={false}
          canUnblock={false}
          readOnly={false}
          canOpenVehicle
          activeOrgId="head"
          depotName={depotName}
          onOpenEvents={onOpenEvents}
          onOpenActions={onOpenActions}
          onOpenHistory={onOpenHistory}
        />
      </I18nProvider>,
    );
  }

  it("называет локацию и ведёт в карточку через вход в депо", () => {
    showDepot("depot-a", "Berlin Nord");
    expect(screen.getByText(ru.kgRowDepot)).toBeInTheDocument();
    expect(screen.getByText("Berlin Nord")).toBeInTheDocument();
    openMenu();
    expect(menuItem(ru.kgOpenVehicle)).toHaveAttribute("href", "/locations/open?org=depot-a&to=%2Ffleet%2Fv1");
  });

  it("своя машина — прямая ссылка, строки локации нет", () => {
    showDepot("head", null);
    expect(screen.queryByText(ru.kgRowDepot)).toBeNull();
    openMenu();
    expect(menuItem(ru.kgOpenVehicle)).toHaveAttribute("href", "/fleet/v1");
  });
});
