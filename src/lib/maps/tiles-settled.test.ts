// Сторож первой порции плиток: когда холст карты можно показывать (вместо серой сетки Apple).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  coverUntilTiles,
  isMapkitResource,
  isMapTile,
  TILES_BACK_FIRST_MS,
  TILES_BLIND_MS,
  TILES_CAP_MS,
  TILES_IDLE_MS,
  TILES_QUIET_MAX_MS,
  TILES_QUIET_MIN_MS,
  TILES_SWAP_CAP_MS,
  TILES_SWAP_IDLE_MS,
  tilesQuietMs,
  whenTilesSettle,
} from "./tiles-settled";

// Основа: суша обычной карты и снимок спутника. Сняты с живой карты 18.11.2026.
const LAND = "https://cdn.apple-mapkit.com/ti/tile?style=0&size=2&x=550&y=335&z=10&scale=2&lang=de&v=1";
const SAT = "https://sat-cdn.apple-mapkit.com/tile?style=7&size=2&x=550&y=335&z=10&scale=2&v=1";
// Слои поверх основы — их не ждём.
const ROADS = "https://cdn.apple-mapkit.com/md/v1/vtile?x=550&y=335&z=10&scale=2&style=1&v=1&type=road&lang=de";
const LABELS = "https://cdn.apple-mapkit.com/md/v1/ttile?x=550&y=335&z=10&scale=2&v=1&accessKey=k";
const SCRIPT = "https://cdn.apple-mapkit.com/ti/csr/1.x.x/mk-csr.js?mapkitVersion=5.81.72";

type Entry = { name: string; duration: number };
let emit: ((entries: Entry[]) => void) | null = null;
let disconnected = 0;

