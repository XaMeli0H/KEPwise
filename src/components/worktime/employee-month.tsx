"use client";

// Сотрудник за месяц (§ 6.2, § 6.4, § 6.5, § 8 спека): действия месяца, итоги
// (часы, отсутствие, минимум двумя строками, вердикт), «Summe на листе», дни месяца
// строками ввода, оплата, «учёт не ведётся», журнал.
//
// Каждая запись идёт через useWorktimeWrite: у выгруженного месяца причина
// спрашивается до записи и уходит в журнал. После записи — useSettledRefresh:
// итоги и замечания пересчитывает сервер (тот же вид, что у таблицы месяца).
import Link from "next/link";
import { useMemo, useState } from "react";
import {
  applyTemplate,
  confirmMonth,
  moveDays,
  saveDays,
  saveEmployeeMonth,
  undoBatch,
} from "@/lib/actions/worktime";
import { useI18n } from "@/lib/i18n/context";
import { intlLocale } from "@/lib/i18n/datetime";
import { HOLIDAY_LABEL_KEY } from "@/lib/scheduling/holidays";
import { DownloadLink } from "@/components/download/download-link";
import { useSettledRefresh } from "@/components/ui/use-settled-refresh";
import {
  TONE_CLASS,
  boardColumns,
  employeeHref,
  minimumCents,
  minimumPartial,
  verdictSay,
  visibleFindings,
} from "@/lib/worktime/board";
import { previousEntry } from "@/lib/worktime/day-input";
import { formatCents, shortDay } from "@/lib/worktime/finding-text";
import { groupDayCount, kindKey, lastUndoable } from "@/lib/worktime/journal-view";
import { MAX_MONTH_SUM_MINUTES } from "@/lib/worktime/model";
import { formatMinutes, parseDuration } from "@/lib/worktime/parse";
import { payTermFor } from "@/lib/worktime/rates";
import type { WorktimeEmployeeView } from "@/lib/worktime/view";
import { DAY_GRID, DayRowEditor, type DaySave } from "./day-row-editor";
import { FindingsText } from "./findings-text";
import { JournalList } from "./journal-list";
import { MoveDaysDialog } from "./move-days-dialog";
import { PayBlock } from "./pay-block";
import { TemplateDialog } from "./template-dialog";
import { TrackingToggle } from "./tracking-toggle";
import { useWorktimeWrite } from "./use-worktime-write";

type Tone = "ok" | "warn" | "bad";

const actionButton =
  "min-h-11 rounded-xl border border-border bg-card px-3 text-sm font-medium hover:bg-muted disabled:pointer-events-none disabled:opacity-50";

