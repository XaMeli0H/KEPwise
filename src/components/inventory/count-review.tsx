"use client";

// Проверка пересчёта (спек 6.3, п. 3; макет «Проверка и закрытие», удобно на
// ПК): таблица Nr / номер / вещь / Soll / Ist / разница / причина. Здесь —
// и только здесь — видно «должно быть» при слепом счёте.
//
// Что умеет руководитель:
//   • причина по строке (штучная «нет» без причины не закроется; у вещи по
//     количеству минус — «Расход», плюс — «найдено, не оприходовано» по умолчанию);
//   • «перенести в реестре на найденное место» у строки «в другом месте»;
//   • поправка цифры — новая отметка поверх (с причиной на проверке), старые
//     видны в истории строки;
//   • «Отметить остальное как не найденное» одной причиной (только в проверке);
//   • у строк обхода — «Добавлено по ошибке» и «Это та же вещь»;
//   • «Zur Prüfung» и обратно — «Nachzählung».
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { formatShortDateTime } from "@/lib/i18n/datetime";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import {
  linkSameItem,
  markRestMissing,
  recordEntry,
  setCountStatus,
  setLineResolution,
  withdrawAddedLine,
} from "@/lib/actions/inventory-counts";
import { effectiveEntry, lineResult, restMissingCount, type EntryLite, type LineLite, type LineState } from "@/lib/inventory/count-logic";
import { reviewStateFor } from "@/lib/inventory/count-roles";
import { formatQty, qtyWithUnit, unitWord } from "@/lib/inventory/labels";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Spinner } from "@/components/ui/spinner";
import { SheetSubmit, sheetField, sheetLabel } from "@/components/inventory/sheet-parts";
import { CountSheet } from "@/components/inventory/count-sheet";
import { newClientId, parseQty } from "@/components/inventory/count-ids";
import { INV_LINE_STATE_KEY, INV_LINE_STATE_TONE, INV_REASON_KEY } from "@/components/inventory/count-labels";
import { DIFFERENCE_REASONS, type DifferenceReason, type ItemUnit } from "@/types/inventory";

export interface ReviewLine extends LineLite {
  lineNo: number;
  number: string;
  name: string;
  unit: ItemUnit;
  placeName: string | null;
  placeDetail: string | null;
  resolutionNote: string | null;
  applyMove: boolean;
  withdrawnReason: string | null;
  /** Вещь обхода с уже наклеенной лентой и удаляется вместе со строкой — предупредить (2а). */
  labelApplied: boolean;
}

export interface ReviewEntry extends EntryLite {
  foundPlaceName: string | null;
  note: string | null;
}

type Sheet = { kind: "withdraw" | "same"; line: ReviewLine } | null;

const DIFF_STATES: ReadonlySet<LineState> = new Set(["missing", "surplus", "moved", "found", "conflict", "still_missing"]);

