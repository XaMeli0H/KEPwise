// «Блокировки» KEPgeo (владелец 30.09) глазами людей из прогулки 30.09:
//  п. 1 — окно блокировки уходит провайдеру рабочим временем, итог словами;
//  п. 3 — частичный сбой: итог по машинам, непринятые остаются отмеченными;
//  п. 5 — замена чужого графика видна до сохранения;
//  права — просмотр без отметок, read_only: «убрать» есть, «задать» нет;
//  наблюдатель без режима поддержки графики не читает.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import type { MapPoint } from "@/lib/telematics/map";

const other = { enabled: true, tz: "Europe/Berlin", workFrom: "07:00", workUntil: "19:00", workDays: [1, 2, 3, 4, 5] };
const listSchedules = vi.fn(async () => ({ schedules: { veh_1: null, veh_2: other, veh_3: null } as Record<string, typeof other | null>, running: true }));
const saveSchedules = vi.fn();
vi.mock("@/lib/actions/kepgeo-events", () => ({
  listSchedules: () => listSchedules(),
  saveSchedules: (...a: unknown[]) => saveSchedules(...a),
}));
const unblockVehicle = vi.fn(async () => ({ outcome: "ok", relay: false, confirmedAt: null }));
vi.mock("@/lib/actions/kepgeo", () => ({ unblockVehicle: (...a: unknown[]) => unblockVehicle(...(a as [])) }));

const { LocksPanel } = await import("./locks-panel");
const ru = messagesFor("ru");

const pt = (n: number, driver: string | null): MapPoint => ({
  vehicleId: `v${n}`, externalId: `veh_${n}`, plate: `B-KW ${n}`, fleetNumber: null, driverName: driver,
  lat: 52.5, lon: 13.4, courseDeg: null, speedKmh: 0, state: "parked", silentLong: false,
  at: "2026-09-30T09:00:00Z", ageMin: 60, unmatched: null, ignition: false,
  telemetry: { relay: false, powerV: null, fuelPercent: null, chargePercent: null, charging: null, online: true, lastUpdateAt: null, odometerKm: null, blockedByScheduleAt: null, can: null },
});
const points = [pt(1, "Ion Popescu"), pt(2, null), pt(3, "Marek Nowak")];

function show(p: { canEdit?: boolean; canClear?: boolean; readOnly?: boolean; canRead?: boolean } = {}) {
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <LocksPanel
        points={points}
        timezone="Europe/Berlin"
        canRead={p.canRead ?? true}
        canEdit={p.canEdit ?? true}
        canClear={p.canClear ?? true}
        readOnly={p.readOnly ?? false}
        onShowVehicle={() => {}}
      />
    </I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("список: водитель, график окном, без графика", () => {
  it("строки с водителем и «без водителя», график словами окна блокировки", async () => {
    show();
    expect(await screen.findByText(ru.kgLocksRow.replace("{from}", "19:00").replace("{to}", "07:00").replace("{days}", "пн–пт"))).toBeInTheDocument();
    expect(screen.getByText("Ion Popescu")).toBeInTheDocument();
    expect(screen.getByText(ru.noDriver)).toBeInTheDocument();
    expect(screen.getAllByText(ru.kgLocksNone)).toHaveLength(2);
    expect(listSchedules).toHaveBeenCalledTimes(1);
  });
});

describe("задать график выбранным", () => {
  it("окно 20:00–06:00 уходит рабочим временем 06:00–20:00; замена чужого графика названа", async () => {
    saveSchedules.mockResolvedValue({ results: [{ vehicleId: "veh_1", ok: true, reason: null }, { vehicleId: "veh_2", ok: true, reason: null }, { vehicleId: "veh_3", ok: true, reason: null }], running: true });
    show();
    await screen.findAllByText(ru.kgLocksNone);
    fireEvent.click(screen.getByLabelText(ru.kgLocksSelectAll));
    fireEvent.click(screen.getByRole("button", { name: ru.kgLocksSet }));
    expect(screen.getByText(ru.kgLocksReplace.replace("{n}", "1"))).toBeInTheDocument();
    // Две машины без графика впервые начнут запираться — сказано до сохранения (QA 30.09).
    expect(screen.getByText(ru.kgLocksStartLocking.replace("{n}", "2"))).toBeInTheDocument();
    expect(screen.getByText(/Свободна: пн–пт, 06:00–20:00/)).toBeInTheDocument();
    expect(screen.queryByText(ru.kgLocksDaytime)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: ru.kgLocksApply.replace("{n}", "3") }));
    await waitFor(() => expect(saveSchedules).toHaveBeenCalledTimes(1));
    expect(saveSchedules).toHaveBeenCalledWith(["veh_1", "veh_2", "veh_3"], { workFrom: "06:00", workUntil: "20:00", workDays: [1, 2, 3, 4, 5] });
    expect(await screen.findByText(ru.kgLocksResultOk.replace("{n}", "3"))).toBeInTheDocument();
  });

  it("частичный сбой: итог называет номера, непринятые остаются отмеченными", async () => {
    saveSchedules.mockResolvedValue({ results: [{ vehicleId: "veh_1", ok: true, reason: null }, { vehicleId: "veh_3", ok: false, reason: "upstream" }], running: true });
    show();
    await screen.findAllByText(ru.kgLocksNone);
    fireEvent.click(screen.getByLabelText("B-KW 1"));
    fireEvent.click(screen.getByLabelText("B-KW 3"));
    fireEvent.click(screen.getByRole("button", { name: ru.kgLocksSet }));
    fireEvent.click(screen.getByRole("button", { name: ru.kgLocksApply.replace("{n}", "2") }));
    expect(await screen.findByText(/Не принято: B-KW 3/)).toBeInTheDocument();
    expect(screen.getByLabelText("B-KW 3")).toBeChecked();
    expect(screen.getByLabelText("B-KW 1")).not.toBeChecked();
    expect(screen.getByText(ru.kgLocksSelected.replace("{n}", "1"))).toBeInTheDocument();
  });
});

