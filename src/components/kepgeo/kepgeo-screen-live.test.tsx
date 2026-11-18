// Опрос экрана KEPgeo (спек speed 2026-10-16, § 5.5): позиции и статус из
// `/api/kepgeo/live` обновляют экран сами, без `router.refresh()`. Полный рендер —
// только при смене состава, истекающих ссылках фото, ответе другой фирмы или
// области (чужая выборка не показывается никогда) и при 401/403.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import type { KepgeoZone } from "@/lib/telematics/kepgeo-zones";
import type { MapPoint } from "@/lib/telematics/map";
import type { KepgeoMap, KepgeoStatus } from "@/lib/telematics/positions-query";

const refresh = vi.fn();
// Адрес экрана: вкладку «Зоны» тест открывает через `?tab=zones`.
let searchParams = new URLSearchParams();
// Роутер Next — один на приложение: опрос живёт в эффекте с ним в зависимостях.
const router = { refresh };
vi.mock("next/navigation", () => ({
  usePathname: () => "/kepgeo",
  useRouter: () => router,
  useSearchParams: () => searchParams,
}));
vi.mock("@/lib/actions/kepgeo", () => ({ refreshPositionsNow: vi.fn(), unblockVehicle: vi.fn() }));
// Зоны экран читает сам (спек 2026-10-27, § 5.4): один раз после монтирования.
const depotZone: KepgeoZone = { id: "z1", name: "Depot Nord", lat: 52.5, lon: 13.4, radiusM: 300, vehicleIds: [], kind: "depot", icon: null, color: null };
const listZones = vi.fn(async (): Promise<KepgeoZone[]> => [depotZone]);
vi.mock("@/lib/actions/kepgeo-zones", () => ({
  listZones: () => listZones(),
  createZone: vi.fn(),
  updateZone: vi.fn(),
  deleteZone: vi.fn(),
}));
// Лист истории читает провайдера при открытии: без ключа эти вызовы дают 500.
const vehicleTrack = vi.fn(async () => []);
const vehicleTrips = vi.fn(async () => []);
const vehicleStops = vi.fn(async () => []);
vi.mock("@/lib/actions/kepgeo-history", () => ({
  vehicleTrack: (...a: unknown[]) => (vehicleTrack as (...x: unknown[]) => unknown)(...a),
  vehicleTrips: (...a: unknown[]) => (vehicleTrips as (...x: unknown[]) => unknown)(...a),
  vehicleStops: (...a: unknown[]) => (vehicleStops as (...x: unknown[]) => unknown)(...a),
  vehicleSummary: vi.fn(async () => null),
}));
const useMyPosition = vi.fn((enabled: boolean, opts?: { cameraOnEntry?: boolean }) => {
  void enabled;
  void opts;
  return { fix: null, cameraAt: null, locate: async () => "none" };
});
vi.mock("@/lib/maps/my-location", () => ({
  useMyPosition: (enabled: boolean, opts?: { cameraOnEntry?: boolean }) => useMyPosition(enabled, opts),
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
// Пропсы карты пишем: черновик зоны экран отдаёт ей через `zones`.
const liveMapProps = vi.fn();
vi.mock("./live-map", () => ({
  LiveMap: (p: unknown) => {
    liveMapProps(p);
    return null;
  },
}));
// В приложении `next/dynamic` — реализация app router (Suspense только при
// `loading` или ssr:false); vitest без подмены берёт версию pages router.
vi.mock("next/dynamic", async () => {
  const m = (await import("next/dist/shared/lib/app-dynamic")) as unknown as { default: unknown };
  return { default: m.default };
});
// Лист машины, чей кусок ещё грузится: пока `sheetPending` — подвешивает рендер.
let sheetPending: Promise<void> | null = null;
vi.mock("./vehicle-sheet", () => ({
  VehicleSheet: () => {
    if (sheetPending) throw sheetPending;
    return <p>vehicle-sheet</p>;
  },
}));
// Живая карта между вкладками: что экран освобождает и считает ли вход возвратом.
const releaseMap = vi.fn();
let heldForMe = false;
vi.mock("@/lib/maps/held-map", () => ({
  releaseMap: (reason: string) => releaseMap(reason),
  isHeldFor: () => heldForMe,
}));

const { KepgeoScreen } = await import("./kepgeo-screen");
const { clearMapBases } = await import("@/lib/maps/map-base");
const ru = messagesFor("ru");

const point = (over: Partial<MapPoint> = {}): MapPoint => ({
  vehicleId: "v1",
  externalId: "veh_1",
  plate: "B-KP 1",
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
  hasKey: true,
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

const screenEl = (map: KepgeoMap, st: KepgeoStatus = status(), orgId = "org-1", editZones = false) => (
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
        hasZoneEditRight={editZones}
        canEditZones={editZones}
        isDepot={false}
        userId="u1"
        orgId={orgId}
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
  heldForMe = false;
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  searchParams = new URLSearchParams();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  // Выбор «карта / спутник» живёт в модуле и в хранилище — между тестами не переносим.
  localStorage.clear();
  clearMapBases();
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
    // Карта чужая — освобождена (рендер построит новую для новой фирмы).
    expect(releaseMap).toHaveBeenCalledWith("owner");
    expect(screen.queryByText(new RegExp(ru.kgStateMoving))).not.toBeInTheDocument();
  });

  it("ответ из общего вида «Все локации» экрану одной локации — тоже только рендер", async () => {
    respond(200, liveBody({ scope: "all" }));
    await renderScreen();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(releaseMap).toHaveBeenCalledWith("owner");
    expect(screen.queryByText(new RegExp(ru.kgStateMoving))).not.toBeInTheDocument();
  });

  it.each([401, 403])("%s (вышел, сняли право) — карта освобождена, рендер страницы уведёт с экрана", async (code) => {
    respond(code, { error: "forbidden" });
    await renderScreen();
    expect(releaseMap).toHaveBeenCalledWith("denied");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("обычный ответ карту не освобождает", async () => {
    respond(200, liveBody());
    await renderScreen();
    expect(releaseMap).not.toHaveBeenCalled();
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

describe("KEPgeo: порядок проверок и перекрытие опросов (финальное ревью)", () => {
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

  it("ответ другой фирмы с синком старше рендера — всё равно освобождает карту и рендерит страницу", async () => {
    respond(200, liveBody({ orgId: "org-2", status: status({ syncedAt: "2026-10-16T09:00:00Z", serverNow: "2026-10-16T10:00:40Z" }) }));
    await renderScreen();
    expect(releaseMap).toHaveBeenCalledWith("owner");
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(new RegExp(ru.kgStateMoving))).not.toBeInTheDocument();
  });

  it("два опроса перекрылись: более ранний ответ, пришедший последним, не затирает свежий", async () => {
    const pending: Array<(r: Response) => void> = [];
    fetchMock.mockImplementation(() => new Promise<Response>((r) => pending.push(r)));
    render(screenEl(MAP));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // Возврат во вкладку — второй опрос сразу, пока первый ещё летит.
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // Второй отвечает первым — машина в движении.
    await act(async () => {
      pending[1](json(liveBody({ stamp: "2026-10-16T10:00:40Z||ok", status: status({ syncedAt: "2026-10-16T10:00:40Z", serverNow: "2026-10-16T10:00:45Z" }) })));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.getByText(new RegExp(ru.kgStateMoving))).toBeInTheDocument();
    // Первый, более ранний, приходит последним — со стоянкой: не применяется.
    await act(async () => {
      pending[0](
        json(
          liveBody({
            stamp: "2026-10-16T10:00:20Z||ok",
            points: [point({ state: "parked", at: "2026-10-16T10:00:15Z" })],
            status: status({ syncedAt: "2026-10-16T10:00:20Z", serverNow: "2026-10-16T10:00:25Z" }),
          }),
        ),
      );
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.getByText(new RegExp(ru.kgStateMoving))).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("заголовки раннего опроса пришли первыми, а тело — после применённого позднего: ранний не применяется", async () => {
    const pending: Array<(r: Response) => void> = [];
    fetchMock.mockImplementation(() => new Promise<Response>((r) => pending.push(r)));
    render(screenEl(MAP));
    await flush();
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // Первый: заголовки уже здесь, тело ещё идёт.
    let finishBody!: (b: unknown) => void;
    const slow = { status: 200, ok: true, json: () => new Promise((r) => (finishBody = r)) } as unknown as Response;
    await act(async () => {
      pending[0](slow);
      await new Promise((r) => setTimeout(r, 0));
    });
    // Второй приходит целиком и применяется — машина в движении.
    await act(async () => {
      pending[1](json(liveBody({ stamp: "2026-10-16T10:00:40Z||ok", status: status({ syncedAt: "2026-10-16T10:00:40Z", serverNow: "2026-10-16T10:00:45Z" }) })));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.getByText(new RegExp(ru.kgStateMoving))).toBeInTheDocument();
    // Тело первого дошло — стоянка; не применяется.
    await act(async () => {
      finishBody(
        liveBody({
          stamp: "2026-10-16T10:00:20Z||ok",
          points: [point({ state: "parked", at: "2026-10-16T10:00:15Z" })],
          status: status({ syncedAt: "2026-10-16T10:00:20Z", serverNow: "2026-10-16T10:00:25Z" }),
        }),
      );
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.getByText(new RegExp(ru.kgStateMoving))).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("«Где я» не нашёл позицию — короткая пометка вместо тишины", async () => {
    respond(200, liveBody({ stamp: "2026-10-16T10:00:00Z||ok" }));
    await renderScreen();
    await act(async () => {
      screen.getByRole("button", { name: ru.kgLocate }).click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.getByText(ru.kgLocateNone)).toBeInTheDocument();
  });
});

describe("KEPgeo: возврат к живой карте", () => {
  it("вернулся — старые метки сразу, «обновляется» до ответа одного запроса; камера входа не двигает карту", async () => {
    heldForMe = true;
    let release!: (r: Response) => void;
    fetchMock.mockImplementation(() => new Promise<Response>((r) => (release = r)));
    render(screenEl(MAP));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText(ru.kgUpdating)).toBeInTheDocument();
    // Метки прошлого визита на экране сразу.
    expect(screen.getByText("B-KP 1")).toBeInTheDocument();
    expect(useMyPosition).toHaveBeenLastCalledWith(true, { cameraOnEntry: false });
    await act(async () => {
      release(new Response(JSON.stringify(liveBody()), { status: 200, headers: { "Content-Type": "application/json" } }));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.queryByText(ru.kgUpdating)).not.toBeInTheDocument();
    expect(screen.getByText(new RegExp(ru.kgStateMoving))).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("первый вход — без пометки «обновляется», камера входа как раньше", async () => {
    respond(200, liveBody());
    render(screenEl(MAP));
    expect(screen.queryByText(ru.kgUpdating)).not.toBeInTheDocument();
    expect(useMyPosition).toHaveBeenLastCalledWith(true, { cameraOnEntry: true });
    await flush();
  });

  it("ушёл с экрана — ни опроса, ни часов: таймеров не остаётся", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      respond(200, liveBody());
      const r = render(screenEl(MAP));
      await flush();
      expect(vi.getTimerCount()).toBeGreaterThan(0);
      r.unmount();
      expect(vi.getTimerCount()).toBe(0);
      vi.advanceTimersByTime(10 * 60_000);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("KEPgeo: панель шторки грузится — страница остаётся", () => {
  it("первое нажатие на машину с холодным куском листа не подменяет экран заглушкой маршрута", async () => {
    respond(200, liveBody({ stamp: "2026-10-16T10:00:00Z||ok" }));
    // jsdom без scrollIntoView, а нажатие на машину прокручивает к её строке.
    Element.prototype.scrollIntoView = vi.fn();
    let wake!: () => void;
    sheetPending = new Promise<void>((r) => (wake = r));
    render(<Suspense fallback={<p>route-loading</p>}>{screenEl(MAP)}</Suspense>);
    await flush();
    await act(async () => {
      screen.getByRole("button", { name: /B-KP 1/ }).click();
    });
    await flush();
    // Ждёт только место листа: список (и карта над ним) на месте, логотипа маршрута нет.
    expect(screen.queryByText("route-loading")).not.toBeInTheDocument();
    expect(screen.getByText("B-KP 1")).toBeVisible();
    const pending = sheetPending;
    sheetPending = null;
    await act(async () => {
      wake();
      await pending;
    });
    await flush();
    expect(screen.getByText("vehicle-sheet")).toBeInTheDocument();
  });
});

describe("KEPgeo: место машины в строке списка (спек 2026-10-27, § 3.4)", () => {
  const parkedBody = () =>
    liveBody({ points: [point({ state: "parked", at: "2026-10-16T10:00:25Z", ageMin: 0 })] });

  it("стоит в зоне — «Depot Nord · с …» вместо «стоит с …»; зоны читаются один раз за два рендера опроса", async () => {
    respond(200, parkedBody());
    const { rerender } = render(screenEl(MAP));
    await flush();
    // Второй рендер: свежий рендер страницы, опрос снова на месте.
    rerender(screenEl({ ...MAP }, status({ syncedAt: "2026-10-16T10:00:31Z", serverNow: "2026-10-16T10:00:41Z" })));
    await flush();
    expect(screen.getByText("Depot Nord")).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(ru.kgStateParked.split("{")[0].trim()))).not.toBeInTheDocument();
    expect(screen.getByText(new RegExp(`^${ru.kgSinceTime.split("{")[0]}`))).toBeInTheDocument();
    expect(listZones).toHaveBeenCalledTimes(1);
  });

  it("поиск по имени зоны находит машину в ней", async () => {
    respond(200, parkedBody());
    await renderScreen();
    await act(async () => {
      const input = screen.getByRole("searchbox") as HTMLInputElement;
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "depot");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(screen.getByText("B-KP 1")).toBeInTheDocument();
  });

  it("подключение есть, ключа нет — зоны не читаются (иначе 500 на каждом открытии), вкладка «Зоны» говорит «не подключено»", async () => {
    listZones.mockClear();
    searchParams = new URLSearchParams("tab=zones");
    try {
      const noKey = status({ hasKey: false, status: "error", message: "KEPgeo: kein Schlüssel", syncedAt: null });
      // Опрос отдаёт тот же статус, что и страница: ключа нет и там.
      respond(200, { ...parkedBody(), status: noKey });
      await renderScreen(MAP, noKey);
      expect(listZones).not.toHaveBeenCalled();
      expect(screen.getByText(ru.kgNotConnectedTitle)).toBeInTheDocument();
    } finally {
      searchParams = new URLSearchParams();
    }
  });

  it("подключение есть, ключа нет — лист истории по адресу ?history= не читает провайдера", async () => {
    vehicleTrack.mockClear();
    vehicleTrips.mockClear();
    vehicleStops.mockClear();
    searchParams = new URLSearchParams("history=veh_1");
    try {
      const noKey = status({ hasKey: false, status: "error", message: "KEPgeo: kein Schlüssel", syncedAt: null });
      respond(200, { ...parkedBody(), status: noKey });
      await renderScreen(MAP, noKey);
      // Кусок листа грузится лениво (next/dynamic): даём ему дойти до эффектов.
      await act(async () => {
        await new Promise((r) => setTimeout(r, 200));
      });
      expect(vehicleTrack).not.toHaveBeenCalled();
      expect(vehicleTrips).not.toHaveBeenCalled();
      expect(vehicleStops).not.toHaveBeenCalled();
    } finally {
      searchParams = new URLSearchParams();
    }
  });

  it("отказ провайдера — зон нет, строка как раньше", async () => {
    listZones.mockRejectedValueOnce(new Error("kgErrProvider"));
    respond(200, parkedBody());
    await renderScreen();
    expect(screen.queryByText("Depot Nord")).not.toBeInTheDocument();
    expect(screen.getByText(new RegExp(ru.kgStateParked.split("{")[0].trim()))).toBeInTheDocument();
  });

  it("сменил фирму без перемонтирования — зоны прежней не остаются, читаются заново", async () => {
    respond(200, parkedBody());
    const { rerender } = render(screenEl(MAP));
    await flush();
    expect(screen.getByText("Depot Nord")).toBeInTheDocument();
    // Связанная фирма: у неё зон нет. Переход на /kepgeo — тот же экран, другие пропсы.
    listZones.mockResolvedValueOnce([]);
    rerender(screenEl({ ...MAP }, status({ syncedAt: "2026-10-16T10:00:31Z", serverNow: "2026-10-16T10:00:41Z" }), "org-2"));
    await flush();
    expect(listZones).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Depot Nord")).not.toBeInTheDocument();
  });

  it("сменил фирму посреди «Новой зоны» — формы и черновика на карте прежней фирмы нет", async () => {
    respond(200, parkedBody());
    searchParams = new URLSearchParams("tab=zones");
    const { rerender } = render(screenEl(MAP, status(), "org-1", true));
    await flush();
    // Панель зон — ленивый кусок: ждём, пока догрузится.
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(ru.kgZoneNew) }));
    await flush();
    expect(screen.getByRole("button", { name: ru.save })).toBeInTheDocument();
    const lastZones = () => (liveMapProps.mock.lastCall?.[0] as { zones: { draft: unknown; pick: boolean } }).zones;
    expect(lastZones().draft).not.toBeNull();
    expect(lastZones().pick).toBe(true);

    listZones.mockResolvedValueOnce([]);
    rerender(screenEl({ ...MAP }, status({ syncedAt: "2026-10-16T10:00:31Z", serverNow: "2026-10-16T10:00:41Z" }), "org-2", true));
    await flush();
    expect(screen.queryByRole("button", { name: ru.save })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: new RegExp(ru.kgZoneNew) })).toBeInTheDocument();
    expect(lastZones().draft).toBeNull();
    expect(lastZones().pick).toBe(false);
  });
});


describe("KEPgeo на ПК (владелец 27.10, «как в Локаторе»): колонка слева вместо шторки", () => {
  const mq = (matches: boolean) =>
    vi.fn(() => ({ matches, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList);

  afterEach(() => {
    delete (window as unknown as { matchMedia?: unknown }).matchMedia;
  });

  it("ПК: ручки шторки и высоты от жеста нет, карта получает отступ под колонку, кнопки «весь парк» нет", async () => {
    window.matchMedia = mq(true);
    respond(200, liveBody());
    render(screenEl(MAP));
    await flush();
    expect(screen.queryByRole("slider")).not.toBeInTheDocument();
    const panel = screen.getByRole("region", { name: ru.kepgeoNav });
    expect(panel.getAttribute("style")).toBeNull();
    const last = liveMapProps.mock.lastCall?.[0] as { leftInset?: number; bottomInset: number };
    expect(last.leftInset).toBe(400);
    expect(last.bottomInset).toBe(0);
    expect(screen.queryByRole("button", { name: ru.kepgeoFitAll })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: ru.kgLocate })).toBeInTheDocument();
  });

  it("телефон: всё как было — ручка, высота шторки, «весь парк», без отступа слева", async () => {
    window.matchMedia = mq(false);
    respond(200, liveBody());
    render(screenEl(MAP));
    await flush();
    expect(screen.getByRole("slider")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: ru.kepgeoNav }).getAttribute("style")).toContain("height");
    const last = liveMapProps.mock.lastCall?.[0] as { leftInset?: number };
    expect(last.leftInset).toBe(0);
    expect(screen.getByRole("button", { name: ru.kepgeoFitAll })).toBeInTheDocument();
  });
});

describe("KEPgeo: кнопка «Спутник» (17.11)", () => {
  const lastBase = () => (liveMapProps.mock.lastCall?.[0] as { base?: string } | undefined)?.base;

  it("переключает подложку карты и показывает нажатое состояние", async () => {
    await renderScreen();
    const btn = screen.getByRole("button", { name: "Спутник" });
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(lastBase()).toBe("map");
    fireEvent.click(btn);
    await flush();
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(lastBase()).toBe("satellite");
    fireEvent.click(btn);
    await flush();
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(lastBase()).toBe("map");
  });

  it("ушёл в другой раздел и вернулся — кнопка и карта помнят спутник", async () => {
    await renderScreen();
    fireEvent.click(screen.getByRole("button", { name: "Спутник" }));
    await flush();
    cleanup();
    await renderScreen();
    expect(screen.getByRole("button", { name: "Спутник" }).getAttribute("aria-pressed")).toBe("true");
    expect(lastBase()).toBe("satellite");
  });

  it("KEPgeo не подключён — карты нет, кнопки спутника тоже", async () => {
    await renderScreen(MAP, status({ connected: false }));
    expect(screen.queryByRole("button", { name: "Спутник" })).toBeNull();
    expect(screen.getByRole("button", { name: ru.kgLocate })).toBeTruthy();
  });
});
