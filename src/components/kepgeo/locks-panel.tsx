"use client";

// «Блокировки» — вкладка шторки KEPgeo на месте журнала (владелец 30.09):
// графики блокировки запуска всего парка разом. Отметил машины («Выбрать
// все», снял лишние) → задал окно блокировки и рабочие дни → дальше график
// работает сам. Машина без графика не блокируется никогда (решение владельца:
// отдельной отметки «никогда» нет). Исключение — «Разблокировать» в строке:
// сейчас откроется, в следующую ночь график запрёт снова.
//
// Правила (прогулка 30.09):
//  - время вводится ОКНОМ блокировки, провайдеру уходит рабочее время
//    (`lockToWork`); под формой — фраза-итог, как машина будет жить (п. 1);
//  - графики читаются одним запросом на парк, пишутся одной командой на
//    список — не по машине (лимиты 60 и 10 в минуту, п. 2 и 4);
//  - итог по каждой машине: непринятые остаются отмеченными для повтора (п. 3);
//  - перед «Сохранить» — сколько чужих графиков будет заменено (п. 5) и
//    сколько машин без графика начнут запираться; окно внутри дня названо
//    (рабочее время через полночь, QA 30.09); «Убрать» говорит, что разные
//    графики снимутся все;
//  - список — машины активной организации, как карта и лист (п. 6);
//  - задать — право «изменять» и пишущая подписка; убрать и разблокировать —
//    «изменять» и при read_only (уровень `undo`); просмотр — без отметок;
//    наблюдатель без режима поддержки графики не читает (запрос от имени фирмы).
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { unblockVehicle } from "@/lib/actions/kepgeo";
import { listSchedules, saveSchedules } from "@/lib/actions/kepgeo-events";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { isRepeatTooSoon, refusalKey, refusalTone, relayState, unblockVisible } from "@/lib/telematics/kepgeo-card";
import { lastCommandAt } from "@/lib/telematics/command-memory";
import { daysLabel, validateSchedule, WEEK_DAYS, weekdayLabels, type NightSchedule } from "@/lib/telematics/kepgeo-events";
import { distinctSchedulesCount, isDaytimeLock, lockToWork, replacedCount, startsLockingCount, workToLock, type LockWindow } from "@/lib/telematics/kepgeo-locks";
import type { MapPoint } from "@/lib/telematics/map";
import { AppIcon } from "@/components/ui/app-icon";

type Note = { tone: "ok" | "info" | "warn" | "err"; text: string } | null;

const DEFAULT_WINDOW: LockWindow = { lockFrom: "20:00", lockUntil: "06:00", workDays: [1, 2, 3, 4, 5] };

