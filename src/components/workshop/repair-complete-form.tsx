// Форма завершения ремонта (спек 3.4) и правки завершённого на месте.
// Одна форма на три режима:
//   «complete» — переводит ремонт в «Завершён» (setRepairStage);
//   «edit»     — правит записанную работу целиком (updateRepair): суть, дата, деньги, галочки;
//   «money»    — правит у закрытого завершённого ремонта только деньги и бумаги (253):
//                стоимость, сервис, № счёта, гарантию. Остальное — через шаг назад.
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { useOrgToday } from "@/lib/hooks/use-org-today";
import { liveOrgToday } from "@/lib/workshop/work-date";
import { errorCode } from "@/lib/i18n/action-errors";
import { formatNumber } from "@/lib/i18n/datetime";
import { setRepairStage, updateRepair, type NotRevertedPoint } from "@/lib/actions/repairs";
import { Spinner } from "@/components/ui/spinner";
import { TrackerOdometerNote } from "@/components/fleet/tracker-odometer-note";
import { filledFlag, initialOdometerValue } from "@/lib/telematics/tracker-note";
import type { OdometerPrefill } from "@/lib/telematics/odometer-prefill";
import type { RepairKind } from "@/lib/workshop/repair-stage";
import type { PlanState, ResetChoiceRow } from "@/lib/workshop/repair-ui";
import { DoneFields, ResetChecklist, fieldCls, labelCls, type DoneFieldsValue } from "./repair-done-fields";

export type CompleteInitial = Partial<DoneFieldsValue> & {
  resetCounter?: boolean;
  resetItemIds?: string[];
};

