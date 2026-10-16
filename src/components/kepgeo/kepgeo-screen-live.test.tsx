// Опрос экрана KEPgeo (спек speed 2026-10-16, § 5.5): позиции и статус из
// `/api/kepgeo/live` обновляют экран сами, без `router.refresh()`. Полный рендер —
// только при смене состава, истекающих ссылках фото, ответе другой фирмы или
// области (чужая выборка не показывается никогда) и при 401/403.
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import type { MapPoint } from "@/lib/telematics/map";
import type { KepgeoMap, KepgeoStatus } from "@/lib/telematics/positions-query";

const refresh = vi.fn();
// Роутер Next — один на приложение: опрос живёт в эффекте с ним в зависимостях.
const router = { refresh };
vi.mock("next/navigation", () => ({
  usePathname: () => "/kepgeo",
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/actions/kepgeo", () => ({ refreshPositionsNow: vi.fn(), unblockVehicle: vi.fn() }));
vi.mock("@/lib/maps/my-location", () => ({
  useMyPosition: () => ({ fix: null, cameraAt: null, locate: async () => "none" }),
  useMyLocation: () => null,
  usesNativeGeo: () => false,
}));
vi.mock("@/lib/ui/use-sheet-drag", () => ({
  useSheetDrag: () => ({
    height: 400,
    bounds: null,
    areaHeight: 800,
    collapsed: false,
    percent: 50,
    animateTo: () => {},
    animateToFraction: () => {},
    headerHandlers: {},
    onClickCapture: () => {},
    handleProps: {},
  }),
}));
// Карта MapKit в тесте не нужна: смотрим список машин и решения опроса.
vi.mock("./live-map", () => ({ LiveMap: () => null }));

const { KepgeoScreen } = await import("./kepgeo-screen");
const ru = messagesFor("ru");

const point = (over: Partial<MapPoint> = {}): MapPoint => ({
  vehicleId: "v1",
  externalId: "veh_1",
  plate: "B-KP 1",
  fleetNumber: "01",
  driverName: "Anna",
  driverPhotoPath: null,
  driverPhotoUrl: null,
  lat: 52.5,
  lon: 13.4,
  courseDeg: null,
  speedKmh: null,
  state: "parked",
  silentLong: false,
  at: "2026-10-16T09:00:00Z",
  ageMin: 60,
  unmatched: null,
  ignition: false,
  telemetry: {
    relay: null,
    powerV: null,
    fuelPercent: null,
    chargePercent: null,
    charging: null,
    online: null,
    lastUpdateAt: null,
    odometerKm: null,
    blockedByScheduleAt: null,
    can: null,
  },
  ...over,
});

const status = (over: Partial<KepgeoStatus> = {}): KepgeoStatus => ({
  connected: true,
  syncedAt: "2026-10-16T10:00:00Z",
  errorAt: null,
  status: "ok",
  message: null,
  denied: null,
  serverNow: "2026-10-16T10:00:10Z",
  ...over,
});

const MAP: KepgeoMap = { points: [point()], withoutPosition: [], unknownCount: 0, compositionSig: "sig-1", photosExpireAt: null };

function liveBody(over: Record<string, unknown> = {}) {
  return {
    stamp: "2026-10-16T10:00:30Z||ok",
    syncedAt: "2026-10-16T10:00:30Z",
    orgId: "org-1",
    scope: "org",
    points: [point({ state: "moving", speedKmh: 42, lat: 52.6, at: "2026-10-16T10:00:25Z", ageMin: 0 })],
    status: status({ syncedAt: "2026-10-16T10:00:30Z", serverNow: "2026-10-16T10:00:40Z" }),
    compositionSig: "sig-1",
    ...over,
  };
}

let fetchMock: ReturnType<typeof vi.fn>;
function respond(code: number, body: unknown) {
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(body), { status: code, headers: { "Content-Type": "application/json" } }));
}

const screenEl = (map: KepgeoMap, st: KepgeoStatus = status()) => (
    <I18nProvider locale="ru" messages={ru}>
      <KepgeoScreen
        locale="ru"
        timezone="Europe/Berlin"
        today="2026-10-16"
        status={st}
        map={map}
        scopeVehicles={[]}
        isEditor={false}
        readOnly={false}
        canRefresh
        canCommand={false}
        canUnblock={false}
        canOpenVehicle={false}
        hasZoneEditRight={false}
        canEditZones={false}
        isDepot={false}
        userId="u1"
        orgId="org-1"
        scope="org"
      />
    </I18nProvider>
);

const flush = () =>
  act(async () => {
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  });

async function renderScreen(map: KepgeoMap = MAP, st: KepgeoStatus = status()) {
  render(screenEl(map, st));
  // Первый опрос уходит при монтировании; ждём его ответ.
  await act(async () => {
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  });
}

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("KEPgeo: опрос обновляет экран без перерисовки страницы", () => {
  it("новые позиции и статус — на экране, router.refresh() не зовётся", async () => {
    respond(200, liveBody());
    await renderScreen();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText(new RegExp(ru.kgStateMoving))).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("отпечаток свежести тот же — экран прежний, без перерисовки", async () => {
    respond(200, liveBody({ stamp: "2026-10-16T10:00:00Z||ok" }));
    await renderScreen();
    expect(screen.queryByText(new RegExp(ru.kgStateMoving))).not.toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("состав сменился — один полный рендер, позиции опроса не подставляются", async () => {
    respond(200, liveBody({ compositionSig: "sig-2" }));
    await renderScreen();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(new RegExp(ru.kgStateMoving))).not.toBeInTheDocument();
  });

  it("ссылкам фото жить меньше 10 минут — полный рендер", async () => {
    respond(200, liveBody());
    await renderScreen({ ...MAP, photosExpireAt: Date.parse("2026-10-16T10:09:00Z") });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("ответ другой фирмы — не показываем ни одной его точки, только рендер страницы", async () => {
    respond(200, liveBody({ orgId: "org-2" }));
    await renderScreen();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(new RegExp(ru.kgStateMoving))).not.toBeInTheDocument();
  });

  it("ответ из общего вида «Все локации» экрану одной локации — тоже только рендер", async () => {
    respond(200, liveBody({ scope: "all" }));
    await renderScreen();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(new RegExp(ru.kgStateMoving))).not.toBeInTheDocument();
  });

  it("401/403 (вышел, сняли право) — рендер страницы, она уведёт с экрана", async () => {
    respond(403, { error: "forbidden" });
    await renderScreen();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("гонка: пока опрос летел, пришёл более новый рендер — старый ответ не применяется", async () => {
    let release!: (r: Response) => void;
    fetchMock.mockImplementation(() => new Promise<Response>((r) => (release = r)));
    const { rerender } = render(screenEl(MAP));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // router.refresh принёс новый рендер (синк 10:01) до ответа опроса (синк 10:00:30).
    const newer = { ...MAP, points: [point({ at: "2026-10-16T10:00:50Z", ageMin: 0 })] };
    rerender(screenEl(newer, status({ syncedAt: "2026-10-16T10:01:00Z", serverNow: "2026-10-16T10:01:05Z" })));
    await flush();
    await act(async () => {
      release(new Response(JSON.stringify(liveBody()), { status: 200, headers: { "Content-Type": "application/json" } }));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.queryByText(new RegExp(ru.kgStateMoving))).not.toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("ответ с синком старше рендера — не применяется (устаревшее как свежее не показываем)", async () => {
    respond(200, liveBody());
    await renderScreen(MAP, status({ syncedAt: "2026-10-16T10:01:00Z", serverNow: "2026-10-16T10:01:05Z" }));
    expect(screen.queryByText(new RegExp(ru.kgStateMoving))).not.toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });
});
