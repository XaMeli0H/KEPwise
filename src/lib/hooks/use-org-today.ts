"use client";

// «Сегодня» фирмы для открытой формы: начинается с дня, присланного сервером
// (так рендер на сервере и в браузере совпадает), и сдвигается сам, когда по
// поясу фирмы наступает новый день — раз в минуту и при возврате на вкладку.
// Без этого форма, открытая вечером, после полуночи держала вчерашний день и
// отказывала в сегодняшней дате до перезагрузки (мастерская, 18.10). В момент
// отправки форма всё равно пересчитывает его через `liveOrgToday`.

import { useEffect, useState } from "react";
import { liveOrgToday } from "@/lib/workshop/work-date";

export function useOrgToday(serverToday: string, timeZone?: string | null): string {
  const [today, setToday] = useState(serverToday);
  useEffect(() => {
    const tick = () => setToday((prev) => liveOrgToday(prev, timeZone));
    const id = window.setInterval(tick, 60_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") tick();
    };
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [timeZone]);
  // Сервер прислал более поздний день (перерисовка после действия) — берём его.
  return today > serverToday ? today : serverToday;
}
