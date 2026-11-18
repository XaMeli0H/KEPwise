"use client";

// Подложка карты KEPgeo: обычная карта или спутник. Кнопка спутника появилась 17.11.2026 по
// просьбе владельца (до того действовало его же решение 14.10 «спутника на карте нет»).
//
// Выбор — привычка человека на этом устройстве: в базу не пишется, у других людей и на других
// устройствах ничего не меняет. Ключ — по человеку: на общем офисном компьютере сосед не
// получает чужой спутник. Стирается при выходе из аккаунта вместе с последним районом карты
// (`ForgetMapRegions` на странице входа) — после выхода на устройстве не остаётся ничьих ключей.
//
// Текущее значение живёт в модуле, а не в состоянии экрана: экран KEPgeo при смене вкладки
// размонтируется, а карта остаётся в гараже (`held-map.ts`) — кнопка на возврате должна
// показывать то, что на карте. Хранилище закрыто (приватный режим) — выбор держится до
// перезагрузки страницы.
import { useCallback, useSyncExternalStore } from "react";

export type MapBase = "map" | "satellite";

const PREFIX = "kw-kepgeo-base:";
const memory = new Map<string, MapBase>();
const listeners = new Set<() => void>();

export function readMapBase(userId: string): MapBase {
  const known = memory.get(userId);
  if (known) return known;
  let base: MapBase = "map";
  try {
    if (localStorage.getItem(PREFIX + userId) === "satellite") base = "satellite";
  } catch {
    // Хранилище закрыто — обычная карта.
  }
  memory.set(userId, base);
  return base;
}

export function writeMapBase(userId: string, base: MapBase): void {
  memory.set(userId, base);
  try {
    // Обычная карта — умолчание: ключ не держим.
    if (base === "satellite") localStorage.setItem(PREFIX + userId, base);
    else localStorage.removeItem(PREFIX + userId);
  } catch {
    // Не записалось — выбор останется до перезагрузки страницы.
  }
  for (const l of listeners) l();
}

/** Выход из аккаунта: выбор подложки всех людей на этом устройстве. */
export function clearMapBases(): void {
  memory.clear();
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(PREFIX)) keys.push(k);
    }
    for (const k of keys) localStorage.removeItem(k);
  } catch {
    // Нечего стирать, если хранилище закрыто.
  }
  for (const l of listeners) l();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  // Сменили в соседней вкладке браузера — эта вкладка следом.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== null && !e.key.startsWith(PREFIX)) return;
    memory.clear();
    cb();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

const onServer = (): MapBase => "map";

/** Подложка этого человека и её смена. На сервере и до гидрации — обычная карта. */
export function useMapBase(userId: string): [MapBase, (base: MapBase) => void] {
  const base = useSyncExternalStore(
    subscribe,
    () => readMapBase(userId),
    onServer,
  );
  const set = useCallback((next: MapBase) => writeMapBase(userId, next), [userId]);
  return [base, set];
}
