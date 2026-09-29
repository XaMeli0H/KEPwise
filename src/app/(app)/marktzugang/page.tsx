// src/app/(app)/marktzugang/page.tsx — Marktzugang: обзор (ТЗ v2 § 7).
// «Следующий шаг» одной фразой, три трекера с отдельными счётчиками
// (BNetzA — закон, PQ-KEP — сертификация, договор заказчика), «Истекает в
// ближайшие 60 дней», «Не хватает данных», легенда. Общего процента нет (ТЗ § 13).
import Link from "next/link";
import { AppIcon } from "@/components/ui/app-icon";
import { MaNoAccess, MaReadOnlyNotice } from "@/components/marktzugang/read-only-notice";
import { COLOR_BADGE, Disclaimer, Dot, Legend } from "@/components/marktzugang/status";
import { TrackerCard } from "@/components/marktzugang/tracker-card";
import { attentionCount } from "@/lib/marktzugang/finding-view";
import { DataGaps } from "@/components/marktzugang/data-gaps";
import { maPageContext } from "@/lib/marktzugang/page-context";
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { companyIdOf } from "@/lib/auth/active-org";
import { MaCompanySwitch } from "@/components/marktzugang/company-switch";
import { instanceLabel } from "@/lib/marktzugang/query";
import { expiringWithin, listShortName, nextStep } from "@/lib/marktzugang/trackers";
import { formatDate } from "@/lib/i18n/datetime";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";

