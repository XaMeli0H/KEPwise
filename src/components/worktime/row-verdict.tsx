"use client";

// Клетка вердикта таблицы месяца (решение владельца 08.10, вариант A): строка таблицы —
// одной высоты, поэтому вердикт — одной строкой с многоточием, а замечания — счётчиком
// «● N» (цвет по самому тяжёлому). Клик (Enter / Space) — маленькое окно у клетки: полный
// вердикт, все замечания строки и ссылка на страницу сотрудника. Esc и клик мимо
// закрывают; открыто всегда одно окно. Портал в body: клетка закреплена (sticky) внутри
// прокрутки таблицы, окно в ней обрезалось бы.
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/lib/i18n/context";
import {
  TONE_CLASS,
  boardFindings,
  employeeHref,
  findingsBadge,
  verdictSay,
  verdictHiddenOnBoard,
} from "@/lib/worktime/board";
import type { EmployeeRowView } from "@/lib/worktime/view";
import { FindingsText } from "./findings-text";

/** Закрыть окно, открытое в другой строке: одновременно открыто одно. */
let closeOpen: (() => void) | null = null;

const POPOVER_WIDTH = 320;
const GAP = 4;
const EDGE = 16;

export function RowVerdict({
  row,
  month,
}: {
  row: EmployeeRowView;
  month: string;
}) {
  const { t, tf, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popoverId = useId();
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    closeOpen?.();
    closeOpen = close;
    return () => {
      if (closeOpen === close) closeOpen = null;
    };
  }, [open, close]);

  if (row.status === "no_records")
    return (
      <span className="truncate text-muted-foreground">
        {t("wtStatusNoRecords")}
      </span>
    );

  const verdict = verdictSay(row.money, locale);
  const text = verdict.params
    ? tf(verdict.key, verdict.params)
    : t(verdict.key);
  const findings = boardFindings(row);
  const badge = findingsBadge(findings);
  const unconfirmed = row.status === "unconfirmed";
  const hideText = verdictHiddenOnBoard(row.money);
  const countLabel = badge ? tf("wtStatusFindings", { n: badge.n }) : null;
  const fullLabel = [
    unconfirmed ? t("wtUnconfirmed") : null,
    hideText ? null : text,
    countLabel,
  ]
    .filter(Boolean)
    .join(" · ");

  // Нечего показать и нечего открыть: клетка пустая, без кнопки.
  if (hideText && !badge && !unconfirmed) return null;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? popoverId : undefined}
        aria-label={fullLabel}
        title={fullLabel}
        className="flex h-7 w-full min-w-0 items-center gap-1.5 rounded px-1 text-left hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
      >
        {unconfirmed ? (
          <span
            aria-hidden="true"
            className="size-2.5 shrink-0 rounded-sm border border-dashed border-warning"
          />
        ) : null}
        <span className={`min-w-0 flex-1 truncate ${TONE_CLASS[verdict.tone]}`}>
          {hideText ? null : text}
        </span>
        {badge ? (
          <span
            aria-hidden="true"
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-1.5 text-[11px] font-semibold leading-4 tabular-nums"
          >
            <span className={TONE_CLASS[badge.tone]}>●</span>
            {badge.n}
          </span>
        ) : null}
      </button>
      {open ? (
        <VerdictPopover
          id={popoverId}
          anchor={buttonRef}
          title={row.name}
          onClose={close}
        >
          {unconfirmed ? (
            <p className="mb-1 text-xs font-medium text-warning">
              {t("wtUnconfirmed")}
            </p>
          ) : null}
          <p className={`mb-2 text-sm font-medium ${TONE_CLASS[verdict.tone]}`}>
            {text}
          </p>
          <FindingsText findings={findings} locale={locale} />
          <Link
            href={employeeHref(row.employeeId, month)}
            prefetch={false}
            className="mt-3 inline-block text-xs font-medium underline underline-offset-2"
          >
            {t("wtOpenEmployeeMonth")} →
          </Link>
        </VerdictPopover>
      ) : null}
    </>
  );
}

function VerdictPopover({
  id,
  anchor,
  title,
  onClose,
  children,
}: {
  id: string;
  anchor: RefObject<HTMLButtonElement | null>;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [pos, setPos] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);

  // Под кнопкой, правым краем к ней; не помещается снизу — над ней. Ширина — не шире экрана.
  // Прокрутка таблицы или страницы — окно едет за кнопкой.
  useLayoutEffect(() => {
    const place = () => {
      const a = anchor.current;
      const el = ref.current;
      if (!a || !el) return;
      const r = a.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      const width = Math.min(POPOVER_WIDTH, vw - EDGE * 2);
      const left = Math.max(EDGE, Math.min(r.right - width, vw - EDGE - width));
      const h = el.offsetHeight;
      const below = r.bottom + GAP;
      const top =
        below + h <= vh - EDGE || r.top - GAP - h < EDGE
          ? below
          : r.top - GAP - h;
      setPos({ top, left, width });
    };
    place();
    let frame = 0;
    const onMove = (e: Event) => {
      if (e.target instanceof Node && ref.current?.contains(e.target)) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    document.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  }, [anchor]);

  // Фокус — в окно, когда оно уже видно (скрытое visibility фокус не принимает).
  const placed = pos !== null;
  useEffect(() => {
    if (placed) ref.current?.focus({ preventScroll: true });
  }, [placed]);

  useEffect(() => {
    const inside = (target: EventTarget | null) =>
      target instanceof Node &&
      (ref.current?.contains(target) || anchor.current?.contains(target));
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      onClose();
      anchor.current?.focus();
    };
    const onDown = (e: PointerEvent) => {
      if (!inside(e.target)) onClose();
    };
    // Tab увёл фокус из окна — оно больше не нужно.
    const onFocus = (e: FocusEvent) => {
      if (!inside(e.target)) onClose();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("focusin", onFocus);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("focusin", onFocus);
    };
  }, [anchor, onClose]);

  return createPortal(
    <div
      ref={ref}
      id={id}
      role="dialog"
      aria-labelledby={titleId}
      tabIndex={-1}
      style={
        pos
          ? { top: pos.top, left: pos.left, width: pos.width }
          : { top: 0, left: 0, width: POPOVER_WIDTH, visibility: "hidden" }
      }
      className="fixed z-[70] max-h-[60dvh] overflow-y-auto rounded-xl border border-border bg-card p-3 text-left shadow-lg outline-none"
    >
      <h2 id={titleId} className="mb-1 truncate text-sm font-semibold">
        {title}
      </h2>
      {children}
    </div>,
    document.body,
  );
}
