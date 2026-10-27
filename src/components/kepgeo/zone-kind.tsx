"use client";

// Тип места (депо, мастерская, дом…): значок и цвет по теме. Один источник
// для карты, списка зон и строки машины — § 3.1 спека.
import { AppIcon, type DomIconName } from "@/components/ui/app-icon";
import { useDarkTheme } from "@/lib/maps/mapkit-client";
import { ZONE_KIND_COLORS, zoneKindOf, type KepgeoZone, type KepgeoZoneKind } from "@/lib/telematics/kepgeo-zones";

export const ZONE_KIND_ICON: Record<KepgeoZoneKind, DomIconName> = {
  depot: "warehouse",
  workshop: "wrench",
  home: "house",
  parking: "parking",
  office: "building",
  other: "pin",
};

export function zoneKindColor(kind: KepgeoZoneKind, dark: boolean): string {
  return ZONE_KIND_COLORS[kind][dark ? "dark" : "light"];
}

/**
 * Цвет ТЕКСТА типа места. В тёмной теме — сам цвет типа; в светлой светлые
 * цвета (амбра, лайм, голубой) на белом дают 3–4:1, поэтому текст темнее на
 * четверть — та же формула, что у подписи зоны на карте (`.kg-zone-label` в
 * globals.css): строка списка и подпись на карте не расходятся. Значки и обводки
 * остаются чистым цветом типа (`zoneKindColor`).
 */
export function zoneKindTextColor(kind: KepgeoZoneKind, dark: boolean): string {
  const c = zoneKindColor(kind, dark);
  return dark ? c : `color-mix(in srgb, ${c} 75%, #000)`;
}

export function ZoneKindIcon({ kind, className = "size-4" }: { kind: KepgeoZoneKind; className?: string }) {
  return <AppIcon name={ZONE_KIND_ICON[kind]} className={className} />;
}

export function ZonePlace({ zone, className }: { zone: KepgeoZone; className?: string }) {
  const dark = useDarkTheme();
  const kind = zoneKindOf(zone);
  return (
    <span className={`inline-flex items-center gap-1 ${className ?? ""}`} style={{ color: zoneKindTextColor(kind, dark) }}>
      <span className="inline-flex shrink-0" style={{ color: zoneKindColor(kind, dark) }}>
        <ZoneKindIcon kind={kind} className="size-4 shrink-0" />
      </span>
      <span className="truncate">{zone.name}</span>
    </span>
  );
}
