"use client";

// Доска Tourenplanung: три вида одной недели (туры полосками, люди лентой,
// день списком) и лист снизу, которым ставят и убирают людей. Данные приходят
// готовой доской с сервера; здесь только показ и два server action.
import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { clearPlanEntries, removePlanEntries, setPlanEntries } from "@/lib/actions/tourenplanung";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { candidatesFor, internDaysOnTour, internPairingsOn, type Absence, type Board, type PersonCell, type TourCell, type TourRow } from "@/lib/tourenplanung/board";
import { personSegments, tourSegments } from "@/lib/tourenplanung/segments";
import { dayNum, dayShort, daysLabel } from "@/lib/tourenplanung/format";
import { PairCard, PairNoticeBar, undoFor, type PairNotice } from "./pair-card";
import type { TourPlanEntry, TourPlanKind } from "@/types/database";

export type BoardViewKind = "tours" | "people" | "day" | "sheet";

type Target =
  | { type: "tour"; tourId: string; date: string }
  | { type: "person"; employeeId: string; date: string }
  | { type: "intern"; employeeId: string; date: string };

export function BoardView({
  board,
  earlier,
  view,
  date,
  today,
  locale,
  canEdit,
  subscriptionReadOnly,
  moduleLabel,
  week,
}: {
  board: Board;
  earlier: TourPlanEntry[];
  view: BoardViewKind;
  date: string;
  today: string;
  locale: string;
  canEdit: boolean;
  /** Запись закрыта подпиской (read-only / blocked): баннер есть в оболочке, в листе про право не говорим. */
  subscriptionReadOnly: boolean;
  moduleLabel: string;
  totalHoles: number;
  /** Понедельник недели — для ссылок на дни (функции в клиент не передать). */
  week: string;
}) {
  const [target, setTarget] = useState<Target | null>(null);
  // Плашка «✓ … едет с …» живёт здесь, а не в карточке: после router.refresh
  // карточка может исчезнуть (все с парой), а «Отменить» должно остаться.
  const [notice, setNotice] = useState<PairNotice | null>(null);
  const hrefDay = (d: string) => `/tourenplanung?week=${week}&view=day&date=${d}`;
  return (
    <>
      {/* Плашка с «Отменить» — в любом виде: стажёра ставят и из листа тура, открытого из «Дня». */}
      {notice && (
        <div className="mb-2">
          <PairNoticeBar notice={notice} onClose={() => setNotice(null)} />
        </div>
      )}
      {view === "tours" && canEdit && (
        <div className="mb-2 space-y-2">
          <PairCard
            board={board}
            today={today}
            locale={locale}
            week={week}
            onOpenIntern={(employeeId, d) => setTarget({ type: "intern", employeeId, date: d })}
            onNotice={setNotice}
          />
        </div>
      )}
      {view === "tours" && <ToursView board={board} today={today} locale={locale} onPick={setTarget} />}
      {view === "people" && <PeopleView board={board} today={today} locale={locale} onPick={setTarget} />}
      {view === "day" && <DayView board={board} earlier={earlier} date={date} locale={locale} hrefDay={hrefDay} onPick={setTarget} />}
      {target && (
        <PlanSheet board={board} target={target} locale={locale} canEdit={canEdit} subscriptionReadOnly={subscriptionReadOnly} moduleLabel={moduleLabel} onClose={() => setTarget(null)} onNotice={setNotice} />
      )}
    </>
  );
}

/* ───────────── общие подписи ───────────── */

function useLabels(locale: string) {
  const { t, tf } = useI18n();
  const absence = (a: Absence) => {
    const reason = t(a.reason === "vacation" ? "tpAbsVacation" : a.reason === "unpaid" ? "tpAbsUnpaid" : a.reason === "sick" ? "tpAbsSick" : "tpAbsOther");
    const until = a.ends_on ? tf("tpAbsUntil", { date: dayNum(a.ends_on, locale) }) : t("tpAbsOpen");
    return `${reason} · ${until}`;
  };
  /** Почему запись мёртвая: уволен — или его нет в локации (переехал в другое депо). */
  const goneLabel = (p: { gone: boolean; moved: boolean }) => t(p.moved ? "tpMoved" : "tpGone");
  return { t, tf, absence, goneLabel };
}

/** Поиск по имени и фамилии: каждое слово запроса — начало любого слова имени или его часть. */
const matches = (name: string, q: string) => {
  const words = name.toLowerCase().split(/\s+/);
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((part) => words.some((w) => w.startsWith(part)) || name.toLowerCase().includes(part));
};

const short = (name: string) => {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? parts[parts.length - 1] : name;
};

const cellClass = (kind: TourCell["kind"] | "planned_absent") => {
  switch (kind) {
    case "stamm": return "bg-muted text-foreground";
    case "planned": return "bg-accent/30 text-foreground";
    case "hole": return "bg-danger/20 text-danger";
    case "planned_absent": return "bg-danger/20 text-danger";
    case "flex": return "border border-dashed border-border text-muted-foreground";
    case "no_owner": return "border border-dashed border-warning/60 text-warning";
  }
};

/* ───────────── Туры: полоски ───────────── */