export function RepairCompleteForm({
  repairId,
  mode,
  kind = "repair",
  odometer,
  minOdometer,
  prefill,
  currentOdometer,
  timezone,
  orgToday: serverToday,
  initial,
  choices,
  planState,
  onClose,
  onNotReverted,
  description = "",
  staleTitles = [],
}: {
  repairId: string;
  mode: "complete" | "edit" | "money";
  /** Вид записи: в режиме «edit» от него зависит, как исправить пробег (шаг назад или новая запись). */
  kind?: RepairKind;
  /** Итоговый пробег по умолчанию (из ремонта). Только в режиме «complete». */
  odometer: number;
  /** Пробег начала ремонта: итоговый не может быть ниже. */
  minOdometer?: number;
  /** Показание трекера машины (только режим «complete»). */
  prefill?: OdometerPrefill;
  /** Текущий пробег машины — для подсказки о скачке. */
  currentOdometer?: number;
  /** Часовой пояс компании — для времени показания трекера. */
  timezone?: string | null;
  /** Сегодня в часовом поясе ФИРМЫ (с сервера): база отвергает дату позже него. */
  orgToday: string;
  initial?: CompleteInitial;
  choices: ResetChoiceRow[];
  planState: PlanState;
  onClose: () => void;
  /** Правка завершённого сняла галочки, а откат часть пунктов не вернул — показать список. */
  onNotReverted?: (list: NotRevertedPoint[]) => void;
  /** Суть записанной работы — правится в режиме «edit». */
  description?: string;
  /** Пункты, которые прежнее завершение отмечало, но их точка с тех пор новее этого ремонта. */
  staleTitles?: string[];
}) {
  const { t, tf, tError, locale } = useI18n();
  // «Сегодня» фирмы живое: форма, открытая через полночь, не держит вчерашний день.
  const orgToday = useOrgToday(serverToday, timezone);
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<DoneFieldsValue>(() => ({
    occurredOn: initial?.occurredOn ?? orgToday,
    isExternal: initial?.isExternal ?? false,
    serviceName: initial?.serviceName ?? "",
    invoiceNumber: initial?.invoiceNumber ?? "",
    underWarranty: initial?.underWarranty ?? false,
    workWarrantyUntil: initial?.workWarrantyUntil ?? "",
  }));
  // Пробег неизвестен (0) — поле пустое: ноль не показание, его вписывает человек.
  const [odometerEdit, setOdometerEdit] = useState<string | null>(null);
  const fallbackOdometer = odometer > 0 ? String(odometer) : "";
  // Подстановка с трекера — только в «complete» и только если день завершения сегодня.
  const finishedOdometer =
    odometerEdit ??
    (mode === "complete"
      ? initialOdometerValue(prefill, fallbackOdometer, fields.occurredOn, orgToday)
      : fallbackOdometer);
  const [what, setWhat] = useState(description);
  const [counter, setCounter] = useState(initial?.resetCounter ?? false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(initial?.resetItemIds ?? []));

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fields.occurredOn) return;
    // Пересчёт в момент отправки: часы могли перейти полночь после последнего тика.
    const nowToday = liveOrgToday(orgToday, timezone);
    if (fields.occurredOn > nowToday) {
      setError(tf("repairDateFuture", { date: nowToday }));
      return;
    }
    const km = Number(finishedOdometer);
    if (mode === "edit" && !what.trim()) {
      setError(tError("errFieldMissing"));
      return;
    }
    if (mode === "complete" && (finishedOdometer === "" || !Number.isFinite(km) || km <= 0)) {
      setError(tError("odoBadReading"));
      return;
    }
    if (mode === "complete" && minOdometer != null && km < minOdometer) {
      setError(tf("repairFinishedOdoBelow", { n: formatNumber(minOdometer, locale) }));
      return;
    }
    setError(null);
    const money = {
      isExternal: fields.isExternal,
      serviceName: fields.isExternal ? fields.serviceName.trim() : "",
      invoiceNumber: fields.isExternal ? fields.invoiceNumber.trim() : "",
      underWarranty: fields.underWarranty,
      workWarrantyUntil: fields.workWarrantyUntil || null,
    };
    const patch = {
      ...money,
      occurredOn: fields.occurredOn,
      resetCounter: counter,
      resetItemIds: [...selected],
    };
    start(async () => {
      try {
        if (mode === "complete") {
          await setRepairStage({
            id: repairId,
            stage: "done",
            completion: {
              ...patch,
              finishedOdometer: Math.round(km),
              trackerToken: prefill?.token,
              trackerFilled: fields.occurredOn === orgToday && filledFlag(prefill, finishedOdometer),
            },
          });
        } else if (mode === "money") {
          // Только деньги и бумаги: другие ключи база у закрытого ремонта отвергнет.
          await updateRepair({ id: repairId, ...money });
        } else {
          const r = await updateRepair({ id: repairId, ...patch, description: what.trim() });
          if (r.notReverted.length > 0) onNotReverted?.(r.notReverted);
        }
        router.refresh();
        onClose();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  return (
    <form onSubmit={submit} className="space-y-4 rounded-2xl bg-card p-4 shadow-sm">
      <h2 className="text-base font-semibold">
        {mode === "money" ? t("repairEditMoney") : mode === "edit" ? t("repairEditDoneTitle") : t("repairCompleteTitle")}
      </h2>
      {mode === "edit" && <p className="text-xs text-muted-foreground">{t("repairEditDoneHint")}</p>}
      {mode === "money" && <p className="text-xs text-muted-foreground">{t("repairEditMoneyHint")}</p>}
      {mode === "edit" && (
        <label className={labelCls}>
          {t("repairDescription")}
          <input value={what} onChange={(e) => setWhat(e.target.value)} maxLength={2000} className={fieldCls} required />
        </label>
      )}
      {/* Повторное завершение после шага назад: прежние данные подставлены, кроме пробега и «Общего ТО». */}
      {mode === "complete" && initial && (
        <p className="rounded-xl border border-warning/45 bg-warning/10 p-3 text-xs">{t("repairReopenedHint")}</p>
      )}
      {/* Пробега в этой форме нет (repair_update его у завершённого не правит) — говорим, как исправить. */}
      {mode === "edit" && (
        <p className="text-xs text-muted-foreground">
          {t(kind === "recorded" ? "repairEditRecordedOdoHint" : "repairEditDoneOdoHint")}
        </p>
      )}
      {mode === "complete" && staleTitles.length > 0 && (
        <p className="rounded-xl border border-border bg-background p-3 text-xs text-muted-foreground">
          {tf("repairReopenedStale", { list: staleTitles.join(", ") })}
        </p>
      )}
      <DoneFields value={fields} onChange={setFields} maxDate={orgToday} hideDate={mode === "money"} />
      {mode === "complete" && (
        <label className={labelCls}>
          {t("repairFinishedOdometer")}
          <input
            type="number"
            min="0"
            step="1"
            inputMode="numeric"
            value={finishedOdometer}
            onChange={(e) => setOdometerEdit(e.target.value)}
            className={fieldCls}
            required
          />
          <span className="block text-xs">{t("repairFinishedOdometerHint")}</span>
        </label>
      )}
      {mode === "complete" && (
        <TrackerOdometerNote
          prefill={prefill}
          value={finishedOdometer}
          currentOdometer={currentOdometer ?? minOdometer ?? 0}
          eventDate={fields.occurredOn}
          today={orgToday}
          timezone={timezone}
        />
      )}
      {mode !== "money" && (
        <ResetChecklist
          choices={choices}
          state={planState}
          counter={counter}
          onCounter={setCounter}
          selected={selected}
          onToggle={toggle}
        />
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onClose}
          disabled={pending}
          className="min-h-12 flex-1 rounded-xl border border-border bg-background px-3 text-sm font-medium disabled:opacity-50"
        >
          {t("cancel")}
        </button>
        <button
          type="submit"
          disabled={pending}
          aria-busy={pending || undefined}
          className="inline-flex min-h-12 flex-[2] items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-semibold text-accent-foreground transition-transform duration-100 active:scale-[0.98] disabled:opacity-50"
        >
          {pending && <Spinner />}
          {mode === "complete" ? t("repairCompleteSubmit") : t("save")}
        </button>
      </div>
    </form>
  );
}
