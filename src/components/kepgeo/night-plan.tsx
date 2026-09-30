"use client";

// Блок «Ночной график» в листе машины (спек 2026-09-26, этап 4): текущий
// график или «графика нет», форма с временем и чипами дней, сохранить/убрать.
// График читается по кнопке (окно `read` провайдера — не на каждое раскрытие
// листа); задать и изменить — право «KEPgeo: изменять» и пишущая подписка
// (`canEdit`); убрать — то же право и при read_only (`canClear`, уровень
// `undo`, решение владельца 26.09). Наблюдатель платформы без сессии поддержки
// график не читает (`canRead`): это запрос от имени фирмы. Пояс ставит сервер.
//
// Смысл графика словами держим рядом с формой: он запирает стоящую машину раз
// за ночь и утром открывает только свою блокировку; ручную не трогает — то же,
// что говорит строка реле по формулам § 7.
import { useEffect, useRef, useState, useTransition } from "react";
import { clearSchedule, getSchedule, saveSchedule } from "@/lib/actions/kepgeo-events";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { daysLabel, validateSchedule, WEEK_DAYS, weekdayLabels, type NightSchedule } from "@/lib/telematics/kepgeo-events";
import { isDaytimeLock } from "@/lib/telematics/kepgeo-locks";
import { AppIcon } from "@/components/ui/app-icon";

type Note = { tone: "ok" | "warn" | "err"; text: string } | null;

