// Хост-кабинет KEPgeo (/platform/kepgeo) глазами владельца — /qa 26.09:
//  E1 — упавший вызов `/h1` не выглядит пустотой: «склад пуст — зарегистрируй
//       первый IMEI», «журнал пуст», «комнаты ещё нет» + форма создания у фирмы
//       с комнатой и нули на вкладках противоречили плашке «нет связи»;
//  U1 — у привязанной комнаты есть «Отвязать», подтверждение называет комнату и
//       фирму; «Привязать» тоже спрашивает, называя обе стороны.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor, tFormat } from "@/lib/i18n/messages";
import type { HostDevice, HostRoom } from "@/lib/telematics/kepgeo-host";

const unlinkOrgRoom = vi.fn(async () => ({ ok: true as const, info: "kgHostUnlinked" }));
const linkOrgRoom = vi.fn(async () => ({ ok: true as const, info: "kgHostLinked" }));
const assignTracker = vi.fn(async () => ({ ok: true as const }));
vi.mock("@/lib/actions/platform-kepgeo", () => ({
  assignTracker: (...a: unknown[]) => assignTracker(...(a as [])),
  connectOrgKepgeo: vi.fn(),
  deleteTracker: vi.fn(),
  linkOrgRoom: (...a: unknown[]) => linkOrgRoom(...(a as [])),
  registerTracker: vi.fn(),
  rotateOrgKepgeoKey: vi.fn(),
  setRoomEnabled: vi.fn(),
  setRoomLimits: vi.fn(),
  syncOrgRoomName: vi.fn(),
  setTrackerPlate: vi.fn(),
  unassignTracker: vi.fn(),
  unblockTracker: vi.fn(),
  unlinkOrgRoom: (...a: unknown[]) => unlinkOrgRoom(...(a as [])),
}));

const { KepgeoHostScreen } = await import("./kepgeo-host-screen");
const ru = messagesFor("ru");

const room = (over: Partial<HostRoom> = {}): HostRoom => ({
  id: 67, name: "GLS Pilot", contact: null, kepwiseOrgId: "org-1", deviceLimit: 10, userLimit: 3, expiresAt: null,
  disabled: false, canBlock: null, lastSeen: null, createdAt: null, devices: 0, users: 0, keys: [], ...over,
});
const org = (over: Partial<Parameters<typeof KepgeoHostScreen>[0]["orgs"][number]> = {}) => ({
  id: "org-1", name: "Falsche GmbH", enabled: true, roomId: 67, hasKey: true, connected: true, provider: "kepgeo",
  syncStatus: "ok", syncMessage: null, syncErrorAt: null, syncedAt: null, vehicles: 3, freePlates: [], fleetPlates: [], ...over,
});