describe("QA 30.09: окно днём и снятие разных графиков", () => {
  it("окно внутри дня (08:00–17:00) — предупреждение о рабочем времени через полночь", async () => {
    show();
    await screen.findAllByText(ru.kgLocksNone);
    fireEvent.click(screen.getByLabelText("B-KW 1"));
    fireEvent.click(screen.getByRole("button", { name: ru.kgLocksSet }));
    fireEvent.change(document.getElementById("kg-lock-from")!, { target: { value: "08:00" } });
    fireEvent.change(document.getElementById("kg-lock-until")!, { target: { value: "17:00" } });
    expect(screen.getByText(ru.kgLocksDaytime)).toBeInTheDocument();
  });

  it("«Убрать» у машин с разными графиками — сказано, что снимутся все", async () => {
    listSchedules.mockResolvedValueOnce({ schedules: { veh_1: { ...other, workFrom: "05:00" }, veh_2: other, veh_3: null }, running: true });
    show();
    await screen.findByText(ru.kgLocksNone);
    fireEvent.click(screen.getByLabelText(ru.kgLocksSelectAll));
    fireEvent.click(screen.getByRole("button", { name: ru.kgPlanClear }));
    expect(screen.getByText(ru.kgLocksClearMixed.replace("{n}", "2"))).toBeInTheDocument();
  });
});

describe("права", () => {
  it("просмотр — без отметок и кнопок, строка «кто ставит»", async () => {
    show({ canEdit: false, canClear: false });
    await screen.findAllByText(ru.kgLocksNone);
    expect(screen.queryByLabelText(ru.kgLocksSelectAll)).toBeNull();
    expect(screen.queryByRole("button", { name: ru.kgLocksSet })).toBeNull();
    expect(screen.getByText(ru.kgCommandsNoRight)).toBeInTheDocument();
  });

  it("read_only — «Убрать график» есть (с подтверждением), «Задать» нет", async () => {
    saveSchedules.mockResolvedValue({ results: [{ vehicleId: "veh_2", ok: true, reason: null }], running: true });
    show({ canEdit: false, canClear: true, readOnly: true });
    await screen.findAllByText(ru.kgLocksNone);
    expect(screen.queryByRole("button", { name: ru.kgLocksSet })).toBeNull();
    fireEvent.click(screen.getByLabelText("B-KW 2"));
    fireEvent.click(screen.getByRole("button", { name: ru.kgPlanClear }));
    fireEvent.click(screen.getByRole("button", { name: ru.kgConfirmSend }));
    await waitFor(() => expect(saveSchedules).toHaveBeenCalledWith(["veh_2"], null));
    await waitFor(() => expect(screen.getAllByText(ru.kgLocksNone)).toHaveLength(3));
  });

  it("наблюдатель без режима поддержки — графики не читаются, строка почему", () => {
    show({ canRead: false });
    expect(screen.getByText(ru.kgObserverSupportOnly)).toBeInTheDocument();
    expect(listSchedules).not.toHaveBeenCalled();
  });
});

describe("«Разблокировать» в строке — как в листе (стыки 30.09)", () => {
  it("исход без фразы про ночной график у ручной блокировки; повтор раньше минуты — предупреждение", async () => {
    const blocked = { ...points[0], telemetry: { ...points[0].telemetry, relay: true, blockedByScheduleAt: null } };
    render(
      <I18nProvider locale="ru" messages={ru}>
        <LocksPanel points={[blocked]} timezone="Europe/Berlin" canRead canEdit canClear readOnly={false} onShowVehicle={() => {}} />
      </I18nProvider>,
    );
    await screen.findByText(ru.kgLocksNone);
    // Пока панель грузится, её кнопки неактивны, и клик по «Разблокировать» молча ничего не
    // делает. Под нагрузкой полного прогона загрузка не успевала к синхронному клику — тест
    // падал в pre-push 05.10 (отдельно проходил 5 из 5). Ждём активную кнопку.
    const enabledUnblock = async () => {
      const button = await screen.findByRole("button", { name: ru.kgUnblock });
      await waitFor(() => expect(button).toBeEnabled());
      return button;
    };
    fireEvent.click(await enabledUnblock());
    fireEvent.click(await screen.findByRole("button", { name: ru.kgConfirmSend }));
    expect(await screen.findByText(ru.kgUnblocked)).toBeInTheDocument();
    fireEvent.click(await enabledUnblock());
    fireEvent.click(await screen.findByRole("button", { name: ru.kgConfirmSend }));
    expect(await screen.findByText(ru.kgRepeatSoon)).toBeInTheDocument();
    expect(unblockVehicle).toHaveBeenCalledTimes(1);
  });
});
