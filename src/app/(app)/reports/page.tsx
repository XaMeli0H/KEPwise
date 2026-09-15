import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { canExportReports } from "@/lib/auth/report-access";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { AppIcon } from "@/components/ui/app-icon";
import { showReportsHub, visibleReports, type ReportGroup } from "@/lib/reports/registry";

const GROUPS: { id: ReportGroup; titleKey: string }[] = [
  { id: "dossier", titleKey: "rptGroupDossier" },
  { id: "exports", titleKey: "rptGroupExports" },
  { id: "documents", titleKey: "rptGroupDocuments" },
];

export default async function ReportsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!showReportsHub(session)) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const rows = visibleReports(session);
  const observer = session.isPlatformAdmin && !session.supportMode;

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t(locale, "reportsNav")}</h1>
      {observer && (
        <p className="rounded-2xl bg-card p-3 text-xs text-muted-foreground shadow-sm">{t(locale, "rptSupportOnly")}</p>
      )}
      {GROUPS.map((g) => {
        const items = rows.filter((r) => r.group === g.id);
        if (!items.length) return null;
        return (
          <section key={g.id} className="space-y-1.5">
            <p className="px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t(locale, g.titleKey)}</p>
            <div className="rounded-2xl bg-card p-1.5 shadow-sm">
              {items.map((r) => {
                const disabled = r.soon || !r.href || (r.module === null && !canExportReports(session));
                const body = (
                  <>
                    <AppIcon name={r.group === "dossier" ? "file" : r.format === "xlsx" ? "download" : "list"} className="size-5 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">
                        {t(locale, r.titleKey)}
                        {r.soon && <span className="ml-2 rounded-full border border-border px-1.5 text-[10px] text-muted-foreground">{t(locale, "rptSoon")}</span>}
                      </span>
                      <span className="block text-xs text-muted-foreground">{t(locale, r.descKey)}</span>
                    </span>
                  </>
                );
                return disabled ? (
                  <div key={r.id} className="flex items-center gap-3 rounded-xl px-3 py-3 opacity-60">{body}</div>
                ) : (
                  <Link key={r.id} href={r.href!} prefetch={false} className="flex items-center gap-3 rounded-xl px-3 py-3 hover:bg-muted">{body}</Link>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
