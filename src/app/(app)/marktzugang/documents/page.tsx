// src/app/(app)/marktzugang/documents/page.tsx — реестр документов компании
// (ТЗ v2 § 7): каждый документ один раз, теги списков, где он засчитан, со
// сроком по каждому (прогулка B2), фильтры по спискам, «истекает», «уточнить»,
// история версий. Файлы без размеченных документов — отдельным блоком.
import Link from "next/link";
import { AppIcon } from "@/components/ui/app-icon";
import { MaNoAccess, MaReadOnlyNotice } from "@/components/marktzugang/read-only-notice";
import { COLOR_BADGE, Disclaimer } from "@/components/marktzugang/status";
import { MaBatchDiscard } from "@/components/marktzugang/batch-discard";
import { MaRestrictedOpen } from "@/components/marktzugang/restricted-open";
import { maPageContext } from "@/lib/marktzugang/page-context";
import { instanceLabel, signMaFiles, type MaDocView } from "@/lib/marktzugang/query";
import { listShortName, rowColor, usageByDoc, type DocUsage } from "@/lib/marktzugang/trackers";
import { displayFileName } from "@/lib/marktzugang/files";
import { formatDate } from "@/lib/i18n/datetime";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";

type Filter = "all" | "expiring" | "confirm" | string;

