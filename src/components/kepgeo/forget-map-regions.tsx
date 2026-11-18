"use client";

// Форма входа видна только вышедшему: здесь стираем последние регионы карты
// KEPgeo (`last-region.ts`) — на общем устройстве следующий вошедший не увидит,
// где смотрел предыдущий. Выход — server action с redirect на /login, своего
// клиентского шага у него нет, поэтому стирание — при загрузке этой страницы.
import { useEffect } from "react";
import { clearLastRegions } from "@/lib/maps/last-region";
import { clearMapBases } from "@/lib/maps/map-base";
import { resetMapkitTokenCache } from "@/lib/maps/mapkit-token-cache";

export function ForgetMapRegions() {
  useEffect(() => {
    clearLastRegions();
    // Выбор «карта / спутник» — тоже по человеку: после выхода ничьих ключей на устройстве нет.
    clearMapBases();
    // Токен карты с 11.11 лежит в localStorage (переживает перезапуск приложения) — вышедшему он не нужен.
    resetMapkitTokenCache();
  }, []);
  return null;
}
