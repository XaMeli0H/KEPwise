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
import type { HostRoom } from "@/lib/telematics/kepgeo-host";

const unlinkOrgRoom = vi.fn(async () => ({ ok: true as const, info: "kgHostUnlinked" }));
const linkOrgRoom = vi.fn(async () => ({ ok: true as const, info: "kgHostLinked" }));
vi.mock("@/lib/actions/platform-kepgeo", () => ({
  assignTracker: vi.fn(),
  connectOrgKepgeo: vi.fn(),
  deleteTracker: vi.fn(),
  linkOrgRoom: (...a: unknown[]) => linkOrgRoom(...(a as [])),
  registerTracker: vi.fn(),
  rotateOrgKepgeoKey: vi.fn(),
  setRoomEnabled: vi.fn(),
  setRoomLimits: vi.fn(),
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
  syncStatus: "ok", syncMessage: null, syncErrorAt: null, syncedAt: null, vehicles: 3, freePlates: [], ...over,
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

  it("«Привязать» комнату без фирмы — подтверждение с комнатой и фирмой", async () => {
    show({ orgs: [org({ id: "org-2", name: "Richtige GmbH", roomId: null })], rooms: [room({ id: 70, name: "Pilot-Raum", kepwiseOrgId: null })] });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "org-2" } });
    fireEvent.click(screen.getByRole("button", { name: ru.kgHostLink }));
    const text = tFormat("ru", "kgHostLinkConfirm", { room: "#70 Pilot-Raum", org: "Richtige GmbH" });
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(linkOrgRoom).not.toHaveBeenCalled();
  });
});
