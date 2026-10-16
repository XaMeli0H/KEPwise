// Карта KEPgeo живёт между вкладками (спек speed § 5.4, спайк 16.10): экран
// забирает карту из гаража оболочки и отдаёт её туда на уходе. Здесь — LiveMap
// поверх заглушки MapKit: сколько раз строится `new mapkit.Map`, куда уходит
// нажатие на метку после возврата, что сбрасывается и когда карта строится заново.
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Suspense, type ComponentProps } from "react";
import type { MapPoint } from "@/lib/telematics/map";
import { MapGarage } from "./map-garage";
import { heldOwner, IDLE_RELEASE_MS, releaseMap } from "@/lib/maps/held-map";

let dark = false;
vi.mock("@/lib/maps/mapkit-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/maps/mapkit-client")>()),
  useMapkit: () => ({ status: "ready", retry: () => {} }),
  useDarkTheme: () => dark,
  useGeoGranted: () => false,
}));
vi.mock("@/lib/maps/my-location", () => ({ useGeoDenied: () => false }));

const { LiveMap, RELEASED_STUCK_MS } = await import("./live-map");

// ── Заглушка MapKit ────────────────────────────────────────────────────────
class Coordinate {
  constructor(
    public latitude: number,
    public longitude: number,
  ) {}
}
class CoordinateSpan {
  constructor(
    public latitudeDelta: number,
    public longitudeDelta: number,
  ) {}
}
class CoordinateRegion {
  constructor(
    public center: Coordinate,
    public span: CoordinateSpan,
  ) {}
}
class Padding {
  constructor(
    public top: number,
    public right: number,
    public bottom: number,
    public left: number,
  ) {}
}
class Annotation {
  element: HTMLElement;
  constructor(
    public coordinate: Coordinate,
    factory: () => HTMLElement,
  ) {
    this.element = factory();
  }
}
class Overlay {}
const made: FakeMap[] = [];
class FakeMap {
  element: HTMLDivElement;
  region = new CoordinateRegion(new Coordinate(52.5, 13.4), new CoordinateSpan(0.045, 0.07));
  padding = new Padding(0, 0, 0, 0);
  annotations: Annotation[] = [];
  overlays: Overlay[] = [];
  colorScheme = "";
  mapType = "";
  showsUserLocation = false;
  tracksUserLocation = false;
  destroyed = false;
  listeners = new Map<string, ((e: unknown) => void)[]>();
  constructor(parent: HTMLElement, opts: { region?: CoordinateRegion; colorScheme?: string }) {
    this.element = document.createElement("div");
    this.element.className = "mk-map-view";
    parent.appendChild(this.element);
    if (opts.region) this.region = opts.region;
    this.colorScheme = opts.colorScheme ?? "";
    made.push(this);
  }
  addEventListener(t: string, fn: (e: unknown) => void) {
    this.listeners.set(t, [...(this.listeners.get(t) ?? []), fn]);
  }
  removeEventListener(t: string, fn: (e: unknown) => void) {
    this.listeners.set(t, (this.listeners.get(t) ?? []).filter((f) => f !== fn));
  }
  setRegionAnimated(r: CoordinateRegion) {
    this.region = r;
  }
  convertPointOnPageToCoordinate() {
    return this.region.center;
  }
  addAnnotation(a: Annotation) {
    this.annotations.push(a);
    return a;
  }
  addAnnotations(list: Annotation[]) {
    this.annotations.push(...list);
  }
  removeAnnotation(a: Annotation) {
    this.annotations = this.annotations.filter((x) => x !== a);
  }
  removeAnnotations(list: Annotation[]) {
    this.annotations = this.annotations.filter((x) => !list.includes(x));
  }
  addOverlay(o: Overlay) {
    this.overlays.push(o);
    return o;
  }
  addOverlays(list: Overlay[]) {
    this.overlays.push(...list);
  }
  removeOverlay(o: Overlay) {
    this.overlays = this.overlays.filter((x) => x !== o);
  }
  removeOverlays(list: Overlay[]) {
    this.overlays = this.overlays.filter((x) => !list.includes(x));
  }
  destroy() {
    this.destroyed = true;
    this.element.remove();
  }
}

