// Экран ожидания хаба «Мастерская» (перф 16.10): заголовок и четыре пункта. Вложенные
// адреса без своего loading.tsx (склад, закупки…) получают общий логотип.
import { HubSkeleton } from "@/components/ui/section-skeleton";

export default function Loading() {
  return <HubSkeleton root="/workshop" title="workshopNav" subtitle="workshopSubtitle" rows={4} />;
}
