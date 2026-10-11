import { redirect } from "next/navigation";

// Регламент — вкладка внутри «Ремонтов» Веркштата.
export default function ServicePlanRedirect(): never {
  redirect("/workshop/repairs?tab=plan");
}
