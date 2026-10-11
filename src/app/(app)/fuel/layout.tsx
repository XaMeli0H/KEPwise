// Общая рамка раздела «Топливо»: четыре вкладки над любой страницей /fuel/**. Права каждая
// страница проверяет сама (одно право `fuel` на все четыре вкладки); рамка только рисует вкладки.
import { FuelTabs } from "@/components/fuel-audit/fuel-tabs";

export default function FuelLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <FuelTabs />
      {children}
    </>
  );
}
