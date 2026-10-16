// Экран ожидания реестра топливных карт (перф 16.10): вкладки «Топлива» уже стоят
// (cards/layout.tsx), под ними — заголовок, поиск, чипы и строки карт.
import { ListSkeleton } from "@/components/ui/section-skeleton";

export default function Loading() {
  return <ListSkeleton root="/cards/registry" title="fcTitle" />;
}
