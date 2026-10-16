"use client";

// Форма входа видна только вышедшему: здесь стираем последние регионы карты
// KEPgeo (`last-region.ts`) — на общем устройстве следующий вошедший не увидит,
// где смотрел предыдущий. Выход — server action с redirect на /login, своего
// клиентского шага у него нет, поэтому стирание — при загрузке этой страницы.
import { useEffect } from "react";
import { clearLastRegions } from "@/lib/maps/last-region";

export function ForgetMapRegions() {
  useEffect(() => clearLastRegions(), []);
  return null;
}
