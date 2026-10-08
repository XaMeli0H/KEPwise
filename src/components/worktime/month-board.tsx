"use client";

// Таблица месяца «Рабочего времени» на ПК (спек § 8): сотрудники × все дни месяца,
// закреплённая колонка имени, справа Часы · Брутто · Минимум · Вердикт и первое замечание.
// Брутто (спек § 3.9) — необязательно: правится в ячейке (Enter / Tab — запись и следующий
// сотрудник), столбец из Excel вставляется вниз по строкам таблицы после подтверждения.
// По образцу листа «Использование машин» (usage-board.tsx).
//
// Клетка — часы (h:mm) или код буквой; `X` — «·» (маска провайдера). Дни шаблона,
// пока не подтверждены, бледнее; исправленный после первой записи день помечен
// точкой. Клик по клетке у того, кто может править, открывает редактор дня во
// всплывающем окне (DayEditorPopover); сама клетка остаётся ссылкой на страницу
// сотрудника на этом дне (`/worktime/<id>?month=…#d-<дата>`) — для просмотра,
// новой вкладки и без JS. Клик по имени — страница сотрудника.
import Link from "next/link";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSettledRefresh } from "@/components/ui/use-settled-refresh";
import { saveEmployeeMonth } from "@/lib/actions/worktime";
import { useI18n } from "@/lib/i18n/context";
import { intlLocale } from "@/lib/i18n/datetime";
import { HOLIDAY_LABEL_KEY } from "@/lib/scheduling/holidays";
import {
  TONE_CLASS,
  boardColumns,
  cellView,
  employeeHref,
  exportDeltaMinutes,
  filterRows,
  minimumCents,
  minimumPartial,
  verdictSay,
  visibleFindings,
  type BoardColumn,
  type WorktimeFilter,
} from "@/lib/worktime/board";
import { CHUNK_ROWS, INITIAL_CHUNKS, ROW_ESTIMATE_PX, chunkKey, chunkRows, placeholderHeight } from "@/lib/worktime/chunks";
import { formatCents, shortDay } from "@/lib/worktime/finding-text";
import { grossInputText, parseGrossInput, spreadGross, type SpreadResult } from "@/lib/worktime/gross-column";
import { formatMinutes } from "@/lib/worktime/parse";
import { createSerialSave } from "@/lib/worktime/serial-save";
import type { EmployeeRowView, WorktimeMonthView } from "@/lib/worktime/view";
import { DayEditorPopover } from "./day-editor-popover";
import { FindingsText } from "./findings-text";
import { GrossPasteConfirm } from "./gross-paste-confirm";
import { useChunkVisibility } from "./use-chunk-visibility";
import { useWorktimeWrite, type WriteResult } from "./use-worktime-write";

// Итоги строки закреплены справа: на ПК с меню (1440) дни месяца в ширину не
// помещаются, а часы и вердикт — то, ради чего таблицу открывают.
const SUMMARY_CELL = "sticky right-0 z-10 border-l border-border bg-[var(--card)] px-2 py-1 text-left";
const SUMMARY_GRID = "grid w-[26rem] grid-cols-[3.25rem_5.5rem_5.25rem_1fr] items-start gap-2";

type SaveGross = (employeeId: string, cents: number | null, returnFocus: Element | null) => Promise<WriteResult<void>>;

/** Подача ячейки брутто: набранный текст, его сумма и куда вернуть фокус после окна причины. */
interface GrossSubmit {
  text: string;
  value: number | null;
  focus: Element | null;
}

/** Поле брутто строки на доске (data-gross-id) — чтобы Enter / Tab нашли соседа. */
function grossInput(employeeId: string): HTMLInputElement | null {
  return document.querySelector<HTMLInputElement>(`input[data-gross-id="${CSS.escape(employeeId)}"]`);
}

const SHADE: Record<BoardColumn["kind"], string> = {
  work: "",
  off: "bg-muted/50",
  holiday: "bg-muted/50",
};

