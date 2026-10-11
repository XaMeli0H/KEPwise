// Общая рамка «Карт» — вкладки раздела «Топливо» над любой страницей /cards/**: реестр,
// карточка карты, её история, журнал передач и передача. По адресу /cards/* раздел не
// угадать, поэтому активная вкладка названа явно. Права каждая страница проверяет сама;
// /cards только перенаправляет на «Аудит» — перенаправление срабатывает и под рамкой.
import { FuelTabs } from "@/components/fuel-audit/fuel-tabs";

export default function CardsLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <FuelTabs active="cards" />
      {children}
    </>
  );
}
