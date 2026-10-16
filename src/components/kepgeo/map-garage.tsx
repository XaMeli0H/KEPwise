"use client";

// Гараж живой карты KEPgeo (`@/lib/maps/held-map`): скрытый узел оболочки, куда
// уезжает контейнер карты, пока человек в другом разделе. Стоит в `AppShell`
// только у тех, у кого KEPgeo есть (тот же признак, что у предзагрузки MapKit).
// Оболочка размонтирована — выход из аккаунта или KEPgeo выключили — карта
// освобождается: на общем устройстве следующий вошедший её не получит.
import { useEffect, useRef } from "react";
import { registerGarage, releaseMap } from "@/lib/maps/held-map";

export function MapGarage() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    registerGarage(ref.current);
    return () => {
      registerGarage(null);
      releaseMap("signout");
    };
  }, []);
  return <div ref={ref} hidden aria-hidden="true" style={{ display: "none" }} data-kw-map-garage="" />;
}
