import { redirect } from "next/navigation";

// С 27.09 — вкладка шторки над картой (/kepgeo?tab=reports). Старый адрес ведёт
// туда же; гард — у /kepgeo.
export default function KepgeoLegacyPage() {
  redirect("/kepgeo?tab=reports");
}
