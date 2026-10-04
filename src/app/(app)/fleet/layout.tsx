// Раздел «Автопарк» на ПК: колонка списка (`@list`) слева, страница справа
// (спек 03.10, этап 2). Без redirect и без запросов: право и подсказку
// устройства проверяет сам слот, страница — себя. На /fleet/usage SplitView
// колонку не ставит — ведомость по дням идёт во всю ширину (слот при этом тот
// же default.tsx: своя страница слота ломала колонку после мягкого перехода).
import { SplitView } from "@/components/layout/split-view";

export default function FleetLayout({
  children,
  list,
}: {
  children: React.ReactNode;
  list: React.ReactNode;
}) {
  return <SplitView list={list} listWidth="wide">{children}</SplitView>;
}
