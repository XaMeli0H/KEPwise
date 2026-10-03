"use client";

// Лист «Использование машин»: на телефоне — день = список машин с кнопками
// E/W/S/«авто», на широком экране — сетка месяца с закреплённой колонкой
// госномера и прокруткой вбок; тап по ячейке — меню отметки. Отметка
// применяется сразу (applyMark), без перезагрузки страницы и KEPgeo (решение 8);
// отказ сервера возвращает прежнее значение и называет причину.
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { formatNumber, intlLocale } from "@/lib/i18n/datetime";
import { HOLIDAY_LABEL_KEY } from "@/lib/scheduling/holidays";
import { setVehicleDayMark } from "@/lib/actions/fleet-usage";
import { usageEmptyNote, usageNotes } from "@/lib/fleet-usage/sheet";
import { addDays } from "@/lib/tourenplanung/week";
import { applyMark, USAGE_CODES, type CellSource, type UsageCell, type UsageCode, type UsageGrid } from "@/lib/fleet-usage/grid";
// Только тип: модуль серверный, в браузер не уезжает.
import type { UsageData } from "@/lib/fleet-usage/load-server";

const CODE_CLASS: Record<UsageCode, string> = {
  E: "bg-success/20 text-success",
  W: "bg-warning/25 text-warning",
  S: "bg-muted text-muted-foreground",
};

const SOURCE_KEY: Record<CellSource, string> = {
  manual: "fuSrcManual",
  kepgeo: "fuSrcKepgeo",
  status: "fuSrcStatus",
  plan: "fuSrcPlan",
  default: "fuSrcDefault",
};

