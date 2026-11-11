"use client";

// Загрузка Apple MapKit JS и общее для всех карт KEPwise (решение владельца
// 14.10: только Apple, без запасной карты — но чтобы работало стабильно).
//
// Стабильность — здесь:
//  • скрипт MapKit грузится один раз на вкладку; сорвался — три попытки с
//    паузой, потом карта говорит «не загрузилась» и даёт «Повторить»;
//  • токен берём у своего сервера (/api/maps/token) и при сбое сети просим
//    снова, пока не получим: MapKit ждёт токен, а не падает;
//  • ошибку авторизации Apple (ключ отозван, лимит) карта показывает словами,
//    а не пустым полем.
//
// Тема — по оформлению KEPwise (класс .dark на <html>, режим «Авто / Светлая /
// Тёмная»): светлое — Standard светлая, тёмное — Muted Standard тёмная (выбор
// владельца 14.10 по образцам всех восьми вариантов).
import { useEffect, useState, useSyncExternalStore } from "react";
import { getMapkitToken, invalidateMapkitToken, mapkitAuthorizationSource } from "./mapkit-token-cache";

const SCRIPT_URL = "https://cdn.apple-mapkit.com/mk/5.x.x/mapkit.core.js";
const SCRIPT_RETRIES = 3;

type MapkitState = { status: "loading" } | { status: "ready" } | { status: "failed" };

let loading: Promise<void> | null = null;
let authFailed = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function loadScriptOnce(): Promise<void> {
  return new Promise((resolve, reject) => {
    const cb = `__kwMapkitReady${Date.now()}`;
    const w = window as unknown as Record<string, unknown>;
    w[cb] = () => {
      delete w[cb];
      resolve();
    };
    const s = document.createElement("script");
    s.src = SCRIPT_URL;
    s.async = true;
    s.crossOrigin = "anonymous";
    s.dataset.callback = cb;
    s.dataset.libraries = "map,annotations,overlays,user-location";
    s.onerror = () => {
      delete w[cb];
      s.remove();
      reject(new Error("mapkit script"));
    };
    document.head.append(s);
  });
}

async function load(): Promise<void> {
  // Токен — одновременно со скриптом, а не после него: раньше запрос уходил, только когда
  // MapKit загрузится и попросит (замер 11.11: +170–440 мс до первой плитки). Ответ ляжет в
  // кеш, и authorizationCallback возьмёт его без ожидания. Отказ здесь не важен — тот же
  // запрос повторит и разберёт сама карта.
  void getMapkitToken().catch(() => {});
  for (let i = 0; ; i++) {
    try {
      await loadScriptOnce();
      break;
    } catch (e) {
      if (i + 1 >= SCRIPT_RETRIES) throw e;
      await sleep(1_500 * (i + 1));
    }
  }
  // Кеш — только для первого вызова; повторный значит «прежний не годится».
  const nextToken = mapkitAuthorizationSource();
  mapkit.init({
    authorizationCallback: (done) => {
      nextToken().then(done, () => {
        authFailed = true;
        notify();
      });
    },
    language: document.documentElement.lang || "de",
  });
  mapkit.addEventListener("error", () => {
    invalidateMapkitToken();
    authFailed = true;
    notify();
  });
}

/** Общее обещание загрузки; сорвалось — сбрасываем, чтобы можно было повторить. */
function ensureLoading(): Promise<void> {
  loading ??= load();
  const p = loading;
  p.catch(() => {
    if (loading === p) loading = null;
  });
  return p;
}

/** Скрипт + init + токен; одно обещание на вкладку (общее с useMapkit). */
export function preloadMapkit(): Promise<void> {
  return ensureLoading().then(() => getMapkitToken()).then(() => {});
}

