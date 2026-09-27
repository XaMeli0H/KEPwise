import { redirect } from "next/navigation";
import { kepgeoHref } from "@/lib/telematics/kepgeo-view";

// История машины с 27.09 — в шторке над картой (/kepgeo?history=veh_N), трек
// рисует та же карта. Старый адрес ведёт туда же; гард — у /kepgeo.
export default async function KepgeoHistoryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(kepgeoHref({ tab: "map", history: id ?? null }));
}
