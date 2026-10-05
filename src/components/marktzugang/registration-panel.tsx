// src/components/marktzugang/registration-panel.tsx — регистрация в
// Anbieterverzeichnis на трекере BNetzA (ТЗ § 7): статус со пояснением, форма,
// Führungszeugnis по каждому GF, данные для онлайн-формы, журнал статусов.
// Штраф «до 500 000 €» — только если человек сам отметил «не подавал» (R-F3).
import Link from "next/link";
import { bnetzaStaff, fleetEmpty } from "@/lib/marktzugang/export-model";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { formatDate, formatDateTime } from "@/lib/i18n/datetime";
import type { MaState } from "@/lib/marktzugang/query";
import { COLOR_BADGE } from "./status";
import { registrationLabel } from "./tracker-card";
import { MaRegistrationForm } from "./registration-form";
import { MaDirectorFz } from "./director-fz";

export function RegistrationPanel({ state, locale, canEdit }: { state: MaState; locale: Locale; canEdit: boolean }) {
  const { registration: reg, profile } = state;
  const kapital = ["gmbh", "ug", "ag", "gmbh_co_kg"].includes(profile?.legal_form_code ?? "");

  return (
    <div className="space-y-3">
      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-semibold">{t(locale, "maRegTitle")}</p>
          <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${COLOR_BADGE[reg.color]}`}>
            {registrationLabel(locale, reg.status)}
          </span>
        </div>
        <p className="text-sm text-muted-foreground">
          {tFormat(locale, reg.hintKey, { date: reg.until ? formatDate(reg.until, null, locale) : "" })}
        </p>
        {reg.showFine && (
          <p className="rounded-xl bg-danger/15 px-3 py-2 text-sm text-danger">{t(locale, "maFineBannerLong")}</p>
        )}
        {reg.checkStatus && (
          <p className="rounded-xl bg-warning/10 px-3 py-2 text-sm text-warning">{t(locale, "maRegCheckStatus")}</p>
        )}
        {(reg.status === "provisional" || reg.status === "registered") && !profile?.bnetza_customer_reported_on && (
          <p className="rounded-xl bg-warning/10 px-3 py-2 text-sm text-warning">{t(locale, "maRegReportCustomer")}</p>
        )}
        <MaRegistrationForm
          canEdit={canEdit}
          kapitalgesellschaft={kapital}
          initial={{
            bnetza_status: profile?.bnetza_status ?? "unknown",
            bnetza_applied_on: profile?.bnetza_applied_on ?? "",
            bnetza_stammnummer: profile?.bnetza_stammnummer ?? "",
            bnetza_registered_on: profile?.bnetza_registered_on ?? "",
            bnetza_provisional_until: profile?.bnetza_provisional_until ?? "",
            bnetza_note: profile?.bnetza_note ?? "",
            bnetza_route: profile?.bnetza_route ?? "",
            elster_ready: profile?.elster_ready ?? false,
            bnetza_customer_reported_on: profile?.bnetza_customer_reported_on ?? "",
          }}
          defaultProvisionalUntil={state.catalog.provisionalUntil}
          clients={profile?.clients ?? []}
        />
      </section>

    </div>
  );
}

/** После списка документов (макет владельца): Führungszeugnis по GF, данные для формы, история. */
export function RegistrationExtras({ state, locale, canEdit }: { state: MaState; locale: Locale; canEdit: boolean }) {
  const { facts } = state;
  // То же правило, что у листа BNetzA (E1): экран и PDF не расходятся.
  const { total: staffTotal, kep: staffKep } = bnetzaStaff(state.headcount);
  const noFleet = fleetEmpty(state.fleet);
  const kepFleet = state.fleet.filter((r) => r.used_for_kep);
  const fleetBy = (c: string) => kepFleet.filter((r) => r.weight_class === c).reduce((n, r) => n + r.vehicles, 0);
  // Люди без даты начала в сумму не входят (П11) — скажем об этом рядом с
  // числом, иначе 0 уйдёт в анкету BNetzA как факт (QA 29.09).
  const noStart = state.gaps.find((g) => g.gap === "employees_no_start")?.n ?? 0;
  const activeIds = new Set(facts.directors.map((d) => d.key));
  const activeDirectors = state.directors.filter((d) => activeIds.has(d.id));
  return (
    <div className="space-y-3">
      {facts.route === "documents" && (
        <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
          <p className="text-sm font-semibold">{t(locale, "maFzTitle")}</p>
          <p className="text-xs text-muted-foreground">{t(locale, "maFzHint")}</p>
          {activeDirectors.length === 0 ? (
            <Link href="/marktzugang/profile" className="text-sm font-medium text-accent hover:underline">
              {t(locale, "maWhyDirectors")} →
            </Link>
          ) : (
            <ul className="divide-y divide-border">
              {activeDirectors.map((d) => (
                <li key={d.id} className="py-2">
                  <MaDirectorFz
                    director={{ id: d.id, full_name: d.full_name, since: d.since, until: d.until, fz_ordered_on: d.fz_ordered_on }}
                    canEdit={canEdit}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm font-semibold">{t(locale, "maFormDataTitle")}</p>
        <p className="text-xs text-muted-foreground">{t(locale, "maFormDataHint")}</p>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
          <dt className="text-muted-foreground">{t(locale, "maFormStaffTotal")}</dt>
          <dd className="text-right font-medium tabular-nums">{staffTotal}</dd>
          <dt className="text-muted-foreground">{t(locale, "maFormStaffKep")}</dt>
          <dd className="text-right font-medium tabular-nums">{staffKep}</dd>
          {noStart > 0 && (
            <>
              <dt className="col-span-2 text-xs text-warning">{tFormat(locale, "maFormStaffNoStart", { count: noStart })}</dt>
            </>
          )}
          {noFleet ? (
            // Машин нет в KEPwise — не «0 / 0», а пробел данных (E2).
            <dt className="col-span-2 text-xs text-warning">{t(locale, "maFormNoFleet")}</dt>
          ) : (
            <>
              <dt className="text-muted-foreground">{t(locale, "maFormVehiclesLight")}</dt>
              <dd className="text-right font-medium tabular-nums">{fleetBy("light")}</dd>
              <dt className="text-muted-foreground">{t(locale, "maFormVehiclesHeavy")}</dt>
              <dd className="text-right font-medium tabular-nums">{fleetBy("heavy")}</dd>
            </>
          )}
          {fleetBy("unknown") > 0 && (
            <>
              <dt className="text-muted-foreground">{t(locale, "maFormVehiclesUnknown")}</dt>
              <dd className="text-right font-medium tabular-nums">{fleetBy("unknown")}</dd>
            </>
          )}
        </dl>
      </section>

      {state.events.length > 0 && (
        <details className="rounded-2xl bg-card p-4 shadow-sm">
          <summary className="cursor-pointer text-sm font-semibold">{t(locale, "maRegHistory")}</summary>
          <ul className="mt-2 space-y-1 text-xs">
            {state.events.map((e) => (
              <li key={e.id} className="flex justify-between gap-2">
                <span>
                  {registrationLabel(locale, e.status)}
                  {e.happened_on ? ` · ${formatDate(e.happened_on, null, locale)}` : ""}
                  {e.stammnummer ? ` · ${e.stammnummer}` : ""}
                  {e.note && e.note !== "migration 209" ? (
                    <span className="block text-muted-foreground">{e.note}</span>
                  ) : null}
                </span>
                <span className="shrink-0 text-muted-foreground">{formatDateTime(e.recorded_at, null, locale)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
