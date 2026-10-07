// src/app/(app)/settings/linked/page.tsx — «Связанные фирмы» (236).
//
// Связка живёт на головной фирме, поэтому в локации раздела нет (как и остальных
// настроек компании). Видят владелец и админ; подтверждает и рвёт только владелец.
import { redirect } from "next/navigation";
import { listCompanyLinks, type CompanyLinkView } from "@/lib/actions/company-links";
import { homePath } from "@/lib/auth/home";
import { canWrite, getSessionContext, isAdmin, isOwner } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { LinkedCompanies } from "@/components/settings/linked-companies";

export default async function LinkedCompaniesPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) || !session.company || session.organization.parent_id) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const readOnly = !canWrite(session);

  let links: CompanyLinkView[] = [];
  let failed = false;
  try {
    links = await listCompanyLinks();
  } catch (e) {
    // До применения миграции 236 в облаке таблицы нет: экран открывается пустым.
    console.error("company_links (настройки):", e instanceof Error ? e.message : e);
    failed = true;
  }

  return (
    <div>
      <h1 className="mb-1 text-xl font-semibold">{t(locale, "lnkTitle")}</h1>
      <p className="mb-4 text-sm text-muted-foreground">{t(locale, "lnkIntro")}</p>
      {readOnly && (
        <p className="mb-3 rounded-xl border border-red-500/45 bg-red-500/12 p-3 text-sm text-red-700 dark:text-red-300">
          {t(locale, "billingReadOnlyBanner")}
        </p>
      )}
      {failed ? (
        <p className="rounded-2xl bg-card p-4 text-sm text-danger shadow-sm">{t(locale, "error")}</p>
      ) : (
        <LinkedCompanies
          links={links}
          isOwner={isOwner(session)}
          canWrite={!readOnly}
          timezone={session.organization.timezone ?? null}
        />
      )}
    </div>
  );
}
