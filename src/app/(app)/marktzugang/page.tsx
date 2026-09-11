// src/app/(app)/marktzugang/page.tsx — Marktzugang: «Центр готовности» (§§ 4–6 PostG).
// Сверху — статус регистрации в Anbieterverzeichnis Bundesnetzagentur (главное на
// экране: без записи в реестре почтовые услуги запрещены, § 4 PostG). Ниже — кольцо
// готовности + «Требует действий» (ampel-задачи) + «Разделы» со статусами + компактная
// строка сотрудников/водителей. Индекс считает computeReadiness (readiness.ts).
import Link from "next/link";
import { homePath } from "@/lib/auth/home";
import { redirect } from "next/navigation";
import { AppIcon } from "@/components/ui/app-icon";
import { ReadinessRing } from "@/components/marktzugang/readiness-ring";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDate } from "@/lib/i18n/datetime";
import { MA_DOC_NAME_KEY } from "@/lib/marktzugang/nachweise";
import {
  getAusweisNoticeCoverage,
  getMaHeadcount,
  getMarktzugangSummary,
  getMaNachweise,
  getMaProfile,
} from "@/lib/marktzugang/query";
import { buildReadinessInput, computeReadiness } from "@/lib/marktzugang/readiness";
import type { ReadinessTask } from "@/lib/marktzugang/readiness";
import { MA_DOCUMENT_TYPES } from "@/types/database";
import type { MaRegistrationStatus } from "@/types/database";

const REG_BADGE: Record<MaRegistrationStatus, string> = {
  not_submitted: "bg-danger/15 text-danger",
  rejected: "bg-danger/15 text-danger",
  submitted: "bg-warning/15 text-warning",
  provisional: "bg-warning/15 text-warning",
  registered: "bg-success/15 text-success",
};

const REG_STATUS_LABEL_KEY: Record<MaRegistrationStatus, string> = {
  not_submitted: "maRegStNotSubmitted",
  submitted: "maRegStSubmitted",
  provisional: "maRegStProvisional",
  registered: "maRegStRegistered",
  rejected: "maRegStRejected",
};

