// Список инструктажей (§ 7.1 спека). Первый экран отвечает на один вопрос:
// что осталось разобрать. Поэтому долги — сверху, до таблицы.
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { createClient } from "@/lib/supabase/server";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, t, tFormat, type Locale } from "@/lib/i18n/messages";
import { getCoverage, listBriefings, type BriefingListRow } from "@/lib/briefings/query";
import type { BriefingCategory, BriefingStatus, JobRole } from "@/types/database";

const CATEGORY_KEY: Record<BriefingCategory, string> = {
  arbeitsschutz: "briefingCatArbeitsschutz",
  datenschutz: "briefingCatDatenschutz",
  fahrer_uvv: "briefingCatFahrerUvv",
  ladungssicherung: "briefingCatLadungssicherung",
  brandschutz: "briefingCatBrandschutz",
  gefahrstoffe: "briefingCatGefahrstoffe",
};

const STATUS_KEY: Record<BriefingStatus, string> = {
  draft: "briefingStatusDraft",
  closed: "briefingStatusClosed",
  annulled: "briefingStatusAnnulled",
};

const JOB_ROLE_KEY: Record<JobRole, string> = {
  driver: "jobRoleDriver",
  dispatcher: "jobRoleDispatcher",
  fleet_manager: "jobRoleFleetManager",
  mechanic: "jobRoleMechanic",
  warehouse: "jobRoleWarehouse",
  accountant: "jobRoleAccountant",
  hr: "jobRoleHr",
  office: "jobRoleOffice",
  management: "jobRoleManagement",
  other: "jobRoleOther",
};

function rolesLine(roles: JobRole[], locale: Locale): string {
  return roles.map((r) => t(locale, JOB_ROLE_KEY[r])).join(" · ");
}

function BriefingRow({ row, locale }: { row: BriefingListRow; locale: Locale }) {
  const done = row.counts.signed + row.counts.paper;
  const total = done + row.counts.pending + row.counts.absent;
  const tone =
    row.status === "annulled"
      ? "bg-muted text-muted-foreground"
      : row.status === "closed"
        ? "bg-success/15 text-success"
        : "bg-warning/15 text-warning";

  return (
    <Link
      href={`/compliance-management/briefings/${row.id}`}
      className="flex items-center justify-between gap-3 rounded-2xl bg-card p-4 shadow-sm"
    >
      <div className="min-w-0">
        <p className="truncate font-medium">{row.title}</p>
        <p className="text-xs text-muted-foreground">
          {t(locale, CATEGORY_KEY[row.category])} · <span className="tabular-nums">{row.briefing_date}</span>
          {row.job_roles.length > 0 ? ` · ${rolesLine(row.job_roles, locale)}` : ""}
        </p>
        <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
          {tFormat(locale, "briefingSignedOf", { done, total })}
        </p>
      </div>
      <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${tone}`}>
        {t(locale, STATUS_KEY[row.status])}
      </span>
    </Link>
  );
}

export default async function BriefingsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "compliance")) {
    redirect(homePath(session));
  }
  const locale = resolveLocale(session.profile?.locale);
  const canEdit = canEditModule(session, "compliance");
  const supabase = await createClient();
  const orgId = session.organization.id;
  const today = todayIn(session.organization.timezone);

  // Две независимые выборки — одной волной, не ступенями.
  const [rows, coverage] = await Promise.all([
    listBriefings(supabase, orgId),
    getCoverage(supabase, orgId, today),
  ]);

  const { never, overdue, dueSoon, uncoveredRoles } = coverage.gaps;
  const hasDebts =
    never.length > 0 || overdue.length > 0 || dueSoon.length > 0 || uncoveredRoles.length > 0;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{t(locale, "toolsAnnualTraining")}</h1>
        {canEdit && (
          <Link
            href="/compliance-management/briefings/new"
            className="shrink-0 rounded-xl bg-accent px-3 py-1.5 text-sm font-medium text-accent-foreground"
          >
            {t(locale, "briefingsNew")}
          </Link>
        )}
      </div>

      {hasDebts && (
        <section className="space-y-1 rounded-2xl border border-border bg-card p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t(locale, "briefingDebtsTitle")}
          </p>
          {overdue.length > 0 && (
            <p className="text-sm tabular-nums text-danger">
              {tFormat(locale, "briefingDebtOverdue", { n: overdue.length })}
            </p>
          )}
          {never.length > 0 && (
            <p className="text-sm tabular-nums text-danger">
              {tFormat(locale, "briefingDebtNever", { n: never.length })}
            </p>
          )}
          {dueSoon.length > 0 && (
            <p className="text-sm tabular-nums text-warning">
              {tFormat(locale, "briefingDebtDueSoon", { n: dueSoon.length })}
            </p>
          )}
          {/* Должности, по которым нет ни одного инструктажа: напоминания о них
              молчат по построению (иначе новая компания краснеет в первый день),
              и это единственное место, где о них скажут. */}
          {uncoveredRoles.length > 0 && (
            <p className="text-sm text-muted-foreground">
              {tFormat(locale, "briefingUncoveredRoles", { roles: rolesLine(uncoveredRoles, locale) })}
            </p>
          )}
        </section>
      )}

      {rows.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border p-4 text-sm text-muted-foreground">
          {t(locale, "briefingsEmptyHint")}
        </p>
      ) : (
        <div className="space-y-2">
          {rows.map((row) => (
            <BriefingRow key={row.id} row={row} locale={locale} />
          ))}
        </div>
      )}
    </div>
  );
}