/** MapKit готов к созданию карт. `retry` — снова после «не загрузилась». */
export function useMapkit(): MapkitState & { retry: () => void } {
  const [state, setState] = useState<MapkitState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    const sync = () => alive && authFailed && setState({ status: "failed" });
    listeners.add(sync);
    ensureLoading().then(
      () => alive && setState(authFailed ? { status: "failed" } : { status: "ready" }),
      () => {
        if (alive) setState({ status: "failed" });
      },
    );
    return () => {
      alive = false;
      listeners.delete(sync);
    };
  }, [attempt]);
  return {
    ...state,
    retry: () => {
      // Ошибку Apple повтор в этой вкладке не исправит — MapKit уже инициализирован.
      if (authFailed) {
        invalidateMapkitToken();
        window.location.reload();
        return;
      }
      setState({ status: "loading" });
      setAttempt((a) => a + 1);
    },
  };
}

function subscribeTheme(cb: () => void): () => void {
  const mo = new MutationObserver(cb);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => mo.disconnect();
}

/** Тёмное ли сейчас оформление KEPwise. */
export function useDarkTheme(): boolean {
  return useSyncExternalStore(
    subscribeTheme,
    () => document.documentElement.classList.contains("dark"),
    () => false,
  );
}

/**
 * Разрешил ли человек этому сайту геоданные (владелец 14.10: «видеть, где мы» —
 * только когда разрешено). Сами не спрашиваем: вопрос задаёт кнопка «Где я».
 * Разрешение дали или забрали — ответ меняется на лету. Браузер без
 * Permissions API (старый Safari) отвечает false: точка появится после «Где я».
 */
export function useGeoGranted(): boolean {
  const [granted, setGranted] = useState(false);
  useEffect(() => {
    let status: PermissionStatus | null = null;
    let alive = true;
    const sync = () => alive && status && setGranted(status.state === "granted");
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
  }, []);
  return granted;
}

/** Подложка под тему: светлая — Standard, тёмная — Muted Standard. */
export function applyTheme(m: mapkit.Map, dark: boolean): void {
  m.colorScheme = dark ? mapkit.Map.ColorSchemes.Dark : mapkit.Map.ColorSchemes.Light;
  m.mapType = dark ? mapkit.Map.MapTypes.MutedStandard : mapkit.Map.MapTypes.Standard;
}

/**
 * Своя DOM-метка, поставленная ЦЕНТРОМ в точку. MapKit ставит элемент
 * аннотации нижней серединой в точку, а размер наших меток разный (номер,
 * фото): обёртка нулевого размера, метка в ней отцентрована CSS-классом.
 */
export function centeredAnnotation(lat: number, lon: number, el: HTMLElement): mapkit.Annotation {
  const wrap = document.createElement("div");
  wrap.className = "kg-anchor";
  wrap.appendChild(el);
  return new mapkit.Annotation(new mapkit.Coordinate(lat, lon), () => wrap, {
    calloutEnabled: false,
    enabled: false,
    animates: false,
    displayPriority: 1000,
    anchorOffset: new DOMPoint(0, 0),
  });
}

/** Регион камеры (camera.ts) → регион MapKit. */
export function toMapkitRegion(r: { lat: number; lon: number; latDelta: number; lonDelta: number }): mapkit.CoordinateRegion {
  return new mapkit.CoordinateRegion(new mapkit.Coordinate(r.lat, r.lon), new mapkit.CoordinateSpan(r.latDelta, r.lonDelta));
}

/** Регион MapKit → регион камеры. */
export function fromMapkitRegion(r: mapkit.CoordinateRegion): { lat: number; lon: number; latDelta: number; lonDelta: number } {
  return { lat: r.center.latitude, lon: r.center.longitude, latDelta: r.span.latitudeDelta, lonDelta: r.span.longitudeDelta };
}

/** Общие настройки карты: без своих кнопок Apple (у нас свои), тема — по KEPwise. */
export function baseMapOptions(dark: boolean): mapkit.MapConstructorOptions {
  return {
    showsZoomControl: false,
    showsMapTypeControl: false,
    showsUserLocationControl: false,
    showsScale: mapkit.FeatureVisibility.Hidden,
    showsCompass: mapkit.FeatureVisibility.Adaptive,
    isRotationEnabled: true,
    colorScheme: dark ? mapkit.Map.ColorSchemes.Dark : mapkit.Map.ColorSchemes.Light,
    mapType: dark ? mapkit.Map.MapTypes.MutedStandard : mapkit.Map.MapTypes.Standard,
  };
}
