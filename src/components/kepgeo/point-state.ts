// Строка состояния машины в списке KEPgeo (спек 2026-10-27, § 3.4): место и
// хвост — два фрагмента, у места свой цвет (тип зоны), у хвоста прежний.
// Слов «нет связи» здесь нет и не будет (решение владельца 28.09): стоящая
// машина — «стоит с …», молчащий трекер — серое «нет свежих данных с …».
import type { KepgeoZone } from "@/lib/telematics/kepgeo-zones";
import { pointLook, type MapPoint } from "@/lib/telematics/map";

export function pointStateParts(
  p: Pick<MapPoint, "state" | "silentLong" | "speedKmh" | "at">,
  zone: KepgeoZone | null,
  f: { t: (k: string) => string; tf: (k: string, p: Record<string, string | number>) => string; time: (iso: string | null) => string },
): { place: KepgeoZone | null; text: string } {
  const look = pointLook(p);
  // Едущая — без места: оно в листе машины, строка говорит «едет · 48 км/ч».
  if (look === "moving") {
    return { place: null, text: `${f.t("kgStateMoving")}${p.speedKmh != null ? ` · ${f.tf("kgSpeed", { v: Math.round(p.speedKmh) })}` : ""}` };
  }
  if (look === "parked") {
    return zone ? { place: zone, text: f.tf("kgSinceTime", { time: f.time(p.at) }) } : { place: null, text: f.tf("kgStateParked", { time: f.time(p.at) }) };
  }
  if (!p.at) return { place: zone, text: f.t("kgStateNoFix") };
  return zone ? { place: zone, text: f.tf("kgNoDataSinceTime", { time: f.time(p.at) }) } : { place: null, text: f.tf("kgStateStale", { time: f.time(p.at) }) };
}
