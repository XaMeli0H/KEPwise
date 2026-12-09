"use client";

// Своя позиция для карт (спек 2026-10-16, § 5.3). Два пути:
//
// - Приложение с плагином `Geolocation` (сборка 1.0 (3)+): разрешение iOS
//   «При использовании» спрашивает плагин — один раз на всё приложение, iOS его
//   помнит. `navigator.geolocation` в WKWebView спрашивал бы заново каждый запуск.
// - Браузер и старые сборки приложения без плагина: `navigator.geolocation`.
//   Сам, без нажатия, спрашиваем только когда Permissions API отвечает `prompt`
//   (или его нет) и на этом устройстве ещё не спрашивали; `denied` — молчим.
//   «На устройстве», а не «во вкладке» — с 09.12 (просьба владельца): сайт,
//   установленный на телефон с экрана «Домой», каждый запуск — новая вкладка,
//   iOS ответа не помнит, и вопрос вылезал при каждом входе. Теперь сами
//   спрашиваем один раз; дальше точку «я» даёт кнопка «Где я». В
//   старой сборке приложения сами — только при `granted` (WKWebView без
//   плагина спрашивал бы каждый запуск).
//   Нажатие человека («Где я», «Место по GPS») спрашивает всегда — решает браузер.
//
// Позиция живёт только в памяти страницы: на сервер не уходит и нигде не
// хранится (последний регион карты — отдельная история, `last-region.ts`).
import { useCallback, useEffect, useState } from "react";
import { lastUserInputAt } from "@/lib/activity/user-input";
import { callNative, hasNativePlugin, isNativeApp, watchNative } from "@/lib/native/bridge";

export type MyPosition = { lat: number; lon: number; accuracy: number };
export type GeoPermission = "granted" | "denied" | "prompt" | "unknown";

const PLUGIN = "Geolocation";
/** На этом устройстве уже спрашивали сами (без нажатия) — второй раз не спрашиваем. */
const ASKED_KEY = "kw-geo-asked";

type NativePosition = { coords?: { latitude?: number; longitude?: number; accuracy?: number } };

/** Позиция идёт через нативный плагин (приложение новой сборки). */
export function usesNativeGeo(): boolean {
  return isNativeApp() && hasNativePlugin(PLUGIN);
}

function fromCoords(c: { latitude?: number; longitude?: number; accuracy?: number } | undefined): MyPosition | null {
  if (!c || typeof c.latitude !== "number" || typeof c.longitude !== "number") return null;
  if (!Number.isFinite(c.latitude) || !Number.isFinite(c.longitude)) return null;
  return { lat: c.latitude, lon: c.longitude, accuracy: typeof c.accuracy === "number" ? c.accuracy : 0 };
}

function normalize(state: unknown): GeoPermission {
  if (state === "granted" || state === "denied") return state;
  if (state === "prompt" || state === "prompt-with-rationale") return "prompt";
  return "unknown";
}

async function nativePermission(): Promise<GeoPermission> {
  try {
    const r = await callNative<{ location?: string }>(PLUGIN, "checkPermissions");
    return normalize(r?.location);
  } catch {
    // Службы геолокации выключены целиком — плагин отказывает уже на проверке.
    return "denied";
  }
}

async function browserPermission(): Promise<GeoPermission> {
  try {
    const s = await navigator.permissions?.query({ name: "geolocation" });
    return s ? normalize(s.state) : "unknown";
  } catch {
    return "unknown";
  }
}

/** Разрешение на геоданные: в приложении — у плагина, в браузере — Permissions API. */
export function geoPermission(): Promise<GeoPermission> {
  return usesNativeGeo() ? nativePermission() : browserPermission();
}

function askedBefore(): boolean {
  try {
    return localStorage.getItem(ASKED_KEY) === "1";
  } catch {
    return false;
  }
}

function markAsked(): void {
  try {
    localStorage.setItem(ASKED_KEY, "1");
  } catch {
    // Хранилище закрыто — спросим ещё раз при следующем входе, не страшно.
  }
}

export type MyPositionOptions = {
  /** Человек нажал кнопку сам — спрашиваем, даже если на устройстве уже спрашивали. */
  explicit?: boolean;
  timeout?: number;
  /** Насколько старую точку можно взять из кэша, мс. */
  maximumAge?: number;
};

