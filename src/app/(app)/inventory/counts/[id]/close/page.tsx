// Проверка и закрытие пересчёта (спек 6.3, пп. 3–6). Читается с
// `forCounter: false`: это единственный экран, где при слепом счёте видно
// «должно быть». Кнопки — по роли (спек 2026-10-08 § 3.3): руководитель ведёт проверку,
// подписи, закрытие и аннулирование; считающий видит строки своих мест и исправляет свои
// отметки («добавлено по ошибке», «та же вещь»); подписи — только тому, кто видит все
// места. Человек с просмотром (или фирма в режиме «только чтение») — без кнопок.
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { canWrite, getSessionContext, hasModuleAccess, type OrgSessionContext } from "@/lib/auth/session";
import { countRoleView } from "@/lib/inventory/count-roles";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { itemsWithLabelApplied, loadCount } from "@/lib/inventory/count-query";
import { AppIcon } from "@/components/ui/app-icon";
import { CountReview, type ReviewEntry, type ReviewLine } from "@/components/inventory/count-review";
import { CountSignatures, type SignatureView } from "@/components/inventory/count-signatures";
import { CountCloseBar } from "@/components/inventory/count-close-bar";
import { INV_COUNT_STATUS_KEY, INV_COUNT_STATUS_TONE } from "@/components/inventory/count-labels";
import { stickerWillBreak } from "@/lib/inventory/count-logic";
import { entryLites, itemsCreatedByCount, lineLites, signatureLites } from "../../count-data";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function InventoryCountClosePage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "inventory")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const readOnly = !canWrite(session);
  const org = session as OrgSessionContext;

  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();
  const [view, created] = await Promise.all([
    loadCount(org, id, { forCounter: false }),
    itemsCreatedByCount(org, id),
  ]);
  if (!view) notFound();
  const { count } = view;
  if (count.status !== "counting" && count.status !== "review") redirect(`/inventory/counts/${id}`);
  const rv = countRoleView(view, view.lines, new Set(view.places.map((p) => p.id)), count.place_ids);
  const shownIds = new Set(rv.lines.map((l) => l.id));

  const lites = lineLites({ ...view, lines: rv.lines }, created);
  // Наклеенная лента у вещей обхода — для предупреждения при удалении дубля (2а).
  const addedItemIds = lites.filter((l) => l.source === "added" && l.item_id).map((l) => l.item_id as string);
  const labeled = await itemsWithLabelApplied(org, addedItemIds);
  const lineById = new Map(view.lines.map((l) => [l.id, l]));
  const lines: ReviewLine[] = lites.map((lite) => {
    const l = lineById.get(lite.id)!;
    return {
      ...lite,
      lineNo: l.line_no,
      number: l.inventory_number,
      name: l.item_name,
      unit: l.unit,
      placeName: l.place_name,
      placeDetail: l.place_detail,
      resolutionNote: l.resolution_note,
      applyMove: l.apply_move,
      withdrawnReason: l.withdrawn_reason,
      labelApplied: stickerWillBreak(lite, labeled),
    };
  });
  const shownEntries = view.entries.filter((e) => shownIds.has(e.line_id));
  const entries = entryLites({ ...view, entries: shownEntries });
  const reviewEntries: ReviewEntry[] = shownEntries.map((e, i) => ({
    ...entries[i],
    foundPlaceName: e.found_place_name,
    note: e.note,
  }));
  const signatures: SignatureView[] = view.signatures.map((s) => ({
    id: s.id,
    role: s.role,
    status: s.status,
    signerUserId: s.signer_user_id,
    signerName: s.signer_name,
    signedAt: s.signed_at,
    unableReason: s.unable_reason,
    voidReason: s.void_reason,
    createdAt: s.created_at,
  }));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">
              {tFormat(locale, "invCountNo", { n: String(count.count_no) })}
            </span>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${INV_COUNT_STATUS_TONE[count.status]}`}>
              {t(locale, INV_COUNT_STATUS_KEY[count.status])}
            </span>
          </div>
          <h1 className="text-xl font-semibold leading-snug break-words">{count.title}</h1>
          <p className="text-sm text-muted-foreground">
            {t(locale, view.role === "counter" ? "invCountGoMyLines" : "invCountGoReview")}
          </p>
        </div>
        {rv.canCount && (
          <Link
            prefetch={false}
            href={`/inventory/counts/${id}/count`}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm"
          >
            <AppIcon name="list" className="size-4" />
            {t(locale, "invCountGoCount")}
          </Link>
        )}
      </div>

      {readOnly && (
        <p className="rounded-xl bg-warning/10 p-3 text-sm text-warning" role="status">
          {t(locale, "billingReadOnlyBanner")}
        </p>
      )}

      {view.role === "counter" && (
        <p className="rounded-xl bg-muted p-3 text-xs text-muted-foreground">{t(locale, "invCountRoleCounter")}</p>
      )}

      <CountReview
        countId={id}
        status={count.status}
        blind={view.expectedHidden}
        canLead={rv.canLead}
        canCount={rv.canCount}
        lines={lines}
        entries={reviewEntries}
        places={view.places.map((p) => ({ id: p.id, name: p.name, archived: Boolean(p.archived_at) }))}
        tz={session.organization.timezone}
      />

      {/* Подписи — тому, кто видит все места пересчёта (их видит и база только ему). */}
      {rv.showSignatures && (
        <CountSignatures
          countId={id}
          canEdit={rv.canSign}
          me={{ userId: session.userId, name: session.profile?.full_name ?? session.email }}
          counters={view.counters}
          signatures={signatures}
          entries={entries}
          tz={session.organization.timezone}
        />
      )}

      {rv.canClose && (
        <CountCloseBar countId={id} lines={lites} entries={entries} signatures={signatureLites(view)} />
      )}
    </div>
  );
}
