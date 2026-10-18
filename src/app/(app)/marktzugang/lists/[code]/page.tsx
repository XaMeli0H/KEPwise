// src/app/(app)/marktzugang/lists/[code]/page.tsx — один трекер (ТЗ v2 § 7):
// пункты списка по справочнику (208) со статусом, сроком по ЭТОМУ списку и
// действием. У BNetzA — регистрация, вариант A/B, ELSTER, Führungszeugnis по
// каждому GF, данные для формы. У PQ-KEP — «сначала BNetzA» и счётчик «к отправке
// обновить». Договорный список — «не относится» на пункт.
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AppIcon } from "@/components/ui/app-icon";
import { MaNoAccess, MaReadOnlyNotice } from "@/components/marktzugang/read-only-notice";
import { FIXED_BY_KEY } from "@/components/marktzugang/data-gaps";
import { Disclaimer, Legend, StateBadge } from "@/components/marktzugang/status";
import { listKindKey, trackerProgress } from "@/components/marktzugang/tracker-card";
import { MaMarkControl } from "@/components/marktzugang/mark-control";
import { MaFindingsPanel } from "@/components/marktzugang/findings-panel";
import { findingItems, liveOpen } from "@/lib/marktzugang/finding-view";
import { RegistrationExtras, RegistrationPanel } from "@/components/marktzugang/registration-panel";
import { maPageContext, type GapLinks } from "@/lib/marktzugang/page-context";
import { instanceLabel, type MaState } from "@/lib/marktzugang/query";
import { listShortName, type TrackerItem, type TrackerRow, type UndeterminedReason } from "@/lib/marktzugang/trackers";
import { formatDate } from "@/lib/i18n/datetime";
import { LEGACY_LIST_CODES } from "@/lib/org/client-legacy";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";

const REASON: Record<UndeterminedReason, { key: string; href: string; area: keyof GapLinks | null }> = {
  has_employees: { key: "maWhyHasEmployees", href: "/marktzugang/profile", area: null },
  heavy_vehicles: { key: "maWhyHeavyVehicles", href: "/fleet", area: "fleet" },
  legal_form: { key: "maWhyLegalForm", href: "/marktzugang/profile", area: null },
  insurers: { key: "maWhyInsurers", href: "/employees", area: "employees" },
  directors: { key: "maWhyDirectors", href: "/marktzugang/profile", area: null },
  gemeinden: { key: "maWhyGemeinden", href: "/settings/depots", area: "depots" },
};