async function nativePosition(o: Required<Omit<MyPositionOptions, "explicit">>): Promise<MyPosition | null> {
  let perm = await nativePermission();
  if (perm === "prompt" || perm === "unknown") {
    try {
      const r = await callNative<{ location?: string }>(PLUGIN, "requestPermissions");
      perm = normalize(r?.location);
    } catch {
      return null;
    }
  }
  if (perm !== "granted") return null;
  try {
    const r = await callNative<NativePosition>(PLUGIN, "getCurrentPosition", {
      enableHighAccuracy: true,
      timeout: o.timeout,
      maximumAge: o.maximumAge,
    });
    return fromCoords(r?.coords);
  } catch {
    return null;
  }
}

async function browserPosition(o: Required<MyPositionOptions>): Promise<MyPosition | null> {
  if (typeof navigator === "undefined" || !navigator.geolocation) return null;
  if (!o.explicit) {
    const perm = await browserPermission();
    if (perm === "denied") return null;
    // Старая сборка приложения без плагина: WKWebView не помнит ответ между
    // запусками, и вопрос «при входе» вылезал бы каждый запуск. Сами — только
    // при уже данном разрешении; спросить может лишь нажатие «Где я».
    if (isNativeApp() && perm !== "granted") return null;
    if (perm !== "granted") {
      if (askedBefore()) return null;
      markAsked();
    }
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (p) => resolve(fromCoords(p.coords)),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: o.timeout, maximumAge: o.maximumAge },
    );
  });
}

/**
 * Где я сейчас. null — нет разрешения, нет сигнала или не дождались; причину
 * не различаем (кнопкам хватает «не получилось», а запрет видно `geoPermission`).
 */
export async function getMyPosition(opts: MyPositionOptions = {}): Promise<MyPosition | null> {
  const o = { explicit: opts.explicit ?? false, timeout: opts.timeout ?? 8_000, maximumAge: opts.maximumAge ?? 60_000 };
  if (!usesNativeGeo()) return browserPosition(o);
  const p = await nativePosition(o);
  // Человек мог только что ответить iOS «Не разрешать»: у плагина нет события
  // смены разрешения (в браузере его даёт Permissions API) — просим перечитать.
  if (!p) for (const l of recheckListeners) l();
  return p;
}

/** Подписчики «разрешение могло измениться» — `useGeoDenied` в приложении. */
const recheckListeners = new Set<() => void>();

/**
 * Запретил ли человек геоданные: в приложении — разрешение iOS у плагина
 * (при входе и после каждого пустого `getMyPosition`), иначе — Permissions API
 * сайта с его событием `change`. Нет API или ответа — false.
 */
export function useGeoDenied(nativeGeo: boolean): boolean {
  const [denied, setDenied] = useState(false);
  useEffect(() => {
    let alive = true;
    if (nativeGeo) {
      const read = () => void nativePermission().then((p) => alive && setDenied(p === "denied"));
      read();
      recheckListeners.add(read);
      return () => {
        alive = false;
        recheckListeners.delete(read);
      };
    }
    let status: PermissionStatus | null = null;
    const sync = () => alive && status && setDenied(status.state === "denied");
    navigator.permissions
      ?.query({ name: "geolocation" })
      .then((s) => {
        status = s;
        sync();
        s.addEventListener("change", sync);
      })
      .catch(() => {});
    return () => {
      alive = false;
      status?.removeEventListener("change", sync);
    };
  }, [nativeGeo]);
  return denied;
}

/**
 * Своя позиция экрана карты: при входе спрашиваем сами, «Где я» — по нажатию.
 * `fix` — последняя точка (метка «я»), `cameraAt` — куда встать камере.
 *
 * Камера по точке входа — только если человек после входа карту не трогал
 * (`lastUserInputAt`): сам повёл карту, пока GPS думал, — прыжок «на меня»
 * раздражает; точка всё равно появляется. Ответ на вопрос iOS/браузера вводом
 * страницы не считается — системный диалог в DOM событий не шлёт. «Где я»
 * двигает камеру всегда.
 *
 * `cameraOnEntry: false` — карта вернулась живой из гаража (`held-map.ts`):
 * камера там, где человек её оставил, и точка входа её не двигает (сама точка
 * «я» появляется как обычно).
 */