/** Наблюдатель Resource Timing: тест сам «присылает» записи. */
function stubObserver() {
  vi.stubGlobal(
    "PerformanceObserver",
    class {
      constructor(cb: (list: { getEntries: () => Entry[] }) => void) {
        emit = (entries) => cb({ getEntries: () => entries });
      }
      observe() {}
      disconnect() {
        disconnected++;
      }
    },
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  emit = null;
  disconnected = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("адреса MapKit", () => {
  it("плитка основы — суша и снимок; дороги, подписи и скрипты — нет", () => {
    expect(isMapTile(LAND)).toBe(true);
    expect(isMapTile(SAT)).toBe(true);
    expect(isMapTile(ROADS)).toBe(false);
    expect(isMapTile(LABELS)).toBe(false);
    expect(isMapTile(SCRIPT)).toBe(false);
    expect(isMapTile("https://cdn.apple-mapkit.com/md/v1/icon?name=x")).toBe(false);
  });

  it("чужой сайт с похожим путём плиткой не считается", () => {
    expect(isMapTile("https://evil.example/ti/tile?x=1")).toBe(false);
    expect(isMapTile("https://apple-mapkit.com.evil.example/ti/tile?x=1")).toBe(false);
    expect(isMapkitResource("https://evil.example/apple-mapkit.com/x")).toBe(false);
    expect(isMapkitResource(SCRIPT)).toBe(true);
  });
});

describe("tilesQuietMs", () => {
  it("быстрая сеть — минимум; медленная — дольше, по самой долгой плитке; не выше потолка", () => {
    expect(tilesQuietMs(0)).toBe(TILES_QUIET_MIN_MS);
    expect(tilesQuietMs(60)).toBe(TILES_QUIET_MIN_MS);
    expect(tilesQuietMs(700)).toBe(420);
    expect(tilesQuietMs(5_000)).toBe(TILES_QUIET_MAX_MS);
  });
});

describe("whenTilesSettle: новая карта", () => {
  it("суша пришла и затихла — показываем после тишины, не раньше", () => {
    stubObserver();
    const done = vi.fn();
    whenTilesSettle(done);
    vi.advanceTimersByTime(500);
    emit!([{ name: LAND, duration: 40 }]);
    vi.advanceTimersByTime(TILES_QUIET_MIN_MS - 1);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(done).toHaveBeenCalledTimes(1);
    expect(disconnected).toBe(1);
  });

  it("дороги и подписи догружаются ещё секунды — их не ждём (так карта открывалась 4,9 с)", () => {
    stubObserver();
    const done = vi.fn();
    whenTilesSettle(done);
    vi.advanceTimersByTime(500);
    emit!([{ name: LAND, duration: 40 }]);
    // Слои поверх основы идут и идут — тишину после основы они не сбивают.
    for (let i = 0; i < 2; i++) {
      vi.advanceTimersByTime(100);
      emit!([{ name: ROADS, duration: 300 }, { name: LABELS, duration: 300 }]);
    }
    vi.advanceTimersByTime(TILES_QUIET_MIN_MS - 200);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("плитки основы идут одна за другой — каждая отодвигает показ", () => {
    stubObserver();
    const done = vi.fn();
    whenTilesSettle(done);
    emit!([{ name: LAND, duration: 40 }]);
    vi.advanceTimersByTime(200);
    emit!([{ name: LAND, duration: 40 }]);
    vi.advanceTimersByTime(200);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(50);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("медленная сеть: следующую плитку ждём дольше", () => {
    stubObserver();
    const done = vi.fn();
    whenTilesSettle(done);
    emit!([{ name: LAND, duration: 1_000 }]);
    vi.advanceTimersByTime(TILES_QUIET_MIN_MS + 100);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(600 - TILES_QUIET_MIN_MS - 100);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("движок грузится (скрипты, значки), основы ещё нет — ждём, пока запросы идут", () => {
    stubObserver();
    const done = vi.fn();
    whenTilesSettle(done);
    // Каждую секунду что-то приходит: отсчёт «ничего не приходит» начинается заново.
    for (let i = 0; i < 4; i++) {
      vi.advanceTimersByTime(1_000);
      emit!([{ name: i === 0 ? SCRIPT : LABELS, duration: 900 }]);
    }
    expect(done).not.toHaveBeenCalled();
    emit!([{ name: LAND, duration: 40 }]);
    vi.advanceTimersByTime(TILES_QUIET_MIN_MS);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("запросы MapKit прошли и стихли, а основы нет (она в памяти карты) — показываем через 1,5 с", () => {
    stubObserver();
    const done = vi.fn();
    whenTilesSettle(done);
    vi.advanceTimersByTime(400);
    emit!([{ name: LABELS, duration: 50 }]);
    vi.advanceTimersByTime(TILES_IDLE_MS - 1);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("с адресов MapKit не пришло ничего — показываем через 1,5 с, не дожидаясь потолка", () => {
    stubObserver();
    const done = vi.fn();
    whenTilesSettle(done);
    emit!([{ name: "https://kepwise.de/api/kepgeo/live", duration: 80 }]);
    vi.advanceTimersByTime(TILES_IDLE_MS - 1);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("плитки основы идут без конца — потолок", () => {
    stubObserver();
    const done = vi.fn();
    whenTilesSettle(done);
    for (let t = 0; t < TILES_CAP_MS; t += 100) {
      emit!([{ name: LAND, duration: 30 }]);
      vi.advanceTimersByTime(100);
    }
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("отмена — `done` не зовётся ни по плиткам, ни по потолку", () => {
    stubObserver();
    const done = vi.fn();
    const cancel = whenTilesSettle(done);
    emit!([{ name: LAND, duration: 30 }]);
    cancel();
    emit!([{ name: LAND, duration: 30 }]);
    vi.advanceTimersByTime(TILES_CAP_MS * 2);
    expect(done).not.toHaveBeenCalled();
    expect(disconnected).toBe(1);
  });

  it("браузер без наблюдателя — фиксированная пауза", () => {
    vi.stubGlobal("PerformanceObserver", undefined);
    const done = vi.fn();
    whenTilesSettle(done);
    vi.advanceTimersByTime(TILES_BLIND_MS - 1);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(done).toHaveBeenCalledTimes(1);
  });
});

describe("whenTilesSettle: подложку показываем впервые (swap)", () => {
  it("спутник: снимок приходит после дорог и подписей — ждём его, пока MapKit что-то получает", () => {
    stubObserver();
    const done = vi.fn();
    whenTilesSettle(done, "swap");
    // Замер 18.11: дороги с 0,2 по 1,3 с, значки до 1,4 с, снимок — с 1,47 с.
    for (let t = 200; t <= 1_400; t += 200) {
      vi.advanceTimersByTime(200);
      emit!([{ name: ROADS, duration: 120 }]);
    }
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(80);
    emit!([{ name: SAT, duration: 150 }]);
    vi.advanceTimersByTime(TILES_QUIET_MIN_MS - 1);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("MapKit стих на секунду, основы так и нет — показываем, не дожидаясь потолка", () => {
    stubObserver();
    const done = vi.fn();
    whenTilesSettle(done, "swap");
    emit!([{ name: ROADS, duration: 100 }]);
    vi.advanceTimersByTime(TILES_SWAP_IDLE_MS - 1);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("свой потолок короче, чем у новой карты", () => {
    stubObserver();
    const done = vi.fn();
    whenTilesSettle(done, "swap");
    for (let t = 0; t < TILES_SWAP_CAP_MS; t += 100) {
      emit!([{ name: SAT, duration: 30 }]);
      vi.advanceTimersByTime(100);
    }
    expect(done).toHaveBeenCalledTimes(1);
    expect(TILES_SWAP_CAP_MS).toBeLessThan(TILES_CAP_MS);
  });
});

describe("whenTilesSettle: возврат к уже показанной подложке (back)", () => {
  it("основа в памяти карты, запросов плиток нет — показываем через 350 мс, а не через потолок", () => {
    stubObserver();
    const done = vi.fn();
    whenTilesSettle(done, "back");
    // Мелкие запросы идут (подписи, щитки) — показ они не задерживают. Так было 17.11:
    // повторное «карта ↔ спутник» держало холст скрытым 8 с на каждое нажатие.
    emit!([{ name: LABELS, duration: 40 }, { name: ROADS, duration: 40 }]);
    vi.advanceTimersByTime(TILES_BACK_FIRST_MS - 1);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("карту успели сдвинуть — основа запрошена и приходит: ждём, пока затихнет", () => {
    stubObserver();
    const done = vi.fn();
    whenTilesSettle(done, "back");
    vi.advanceTimersByTime(200);
    emit!([{ name: SAT, duration: 150 }]);
    // Срок «первая плитка за 350 мс» прошёл бы на 350-й мс — но плитка уже была.
    vi.advanceTimersByTime(200);
    expect(done).not.toHaveBeenCalled();
    emit!([{ name: SAT, duration: 150 }]);
    vi.advanceTimersByTime(TILES_QUIET_MIN_MS - 1);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("браузер без наблюдателя — та же короткая пауза", () => {
    vi.stubGlobal("PerformanceObserver", undefined);
    const done = vi.fn();
    whenTilesSettle(done, "back");
    vi.advanceTimersByTime(TILES_BACK_FIRST_MS);
    expect(done).toHaveBeenCalledTimes(1);
  });
});

describe("coverUntilTiles", () => {
  it("отметка «ждём» сразу, «готово» после плиток; отмена снимает отметку", () => {
    stubObserver();
    const box = document.createElement("div");
    const uncover = coverUntilTiles(box);
    expect(box.getAttribute("data-kw-tiles")).toBe("wait");
    emit!([{ name: LAND, duration: 30 }]);
    vi.advanceTimersByTime(TILES_QUIET_MIN_MS);
    expect(box.getAttribute("data-kw-tiles")).toBe("ok");
    uncover();
    expect(box.hasAttribute("data-kw-tiles")).toBe(false);
  });

  it("отменили раньше плиток — отметки нет и позже она не появится", () => {
    stubObserver();
    const box = document.createElement("div");
    const uncover = coverUntilTiles(box);
    uncover();
    vi.advanceTimersByTime(TILES_CAP_MS * 2);
    expect(box.hasAttribute("data-kw-tiles")).toBe(false);
  });

  it("`onShown` — один раз, когда ожидание кончилось само, и уже при открытом холсте", () => {
    stubObserver();
    const box = document.createElement("div");
    const states: (string | null)[] = [];
    const uncover = coverUntilTiles(box, "swap", () => states.push(box.getAttribute("data-kw-tiles")));
    expect(states).toEqual([]);
    emit!([{ name: SAT, duration: 30 }]);
    vi.advanceTimersByTime(TILES_QUIET_MIN_MS);
    expect(states).toEqual(["ok"]);
    uncover();
    vi.advanceTimersByTime(TILES_CAP_MS * 2);
    expect(states).toEqual(["ok"]);
  });

  it("ожидание оборвали — `onShown` не зовётся: плитки могли не дойти", () => {
    stubObserver();
    const box = document.createElement("div");
    const onShown = vi.fn();
    const uncover = coverUntilTiles(box, "swap", onShown);
    uncover();
    emit?.([{ name: SAT, duration: 30 }]);
    vi.advanceTimersByTime(TILES_CAP_MS * 2);
    expect(onShown).not.toHaveBeenCalled();
  });
});
