import { redirect } from "next/navigation";

// Сводки гарантий больше нет: гарантия на работу видна в списке ремонтов (фильтр «на гарантии»).
export default function WarrantyRedirect(): never {
  redirect("/workshop/repairs?warranty=1");
}