export function MonthBoard({
  view,
  canEdit,
  canHr = false,
  subscriptionReadOnly,
  filter = "all",
}: {
  view: WorktimeMonthView;
  /** Право «изменять» и запись открыта: пустые клетки тоже ведут к вводу. */
  canEdit: boolean;
  /** Право `hr` — подсказка редактора дня у дня «aus KEPwise». */
  canHr?: boolean;
  /** Подписка в режиме «только чтение» — причина не в правах, а в оплате. */
  subscriptionReadOnly: boolean;
  filter?: WorktimeFilter;
}) {
  const { t, locale } = useI18n();
  const columns = useMemo(() => boardColumns(view.month, view.calendar), [view.month, view.calendar]);
  const rows = useMemo(() => filterRows(view, filter), [view, filter]);
  const chunks = useMemo(() => chunkRows(rows, CHUNK_ROWS), [rows]);
  // Последние замеры высот кусков — заглушка куска, вернувшегося после смены
  // фильтра, сразу нужного роста. Изменяемая карта, перерисовок не вызывает.
  const [heights] = useState(() => new Map<string, number>());
  const weekdayFmt = useMemo(
    () => new Intl.DateTimeFormat(intlLocale(locale), { weekday: "short", timeZone: "UTC" }),
    [locale],
  );
  const wd = (d: string) => weekdayFmt.format(new Date(`${d}T00:00:00Z`)).replace(/\.$/, "");
  const columnTitle = (c: BoardColumn) =>
    c.kind === "holiday" && c.holiday ? t(HOLIDAY_LABEL_KEY[c.holiday]) : undefined;
  const [editing, setEditing] = useState<{ row: EmployeeRowView; column: BoardColumn } | null>(null);
  const openEditor = useCallback((row: EmployeeRowView, column: BoardColumn) => setEditing({ row, column }), []);
  // Свежая строка после перечитывания таблицы — редактор видит записанное.
  const editingRow = editing ? (rows.find((r) => r.employeeId === editing.row.employeeId) ?? editing.row) : null;

  // Брутто: запись ячейки и вставка столбца — с причиной у выгруженного месяца.
  const needsReason = view.exportedAt !== null || view.changedAfterExport;
  const { run, dialog } = useWorktimeWrite(needsReason);
  const { refresh } = useSettledRefresh();
  const month = view.month;
  const rowIds = useMemo(() => rows.map((r) => r.employeeId), [rows]);
  const names = useMemo(() => new Map(rows.map((r) => [r.employeeId, r.name])), [rows]);
  const [paste, setPaste] = useState<SpreadResult | null>(null);
  const saveGross = useCallback<SaveGross>(
    async (employeeId, cents, returnFocus) => {
      const res = await run((reason) => saveEmployeeMonth(employeeId, month, { grossCents: cents }, reason), { returnFocus });
      if (res.ok) refresh();
      return res;
    },
    [run, month, refresh],
  );
  // Следующая (step 1) или предыдущая (−1) строка таблицы в её текущем порядке. false —
  // соседа нет (край таблицы или его кусок не построен): пусть клавиша делает своё.
  const moveGross = useCallback(
    (employeeId: string, step: 1 | -1) => {
      const at = rowIds.indexOf(employeeId);
      const next = at < 0 ? undefined : rowIds[at + step];
      const el = next ? grossInput(next) : null;
      if (!el) return false;
      el.focus();
      el.select();
      return true;
    },
    [rowIds],
  );
  const pasteColumn = useCallback(
    (employeeId: string, text: string) => setPaste(spreadGross(text, rowIds, Math.max(0, rowIds.indexOf(employeeId)))),
    [rowIds],
  );

  if (!rows.length) return null;

  return (
    <div className="hidden space-y-2 lg:block">
      {!canEdit && (
        <p className="text-xs text-muted-foreground">{t(subscriptionReadOnly ? "billingReadOnlyBanner" : "wtReadOnly")}</p>
      )}
      <div className="overflow-x-auto rounded-xl bg-card shadow-sm">
        <table className="border-collapse text-xs">
          <thead>
            <tr className="border-b border-border">
              {/* Ширина колонки имени задана здесь, в шапке: строки строятся кусками, и без
                  неё колонка росла бы от самого длинного имени в построенных кусках —
                  таблица дёргалась бы вбок при прокрутке. */}
              <th className="sticky left-0 z-10 w-40 min-w-40 bg-[var(--card)] px-2 py-1 text-left font-semibold">
                {t("wtColEmployee")}
              </th>
              {columns.map((c) => (
                <th
                  key={c.day}
                  title={columnTitle(c)}
                  className={`min-w-8 px-0 py-1 text-center font-medium ${SHADE[c.kind]} ${
                    c.kind !== "work" ? "text-muted-foreground" : ""
                  }`}
                >
                  <span className="block">{c.kind === "holiday" ? "F" : wd(c.day)}</span>
                  <span className="block tabular-nums">{c.day.slice(8, 10)}</span>
                </th>
              ))}
              <th className={`${SUMMARY_CELL} font-semibold`}>
                <div className={SUMMARY_GRID}>
                  <span className="text-right">{t("wtColHours")}</span>
                  <span className="text-right">{t("wtColGross")}</span>
                  <span className="text-right">{t("wtColMinimum")}</span>
                  <span>{t("wtColVerdict")}</span>
                </div>
              </th>
            </tr>
          </thead>
          {chunks.map((chunk, i) => {
            const key = chunkKey(chunk[0]?.employeeId, chunk.length);
            return (
              <BoardChunk
                key={key}
                cacheKey={key}
                initiallyVisible={i < INITIAL_CHUNKS}
                heights={heights}
                rows={chunk}
                columns={columns}
                month={view.month}
                masked={view.masked}
                canEdit={canEdit}
                onOpen={openEditor}
                onSaveGross={saveGross}
                onMoveGross={moveGross}
                onPasteGross={pasteColumn}
              />
            );
          })}
        </table>
      </div>
      {editing && editingRow && (
        <DayEditorPopover
          row={editingRow}
          date={editing.column.day}
          month={view.month}
          label={`${wd(editing.column.day)} ${shortDay(editing.column.day)}`}
          off={editing.column.kind !== "work"}
          holiday={columnTitle(editing.column)}
          needsReason={needsReason}
          canHr={canHr}
          onClose={() => setEditing(null)}
        />
      )}
      {paste && (
        <GrossPasteConfirm
          month={month}
          spread={paste}
          names={names}
          write={run}
          onWritten={refresh}
          onClose={() => setPaste(null)}
        />
      )}
      {dialog}
    </div>
  );
}

