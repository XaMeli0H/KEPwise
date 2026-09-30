"use client";

// «Стажёр без пары» над доской «Туры» (вариант C, владелец 30.09): система сама
// предлагает, с кем стажёру ехать в дни без водителя, и ставит пару одним
// нажатием. Правило подсказки — `pairSuggestions` в board.ts, что показать —
// `pairCardState`. Плашка с «Отменить» возвращает ровно то, что было: снимает
// записи стажёра на эти дни и заново ставит прежние пары, которые нажатие
// заменило (запись с выпавшим водителем тоже была записью — QA F5, 30.09).
import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { removePlanEntries, setPlanEntries } from "@/lib/actions/tourenplanung";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { internPairingsOn, pairCardState, type Board, type PairSuggestion } from "@/lib/tourenplanung/board";
import { daysLabel } from "@/lib/tourenplanung/format";

/** Что вернуть «Отменить»: снять записи стажёра на `dates` и поставить `restore` — пары, бывшие до нажатия. */
export type PairUndo = { internId: string; dates: string[]; restore: { withEmployeeId: string; dates: string[] }[] };
export type PairNotice = { text: string; error: boolean; undo: PairUndo | null };

/** Отмена по данным доски ДО нажатия: какие пары стажёра на эти дни будут заменены. */
export function undoFor(board: Board, internId: string, dates: string[]): PairUndo {
  return {
    internId,
    dates,
    restore: internPairingsOn(board, internId, dates).map((p) => ({ withEmployeeId: p.driver_id, dates: p.days })),
  };
}

const short = (name: string) => {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? parts[parts.length - 1] : name;
};

