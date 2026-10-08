// Обзор пересчёта (спек 8): открытый — прогресс по местам с обновлением раз в
// 15 с и входы «Считать» / «Проверка и закрытие»; закрытый — итог, печать и
// протокол; аннулированный — причина. Чтение без `forCounter`: экран сам не
// показывает «должно быть», а в клиент уходят только числа прогресса.
//
// Роли (спек 2026-10-08 § 3.3): считающий видит прогресс только своих мест и считает;
// печать и протокол — тому, кто видит все места пересчёта; «Поставить печать» —
// руководителю.
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { canWrite, getSessionContext, hasModuleAccess, type OrgSessionContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDate, formatDateTime } from "@/lib/i18n/datetime";
import { loadCount } from "@/lib/inventory/count-query";
import { placeProgress } from "@/lib/inventory/count-logic";
import { countRoleView, countScopeSummary } from "@/lib/inventory/count-roles";
import { AppIcon } from "@/components/ui/app-icon";
import { CountProgress, type ProgressRow } from "@/components/inventory/count-progress";
import { CountProtocolButton, CountSealButton } from "@/components/inventory/count-doc-actions";
import {
  countScopeText,
  INV_COUNT_STATUS_KEY,
  INV_COUNT_STATUS_TONE,
  INV_LINE_STATE_KEY,
  INV_METHOD_KEY,
} from "@/components/inventory/count-labels";
import { entriesByLine, entryLites, itemsCreatedByCount, lineLites } from "../count-data";
import { LINE_RESULTS, type LineResult } from "@/types/inventory";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function InventoryCountPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ closed?: string; sealed?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "inventory")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const readOnly = !canWrite(session);
  const org = session as OrgSessionContext;

  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!UUID_RE.test(id)) notFound();
  const view = await loadCount(org, id, { forCounter: false });
  if (!view) notFound();
  const { count } = view;
  const open = count.status === "counting" || count.status === "review";
  const rv = countRoleView(view, view.lines, new Set(view.places.map((p) => p.id)), count.place_ids);

  const placeName = new Map<string, string>();
  for (const p of view.places) placeName.set(p.id, p.name);
  // У закрытого — подписи из снимков строк (как в протоколе), у открытого — живые.
  if (!open) for (const l of rv.lines) if (l.place_id && l.place_name) placeName.set(l.place_id, l.place_name);
  const scope = countScopeText(
    countScopeSummary(
      count.place_ids,
      view.places.map((p) => ({ id: p.id, kind: p.kind ?? "room", parent_place_id: p.parent_place_id ?? null })),
      placeName,
    ),
    (k) => t(locale, k),
    (k, v) => tFormat(locale, k, v),
  );

  // Прогресс — только у открытого; события «заведено» нужны лишь для «нашлась/заведено».
  // Слепой счёт: пока идёт счёт — всем; у не-руководителя «должно быть» не прочитано и на
  // проверке (расхождения из него не выводим).
  const blindCounting = (count.blind_stock && count.status === "counting") || view.expectedHidden;
  let rows: ProgressRow[] = [];
  if (open) {
    const created = await itemsCreatedByCount(org, id);
    rows = placeProgress(lineLites({ ...view, lines: rv.lines }, created), entriesByLine(entryLites(view))).map((p) => ({
      key: p.placeId ?? "none",
      name: p.placeId ? (placeName.get(p.placeId) ?? "—") : t(locale, "invCountNoPlaceTab"),
      counted: p.counted,
      total: p.total,
      // Слепой счёт, пока идёт счёт: расхождения выведены из «должно быть» —
      // в данные страницы их не кладём вовсе (не только не рисуем).
      differences: blindCounting ? 0 : p.differences,
      conflicts: p.conflicts,
    }));
  }

  // Итог закрытого — по записанному базой `result` строк.
  const results = new Map<LineResult, number>();
  if (count.status === "closed") {
    for (const l of rv.lines) {
      if (l.withdrawn_at || l.same_as_line_id || !l.result) continue;
      results.set(l.result, (results.get(l.result) ?? 0) + 1);
    }
  }

  return (
    <div className="space-y-3">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">{tFormat(locale, "invCountNo", { n: String(count.count_no) })}</span>
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${INV_COUNT_STATUS_TONE[count.status]}`}>
            {t(locale, INV_COUNT_STATUS_KEY[count.status])}
          </span>
          {count.blind_stock && open && (
            <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
              <AppIcon name="eye" className="size-3" />
              {t(locale, "invCountBlindOn")}
            </span>
          )}
        </div>
        <h1 className="mt-0.5 text-xl font-semibold leading-snug break-words">{count.title}</h1>
        <p className="text-sm text-muted-foreground">
          {t(locale, INV_METHOD_KEY[count.method])} · {t(locale, "invCountReferenceDate")}{" "}
          {formatDate(count.reference_date, null, locale)}
        </p>
        <p className="text-xs text-muted-foreground">
          {t(locale, "invCountScopeLabel")}: {scope}
        </p>
        <p className="text-xs text-muted-foreground">
          {tFormat(locale, "invCountStartedBy", {
            name: count.started_by_name,
            date: formatDateTime(count.started_at, tz, locale),
          })}
        </p>
      </div>

      {readOnly && (
        <p className="rounded-xl bg-warning/10 p-3 text-sm text-warning" role="status">
          {t(locale, "billingReadOnlyBanner")}
        </p>
      )}

      {sp.closed && count.status === "closed" && (
        <p className="rounded-xl bg-success/10 p-3 text-sm" role="status">
          {t(locale, "invCountClosedDone")}
        </p>
      )}
      {/* Закрыт, а печать не записалась — сразу и наверху, кнопка ниже. */}
      {sp.sealed === "0" && count.status === "closed" && rv.showSignatures && !view.sealed && (
        <p className="rounded-xl bg-warning/10 p-3 text-sm text-warning" role="alert">
          {t(locale, "invCloseSealFailed")}
        </p>
      )}

      {open && (
        <>
          {rv.canCount ? (
            <div className="grid gap-2 sm:grid-cols-2">
              <Link
                prefetch={false}
                href={`/inventory/counts/${id}/count`}
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-semibold text-accent-foreground transition-transform duration-100 active:scale-[0.98]"
              >
                <AppIcon name="list" className="size-4" />
                {t(locale, "invCountGoCount")}
              </Link>
              <Link
                prefetch={false}
                href={`/inventory/counts/${id}/close`}
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-medium"
              >
                <AppIcon name="ok" className="size-4" />
                {/* Считающему проверка недоступна: там его строки и исправления своих отметок. */}
                {t(locale, rv.canLead ? "invCountGoReview" : "invCountGoMyLines")}
              </Link>
            </div>
          ) : (
            <Link
              prefetch={false}
              href={`/inventory/counts/${id}/close`}
              className="inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-border bg-card px-3 text-sm"
            >
              {t(locale, "invCountGoReview")}
            </Link>
          )}
          {/* Считающий: только свои места; проверка, подписи и закрытие — у руководителя. */}
          {view.role === "counter" && (
            <p className="rounded-xl bg-muted p-3 text-xs text-muted-foreground">{t(locale, "invCountRoleCounter")}</p>
          )}
          {count.instruction.trim() && (
            <details className="rounded-xl bg-card p-3 text-sm shadow-sm">
              <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
                {t(locale, "invCountInstruction")}
              </summary>
              <p className="mt-2 whitespace-pre-line">{count.instruction}</p>
            </details>
          )}
          <CountProgress rows={rows} live showDifferences={!blindCounting} />
        </>
      )}

      {count.status === "closed" && (
        <div className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
          <p className="text-sm">
            {tFormat(locale, "invCountClosedAt", { date: formatDateTime(count.closed_at, tz, locale) })}
            {count.leader_name ? ` · ${t(locale, "invSigLeader")}: ${count.leader_name}` : ""}
          </p>
          <div>
            <p className="text-xs text-muted-foreground">{t(locale, "invCountResults")}</p>
            <ul className="mt-1 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
              {LINE_RESULTS.filter((r) => results.get(r)).map((r) => (
                <li key={r} className="flex justify-between gap-2">
                  <span>{t(locale, INV_LINE_STATE_KEY[r])}</span>
                  <span className="font-semibold tabular-nums">{results.get(r)}</span>
                </li>
              ))}
            </ul>
          </div>
          {/* Печать видна тому, кто видит все места (хэш-журнал пересчёта фирмы — full_view). */}
          {rv.showSignatures &&
            (view.sealed ? (
              <p className="flex items-center gap-2 text-sm text-success">
                <AppIcon name="shield" className="size-4" />
                {t(locale, "invCountSealed")}
              </p>
            ) : (
              <div className="space-y-2">
                <p className="text-sm text-warning">{t(locale, "invCountNotSealed")}</p>
                {rv.canSeal && <CountSealButton countId={id} />}
              </div>
            ))}
        </div>
      )}

      {count.status === "annulled" && (
        <p className="rounded-2xl bg-muted p-4 text-sm">
          {tFormat(locale, "invCountAnnulledAt", {
            date: formatDateTime(count.annulled_at, tz, locale),
            reason: count.annul_reason ?? "",
          })}
        </p>
      )}

      {rv.canOpenProtocol && <CountProtocolButton countId={id} draft={open} />}
    </div>
  );
}
