// Живая карта между вкладками (спек speed § 5.4, спайк 16.10): хранилище одной
// карты на вкладку браузера. MapKit здесь не нужен — карта-заглушка с теми
// полями, что трогает хранилище.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claimMap, heldOwner, IDLE_RELEASE_MS, isHeldFor, registerGarage, releaseMap, returnMap, type MapHandlers } from "./held-map";

type Listener = (e: unknown) => void;

function fakeMap(container: HTMLDivElement) {
  const element = document.createElement("div");
  element.className = "mk-map-view";
  container.appendChild(element);
  const listeners = new Map<string, Listener[]>();
  const m = {
    element,
    region: { center: { latitude: 52.5, longitude: 13.4 }, span: { latitudeDelta: 0.045, longitudeDelta: 0.07 } },
    padding: { top: 0, right: 0, bottom: 300, left: 0 },
    annotations: [] as unknown[],
    overlays: [] as unknown[],
    showsUserLocation: true,
    destroyed: false,
    addEventListener: (type: string, fn: Listener) => listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    fire: (type: string, e: unknown) => (listeners.get(type) ?? []).forEach((fn) => fn(e)),
    removeAnnotations: vi.fn((list: unknown[]) => {
      m.annotations = m.annotations.filter((a) => !list.includes(a));
    }),
    removeOverlays: vi.fn((list: unknown[]) => {
      m.overlays = m.overlays.filter((o) => !list.includes(o));
    }),
    convertPointOnPageToCoordinate: () => ({ latitude: 52.1, longitude: 13.1 }),
    destroy: vi.fn(() => {
      m.destroyed = true;
      element.remove();
    }),
  };
  return m;
}
type FakeMap = ReturnType<typeof fakeMap>;

const OWNER = { userId: "u1", orgId: "org-1", scope: "org" };

function handlers(over: Partial<MapHandlers> = {}): MapHandlers & { [K in keyof MapHandlers]: ReturnType<typeof vi.fn> } {
  return {
    onPick: vi.fn(),
    onTap: vi.fn(),
    pickMode: vi.fn(() => false),
    onReleased: vi.fn(),
    ...over,
  } as never;
}

let slot: HTMLDivElement;
let garage: HTMLDivElement;
let made: FakeMap[];
const create = (c: HTMLDivElement) => {
  const m = fakeMap(c);
  made.push(m);
  return m as unknown as mapkit.Map;
};