// Кусок строк таблицы (см. src/lib/worktime/chunks.ts): рядом с экраном — строки
// целиком, вдали — одна пустая строка той же высоты. Свой <tbody> — чтобы было
// за чем следить наблюдателю. Редактор дня живёт в MonthBoard и ищет строку по
// полному списку, поэтому спрятанный кусок ему не мешает.
const BoardChunk = memo(function BoardChunk({
  cacheKey,
  initiallyVisible,
  heights,
  rows,
  columns,
  month,
  masked,
  canEdit,
  onOpen,
  onSaveGross,
  onMoveGross,
  onPasteGross,
}: {
  cacheKey: string;
  /** Первые куски строятся сразу — одинаково на сервере и при первом рендере клиента. */
  initiallyVisible: boolean;
  heights: Map<string, number>;
  rows: EmployeeRowView[];
  columns: BoardColumn[];
  month: string;
  masked: boolean;
  canEdit: boolean;
  onOpen: (row: EmployeeRowView, column: BoardColumn) => void;
  onSaveGross: SaveGross;
  onMoveGross: (employeeId: string, step: 1 | -1) => boolean;
  onPasteGross: (employeeId: string, text: string) => void;
}) {
  const { t, tf, locale } = useI18n();
  const ref = useRef<HTMLTableSectionElement>(null);
  const [measured, setMeasured] = useState(() => heights.get(cacheKey));
  const onMeasure = useCallback(
    (h: number) => {
      heights.set(cacheKey, h);
      setMeasured(h);
    },
    [heights, cacheKey],
  );
  const visible = useChunkVisibility(ref, initiallyVisible, onMeasure);

  if (!visible) {
    return (
      <tbody ref={ref} aria-hidden="true">
        <tr>
          <td colSpan={columns.length + 2} style={{ height: placeholderHeight(measured, rows.length, ROW_ESTIMATE_PX) }} />
        </tr>
      </tbody>
    );
  }
  return (
    <tbody ref={ref}>
      {rows.map((r) => {
        const delta = r.exportDelta ? exportDeltaMinutes(r.exportDelta, masked) : null;
        return (
          <tr key={r.employeeId} className="border-b border-border/60 align-top">
            <th scope="row" className="sticky left-0 z-10 max-w-40 bg-[var(--card)] px-2 py-1 text-left font-medium">
              <Link
                href={employeeHref(r.employeeId, month)}
                prefetch={false}
                className="block truncate hover:underline"
                title={r.name}
              >
                {r.name}
              </Link>
              {r.code ? <span className="block text-[11px] font-normal text-muted-foreground">{r.code}</span> : null}
              {delta ? (
                <span className="block whitespace-nowrap text-[11px] font-normal text-warning">
                  {tf("wtExportDelta", {
                    before: formatMinutes(delta.before),
                    after: formatMinutes(delta.after),
                  })}
                </span>
              ) : null}
            </th>
            {columns.map((c) => (
              <td key={c.day} className={`relative h-8 min-w-8 p-0 text-center ${SHADE[c.kind]}`}>
                <DayCell
                  row={r}
                  day={c.day}
                  month={month}
                  canEdit={canEdit}
                  onOpen={() => onOpen(r, c)}
                  ariaBase={tf("wtCellAria", { name: r.name, date: shortDay(c.day) })}
                  editedLabel={t("wtEdited")}
                  templateLabel={t("wtUnconfirmed")}
                  maskedLabel={t("wtVerdictMasked")}
                />
              </td>
            ))}
            <td className={SUMMARY_CELL}>
              <div className={SUMMARY_GRID}>
                <span className="text-right font-semibold tabular-nums">
                  {r.status === "no_records" ? "—" : formatMinutes(r.workedMinutes)}
                </span>
                <GrossCell
                  row={r}
                  masked={masked}
                  editable={canEdit}
                  onSave={onSaveGross}
                  onMove={onMoveGross}
                  onPasteColumn={onPasteGross}
                />
                {r.status !== "no_records" && minimumPartial(r) ? (
                  <span className="whitespace-nowrap text-right tabular-nums" title={t("wtMinimumPartial")}>
                    ≥ {formatCents(minimumCents(r.money), locale)}
                  </span>
                ) : (
                  <span className="whitespace-nowrap text-right tabular-nums">
                    {r.status === "no_records" ? "—" : formatCents(minimumCents(r.money), locale)}
                  </span>
                )}
                <RowVerdict row={r} />
              </div>
            </td>
          </tr>
        );
      })}
    </tbody>
  );
});

