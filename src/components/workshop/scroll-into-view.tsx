"use client";

// Прокрутка к блоку после открытия страницы по параметру адреса (`/workshop/stock?low=1`
// с плитки «Закупить» обзора): якорь в адресе тут не помощник — параметр серверный, а
// клиентский переход Next прокручивает раньше, чем блок отрисован. Один раз, при монтировании.
import { useEffect } from "react";

export function ScrollIntoView({ targetId }: { targetId: string }) {
  useEffect(() => {
    document.getElementById(targetId)?.scrollIntoView({ block: "start" });
  }, [targetId]);
  return null;
}
