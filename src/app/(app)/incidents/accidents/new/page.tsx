import Link from "next/link";
import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { canEditModule, getSessionContext } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { incidentsLookup } from "@/lib/incidents/lookup-server";
import { trackerPlaceEnabled } from "@/lib/incidents/tracker-access-server";
import { AccidentNewForm } from "@/components/incidents/accident-new-form";

/**
 * Заведение ДТП «на месте». Экран существует ради записи, поэтому без права
 * «изменять» сюда не пускаем вовсе, а не показываем форму, которая откажет на
 * «Сохранить»: человек стоит на обочине, и узнать об отказе он должен ДО того,
 * как всё заполнит.
 *
 * Машины и люди — узкой служебной выборкой (`incidentsLookup`): политики чтения
 * `vehicles` и `employees` права `incidents` не знают, и обычным клиентом
 * человек увидел бы пустой список машин без единой ошибки на экране.
 */
export default async function NewAccidentPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!canEditModule(session, "incidents")) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const [lookup, trackerOn] = await Promise.all([incidentsLookup(session), trackerPlaceEnabled(session)]);

  return (
    <div className="space-y-3">
      <Link href="/incidents/accidents" className="text-xs text-muted-foreground hover:underline">
        ‹ {t(locale, "incAccidents")}
      </Link>
      <h1 className="text-xl font-semibold">{t(locale, "accNew")}</h1>
      {/* Машин в фирме ещё нет — форма показала бы пустой обязательный список и
          отказала бы на «Сохранить», не объяснив причину. Вместо формы — что
          сделать и куда (то же решение, что на заведении штрафа). */}
      {lookup.vehicles.length === 0 ? (
        <div className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
          <p className="text-sm font-medium">{t(locale, "noVehicles")}</p>
          <p className="text-sm text-muted-foreground">{t(locale, "accNeedsVehicle")}</p>
          <Link
            href="/fleet/new"
            className="inline-flex rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground"
          >
            {t(locale, "addVehicle")}
          </Link>
        </div>
      ) : (
        <AccidentNewForm
          vehicles={lookup.vehicles.map((v) => ({
            id: v.id,
            label: [v.plate_number, v.fleet_number].filter(Boolean).join(" · "),
            archived: v.is_archived,
          }))}
          people={lookup.people.map((p) => ({
            id: p.id,
            label: p.full_name,
            archived: Boolean(p.archived_at),
          }))}
          tracker={{ enabled: trackerOn, timezone: session.organization.timezone }}
        />
      )}
    </div>
  );
}
