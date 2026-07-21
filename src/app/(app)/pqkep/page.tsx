import { Fragment } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppIcon } from "@/components/ui/app-icon";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getPqKepSummary } from "@/lib/pqkep/query";
import type { EmploymentType } from "@/types/database";

const TYPE_KEY: Record<EmploymentType, string> = {
  full_time: "pqFullTime",
  part_time: "pqPartTime",
  mini_job: "pqMiniJob",
  temporary: "pqTemporary",
  lent_out: "pqLentOut",
  borrowed: "pqBorrowed",
  managing_director: "pqManagingDir",
  unknown: "pqUnknown",
};

export default async function PqKepPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "compliance")) redirect("/fleet");
  const locale = resolveLocale(session.profile?.locale);
  const s = await getPqKepSummary(session.organization.id);

  const stat = (label: string, value: number | string, accent?: string) => (
    <div className="rounded-full bg-muted px-3 py-2 text-center">
      <p className={`text-lg font-semibold ${accent ?? ""}`}>{value}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">PQ-KEP</h1>
        <a href="/api/pqkep/export" className="rounded-full border border-border bg-card px-3 py-2 text-sm">
          {t(locale, "exportExcel")}
        </a>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Link href="/pqkep/profile" className="rounded-2xl bg-card p-3 text-sm font-medium shadow-sm hover:bg-muted">
          {t(locale, "pqProfileLink")} →
        </Link>
        <Link href="/pqkep/data" className="rounded-2xl bg-card p-3 text-sm font-medium shadow-sm hover:bg-muted">
          {t(locale, "pqDataLink")} →
        </Link>
        <Link href="/pqkep/documents" className="rounded-2xl bg-card p-3 text-sm font-medium shadow-sm hover:bg-muted">
          {t(locale, "pqDocumentsLink")} →
        </Link>
      </div>

      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm font-medium">{t(locale, "fleet")} · {s.vehicles.total}</p>
        <div className="grid grid-cols-3 gap-2">
          {stat("≤ 3.5 t", s.vehicles.underThreshold)}
          {stat("> 3.5 t", s.vehicles.over)}
          {stat("M1 / N1 / N2 / N3", `${s.vehicles.byClass.M1}/${s.vehicles.byClass.N1}/${s.vehicles.byClass.N2}/${s.vehicles.byClass.N3}`)}
        </div>
      </section>

      <details className="rounded-2xl bg-card p-4 shadow-sm">
        <summary className="cursor-pointer text-sm font-medium">
          {t(locale, "employees")} · {s.employees.total}
        </summary>
        <div className="mt-3 grid grid-cols-4 gap-2">
          {(Object.keys(TYPE_KEY) as EmploymentType[]).map((k) => (
            <Fragment key={k}>{stat(t(locale, TYPE_KEY[k]), s.employees.byType[k])}</Fragment>
          ))}
        </div>
        <ul className="mt-3 divide-y divide-border">
          {s.employees.list.map((e) => (
            <li key={e.id} className="py-2">
              <Link
                href={`/employees/${e.id}`}
                className="flex items-center justify-between gap-2 text-sm hover:underline"
              >
                <span className="truncate font-medium">{e.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {t(locale, TYPE_KEY[e.type])}
                  {e.isDriver ? ` · ${t(locale, "driver")}` : ""}
                </span>
              </Link>
              {e.notes && <p className="mt-0.5 text-xs text-muted-foreground">{e.notes}</p>}
            </li>
          ))}
        </ul>
      </details>

      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm font-medium">{t(locale, "pqDrivers")} · {s.drivers.total}</p>
        <div className="grid grid-cols-2 gap-2">
          {stat(t(locale, "pqAusweisOk"), s.drivers.withAusweis, "text-success")}
          {stat(t(locale, "pqAusweisMissing"), s.drivers.missing.length, s.drivers.missing.length ? "text-danger" : undefined)}
        </div>
        {s.drivers.missing.length > 0 && (
          <div className="mt-2 space-y-1 rounded-xl bg-danger/10 p-3">
            <p className="text-xs font-medium text-danger"><AppIcon name="warn" className="inline size-3.5 -translate-y-px" /> {t(locale, "pqWarning")}</p>
            {s.drivers.missing.map((d) => (
              <Link
                key={d.id}
                href={`/employees/${d.id}`}
                className="block text-sm text-foreground hover:underline"
              >
                {d.name}{" "}
                <span className="text-xs text-danger">
                  ({t(locale, d.reason === "expired" ? "pqExpired" : "pqMissing")})
                </span>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