export function EmployeeMonth({
  view,
  canEdit,
  subscriptionReadOnly,
  timezone,
  onlyManual,
  canSetState,
}: {
  view: WorktimeEmployeeView;
  /** Право «изменять» и запись открыта. */
  canEdit: boolean;
  /** Право есть, а подписка в «только чтение». */
  subscriptionReadOnly: boolean;
  timezone: string | null;
  /** В месяце только потому, что добавлен руками, и дней нет — можно убрать. */
  onlyManual: boolean;
  /** Можно указать землю (ссылка из заметки шаблона). */
  canSetState: boolean;
}) {
  const { t, tf, tError, locale } = useI18n();
  const { refresh } = useSettledRefresh();
  const row = view.row;
  const needsReason = view.exportedAt !== null || view.changedAfterExport;
  const { run, ask, dialog } = useWorktimeWrite(needsReason);
  const [notice, setNotice] = useState<{ tone: Tone; text: string; extra?: React.ReactNode } | null>(null);
  const [dialogOpen, setDialogOpen] = useState<"template" | "move" | null>(null);
  const [busy, setBusy] = useState(false);
  /** Пакеты, отменить которые не вышло: «Отменить последнее действие» переходит к предыдущему. */
  const [undoSkip, setUndoSkip] = useState<ReadonlySet<string>>(new Set());

  const notify = (tone: Tone, text: string, extra?: React.ReactNode) => setNotice({ tone, text, extra });

  const columns = useMemo(() => boardColumns(view.month, view.calendar), [view.month, view.calendar]);
  const weekdayFmt = useMemo(
    () => new Intl.DateTimeFormat(intlLocale(locale), { weekday: "short", timeZone: "UTC" }),
    [locale],
  );
  const dayLabel = (d: string) =>
    `${weekdayFmt.format(new Date(`${d}T00:00:00Z`)).replace(/\.$/, "")} ${shortDay(d)}`;

  const findings = visibleFindings(row);
  const monthFindings = findings.filter((f) => !f.date);
  const unconfirmed = Object.values(row.days).filter((d) => !d.confirmed).length;
  const last = lastUndoable(view.journal, undoSkip);
  const masked = view.masked;

  // ── Запись дня ──
  const saveDay = async (day: DaySave, returnFocus?: HTMLElement | null) => {
    const res = await run((reason) => saveDays(row.employeeId, view.month, [day], reason), { returnFocus });
    if (res.ok) {
      if (res.value.batchId === null) notify("warn", t("wtNothingChanged"));
      refresh();
    }
    return res;
  };

  const focusDay = (date: string) => {
    const el = document.getElementById(`d-${date}`);
    if (el instanceof HTMLInputElement) {
      el.focus();
      el.select();
    }
  };

  // ── Действия месяца ──
  const doConfirm = async () => {
    // Часы не меняются, но выгруженный месяц после этого изменён — с причиной (решение 22).
    setBusy(true);
    const res = await run((reason) => confirmMonth(row.employeeId, view.month, reason));
    setBusy(false);
    if (res.ok) {
      const n = res.value;
      notify(n > 0 ? "ok" : "warn", n > 0 ? tf("wtConfirmedDays", { n }) : t("wtNothingChanged"));
      refresh();
    } else if ("error" in res) notify("bad", tError(res.error));
  };

  const doUndo = async () => {
    if (!last) return;
    setBusy(true);
    const res = await run((reason) => undoBatch(last.batchId, reason));
    setBusy(false);
    if (res.ok) {
      if (res.value.undone) {
        notify("ok", t("wtUndoDone"));
        refresh();
      } else {
        notify("warn", t("wtUndoNothing"));
        setUndoSkip((s) => new Set([...s, last.batchId]));
      }
    } else if ("error" in res) notify("bad", tError(res.error));
  };

  /** Ошибка — текстом в окне шаблона (окно остаётся открытым); null — готово, закрыть. */
  const doTemplate = async (tpl: { startsAt: string; endsAt: string; pauseMinutes: number }): Promise<string | null | false> => {
    const res = await run((reason) => applyTemplate(row.employeeId, view.month, tpl, reason));
    if (!res.ok) return "error" in res ? tError(res.error) : false;
    const notes = res.value.notes.map((n) => t(n === "no_federal_state" ? "wtTemplateNoteNoState" : "wtTemplateNoteOtherLeave"));
    const stateLink =
      res.value.notes.includes("no_federal_state") && canSetState ? (
        <Link href="/settings/depots" className="font-medium underline underline-offset-2">
          {t("holidaysNoStateSet")}
        </Link>
      ) : null;
    if (res.value.batchId === null) notify("warn", [t("wtTemplateNothing"), ...notes].join(" "), stateLink);
    else notify("ok", [t("wtTemplateDone"), ...notes].join(" "), stateLink);
    refresh();
    return null;
  };

  const doRemoveFromMonth = async () => {
    setBusy(true);
    const res = await run((reason) => saveEmployeeMonth(row.employeeId, view.month, { addedManually: false }, reason));
    setBusy(false);
    if (res.ok) {
      notify("ok", t("wtRemovedFromMonth"));
      refresh();
    } else if ("error" in res) notify("bad", tError(res.error));
  };

  // ── Итоги ──
  const rate = view.rate;
  const term = row.money.reason === "masked" || !view.payTerms ? null : payTermFor(view.month, view.payTerms);
  const verdict = verdictSay(row.money, locale);
  const verdictText = verdict.params ? tf(verdict.key, verdict.params) : t(verdict.key);
  const total = minimumCents(row.money);
  const paidMinutes = row.workedMinutes + (row.absenceMinutes ?? 0);

  const readOnlyReason = !canEdit ? t(subscriptionReadOnly ? "billingReadOnlyBanner" : "wtReadOnly") : null;
  const templateBlocked = masked ? t("errWorktimeTemplateMasked") : null;

  return (
    <div className="space-y-3">
      {dialog}

      {/* Плашки: маска, учёт, выгрузка, права. */}
      {masked && <Banner tone="info">{t("wtBannerMasked")}</Banner>}
      {!view.tracking && (
        <Banner tone="warn">
          {tf("wtTrackingOffWithReason", { reason: row.trackingReason ?? t("wtTrackingOffNoReason") })}
        </Banner>
      )}
      {needsReason && <Banner tone="warn">{t("wtExportedReasonBanner")}</Banner>}
      {view.federalStateMissing && <Banner tone="info">{t("wtBannerNoState")}</Banner>}
      {readOnlyReason && <Banner tone="info">{readOnlyReason}</Banner>}

      {/* Действия месяца; журнал в xlsx — каждому, кто видит страницу. */}
      <div className="flex flex-wrap gap-2">
        {canEdit && (
          <>
            <button
              type="button"
              className={actionButton}
              disabled={Boolean(templateBlocked)}
              title={templateBlocked ?? undefined}
              onClick={() => setDialogOpen("template")}
            >
              {t("wtTemplateButton")}
            </button>
            {unconfirmed > 0 && (
              <button type="button" className={actionButton} disabled={busy} onClick={() => void doConfirm()}>
                {tf("wtConfirmButton", { n: unconfirmed })}
              </button>
            )}
            {last && (
              <button
                type="button"
                className={actionButton}
                disabled={busy}
                onClick={() => void doUndo()}
                title={`${t(kindKey(last.kind, last.source))} · ${last.actorName}`}
              >
                {t("wtUndoButton")}
                <span className="block text-[11px] font-normal text-muted-foreground">
                  {t(kindKey(last.kind, last.source))}
                  {groupDayCount(last) > 1 ? ` · ${tf("wtJournalDays", { n: groupDayCount(last) })}` : ""}
                </span>
              </button>
            )}
            <button type="button" className={actionButton} onClick={() => setDialogOpen("move")}>
              {t("wtMoveButton")}
            </button>
            {onlyManual && (
              <button type="button" className={actionButton} disabled={busy} onClick={() => void doRemoveFromMonth()}>
                {t("wtRemoveFromMonth")}
              </button>
            )}
          </>
        )}
        <DownloadLink
          href={`/api/reports/worktime?month=${view.month}&employee=${row.employeeId}`}
          className={`${actionButton} inline-flex items-center`}
        >
          {t("wtExportJournal")}
        </DownloadLink>
      </div>
      {canEdit && templateBlocked && <p className="text-xs text-muted-foreground">{templateBlocked}</p>}

      {notice && (
        <div
          role="status"
          className={`flex items-start justify-between gap-2 rounded-xl px-3 py-2 text-sm ${
            notice.tone === "bad"
              ? "border border-danger/40 bg-danger/10"
              : notice.tone === "warn"
                ? "border border-warning/40 bg-warning/10"
                : "border border-success/40 bg-success/10"
          }`}
        >
          <p>
            {notice.text} {notice.extra}
          </p>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label={t("wtCloseNotice")}
            className="shrink-0 px-1 text-muted-foreground hover:text-foreground"
          >
            ×
          </button>
        </div>
      )}

      {/* Итоги */}
      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
          <dt className="text-muted-foreground">{t("wtTotalHours")}</dt>
          <dd className="text-right font-semibold tabular-nums sm:text-left">{formatMinutes(row.workedMinutes)}</dd>
          <dt className="text-muted-foreground">{t("wtTotalAbsence")}</dt>
          <dd className="text-right tabular-nums sm:text-left">
            {row.absenceMinutes === null ? (
              <span className="text-muted-foreground">{t(masked ? "wtVerdictMasked" : "wtAbsenceUnknown")}</span>
            ) : (
              formatMinutes(row.absenceMinutes)
            )}
          </dd>
        </dl>

        <div className="border-t border-border pt-2 text-sm">
          <p className="font-medium">{t("wtMinimumTitle")}</p>
          {row.money.reason === "masked" ? (
            <p className="text-muted-foreground">{t("wtVerdictMasked")}</p>
          ) : !rate ? (
            <p className="text-muted-foreground">{t("wtBannerNoRate")}</p>
          ) : (
            <ul className="mt-0.5 space-y-0.5 tabular-nums">
              <li>
                {tf("wtMinWorkLine", {
                  h: formatMinutes(row.workedMinutes),
                  wage: formatCents(rate.wageCents, locale),
                  sum: formatCents(row.money.minimumCents, locale),
                })}
              </li>
              <li>
                {row.absenceMinutes === null
                  ? t("wtMinAbsenceUnknown")
                  : tf("wtMinAbsenceLine", {
                      h: formatMinutes(row.absenceMinutes),
                      wage: formatCents(rate.wageCents, locale),
                      sum: formatCents(row.money.absenceMinimumCents, locale),
                    })}
              </li>
              <li className="font-semibold">
                {tf("wtMinTotal", { sum: `${minimumPartial(row) ? "≥ " : ""}${formatCents(total, locale)}` })}
              </li>
            </ul>
          )}
          {term?.kind === "hourly" && rate ? (
            <p className="mt-1 tabular-nums">
              {tf("wtPayByRate", {
                h: formatMinutes(paidMinutes),
                rate: formatCents(term.amountCents, locale),
                sum: formatCents(Math.round((paidMinutes * term.amountCents) / 60), locale),
              })}
            </p>
          ) : null}
          <p className={`mt-1 font-medium ${TONE_CLASS[verdict.tone]}`}>{verdictText}</p>
        </div>

        <SheetSum
          key={String(row.writtenTotalMinutes)}
          saved={row.writtenTotalMinutes}
          rowsTotal={row.workedMinutes}
          disabled={!canEdit}
          onSave={async (minutes) => {
            const res = await run((reason) =>
              saveEmployeeMonth(row.employeeId, view.month, { writtenTotalMinutes: minutes }, reason),
            );
            if (res.ok) refresh();
            else if ("error" in res) notify("bad", tError(res.error));
            return res.ok;
          }}
        />

        {monthFindings.length > 0 && (
          <div className="border-t border-border pt-2">
            <FindingsText findings={monthFindings} locale={locale} />
          </div>
        )}
      </section>

      {/* Дни месяца */}
      <section className="rounded-2xl bg-card p-2 shadow-sm lg:p-3">
        <h2 className="px-2 pb-1 text-base font-semibold">{t("wtDaysTitle")}</h2>
        <p className="px-2 pb-2 text-xs text-muted-foreground">{t("wtDaysHint")}</p>
        <div className={`hidden px-1.5 pb-1 text-[11px] font-medium text-muted-foreground ${DAY_GRID}`} aria-hidden="true">
          <span>{t("wtFieldDay")}</span>
          <span>{t("wtFieldStart")}</span>
          <span>{t("wtFieldPause")}</span>
          <span>{t("wtFieldEnd")}</span>
          <span>{t("wtFieldCode")}</span>
          <span>{t("wtFieldDauer")}</span>
          <span>{t("wtFieldRecorded")}</span>
          <span className="text-right">{t("wtColHours")}</span>
          <span />
        </div>
        <div className="space-y-1.5 lg:space-y-0.5">
          {columns.map((c, i) => {
            const entry = row.days[c.day];
            const next = columns[i + 1]?.day;
            return (
              <DayRowEditor
                key={c.day}
                date={c.day}
                entry={entry}
                label={dayLabel(c.day)}
                off={c.kind !== "work"}
                holiday={c.kind === "holiday" && c.holiday ? t(HOLIDAY_LABEL_KEY[c.holiday]) : undefined}
                kepwiseAbsence={row.kepwiseAbsences[c.day]}
                findings={findings.filter((f) => f.date === c.day)}
                prev={previousEntry(row.days, c.day)}
                disabled={!canEdit}
                onSave={saveDay}
                onNext={next ? () => focusDay(next) : undefined}
              />
            );
          })}
        </div>
      </section>

      <PayBlock
        employeeId={row.employeeId}
        month={view.month}
        masked={masked}
        payTerms={view.payTerms}
        grossCents={row.grossCents}
        paidOn={row.paidOn}
        companyPaidOn={view.paidOn}
        timezone={timezone}
        canEdit={canEdit}
        run={run}
        ask={ask}
        refresh={refresh}
      />

      <TrackingToggle
        employeeId={row.employeeId}
        tracking={view.tracking}
        reason={row.trackingReason}
        canEdit={canEdit}
        ask={ask}
        refresh={refresh}
      />

      <JournalList journal={view.journal} timezone={timezone} />

      <NextLinks view={view} />

      {dialogOpen === "template" && (
        <TemplateDialog month={view.month} onSubmit={doTemplate} onClose={() => setDialogOpen(null)} />
      )}
      {dialogOpen === "move" && (
        <MoveDaysDialog
          employeeId={row.employeeId}
          employeeName={row.name}
          month={view.month}
          move={(input) =>
            run((reason) =>
              moveDays({
                fromEmployeeId: row.employeeId,
                toEmployeeId: input.toEmployeeId,
                from: input.from,
                to: input.to,
                shiftDays: input.shiftDays,
                replace: input.replace,
                reason,
              }),
            )
          }
          onDone={(batchId) => {
            notify(batchId ? "ok" : "warn", t(batchId ? "wtMoveDone" : "wtNothingChanged"));
            refresh();
          }}
          onClose={() => setDialogOpen(null)}
        />
      )}
    </div>
  );
}

