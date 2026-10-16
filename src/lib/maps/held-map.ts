// Живая карта KEPgeo между вкладками (спек speed 2026-10-16, § 5.4; механизм —
// спайк `2026-10-16-speed-map-host-spike.md`). Одна карта на вкладку браузера:
// уходя с KEPgeo, экран не уничтожает её, а увозит свой контейнер в скрытый
// «гараж» оболочки (`<MapGarage />`, display:none); вернулся — тот же контейнер
// встаёт в слот страницы, с той же камерой и метками, без запросов к Apple.
//
// Модульное состояние без React — как `loading` в `mapkit-client.ts`: экран
// KEPgeo размонтируется, а карта должна пережить его.
//
// Освобождение (уничтожить и забыть): 15 минут без возврата, выход из аккаунта
// (гараж размонтирован), другой владелец (фирма/область — в т.ч. по ответу
// живого маршрута из соседней вкладки), 401/403, потеря WebGL-контекста.
//
// Ловушки спайка, которые держит этот модуль:
//  • слушатели карты читают `handlers.current` — экран, который держит карту
//    сейчас, а не тот, что её создал (иначе нажатие уходит в размонтированный);
//  • скрытую карту не трогаем: перед гаражом снимаем всё, что принадлежит
//    экрану (зоны, трек, черновик, «я»), и выключаем точку Apple «я» — её
//    слежение двигало бы метку на скрытой карте;
//  • пересоздаём в НАШЕМ контейнере: `map.element` — это `.mk-map-view` MapKit,
//    и `destroy()` его удаляет.

/** Чья карта. `scope` — область рендера («org» / «all»). */
export interface MapOwner {
  userId: string;
  orgId: string;
  scope: string;
}

export type ReleaseReason = "idle" | "signout" | "owner" | "denied" | "context-lost";

/** Экран, который держит карту сейчас. */
export interface MapHandlers {
  /** Нажатие на метку машины. */
  onPick(externalId: string): void;
  /** Нажатие на пустую карту (центр зоны) — только в режиме выбора. */
  onTap(lat: number, lon: number): void;
  /** Режим «укажи центр зоны»: метки нажатия не перехватывают. */
  pickMode(): boolean;
  /** Карту освободили, пока экран открыт: построить заново (или ждать рендера). */
  onReleased(reason: ReleaseReason): void;
}

export interface HeldMap {
  map: mapkit.Map;
  /** НАШ div; `map.element` — дочерний `.mk-map-view`. */
  container: HTMLDivElement;
  owner: MapOwner;
  /** Метки машин живут вместе с картой: новый экран не ставит второй комплект. */
  markers: Map<string, { ann: mapkit.Annotation; sig: string }>;
  /** «Весь парк уже вписан» — на возврате не повторять. */
  fitted: boolean;
  /**
   * Камера входа уже отработала на этой карте. Живёт с картой, а не с экраном:
   * повторное «забрать» той же карты (перемонтирование экрана) до эффекта
   * камеры входа не должно её пропустить.
   */
  entryDone: boolean;
  handlers: { current: MapHandlers | null };
  /** Камера в момент ухода в гараж — поставить на возврате (поворот в скрытом виде её «взрывает»). */
  region: mapkit.CoordinateRegion | null;
  /** Видимая (над шторкой) высота карты, для которой посчитан текущий размах. */
  visibleH: number | null;
}

/** Без возврата дольше — освободить: скрытая карта стоит ~5 МБ кучи и ~10 МБ видеопамяти. */
export const IDLE_RELEASE_MS = 15 * 60_000;

let held: HeldMap | null = null;
let garage: HTMLElement | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;

function clearIdle() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
}

export function sameOwner(a: MapOwner | null, b: MapOwner): boolean {
  return a !== null && a.userId === b.userId && a.orgId === b.orgId && a.scope === b.scope;
}

/** Чья карта держится сейчас (null — карты нет). */
export function heldOwner(): MapOwner | null {
  return held?.owner ?? null;
}

/** Есть ли для этого владельца живая карта: экран на входе знает, что это возврат. */
export function isHeldFor(owner: MapOwner): boolean {
  return sameOwner(heldOwner(), owner);
}