beforeEach(() => {
  slot = document.createElement("div");
  garage = document.createElement("div");
  document.body.append(slot, garage);
  registerGarage(garage);
  made = [];
});
afterEach(() => {
  releaseMap("signout");
  registerGarage(null);
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe("held-map: карта переживает уход с KEPgeo", () => {
  it("уход и возврат того же человека — та же карта, без нового экземпляра", () => {
    const first = claimMap(slot, OWNER, create, handlers());
    expect(first.reused).toBe(false);
    returnMap(first.held, first.held.handlers.current!);
    expect(garage.contains(first.held.container)).toBe(true);
    expect(slot.contains(first.held.container)).toBe(false);

    const slot2 = document.createElement("div");
    document.body.append(slot2);
    const again = claimMap(slot2, OWNER, create, handlers());
    expect(again.reused).toBe(true);
    expect(again.held.map).toBe(first.held.map);
    expect(slot2.contains(again.held.container)).toBe(true);
    expect(made).toHaveLength(1);
    expect(isHeldFor(OWNER)).toBe(true);
  });

  it("в гараже: снято всё экранное (зоны, трек, «я»), метки машин остаются, точка Apple выключена", () => {
    const { held } = claimMap(slot, OWNER, create, handlers());
    const m = made[0];
    const marker = { id: "marker" };
    const zonePin = { id: "pin" };
    m.annotations = [marker, zonePin];
    m.overlays = [{ id: "zone" }, { id: "track" }];
    held.markers.set("veh_1", { ann: marker as unknown as mapkit.Annotation, sig: "s" });
    returnMap(held, held.handlers.current!);
    expect(m.annotations).toEqual([marker]);
    expect(m.overlays).toEqual([]);
    expect(m.showsUserLocation).toBe(false);
    expect(held.handlers.current).toBeNull();
    expect(held.region).toBe(m.region);
  });

  it("15 минут без возврата — карта освобождена", () => {
    vi.useFakeTimers();
    const { held } = claimMap(slot, OWNER, create, handlers());
    returnMap(held, held.handlers.current!);
    vi.advanceTimersByTime(IDLE_RELEASE_MS - 1);
    expect(made[0].destroy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(made[0].destroy).toHaveBeenCalledTimes(1);
    expect(heldOwner()).toBeNull();
    expect(garage.childElementCount).toBe(0);
  });

  it("вернулся до 15 минут — таймер снят, карта жива и дальше", () => {
    vi.useFakeTimers();
    const first = claimMap(slot, OWNER, create, handlers());
    returnMap(first.held, first.held.handlers.current!);
    vi.advanceTimersByTime(IDLE_RELEASE_MS - 1_000);
    claimMap(slot, OWNER, create, handlers());
    vi.advanceTimersByTime(IDLE_RELEASE_MS * 2);
    expect(made[0].destroy).not.toHaveBeenCalled();
  });

  it.each([
    ["другая фирма", { ...OWNER, orgId: "org-2" }],
    ["другая область", { ...OWNER, scope: "all" }],
    ["другой человек", { ...OWNER, userId: "u2" }],
  ])("%s — старая освобождена, построена новая", (_, owner) => {
    const first = claimMap(slot, OWNER, create, handlers());
    returnMap(first.held, first.held.handlers.current!);
    const next = claimMap(slot, owner, create, handlers());
    expect(next.reused).toBe(false);
    expect(made[0].destroy).toHaveBeenCalled();
    expect(made).toHaveLength(2);
    expect(garage.childElementCount).toBe(0);
  });

  it("гаража нет (KEPgeo выключен) — уход освобождает карту", () => {
    registerGarage(null);
    const { held } = claimMap(slot, OWNER, create, handlers());
    returnMap(held, held.handlers.current!);
    expect(made[0].destroy).toHaveBeenCalled();
    expect(heldOwner()).toBeNull();
  });

  it("освобождение, пока экран открыт, — экран узнаёт причину; контейнер убран", () => {
    const h = handlers();
    const { held } = claimMap(slot, OWNER, create, h);
    releaseMap("denied");
    expect(h.onReleased).toHaveBeenCalledWith("denied");
    expect(slot.contains(held.container)).toBe(false);
    expect(held.markers.size).toBe(0);
    // Поздний уход освобождённой карты ничего не ломает и в гараж её не везёт.
    returnMap(held, h);
    expect(garage.childElementCount).toBe(0);
  });

  it("потеря WebGL-контекста на холсте внутри — освобождена с причиной context-lost", () => {
    const h = handlers();
    const { held } = claimMap(slot, OWNER, create, h);
    const canvas = document.createElement("canvas");
    made[0].element.appendChild(canvas);
    canvas.dispatchEvent(new Event("webglcontextlost"));
    expect(made[0].destroy).toHaveBeenCalled();
    expect(h.onReleased).toHaveBeenCalledWith("context-lost");
    expect(heldOwner()).toBeNull();
    expect(slot.contains(held.container)).toBe(false);
  });

  it("нажатие на карту уходит экрану, который держит её сейчас, а не тому, что её создал", () => {
    const first = handlers({ pickMode: vi.fn(() => true) });
    const { held } = claimMap(slot, OWNER, create, first);
    returnMap(held, first);
    // В гараже нажатие никуда не уходит.
    made[0].fire("single-tap", { pointOnPage: { x: 1, y: 1 } });
    const second = handlers({ pickMode: vi.fn(() => true) });
    claimMap(slot, OWNER, create, second);
    made[0].fire("single-tap", { pointOnPage: { x: 1, y: 1 } });
    expect(first.onTap).not.toHaveBeenCalled();
    expect(second.onTap).toHaveBeenCalledWith(52.1, 13.1);
  });

  it("два экрана KEPgeo наложились: поздний уход первого не увозит карту второго", () => {
    const a = handlers();
    const { held } = claimMap(slot, OWNER, create, a);
    const slot2 = document.createElement("div");
    document.body.append(slot2);
    const b = handlers();
    claimMap(slot2, OWNER, create, b);
    returnMap(held, a);
    expect(slot2.contains(held.container)).toBe(true);
    expect(held.handlers.current).toBe(b);
    expect(garage.childElementCount).toBe(0);
    returnMap(held, b);
    expect(garage.contains(held.container)).toBe(true);
  });
});
