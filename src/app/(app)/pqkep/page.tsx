// src/app/(app)/pqkep/page.tsx — PQ-KEP: «Центр готовности» (S1). Кольцо готовности +
// «Требует действий» (ampel-задачи) + «Разделы» со статусами + компактная строка
// сотрудников/водителей. Индекс считает computeReadiness (чистая логика, readiness.ts).
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppIcon } from "@/components/ui/app-icon";
import { ReadinessRing } from "@/components/pqkep/readiness-ring";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { PQ_DOC_NAME_KEY, latestByTypeAndLabel, nachweisStatus, worstNachweisStatus } from "@/lib/pqkep/nachweise";
import { getPqKepSummary, getPqNachweise, getPqProfile, getPqYearData } from "@/lib/pqkep/query";
import { computeReadiness } from "@/lib/pqkep/readiness";
import type { ReadinessInput, ReadinessTask } from "@/lib/pqkep/readiness";
import { PQ_DOCUMENT_TYPES } from "@/types/database";

export default async function PqKepPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "compliance")) redirect("/fleet");
  const locale = resolveLocale(session.profile?.locale);
  const orgId = session.organization.id;
  const today = new Date().toISOString().slice(0, 10);

  const [summary, yearData, nachweiseData, profile] = await Promise.all([
    getPqKepSummary(orgId),
    getPqYearData(orgId),
    getPqNachweise(orgId),
    getPqProfile(orgId),
  ]);

  // Один статус на doc_type — худший из (label-)записей этого типа (см. nachweis-card.tsx).
  const latestDocs = latestByTypeAndLabel(nachweiseData.documents);
  const nachweise = {} as ReadinessInput["nachweise"];
  for (const docType of PQ_DOCUMENT_TYPES) {
    const required = docType === "gueterkraft_lizenz" ? nachweiseData.gueterkraftRequired : true;
    const entries = [...latestDocs.values()].filter((d) => d.doc_type === docType);
    nachweise[docType] =
      entries.length === 0
        ? nachweisStatus(null, today, required)
        : worstNachweisStatus(entries.map((d) => nachweisStatus(d, today, required)));
  }

  // Обороты: N-2/N-1/N — «прошлый» = N-1 (индекс 1), «текущий» = N (индекс 2).
  const revPrev = yearData.revenues[yearData.years[1]];
  const revCurrent = yearData.revenues[yearData.years[2]];
  const revenuePrevFilled = Boolean(revPrev && revPrev.total_cents !== null && revPrev.kep_cents !== null);
  const revenueCurrentFilled = Boolean(revCurrent && revCurrent.total_cents !== null && revCurrent.kep_cents !== null);

  const profileComplete = Boolean(
    profile &&
      profile.legal_form &&
      profile.street &&
      profile.postal_code &&
      profile.city &&
      profile.contact_name &&
      profile.clients.length > 0,
  );

  const readiness = computeReadiness({
    nachweise,
    driversMissingAusweis: summary.drivers.missing.length,
    unknownEmployees: yearData.unknownCount,
    revenueYearsFilled: { previous: revenuePrevFilled, current: revenueCurrentFilled },
    profileComplete,
  });

  const requiredDocCount = PQ_DOCUMENT_TYPES.filter(
    (dt) => dt !== "gueterkraft_lizenz" || nachweiseData.gueterkraftRequired,
  ).length;
  const okDocCount = PQ_DOCUMENT_TYPES.filter((dt) => nachweise[dt] === "ok").length;
  const dataSectionOk = yearData.unknownCount === 0 && revenuePrevFilled && revenueCurrentFilled;
  const hasRedTask = readiness.tasks.some((task) => task.severity === "red");

  function taskText(task: ReadinessTask): string {
    return tFormat(locale, task.labelKey, {
      name: task.docType ? t(locale, PQ_DOC_NAME_KEY[task.docType]) : "",
      count: task.count ?? 0,
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">PQ-KEP</h1>
        <a href="/api/pqkep/export" className="rounded-full border border-border bg-card px-3 py-2 text-sm">
          {t(locale, "exportExcel")}
        </a>
      </div>

      {/* Готовность: кольцо слева + текст справа. */}
      <section className="flex items-center gap-4 rounded-2xl bg-card p-4 shadow-sm">
        <ReadinessRing percent={readiness.percent} label={t(locale, "pqReadiness")} />
        <div className="min-w-0">
          <p className="text-sm font-medium text-muted-foreground">{t(locale, "pqReadiness")}</p>
          <p className="text-lg font-semibold">
            {readiness.tasks.length === 0
              ? t(locale, "pqAllReady")
              : tFormat(locale, "pqTasksLeft", { count: readiness.tasks.length })}
          </p>
        </div>
      </section>

      {/* Требует действий: red первыми (см. computeReadiness), пофамильно — водители без Ausweis. */}
      {readiness.tasks.length > 0 && (
        <section className="space-y-1 rounded-2xl bg-card p-4 shadow-sm">
          <p className={`flex items-center gap-1.5 text-sm font-semibold ${hasRedTask ? "text-danger" : "text-warning"}`}>
            <AppIcon name="warn" className="size-4" /> {t(locale, "pqBurning")}
          </p>
          <ul className="divide-y divide-border">
            {readiness.tasks.map((task) => (
              <li key={task.key}>
                <Link href={task.href} className="flex items-center gap-3 py-2.5 hover:underline">
                  <span
                    className={`size-2 shrink-0 rounded-full ${task.severity === "red" ? "bg-danger" : "bg-warning"}`}
                  />
                  <span className="min-w-0 flex-1 truncate text-sm">{taskText(task)}</span>
                </Link>
                {task.key === "ausweis" && summary.drivers.missing.length > 0 && (
                  <ul className="ml-5 space-y-1 pb-2">
                    {summary.drivers.missing.map((d) => (
                      <li key={d.id}>
                        <Link href={`/employees/${d.id}`} className="text-xs text-muted-foreground hover:underline">
                          {d.name}{" "}
                          <span className="text-danger">
                            ({t(locale, d.reason === "expired" ? "pqExpired" : "pqMissing")})
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Разделы: статус справа от ссылки. */}
      <section className="space-y-0.5 rounded-2xl bg-card p-2 shadow-sm">
        <p className="px-2 pb-1 pt-2 text-sm font-medium text-muted-foreground">{t(locale, "pqSectionsTitle")}</p>
        <Link
          href="/pqkep/profile"
          className="flex items-center justify-between gap-2 rounded-xl px-2 py-2.5 hover:bg-muted"
        >
          <span className="text-sm font-medium">{t(locale, "pqProfileLink")}</span>
          {profileComplete ? (
            <AppIcon name="ok" className="size-4 shrink-0 text-success" />
          ) : (
            <span className="shrink-0 rounded-full bg-warning/15 px-2 py-0.5 text-xs text-warning">
              {t(locale, "pqTaskProfile")}
            </span>
          )}
        </Link>
        <Link
          href="/pqkep/data"
          className="flex items-center justify-between gap-2 rounded-xl px-2 py-2.5 hover:bg-muted"
        >
          <span className="text-sm font-medium">{t(locale, "pqDataLink")}</span>
          {dataSectionOk ? (
            <AppIcon name="ok" className="size-4 shrink-0 text-success" />
          ) : (
            <span className="flex shrink-0 flex-wrap justify-end gap-1">
              {yearData.unknownCount > 0 && (
                <span className="rounded-full bg-warning/15 px-2 py-0.5 text-xs text-warning">
                  {tFormat(locale, "pqTaskUnknown", { count: yearData.unknownCount })}
                </span>
              )}
              {!(revenuePrevFilled && revenueCurrentFilled) && (
                <span className="rounded-full bg-warning/15 px-2 py-0.5 text-xs text-warning">
                  {t(locale, "pqTaskRevenue")}
                </span>
              )}
            </span>
          )}
        </Link>
        <Link
          href="/pqkep/documents"
          className="flex items-center justify-between gap-2 rounded-xl px-2 py-2.5 hover:bg-muted"
        >
          <span className="text-sm font-medium">{t(locale, "pqDocumentsLink")}</span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {tFormat(locale, "pqNachweiseCount", { ok: okDocCount, total: requiredDocCount })}
          </span>
        </Link>
        <div className="flex items-center justify-between gap-2 px-2 py-2.5">
          <span className="text-sm font-medium">{t(locale, "fleet")}</span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {tFormat(locale, "pqVehiclesSummary", {
              under: summary.vehicles.underThreshold,
              over: summary.vehicles.over,
            })}
          </span>
        </div>
      </section>

      {/* Сотрудники/водители — компактная строка (детали: /pqkep/data и /employees). */}
      <section className="flex items-center justify-between gap-2 rounded-2xl bg-card p-4 text-sm shadow-sm">
        <span className="font-medium">
          {t(locale, "employees")} · {summary.employees.total}
        </span>
        <span className="text-muted-foreground">
          {t(locale, "pqDrivers")}: {t(locale, "pqAusweisOk")} {summary.drivers.withAusweis}
          {summary.drivers.missing.length > 0 && (
            <>
              {" · "}
              <span className="text-danger">
                {t(locale, "pqAusweisMissing")} {summary.drivers.missing.length}
              </span>
            </>
          )}
        </span>
      </section>
    </div>
  );
}
