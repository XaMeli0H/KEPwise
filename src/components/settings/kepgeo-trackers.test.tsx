// Блок «Трекеры» в настройках телематики (аудит 27.09):
//  M4 — запись удалась, а свежий список не прочитался: прежний список остаётся,
//       строка просит «Обновить», а не «Ошибка» (человек повторил бы запись);
//  L  — «N минут назад» считается от «сейчас» последнего списка, а не от
//       загрузки страницы.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import type { FirmTrackerList } from "@/lib/actions/kepgeo-trackers";

const listFirmTrackers = vi.fn();
const updateFirmTracker = vi.fn();
vi.mock("@/lib/actions/kepgeo-trackers", () => ({
  listFirmTrackers: (...a: unknown[]) => listFirmTrackers(...a),
  registerFirmTracker: vi.fn(),
  releaseFirmTracker: vi.fn(),
  replaceFirmTracker: vi.fn(),
  updateFirmTracker: (...a: unknown[]) => updateFirmTracker(...a),
}));

const { KepgeoTrackers } = await import("./kepgeo-trackers");
const ru = messagesFor("ru");
const minAgo = (n: number) => ru.kgAgoMin.replace("{n}", String(n));

const tracker = (lastUpdateAt: string) => ({
  id: "veh_1", imei: "356307042441013", plate: "B-KW 1", name: "Sprinter", trackerModel: "FMC150",
  brand: null, vehicleModel: null, live: { online: true, lastUpdateAt, relay: false },
});
const list = (serverNow: string, lastUpdateAt = "2026-09-27T10:00:00Z"): FirmTrackerList =>
  ({ trackers: [tracker(lastUpdateAt)], problems: [], freePlates: [], fleetPlates: ["B-KW 1"], serverNow }) as unknown as FirmTrackerList;

function show(initial: FirmTrackerList, canEdit = false) {
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <KepgeoTrackers initial={initial} initialError={null} canEdit={canEdit} serverNow="2026-09-27T10:05:00Z" />
    </I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("M4: запись удалась, список не перечитался", () => {
  it("«Сохранено» и просьба обновить; прежний список на месте, «Ошибки» нет", async () => {
    updateFirmTracker.mockResolvedValue({ ok: true, list: null });
    show(list("2026-09-27T10:05:00Z"), true);
    fireEvent.click(screen.getByRole("button", { name: ru.edit }));
    fireEvent.click(screen.getByRole("button", { name: ru.save }));
    expect(await screen.findByText(ru.kgTrkSaved)).toBeInTheDocument();
    expect(screen.getByText(ru.kgTrkListStale)).toBeInTheDocument();
    expect(screen.getByText("B-KW 1")).toBeInTheDocument();
  });
});

describe("«N минут назад» — от свежего списка, не от загрузки страницы", () => {
  it("после «Обновить» давность пересчитана от «сейчас» нового списка", async () => {
    show(list("2026-09-27T10:05:00Z"));
    expect(screen.getByText(new RegExp(minAgo(5)))).toBeInTheDocument();
    listFirmTrackers.mockResolvedValue(list("2026-09-27T10:45:00Z"));
    fireEvent.click(screen.getByRole("button", { name: ru.kgTrkRefresh }));
    expect(await screen.findByText(new RegExp(minAgo(45)))).toBeInTheDocument();
  });
});