export function useMyPosition(
  enabled: boolean,
  { cameraOnEntry = true }: { cameraOnEntry?: boolean } = {},
): {
  fix: MyPosition | null;
  cameraAt: { lat: number; lon: number; at: number } | null;
  locate: () => Promise<"ok" | "denied" | "none">;
} {
  const [fix, setFix] = useState<MyPosition | null>(null);
  const [cameraAt, setCameraAt] = useState<{ lat: number; lon: number; at: number } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    // Точка отсчёта — после всех эффектов этого входа: экран сам отмечает
    // «открытие — тоже действие» (`markUserInput` при монтировании), и это не
    // ввод человека по карте.
    let baseline = Number.POSITIVE_INFINITY;
    queueMicrotask(() => {
      baseline = lastUserInputAt();
    });
    void getMyPosition().then((p) => {
      if (!alive || !p) return;
      setFix(p);
      if (cameraOnEntry && lastUserInputAt() <= baseline) setCameraAt({ lat: p.lat, lon: p.lon, at: Date.now() });
    });
    return () => {
      alive = false;
    };
    // Вход — один на монтирование: признак возврата читается в его начале.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);
  const locate = useCallback(async () => {
    const p = await getMyPosition({ explicit: true, maximumAge: 10_000 });
    if (p) {
      setFix(p);
      setCameraAt({ lat: p.lat, lon: p.lon, at: Date.now() });
      return "ok" as const;
    }
    return (await geoPermission()) === "denied" ? ("denied" as const) : ("none" as const);
  }, []);
  return { fix, cameraAt, locate };
}

const WATCH = { enableHighAccuracy: true, timeout: 20_000, maximumAge: 10_000 };
const WATCH_RETRY_MIN_MS = 5_000;
const WATCH_RETRY_MAX_MS = 30_000;

/**
 * Таймаут слежения у плагина: он при этом снимает ВСЕ подписки
 * (`GeolocationCallbackManager.sendError(.timeout)`), и без новой точка «я» замрёт.
 */
function isWatchTimeout(err: unknown): boolean {
  const e = err as { code?: unknown; message?: unknown } | null;
  return (typeof e?.code === "string" && e.code.endsWith("GLOC-0010")) || (typeof e?.message === "string" && /in time/i.test(e.message));
}

/**
 * Следить за своей позицией, пока `active` (экран видим). Не спрашивает сам:
 * включать после того, как `getMyPosition` вернул точку, — иначе watch-метод
 * задал бы вопрос iOS/браузера в обход правила «один раз при входе».
 */
export function useMyLocation(active: boolean): MyPosition | null {
  const [pos, setPos] = useState<MyPosition | null>(null);
  useEffect(() => {
    if (!active) return;
    let alive = true;
    let stop: (() => void) | null = null;
    const take = (p: MyPosition | null) => {
      if (alive && p) setPos(p);
    };
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    if (usesNativeGeo()) {
      // Таймаут — переподписаться всегда, но с паузой: 5 с, дальше вдвое, не
      // больше 30 с (в подвале или тоннеле не долбим GPS). Новая точка
      // сбрасывает паузу к 5 с.
      let delay = WATCH_RETRY_MIN_MS;
      const subscribe = () => {
        void watchNative(PLUGIN, "watchPosition", WATCH, (data, err) => {
          if (err) {
            if (!alive || retryTimer !== null || !isWatchTimeout(err)) return;
            stop?.();
            stop = null;
            retryTimer = setTimeout(() => {
              retryTimer = null;
              if (alive) subscribe();
            }, delay);
            delay = Math.min(WATCH_RETRY_MAX_MS, delay * 2);
            return;
          }
          if (data) {
            delay = WATCH_RETRY_MIN_MS;
            take(fromCoords((data as NativePosition).coords));
          }
        }).then((off) => {
          if (alive) stop = off;
          else off();
        });
      };
      subscribe();
    } else if (typeof navigator !== "undefined" && navigator.geolocation) {
      const id = navigator.geolocation.watchPosition(
        (p) => take(fromCoords(p.coords)),
        () => {},
        WATCH,
      );
      stop = () => navigator.geolocation.clearWatch(id);
    }
    return () => {
      alive = false;
      if (retryTimer !== null) clearTimeout(retryTimer);
      stop?.();
    };
  }, [active]);
  return pos;
}
