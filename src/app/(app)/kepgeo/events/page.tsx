import { redirect } from "next/navigation";
import { kepgeoHref } from "@/lib/telematics/kepgeo-view";
import { isEventsRange } from "@/lib/telematics/kepgeo-events";

// Лента событий с 27.09 — вкладка шторки над картой (/kepgeo?tab=events).
// Старый адрес (ссылки, закладки, напоминания) ведёт туда же с тем же
// фильтром; гард — у /kepgeo.
export default async function KepgeoEventsPage({ searchParams }: { searchParams: Promise<{ vehicle?: string; range?: string }> }) {
  const sp = await searchParams;
  redirect(
    kepgeoHref({
      tab: "events",
      vehicle: typeof sp.vehicle === "string" ? sp.vehicle : null,
      range: isEventsRange(sp.range) ? sp.range : "24h",
    }),
  );
}