export default async function MaDocumentsPage({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  const { f } = await searchParams;
  const { session, locale, state, canEdit, isCompanyAdmin, userId, editElsewhere } = await maPageContext();
  if (!state.rights.canRead) return <MaNoAccess locale={locale} />;
  const { catalog, trackers, documents, directors } = state;
  const usage = usageByDoc(trackers);
  const listCodes = trackers.map((tr) => tr.list.code);
  const filter: Filter = f && (["expiring", "confirm", ...listCodes] as string[]).includes(f) ? f : "all";

  // Документ + его версии: группа по (тип, экземпляр), свежая первой.
  const groups = new Map<string, MaDocView[]>();
  const sorted = [...documents].sort((a, b) => {
    const ka = a.issued_on ?? a.valid_until ?? "";
    const kb = b.issued_on ?? b.valid_until ?? "";
    return kb.localeCompare(ka) || b.created_at.localeCompare(a.created_at);
  });
  for (const d of sorted) {
    const key = `${d.doc_type}|${d.instance_key ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }
  const cards = [...groups.values()]
    .map((versions) => {
      // Текущая — подтверждённая свежая; неподтверждённая висит сверху отдельно.
      const current = versions.find((v) => v.status === "ok") ?? versions[0];
      // Закрытые строки не-админа — только «есть / даты»: ссылок на них нет (404).
      const visible = versions.filter((v) => !v.hiddenRestricted);
      return { current, versions: visible, pending: visible.filter((v) => v.status === "needs_confirmation") };
    })
    .filter(({ current, pending }) => {
      const u = usage.get(current.id) ?? [];
      if (filter === "all") return true;
      if (filter === "confirm") return pending.length > 0;
      if (filter === "expiring") return u.some((x) => x.state === "expiring" || x.state === "expired");
      return u.some((x) => x.listCode === filter);
    })
    .sort((a, b) => {
      const ta = catalog.docTypes.get(a.current.doc_type)?.sort_order ?? 999;
      const tb = catalog.docTypes.get(b.current.doc_type)?.sort_order ?? 999;
      return ta - tb;
    });

  // Файл без документов: исходник есть, пакет не в обработке (иначе ручная
  // разметка во время распознавания дала бы дубли — прогулка этапа 3, п. 8).
  const splitBatchIds = new Set(state.batches.filter((b) => b.result?.split).map((b) => b.id));
  // Пакеты в распознавании или со сбоем — отдельной строкой со ссылкой (этап 3).
  const pendingBatches = state.batches.filter((b) => b.status === "processing" || b.status === "failed");
  const orphanBatches = state.batches.filter(
    (b): b is typeof b & { file_path: string } =>
      b.file_path !== null &&
      b.status !== "processing" &&
      b.status !== "failed" &&
      !documents.some((d) => d.batch_id === b.id),
  );
  const urls = await signMaFiles(
    state.rights,
    documents,
    orphanBatches.filter((b) => !b.file_path.includes("/pq-restricted/")).map((b) => b.file_path),
  );
  const unconfirmed = documents.filter((d) => d.status === "needs_confirmation" && !d.hiddenRestricted).length;

  const chips: [Filter, string][] = [
    ["all", t(locale, "maFilterAll")],
    ...listCodes.map((c) => [c, listShortName(c)] as [Filter, string]),
    ["expiring", t(locale, "maFilterExpiring")],
    ["confirm", `${t(locale, "maFilterConfirm")}${unconfirmed ? ` · ${unconfirmed}` : ""}`],
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{t(locale, "maRegistryTitle")}</h1>
        {canEdit && (
          <Link
            href="/marktzugang/documents/new"
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-blue-600 px-3 text-sm font-medium text-white hover:bg-blue-700"
          >
            <AppIcon name="plus" className="size-4" /> {t(locale, "maUploadAction")}
          </Link>
        )}
      </div>
      <MaReadOnlyNotice session={session} locale={locale} canEdit={canEdit} editElsewhere={editElsewhere} />

      <nav className="flex flex-wrap gap-2" aria-label={t(locale, "maFilterAll")}>
        {chips.map(([value, label]) => (
          // Чип заменяет адрес, а не копит историю (01.10): «назад» — на прежний экран.
          <Link
            replace
            scroll={false}
            key={value}
            href={value === "all" ? "/marktzugang/documents" : `/marktzugang/documents?f=${value}`}
            aria-current={filter === value ? "page" : undefined}
            className={`rounded-full px-3 py-1.5 text-xs font-medium ${
              filter === value ? "bg-foreground text-background" : "bg-card text-foreground shadow-sm hover:bg-muted"
            }`}
          >
            {label}
          </Link>
        ))}
      </nav>

      {pendingBatches.length > 0 && (
        <section className="space-y-1.5 rounded-2xl bg-card p-3 shadow-sm">
          <p className="text-sm font-semibold">{t(locale, "maBatchesPending")}</p>
          <ul className="space-y-1">
            {pendingBatches.map((b) => (
              <li key={b.id}>
                <Link prefetch={false} href={`/marktzugang/batches/${b.id}`} className="flex justify-between gap-2 text-sm hover:underline">
                  <span className="min-w-0 truncate">{b.file_name || "PDF"}</span>
                  <span className={`shrink-0 text-xs ${b.status === "failed" ? "text-danger" : "text-muted-foreground"}`}>
                    {t(locale, b.status === "failed" ? "maBatchFailedShort" : "maBatchProcessingShort")}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {orphanBatches.length > 0 && (
        <section className="space-y-2 rounded-2xl border border-warning/40 bg-warning/10 p-3">
          <p className="text-sm font-semibold">{t(locale, "maOrphanTitle")}</p>
          <p className="text-xs text-muted-foreground">{t(locale, "maOrphanHint")}</p>
          <ul className="space-y-1.5">
            {orphanBatches.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="min-w-0 truncate">
                  {b.file_name || "PDF"}
                  {b.pages ? ` · ${tFormat(locale, "maPagesCount", { count: b.pages })}` : ""}
                </span>
                <span className="flex items-center gap-3 text-xs">
                  {urls.get(b.file_path) && (
                    <a href={urls.get(b.file_path)} target="_blank" rel="noreferrer" className="font-medium text-accent hover:underline">
                      {t(locale, "maDocOpenFile")}
                    </a>
                  )}
                  {canEdit && (
                    <Link prefetch={false} href={`/marktzugang/documents/new?batch=${b.id}`} className="font-medium text-accent hover:underline">
                      {t(locale, "maAssignDocument")}
                    </Link>
                  )}
                  {/* Убрать чужой файл может только админ компании — как в действии. */}
                  {canEdit && (state.rights.isCompanyAdmin || b.created_by === userId) && <MaBatchDiscard id={b.id} />}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {cards.length === 0 ? (
        <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">
          {documents.length > 0
            ? t(locale, "maRegistryEmptyFilter")
            : canEdit
              ? t(locale, "maRegistryEmpty")
              : t(locale, "maRegistryEmptyView")}
        </p>
      ) : (
        <ul className="space-y-2">
          {cards.map(({ current, versions, pending }) => {
            const type = catalog.docTypes.get(current.doc_type);
            const inst = type ? instanceLabel(type.instance_kind, current.instance_key, catalog, directors) : "";
            const older = versions.filter((v) => v.id !== current.id && v.status === "ok");
            return (
              <li key={current.id} className="rounded-2xl bg-card p-3 shadow-sm">
                <DocLine
                  ownFile={splitBatchIds.has(current.batch_id ?? "")}
                  doc={current}
                  title={`${type?.name_de ?? current.doc_type}${inst ? ` · ${inst}` : ""}`}
                  usage={usage.get(current.id) ?? []}
                  url={current.file_path ? urls.get(current.file_path) ?? null : null}
                  locale={locale}
                  isAdmin={isCompanyAdmin}
                />
                {pending
                  .filter((p) => p.id !== current.id)
                  .map((p) => (
                    <Link prefetch={false}
                      key={p.id}
                      href={`/marktzugang/documents/${p.id}`}
                      className="mt-2 block rounded-xl bg-muted px-3 py-2 text-xs hover:underline"
                    >
                      {t(locale, "maPendingVersion")}
                      {p.issued_on ? ` · ${formatDate(p.issued_on, null, locale)}` : ""}
                    </Link>
                  ))}
                {older.length > 0 && (
                  <details className="mt-2 text-xs">
                    <summary className="cursor-pointer text-muted-foreground">
                      {tFormat(locale, "maVersionsCount", { count: older.length })}
                    </summary>
                    <ul className="mt-1 space-y-1">
                      {older.map((o) => (
                        <li key={o.id}>
                          <Link prefetch={false} href={`/marktzugang/documents/${o.id}`} className="hover:underline">
                            {o.issued_on ? formatDate(o.issued_on, null, locale) : "—"}
                            {o.valid_until ? ` → ${formatDate(o.valid_until, null, locale)}` : ""}
                            {" · "}
                            {displayFileName(o.file_name, o.file_path, o.id) || t(locale, "maNoFile")}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Disclaimer locale={locale} />
    </div>
  );
}

function DocLine({
  ownFile,
  doc,
  title,
  usage,
  url,
  locale,
  isAdmin,
}: {
  doc: MaDocView;
  title: string;
  usage: DocUsage[];
  url: string | null;
  locale: Locale;
  isAdmin: boolean;
  ownFile: boolean;
}) {
  const pages = doc.page_from ? (doc.page_to && doc.page_to !== doc.page_from ? `${doc.page_from}–${doc.page_to}` : `${doc.page_from}`) : null;
  // Кусок разрезанного ИИ пакета — свой файл: номер страницы исходника не к нему.
  const pageUrl = url && doc.page_from && !ownFile ? `${url}#page=${doc.page_from}` : url;
  return (
    <div>
      <div className="flex items-start justify-between gap-2">
        {doc.hiddenRestricted ? (
          <p className="min-w-0 text-sm font-medium">{title}</p>
        ) : (
          <Link prefetch={false} href={`/marktzugang/documents/${doc.id}`} className="min-w-0 text-sm font-medium hover:underline">
            {title}
          </Link>
        )}
        {doc.status === "needs_confirmation" && (
          <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${COLOR_BADGE.gray}`}>{t(locale, "maStateUnconfirmed")}</span>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {doc.issued_on ? `${t(locale, "maDocIssuedOn")}: ${formatDate(doc.issued_on, null, locale)}` : ""}
        {doc.valid_until ? ` · ${t(locale, "maDocValidUntilLabel")}: ${formatDate(doc.valid_until, null, locale)}` : ""}
        {pages ? ` · ${t(locale, "maPages")} ${pages}` : ""}
        {doc.legacy_doc_type && doc.status === "needs_confirmation" ? ` · ${t(locale, "maLegacyHint")}` : ""}
      </p>
      {usage.length > 0 && (
        <ul className="mt-1.5 flex flex-wrap gap-1.5">
          {usage.map((u) => (
            <li key={u.listCode} className={`rounded-full px-2 py-0.5 text-[11px] ${COLOR_BADGE[rowColor(u.state)]}`}>
              {listShortName(u.listCode)}
              {u.expiresOn ? ` · ${t(locale, "maUntilShort")} ${formatDate(u.expiresOn, null, locale)}` : ""}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-1.5 flex flex-wrap gap-x-4 text-xs">
        {doc.hiddenRestricted ? (
          <span className="text-muted-foreground">{t(locale, "maRestrictedAdminOnly")}</span>
        ) : doc.restricted && doc.file_path && isAdmin ? (
          <MaRestrictedOpen id={doc.id} />
        ) : pageUrl ? (
          <a href={pageUrl} target="_blank" rel="noreferrer" className="font-medium text-accent hover:underline">
            {t(locale, "maDocOpenFile")}
          </a>
        ) : (
          <span className="text-muted-foreground">{t(locale, "maNoFile")}</span>
        )}
      </div>
    </div>
  );
}
