// «Вся история» топливной карты: передачи под подпись и просмотры PIN одной
// лентой, новые сверху (решение владельца 27.09; образец — /fleet/[id]/history).
// Журналы растут без потолка — читаются страницами (getCardHistory → readAll).
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getCardHistory } from "@/lib/cards/query";
import { CARD_FUEL_KEY, cardBadgeVisible } from "@/lib/cards/units";
import { CardHistoryList } from "@/components/cards/card-history-list";
import { createClient } from "@/lib/supabase/server";
import { cardOrgOf } from "@/lib/cards/scope-server";

export default async function FuelCardHistoryPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;

  const { id } = await params;
  // Вся фирма (05.11): журнал — в локации карты, а не активной.
  const cardOrg = await cardOrgOf(await createClient(), session, id);
  if (!cardOrg) notFound();
  const data = await getCardHistory(cardOrg, id, tz);
  if (!data) notFound();
  const { card, events, incomplete } = data;

  return (
    <div className="space-y-3">
      <div>
        <Link prefetch={false} href={`/cards/registry/${card.id}`} className="text-xl font-semibold">
          {card.card_number}
        </Link>
        <p className="text-sm text-muted-foreground">
          {card.provider}
          {cardBadgeVisible(card.fuel_type) && ` · ${t(locale, CARD_FUEL_KEY[card.fuel_type])}`}
        </p>
      </div>
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-3 text-sm font-medium">{t(locale, "vehicleHistory")}</p>
        {/* Обрыв чтения журнала — сказать прямо: неполная лента выглядела бы целой. */}
        {incomplete && (
          <p role="alert" className="mb-3 rounded-xl bg-warning/10 p-2 text-xs text-warning">
            {t(locale, "fcHistoryIncomplete")}
          </p>
        )}
        <CardHistoryList events={events} locale={locale} tz={tz} />
      </section>
    </div>
  );
}
