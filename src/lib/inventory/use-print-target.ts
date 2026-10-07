"use client";

// Запомненная устройством цель печати наклеек (спек 2026-10-07-ptouch-labels § 8) — общий
// хук экрана наклеек и листа печати в карточке вещи. Чтение — через useSyncExternalStore
// (до гидратации хранилища нет: null), запись — `writeStoredTarget` и событие внутри
// вкладки, чтобы второй экран той же вкладки увидел новый выбор (`storage` приходит
// только из других вкладок).
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { readStoredTarget, storageKey, writeStoredTarget, type StoredTarget } from "./print-target-store";

const TARGET_EVENT = "kepwise:inv-print-target";

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(TARGET_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(TARGET_EVENT, onChange);
  };
}

export function useStoredPrintTarget(companyId: string): {
  stored: StoredTarget | null;
  save: (next: StoredTarget) => void;
} {
  const raw = useSyncExternalStore(
    subscribe,
    () => {
      try {
        return localStorage.getItem(storageKey(companyId));
      } catch {
        return null;
      }
    },
    () => null,
  );
  const stored = useMemo(() => readStoredTarget({ getItem: () => raw }, companyId), [raw, companyId]);
  const save = useCallback(
    (next: StoredTarget) => {
      try {
        writeStoredTarget(localStorage, companyId, next);
        window.dispatchEvent(new Event(TARGET_EVENT));
      } catch {
        // Хранилище закрыто — выбор живёт до перезагрузки.
      }
    },
    [companyId],
  );
  return { stored, save };
}
