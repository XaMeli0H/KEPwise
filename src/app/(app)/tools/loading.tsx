// Экран ожидания «Инструментов» по форме хаба (перф 16.10): заголовок и строки пунктов.
import { HubSkeleton } from "@/components/ui/section-skeleton";

export default function Loading() {
  return <HubSkeleton root="/tools" title="toolsNav" subtitle="toolsSubtitle" rows={6} />;
}
