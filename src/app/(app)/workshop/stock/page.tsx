import { redirect } from "next/navigation";

// Склад живёт вкладкой на /workshop; старый адрес оставлен для глубоких ссылок.
export default function WorkshopStockPage() {
  redirect("/workshop");
}