function ToursView({ board, today, locale, onPick }: { board: Board; today: string; locale: string; onPick: (t: Target) => void }) {
  const { t, tf } = useLabels(locale);
  const n = board.days.length;
  return (
    <div className="rounded-2xl bg-card p-2 shadow-sm">
      <div className="grid gap-1 text-[10px] text-muted-foreground" style={{ gridTemplateColumns: `4.2rem repeat(${n}, minmax(0, 1fr))` }}>
        <div />
        {board.days.map((d) => (
          <div key={d} className={`text-center ${d === today ? "font-semibold text-accent" : ""}`}>
            {dayShort(d, locale)}<br />{dayNum(d, locale)}
          </div>
        ))}
      </div>
      <div className="mt-1 space-y-1">
        {board.tours.map((row) => (
          <TourStrip key={row.tour.id} row={row} n={n} onPick={onPick} t={t} tf={tf} />
        ))}
      </div>
    </div>
  );
}

function TourStrip({
  row, n, onPick, t, tf,
}: { row: TourRow; n: number; onPick: (t: Target) => void; t: (k: string) => string; tf: (k: string, p: Record<string, string | number>) => string }) {
  const segs = tourSegments(row.cells);
  const fleet = row.cells.find((c) => c.vehicle_label)?.vehicle_label;
  return (
    <div className="grid items-center gap-1" style={{ gridTemplateColumns: `4.2rem repeat(${n}, minmax(0, 1fr))` }}>
      <div className="min-w-0 pr-1 text-[11px] leading-tight">
        <span className="font-semibold">{row.tour.tour_number}</span>
        {row.tour.zone && <span className="ml-1 text-[9px] text-muted-foreground">{row.tour.zone}</span>}
        {!row.tour.is_active && <span className="ml-1 text-[9px] text-muted-foreground">{t("tpArchived")}</span>}
        {fleet && <span className="block truncate text-[9px] text-muted-foreground">{fleet}</span>}
      </div>
      {segs.map((s) => {
        const c = s.cell;
        const live = c.people.filter((p) => !p.absent && !p.gone && !p.displaced);
        const struck = c.people.filter((p) => p.absent || p.gone);
        const kind = c.kind === "hole" && struck.length ? "planned_absent" : c.kind;
        const label =
          c.kind === "hole"
            ? struck.length ? (struck[0].moved ? t("tpMoved") : short(struck[0].name)) : "—"
            : c.kind === "flex"
              ? t("tpFlex")
              : c.kind === "no_owner"
                ? t("tpNoOwner")
                : live.map((p) => short(p.name)).join(" + ") || "—";
        // Бейдж «S» сам по себе ничего не говорит: имя стажёра — в подсказке и для
        // чтения с экрана (30.09: стажёра на доске не узнавали).
        const internText = c.interns.map((i) => tf("tpInternBadge", { name: i.name })).join(", ");
        return (
          <button
            key={`${c.tour_id}-${c.date}`}
            type="button"
            onClick={() => onPick({ type: "tour", tourId: c.tour_id, date: c.date })}
            style={{ gridColumn: `span ${s.span}` }}
            className={`relative min-h-8 min-w-0 rounded-md px-1 text-[10.5px] ${c.interns.length ? "leading-4" : "leading-8"} ${cellClass(kind)} ${kind === "planned_absent" ? "line-through" : ""}`}
            title={internText ? `${c.date} · ${internText}` : c.date}
          >
            <span className="block truncate">{label}</span>
            {/* Стажёр второй строкой (вариант C): в клетке в один день — только фамилия. */}
            {c.interns.length > 0 && (
              <>
                <span aria-hidden="true" className="block truncate font-medium text-warning">
                  + {c.interns.map((i) => short(i.name)).join(", ")}{s.span > 1 ? ` (${t("tpIntern")})` : ""}
                </span>
                <span className="sr-only">{internText}</span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* ───────────── Люди: лента ───────────── */

function PeopleView({ board, today, locale, onPick }: { board: Board; today: string; locale: string; onPick: (t: Target) => void }) {
  const { t, absence } = useLabels(locale);
  const n = board.days.length;
  const groups: { key: "flex" | "intern" | "absent" | "driver"; label: string }[] = [
    { key: "flex", label: t("tpGroupFlex") },
    { key: "intern", label: t("tpGroupInterns") },
    { key: "absent", label: t("tpGroupAbsent") },
    { key: "driver", label: t("tpGroupDrivers") },
  ];
  const cellFor = (c: PersonCell) => {
    switch (c.kind) {
      case "free": return { cls: "border border-dashed border-border text-muted-foreground", text: t("tpFree") };
      case "tour": return { cls: c.tours.some((x) => x.kind !== "stamm") ? "bg-accent/30" : "bg-muted", text: c.tours.map((x) => x.tour_number).join("+") };
      case "absent": return { cls: "bg-danger/20 text-danger", text: c.absence ? absence(c.absence).split(" · ")[0] : "" };
      case "intern_ok": return { cls: "bg-warning/25 text-foreground", text: c.with ? short(c.with.name) : "" };
      case "intern_none": return { cls: "bg-danger/20 text-danger", text: t("tpInternNone") };
      case "not_started": return { cls: "text-muted-foreground", text: t("tpNotStarted") };
      case "gone": return { cls: "text-muted-foreground", text: t("tpGone") };
    }
  };
  if (board.people.length === 0) {
    return (
      <section className="rounded-2xl border border-dashed border-border p-4 text-sm text-muted-foreground">
        <p>{t("tpNoDrivers")}</p>
      </section>
    );
  }
  return (
    <div className="space-y-2">
      {groups.map((g) => {
        const rows = board.people.filter((p) => p.group === g.key);
        if (!rows.length) return null;
        return (
          <section key={g.key} className="rounded-2xl bg-card p-2 shadow-sm">
            <p className="mb-1 px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{g.label} · {rows.length}</p>
            <div className="grid gap-1 text-[10px] text-muted-foreground" style={{ gridTemplateColumns: `5rem repeat(${n}, minmax(0, 1fr))` }}>
              <div />
              {board.days.map((d) => (
                <div key={d} className={`text-center ${d === today ? "font-semibold text-accent" : ""}`}>{dayShort(d, locale)}</div>
              ))}
            </div>
            <div className="mt-1 space-y-1">
              {rows.map((p) => (
                <div key={p.employee.id} className="grid items-center gap-1" style={{ gridTemplateColumns: `5rem repeat(${n}, minmax(0, 1fr))` }}>
                  <div className="min-w-0 truncate pr-1 text-[11px] font-medium leading-tight" title={p.employee.full_name}>{p.employee.full_name}</div>
                  {personSegments(p.cells).map((s) => {
                    const v = cellFor(s.cell);
                    const clickable = s.cell.kind === "free" || s.cell.kind === "intern_none" || s.cell.kind === "intern_ok";
                    return (
                      <button
                        key={s.cell.date}
                        type="button"
                        disabled={!clickable}
                        onClick={() =>
                          onPick(
                            s.cell.kind === "free"
                              ? { type: "person", employeeId: p.employee.id, date: s.cell.date }
                              : { type: "intern", employeeId: p.employee.id, date: s.cell.date },
                          )
                        }
                        style={{ gridColumn: `span ${s.span}` }}
                        className={`min-h-8 truncate rounded-md px-1 text-[10.5px] leading-8 ${v.cls}`}
                      >
                        {v.text}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/* ───────────── День: список ───────────── */

function DayView({
  board, earlier, date, locale, hrefDay, onPick,
}: { board: Board; earlier: TourPlanEntry[]; date: string; locale: string; hrefDay: (d: string) => string; onPick: (t: Target) => void }) {
  const { t, tf, absence, goneLabel } = useLabels(locale);
  const idx = board.days.indexOf(date);
  const prev = idx > 0 ? board.days[idx - 1] : null;
  const next = idx >= 0 && idx < board.days.length - 1 ? board.days[idx + 1] : null;
  const cells = board.tours.map((r) => ({ row: r, cell: r.cells[idx] })).filter((x) => x.cell);
  const holes = cells.filter((x) => x.cell.kind === "hole");
  const flexOpen = cells.filter((x) => x.cell.kind === "flex");
  // Тур, у которого Stammfahrer ушёл (архив или конец договора серединой
  // недели). В «Турах» и «Листе» он виден жёлтой клеткой, а в «Дне» до 14.09
  // не попадал ни в одну секцию и исчезал с экрана целиком — то есть невидим
  // был именно тот случай, где на маршруте нет никого. Дырой его по-прежнему
  // не считаем (решение в qa/decisions.md), поэтому отдельным блоком.
  const noOwner = cells.filter((x) => x.cell.kind === "no_owner");
  const internsNone = board.people.filter((p) => p.cells[idx]?.kind === "intern_none");
  const free = board.people.filter((p) => p.cells[idx]?.kind === "free");
  const onTours = cells.filter((x) => x.cell.kind === "stamm" || x.cell.kind === "planned");
  const nameById = new Map(board.people.map((p) => [p.employee.id, p.employee.full_name]));
  // «Вчера ездил …»: последняя запись flex до этого дня (в неделе или до неё).
  const lastFlexDriver = (tourId: string): string | null => {
    for (let i = idx - 1; i >= 0; i--) {
      const c = board.tours.find((r) => r.tour.id === tourId)?.cells[i];
      const p = c?.people.find((x) => x.kind === "flex" && !x.absent);
      if (p) return p.name;
    }
    const e = earlier.filter((x) => x.tour_id === tourId && x.kind === "flex").sort((a, b) => b.plan_date.localeCompare(a.plan_date))[0];
    return e ? nameById.get(e.employee_id) ?? null : null;
  };
  const Row = ({ x, tone }: { x: { row: TourRow; cell: TourCell }; tone: "r" | "g" | "b" | "f" }) => {
    const c = x.cell;
    const live = c.people.filter((p) => !p.absent && !p.gone && !p.displaced);
    const dot = { r: "bg-danger", g: "bg-success", b: "bg-accent", f: "bg-muted-foreground" }[tone];
    const struck = c.people.find((p) => p.absent || p.gone);
    const yesterday = c.kind === "flex" ? lastFlexDriver(c.tour_id) : null;
    return (
      <button type="button" onClick={() => onPick({ type: "tour", tourId: c.tour_id, date })} className="flex w-full items-center justify-between gap-2 py-2 text-left text-sm">
        <span className="min-w-0">
          <span className={`mr-2 inline-block size-2 rounded-full ${dot}`} />
          <b>{x.row.tour.tour_number}</b>{x.row.tour.zone && <span className="ml-1 text-[10px] text-muted-foreground">{x.row.tour.zone}</span>}{" "}
          {c.kind === "hole" ? (
            <span className="text-muted-foreground line-through">{c.stamm_absent?.name}</span>
          ) : (
            <span>{live.map((p) => p.name).join(" + ")}</span>
          )}
          <small className="block text-[11px] text-muted-foreground">
            {c.kind === "hole" && c.stamm_absent && absence(c.stamm_absent.absence)}
            {c.kind === "hole" && struck && ` · ${
              !struck.gone
                ? tf("tpStandsAbsent", { name: struck.name })
                : struck.moved ? goneLabel(struck) : `${struck.name} · ${goneLabel(struck)}`
            }`}
            {c.kind === "planned" && c.stamm_absent && tf("tpFor", { name: c.stamm_absent.name })}
            {c.kind === "flex" && (yesterday ? tf("tpYesterday", { name: yesterday }) : t("tpFlex"))}
            {c.kind === "no_owner" && t("tpNoOwner")}
            {c.interns.length > 0 && ` · ${t("tpIntern")}: ${c.interns.map((i) => i.name).join(", ")}`}
          </small>
        </span>
        {(c.kind === "hole" || c.kind === "flex") && <span className="shrink-0 rounded-full bg-danger/15 px-2.5 py-1 text-[11px] font-medium text-danger">{t("tpCloseBtn")}</span>}
        {c.vehicle_label && c.kind !== "hole" && c.kind !== "flex" && <span className="shrink-0 whitespace-nowrap rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">{c.vehicle_label}</span>}
      </button>
    );
  };
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-sm">
        {prev ? <Link replace href={hrefDay(prev)} className="rounded-full bg-card px-3 py-1 text-xs shadow-sm">‹ {dayShort(prev, locale)}</Link> : <span className="w-12" />}
        <p className="flex-1 text-center font-semibold">{dayShort(date, locale)} {dayNum(date, locale)}</p>
        {next ? <Link replace href={hrefDay(next)} className="rounded-full bg-card px-3 py-1 text-xs shadow-sm">{dayShort(next, locale)} ›</Link> : <span className="w-12" />}
      </div>
      {(holes.length > 0 || internsNone.length > 0) && (
        <section className="rounded-2xl bg-card p-3 shadow-sm">
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-danger">{t("tpNotClosed")} · {holes.length + internsNone.length}</p>
          <div className="divide-y divide-border">
            {holes.map((x) => <Row key={x.row.tour.id} x={x} tone="r" />)}
            {internsNone.map((p) => (
              <button key={p.employee.id} type="button" onClick={() => onPick({ type: "intern", employeeId: p.employee.id, date })} className="flex w-full items-center justify-between gap-2 py-2 text-left text-sm">
                <span><span className="mr-2 inline-block size-2 rounded-full bg-danger" />{p.employee.full_name}<small className="block text-[11px] text-muted-foreground">{t("tpIntern")} · {t("tpInternNone")}</small></span>
                <span className="shrink-0 rounded-full bg-danger/15 px-2.5 py-1 text-[11px] font-medium text-danger">{t("tpCloseBtn")}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      <section className="rounded-2xl bg-card p-3 shadow-sm">
        <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t("tpFreeToday")} · {free.length}</p>
        {free.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("tpNoCandidates")}</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {free.map((p) => (
              <button key={p.employee.id} type="button" onClick={() => onPick({ type: "person", employeeId: p.employee.id, date })} className="rounded-full bg-muted px-2.5 py-1 text-xs">
                {p.employee.full_name}{p.employee.is_flex && <span className="ml-1 text-[10px] text-muted-foreground">flex</span>}
              </button>
            ))}
          </div>
        )}
      </section>
      {flexOpen.length > 0 && (
        <details className="rounded-2xl bg-card p-3 shadow-sm">
          <summary className="cursor-pointer text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{tf("tpFlexOpenCount", { n: flexOpen.length })}</summary>
          <div className="divide-y divide-border">{flexOpen.map((x) => <Row key={x.row.tour.id} x={x} tone="f" />)}</div>
        </details>
      )}
      {noOwner.length > 0 && (
        <details className="rounded-2xl bg-card p-3 shadow-sm" open>
          <summary className="cursor-pointer text-[11px] font-semibold uppercase tracking-wide text-warning">
            {tf("tpNoOwnerHint", { n: noOwner.length })}
          </summary>
          <div className="divide-y divide-border">{noOwner.map((x) => <Row key={x.row.tour.id} x={x} tone="f" />)}</div>
        </details>
      )}
      <section className="rounded-2xl bg-card p-3 shadow-sm">
        <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t("tpOnTours")} · {onTours.length}</p>
        <div className="divide-y divide-border">
          {onTours.map((x) => <Row key={x.row.tour.id} x={x} tone={x.cell.kind === "planned" ? "b" : "g"} />)}
        </div>
      </section>
    </div>
  );
}

/* ───────────── Лист снизу ───────────── */

function PlanSheet({
  board, target, locale, canEdit, subscriptionReadOnly, moduleLabel, onClose, onNotice,
}: {
  board: Board; target: Target; locale: string; canEdit: boolean; subscriptionReadOnly: boolean; moduleLabel: string; onClose: () => void;
  /** Плашка с «Отменить» на доске после того, как лист закрылся (стажёр из листа тура). */
  onNotice: (n: PairNotice) => void;
}) {
  const { t, tf, absence, goneLabel } = useLabels(locale);
  const { tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Выбранные дни недели. До 25.09 было два положения — «этот день» и «остаток
  // недели»; понедельник–среда требовал трёх заходов. Теперь дни — чипы, а
  // прежние положения остались быстрыми кнопками.
  const [picked, setPicked] = useState<string[]>([target.date]);
  const [internPick, setInternPick] = useState(false);
  // С кем едет стажёр, если на туре в этот день живых двое (две замены).
  const [internWithId, setInternWithId] = useState<string | null>(null);
  // Стажёр уже едет с другим водителем — «пересадить» просит второе нажатие (QA F5).
  const [moveConfirm, setMoveConfirm] = useState<string | null>(null);
  const [q, setQ] = useState("");
  // Пока панель открыта, фон не прокручивается: два скролла на одном экране путали.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const dayIdx = board.days.indexOf(target.date);
  const row = target.type === "tour" ? board.tours.find((r) => r.tour.id === target.tourId) ?? null : null;
  const cell = row ? row.cells[dayIdx] : null;
  const displacedStamm = cell?.people.find((p) => p.kind === "stamm" && p.displaced) ?? null;
  const person = target.type !== "tour" ? board.people.find((p) => p.employee.id === target.employeeId) ?? null : null;

  // Диапазон — всегда в пределах недели; «до конца отсутствия» только если конец известен и внутри неё.
  const absenceEnd = cell?.stamm_absent?.absence.ends_on ?? null;
  const lastDay = board.days[board.days.length - 1];
  const canAbsence = Boolean(absenceEnd && absenceEnd >= target.date && absenceEnd < lastDay);
  const presets = {
    day: [target.date],
    absence: absenceEnd ? board.days.filter((d) => d >= target.date && d <= absenceEnd) : [],
    week: board.days.filter((d) => d >= target.date),
  };
  const sameDays = (a: string[], b: string[]) => a.length === b.length && a.every((d) => b.includes(d));
  // В последний день недели «этот день» и «остаток недели» — один и тот же набор:
  // подсвечиваем первое совпавшее положение, а не оба сразу.
  const toggleDay = (d: string) =>
    setPicked((prev) => {
      // Последний день не снимаем: пустой выбор — не «ничего», а тупик без кнопок.
      if (prev.includes(d)) return prev.length === 1 ? prev : prev.filter((x) => x !== d);
      return board.days.filter((x) => x === d || prev.includes(x));
    });
  // React Compiler мемоизирует сам; ручной useMemo он тут не сохраняет.
  const dates = board.days.filter((d) => picked.includes(d));
  const activePreset = (["day", "absence", "week"] as const).find((r) => (r !== "absence" || canAbsence) && sameDays(dates, presets[r])) ?? null;
  const daysText = daysLabel(dates, locale);

  const run = (fn: () => Promise<unknown>, after?: () => void) => {
    setError(null);
    start(async () => {
      try {
        await fn();
        after?.();
        onClose();
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  const kindFor = (r: TourRow): TourPlanKind => (r.tour.assigned_employee_id && !r.cells.every((c) => c.kind === "no_owner") ? "replacement" : "flex");

  // Кандидаты на выбранные дни; тех, кто уже стоит на этом туре во все дни, не предлагаем.
  const candidates = (() => {
    if (target.type !== "tour" || !row) return [];
    const onTourAllDays = new Set(
      row.cells.filter((c) => dates.includes(c.date)).map((c) => new Set(c.people.filter((p) => !p.absent && !p.gone && !p.displaced).map((p) => p.employee_id))).reduce<Set<string> | null>((acc, s) => (acc ? new Set([...acc].filter((x) => s.has(x))) : s), null) ?? [],
    );
    return candidatesFor(board, dates, row.tour.id).filter((c) => !onTourAllDays.has(c.employee_id));
  })();

  // Стажёр едет с живым водителем тура в этот день — выбран явно, а не «первый
  // попавшийся». Кнопка «＋ Стажёр» видна всегда; не может сработать — говорит
  // почему (30.09: ссылка внизу листа молча пропадала, стажёра не находили).
  const liveDrivers = cell ? cell.people.filter((p) => !p.absent && !p.gone && !p.displaced) : [];
  const internDriver = liveDrivers.find((p) => p.employee_id === internWithId) ?? liveDrivers[0] ?? null;
  const internCandidates = candidates.filter((c) => c.intern);
  const internBlocked = !internDriver ? "tpInternNeedsDriver" : internCandidates.length === 0 ? "tpNoInternsWhy" : null;

  const title =
    target.type === "tour" && row
      ? `${row.tour.tour_number} · ${dayShort(target.date, locale)} ${dayNum(target.date, locale)}`
      : `${person?.employee.full_name ?? ""} · ${dayShort(target.date, locale)} ${dayNum(target.date, locale)}`;

  // Портал в body: оболочка анимирует вкладки transform'ом и создаёт свой
  // stacking context, из-за чего панель уходила под плавающую кнопку ассистента.
  return createPortal(
    <div className="fixed inset-0 h-[100dvh] z-[70] flex items-end justify-center bg-black/60" onClick={onClose} role="dialog" aria-modal="true">
      {/* Не bg-card: в стеклянном стиле карточки полупрозрачные, а панель поверх доски должна быть глухой. */}
      <div
        className="max-h-[85dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl border border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_-12px_40px_rgba(0,0,0,.6)]"
        style={{ background: "var(--card)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-border" />
        <div className="flex items-start justify-between gap-2">
          <p className="text-base font-semibold">{title}</p>
          <button type="button" onClick={onClose} aria-label={t("cancel")} className="-mr-1 -mt-1 flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted">✕</button>
        </div>
        {cell?.stamm_absent && <p className="text-xs text-danger">{cell.stamm_absent.name}: {absence(cell.stamm_absent.absence)}</p>}
        {cell && cell.kind === "no_owner" && <p className="text-xs text-warning">{t("tpNoOwner")}</p>}
        {error && <p className="mt-2 text-sm text-danger">{error}</p>}

        {/* Кто стоит сейчас (кроме Stammfahrer) — с кнопкой «убрать»; вытесненный Stammfahrer — подписью. */}
        {cell && cell.people.some((p) => p.kind !== "stamm") && (
          <div className="mt-3 divide-y divide-border rounded-xl bg-muted/50 px-3">
            {cell.people.filter((p) => p.kind === "stamm" && p.displaced).map((p) => (
              <div key={p.employee_id} className="flex items-center justify-between gap-2 py-2 text-sm">
                <span className="text-muted-foreground line-through">
                  {p.name}
                  <small className="block text-[11px] no-underline">{t("tpSwappedOut")}</small>
                </span>
              </div>
            ))}
            {cell.people.filter((p) => p.kind !== "stamm").map((p) => (
              <div key={p.employee_id} className="flex items-center justify-between gap-2 py-2 text-sm">
                <span className={p.absent || p.gone ? "text-muted-foreground line-through" : ""}>
                  {p.name}
                  <small className="block text-[11px] text-muted-foreground no-underline">
                    {p.absent ? absence(p.absent) : p.gone ? goneLabel(p) : cell.stamm_absent ? tf("tpFor", { name: cell.stamm_absent.name }) : displacedStamm ? tf("tpFor", { name: displacedStamm.name }) : t("tpFlex")}
                  </small>
                </span>
                {canEdit && (
                  <button type="button" disabled={pending} onClick={() => run(() => removePlanEntries({ kind: p.kind as TourPlanKind, tourId: cell.tour_id, employeeId: p.employee_id, dates }))} className="shrink-0 rounded-full border border-border px-2.5 py-1 text-[11px]">
                    {t("tpRemove")} · {daysText}
                  </button>
                )}
              </div>
            ))}
            {/* «Очистить» — снять всех поставленных за выбранные дни одним нажатием, день возвращается Stammfahrer. */}
            {canEdit && row && row.cells.some((c) => dates.includes(c.date) && c.people.some((p) => p.kind !== "stamm")) && (
              <div className="flex justify-end py-2">
                <button type="button" disabled={pending} onClick={() => run(() => clearPlanEntries({ tourId: row.tour.id, dates }))} className="rounded-full border border-danger/40 px-2.5 py-1 text-[11px] text-danger">
                  {t("tpClear")} · {daysText}
                </button>
              </div>
            )}
          </div>
        )}

        {!canEdit ? (
          // Подписка закрыла запись — баннер уже в оболочке, про право модуля молчим (оно тут ни при чём).
          subscriptionReadOnly ? null : <p className="mt-3 text-xs text-muted-foreground">{tf("tpReadOnly", { module: moduleLabel })}</p>
        ) : (
          <>
            {/* Быстрые положения — и любые дни недели чипами под ними. */}
            <div className="mt-3 flex gap-1 text-[11px]">
              {(["day", "absence", "week"] as const).filter((r) => r !== "absence" || canAbsence).map((r) => (
                <button key={r} type="button" onClick={() => setPicked(presets[r])} className={`flex-1 rounded-lg px-2 py-1.5 ${activePreset === r ? "bg-accent text-accent-foreground" : "bg-muted text-muted-foreground"}`}>
                  {t(r === "day" ? "tpRangeDay" : r === "absence" ? "tpRangeAbsence" : "tpRangeWeek")}
                </button>
              ))}
            </div>
            <div className="mt-2 flex gap-1" role="group" aria-label={t("tpDaysHint")}>
              {board.days.map((d) => {
                const on = picked.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleDay(d)}
                    className={`min-h-9 flex-1 rounded-lg border text-xs ${on ? "border-accent bg-accent/20 font-semibold" : "border-border bg-background text-muted-foreground"}`}
                  >
                    {dayShort(d, locale)}
                    <small className="block text-[10px] font-normal">{dayNum(d, locale)}</small>
                  </button>
                );
              })}
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground">{t("tpDaysHint")}</p>

            {/* Стажёр — сразу под днями, до списка водителей: и кто уже едет, и как добавить. */}
            {target.type === "tour" && row && cell && (
              <div className="mt-3 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2">
                {cell.interns.map((i) => {
                  // Только дни с водителем ЭТОГО тура: пары с другими водителями в те же дни
                  // «убрать» здесь не трогает (QA F4). Свой лист стажёра снимает все его дни.
                  const own = internDaysOnTour(row, i.employee_id, dates);
                  return (
                    <div key={i.entry_id} className="flex items-center justify-between gap-2 pb-2 text-sm">
                      <span className="min-w-0">
                        {tf("tpInternBadge", { name: i.name })}
                        <small className="block text-[11px] text-muted-foreground">{tf("tpInternWith", { name: cell.people.find((p) => p.employee_id === i.with_employee_id)?.name ?? "—" })}</small>
                      </span>
                      <button type="button" disabled={pending || own.length === 0} onClick={() => run(() => removePlanEntries({ kind: "intern", tourId: null, employeeId: i.employee_id, dates: own }))} className="shrink-0 rounded-full border border-border px-2.5 py-1 text-[11px] disabled:opacity-50">
                        {t("tpRemove")}{own.length > 0 && ` · ${daysLabel(own, locale)}`}
                      </button>
                    </div>
                  );
                })}
                <button
                  type="button"
                  disabled={Boolean(internBlocked) && !internPick}
                  aria-pressed={internPick}
                  onClick={() => setInternPick((v) => !v)}
                  className={`min-h-9 rounded-full px-3 text-sm font-medium disabled:opacity-50 ${internPick ? "bg-warning text-black" : "border border-warning/60 text-foreground"}`}
                >
                  {t("tpAddInternBtn")}
                </button>
                {internBlocked && !internPick && <p className="mt-1 text-[11px] text-muted-foreground">{t(internBlocked)}</p>}
              </div>
            )}

            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t("tpSearch")}
              aria-label={t("tpSearch")}
              className="mt-2 min-h-10 w-full rounded-xl border border-border bg-background px-3 text-sm"
            />

            {target.type === "tour" && row && cell && !internPick && (
              <div className="mt-2 divide-y divide-border">
                {candidates.filter((c) => !c.intern && matches(c.name, q)).length === 0 && <p className="py-2 text-sm text-muted-foreground">{t("tpNoCandidates")}</p>}
                {candidates.filter((c) => !c.intern && matches(c.name, q)).map((c) => {
                  const busy = c.days.filter((d) => d.tours.length).map((d) => `${dayShort(d.date, locale)} ${d.tours.join("+")}`);
                  const absentDays = c.days.filter((d) => d.absent).map((d) => dayShort(d.date, locale));
                  const okDates = c.days.filter((d) => !d.absent).map((d) => d.date);
                  return (
                    <div key={c.employee_id} className="flex items-center justify-between gap-2 py-2 text-sm">
                      <span className="min-w-0">
                        {c.name}{c.is_flex && <span className="ml-1 text-[10px] text-muted-foreground">flex</span>}
                        <small className="block truncate text-[11px] text-muted-foreground">
                          {busy.length ? tf("tpShares", { tours: busy.join(", ") }) : t("tpFree")}
                          {absentDays.length ? ` · ${t("tpAbsOther")}: ${absentDays.join(", ")}` : ""}
                        </small>
                      </span>
                      <button
                        type="button"
                        disabled={pending || okDates.length === 0}
                        onClick={() => run(() => setPlanEntries({ kind: kindFor(row), tourId: row.tour.id, employeeId: c.employee_id, dates: okDates }))}
                        className="shrink-0 rounded-full bg-accent px-3 py-1 text-[11px] font-medium text-accent-foreground disabled:opacity-50"
                      >
                        {t(cell.people.some((p) => p.kind === "stamm" && !p.displaced) ? "tpReplace" : "tpPut")} · {daysLabel(okDates, locale) || daysText}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {target.type === "tour" && row && cell && internPick && (
              <div className="mt-2 divide-y divide-border">
                <div className="flex items-center justify-between gap-2 py-1">
                  <p className="min-w-0 text-sm font-medium">
                    {internDriver ? tf("tpInternRidesWith", { name: internDriver.name }) : t("tpInternNeedsDriver")}
                    <small className="block text-[11px] font-normal text-muted-foreground">{t("tpPickIntern")}</small>
                  </p>
                  {/* Путь назад: чипами дни могли смениться, и список стажёров опустеть. */}
                  <button type="button" onClick={() => setInternPick(false)} className="shrink-0 text-xs text-accent">{t("tpBackToDrivers")}</button>
                </div>
                {/* Двое живых на туре — с кем именно едет стажёр, выбирают явно. */}
                {liveDrivers.length > 1 && (
                  <div className="flex flex-wrap gap-1.5 py-2" role="group" aria-label={t("tpInternDriversHeader")}>
                    {liveDrivers.map((p) => (
                      <button key={p.employee_id} type="button" aria-pressed={p.employee_id === internDriver?.employee_id} onClick={() => setInternWithId(p.employee_id)} className={`rounded-full px-2.5 py-1 text-xs ${p.employee_id === internDriver?.employee_id ? "bg-accent text-accent-foreground" : "bg-muted"}`}>
                        {p.name}
                      </button>
                    ))}
                  </div>
                )}
                {internCandidates.length === 0 && <p className="py-2 text-sm text-muted-foreground">{t("tpNoInternsWhy")}</p>}
                {internCandidates.length > 0 && !internCandidates.some((c) => matches(c.name, q)) && <p className="py-2 text-sm text-muted-foreground">{t("tpNoCandidates")}</p>}
                {internCandidates.filter((c) => matches(c.name, q)).map((c) => {
                  const driver = internDriver;
                  // Дни, когда стажёра можно поставить (не в отпуске, в фирме) — как у водителей.
                  const okDates = c.days.filter((d) => !d.absent).map((d) => d.date);
                  const okText = daysLabel(okDates, locale) || daysText;
                  // С кем он уже едет в эти дни: день у стажёра — с одним водителем, и
                  // новая пара старую заменит. Говорим это ДО нажатия (QA F5, 30.09).
                  const now = internPairingsOn(board, c.employee_id, okDates);
                  const moving = driver ? now.filter((p) => p.driver_id !== driver.employee_id) : [];
                  const movingNames = moving.map((p) => short(p.driver_name)).join(", ");
                  const movingDays = daysLabel(moving.flatMap((p) => p.days).sort(), locale);
                  const confirming = moveConfirm === c.employee_id;
                  const put = () => {
                    if (!driver) return;
                    // Отмена считается по доске ДО нажатия: какие пары заменит эта запись.
                    const undo = undoFor(board, c.employee_id, okDates);
                    run(
                      () => setPlanEntries({ kind: "intern", tourId: null, employeeId: c.employee_id, withEmployeeId: driver.employee_id, dates: okDates }),
                      () => onNotice({ text: tf("tpPairDone", { intern: short(c.name), driver: short(driver.name), days: okText }), error: false, undo }),
                    );
                  };
                  return (
                    <div key={c.employee_id} className="py-2 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <span className="min-w-0">
                          {c.name}
                          <small className="block text-[11px] text-muted-foreground">
                            {now.length
                              ? now.map((p) => tf("tpInternNowWith", { name: short(p.driver_name), days: daysLabel(p.days, locale) })).join(", ")
                              : t("tpIntern")}
                          </small>
                        </span>
                        {!confirming && (
                          <button
                            type="button"
                            disabled={pending || !driver || okDates.length === 0}
                            onClick={() => (moving.length ? setMoveConfirm(c.employee_id) : put())}
                            className="shrink-0 rounded-full bg-accent px-3 py-1 text-[11px] font-medium text-accent-foreground disabled:opacity-50"
                          >
                            {moving.length
                              ? tf("tpInternMoveFrom", { name: movingNames, days: movingDays })
                              : `${driver ? tf("tpInternWith", { name: short(driver.name) }) : t("tpInternNone")} · ${okText}`}
                          </button>
                        )}
                      </div>
                      {confirming && driver && (
                        <div className="mt-1 rounded-lg bg-warning/15 px-2 py-1.5 text-[11px]">
                          <p>{tf("tpInternMoveConfirm", { name: movingNames, days: movingDays, driver: short(driver.name) })}</p>
                          <div className="mt-1 flex justify-end gap-1.5">
                            <button type="button" onClick={() => setMoveConfirm(null)} className="rounded-full px-2.5 py-1 text-muted-foreground">{t("cancel")}</button>
                            <button type="button" disabled={pending} onClick={put} className="rounded-full bg-accent px-3 py-1 font-medium text-accent-foreground disabled:opacity-50">
                              {t("tpInternMoveYes")}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Человек → тур: свободный день из «Людей» или «Свободны сегодня». */}
            {target.type === "person" && person && (
              <div className="mt-2 divide-y divide-border">
                <p className="py-1 text-xs text-muted-foreground">{t("tpPickTour")}</p>
                {board.tours
                  .filter((r) => r.cells.some((c) => dates.includes(c.date) && (c.kind === "hole" || c.kind === "flex")))
                  .filter((r) => matches(`${r.tour.tour_number} ${r.stamm_name ?? ""}`, q))
                  .map((r) => {
                    const okDates = r.cells.filter((c) => dates.includes(c.date) && (c.kind === "hole" || c.kind === "flex")).map((c) => c.date);
                    const c0 = r.cells[dayIdx];
                    return (
                      <div key={r.tour.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                        <span><b>{r.tour.tour_number}</b>{r.tour.zone && <span className="ml-1 text-[10px] text-muted-foreground">{r.tour.zone}</span>}<small className="block text-[11px] text-muted-foreground">{c0?.kind === "hole" && c0.stamm_absent ? `${c0.stamm_absent.name}: ${absence(c0.stamm_absent.absence)}` : t("tpFlex")}</small></span>
                        <button type="button" disabled={pending} onClick={() => run(() => setPlanEntries({ kind: kindFor(r), tourId: r.tour.id, employeeId: person.employee.id, dates: okDates }))} className="shrink-0 rounded-full bg-accent px-3 py-1 text-[11px] font-medium text-accent-foreground">
                          {t("tpPut")} · {daysLabel(okDates, locale)}
                        </button>
                      </div>
                    );
                  })}
                {!board.tours.some((r) => r.cells.some((c) => dates.includes(c.date) && (c.kind === "hole" || c.kind === "flex"))) && (
                  <p className="py-2 text-sm text-muted-foreground">{t("tpNoOpenTours")}</p>
                )}
              </div>
            )}

            {/* Стажёр → водитель. */}
            {target.type === "intern" && person && (() => {
              const w = person.cells[dayIdx]?.with ?? null;
              const drivers = board.people.filter((p) => p.group !== "intern" && p.cells[dayIdx]?.kind === "tour");
              return (
              <div className="mt-2 divide-y divide-border">
                {/* Текущая запись — и когда водитель выпал (отсутствует, ушёл, переехал): иначе её нечем убрать. */}
                {w && (
                  <div className="flex items-center justify-between gap-2 py-2 text-sm">
                    <span className={w.absent || w.gone || w.off_tour ? "text-muted-foreground" : ""}>
                      {w.moved ? t("tpMoved") : tf("tpInternWith", { name: w.name })}
                      {(w.absent || (w.gone && !w.moved)) && (
                        <small className="block text-[11px] text-danger">{w.absent ? absence(w.absent) : goneLabel(w)}</small>
                      )}
                      {!w.absent && !w.gone && w.off_tour && (
                        <small className="block text-[11px] text-danger">{t("tpWithOffTour")}</small>
                      )}
                    </span>
                    <button type="button" disabled={pending} onClick={() => run(() => removePlanEntries({ kind: "intern", tourId: null, employeeId: person.employee.id, dates }))} className="shrink-0 rounded-full border border-border px-2.5 py-1 text-[11px]">{t("tpRemove")} · {daysText}</button>
                  </div>
                )}
                <p className="py-1 text-xs text-muted-foreground">{t("tpInternDriversHeader")}</p>
                {drivers.length === 0 && <p className="py-2 text-sm text-muted-foreground">{t("tpNoDriversOnTour")}</p>}
                {drivers.length > 0 && !drivers.some((p) => matches(p.employee.full_name, q)) && <p className="py-2 text-sm text-muted-foreground">{t("tpNoCandidates")}</p>}
                {drivers
                  .filter((p) => matches(p.employee.full_name, q))
                  .map((p) => (
                    <div key={p.employee.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                      <span>{p.employee.full_name}<small className="block text-[11px] text-muted-foreground">{p.cells[dayIdx].tours.map((x) => x.tour_number).join("+")}</small></span>
                      <button type="button" disabled={pending} onClick={() => run(() => setPlanEntries({ kind: "intern", tourId: null, employeeId: person.employee.id, withEmployeeId: p.employee.id, dates }))} className="shrink-0 rounded-full bg-accent px-3 py-1 text-[11px] font-medium text-accent-foreground">
                        {t("tpPut")} · {daysText}
                      </button>
                    </div>
                  ))}
              </div>
              );
            })()}
          </>
        )}
      </div>
    </div>
  , document.body);
}