export function NightPlanBlock({
  externalId,
  canRead = true,
  canEdit,
  canClear = canEdit,
  onSchedule,
  autoLoad = false,
}: {
  externalId: string;
  /** Можно спрашивать провайдера от имени фирмы (не наблюдатель без поддержки). */
  canRead?: boolean;
  /** Право «изменять» + подписка пишет: форма «задать/изменить». */
  canEdit: boolean;
  /** Право «изменять» без биллинга: «убрать график» (работает и при read_only). */
  canClear?: boolean;
  /** Родитель узнаёт график — строка реле говорит «откроется в HH:MM». */
  onSchedule: (s: NightSchedule | null) => void;
  /** Открыт из меню ⋯ «График блокировки» (30.09) — читаем сразу, без второй кнопки. */
  autoLoad?: boolean;
}) {
  const { t, tf, tError, locale } = useI18n();
  const [plan, setPlan] = useState<{ schedule: NightSchedule | null; running: boolean } | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [form, setForm] = useState<{ workFrom: string; workUntil: string; workDays: number[] }>({ workFrom: "06:00", workUntil: "20:00", workDays: [1, 2, 3, 4, 5] });
  const [note, setNote] = useState<Note>(null);
  const [busy, startTransition] = useTransition();
  const labels = weekdayLabels(locale);

  const run = (job: () => Promise<void>) =>
    startTransition(async () => {
      try {
        await job();
      } catch (e) {
        setNote({ tone: "err", text: tError(errorCode(e)) });
      }
    });

  const apply = (r: { schedule: NightSchedule | null; running: boolean }) => {
    setPlan(r);
    onSchedule(r.schedule);
    if (r.schedule) setForm({ workFrom: r.schedule.workFrom, workUntil: r.schedule.workUntil, workDays: r.schedule.workDays });
  };

  const onLoad = () => run(async () => apply(await getSchedule(externalId)));
  const autoLoaded = useRef(false);
  useEffect(() => {
    if (!autoLoad || !canRead || autoLoaded.current) return;
    autoLoaded.current = true;
    onLoad();
  });
  const onSave = () => {
    const checked = validateSchedule(form);
    if (!checked.ok) {
      setNote({ tone: "warn", text: t("kgPlanInvalid") });
      return;
    }
    run(async () => {
      const r = await saveSchedule(externalId, checked.value);
      apply(r);
      setEditing(false);
      setNote({ tone: "ok", text: tf("kgPlanSaved", { until: checked.value.workUntil, from: checked.value.workFrom }) });
    });
  };
  const onClear = () =>
    run(async () => {
      await clearSchedule(externalId);
      apply({ schedule: null, running: plan?.running ?? true });
      setConfirmClear(false);
      setEditing(false);
      setNote({ tone: "ok", text: t("kgPlanCleared") });
    });
  const toggleDay = (d: number) =>
    setForm((f) => ({ ...f, workDays: f.workDays.includes(d) ? f.workDays.filter((x) => x !== d) : [...f.workDays, d].sort((a, b) => a - b) }));

  const btn = "inline-flex items-center gap-1.5 rounded-full border border-foreground/15 bg-foreground/[0.07] px-3 py-1.5 text-[13px] text-foreground active:scale-95 disabled:opacity-50";
  const noteTone = note?.tone === "ok" ? "border-success/40 bg-success/10" : note?.tone === "err" ? "border-danger/40 bg-danger/10" : "border-warning/40 bg-warning/10";

  if (!canRead) return null;
  if (plan === undefined) {
    return (
      <div className="text-[13px]">
        <button type="button" className={btn} onClick={onLoad} disabled={busy}>
          <AppIcon name="calendar" className={`size-4 ${busy ? "animate-pulse" : ""}`} />
          {t("kgPlanTitle")}
        </button>
        {note && <p className={`mt-2 rounded-xl border px-3 py-2 text-xs text-foreground ${noteTone}`}>{note.text}</p>}
      </div>
    );
  }

  const s = plan.schedule;
  return (
    <div className="space-y-2 rounded-xl border border-foreground/10 bg-background/40 p-3 text-[13px]" data-plan={s ? "set" : "none"}>
      <p className="flex items-center gap-2">
        <AppIcon name="calendar" className="size-4 shrink-0 text-muted-foreground" />
        <span className="text-muted-foreground">{t("kgPlanTitle")}: </span>
        {s ? (
          <span className="tabular-nums">
            {/* Окном блокировки, как во вкладке «Блокировки» (стыки 30.09): «Блок 20:00–06:00». */}
            {tf("kgLocksRow", { from: s.workUntil, to: s.workFrom, days: daysLabel(s.workDays, labels) })}
            {s.tz && <span className="ml-1 font-mono text-[10.5px] text-muted-foreground">{s.tz}</span>}
          </span>
        ) : (
          <span>{t("kgPlanNone")}</span>
        )}
      </p>
      {s && !s.enabled && <p className="text-xs text-warning">{t("kgPlanDisabled")}</p>}
      {!plan.running && <p className="text-xs text-warning">{t("kgPlanSchedulerDown")}</p>}
      {s && !editing && <p className="text-xs text-muted-foreground">{t("kgPlanMeaning")}</p>}

      {note && <p className={`rounded-xl border px-3 py-2 text-xs text-foreground ${noteTone}`}>{note.text}</p>}

      {(canEdit || (canClear && s)) && !editing && !confirmClear && (
        <div className="flex flex-wrap gap-2">
          {canEdit && (
            <button type="button" className={btn} onClick={() => { setNote(null); setEditing(true); }} disabled={busy}>
              <AppIcon name="pencil" className="size-4" />
              {t("edit")}
            </button>
          )}
          {s && canClear && (
            <button type="button" className={btn} onClick={() => { setNote(null); setConfirmClear(true); }} disabled={busy}>
              <AppIcon name="trash" className="size-4" />
              {t("kgPlanClear")}
            </button>
          )}
        </div>
      )}

      {/* Убрать — с подтверждением на месте: без графика машина ночью не запрётся. */}
      {canClear && confirmClear && (
        <div className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs">
          <p className="text-foreground">{t("kgPlanClear")}?</p>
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

      {canEdit && editing && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            onSave();
          }}
        >
          {/* Поля — окном блокировки, как во вкладке «Блокировки»: «с» — конец работы
              у провайдера, «до» — начало. Раньше здесь были «начало/конец работы», а во
              вкладке — окно: одно и то же вводилось противоположными временами (стыки 30.09). */}
          <div className="grid grid-cols-2 gap-2 [&>*]:min-w-0">
            <label className="text-xs text-muted-foreground">
              {t("kgLocksFrom")}
              <input
                type="time"
                name="lockFrom"
                required
                value={form.workUntil}
                onChange={(e) => setForm((f) => ({ ...f, workUntil: e.target.value }))}
                className="mt-1 block w-full rounded-lg border border-foreground/15 bg-card px-2 py-1.5 text-sm text-foreground"
              />
            </label>
            <label className="text-xs text-muted-foreground">
              {t("kgLocksUntil")}
              <input
                type="time"
                name="lockUntil"
                required
                value={form.workFrom}
                onChange={(e) => setForm((f) => ({ ...f, workFrom: e.target.value }))}
                className="mt-1 block w-full rounded-lg border border-foreground/15 bg-card px-2 py-1.5 text-sm text-foreground"
              />
            </label>
          </div>
          <p className="text-xs text-muted-foreground">{t("kgPlanDays")}</p>
          <div className="flex flex-wrap gap-1.5">
            {WEEK_DAYS.map((d) => {
              const on = form.workDays.includes(d);
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={on}
                  data-day={d}
                  onClick={() => toggleDay(d)}
                  className={`rounded-full border px-2.5 py-1 text-xs ${on ? "border-accent/60 bg-accent/20 text-foreground" : "border-foreground/15 text-muted-foreground"}`}
                >
                  {labels[d]}
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-muted-foreground">{t("kgLocksDaysHint")}</p>
          {validateSchedule(form).ok && (
            <p className="rounded-lg bg-foreground/[0.05] px-3 py-2 text-xs text-foreground">
              {tf("kgLocksSummary", { days: daysLabel(form.workDays, labels), from: form.workFrom, to: form.workUntil })}
            </p>
          )}
          {/* Окно внутри дня — рабочее время через полночь: машина заперта днём (QA 30.09). */}
          {validateSchedule(form).ok && isDaytimeLock(form) && <p className="text-xs text-warning">{t("kgLocksDaytime")}</p>}
          <div className="flex gap-2">
            <button type="submit" className={`${btn} !border-accent/60 !bg-accent/20`} disabled={busy}>
              {t("save")}
            </button>
            <button type="button" className={btn} onClick={() => { setEditing(false); setNote(null); }} disabled={busy}>
              {t("cancel")}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
