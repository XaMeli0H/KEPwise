// Экран ожидания KEPgeo (перф 16.10): область карты на всю высоту с логотипом,
// а не логотип на пустом экране. Подразделы (события, журнал…) — общий логотип.
import { MapSkeleton } from "@/components/ui/section-skeleton";

export default function Loading() {
  return <MapSkeleton root="/kepgeo" />;
}
