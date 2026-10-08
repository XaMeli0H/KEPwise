// Старт пересчёта фирмы (спек 2026-10-08 § 6; спек 6.3, п. 1). Открытый пересчёт — один
// на фирму: если он уже идёт, форма не открывается, а ведёт к нему. Места — дерево того,
// что человек видит: места-локации с комнатами («Все мои места», свои локации отмечены
// сразу) и общие места фирмы отдельным блоком. Пустой реестр — обход с заведением мест на
// ходу.
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, type OrgSessionContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { loadCounts } from "@/lib/inventory/count-query";
import { canEditInventory } from "@/lib/inventory/org";
import type { PlaceNode } from "@/lib/inventory/place-tree";
import { loadPlaceLabels, loadPlaces } from "@/lib/inventory/query";
import { FocusScreen } from "@/components/ui/focus-screen";
import { CountStartForm, type StartLocation, type StartPlace } from "@/components/inventory/count-start-form";

export default async function NewInventoryCountPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "inventory")) redirect(homePath(session));
  // Начинают только люди с правкой (и в «Все локации» — инвентарь общий); подписка
  // «только чтение» — тоже в список, там плашка.
  if (!canEditInventory(session)) redirect("/inventory/counts");
  const locale = resolveLocale(session.profile?.locale);
  const org = session as OrgSessionContext;

  const [counts, placesData, placeLabels] = await Promise.all([loadCounts(org), loadPlaces(org), loadPlaceLabels(org)]);
  const open = counts.find((c) => c.status === "counting" || c.status === "review");

  if (open) {
    return (
      <FocusScreen title={t(locale, "invCountStartTitle")}>
        <div className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
          <p className="text-sm">{tFormat(locale, "invCountAlreadyOpen", { title: open.title })}</p>
          <Link
            prefetch={false}
            href={`/inventory/counts/${open.id}`}
            className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground"
          >
            {t(locale, "invCountOpenGo")}
          </Link>
        </div>
      </FocusScreen>
    );
  }

  // Дерево мест без архивных; у одной локации место-локация в дереве может не стоять (пусто),
  // поэтому места-локации берём из всех видимых строк.
  const active = placeLabels.rows.filter((r) => !r.archived_at);
  const items = (id: string) => placesData.counts.get(id)?.active ?? 0;
  const label = (id: string) => placeLabels.labels.get(id) ?? "";
  const roomsOf = (locId: string): StartPlace[] =>
    active
      .filter((r) => r.kind === "room" && r.parent_place_id === locId)
      .map((r) => ({ id: r.id, label: r.name ?? "", items: items(r.id) }))
      .sort((a, b) => a.label.localeCompare(b.label, "de"));
  const mine = new Set(session.depots.map((d) => d.id));
  const locations: StartLocation[] = placeLabels.locations.flatMap((l) => {
    const place = active.find((r) => r.kind === "location" && r.location_org_id === l.orgId);
    if (!place) return [];
    const rooms = roomsOf(place.id);
    return [
      {
        id: place.id,
        label: label(place.id),
        items: items(place.id) + rooms.reduce((n, r) => n + r.items, 0),
        mine: mine.has(l.orgId),
        rooms,
      },
    ];
  });
  const shared: StartPlace[] = collectShared(placesData.tree.roots).map((n) => ({
    id: n.id,
    label: n.fullLabel,
    items: items(n.id),
  }));
  const empty = [...placesData.counts.values()].every((c) => c.active === 0);

  return (
    <FocusScreen title={t(locale, "invCountStartTitle")}>
      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <CountStartForm
          multiLocation={placeLabels.multiLocation}
          locations={locations}
          shared={shared}
          rows={active}
          empty={empty}
          defaultInstruction={t(locale, "invCountInstructionDefault")}
        />
      </div>
    </FocusScreen>
  );
}

/** Общие места фирмы из дерева (корни `shared`), без архивных. */
function collectShared(roots: PlaceNode[]): PlaceNode[] {
  return roots.filter((n) => n.kind === "shared" && !n.archived_at);
}
