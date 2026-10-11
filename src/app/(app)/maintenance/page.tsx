import { redirect } from "next/navigation";

// Ремонты переехали в Веркштат; закладки и старые ссылки ведут на новый адрес.
export default function MaintenancePage(): never {
  redirect("/workshop/repairs");
}