function Banner({ tone, children }: { tone: "warn" | "info"; children: React.ReactNode }) {
  return (
    <p
      className={`rounded-xl px-3 py-2 text-xs ${
        tone === "warn" ? "border border-warning/40 bg-warning/10 text-foreground" : "bg-card text-muted-foreground shadow-sm"
      }`}
    >
      {children}
    </p>
  );
}

/** «Summe на листе»: сумма с бумаги сверяется с суммой строк (M-SUM). */
function SheetSum({
  saved,
  rowsTotal,
  disabled,
  onSave,
}: {
  saved: number | null;
  rowsTotal: number;
  disabled: boolean;
  onSave: (minutes: number | null) => Promise<boolean>;
}) {
  const { t, tf } = useI18n();
  const [text, setText] = useState(saved === null ? "" : formatMinutes(saved));
  // Сохранённое значение — уже выбранный вариант: своя же сумма не спрашивает заново.
  const [choice, setChoice] = useState<number | null>(saved);
  const p = parseDuration(text);
  const value: number | null | undefined = p.ok
    ? p.value
    : p.reason === "empty"
      ? null
      : p.reason === "ambiguous" && choice !== null && p.options?.includes(choice)
        ? choice
        : undefined;
  // Больше 744 ч в месяце не бывает — не отправляем, говорим причину (как сервер).
  const tooLong = typeof value === "number" && value > MAX_MONTH_SUM_MINUTES;

  const commit = async () => {
    if (disabled || value === undefined || tooLong || value === saved) return;
    await onSave(value);
  };

  return (
    <div className="border-t border-border pt-2">
      <label className="block text-sm">
        <span className="font-medium">{t("wtSheetSum")}</span>
        <span className="ml-1 text-xs text-muted-foreground">{t("wtSheetSumHint")}</span>
        <input
          value={text}
          disabled={disabled}
          inputMode="decimal"
          autoComplete="off"
          onChange={(e) => {
            setText(e.target.value);
            setChoice(null);
          }}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void commit();
            }
          }}
          className={`mt-1 block min-h-11 w-40 rounded-lg border bg-card px-2 text-base tabular-nums outline-none ring-blue-500 focus:ring-2 ${
            tooLong || (value === undefined && !(p.ok === false && p.reason === "ambiguous")) ? "border-danger" : "border-border"
          }`}
        />
      </label>
      <p className="mt-0.5 text-[11px]">
        {p.ok === false && p.reason === "ambiguous" && p.options ? (
          <span className="flex flex-wrap items-center gap-1">
            <span className="text-warning">{t("wtPickOne")}</span>
            {p.options.map((v) => (
              <button
                key={v}
                type="button"
                tabIndex={-1}
                onClick={() => {
                  setChoice(v);
                  if (!disabled && v !== saved && v <= MAX_MONTH_SUM_MINUTES) void onSave(v);
                }}
                className={`rounded-md border px-1.5 py-0.5 font-medium ${choice === v ? "border-accent" : "border-warning/60"}`}
              >
                {formatMinutes(v)}
              </button>
            ))}
          </span>
        ) : value === undefined ? (
          <span className="text-danger">{t("wtHintUnreadable")}</span>
        ) : tooLong ? (
          <span className="text-danger">{t("errWorktimeDurationTooLong")}</span>
        ) : (
          <span className="text-muted-foreground">
            {value !== null && value !== saved ? `= ${formatMinutes(value)} · ` : ""}
            {tf("wtSheetSumRows", { h: formatMinutes(rowsTotal) })}
          </span>
        )}
      </p>
    </div>
  );
}

/** «Следующий сотрудник» / «Следующий без часов» — без возврата к таблице. */
function NextLinks({ view }: { view: WorktimeEmployeeView }) {
  const { t } = useI18n();
  if (!view.nextEmployeeId && !view.nextWithoutHoursId) return null;
  const link = "inline-flex min-h-11 items-center rounded-xl border border-border bg-card px-3 text-sm font-medium hover:bg-muted";
  return (
    <nav className="flex flex-wrap gap-2" aria-label={t("wtNextNav")}>
      {view.nextEmployeeId && (
        <Link href={employeeHref(view.nextEmployeeId, view.month)} prefetch={false} className={link}>
          {t("wtNextEmployee")} →
        </Link>
      )}
      {view.nextWithoutHoursId && (
        <Link href={employeeHref(view.nextWithoutHoursId, view.month)} prefetch={false} className={link}>
          {t("wtNextWithoutHours")} →
        </Link>
      )}
    </nav>
  );
}

