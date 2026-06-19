import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getPqKepSummary } from "@/lib/pqkep/query";
import type { EmploymentType } from "@/types/database";

const TYPE_KEY: Record<EmploymentType, string> = {
  full_time: "pqFullTime",
  part_time: "pqPartTime",
  mini_job: "pqMiniJob",
  unknown: "pqUnknown",
};

export default async function PqKepPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "compliance")) redirect("/fleet");
  const locale = resolveLocale(session.profile?.locale);
  const s = await getPqKepSummary(session.organization.id);

  const stat = (label: string, value: number | string, accent?: string) => (
    <div className="rounded-xl bg-muted px-3 py-2 text-center">
      <p className={`text-lg font-semibold ${accent ?? ""}`}>{value}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">PQ-KEP</h1>
        <a href="/api/pqkep/export" className="rounded-xl border border-border bg-card px-3 py-2 text-sm">
          {t(locale, "fuelExportCsv")}
        </a>
      </div>

      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm font-medium">{t(locale, "fleet")} · {s.vehicles.total}</p>
        <div className="grid grid-cols-3 gap-2">
          {stat("≤ 3.5 t", s.vehicles.underThreshold)}
          {stat("> 3.5 t", s.vehicles.over)}
          {stat("M1 / N1 / N2 / N3", `${s.vehicles.byClass.M1}/${s.vehicles.byClass.N1}/${s.vehicles.byClass.N2}/${s.vehicles.byClass.N3}`)}
        </div>
      </section>

      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm font-medium">{t(locale, "employees")} · {s.employees.total}</p>
        <div className="grid grid-cols-4 gap-2">
          {(Object.keys(TYPE_KEY) as EmploymentType[]).map((k) =>
            stat(t(locale, TYPE_KEY[k]), s.employees.byType[k]),
          )}
        </div>
      </section>

      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm font-medium">{t(locale, "pqDrivers")} · {s.drivers.total}</p>
        <div className="grid grid-cols-2 gap-2">
          {stat(t(locale, "pqAusweisOk"), s.drivers.withAusweis, "text-success")}
          {stat(t(locale, "pqAusweisMissing"), s.drivers.missing.length, s.drivers.missing.length ? "text-danger" : undefined)}
        </div>
        {s.drivers.missing.length > 0 && (
          <div className="mt-2 space-y-1 rounded-xl bg-danger/10 p-3">
            <p className="text-xs font-medium text-danger">⚠ {t(locale, "pqWarning")}</p>
            {s.drivers.missing.map((d) => (
              <p key={d.id} className="text-sm text-foreground">
                {d.name}{" "}
                <span className="text-xs text-danger">
                  ({t(locale, d.reason === "expired" ? "pqExpired" : "pqMissing")})
                </span>
              </p>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
