import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { companyViewLabel } from "@/lib/auth/scope";
import { AppIcon } from "@/components/ui/app-icon";
import { pickTarget, rowAvailability, showReportsHub, visibleReports, type ReportGroup } from "@/lib/reports/registry";
import { DownloadLink } from "@/components/download/download-link";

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
  const headName = companyViewLabel(session, t(locale, "depotHead"), t(locale, "allLocTitle"));
  // Наблюдатель провайдера без открытой сессии поддержки: хаб виден целиком,
  // но каждая строка (не только досье) закрыта — rowAvailability считает то же
  // самое условие per-row, здесь только для баннера сверху.
  const observerBlocked = session.isPlatformAdmin && session.observerMode && !session.supportMode;

  return (
    <div className="space-y-4">
      <h1 className="page-title">{t(locale, "reportsNav")}</h1>
      {observerBlocked && (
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
                const availability = rowAvailability(session, r);
                const badgeKey =
                  availability === "soon"
                    ? "rptSoon"
                    : availability === "support_only"
                      ? "rptSupportOnlyBadge"
                      : availability === "pick_location"
                        ? "allLocReportPick"
                        : null;
                // «Hauptstandort» = вся фирма, а отчёт по одной локации: открыт, считает головную.
                const badgeText =
                  availability === "head_only" ? tFormat(locale, "rptOnlyLocationBadge", { name: headName }) : badgeKey ? t(locale, badgeKey) : null;
                const body = (
                  <>
                    <AppIcon name={r.group === "dossier" ? "file" : r.format === "xlsx" ? "download" : "list"} className="size-5 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">
                        {t(locale, r.titleKey)}
                        {badgeText && (
                          <span className="ml-2 rounded-full border border-border px-1.5 text-[10px] text-muted-foreground">
                            {badgeText}
                          </span>
                        )}
                      </span>
                      <span className="block text-xs text-muted-foreground">{t(locale, r.descKey)}</span>
                    </span>
                  </>
                );
                // «Все локации»: отчёт по одной локации — серая строка, но нажимается и
                // ведёт на «Выбери локацию» (после выбора — на сам отчёт или хаб).
                if (availability === "pick_location") {
                  return (
                    <Link key={r.id} href={pickTarget(r)} prefetch={false} className="flex items-center gap-3 rounded-xl px-3 py-3 opacity-60 hover:bg-muted">
                      {body}
                    </Link>
                  );
                }
                if (availability !== "open" && availability !== "head_only") {
                  return <div key={r.id} className="flex items-center gap-3 rounded-xl px-3 py-3 opacity-60">{body}</div>;
                }
                const rowClass = "flex items-center gap-3 rounded-xl px-3 py-3 hover:bg-muted";
                // Строка выгрузки ведёт на /api/…, и <Link> тут не годится даже с
                // prefetch={false}: клик запускает роут ДВАЖДЫ — клиентский роутер делает
                // RSC-запрос (роут отработал, файл собран, строка в журнал записана), видит
                // не-RSC content-type и уходит в doMpaNavigation, браузер идёт по адресу и
                // роут выполняется снова. Журнал выгрузок append-only и служит
                // доказательством (HGB), поэтому удвоение врёт о том, сколько раз выгружали.
                // С 02.10 у выгрузки два формата: Excel (как раньше) и PDF для чтения и печати.
                const pill = "rounded-full border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted";
                const pdfHref = `${r.href!}${r.href!.includes("?") ? "&" : "?"}format=pdf`;
                return r.href!.startsWith("/api/") ? (
                  <div key={r.id} className="flex flex-wrap items-center gap-3 rounded-xl px-3 py-3">
                    <span className="flex min-w-0 flex-1 items-center gap-3">{body}</span>
                    <span className="flex gap-2">
                      <DownloadLink href={r.href!} className={pill}>Excel</DownloadLink>
                      <DownloadLink href={pdfHref} className={pill}>PDF</DownloadLink>
                      {/* «Открыть» (02.11): тот же PDF во вкладке; обычная <a> — один запуск роута. */}
                      {r.view ? (
                        <a href={`${pdfHref}&view=1`} target="_blank" rel="noopener" className={pill}>
                          {t(locale, "exportOpen")}
                        </a>
                      ) : null}
                    </span>
                  </div>
                ) : (
                  <Link key={r.id} href={r.href!} prefetch={false} className={rowClass}>{body}</Link>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