export default async function MarktzugangPage({ searchParams }: { searchParams: Promise<{ company?: string | string[] }> }) {
  // Напоминание другой фирмы (push, письмо): предложить переключиться (этап 6).
  const wanted = (await searchParams).company;
  // В активной организации права на Marktzugang нет — `maPageContext` молча
  // увёл бы на домашнюю, и ссылка из письма «про фирму B» терялась (QA 29.09, R1).
  const pre = await getSessionContext();
  if (pre?.organization && !hasModuleAccess(pre, "marktzugang") && typeof wanted === "string" && !pre.observerMode) {
    const current = pre.company?.id ?? companyIdOf(pre.organization);
    const target = wanted !== current ? pre.companies.find((c) => c.id === wanted) : undefined;
    if (target) {
      const lc = resolveLocale(pre.profile?.locale);
      return (
        <div className="space-y-4">
          <h1 className="text-xl font-semibold">{t(lc, "marktzugang")}</h1>
          <MaCompanySwitch companyId={target.id} name={target.name} />
          <p className="text-sm text-muted-foreground">{t(lc, "maNoRightHereSwitch")}</p>
        </div>
      );
    }
  }
  const { session, locale, state, isCompanyAdmin, canEdit, gapLinks, editElsewhere } = await maPageContext();
  const switchTo =
    typeof wanted === "string" && wanted !== state.rights.companyId && !session.observerMode
      ? (session.companies.find((c) => c.id === wanted) ?? null)
      : null;
  if (!state.rights.canRead) {
    // Нет доступа в этой фирме, а напоминание — про другую, где он есть.
    return (
      <div className="space-y-4">
        {switchTo && <MaCompanySwitch companyId={switchTo.id} name={switchTo.name} />}
        <MaNoAccess locale={locale} />
      </div>
    );
  }
  const { trackers, registration, catalog, documents, directors } = state;
  const nameOf = (code: string) => catalog.docTypes.get(code)?.name_de ?? code;
  const unconfirmed = documents.filter((d) => d.status === "needs_confirmation" && !d.hiddenRestricted).length;
  // Зрителю «подтверди N документов» не выполнить — шаг берётся следующий,
  // а заголовок говорит о фирме, не о нём (QA 29.09, R5).
  const step = nextStep({ registration, trackers, unconfirmedCount: canEdit ? unconfirmed : 0, nameOf });
  const expiring = expiringWithin(trackers, 60);
  const clientListsHidden = catalog.lists.some(
    (l) => l.client_code && !trackers.some((tr) => tr.list.code === l.code),
  );

  return (
    <div className="space-y-4">
      {switchTo && <MaCompanySwitch companyId={switchTo.id} name={switchTo.name} />}
      <h1 className="text-xl font-semibold">{t(locale, "marktzugang")}</h1>
      <MaReadOnlyNotice session={session} locale={locale} canEdit={canEdit} editElsewhere={editElsewhere} />

      {/* Следующий шаг — одна конкретная фраза (ТЗ § 7). */}
      <Link
        href={step.href}
        className="flex items-center gap-3 rounded-2xl bg-card p-4 shadow-sm hover:bg-muted/40"
      >
        <span className={`flex size-9 shrink-0 items-center justify-center rounded-full ${COLOR_BADGE[step.color]}`}>
          <AppIcon name={step.color === "green" ? "ok" : "target"} className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-medium text-muted-foreground">{t(locale, canEdit ? "maNextStep" : "maNextStepFirm")}</span>
          <span className="block text-sm font-semibold">
            {tFormat(locale, step.key, {
              name: step.params.name ?? "",
              list: step.params.list ?? "",
              count: step.params.count ?? 0,
              date: step.params.date ? formatDate(step.params.date, null, locale) : "",
            })}
          </span>
        </span>
        <AppIcon name="chevron" className="size-4 shrink-0 -rotate-90 text-muted-foreground" />
      </Link>

      {/* Три трекера — у каждого свои счётчики; штраф — только у BNetzA. */}
      <div className="space-y-3">
        <p className="px-1 text-sm text-muted-foreground">{t(locale, "maOverviewIntro")}</p>
        {trackers.map((tr, i) => (
          <TrackerCard
            key={tr.list.code}
            tracker={tr}
            step={i + 1}
            registration={tr.list.is_statutory ? registration : null}
            lockedByBnetza={tr.list.code === "PQKEP" && !state.facts.bnetzaFiled ? "not_filed" : null}
            checks={attentionCount(state.findings, tr.list.code)}
            locale={locale}
          />
        ))}
      </div>
      {clientListsHidden && (
        <p className="px-1 text-xs text-muted-foreground">
          {t(locale, "maClientListsHint")}{" "}
          <Link href="/marktzugang/profile" className="font-medium text-accent hover:underline">
            {t(locale, "maProfileLink")}
          </Link>
        </p>
      )}

      {/* Истекает в ближайшие 60 дней. */}
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm font-semibold">{t(locale, "maExpiring60")}</p>
        {expiring.length === 0 ? (
          <p className="mt-1 text-sm text-muted-foreground">{t(locale, "maExpiringNone")}</p>
        ) : (
          <ul className="mt-2 divide-y divide-border">
            {expiring.map((e) => {
              const type = catalog.docTypes.get(e.docType);
              const inst = type ? instanceLabel(type.instance_kind, e.instanceKey, catalog, directors) : "";
              return (
                <li key={e.doc.id}>
                  <Link
                    href={e.doc.restricted && !isCompanyAdmin ? "/marktzugang/documents" : `/marktzugang/documents/${e.doc.id}`}
                    className="flex items-center gap-3 py-2.5 hover:underline"
                  >
                    <Dot color={e.warn ? "yellow" : "green"} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">
                        {nameOf(e.docType)}
                        {inst ? ` · ${inst}` : ""}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {e.lists.map(listShortName).join(" · ")}
                      </span>
                    </span>
                    <span className="shrink-0 text-right text-xs">
                      <span className="block font-medium">{formatDate(e.expiresOn, null, locale)}</span>
                      <span className="block text-muted-foreground">
                        {tFormat(locale, "maDaysLeft", { days: e.daysLeft })}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <DataGaps state={state} locale={locale} links={gapLinks} />
      {!state.profile?.legal_name && state.documents.length > 0 && (
        <Link
          prefetch={false}
          href="/marktzugang/profile"
          className="block rounded-2xl bg-muted/60 p-3 text-xs text-muted-foreground hover:underline"
        >
          {t(locale, "maGapLegalName")} →
        </Link>
      )}

      {/* Разделы. */}
      <section className="space-y-0.5 rounded-2xl bg-card p-2 shadow-sm">
        <SectionLink href="/marktzugang/documents" label={t(locale, "maRegistryTitle")}>
          <span className="text-xs text-muted-foreground">
            {tFormat(locale, "maRegistryCount", { count: documents.length })}
            {unconfirmed > 0 ? ` · ${tFormat(locale, "maToConfirmCount", { count: unconfirmed })}` : ""}
          </span>
        </SectionLink>
        <SectionLink href="/marktzugang/export" label={t(locale, "maExportLink")} />
        <SectionLink href="/marktzugang/profile" label={t(locale, "maProfileLink")} />
        <SectionLink href="/marktzugang/subcontractors" label={t(locale, "maSubcontractorsLink")} />
      </section>

      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-xs font-medium text-muted-foreground">{t(locale, "maLegendTitle")}</p>
        <Legend locale={locale} />
      </section>
      <p className="px-1 text-xs text-muted-foreground">{t(locale, "maLegendNote")}</p>
      <Disclaimer locale={locale} />
    </div>
  );
}

function SectionLink({ href, label, children }: { href: string; label: string; children?: React.ReactNode }) {
  return (
    <Link href={href} className="flex items-center justify-between gap-2 rounded-xl px-2 py-2.5 hover:bg-muted">
      <span className="text-sm font-medium">{label}</span>
      <span className="flex items-center gap-2">
        {children}
        <AppIcon name="chevron" className="size-4 -rotate-90 text-muted-foreground" />
      </span>
    </Link>
  );
}