function show(props: Partial<Parameters<typeof KepgeoHostScreen>[0]>) {
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <KepgeoHostScreen
        locale="ru"
        serverNow="2026-09-26T10:00:00.000Z"
        host={{ configured: true, ok: true, error: null, reason: null, lastOkAt: null }}
        passport={null}
        orgs={[org()]}
        rooms={[room()]}
        devices={[]}
        unknown={[]}
        journal={[]}
        {...props}
      />
    </I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("E1: не загрузилось ≠ пусто", () => {
  const down = { configured: true, ok: false, error: "kgHostNoLink", reason: null, lastOkAt: null };

  it("фирма с комнатой при упавшем списке комнат: ни «комнаты ещё нет», ни формы создания", () => {
    show({ host: down, rooms: null, devices: null, unknown: null, journal: null });
    expect(screen.queryByText(ru.kgHostNoRoomYet)).toBeNull();
    expect(screen.queryByText(new RegExp(ru.kgHostCreateRoom))).toBeNull();
    expect(screen.getByText(`${ru.kgHostRoom} #67 · ${ru.kgHostNotLoaded}`)).toBeInTheDocument();
  });

  it("вкладки не показывают нули, склад и журнал говорят «не загружен»", () => {
    show({ host: down, rooms: null, devices: null, unknown: null, journal: null });
    const tab = (label: string) => screen.getByRole("button", { name: new RegExp(`^${label}`) });
    expect(tab(ru.kgHostTabTrackers).textContent).toContain("—");
    expect(tab(ru.kgHostTabJournal).textContent).toContain("—");

    fireEvent.click(tab(ru.kgHostTabTrackers));
    expect(screen.queryByText(ru.kgHostStockEmpty)).toBeNull();
    expect(screen.getByText(ru.kgHostNotLoaded)).toBeInTheDocument();

    fireEvent.click(tab(ru.kgHostTabJournal));
    expect(screen.queryByText(ru.kgHostJournalEmpty)).toBeNull();
    expect(screen.getByText(ru.kgHostNotLoaded)).toBeInTheDocument();
  });

  it("пустой, но загруженный склад по-прежнему зовёт регистрировать", () => {
    show({});
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${ru.kgHostTabTrackers}`) }));
    expect(screen.getByText(ru.kgHostStockEmpty)).toBeInTheDocument();
  });

  it("упал только паспорт — действия с фирмами не заперты (кнопки гаснут по своему вызову)", () => {
    show({ host: down });
    expect(screen.getByRole("button", { name: ru.kgHostUnlink })).not.toBeDisabled();
  });
});

describe("U1: обратный путь привязки", () => {
  it("«Отвязать» спрашивает, называя комнату и фирму, и зовёт действие только после «да»", async () => {
    show({});
    fireEvent.click(screen.getByRole("button", { name: ru.kgHostUnlink }));
    const text = tFormat("ru", "kgHostUnlinkConfirm", { room: "#67 GLS Pilot", org: "Falsche GmbH" });
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(unlinkOrgRoom).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: ru.confirm }));
    await waitFor(() => expect(unlinkOrgRoom).toHaveBeenCalledWith("org-1"));
  });

  it("«Привязать» комнату без фирмы — подтверждение с комнатой, фирмой и переименованием (U2)", async () => {
    show({ orgs: [org({ id: "org-2", name: "Richtige GmbH", roomId: null })], rooms: [room({ id: 70, name: "Pilot-Raum", kepwiseOrgId: null })] });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "org-2" } });
    fireEvent.click(screen.getByRole("button", { name: ru.kgHostLink }));
    // Привязка переименует комнату в имя фирмы — подтверждение говорит это заранее
    // и обещает, что «Отвязать» вернёт прежнее имя.
    const text = [
      tFormat("ru", "kgHostLinkConfirm", { room: "#70 Pilot-Raum", org: "Richtige GmbH" }),
      tFormat("ru", "kgHostLinkRenameWarn", { name: "Pilot-Raum", org: "Richtige GmbH" }),
    ].join(" ");
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(linkOrgRoom).not.toHaveBeenCalled();
  });

  it("«Привязать» комнату, которая уже зовётся как фирма, — без обещания переименовать", async () => {
    show({ orgs: [org({ id: "org-2", name: "Richtige GmbH", roomId: null })], rooms: [room({ id: 70, name: "Richtige GmbH", kepwiseOrgId: null })] });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "org-2" } });
    fireEvent.click(screen.getByRole("button", { name: ru.kgHostLink }));
    const text = tFormat("ru", "kgHostLinkConfirm", { room: "#70 Richtige GmbH", org: "Richtige GmbH" });
    expect(await screen.findByText(text)).toBeInTheDocument();
  });
});

describe("Номер трекера: подсказки из автопарка нужной фирмы (27.09)", () => {
  const device = (over: Partial<HostDevice> = {}): HostDevice => ({
    id: 5, imei: "350000000000005", name: null, plate: null, model: null, brand: null, vehicleModel: null, roomId: null,
    roomName: null, vehicleId: null, status: null, lastUpdate: null, relay: null, blockedByScheduleAt: null, ...over,
  });
  const twoFirms = {
    orgs: [
      org({ id: "org-1", name: "Alpha GmbH", roomId: 67, freePlates: ["A-AA 1", "A-AA 2"], fleetPlates: ["A-AA 1", "A-AA 2", "A-AA 3"] }),
      org({ id: "org-2", name: "Beta GmbH", roomId: 70, freePlates: ["B-BB 9"], fleetPlates: ["B-BB 9"] }),
    ],
    rooms: [room({ id: 67, kepwiseOrgId: "org-1" }), room({ id: 70, name: "Beta", kepwiseOrgId: "org-2" })],
  };
  const openDevices = () => fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${ru.kgHostTabTrackers}`) }));

  it("«Назначить»: кнопки — машины выбранной фирмы, меняются при смене фирмы, касание заполняет номер", async () => {
    show({ ...twoFirms, devices: [device()] });
    openDevices();
    fireEvent.click(screen.getByRole("button", { name: ru.kgHostAssignTo }));
    // Фирма не выбрана — подсказок нет.
    expect(screen.queryByRole("group", { name: ru.kgPlatePickLabel })).toBeNull();

    const firmSelect = screen.getByLabelText(ru.kgHostFirm);
    fireEvent.change(firmSelect, { target: { value: "67" } });
    expect(screen.getByRole("button", { name: "A-AA 1" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "B-BB 9" })).toBeNull();

    fireEvent.change(firmSelect, { target: { value: "70" } });
    expect(screen.queryByRole("button", { name: "A-AA 1" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "B-BB 9" }));
    expect((screen.getByLabelText(ru.kgHostPlate) as HTMLInputElement).value).toBe("B-BB 9");
    expect(screen.queryByText(ru.kgPlatePickNotInFleet)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: ru.kgHostAssign }));
    await waitFor(() => expect(assignTracker).toHaveBeenCalledWith(5, 70, "B-BB 9"));
  });

  it("номер не из автопарка целевой фирмы — мягкая пометка, отправить всё равно можно", () => {
    show({ ...twoFirms, devices: [device()] });
    openDevices();
    fireEvent.click(screen.getByRole("button", { name: ru.kgHostAssignTo }));
    fireEvent.change(screen.getByLabelText(ru.kgHostFirm), { target: { value: "70" } });
    fireEvent.change(screen.getByLabelText(ru.kgHostPlate), { target: { value: "A-AA 3" } });
    expect(screen.getByText(ru.kgPlatePickNotInFleet)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: ru.kgHostAssign })).not.toBeDisabled();
  });

  it("«Госномер» у назначенного трекера — подсказки из его текущей фирмы", () => {
    show({ ...twoFirms, devices: [device({ roomId: 67, roomName: "GLS Pilot", plate: "A-AA 3" })] });
    openDevices();
    fireEvent.click(screen.getByRole("button", { name: ru.kgHostPlate }));
    expect(screen.getByRole("button", { name: "A-AA 1" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "B-BB 9" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "A-AA 2" }));
    expect((screen.getByLabelText(ru.kgHostPlate) as HTMLInputElement).value).toBe("A-AA 2");
  });
});
