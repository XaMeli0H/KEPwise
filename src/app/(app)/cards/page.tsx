import { redirect } from "next/navigation";
import { FUEL_HOME } from "@/lib/layout/desktop";

// Хаб «Tankkarten» упразднён (спек аудита по месяцам, § 4.1): раздел «Топливо» — четыре
// вкладки, первая — «Топливные карты» (13.10). Старые закладки и ссылки на /cards ведут на
// неё; права проверяет сама страница вкладки.
export default function CardsPage() {
  redirect(FUEL_HOME);
}