const ddmm = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}`;

export function UsageBoard({
  data,
  monthLabel,
  canEdit,
  subscriptionReadOnly,
}: {
  data: UsageData;
  monthLabel: string;
  canEdit: boolean;
  /** Подписка в режиме «только чтение» — причина не в правах, а в оплате. */
  subscriptionReadOnly: boolean;
}) {
  const { t, tf, tError, locale } = useI18n();
  const [grid, setGrid] = useState<UsageGrid>(data.grid);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ vehicleId: string; day: string; x: number; y: number } | null>(null);
  const workDays = useMemo(() => data.calendar.filter((d) => d.kind === "work").map((d) => d.day), [data.calendar]);
  // «Сегодня» — из сервера (пояс фирмы): часы браузера дали бы другой день на
  // сервере и в браузере около полуночи — и расхождение гидратации.
  const initialDay = useMemo(() => {
    const today = data.today;
    if (workDays.includes(today)) return today;
    const past = workDays.filter((d) => d <= data.today);
    return past.at(-1) ?? workDays[0] ?? null;
  }, [workDays, data.today]);
  const [day, setDay] = useState<string | null>(initialDay);

  const weekdayFmt = useMemo(
    () => new Intl.DateTimeFormat(intlLocale(locale), { weekday: "short", timeZone: "UTC" }),
    [locale],
  );
  const wd = (d: string) => weekdayFmt.format(new Date(`${d}T00:00:00Z`)).replace(/\.$/, "");
  const share = (n: number) => formatNumber(n, locale, 2);

  const mark = async (vehicleId: string, d: string, code: UsageCode | null) => {
    setMenu(null);
    setError(null);
    const before = grid.rows.find((r) => r.vehicle.id === vehicleId)?.cells.find((c) => c.day === d);
    if (!before || !before.editable || before.manual === code) return;
    setGrid((g) => applyMark(g, vehicleId, d, code, data.today));
    try {
      await setVehicleDayMark({ vehicleId, day: d, code });
    } catch (e) {
      setGrid((g) => applyMark(g, vehicleId, d, before.manual, data.today));
      setError(tError(errorCode(e)));
    }
  };

  const say = (n: { key: string; params?: Record<string, string> }) => (n.params ? tf(n.key, n.params) : t(n.key));
  const notes = usageNotes({
    ...data,
    anyPlanE: grid.anyPlanE,
    anyFromCreated: grid.anyFromCreated,
    todayInMonth: workDays.includes(data.today),
    empty: !grid.rows.length,
  }).map(say);
  const lastEditable = addDays(data.today, 31);

  // Текущий месяц: доли — до вчера включительно («Stand <вчера>», решение владельца 03.10).
  const stand = data.standDay ? tf("fuStand", { date: `${ddmm(data.standDay)}.${data.standDay.slice(0, 4)}` }) : null;

  if (!grid.rows.length) {
    const empty = usageEmptyNote(data.hiddenFromCreated);
    return (
      <div className="rounded-2xl bg-card p-6 text-center shadow-sm">
        <p className="font-medium">{say(empty)}</p>
        {empty.key === "fuEmpty" && <p className="mt-1 text-sm text-muted-foreground">{t("fuEmptyHint")}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm font-medium">
        {tf("fuWorkdays", { month: monthLabel, n: data.workdays })}
        {stand ? <span className="ml-2 text-muted-foreground">· {stand}</span> : null}
      </p>
      {!canEdit && <p className="text-xs text-muted-foreground">{t(subscriptionReadOnly ? "billingReadOnlyBanner" : "fuReadOnly")}</p>}
      {error && (
        <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}

      {/* Телефон: один день — список машин. */}
      <div className="space-y-2 md:hidden">
        {day && (
          <div className="flex items-center justify-between gap-2 rounded-xl bg-card p-1 shadow-sm">
            <DayStep dir={-1} days={workDays} day={day} onChange={setDay} label={t("statsPrevDay")} />
            <span className="text-sm font-semibold">
              {wd(day)} {ddmm(day)}
              {day === data.today ? <span className="ml-1 font-normal text-muted-foreground">· {t("fuTodayProvisional")}</span> : null}
            </span>
            <DayStep dir={1} days={workDays} day={day} onChange={setDay} label={t("statsNextDay")} />
          </div>
        )}
        <ul className="divide-y divide-border rounded-xl bg-card shadow-sm">
          {grid.rows.map((r) => {
            const c = day ? r.cells.find((x) => x.day === day) : undefined;
            return (
              <li key={r.vehicle.id} className="flex items-center justify-between gap-2 px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate font-medium">{r.vehicle.plate || `#${r.vehicle.fleetNumber}`}</p>
                  <p className="text-xs text-muted-foreground">
                    {c?.editable
                      ? c.source
                        ? t(SOURCE_KEY[c.source])
                        : "—"
                      : day && day > lastEditable
                        ? t("errUsageDayTooFar")
                        : t("fuNotInFleet")}
                  </p>
                </div>
                {c?.editable && day ? (
                  <div className="flex shrink-0 gap-1">
                    {USAGE_CODES.map((code) => (
                      <button
                        key={code}
                        type="button"
                        disabled={!canEdit}
                        aria-pressed={c.code === code}
                        onClick={() => mark(r.vehicle.id, day, code)}
                        className={`min-h-11 min-w-11 rounded-lg text-sm font-semibold ${
                          c.code === code ? `${CODE_CLASS[code]} ring-1 ring-current` : "bg-muted/40 text-muted-foreground"
                        } ${c.manual === code ? "underline underline-offset-4" : ""} ${
                          c.code === code && day === data.today ? "border border-dashed border-current opacity-70" : ""
                        }`}
                      >
                        {code}
                      </button>
                    ))}
                    {canEdit && (
                      <button
                        type="button"
                        disabled={c.manual === null}
                        onClick={() => mark(r.vehicle.id, day, null)}
                        className="min-h-11 rounded-lg px-2 text-xs text-muted-foreground hover:bg-muted disabled:opacity-40"
                      >
                        {t("fuAuto")}
                      </button>
                    )}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>

      {/* Широкий экран: сетка месяца. */}
      <div className="hidden overflow-x-auto rounded-xl bg-card shadow-sm md:block" onScroll={() => setMenu(null)}>
        <table className="border-collapse text-xs">
          <thead>
            <tr className="border-b border-border">
              <th className="sticky left-0 z-10 bg-[var(--card)] px-2 py-1 text-left font-semibold">{t("plateNumber")}</th>
              {data.calendar.map((d) => (
                <th
                  key={d.day}
                  title={d.kind === "F" && d.holiday ? t(HOLIDAY_LABEL_KEY[d.holiday]) : d.kind === "B" ? t("fuColBTitle") : undefined}
                  className={`min-w-8 px-0.5 py-1 text-center font-medium ${d.kind !== "work" ? "text-muted-foreground" : ""} ${d.day === data.today ? "text-accent" : ""}`}
                >
                  <span className="block">{d.kind === "work" ? wd(d.day) : d.kind}</span>
                  <span className="block">{d.day.slice(8, 10)}</span>
                </th>
              ))}
              {USAGE_CODES.map((c) => (
                <th key={c} className="px-2 py-1 text-right font-semibold">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grid.rows.map((r) => (
              <tr key={r.vehicle.id} className="border-b border-border/60">
                <th scope="row" className="sticky left-0 z-10 whitespace-nowrap bg-[var(--card)] px-2 py-1 text-left font-medium">
                  {r.vehicle.plate || `#${r.vehicle.fleetNumber}`}
                </th>
                {r.cells.map((c) => (
                  <td key={c.day} className="p-0.5 text-center">
                    <GridCell
                      cell={c}
                      provisional={c.day === data.today}
                      canEdit={canEdit}
                      open={menu?.vehicleId === r.vehicle.id && menu.day === c.day}
                      onToggle={(rect) =>
                        setMenu((m) =>
                          m?.vehicleId === r.vehicle.id && m.day === c.day
                            ? null
                            : { vehicleId: r.vehicle.id, day: c.day, x: rect.left + rect.width / 2, y: rect.bottom },
                        )
                      }
                      sourceLabel={
                        (c.source ? t(SOURCE_KEY[c.source]) : "") + (c.day === data.today ? ` · ${t("fuTodayProvisional")}` : "")
                      }
                    />
                  </td>
                ))}
                {USAGE_CODES.map((k) => (
                  <td key={k} className="px-2 py-1 text-right tabular-nums">
                    {r.counted ? share(r.shares[k]) : "—"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-semibold">
              <th scope="row" className="sticky left-0 z-10 bg-[var(--card)] px-2 py-1 text-left">
                {t("fuEPerDay")}
              </th>
              {grid.eByDay.map((n, i) => (
                <td
                  key={data.calendar[i].day}
                  className={`px-0.5 py-1 text-center tabular-nums ${data.calendar[i].day === data.today ? "opacity-60" : ""}`}
                >
                  {data.calendar[i].kind === "work" ? n : ""}
                </td>
              ))}
              {USAGE_CODES.map((k) => (
                <td key={k} className="px-2 py-1 text-right tabular-nums">
                  {grid.counted ? share(grid.totals[k]) : "—"}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>

      {menu && (
        <CellMenu
          x={menu.x}
          y={menu.y}
          manual={grid.rows.find((r) => r.vehicle.id === menu.vehicleId)?.cells.find((c) => c.day === menu.day)?.manual ?? null}
          autoLabel={t("fuAuto")}
          onPick={(code) => mark(menu.vehicleId, menu.day, code)}
          onClose={() => setMenu(null)}
        />
      )}

      {notes.length > 0 && (
        <ul className="space-y-1 text-xs text-muted-foreground">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function DayStep({
  dir,
  days,
  day,
  onChange,
  label,
}: {
  dir: -1 | 1;
  days: string[];
  day: string;
  onChange: (d: string) => void;
  label: string;
}) {
  const i = days.indexOf(day);
  const target = days[i + dir];
  return (
    <button
      type="button"
      aria-label={label}
      disabled={!target}
      onClick={() => target && onChange(target)}
      className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-lg hover:bg-muted disabled:opacity-30"
    >
      {dir < 0 ? "‹" : "›"}
    </button>
  );
}

function GridCell({
  cell,
  provisional,
  canEdit,
  open,
  onToggle,
  sourceLabel,
}: {
  cell: UsageCell;
  /** Сегодня: день ещё идёт, в доли не входит — пунктир и приглушённо («heute — vorläufig»). */
  provisional: boolean;
  canEdit: boolean;
  open: boolean;
  onToggle: (rect: DOMRect) => void;
  sourceLabel: string;
}) {
  if (!cell.editable) return <span className="block h-7" />;
  const body = (
    <span
      className={`flex h-7 min-w-7 items-center justify-center rounded font-semibold ${cell.code ? CODE_CLASS[cell.code] : ""} ${
        cell.manual ? "ring-1 ring-current" : ""
      } ${provisional ? "border border-dashed border-current opacity-60" : ""}`}
    >
      {cell.code ?? ""}
      {cell.source === "plan" ? "*" : ""}
    </span>
  );
  if (!canEdit) return <span title={sourceLabel}>{body}</span>;
  return (
    <button
      type="button"
      title={sourceLabel}
      onClick={(e) => onToggle(e.currentTarget.getBoundingClientRect())}
      className="block w-full"
      aria-haspopup="menu"
      aria-expanded={open}
    >
      {body}
    </button>
  );
}

/**
 * Меню отметки — порталом в body: внутри сетки его обрезала бы прокрутка вбок
 * (overflow-x-auto режет и по вертикали), а стеклянная карточка с backdrop-filter
 * стала бы опорой для position: fixed.
 */
function CellMenu({
  x,
  y,
  manual,
  autoLabel,
  onPick,
  onClose,
}: {
  x: number;
  y: number;
  manual: UsageCode | null;
  autoLabel: string;
  onPick: (code: UsageCode | null) => void;
  onClose: () => void;
}) {
  const width = 200;
  const left = Math.max(8, Math.min(x - width / 2, window.innerWidth - width - 8));
  const top = Math.min(y + 4, window.innerHeight - 56);
  return createPortal(
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} aria-hidden="true" />
      <div
        role="menu"
        style={{ left, top, width }}
        className="fixed z-50 flex justify-between gap-1 rounded-lg border border-border bg-[var(--card)] p-1 shadow-lg"
      >
        {USAGE_CODES.map((code) => (
          <button
            key={code}
            type="button"
            role="menuitem"
            onClick={() => onPick(code)}
            className={`min-h-10 min-w-10 rounded font-semibold ${CODE_CLASS[code]} ${manual === code ? "ring-1 ring-current" : ""}`}
          >
            {code}
          </button>
        ))}
        <button
          type="button"
          role="menuitem"
          disabled={manual === null}
          onClick={() => onPick(null)}
          className="min-h-10 rounded px-2 text-xs text-muted-foreground hover:bg-muted disabled:opacity-40"
        >
          {autoLabel}
        </button>
      </div>
    </>,
    document.body,
  );
}
