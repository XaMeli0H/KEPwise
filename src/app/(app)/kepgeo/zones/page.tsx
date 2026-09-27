import { redirect } from "next/navigation";

// С 27.09 — вкладка шторки над картой (/kepgeo?tab=zones). Старый адрес ведёт
// туда же; гард — у /kepgeo.
export default function KepgeoLegacyPage() {
  redirect("/kepgeo?tab=zones");
}