/** Гараж оболочки: скрытый узел, куда уезжает контейнер карты. null — гаража нет. */
export function registerGarage(el: HTMLElement | null): void {
  garage = el;
}

/**
 * KEPgeo на входе: та же карта, если владелец совпал; иначе освободить старую и
 * построить новую в своём контейнере внутри `slot`.
 */
export function claimMap(
  slot: HTMLElement,
  owner: MapOwner,
  create: (container: HTMLDivElement) => mapkit.Map,
  handlers: MapHandlers,
): { held: HeldMap; reused: boolean } {
  clearIdle();
  if (held && !sameOwner(held.owner, owner)) releaseMap("owner");
  if (held) {
    if (held.container.parentElement !== slot) slot.appendChild(held.container);
    held.handlers.current = handlers;
    return { held, reused: true };
  }
  const container = document.createElement("div");
  container.style.width = "100%";
  container.style.height = "100%";
  slot.appendChild(container);
  const map = create(container);
  const h: HeldMap = {
    map,
    container,
    owner: { userId: owner.userId, orgId: owner.orgId, scope: owner.scope },
    markers: new Map(),
    fitted: false,
    entryDone: false,
    handlers: { current: handlers },
    region: null,
    visibleH: null,
  };
  map.addEventListener("single-tap", (e) => {
    const hs = h.handlers.current;
    if (!hs?.pickMode()) return;
    // В типах пакета у события нет pointOnPage, хотя MapKit его передаёт.
    const c = map.convertPointOnPageToCoordinate((e as unknown as { pointOnPage: DOMPoint }).pointOnPage);
    hs.onTap(c.latitude, c.longitude);
  });
  // Потеря контекста под нехваткой памяти: MapKit `preventDefault()` не зовёт,
  // браузер контекст не вернёт — подложка останется пустой. Событие не
  // всплывает, поэтому ловим на погружении (холсты MapKit строит позже).
  container.addEventListener(
    "webglcontextlost",
    () => {
      if (held === h) releaseMap("context-lost");
    },
    true,
  );
  held = h;
  return { held: h, reused: false };
}

/**
 * KEPgeo на выходе: снять всё, что принадлежит экрану, запомнить камеру,
 * увезти контейнер в гараж и завести таймер 15 минут. Гаража нет — освободить.
 * `handlers` — экран, который отдаёт: если карту уже забрал другой (два экрана
 * KEPgeo наложились при переходе), поздний уход первого её не трогает.
 */
export function returnMap(h: HeldMap, handlers: MapHandlers): void {
  if (held !== h || h.handlers.current !== handlers) return;
  h.handlers.current = null;
  const m = h.map;
  // Видимую высоту здесь не меряем: на уходе оболочка уже перестраивается
  // (появилась шапка — карта на кадр ниже), и замер врал бы. Её ведёт экран,
  // пока карта на виду (`visibleH`); камеру MapKit на этот кадр не трогает.
  h.region = m.region ?? null;
  m.showsUserLocation = false;
  const keep = new Set<mapkit.Annotation>([...h.markers.values()].map((x) => x.ann));
  const foreign = (m.annotations ?? []).filter((a) => !keep.has(a));
  if (foreign.length) m.removeAnnotations(foreign);
  if (m.overlays?.length) m.removeOverlays([...m.overlays]);
  if (!garage) {
    releaseMap("idle");
    return;
  }
  garage.appendChild(h.container);
  clearIdle();
  idleTimer = setTimeout(() => releaseMap("idle"), IDLE_RELEASE_MS);
}

/** Уничтожить и забыть. Экран, который держит карту, узнаёт об этом через `onReleased`. */
export function releaseMap(reason: ReleaseReason): void {
  clearIdle();
  const h = held;
  if (!h) return;
  held = null;
  const hs = h.handlers.current;
  h.handlers.current = null;
  // Контекст потерян на открытом экране — камера последнего кадра нужна
  // пересборке (экран встанет туда же, а не на камеру входа).
  if (reason === "context-lost") {
    try {
      h.region = h.map.region ?? h.region;
    } catch {
      // Регион не прочитать — останется тот, что был.
    }
  }
  try {
    h.map.destroy();
  } catch {
    // Карта уже разрушена (потеря контекста) — забываем всё равно.
  }
  h.markers.clear();
  h.container.remove();
  hs?.onReleased(reason);
}