function DayCell({
  row,
  day,
  month,
  canEdit,
  onOpen,
  ariaBase,
  editedLabel,
  templateLabel,
  maskedLabel,
}: {
  row: EmployeeRowView;
  day: string;
  month: string;
  canEdit: boolean;
  /** Открыть редактор дня (только у того, кто может править). */
  onOpen: () => void;
  /** «Имя, 05.10. — открыть день»: 100 × 31 ссылок без подписи для чтеца экрана — шум. */
  ariaBase: string;
  editedLabel: string;
  templateLabel: string;
  maskedLabel: string;
}) {
  const cell = cellView(row.days[day]);
  // Пустой день без права ввода — смотреть нечего, ссылки нет.
  if (!cell && !canEdit) return <span className="block h-8" />;
  const title = cell
    ? [cell.code, cell.masked ? maskedLabel : null, cell.unconfirmed ? templateLabel : null, cell.edited ? editedLabel : null]
        .filter(Boolean)
        .join(" · ") || undefined
    : undefined;
  return (
    <Link
      href={employeeHref(row.employeeId, month, day)}
      prefetch={false}
      onClick={(e) => {
        // Обычный клик — редактор во всплывающем окне; Ctrl/⌘/Shift и средняя кнопка —
        // ссылка как есть (новая вкладка на странице сотрудника).
        if (!canEdit || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        onOpen();
      }}
      title={title}
      aria-label={cell?.text ? `${ariaBase}: ${[cell.text, title].filter(Boolean).join(", ")}` : ariaBase}
      className="absolute inset-0 flex items-start justify-center rounded px-px py-0.5 text-[11px] tabular-nums hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
    >
      <span
        className={`flex h-7 w-full items-center justify-center rounded ${
          cell?.unconfirmed ? "border border-dashed border-current opacity-50" : ""
        } ${cell?.masked ? "text-muted-foreground" : ""}`}
      >
        {cell?.text ?? ""}
        {cell?.code ? <span className="ml-px text-[9px] font-semibold leading-none">{cell.code}</span> : null}
      </span>
      {cell?.edited ? (
        <span className="absolute right-0 top-0 size-1.5 rounded-full bg-accent" aria-label={editedLabel} role="img" />
      ) : null}
    </Link>
  );
}

/**
 * Брутто строки (§ 3.9). Пусто — «—» без цвета: брутто необязательно и ни о чём не просит.
 * Запись — при уходе из ячейки (Enter / Tab ведут к соседней строке, она и уводит фокус);
 * Escape — вернуть как было. Вставка нескольких строк — столбец вниз по таблице.
 */
function GrossCell({
  row,
  masked,
  editable,
  onSave,
  onMove,
  onPasteColumn,
}: {
  row: EmployeeRowView;
  masked: boolean;
  editable: boolean;
  onSave: SaveGross;
  onMove: (employeeId: string, step: 1 | -1) => boolean;
  onPasteColumn: (employeeId: string, text: string) => void;
}) {
  const { t, tf, tError, locale } = useI18n();
  /** Текст в поле, пока человек правит; null — показывается сохранённое. */
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Записано, а таблица ещё не перечитана: показываем записанное, пока не придёт новое. */
  const [saved, setSaved] = useState<{ value: number | null; base: number | null } | null>(null);
  const current = saved && saved.base === row.grossCents ? saved.value : row.grossCents;
  // Записи идут по одной (createSerialSave): набранное, пока первая запись ещё идёт, не
  // теряется — сохраняется сразу после неё. Очередь живёт дольше одного рендера, поэтому
  // «что сейчас в ячейке» и сама запись берутся из ref, а не из замыкания рендера.
  const currentRef = useRef(current);
  const baseRef = useRef(row.grossCents);
  const saveRef = useRef<(g: GrossSubmit) => Promise<boolean>>(async () => false);
  const submitRef = useRef<((g: GrossSubmit) => Promise<void>) | null>(null);
  useEffect(() => {
    currentRef.current = current;
    baseRef.current = row.grossCents;
    saveRef.current = async ({ text, value, focus }) => {
      // Пока шла запись, в ячейку могли вернуться и набрать другое — его не трогаем.
      const settle = () => {
        setDraft((d) => (d === text ? null : d));
        setError(null);
      };
      if (value === currentRef.current) {
        settle();
        return true;
      }
      const base = baseRef.current;
      const res = await onSave(row.employeeId, value, focus);
      if (res.ok) {
        currentRef.current = value;
        setSaved({ value, base });
        settle();
        return true;
      }
      if ("error" in res) setError(tError(res.error));
      // Отказались назвать причину — набранное остаётся, повторная попытка спросит снова.
      else setError(t("wtRowNeedsReason"));
      return false;
    };
  });

  // Провайдеру брутто не видно и править его нельзя.
  if (masked) return <span className="block text-right text-muted-foreground">{t("wtGrossHidden")}</span>;
  const shown = current === null ? "—" : formatCents(current, locale);
  if (!editable) return <span className="block whitespace-nowrap text-right tabular-nums">{shown}</span>;

  const commit = (returnFocus: Element | null) => {
    if (draft === null) return;
    const parsed = parseGrossInput(draft);
    if (parsed === undefined) {
      setError(t("wtPayBadAmount"));
      return;
    }
    submitRef.current ??= createSerialSave<GrossSubmit>((g) => saveRef.current(g));
    void submitRef.current({ text: draft, value: parsed, focus: returnFocus });
  };

  return (
    <span className="block min-w-0">
      <input
        type="text"
        inputMode="decimal"
        data-gross-id={row.employeeId}
        value={draft ?? (current === null ? "" : shown)}
        placeholder="—"
        aria-label={tf("wtGrossCellAria", { name: row.name })}
        aria-invalid={error ? true : undefined}
        title={error ?? undefined}
        onFocus={(e) => {
          const el = e.currentTarget;
          if (draft === null) setDraft(grossInputText(current));
          requestAnimationFrame(() => el.select());
        }}
        onChange={(e) => {
          setDraft(e.target.value);
          setError(null);
        }}
        onBlur={(e) => commit(e.relatedTarget)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            const el = e.currentTarget;
            setDraft(grossInputText(current));
            setError(null);
            requestAnimationFrame(() => el.select());
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (!onMove(row.employeeId, 1)) e.currentTarget.blur();
          } else if (e.key === "Tab") {
            if (onMove(row.employeeId, e.shiftKey ? -1 : 1)) e.preventDefault();
          }
        }}
        onPaste={(e) => {
          const text = e.clipboardData.getData("text/plain");
          // Одно значение (Excel добавляет перевод строки в конце) — обычная вставка в поле.
          if (!/[\r\n]/.test(text.replace(/[\r\n]+$/, ""))) return;
          e.preventDefault();
          setDraft(null);
          setError(null);
          onPasteColumn(row.employeeId, text);
        }}
        className={`h-7 w-full rounded border bg-transparent px-1 text-right text-xs tabular-nums outline-none placeholder:text-muted-foreground hover:border-border focus:border-accent ${
          error ? "border-danger" : "border-transparent"
        }`}
      />
      {error ? <span className="block text-[10px] leading-tight text-danger">{error}</span> : null}
    </span>
  );
}

function RowVerdict({ row }: { row: EmployeeRowView }) {
  const { t, tf, locale } = useI18n();
  if (row.status === "no_records") return <span className="text-muted-foreground">{t("wtStatusNoRecords")}</span>;
  const verdict = verdictSay(row.money, locale);
  const text = verdict.params ? tf(verdict.key, verdict.params) : t(verdict.key);
  // M-MILO повторяет вердикт — в колонке остаётся первое ДРУГОЕ замечание.
  const findings = visibleFindings(row).filter((f) => f.code !== "M-MILO");
  return (
    <div className="min-w-0 space-y-0.5">
      {row.status === "unconfirmed" && <p className="font-medium text-warning">{t("wtUnconfirmed")}</p>}
      <p className={`line-clamp-2 leading-snug ${TONE_CLASS[verdict.tone]}`} title={text}>
        {text}
      </p>
      <FindingsText findings={findings} locale={locale} limit={1} compact />
    </div>
  );
}
