import { redirect } from "next/navigation";
import { FUEL_HOME } from "@/lib/layout/desktop";

// Топливной карточки машины `/fuel/<id>` больше нет (спек аудита по месяцам, § 5): старые
// ссылки и закладки ведут на «Аудит». Сегмент динамический, но статические соседи (audit,
// analytics, prices, settings, transactions) Next выбирает раньше него — сюда попадает только
// то, что не совпало ни с одним из них. Права проверяет сама страница вкладки.
export default function FuelVehiclePage() {
  redirect(FUEL_HOME);
}
