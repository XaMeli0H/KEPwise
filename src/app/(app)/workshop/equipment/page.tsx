import { redirect } from "next/navigation";

// Оборудование живёт вкладкой на /workshop; адрес оставлен для напоминаний и ссылок.
export default function WorkshopEquipmentPage() {
  redirect("/workshop?tab=equipment");
}
