import Link from "next/link";
import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { canEditModule, getSessionContext } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { incidentsLookup } from "@/lib/incidents/lookup-server";
import { FineForm } from "@/components/incidents/fine-form";

/**
 * Заведение штрафа. Смотреть тут нечего — экран существует ради записи, поэтому
 * без права «изменять» сюда не пускаем вовсе, а не показываем форму, которая
 * откажет на «Сохранить».
 *
 * Машины и люди берутся узкой служебной выборкой (`incidentsLookup`): политики
 * чтения `vehicles` и `employees` права `incidents` не знают, и обычным клиентом
 * человек увидел бы пустой список машин без единой ошибки на экране.
 */
export default async function NewFinePage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!canEditModule(session, "incidents")) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const lookup = await incidentsLookup(session);

  return (
    <div className="space-y-3">
      <Link href="/incidents/fines" className="text-xs text-muted-foreground hover:underline">
        ‹ {t(locale, "incFines")}
      </Link>
      <h1 className="text-xl font-semibold">{t(locale, "fineNew")}</h1>
      {/* Машин в фирме ещё нет — форма показала бы пустой обязательный список и
          отказала бы на «Сохранить», не объяснив причину (находка обхода
          маршрутов, пустая организация). Вместо формы — что сделать и куда. */}
      {lookup.vehicles.length === 0 ? (
        <div className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
          <p className="text-sm font-medium">{t(locale, "noVehicles")}</p>
          <p className="text-sm text-muted-foreground">{t(locale, "fineNeedsVehicle")}</p>
          <Link
            href="/fleet/new"
            className="inline-flex rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground"
          >
            {t(locale, "addVehicle")}
          </Link>
        </div>
      ) : (
      <FineForm
        orgId={session.organization.id}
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
      />
      )}
    </div>
  );
}
