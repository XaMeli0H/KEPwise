import { redirect } from "next/navigation";

// Раздел «Ремонты» убран из меню — ремонты живут во вкладке внутри машины
// (/fleet/[id]?tab=repairs). Прямой заход на /maintenance ведём в автопарк.
export default function MaintenancePage() {
  redirect("/fleet");
}