export default async function MarktzugangPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "compliance")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const orgId = session.organization.id;
  const today = new Date().toISOString().slice(0, 10);

  const [summary, headcount, nachweiseData, profile, noticesCoverage] = await Promise.all([
    getMarktzugangSummary(orgId),
    getMaHeadcount(orgId, today),
    getMaNachweise(orgId),
    getMaProfile(orgId),
    getAusweisNoticeCoverage(orgId),
  ]);

  // Сборка входа готовности — общий хелпер buildReadinessInput (readiness.ts):
  // печатный отчёт /marktzugang/report обязан считать ровно так же, как эта страница.
  const readinessInput = buildReadinessInput(
    { summary, unknownCount: headcount.unknownCount, nachweiseData, profile, today },
    noticesCoverage,
  );
  const { nachweise, profileComplete, registration } = readinessInput;
  const readiness = computeReadiness(readinessInput);

  const requiredDocCount = MA_DOCUMENT_TYPES.filter((dt) => nachweise[dt] !== "not_required").length;
  const okDocCount = MA_DOCUMENT_TYPES.filter((dt) => nachweise[dt] === "ok").length;
  const hasRedTask = readiness.tasks.some((task) => task.severity === "red");

  function taskText(task: ReadinessTask): string {
    return tFormat(locale, task.labelKey, {
      name: task.docType ? t(locale, MA_DOC_NAME_KEY[task.docType]) : "",
      count: task.count ?? 0,
    });
  }

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t(locale, "marktzugang")}</h1>

      {/* Регистрация в Anbieterverzeichnis — главное на экране: § 4 PostG запрещает
          оказание почтовых услуг без записи в реестре, штраф до 500 000 €. */}
      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-medium text-muted-foreground">{t(locale, "maRegTitle")}</p>
          <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${REG_BADGE[registration.status]}`}>
            {t(locale, REG_STATUS_LABEL_KEY[registration.status])}
          </span>
        </div>
        {profile && (
          <dl className="space-y-1 text-sm">
            {profile.bnetza_stammnummer && (
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">{t(locale, "maStammnummer")}</dt>
                <dd className="font-medium">{profile.bnetza_stammnummer}</dd>
              </div>
            )}
            {profile.bnetza_applied_on && (
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">{t(locale, "maAppliedOn")}</dt>
                <dd className="font-medium">{formatDate(profile.bnetza_applied_on, null, locale)}</dd>
              </div>
            )}
            {profile.bnetza_registered_on && (
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">{t(locale, "maRegisteredOn")}</dt>
                <dd className="font-medium">{formatDate(profile.bnetza_registered_on, null, locale)}</dd>
              </div>
            )}
            {profile.bnetza_provisional_until && (
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">{t(locale, "maProvisionalUntil")}</dt>
                <dd className="font-medium">{formatDate(profile.bnetza_provisional_until, null, locale)}</dd>
              </div>
            )}
          </dl>
        )}
        {registration.status === "not_submitted" && (
          <p className="rounded-xl bg-danger/15 px-3 py-2 text-sm text-danger">{t(locale, "maFineWarning")}</p>
        )}
      </section>

      {/* Готовность: кольцо слева + текст справа. */}
      <section className="flex items-center gap-4 rounded-2xl bg-card p-4 shadow-sm">
        <ReadinessRing percent={readiness.percent} label={t(locale, "maReadiness")} />
        <div className="min-w-0">
          <p className="text-sm font-medium text-muted-foreground">{t(locale, "maReadiness")}</p>
          <p className="text-lg font-semibold">
            {readiness.tasks.length === 0
              ? t(locale, "maAllReady")
              : tFormat(locale, "maTasksLeft", { count: readiness.tasks.length })}
          </p>
        </div>
      </section>

      {/* Требует действий: red первыми (см. computeReadiness), пофамильно — водители без Ausweis. */}
      {readiness.tasks.length > 0 && (
        <section className="space-y-1 rounded-2xl bg-card p-4 shadow-sm">
          <p className={`flex items-center gap-1.5 text-sm font-semibold ${hasRedTask ? "text-danger" : "text-warning"}`}>
            <AppIcon name="warn" className="size-4" /> {t(locale, "maBurning")}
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
                            ({t(locale, d.reason === "expired" ? "maExpired" : "maMissing")})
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
        <p className="px-2 pb-1 pt-2 text-sm font-medium text-muted-foreground">{t(locale, "maSectionsTitle")}</p>
        <Link
          href="/marktzugang/profile"
          className="flex items-center justify-between gap-2 rounded-xl px-2 py-2.5 hover:bg-muted"
        >
          <span className="text-sm font-medium">{t(locale, "maProfileLink")}</span>
          {profileComplete ? (
            <AppIcon name="ok" className="size-4 shrink-0 text-success" />
          ) : (
            <span className="shrink-0 rounded-full bg-warning/15 px-2 py-0.5 text-xs text-warning">
              {t(locale, "maTaskProfile")}
            </span>
          )}
        </Link>
        <Link
          href="/marktzugang/documents"
          className="flex items-center justify-between gap-2 rounded-xl px-2 py-2.5 hover:bg-muted"
        >
          <span className="text-sm font-medium">{t(locale, "maDocumentsLink")}</span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {tFormat(locale, "maNachweiseCount", { ok: okDocCount, total: requiredDocCount })}
          </span>
        </Link>
        <Link
          href="/employees"
          className="flex items-center justify-between gap-2 rounded-xl px-2 py-2.5 hover:bg-muted"
        >
          <span className="text-sm font-medium">{t(locale, "maNoticesSection")}</span>
          {noticesCoverage.drivers === 0 || noticesCoverage.notified >= noticesCoverage.drivers ? (
            <AppIcon name="ok" className="size-4 shrink-0 text-success" />
          ) : (
            <span className="shrink-0 rounded-full bg-warning/15 px-2 py-0.5 text-xs text-warning">
              {tFormat(locale, "maNoticesCount", { done: noticesCoverage.notified, total: noticesCoverage.drivers })}
            </span>
          )}
        </Link>
        <Link
          href="/marktzugang/subcontractors"
          className="flex items-center justify-between gap-2 rounded-xl px-2 py-2.5 hover:bg-muted"
        >
          <span className="text-sm font-medium">{t(locale, "maSubcontractorsLink")}</span>
        </Link>
        <a
          href="/marktzugang/report"
          className="flex items-center justify-between gap-2 rounded-xl px-2 py-2.5 hover:bg-muted"
        >
          <span className="text-sm font-medium">{t(locale, "maReportPdf")}</span>
        </a>
      </section>

      {/* Сотрудники/водители — компактная строка (детали: /employees). */}
      <section className="flex items-center justify-between gap-2 rounded-2xl bg-card p-4 text-sm shadow-sm">
        <span className="font-medium">
          {t(locale, "employees")} · {summary.employees.total}
        </span>
        <span className="text-muted-foreground">
          {t(locale, "maDrivers")}: {t(locale, "maAusweisOk")} {summary.drivers.withAusweis}
          {summary.drivers.missing.length > 0 && (
            <>
              {" · "}
              <span className="text-danger">
                {t(locale, "maAusweisMissing")} {summary.drivers.missing.length}
              </span>
            </>
          )}
        </span>
      </section>
    </div>
  );
}