export function PairCard({
  board, today, locale, week, onOpenIntern, onNotice,
}: {
  board: Board;
  today: string;
  locale: string;
  week: string;
  onOpenIntern: (employeeId: string, date: string) => void;
  onNotice: (n: PairNotice) => void;
}) {
  const { t, tf, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [idx, setIdx] = useState(0);
  const state = pairCardState(board, today);

  if (state.kind === "hidden") return null;
  if (state.kind === "all_ok") {
    // Ни одного дня без пары за неделю, прошлые включительно — одна зелёная строка.
    return (
      <div className="flex items-center justify-between gap-2 rounded-xl bg-success/10 px-3 py-2 text-xs text-success">
        <span>✓ {t("tpPairAllOk")}</span>
        <Link replace prefetch="auto" href={`/tourenplanung?week=${week}&view=people`} className="shrink-0 font-medium">{t("tpPairAllLink")}</Link>
      </div>
    );
  }
  if (state.kind === "past_only") {
    // Дни без пары только в прошлом: подсказывать нечего, но и «все с водителем» — неправда.
    return (
      <div className="flex items-center justify-between gap-2 rounded-xl bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
        <span>{tf("tpPairPastOnly", { n: state.days })}</span>
        <Link replace prefetch="auto" href={`/tourenplanung?week=${week}&view=day&date=${state.first}`} className="shrink-0 font-medium">{t("tpPairPastLink")}</Link>
      </div>
    );
  }

  const pairings = state.pairings;
  const cur = pairings[idx % pairings.length];
  const [top, ...rest] = cur.suggestions;
  const alts = rest.slice(0, 2);
  const rb = cur.rode_before;

  const pair = (s: PairSuggestion) =>
    start(async () => {
      try {
        const undo = undoFor(board, cur.intern_id, s.days);
        await setPlanEntries({ kind: "intern", tourId: null, employeeId: cur.intern_id, withEmployeeId: s.driver_id, dates: s.days });
        onNotice({
          text: tf("tpPairDone", { intern: short(cur.intern_name), driver: short(s.driver_name), days: daysLabel(s.days, locale) }),
          error: false,
          undo,
        });
        router.refresh();
      } catch (e) {
        onNotice({ text: tError(errorCode(e)), error: true, undo: null });
      }
    });

  return (
    <section className="rounded-2xl border border-warning/50 bg-warning/10 p-3" aria-label={tf("tpPairTitle", { n: pairings.length })}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-warning">{tf("tpPairTitle", { n: pairings.length })}</p>
        <Link replace prefetch="auto" href={`/tourenplanung?week=${week}&view=people`} className="shrink-0 text-[11px] text-muted-foreground">{t("tpPairAllLink")}</Link>
      </div>
      <p className="mt-1 text-sm font-semibold">{cur.intern_name}</p>
      <p className="text-[11px] text-muted-foreground">
        {tf("tpPairNoDriver", { days: daysLabel(cur.days, locale) })}
        {rb && ` · ${tf("tpPairRodeWith", { days: daysLabel(rb.days, locale), name: `${short(rb.driver_name)}${rb.tour_number ? ` (${rb.tour_number})` : ""}` })}`}
      </p>
      {top ? (
        <button
          type="button"
          disabled={pending}
          onClick={() => pair(top)}
          className="mt-2 w-full rounded-xl bg-accent px-3 py-2.5 text-left text-sm font-semibold text-accent-foreground disabled:opacity-50"
        >
          {tf(top.reason === "rode_before" ? "tpPairGo" : "tpPairWith", { name: `${short(top.driver_name)} ${top.tour_number}`, days: daysLabel(top.days, locale) })}
          <small className="block text-[11px] font-normal opacity-80">{tf("tpPairWhy", { tour: top.tour_number })}</small>
        </button>
      ) : (
        <p className="mt-2 text-xs text-muted-foreground">{t(cur.none_reason === "nobody_on_tour" ? "tpPairNoneNobody" : "tpPairNoneBusy")}</p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {alts.map((s) => (
          <button key={s.driver_id} type="button" disabled={pending} onClick={() => pair(s)} className="rounded-full bg-card px-2.5 py-1 text-xs shadow-sm disabled:opacity-50">
            {short(s.driver_name)} · {s.tour_number}{!s.full && ` · ${daysLabel(s.days, locale)}`}
          </button>
        ))}
        <button type="button" onClick={() => onOpenIntern(cur.intern_id, cur.days[0])} className="rounded-full px-2 py-1 text-xs text-accent">
          {t("tpPairOther")}
        </button>
        {pairings.length > 1 && (
          <button type="button" onClick={() => setIdx((i) => (i + 1) % pairings.length)} className="ml-auto rounded-full px-2 py-1 text-xs text-muted-foreground">
            {tf("tpPairNext", { n: pairings.length - 1 })}
          </button>
        )}
      </div>
    </section>
  );
}

/** Плашка после нажатия: что поставили и «Отменить» — снимает эти записи стажёра и возвращает прежние пары. */
export function PairNoticeBar({ notice, onClose }: { notice: PairNotice; onClose: () => void }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const undo = notice.undo;
  return (
    <div role="status" className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs ${notice.error || error ? "bg-danger/15 text-danger" : "bg-success/15 text-success"}`}>
      <span className="min-w-0">{error ?? notice.text}</span>
      <span className="flex shrink-0 items-center gap-1">
        {undo && !error && (
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              start(async () => {
                try {
                  await removePlanEntries({ kind: "intern", tourId: null, employeeId: undo.internId, dates: undo.dates });
                  // Прежние пары, которые нажатие заменило, — обратно, каждая на свои дни.
                  for (const r of undo.restore) {
                    await setPlanEntries({ kind: "intern", tourId: null, employeeId: undo.internId, withEmployeeId: r.withEmployeeId, dates: r.dates });
                  }
                  onClose();
                  router.refresh();
                } catch (e) {
                  setError(tError(errorCode(e)));
                }
              })
            }
            className="rounded-full border border-current px-2.5 py-1 font-medium disabled:opacity-50"
          >
            {t("tpPairUndo")}
          </button>
        )}
        <button type="button" onClick={onClose} aria-label={t("cancel")} className="flex size-7 items-center justify-center rounded-full">✕</button>
      </span>
    </div>
  );
}
