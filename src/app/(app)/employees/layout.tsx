// Раздел «Сотрудники» на ПК: колонка списка (`@list`) слева, страница справа
// (спек 03.10, этап 2). Без redirect и без запросов: право и подсказку
// устройства проверяет сам слот, страница — себя.
import { SplitView } from "@/components/layout/split-view";

export default function EmployeesLayout({
  children,
  list,
}: {
  children: React.ReactNode;
  list: React.ReactNode;
}) {
  return <SplitView list={list}>{children}</SplitView>;
}
