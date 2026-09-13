// Экран ожидания для всей оболочки: любой раздел без своего loading.tsx (Tools,
// мастерская, Tourenplanung, настройки, карты…) показывает зацикленный логотип,
// пока страница едет с сервера. До 13.09 после 0,6 с логотипа перехода в таких
// разделах висел прошлый экран, и долгая загрузка выглядела как «ничего не нажалось».
import { PageSkeleton } from "@/components/ui/page-skeleton";

export default function Loading() {
  return <PageSkeleton />;
}
