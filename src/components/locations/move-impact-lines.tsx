"use client";

// Что случится при переводе — до подтверждения (132, 291). Общий для перевода одного
// объекта с карточки и для массового перевода галочками: человек должен увидеть, что
// машина и карта поедут вместе с водителем (№521, №533), какая карта останется (№532)
// и какая машина не поедет (№522), ДО нажатия, а не в отчёте после.
import { useI18n } from "@/lib/i18n/context";
import { depotLabel, type DepotInfo } from "@/lib/auth/active-org";
import type { MoveImpact } from "@/lib/actions/depots";

export function MoveImpactLines({
  impact,
  kind,
  locations,
  currentId,
}: {
  impact: MoveImpact;
  kind: "vehicle" | "employee";
  locations: DepotInfo[];
  /** Локация, откуда переводят: машину из неё не подписываем «из …». */
  currentId: string;
}) {
  const { t, tf } = useI18n();
  const nameOf = (id: string) => {
    const l = locations.find((x) => x.id === id);
    return l ? depotLabel(l, t("depotHead")) : "—";
  };
  const lines: { key: string; text: string; danger?: boolean }[] = [];
  // Номер парка людям не показываем (23.10) — о его смене у машин не предупреждаем.
  if (impact.numberChanges > 0 && kind !== "vehicle") {
    lines.push({ key: "codes", text: tf("bulkImpactCodes", { n: impact.numberChanges }) });
  }
  for (const v of impact.vehiclesAlong) {
    lines.push({
      key: `v-${v.plate}`,
      text:
        v.fromId === currentId
          ? tf("moveAlongVehicle", { plate: v.plate })
          : tf("moveAlongVehicleFrom", { plate: v.plate, location: nameOf(v.fromId) }),
    });
  }
  if (impact.cardsAlong.length) {
    lines.push({
      key: "cards-along",
      text: tf("moveAlongCards", { cards: impact.cardsAlong.map((c) => `••••${c}`).join(", ") }),
    });
  }
  for (const c of impact.cardsStay) {
    lines.push({ key: `stay-${c}`, text: tf("moveCardStays", { card: `••••${c}` }), danger: true });
  }
  for (const b of impact.driverBlocked) {
    lines.push({
      key: `drv-${b.plate}`,
      text: tf("moveDriverBlocked", { plate: b.plate, name: b.name, location: nameOf(b.locationId) }),
      danger: true,
    });
  }
  for (const b of impact.tourBlocked) {
    lines.push({ key: `tour-${b.name}-${b.tour}`, text: tf("bulkTourBlocked", { name: b.name, tour: b.tour }), danger: true });
  }
  if (!lines.length) return null;
  return (
    <div className="mb-3 space-y-1 rounded-xl border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
      {lines.map((l) => (
        <p key={l.key} className={l.danger ? "text-danger" : undefined}>
          {l.text}
        </p>
      ))}
    </div>
  );
}
