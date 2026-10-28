"use client";

// Тип места (депо, мастерская, дом…): значок и цвет по теме. Один источник
// для карты, списка зон и строки машины — § 3.1 спека. С 27.10 (278) у
// «Другого» значок и цвет выбирает человек — всё, что рисует зону, берёт вид
// через `zoneLook`, а не через тип напрямую.
import { AppIcon, type DomIconName } from "@/components/ui/app-icon";
import { useDarkTheme } from "@/lib/maps/mapkit-client";
import { ZONE_KIND_COLORS, ZONE_KIND_ICON, zoneLook, type KepgeoZone, type KepgeoZoneKind } from "@/lib/telematics/kepgeo-zones";

export { ZONE_KIND_ICON };

export function zoneKindColor(kind: KepgeoZoneKind, dark: boolean): string {
  return ZONE_KIND_COLORS[kind][dark ? "dark" : "light"];
}

/** Цвет зоны с учётом выбора у «Другого» (278). */
export function zoneColor(zone: Pick<KepgeoZone, "kind" | "icon" | "color">, dark: boolean): string {
  return zoneLook(zone).color[dark ? "dark" : "light"];
}

/**
 * Цвет ТЕКСТА по цвету места. В тёмной теме — сам цвет; в светлой светлые
 * цвета (амбра, лайм, голубой, жёлтый) на белом дают 3–4:1, поэтому текст темнее
 * на четверть — та же формула, что у подписи зоны на карте (`.kg-zone-label` в
 * globals.css): строка списка и подпись на карте не расходятся. Значки и обводки
 * остаются чистым цветом (`zoneKindColor` / `zoneColor`).
 */
function textColorOf(c: string, dark: boolean): string {
  return dark ? c : `color-mix(in srgb, ${c} 75%, #000)`;
}

export function zoneKindTextColor(kind: KepgeoZoneKind, dark: boolean): string {
  return textColorOf(zoneKindColor(kind, dark), dark);
}

export function zoneTextColor(zone: Pick<KepgeoZone, "kind" | "icon" | "color">, dark: boolean): string {
  return textColorOf(zoneColor(zone, dark), dark);
}

export function ZoneKindIcon({ kind, className = "size-4" }: { kind: KepgeoZoneKind; className?: string }) {
  return <AppIcon name={ZONE_KIND_ICON[kind]} className={className} />;
}

/** Значок зоны: у «Другого» — выбранный (или булавка). */
export function ZoneIcon({ zone, className = "size-4" }: { zone: Pick<KepgeoZone, "kind" | "icon" | "color">; className?: string }) {
  const icon: DomIconName = zoneLook(zone).icon;
  return <AppIcon name={icon} className={className} />;
}

export function ZonePlace({ zone, className }: { zone: KepgeoZone; className?: string }) {
  const dark = useDarkTheme();
  return (
    <span className={`inline-flex items-center gap-1 ${className ?? ""}`} style={{ color: zoneTextColor(zone, dark) }}>
      <span className="inline-flex shrink-0" style={{ color: zoneColor(zone, dark) }}>
        <ZoneIcon zone={zone} className="size-4 shrink-0" />
      </span>
      <span className="truncate">{zone.name}</span>
    </span>
  );
}