export default async function MaListPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  // Прежний код списка (закладки, письма до 270) — на новый, а не в 404.
  if (Object.prototype.hasOwnProperty.call(LEGACY_LIST_CODES, code)) redirect(`/marktzugang/lists/${LEGACY_LIST_CODES[code]}`);
  const ctx = await maPageContext();
  const { session, locale, state, canEdit, isCompanyAdmin, gapLinks, editElsewhere } = ctx;
  if (!state.rights.canRead) return <MaNoAccess locale={locale} />;
  const tracker = state.trackers.find((tr) => tr.list.code === code);
  if (!tracker) notFound();
  const back = `/marktzugang/lists/${tracker.list.code}`;
  // Проверки этого списка (этап 4): открытые и отклонённые, без баннера F1 —
  // он ниже своим текстом.
  const listFindings = state.findings.filter(
    (f) => f.scope === "live" && !f.banner && (f.lists.length === 0 || f.lists.includes(tracker.list.code)),
  );
  const items = findingItems(locale, state, listFindings, {
    canEdit,
    canSeeRestricted: state.rights.canSeeRestricted,
    inSupport: Boolean(session.isPlatformAdmin && session.observerMode),
  });
  const openByDoc = new Map<string, number>();
  for (const f of liveOpen(state.findings, tracker.list.code)) {
    if (f.documentId) openByDoc.set(f.documentId, (openByDoc.get(f.documentId) ?? 0) + 1);
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="page-title">{listShortName(tracker.list.code)}</h1>
        <p className="text-xs text-muted-foreground">
          {t(locale, listKindKey(tracker))} · {tracker.list.version}
        </p>
      </div>
      <MaReadOnlyNotice session={session} locale={locale} canEdit={canEdit} editElsewhere={editElsewhere} />

      {tracker.list.is_statutory && <RegistrationPanel state={state} locale={locale} canEdit={canEdit} />}

      {tracker.list.code === "PQKEP" && !state.facts.bnetzaFiled && (
        <p className="rounded-2xl border border-warning/40 bg-warning/10 p-3 text-sm">{t(locale, "maPqNeedsBnetza")}</p>
      )}
      <MaFindingsPanel items={items} title={t(locale, "maChecksTitle")} hint={canEdit ? t(locale, "maChecksHint") : undefined} />

      {tracker.refreshForCheck > 0 && (
        <p className="rounded-2xl border border-warning/40 bg-warning/10 p-3 text-sm">
          {tFormat(locale, "maRefreshForCheckLong", { count: tracker.refreshForCheck })}
        </p>
      )}

      <section className="space-y-2">
        <p className="flex items-center justify-between px-1 text-sm font-semibold">
          <span>{t(locale, tracker.list.is_statutory ? "maListItemsBnetza" : "maListItemsTitle")}</span>
          <span className="tabular-nums text-muted-foreground">
            {trackerProgress(tracker).done} / {trackerProgress(tracker).total}
          </span>
        </p>
        {tracker.items.length === 0 && (
          <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">{t(locale, "maListEmpty")}</p>
        )}
        {tracker.items.map((item) => (
          <ItemCard
            key={item.key}
            item={item}
            state={state}
            locale={locale}
            canEdit={canEdit}
            statutory={tracker.list.is_statutory}
            back={back}
            isCompanyAdmin={isCompanyAdmin}
            gapLinks={gapLinks}
            openByDoc={openByDoc}
          />
        ))}
      </section>

      {tracker.list.is_statutory && <RegistrationExtras state={state} locale={locale} canEdit={canEdit} />}

      <Link prefetch={false} href="/marktzugang/export" className="block rounded-2xl bg-card p-4 text-sm font-medium text-accent shadow-sm hover:underline">
        {t(locale, "maExportLink")} →
      </Link>

      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-xs font-medium text-muted-foreground">{t(locale, "maLegendTitle")}</p>
        <Legend locale={locale} />
      </section>
      {tracker.list.source_url && (
        // Адрес без пробелов не переносится и распирал страницу вбок на телефоне (30.09).
        <p className="px-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {t(locale, "maListSource")}:{" "}
          <a href={tracker.list.source_url} target="_blank" rel="noreferrer" className="text-accent hover:underline">
            {tracker.list.source_url.replace(/^https?:\/\//, "")}
          </a>
        </p>
      )}
      <Disclaimer locale={locale} />
    </div>
  );
}

function ItemCard({
  item,
  state,
  locale,
  canEdit,
  statutory,
  back,
  isCompanyAdmin,
  gapLinks,
  openByDoc,
}: {
  item: TrackerItem;
  state: MaState;
  locale: Locale;
  canEdit: boolean;
  statutory: boolean;
  back: string;
  isCompanyAdmin: boolean;
  gapLinks: GapLinks;
  openByDoc: ReadonlyMap<string, number>;
}) {
  const names = item.docTypes.map((c) => state.catalog.docTypes.get(c)?.name_de ?? c);
  const title = names.join(` ${t(locale, "maOr")} `);
  const multi = item.instanceKind !== "none" && item.rows.some((r) => r.instanceKey);
  return (
    <div className="rounded-2xl bg-card p-3 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium">{title}</p>
          {!item.mandatory && <p className="text-xs text-muted-foreground">{t(locale, "maItemOptional")}</p>}
        </div>
        {!multi && <StateBadge state={item.rows[0].state} locale={locale} />}
      </div>
      <ul className={multi ? "mt-2 divide-y divide-border" : "mt-1"}>
        {item.rows.map((row) => (
          <RowLine
            key={row.instanceKey ?? "-"}
            item={item}
            row={row}
            state={state}
            locale={locale}
            canEdit={canEdit}
            statutory={statutory}
            back={back}
            showBadge={multi}
            isCompanyAdmin={isCompanyAdmin}
            gapLinks={gapLinks}
            checks={row.doc ? (openByDoc.get(row.doc.id) ?? 0) : 0}
          />
        ))}
      </ul>
    </div>
  );
}

function RowLine({
  item,
  row,
  state,
  locale,
  canEdit,
  statutory,
  back,
  showBadge,
  isCompanyAdmin,
  gapLinks,
  checks,
}: {
  item: TrackerItem;
  row: TrackerRow;
  state: MaState;
  locale: Locale;
  canEdit: boolean;
  statutory: boolean;
  back: string;
  showBadge: boolean;
  isCompanyAdmin: boolean;
  gapLinks: GapLinks;
  checks: number;
}) {
  const type = state.catalog.docTypes.get(row.docType);
  const inst = type ? instanceLabel(type.instance_kind, row.instanceKey, state.catalog, state.directors) : "";
  const doc = row.doc ? state.documents.find((d) => d.id === row.doc!.id) : null;
  const hidden = Boolean(doc?.hiddenRestricted);
  const uploadHref = `/marktzugang/documents/new?type=${encodeURIComponent(row.docType)}${
    row.instanceKey ? `&instance=${encodeURIComponent(row.instanceKey)}` : ""
  }&back=${encodeURIComponent(back)}`;
  let reason = row.undeterminedReason ? REASON[row.undeterminedReason] : null;
  // «Укажи кассы» — не всегда причина: люди без даты начала в расчёт не идут,
  // а в «Сотрудниках» может не быть никого (QA 29.09, E3).
  if (row.undeterminedReason === "insurers" && state.headcount.length === 0) {
    const noStart = state.gaps.find((g) => g.gap === "employees_no_start")?.n ?? 0;
    reason = { ...REASON.insurers, key: noStart > 0 ? "maWhyInsurersNoStart" : "maWhyNoEmployees" };
  }
  const reasonLinked = reason ? reason.area === null || gapLinks[reason.area] : false;
  // Закрытый тип (Führungszeugnis, справки на GF) загружает только админ фирмы:
  // кнопка не должна обещать то, что форма отклонит (QA 29.09).
  const restrictedType = type?.sensitivity === "high";
  const canUpload = canEdit && (!restrictedType || isCompanyAdmin);

  return (
    <li className="py-2">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-sm">{inst || (showBadge ? "—" : "")}</p>
        {showBadge && <StateBadge state={row.state} locale={locale} />}
      </div>

      {(row.state === "ok" || row.state === "expiring" || row.state === "expired" || row.state === "problem") && row.doc && (
        <p className="text-xs text-muted-foreground">
          {[
            row.doc.issued_on ? `${t(locale, "maDocIssuedOn")}: ${formatDate(row.doc.issued_on, null, locale)}` : "",
            row.expiresOn ? `${t(locale, "maValidForList")}: ${formatDate(row.expiresOn, null, locale)}` : t(locale, "maNoExpiry"),
            row.refreshForCheck ? t(locale, "maRefreshBadge") : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
      {row.issueDateMissing && <p className="text-xs text-warning">{t(locale, "maRowIssueMissing")}</p>}
      {row.state === "problem" && <p className="text-xs text-danger">{t(locale, "maRowProblemHint")}</p>}
      {checks > 0 && row.state !== "problem" && (
        <p className="text-xs text-warning">⚠ {tFormat(locale, "maChecksBadge", { count: checks })}</p>
      )}
      {row.state === "unconfirmed" && canEdit && <p className="text-xs text-muted-foreground">{t(locale, "maUnconfirmedHint")}</p>}
      {row.state === "historic" && <p className="text-xs text-muted-foreground">{t(locale, "maHistoricHint")}</p>}
      {row.state === "marked" && row.mark && (
        <p className="text-xs text-muted-foreground">
          {t(locale, "maMarkedHint")}
          {row.mark.reason ? `: ${row.mark.reason}` : ""}
        </p>
      )}
      {reason &&
        (reasonLinked ? (
          <Link prefetch={false} href={reason.href} className="text-xs font-medium text-accent hover:underline">
            {t(locale, reason.key)} →
          </Link>
        ) : (
          <p className="text-xs text-muted-foreground">
            {t(locale, reason.key)} · {t(locale, FIXED_BY_KEY[reason.area as keyof GapLinks])}
          </p>
        ))}

      <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        {doc && !hidden && (
          <Link prefetch={false} href={`/marktzugang/documents/${doc.id}`} className="font-medium text-accent hover:underline">
            {row.state === "unconfirmed" && canEdit ? t(locale, "maConfirmAction") : t(locale, "maOpenDocument")}
          </Link>
        )}
        {hidden && <span className="text-muted-foreground">{t(locale, "maRestrictedAdminOnly")}</span>}
        {canEdit && restrictedType && !isCompanyAdmin && row.state !== "marked" && row.state !== "undetermined" && (
          <span className="text-muted-foreground">{t(locale, "maRestrictedUploadAdmin")}</span>
        )}
        {canUpload && row.state !== "marked" && row.state !== "undetermined" && row.state !== "historic" && (row.state !== "ok" || !doc) && (
          <Link href={uploadHref} className="inline-flex items-center gap-1 font-medium text-accent hover:underline">
            <AppIcon name="plus" className="size-3.5" />
            {row.state === "missing" ? t(locale, "maUploadAction") : t(locale, "maUploadNewVersion")}
          </Link>
        )}
        {canUpload && row.state === "ok" && doc && (
          <Link href={uploadHref} className="text-muted-foreground hover:underline">
            {t(locale, "maUploadNewVersion")}
          </Link>
        )}
        {canEdit && !statutory && item.mandatory && (row.state === "missing" || row.state === "marked") && (
          <MaMarkControl
            listCode={item.listCode}
            docType={item.docTypes[0]}
            instanceKey={row.instanceKey}
            markId={row.mark?.id ?? null}
          />
        )}
      </div>
    </li>
  );
}