export function LocksPanel({
  points,
  timezone,
  canRead,
  canEdit,
  canClear,
  readOnly,
  onShowVehicle,
}: {
  /** Машины активной организации с трекером (точки карты). */
  points: readonly MapPoint[];
  timezone: string | null;
  /** Не наблюдатель без режима поддержки. */
  canRead: boolean;
  /** «Изменять» + пишущая подписка: задать график. */
  canEdit: boolean;
  /** «Изменять» без биллинга: убрать график, разблокировать. */
  canClear: boolean;
  readOnly: boolean;
  onShowVehicle: (externalId: string) => void;
}) {
  const { t, tf, tError, locale } = useI18n();
  const labels = useMemo(() => weekdayLabels(locale, timezone), [locale, timezone]);
  const [data, setData] = useState<{ schedules: Record<string, NightSchedule | null>; running: boolean } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [form, setForm] = useState<LockWindow | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const [rowNote, setRowNote] = useState<{ id: string; note: Note; confirm: boolean; repeat?: boolean } | null>(null);
  const [busy, start] = useTransition();
  const selectable = canEdit || canClear;

  const sorted = useMemo(() => [...points].sort((a, b) => a.plate.localeCompare(b.plate, locale)), [points, locale]);
  const plateOf = useMemo(() => new Map(points.map((p) => [p.externalId, p.plate])), [points]);

  const load = useCallback(() => {
    start(async () => {
      try {
        setData(await listSchedules());
        setLoadError(null);
      } catch (e) {
        setLoadError(tError(errorCode(e)));
      }
    });
  }, [tError]);
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !canRead) return;
    started.current = true;
    load();
  }, [load, canRead]);

  const ids = sorted.map((p) => p.externalId);
  const allOn = ids.length > 0 && ids.every((id) => selected.has(id));
  const toggle = (id: string) =>
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const pickedIds = ids.filter((id) => selected.has(id));

  const withSchedule = data ? ids.filter((id) => data.schedules[id]).length : 0;
  const target = form ? lockToWork(form) : null;
  const valid = target ? validateSchedule(target).ok : false;
  const replaced = data && target && valid ? replacedCount(pickedIds, data.schedules, target) : 0;
  // Машины без графика после «Сохранить» впервые начнут запираться (QA 30.09).
  const starting = data && target && valid ? startsLockingCount(pickedIds, data.schedules) : 0;
  // «Убрать» у выбранных с разными графиками снимает их все — сказать до нажатия.
  const distinct = data ? distinctSchedulesCount(pickedIds, data.schedules) : 0;

  const applyResults = (results: { vehicleId: string; ok: boolean }[], schedule: NightSchedule | null) => {
    const ok = results.filter((r) => r.ok).map((r) => r.vehicleId);
    const failed = results.filter((r) => !r.ok).map((r) => r.vehicleId);
    setData((cur) => {
      if (!cur) return cur;
      const next = { ...cur.schedules };
      for (const id of ok) next[id] = schedule;
      return { ...cur, schedules: next };
    });
    // Непринятые остаются отмеченными — «Повторить» тем же нажатием (п. 3).
    setSelected(new Set(failed));
    const parts = [ok.length > 0 ? tf("kgLocksResultOk", { n: ok.length }) : ""];
    if (failed.length > 0) parts.push(tf("kgLocksResultFail", { plates: failed.map((id) => plateOf.get(id) ?? id).join(", ") }));
    setNote({ tone: failed.length > 0 ? "warn" : "ok", text: parts.filter(Boolean).join(" ") });
  };

  const onSave = () => {
    if (!form || !target || !valid) {
      setNote({ tone: "warn", text: t("kgPlanInvalid") });
      return;
    }
    start(async () => {
      try {
        const r = await saveSchedules(pickedIds, target);
        applyResults(r.results, { enabled: true, tz: timezone || "Europe/Berlin", ...target });
        if (r.results.every((x) => x.ok)) setForm(null);
      } catch (e) {
        setNote({ tone: "err", text: tError(errorCode(e)) });
      }
    });
  };
  const onClear = () =>
    start(async () => {
      try {
        const r = await saveSchedules(pickedIds, null);
        setConfirmClear(false);
        applyResults(r.results, null);
      } catch (e) {
        setNote({ tone: "err", text: tError(errorCode(e)) });
      }
    });

  // Как в листе (стыки 30.09): повтор раньше минуты — ещё одно предупреждение, не
  // вторая команда молча; исход — по причине блокировки (график или вручную).
  const onUnblock = (p: MapPoint) => {
    const id = p.externalId;
    const clickedAt = Date.now();
    if (!rowNote?.repeat && isRepeatTooSoon(lastCommandAt.get(id) ?? null, clickedAt)) {
      setRowNote({ id, note: null, confirm: true, repeat: true });
      return;
    }
    lastCommandAt.set(id, clickedAt);
    start(async () => {
      setRowNote({ id, note: { tone: "warn", text: t("kgWaitingRelay") }, confirm: false });
      try {
        const r = await unblockVehicle(id);
        const n: Note =
          r.outcome === "ok"
            ? { tone: "ok", text: t(p.telemetry.blockedByScheduleAt ? "kgUnblockedNight" : "kgUnblocked") }
            : r.outcome === "queued"
              ? { tone: "info", text: t("kgQueued") }
              : r.outcome === "refused"
                ? { tone: refusalTone(r.reason), text: t(refusalKey(r.reason)) }
                : { tone: "warn", text: t("kgUnconfirmed") };
        setRowNote({ id, note: n, confirm: false });
      } catch (e) {
        setRowNote({ id, note: { tone: "err", text: tError(errorCode(e)) }, confirm: false });
      }
    });
  };

  const tone = (n: Note) =>
    n?.tone === "ok"
      ? "border-success/40 bg-success/10"
      : n?.tone === "err"
        ? "border-danger/40 bg-danger/10"
        : n?.tone === "info"
          ? "border-foreground/15 bg-foreground/[0.05]"
          : "border-warning/40 bg-warning/10";
  const btn = "inline-flex items-center gap-1.5 rounded-full border border-foreground/15 bg-foreground/[0.07] px-3 py-1.5 text-[13px] text-foreground active:scale-95 disabled:opacity-50";
  const timeField = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm tabular-nums";

  if (!canRead) return <p className="px-1 pt-1 text-xs text-muted-foreground">{t("kgObserverSupportOnly")}</p>;
  if (sorted.length === 0) return <div className="bg-card rounded-2xl p-4 text-center text-sm text-muted-foreground">{t("kgLocksEmpty")}</div>;

  return (
    <div className="space-y-3 px-1 pt-1">
      <div className="flex items-start gap-2">
        <p className="flex-1 text-xs text-muted-foreground">{t("kgLocksIntro")}</p>
        <button
          type="button"
          onClick={load}
          disabled={busy}
          aria-label={t("kgRefresh")}
          className="grid size-9 shrink-0 place-items-center rounded-full bg-foreground/[0.07] text-foreground active:scale-95 disabled:opacity-60"
        >
          <AppIcon name="refresh" className={`size-4 ${busy && !data ? "animate-spin" : ""}`} />
        </button>
      </div>

      {data && !data.running && <p className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground">{t("kgPlanSchedulerDown")}</p>}
      {loadError && <p className="rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-foreground">{loadError}</p>}
      {readOnly && canClear && <p className="text-xs text-muted-foreground">{t("kgCommandsReadOnly")}</p>}
      {!selectable && <p className="text-xs text-muted-foreground">{t("kgCommandsNoRight")}</p>}

      {/* Панель выбора и действий — только тем, кто может что-то сделать. */}
      {selectable && (
        <div className="bg-card space-y-2 rounded-2xl p-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <label className="inline-flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" className="size-4.5 accent-[var(--accent)]" checked={allOn} onChange={() => setSelected(allOn ? new Set() : new Set(ids))} />
              {t("kgLocksSelectAll")}
            </label>
            <span className="text-xs tabular-nums text-muted-foreground">{tf("kgLocksSelected", { n: pickedIds.length })}</span>
            {data && <span className="ml-auto text-xs tabular-nums text-muted-foreground">{tf("kgLocksCounts", { on: withSchedule, off: ids.length - withSchedule })}</span>}
          </div>
          <div className="flex flex-wrap gap-2">
            {canEdit && (
              <button
                type="button"
                className={`${btn} !border-accent/60 !bg-accent/20`}
                disabled={busy || pickedIds.length === 0}
                onClick={() => {
                  setConfirmClear(false);
                  setNote(null);
                  setForm((f) => f ?? DEFAULT_WINDOW);
                }}
              >
                <AppIcon name="calendar" className="size-4" />
                {t("kgLocksSet")}
              </button>
            )}
            {canClear && (
              <button
                type="button"
                className={btn}
                disabled={busy || pickedIds.length === 0}
                onClick={() => {
                  setForm(null);
                  setNote(null);
                  setConfirmClear(true);
                }}
              >
                {t("kgPlanClear")}
              </button>
            )}
          </div>

          {confirmClear && pickedIds.length > 0 && (
            <div className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs">
              <p>{tf("kgLocksClearConfirm", { n: pickedIds.length })}</p>
              {distinct > 1 && <p className="mt-1">{tf("kgLocksClearMixed", { n: distinct })}</p>}
              <div className="mt-2 flex gap-2">
                <button type="button" className={`${btn} !border-accent/60 !bg-accent/20`} onClick={onClear} disabled={busy}>
                  {t("kgConfirmSend")}
                </button>
                <button type="button" className={btn} onClick={() => setConfirmClear(false)}>
                  {t("cancel")}
                </button>
              </div>
            </div>
          )}

          {form && canEdit && (
            <form
              className="space-y-3 rounded-xl border border-foreground/10 bg-background/40 p-3"
              onSubmit={(e) => {
                e.preventDefault();
                onSave();
              }}
            >
              <div className="grid grid-cols-2 gap-2 [&>*]:min-w-0">
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">{t("kgLocksFrom")}</span>
                  <input type="time" id="kg-lock-from" required value={form.lockFrom} onChange={(e) => setForm({ ...form, lockFrom: e.target.value })} className={timeField} />
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">{t("kgLocksUntil")}</span>
                  <input type="time" id="kg-lock-until" required value={form.lockUntil} onChange={(e) => setForm({ ...form, lockUntil: e.target.value })} className={timeField} />
                </label>
              </div>
              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">{t("kgPlanDays")}</p>
                <div className="flex flex-wrap gap-1.5">
                  {WEEK_DAYS.map((d) => {
                    const on = form.workDays.includes(d);
                    return (
                      <button
                        key={d}
                        type="button"
                        aria-pressed={on}
                        onClick={() => setForm({ ...form, workDays: on ? form.workDays.filter((x) => x !== d) : [...form.workDays, d].sort((a, b) => a - b) })}
                        className={`min-w-10 rounded-full border px-2.5 py-1.5 text-[13px] ${on ? "border-accent/60 bg-accent/20 text-foreground" : "border-transparent bg-foreground/[0.07] text-muted-foreground"}`}
                      >
                        {labels[d]}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-muted-foreground">{t("kgLocksDaysHint")}</p>
              </div>
              {/* Фраза-итог: как машина будет жить — до сохранения, словами (п. 1). */}
              {target && valid && (
                <p className="rounded-lg bg-foreground/[0.05] px-3 py-2 text-xs text-foreground">
                  {tf("kgLocksSummary", { days: daysLabel(target.workDays, labels), from: target.workFrom, to: target.workUntil })}
                </p>
              )}
              {/* Окно внутри дня — провайдеру уходит рабочее время через полночь: машина заперта днём (QA 30.09). */}
              {target && valid && isDaytimeLock(target) && <p className="text-xs text-warning">{t("kgLocksDaytime")}</p>}
              {replaced > 0 && <p className="text-xs text-warning">{tf("kgLocksReplace", { n: replaced })}</p>}
              {starting > 0 && <p className="text-xs text-warning">{tf("kgLocksStartLocking", { n: starting })}</p>}
              <div className="flex gap-2">
                <button type="submit" className={`${btn} !border-accent/60 !bg-accent/20`} disabled={busy || !valid || pickedIds.length === 0}>
                  {tf("kgLocksApply", { n: pickedIds.length })}
                </button>
                <button type="button" className={btn} onClick={() => setForm(null)}>
                  {t("cancel")}
                </button>
              </div>
            </form>
          )}

          {note && <p className={`rounded-xl border px-3 py-2 text-xs text-foreground ${tone(note)}`}>{note.text}</p>}
        </div>
      )}

      <ul className="space-y-2">
        {sorted.map((p) => {
          const s = data?.schedules[p.externalId] ?? null;
          const relay = relayState(p.telemetry);
          const canUnblockRow = canClear && unblockVisible(relay, readOnly);
          const rn = rowNote?.id === p.externalId ? rowNote : null;
          const w = s ? workToLock(s) : null;
          return (
            <li key={p.externalId} className={`bg-card rounded-2xl p-3 ${selected.has(p.externalId) ? "!border-accent/60" : ""}`}>
              <div className="flex items-start gap-3">
                {selectable && (
                  <input
                    type="checkbox"
                    aria-label={p.plate}
                    className="mt-1 size-4.5 shrink-0 accent-[var(--accent)]"
                    checked={selected.has(p.externalId)}
                    onChange={() => toggle(p.externalId)}
                  />
                )}
                <div className="min-w-0 flex-1">
                  <button type="button" onClick={() => onShowVehicle(p.externalId)} className="flex max-w-full items-baseline gap-2 text-left">
                    <span className="text-[15px] font-semibold">{p.plate}</span>
                    {relay.blocked && <AppIcon name="lock" className="size-3.5 shrink-0 self-center text-danger" />}
                  </button>
                  <p className="truncate text-sm text-muted-foreground">{p.unmatched ? t("kgNotInFleet") : (p.driverName ?? t("noDriver"))}</p>
                  {/* Графики не пришли (ошибка выше) — строку не показываем: «…» висело бы вечно. */}
                  {(data || !loadError) && (
                  <p className={`mt-1 text-[13px] ${s ? "text-foreground" : "text-muted-foreground"}`}>
                    {!data ? "…" : s && w ? tf("kgLocksRow", { from: w.lockFrom, to: w.lockUntil, days: daysLabel(s.workDays, labels) }) : t("kgLocksNone")}
                    {s && timezone && s.tz !== timezone && <span className="ml-1 font-mono text-[10.5px] text-muted-foreground">{tf("kgLocksTz", { tz: s.tz })}</span>}
                  </p>
                  )}
                  {/* График, выключенный в вебе KEPgeo, не действует — раньше это говорил лист
                      машины; с 12.10 график виден только здесь, и молчать нельзя. */}
                  {s && !s.enabled && <p className="text-xs text-warning">{t("kgPlanDisabled")}</p>}
                  <p className={`text-xs ${relay.blocked ? "text-danger" : "text-muted-foreground"}`}>{readOnly && !relay.blocked ? t("kgRelayReadOnlyStale") : t(relay.key === "kgRelayScheduled" ? "kgRelayScheduledShort" : relay.key)}</p>
                </div>
                {canUnblockRow && !rn?.confirm && (
                  <button type="button" className={`${btn} shrink-0 !border-success/50 !bg-success/15`} disabled={busy} onClick={() => setRowNote({ id: p.externalId, note: null, confirm: true })}>
                    <AppIcon name="key" className="size-4" />
                    {t("kgUnblock")}
                  </button>
                )}
              </div>
              {rn?.confirm && (
                <div className="mt-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs">
                  <p>{t(rn.repeat ? "kgRepeatSoon" : "kgUnblockConfirm")}</p>
                  <div className="mt-2 flex gap-2">
                    <button type="button" className={`${btn} !border-accent/60 !bg-accent/20`} onClick={() => onUnblock(p)} disabled={busy}>
                      {t("kgConfirmSend")}
                    </button>
                    <button type="button" className={btn} onClick={() => setRowNote(null)}>
                      {t("cancel")}
                    </button>
                  </div>
                </div>
              )}
              {rn?.note && <p className={`mt-2 rounded-xl border px-3 py-2 text-xs text-foreground ${tone(rn.note)}`}>{rn.note.text}</p>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