export function CountReview({
  countId,
  status,
  blind,
  canLead,
  canCount,
  lines,
  entries,
  places,
  tz,
}: {
  countId: string;
  status: "counting" | "review";
  /**
   * «Должно быть» у вещей по количеству скрыто (слепой счёт, человек не руководитель):
   * столбцов количества в данных нет — «Должно» и разница не печатаются, итог от них не
   * выводится.
   */
  blind: boolean;
  /** Руководитель: статус, «остальное не найдено», причины, перенос в реестре. */
  canLead: boolean;
  /** Считающий (и руководитель): исправить отметку, «добавлено по ошибке», «та же вещь». */
  canCount: boolean;
  lines: ReviewLine[];
  entries: ReviewEntry[];
  /** Часовой пояс фирмы — время отметок в истории строки. */
  tz: string | null;
  /** Видимые места фирмы (и архивные) — для подписи «найдено: …» и выбора области. */
  places: { id: string; name: string; archived: boolean }[];
}) {
  const { locale, t, tf, tError } = useI18n();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [pending, start] = useGuardedSubmit();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [onlyDiff, setOnlyDiff] = useState(false);
  const [restReason, setRestReason] = useState<DifferenceReason | "">("");
  const [restPlace, setRestPlace] = useState("");
  const [sheet, setSheet] = useState<Sheet>(null);

  const placeName = useMemo(() => new Map(places.map((p) => [p.id, p.name])), [places]);

  // Отметки живой строки — свои и строк «та же вещь» (как в count-logic и базе).
  const rows = useMemo(() => {
    const own: Record<string, ReviewEntry[]> = {};
    for (const e of entries) (own[e.line_id] ??= []).push(e);
    return lines.map((line) => {
      const linked = lines.filter((l) => l.same_as_line_id === line.id && l.withdrawn_at === null);
      const all = [...(own[line.id] ?? []), ...linked.flatMap((l) => own[l.id] ?? [])].sort(
        (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || (a.id < b.id ? -1 : 1),
      );
      const state = reviewStateFor(line, lineResult(line, all), blind);
      const eff = effectiveEntry(all) as ReviewEntry | null;
      return { line, all, state, eff };
    });
  }, [lines, entries, blind]);

  const live = rows.filter((r) => r.line.withdrawn_at === null && r.line.same_as_line_id === null);
  const gone = rows.filter((r) => !(r.line.withdrawn_at === null && r.line.same_as_line_id === null));
  const openCount = live.filter((r) => r.all.length === 0 && r.line.source === "snapshot").length;
  const diffCount = live.filter((r) => r.state !== null && DIFF_STATES.has(r.state)).length;
  // Сколько строк запишет кнопка «остальное — не найдено» при выбранном месте (все места — все):
  // одно число и для подсказки, и для подтверждения; считается по тем же строкам, что и база.
  const restCount = restMissingCount(
    live.map((r) => ({ source: r.line.source, place_id: r.line.place_id, entryCount: r.all.length })),
    restPlace || null,
  );
  const snapshotLines = live.filter((r) => r.line.source === "snapshot");

  const query = q.trim().toLowerCase();
  const shown = live.filter((r) => {
    if (onlyDiff && !(r.state !== null && DIFF_STATES.has(r.state)) && r.state !== "open") return false;
    if (!query) return true;
    return r.line.number.toLowerCase().includes(query) || r.line.name.toLowerCase().includes(query);
  });

  const run = (fn: () => Promise<unknown>, after?: (res: unknown) => void) => {
    setError(null);
    setNotice(null);
    start(async () => {
      try {
        const res = await fn();
        after?.(res);
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  return (
    <div className="space-y-3">
      {dialog}
      {canLead && (
        <div className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
          {status === "counting" ? (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <p className="min-w-0 flex-1 text-sm text-muted-foreground">{t("invReviewToReviewHint")}</p>
              <button
                type="button"
                disabled={pending}
                onClick={() => run(() => setCountStatus(countId, "review"))}
                className="min-h-11 shrink-0 rounded-xl bg-accent px-4 text-sm font-semibold text-accent-foreground disabled:opacity-50"
              >
                {t("invReviewToReview")}
              </button>
            </div>
          ) : (
            <>
              {openCount > 0 && (
                <div className="space-y-2 rounded-xl border border-dashed border-border p-3">
                  <p className="text-sm font-medium">{t("invReviewMarkRest")}</p>
                  <p className="text-xs text-muted-foreground">{tf("invReviewMarkRestHintSel", { n: restCount })}</p>
                  <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                    <select
                      value={restReason}
                      onChange={(e) => setRestReason(e.target.value as DifferenceReason | "")}
                      className="min-h-11 rounded-xl border border-border bg-background px-3 text-sm"
                      aria-label={t("invReviewColReason")}
                    >
                      <option value="">{t("invPickReason")}</option>
                      {DIFFERENCE_REASONS.map((r) => (
                        <option key={r} value={r}>
                          {t(INV_REASON_KEY[r])}
                        </option>
                      ))}
                    </select>
                    <select
                      value={restPlace}
                      onChange={(e) => setRestPlace(e.target.value)}
                      className="min-h-11 rounded-xl border border-border bg-background px-3 text-sm"
                      aria-label={t("invPlace")}
                    >
                      <option value="">{t("invAllPlaces")}</option>
                      {[...new Set(live.filter((r) => r.all.length === 0).map((r) => r.line.place_id))]
                        .filter((id): id is string => Boolean(id))
                        .map((id) => (
                          <option key={id} value={id}>
                            {placeName.get(id) ?? "—"}
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      disabled={pending || !restReason || restCount === 0}
                      onClick={async () => {
                        // Массовая запись неизменна: исправить её можно только по строке, с причиной —
                        // поэтому, как и закрытие, за подтверждением с числом строк (17.11.2026).
                        if (!(await confirm(tf("invReviewMarkRestConfirm", { n: restCount }), t("invReviewMarkRest")))) return;
                        run(
                          () => markRestMissing(countId, restPlace || null, restReason as DifferenceReason),
                          (n) => setNotice(tf("invReviewMarkedRest", { n: Number(n) })),
                        );
                      }}
                      className="min-h-11 rounded-xl bg-danger px-4 text-sm font-semibold text-white disabled:opacity-50"
                    >
                      {t("invReviewMarkRest")}
                    </button>
                  </div>
                </div>
              )}
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <p className="min-w-0 flex-1 text-xs text-muted-foreground">{t("invReviewRecountHint")}</p>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => run(() => setCountStatus(countId, "counting"))}
                  className="min-h-11 shrink-0 rounded-xl border border-border px-4 text-sm"
                >
                  {t("invReviewRecount")}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {notice && (
        <p className="rounded-xl bg-success/10 p-3 text-sm" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="rounded-xl bg-danger/10 p-3 text-sm text-danger" role="alert">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("invCountSearch")}
          className="min-h-11 min-w-0 flex-1 rounded-xl border border-border bg-card px-3 text-base"
        />
        <button
          type="button"
          aria-pressed={onlyDiff}
          onClick={() => setOnlyDiff((v) => !v)}
          className={`min-h-11 rounded-full border px-3 text-sm ${
            onlyDiff ? "border-transparent bg-accent font-medium text-accent-foreground" : "border-border"
          }`}
        >
          {t("invReviewOnlyDiff")}
          {diffCount + openCount > 0 && <span className="ml-1.5 tabular-nums">{diffCount + openCount}</span>}
        </button>
      </div>

      {live.length === 0 && (
        <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground shadow-sm">
          {t("invReviewNoLines")}
        </p>
      )}

      {live.length > 0 && (
        <div className="overflow-hidden rounded-2xl bg-card shadow-sm">
          <div className="hidden border-b border-border px-3 py-2 text-xs font-medium text-muted-foreground xl:grid xl:grid-cols-[2rem_6rem_minmax(10rem,1fr)_3.5rem_3.5rem_4rem_11rem] xl:gap-3">
            <span>{t("invReviewColNo")}</span>
            <span>{t("invNumber")}</span>
            <span>{t("invReviewColItem")}</span>
            <span className="text-right">{t("invReviewColSoll")}</span>
            <span className="text-right">{t("invReviewColIst")}</span>
            <span className="text-right">{t("invReviewColDiff")}</span>
            <span>{t("invReviewColReason")}</span>
          </div>
          <ul className="divide-y divide-border">
            {shown.map((r) => (
              <LineRow
                key={r.line.id}
                countId={countId}
                status={status}
                canLead={canLead}
                canCount={canCount}
                line={r.line}
                all={r.all}
                state={r.state}
                blind={blind}
                eff={r.eff}
                placeName={placeName}
                locale={locale}
                tz={tz}
                hasSnapshot={snapshotLines.length > 0}
                onSheet={(kind) => setSheet({ kind, line: r.line })}
              />
            ))}
          </ul>
        </div>
      )}

      {gone.length > 0 && (
        <details className="rounded-2xl bg-card p-3 text-sm shadow-sm">
          <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
            {t("invLineWithdrawn")} · {gone.length}
          </summary>
          <ul className="mt-2 space-y-1">
            {gone.map(({ line }) => {
              const target = line.same_as_line_id ? lines.find((l) => l.id === line.same_as_line_id) : null;
              return (
                <li key={line.id} className="text-muted-foreground">
                  <span className="line-through">
                    {line.lineNo}. {line.number} · {line.name}
                  </span>
                  {target ? ` → ${target.lineNo}. ${target.number}` : line.withdrawnReason ? ` — ${line.withdrawnReason}` : ""}
                </li>
              );
            })}
          </ul>
        </details>
      )}

      {sheet && (
        <CountSheet
          title={t(sheet.kind === "withdraw" ? "invReviewWithdraw" : "invReviewSameItem")}
          onClose={() => setSheet(null)}
        >
          {sheet.kind === "withdraw" ? (
            <WithdrawForm line={sheet.line} onDone={() => setSheet(null)} />
          ) : (
            <SameItemForm
              line={sheet.line}
              candidates={snapshotLines.map((r) => r.line).filter((l) => l.item_kind === sheet.line.item_kind)}
              onDone={() => setSheet(null)}
            />
          )}
        </CountSheet>
      )}
    </div>
  );
}

function LineRow({
  countId,
  status,
  canLead,
  canCount,
  line,
  all,
  state,
  blind,
  eff,
  placeName,
  locale,
  tz,
  hasSnapshot,
  onSheet,
}: {
  countId: string;
  status: "counting" | "review";
  canLead: boolean;
  canCount: boolean;
  line: ReviewLine;
  all: ReviewEntry[];
  state: LineState | null;
  blind: boolean;
  eff: ReviewEntry | null;
  placeName: Map<string, string>;
  locale: string;
  tz: string | null;
  hasSnapshot: boolean;
  onSheet: (kind: "withdraw" | "same") => void;
}) {
  const { t, tf, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [error, setError] = useState<string | null>(null);
  const [correcting, setCorrecting] = useState(false);

  const piece = line.item_kind === "piece";
  const added = line.source === "added";
  // Слепой счёт для не-руководителя: «должно быть» у вещи по количеству не пришло вовсе —
  // «—», а не ложный 0 (и разницы нет).
  const soll = added
    ? null
    : piece
      ? line.expected_status === "missing"
        ? 0
        : 1
      : blind
        ? null
        : (line.expected_qty ?? 0);
  const ist = eff ? eff.counted_qty : null;
  const diff = soll !== null && ist !== null ? Math.round((ist - soll) * 100) / 100 : null;
  const fmt = (n: number | null) => (n === null ? "—" : formatQty(n, locale));
  const fmtDiff = (n: number | null) => (n === null ? "—" : n > 0 ? `+${fmt(n)}` : fmt(n));

  // Причина: штучная «нет» — обязательна; у вещи по количеству — с умолчанием.
  const needsReason =
    piece && !line.difference_reason && (state === "missing" || (state === "conflict" && ist === 0));
  const stockDefault: DifferenceReason | null =
    !piece && diff !== null && diff < 0 ? "consumption" : !piece && diff !== null && diff > 0 ? "found_unbooked" : null;
  const showReason =
    !added &&
    (state === "missing" || state === "surplus" || state === "moved" || state === "conflict" || line.difference_reason !== null);

  const save = (reason: DifferenceReason | null, applyMove: boolean) => {
    setError(null);
    start(async () => {
      try {
        await setLineResolution(line.id, reason, line.resolutionNote, applyMove);
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  return (
    <li className={`p-3 xl:px-3 xl:py-2 ${needsReason ? "bg-danger/5" : ""}`}>
      <div className="xl:grid xl:grid-cols-[2rem_6rem_minmax(10rem,1fr)_3.5rem_3.5rem_4rem_11rem] xl:items-start xl:gap-3">
        <span className="hidden text-xs tabular-nums text-muted-foreground xl:block">{line.lineNo}</span>
        <span className="font-mono text-xs font-semibold break-all text-accent">
          <span className="xl:hidden">{line.lineNo}. </span>
          {line.number}
        </span>
        <div className="min-w-0">
          <p className="text-sm font-medium leading-snug break-words">{line.name}</p>
          <p className="text-xs text-muted-foreground">
            {[line.placeName, line.placeDetail].filter(Boolean).join(" · ")}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {state && (
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${INV_LINE_STATE_TONE[state]}`}>
                {t(INV_LINE_STATE_KEY[state])}
              </span>
            )}
            {eff?.found_place_id && eff.found_place_id !== line.place_id && (
              <span className="text-[11px] text-warning">
                {tf("invEntryElsewhere", {
                  place: eff.foundPlaceName ?? placeName.get(eff.found_place_id) ?? "—",
                })}
              </span>
            )}
          </div>
          {/* Телефон: числа строкой. */}
          <p className="mt-1 text-xs tabular-nums xl:hidden">
            {t("invReviewColSoll")} {fmt(soll)} · {t("invReviewColIst")} {fmt(ist)} · {t("invReviewColDiff")}{" "}
            <span className={diff ? (diff < 0 ? "text-danger" : "text-warning") : ""}>{fmtDiff(diff)}</span>
            {!piece && ` ${unitWord(diff ?? ist ?? 0, line.unit, locale, t)}`}
          </p>
        </div>
        <span className="hidden text-right text-sm tabular-nums xl:block">{fmt(soll)}</span>
        <span className="hidden text-right text-sm font-semibold tabular-nums xl:block">{fmt(ist)}</span>
        <span
          className={`hidden text-right text-sm tabular-nums xl:block ${diff ? (diff < 0 ? "text-danger" : "text-warning") : ""}`}
        >
          {fmtDiff(diff)}
        </span>

        <div className="mt-2 space-y-1.5 xl:mt-0">
          {showReason && (
            <select
              value={line.difference_reason ?? ""}
              disabled={!canLead || pending}
              onChange={(e) => save((e.target.value || null) as DifferenceReason | null, line.applyMove)}
              aria-label={t("invReviewColReason")}
              className={`min-h-10 w-full rounded-lg border bg-background px-2 text-sm ${
                needsReason ? "border-danger" : "border-border"
              }`}
            >
              <option value="">
                {stockDefault ? t(INV_REASON_KEY[stockDefault]) : needsReason ? t("invReviewReasonNeeded") : "—"}
              </option>
              {DIFFERENCE_REASONS.map((r) => (
                <option key={r} value={r}>
                  {t(INV_REASON_KEY[r])}
                </option>
              ))}
            </select>
          )}
          {state === "moved" && (
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={line.applyMove}
                disabled={!canLead || pending}
                onChange={(e) => save(line.difference_reason, e.target.checked)}
              />
              {t("invReviewApplyMove")}
            </label>
          )}
          {state === "conflict" && <ConflictValues all={all} locale={locale} />}
          {canCount && (
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
              <button type="button" onClick={() => setCorrecting((v) => !v)} className="text-accent underline">
                {t("invReviewCorrect")}
              </button>
              {added && (
                <>
                  <button type="button" onClick={() => onSheet("withdraw")} className="text-danger underline">
                    {t("invReviewWithdraw")}
                  </button>
                  {hasSnapshot && (
                    <button type="button" onClick={() => onSheet("same")} className="text-accent underline">
                      {t("invReviewSameItem")}
                    </button>
                  )}
                </>
              )}
            </div>
          )}
          {pending && <Spinner />}
          {error && <p className="text-xs text-danger">{error}</p>}
        </div>
      </div>

      {correcting && (
        <CorrectForm
          countId={countId}
          status={status}
          line={line}
          onDone={() => setCorrecting(false)}
        />
      )}

      {all.length > 0 && (
        <details className="mt-1 text-xs xl:ml-[9.5rem]">
          <summary className="cursor-pointer text-muted-foreground">
            {t("invReviewHistory")} · {all.length}
          </summary>
          <ul className="mt-1 space-y-0.5">
            {all.map((e) => (
              <li key={e.id} className={e.id === eff?.id ? "" : "text-muted-foreground line-through"}>
                {formatShortDateTime(e.created_at, tz, locale)} · {e.counter_name} ·{" "}
                {piece ? t(e.counted_qty > 0 ? "invCountBtnHere" : "invCountBtnNo") : qtyWithUnit(e.counted_qty, line.unit, locale, t)}
                {e.found_place_id && e.found_place_id !== line.place_id
                  ? ` · ${tf("invEntryElsewhere", { place: e.foundPlaceName ?? "—" })}`
                  : ""}
                {e.is_recount ? ` · ${t("invEntryRecount")}` : ""}
                {e.note ? ` · ${e.note}` : ""}
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

/** Последние отметки разных считающих, которые расходятся («спор»). */
function ConflictValues({ all, locale }: { all: ReviewEntry[]; locale: string }) {
  const last = new Map<string, ReviewEntry>();
  for (const e of all) last.set(e.counted_by ?? `name:${e.counter_name}`, e);
  return (
    <p className="text-xs text-danger">
      {[...last.values()].map((e) => `${e.counter_name}: ${formatQty(e.counted_qty, locale)}`).join(" · ")}
    </p>
  );
}

/** Поправка цифры: новая отметка поверх («пересчёт заново»), на проверке — с причиной. */
function CorrectForm({
  countId,
  status,
  line,
  onDone,
}: {
  countId: string;
  status: "counting" | "review";
  line: ReviewLine;
  onDone: () => void;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [qty, setQty] = useState("");
  const [here, setHere] = useState<boolean | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const piece = line.item_kind === "piece";
  // Строке обхода «нет» (0) не бывает — её снимают «Добавлено по ошибке» (added_line_zero).
  const added = line.source === "added";

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const n = piece ? (here === null ? null : here ? 1 : 0) : parseQty(qty);
    if (n === null) {
      if (!piece) setError(t("invErrStockQuantityRequired"));
      return;
    }
    if (added && n <= 0) {
      setError(t("invErrAddedLineZero"));
      return;
    }
    if (status === "review" && !note.trim()) {
      setError(t("invErrReasonMissing"));
      return;
    }
    setError(null);
    const entryId = newClientId();
    start(async () => {
      try {
        await recordEntry({
          countId,
          entryId,
          lineId: line.id,
          qty: n,
          foundPlaceId: null,
          condition: null,
          note: note.trim(),
          isRecount: true,
          deviceAt: new Date().toISOString(),
        });
        onDone();
        router.refresh();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  return (
    <form onSubmit={submit} className="mt-2 space-y-2 rounded-xl border border-border p-3 xl:ml-[9.5rem]">
      {piece ? (
        <div className="grid grid-cols-2 gap-2">
          {(added ? [true] : [true, false]).map((v) => (
            <button
              key={String(v)}
              type="button"
              aria-pressed={here === v}
              onClick={() => setHere(v)}
              className={`min-h-10 rounded-lg border text-sm ${
                here === v ? "border-transparent bg-accent font-semibold text-accent-foreground" : "border-border"
              }`}
            >
              {t(v ? "invCountBtnHere" : "invCountBtnNo")}
            </button>
          ))}
        </div>
      ) : (
        <input
          value={qty}
          onChange={(e) => setQty(e.target.value)}
          inputMode="decimal"
          aria-label={t("invCountQtyFound")}
          placeholder={t("invCountQtyFound")}
          className="min-h-10 w-full rounded-lg border border-border bg-background px-2 text-sm tabular-nums"
        />
      )}
      <input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={500}
        placeholder={t("invCorrectReason")}
        className="min-h-10 w-full rounded-lg border border-border bg-background px-2 text-sm"
      />
      {error && <p className="text-xs text-danger">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} className="min-h-10 rounded-lg border border-border px-3 text-sm">
          {t("cancel")}
        </button>
        <button
          type="submit"
          disabled={pending || (piece && here === null)}
          className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-accent px-3 text-sm font-semibold text-accent-foreground disabled:opacity-50"
        >
          {pending && <Spinner />}
          {t("invCountRecord")}
        </button>
      </div>
    </form>
  );
}

function WithdrawForm({ line, onDone }: { line: ReviewLine; onDone: () => void }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError(t("invErrReasonMissing"));
      return;
    }
    setError(null);
    start(async () => {
      try {
        await withdrawAddedLine(line.id, reason.trim());
        onDone();
        router.refresh();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="text-sm">
        <span className="font-mono text-accent">{line.number}</span> · {line.name}
      </p>
      <p className="text-sm text-muted-foreground">{t("invReviewWithdrawHint")}</p>
      {line.labelApplied && (
        <p role="status" className="rounded-lg bg-warning/10 p-2 text-sm text-warning">
          {t("invLblStickerWillBreak")}
        </p>
      )}
      <label className={sheetLabel}>
        {t("invReviewColReason")}
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className={sheetField} />
      </label>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <SheetSubmit pending={pending} label={t("invReviewWithdraw")} tone="danger" />
    </form>
  );
}

function SameItemForm({
  line,
  candidates,
  onDone,
}: {
  line: ReviewLine;
  candidates: ReviewLine[];
  onDone: () => void;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [target, setTarget] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!target) {
      setError(t("invReviewSameItemPick"));
      return;
    }
    setError(null);
    start(async () => {
      try {
        await linkSameItem(line.id, target);
        onDone();
        router.refresh();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="text-sm">
        <span className="font-mono text-accent">{line.number}</span> · {line.name}
      </p>
      <p className="text-sm text-muted-foreground">{t("invReviewSameItemHint")}</p>
      {line.labelApplied && (
        <p role="status" className="rounded-lg bg-warning/10 p-2 text-sm text-warning">
          {t("invLblStickerWillBreakSame")}
        </p>
      )}
      <label className={sheetLabel}>
        {t("invReviewSameItemPick")}
        <select value={target} onChange={(e) => setTarget(e.target.value)} className={sheetField}>
          <option value="">{t("invReviewSameItemPick")}</option>
          {candidates.map((c) => (
            <option key={c.id} value={c.id}>
              {c.lineNo}. {c.number} · {c.name}
              {c.placeName ? ` (${c.placeName})` : ""}
            </option>
          ))}
        </select>
      </label>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <SheetSubmit pending={pending} label={t("invReviewSameItem")} />
    </form>
  );
}
