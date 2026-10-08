// Старт пересчёта (спек 6.3, п. 1). По умолчанию — одно место: короткий
// пересчёт по месту блокирует меньше (решение владельца 13: Inventursperre
// строгая, старт подталкивает к коротким пересчётам). Пустой реестр — обход
// всей локации с заведением мест на ходу.
import Link from "next/link";
import { redirect } from "next/navigation";
import { canEditModule, getSessionContext, hasModuleAccess, type OrgSessionContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { loadCounts } from "@/lib/inventory/count-query";
import { loadPlaces, placeViews } from "@/lib/inventory/query";
import { FocusScreen } from "@/components/ui/focus-screen";
import { CountStartForm } from "@/components/inventory/count-start-form";

export default async function NewInventoryCountPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "inventory")) redirect(homePath(session));
  // Считают только люди с правкой; подписка «только чтение» — тоже в список, там плашка.
  if (!canEditModule(session, "inventory")) redirect("/inventory/counts");
  const locale = resolveLocale(session.profile?.locale);
  const org = session as OrgSessionContext;

  const [counts, placesData] = await Promise.all([loadCounts(org), loadPlaces(org)]);
  const places = placeViews(placesData);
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

  const active = places.filter((p) => !p.archived_at);
  return (
    <FocusScreen title={t(locale, "invCountStartTitle")}>
      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <CountStartForm
          places={active.map((p) => ({ id: p.id, name: p.name, items: p.activeItems }))}
          defaultInstruction={t(locale, "invCountInstructionDefault")}
        />
      </div>
    </FocusScreen>
  );
}