beforeEach(() => {
  made.length = 0;
  dark = false;
  // jsdom без DOMPoint, а метки ставятся с anchorOffset.
  vi.stubGlobal(
    "DOMPoint",
    class {
      constructor(
        public x = 0,
        public y = 0,
      ) {}
    },
  );
  (globalThis as unknown as { mapkit: unknown }).mapkit = {
    Map: Object.assign(FakeMap, {
      MapTypes: { Standard: "standard", MutedStandard: "mutedStandard" },
      ColorSchemes: { Light: "light", Dark: "dark" },
    }),
    Coordinate,
    CoordinateSpan,
    CoordinateRegion,
    Padding,
    Annotation,
    CircleOverlay: Overlay,
    PolylineOverlay: Overlay,
    Style: class {},
    FeatureVisibility: { Hidden: "hidden", Adaptive: "adaptive" },
    PointOfInterestFilter: { excludingAllCategories: {} },
  };
});
afterEach(() => {
  cleanup();
  releaseMap("signout");
  delete (globalThis as unknown as { mapkit?: unknown }).mapkit;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// ── Экран ──────────────────────────────────────────────────────────────────
const point = (over: Partial<MapPoint> = {}): MapPoint =>
  ({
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
    ...over,
  }) as MapPoint;

const POINTS = [point(), point({ vehicleId: "v2", externalId: "veh_2", plate: "B-KP 2", fleetNumber: "02", lat: 52.51 })];
const OWNER = { userId: "u1", orgId: "org-1", scope: "org" };

type Props = ComponentProps<typeof LiveMap>;
function props(over: Partial<Props> = {}): Props {
  return {
    points: POINTS,
    picked: null,
    onPick: () => {},
    locateAt: null,
    bottomInset: 0,
    zones: null,
    track: null,
    focus: null,
    owner: OWNER,
    fitAllAt: null,
    fleet: POINTS,
    ...over,
  };
}

/** Оболочка с гаражом и страница KEPgeo в ней (или другая страница). */
function Shell({ onKepgeo, garage = true, ...p }: Partial<Props> & { onKepgeo: boolean; garage?: boolean }) {
  return (
    <>
      {garage && <MapGarage />}
      {onKepgeo ? <LiveMap {...props(p)} /> : <p>fleet</p>}
    </>
  );
}

const flush = () => act(async () => {});
const markerButtons = (m: FakeMap) => m.annotations.map((a) => a.element.querySelector("button.kg-marker")).filter(Boolean) as HTMLButtonElement[];

describe("LiveMap: карта живёт между вкладками", () => {
  it("уход и возврат до 15 минут — тот же экземпляр карты, метки не задвоены", async () => {
    const r = render(<Shell onKepgeo />);
    await flush();
    expect(made).toHaveLength(1);
    r.rerender(<Shell onKepgeo={false} />);
    await flush();
    expect(made[0].destroyed).toBe(false);
    expect(document.querySelector("[data-kw-map-garage]")?.contains(made[0].element)).toBe(true);
    r.rerender(<Shell onKepgeo />);
    await flush();
    expect(made).toHaveLength(1);
    expect(markerButtons(made[0])).toHaveLength(2);
    expect(document.querySelector(".kg-map")?.contains(made[0].element)).toBe(true);
  });

  it("15 минут без возврата — карта освобождена; вернулся — построена заново", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const r = render(<Shell onKepgeo />);
    await flush();
    r.rerender(<Shell onKepgeo={false} />);
    await flush();
    act(() => vi.advanceTimersByTime(IDLE_RELEASE_MS));
    expect(made[0].destroyed).toBe(true);
    expect(heldOwner()).toBeNull();
    r.rerender(<Shell onKepgeo />);
    await flush();
    expect(made).toHaveLength(2);
  });

  it("нажатие на метку после возврата выбирает машину на НОВОМ экране (ловушка 1 спайка)", async () => {
    const before = vi.fn();
    const after = vi.fn();
    const r = render(<Shell onKepgeo onPick={before} />);
    await flush();
    r.rerender(<Shell onKepgeo={false} />);
    await flush();
    r.rerender(<Shell onKepgeo onPick={after} />);
    await flush();
    markerButtons(made[0])[0].click();
    expect(before).not.toHaveBeenCalled();
    expect(after).toHaveBeenCalledWith("veh_1");
  });

  it("выбранная машина, зоны и трек не переносятся: в гараже на карте только метки машин", async () => {
    const r = render(
      <Shell
        onKepgeo
        picked="veh_1"
        zones={{ zones: [{ id: "z1", name: "Depot", lat: 52.5, lon: 13.4, radiusM: 200 } as never], draft: { lat: 52.4, lon: 13.3, radiusM: 100 }, pick: false }}
      />,
    );
    await flush();
    expect(made[0].overlays.length).toBeGreaterThan(0);
    r.rerender(<Shell onKepgeo={false} />);
    await flush();
    expect(made[0].overlays).toHaveLength(0);
    expect(made[0].annotations).toHaveLength(2);
    r.rerender(<Shell onKepgeo />);
    await flush();
    // Новый экран: ничего не выбрано — ни одна метка не подсвечена.
    expect(markerButtons(made[0]).some((b) => b.dataset.on === "1")).toBe(false);
  });

  it("камера на возврате — там, где человек её оставил, не камера входа", async () => {
    const r = render(<Shell onKepgeo />);
    await flush();
    const left = new CoordinateRegion(new Coordinate(48.1, 11.6), new CoordinateSpan(0.02, 0.03));
    made[0].region = left;
    r.rerender(<Shell onKepgeo={false} />);
    await flush();
    r.rerender(<Shell onKepgeo />);
    await flush();
    expect(made[0].region.center).toMatchObject({ latitude: 48.1, longitude: 11.6 });
    expect(made[0].region.span.latitudeDelta).toBeCloseTo(0.02, 6);
  });

  it("поворот экрана, пока карта в гараже, — камера та, с которой ушли, масштаб не «взрывается»", async () => {
    let boxH = 844;
    const r = render(<Shell onKepgeo bottomInset={422} />);
    await flush();
    // Как в браузере: отсоединённая или скрытая в гараже карта — высоты 0.
    const el = made[0].element;
    const shown = () => el.isConnected && !document.querySelector("[data-kw-map-garage]")?.contains(el);
    Object.defineProperty(el, "clientHeight", { get: () => (shown() ? boxH : 0), configurable: true });
    // Отступ шторки ставится, когда высота уже известна (следующее отпускание шторки).
    r.rerender(<Shell onKepgeo bottomInset={421} />);
    await flush();
    r.rerender(<Shell onKepgeo bottomInset={422} />);
    await flush();
    made[0].region = new CoordinateRegion(new Coordinate(48.1, 11.6), new CoordinateSpan(0.045, 0.07));
    r.rerender(<Shell onKepgeo={false} />);
    await flush();
    // Скрытая карта после поворота: MapKit сам раздул регион (спайк: 0.045 → 1.83).
    boxH = 390;
    made[0].region = new CoordinateRegion(new Coordinate(40, 5), new CoordinateSpan(1.83, 2.9));
    r.rerender(<Shell onKepgeo bottomInset={422} />);
    await flush();
    expect(made[0].padding.bottom).toBe(273);
    expect(made[0].region.center).toMatchObject({ latitude: 48.1, longitude: 11.6 });
    // Видимая часть 422 px → 117 px: тот же масштаб, меньший размах.
    expect(made[0].region.span.latitudeDelta).toBeCloseTo((0.045 * 117) / 422, 6);
  });

  it.each([
    ["скрыта (0 px)", 0],
    ["оболочка уже перестраивается (шапка, 494 px)", 494],
  ])("карта выросла без движения шторки (ушла плашка) — на возврате масштаб прежний; на уходе %s", async (_, leavingH) => {
    const observers: (() => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private cb: () => void) {}
        observe() {
          observers.push(this.cb);
        }
        disconnect() {}
      },
    );
    let boxH = 494;
    // На уходе высота уже не та (прод-сборка: страница скрыта или оболочка
    // вставила шапку, 494 вместо 586) — мерить на уходе нельзя.
    let leaving = false;
    const r = render(<Shell onKepgeo bottomInset={292} />);
    await flush();
    const el = made[0].element;
    const shown = () => el.isConnected && !document.querySelector("[data-kw-map-garage]")?.contains(el);
    Object.defineProperty(el, "clientHeight", { get: () => (!shown() ? 0 : leaving ? leavingH : boxH), configurable: true });
    const slot = document.querySelector<HTMLElement>(".kg-map")!;
    Object.defineProperty(slot, "clientHeight", { get: () => boxH, configurable: true });
    r.rerender(<Shell onKepgeo bottomInset={293} />);
    await flush();
    // Плашка сверху закрылась: карта 494 → 586 px, шторка та же.
    boxH = 586;
    act(() => observers.forEach((cb) => cb()));
    made[0].region = new CoordinateRegion(new Coordinate(52.53, 13.42), new CoordinateSpan(0.03, 0.066));
    leaving = true;
    r.rerender(<Shell onKepgeo={false} />);
    await flush();
    leaving = false;
    r.rerender(<Shell onKepgeo bottomInset={293} />);
    await flush();
    expect(made[0].region.span.latitudeDelta).toBeCloseTo(0.03, 6);
  });

  it("соседняя панель грузится (Suspense прячет страницу и снимает layout-эффекты) — та же карта, камера и зоны не дёргаются, выбор остаётся", async () => {
    let wake!: () => void;
    const pending = new Promise<void>((r) => (wake = r));
    let sleeping = false;
    function Panel() {
      if (sleeping) throw pending;
      return null;
    }
    const zones = { zones: [{ id: "z1", name: "Depot", lat: 52.5, lon: 13.4, radiusM: 200 } as never], draft: null, pick: false };
    const page = (suspend: boolean) => (
      <>
        <MapGarage />
        <Suspense fallback={<p>loading</p>}>
          <LiveMap {...props({ picked: "veh_1", zones })} />
          {suspend && <Panel />}
        </Suspense>
      </>
    );
    const r = render(page(false));
    await flush();
    const left = new CoordinateRegion(new Coordinate(48.1, 11.6), new CoordinateSpan(0.02, 0.03));
    made[0].region = left;
    sleeping = true;
    r.rerender(page(true));
    await flush();
    sleeping = false;
    await act(async () => {
      wake();
      await pending;
    });
    await flush();
    expect(made).toHaveLength(1);
    expect(made[0].region.center).toMatchObject({ latitude: 48.1, longitude: 11.6 });
    expect(made[0].overlays.length).toBeGreaterThan(0);
    expect(markerButtons(made[0]).some((b) => b.dataset.on === "1")).toBe(true);
  });

  it("карта построена заново с открытой вкладкой «Зоны» — зоны вписываются в новую карту", async () => {
    const zones = { zones: [{ id: "z1", name: "Depot", lat: 50.1, lon: 8.7, radiusM: 200 } as never], draft: null, pick: false };
    render(<Shell onKepgeo zones={zones} />);
    await flush();
    const canvas = document.createElement("canvas");
    made[0].element.appendChild(canvas);
    act(() => {
      canvas.dispatchEvent(new Event("webglcontextlost"));
    });
    await flush();
    expect(made).toHaveLength(2);
    expect(made[1].region.center.latitude).toBeCloseTo(50.1, 0);
    expect(made[1].overlays.length).toBeGreaterThan(0);
  });

  it("тема сменилась, пока карта в гараже, — на возврате подложка в новой теме", async () => {
    const r = render(<Shell onKepgeo />);
    await flush();
    r.rerender(<Shell onKepgeo={false} />);
    await flush();
    dark = true;
    r.rerender(<Shell onKepgeo />);
    await flush();
    expect(made[0].colorScheme).toBe("dark");
  });

  it("потеря WebGL-контекста на открытом экране — освобождена и сразу построена заново, метки на месте", async () => {
    render(<Shell onKepgeo />);
    await flush();
    const canvas = document.createElement("canvas");
    made[0].element.appendChild(canvas);
    act(() => {
      canvas.dispatchEvent(new Event("webglcontextlost"));
    });
    await flush();
    expect(made[0].destroyed).toBe(true);
    expect(made).toHaveLength(2);
    expect(markerButtons(made[1])).toHaveLength(2);
    expect(document.querySelector(".kg-map")?.contains(made[1].element)).toBe(true);
  });

  it("«Где я» уже отработал — повторное включение карты (Suspense соседней панели) не тащит камеру к старой точке", async () => {
    let wake!: () => void;
    const pending = new Promise<void>((r) => (wake = r));
    let sleeping = false;
    function Panel() {
      if (sleeping) throw pending;
      return null;
    }
    const locateAt = { lat: 50.0, lon: 8.0, at: 1 };
    const page = (suspend: boolean) => (
      <>
        <MapGarage />
        <Suspense fallback={<p>loading</p>}>
          <LiveMap {...props({ locateAt })} />
          {suspend && <Panel />}
        </Suspense>
      </>
    );
    const r = render(page(false));
    await flush();
    expect(made[0].region.center).toMatchObject({ latitude: 50.0, longitude: 8.0 });
    // Человек повёл карту в Гамбург.
    made[0].region = new CoordinateRegion(new Coordinate(53.55, 10.0), new CoordinateSpan(0.02, 0.03));
    sleeping = true;
    r.rerender(page(true));
    await flush();
    sleeping = false;
    await act(async () => {
      wake();
      await pending;
    });
    await flush();
    expect(made).toHaveLength(1);
    expect(made[0].region.center).toMatchObject({ latitude: 53.55, longitude: 10.0 });
  });

  it("«Где я» с новой точкой — камера двигается", async () => {
    const r = render(<Shell onKepgeo locateAt={{ lat: 50.0, lon: 8.0, at: 1 }} />);
    await flush();
    made[0].region = new CoordinateRegion(new Coordinate(53.55, 10.0), new CoordinateSpan(0.02, 0.03));
    r.rerender(<Shell onKepgeo locateAt={{ lat: 48.1, lon: 11.6, at: 2 }} />);
    await flush();
    expect(made[0].region.center).toMatchObject({ latitude: 48.1, longitude: 11.6 });
  });

  it("потеря контекста — новая карта там, где была старая, а не на камере входа", async () => {
    render(<Shell onKepgeo locateAt={{ lat: 50.0, lon: 8.0, at: 1 }} />);
    await flush();
    made[0].region = new CoordinateRegion(new Coordinate(53.55, 10.0), new CoordinateSpan(0.02, 0.03));
    const canvas = document.createElement("canvas");
    made[0].element.appendChild(canvas);
    act(() => {
      canvas.dispatchEvent(new Event("webglcontextlost"));
    });
    await flush();
    expect(made).toHaveLength(2);
    expect(made[1].region.center).toMatchObject({ latitude: 53.55, longitude: 10.0 });
    expect(made[1].region.span.latitudeDelta).toBeCloseTo(0.02, 6);
  });

  it("ни позиции, ни региона, ни машин — вся Германия, а не мировая карта", async () => {
    render(<Shell onKepgeo points={[]} fleet={[]} />);
    await flush();
    expect(made[0].region.center.latitude).toBeCloseTo(51.16, 1);
    expect(made[0].region.center.longitude).toBeCloseTo(10.45, 1);
  });

  it("сверка не прошла (другая фирма/область по ответу маршрута) — освобождена; новая — только с новым владельцем из рендера", async () => {
    const r = render(<Shell onKepgeo />);
    await flush();
    act(() => releaseMap("owner"));
    await flush();
    expect(made[0].destroyed).toBe(true);
    // Со старым владельцем не строим: рендер с новой фирмой ещё в пути.
    r.rerender(<Shell onKepgeo fleet={[...POINTS]} />);
    await flush();
    expect(made).toHaveLength(1);
    r.rerender(<Shell onKepgeo owner={{ ...OWNER, orgId: "org-2" }} />);
    await flush();
    expect(made).toHaveLength(2);
    expect(heldOwner()).toMatchObject({ orgId: "org-2" });
  });

  it.each(["denied", "owner"] as const)("после «%s» нового рендера нет — «Карта не загрузилась» и «Повторить», а не пустое поле", async (reason) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    render(<Shell onKepgeo />);
    await flush();
    act(() => releaseMap(reason));
    await flush();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(RELEASED_STUCK_MS));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    act(() => screen.getByRole("button", { name: "mapRetry" }).click());
    await flush();
    expect(made).toHaveLength(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(document.querySelector(".kg-map")?.contains(made[1].element)).toBe(true);
  });

  it("401/403 — освобождена; заново строится только с новым рендером страницы", async () => {
    const r = render(<Shell onKepgeo />);
    await flush();
    act(() => releaseMap("denied"));
    await flush();
    expect(made[0].destroyed).toBe(true);
    expect(made).toHaveLength(1);
    // router.refresh принёс новый рендер, и экран остался (право вернули) — карта снова есть.
    r.rerender(<Shell onKepgeo fleet={[...POINTS]} />);
    await flush();
    expect(made).toHaveLength(2);
  });

  it("смена фирмы в рендере — старая карта освобождена, новая для новой фирмы", async () => {
    const r = render(<Shell onKepgeo />);
    await flush();
    r.rerender(<Shell onKepgeo owner={{ ...OWNER, orgId: "org-2" }} />);
    await flush();
    expect(made[0].destroyed).toBe(true);
    expect(made).toHaveLength(2);
    expect(heldOwner()).toMatchObject({ orgId: "org-2" });
  });

  it("выход из аккаунта (оболочка размонтирована) — карта освобождена", async () => {
    const r = render(<Shell onKepgeo />);
    await flush();
    r.rerender(<Shell onKepgeo={false} />);
    await flush();
    r.unmount();
    expect(made[0].destroyed).toBe(true);
    expect(heldOwner()).toBeNull();
  });
});
