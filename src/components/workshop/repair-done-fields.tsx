// Общие поля «работа сделана»: форма завершения ремонта, правка завершённого и
// «Записать выполненную работу» держат одни и те же поля и один список с галочками.
"use client";

import Link from "next/link";
import { useI18n } from "@/lib/i18n/context";
import { formatNumber } from "@/lib/i18n/datetime";
import { olderThanAYear } from "@/lib/workshop/logic";
import { dueDescriptor, type DueKey, type PlanState, type ResetChoiceRow } from "@/lib/workshop/repair-ui";
import { DateField } from "@/components/ui/date-field";

export const fieldCls = "min-h-11 w-full rounded-xl border border-border bg-background px-3 text-sm";
export const labelCls = "block space-y-1 text-xs text-muted-foreground";

export type DoneFieldsValue = {
  occurredOn: string;
  laborCost: string;
  isExternal: boolean;
  serviceName: string;
  invoiceNumber: string;
  underWarranty: boolean;
  workWarrantyUntil: string;
};

export function DoneFields({
  value,
  onChange,
  maxDate,
  hideDate = false,
}: {
  value: DoneFieldsValue;
  onChange: (next: DoneFieldsValue) => void;
  /** Работа не позже сегодня. */
  maxDate?: string;
  /** Правка денег у закрытого ремонта: дата работы — часть содержания, её здесь нет. */
  hideDate?: boolean;
}) {
  const { t } = useI18n();
  const set = <K extends keyof DoneFieldsValue>(k: K, v: DoneFieldsValue[K]) => onChange({ ...value, [k]: v });
  return (
    <div className="space-y-3">
      <div className={hideDate ? "" : "grid grid-cols-2 gap-3"}>
        {!hideDate && (
          <label className={labelCls}>
            {t("repairWorkDate")}
            <DateField
              value={value.occurredOn}
              max={maxDate}
              onChange={(e) => set("occurredOn", e.target.value)}
              className={fieldCls}
              required
            />
            {maxDate && olderThanAYear(value.occurredOn, maxDate) && (
              <span className="block text-xs text-warning">{t("wsDateOld")}</span>
            )}
          </label>
        )}
        <label className={labelCls}>
          {t("repairLabor")}
          <input
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            value={value.laborCost}
            onChange={(e) => set("laborCost", e.target.value)}
            className={fieldCls}
          />
        </label>
      </div>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={value.isExternal}
          onChange={(e) => set("isExternal", e.target.checked)}
          className="size-5 accent-[var(--accent)]"
        />
        {t("repairExternal")}
      </label>
      {value.isExternal && (
        <div className="grid grid-cols-2 gap-3">
          <label className={labelCls}>
            {t("repairServiceName")}
            <input
              value={value.serviceName}
              onChange={(e) => set("serviceName", e.target.value)}
              maxLength={200}
              className={fieldCls}
            />
          </label>
          <label className={labelCls}>
            {t("repairInvoice")}
            <input
              value={value.invoiceNumber}
              onChange={(e) => set("invoiceNumber", e.target.value)}
              maxLength={100}
              className={fieldCls}
            />
          </label>
        </div>
      )}
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={value.underWarranty}
          onChange={(e) => set("underWarranty", e.target.checked)}
          className="size-5 accent-[var(--accent)]"
        />
        {t("repairUnderWarrantyHint")}
      </label>
      <label className={labelCls}>
        {t("repairWorkWarrantyUntil")}
        <DateField
          value={value.workWarrantyUntil}
          onChange={(e) => set("workWarrantyUntil", e.target.value)}
          className={fieldCls}
        />
      </label>
    </div>
  );
}

const DUE_KEY: Record<DueKey, string> = {
  left_km: "repairResetLeftKm",
  over_km: "repairResetOverKm",
  left_days: "repairResetLeftDays",
  over_days: "repairResetOverDays",
  not_set: "repairResetNotSet",
  skipped: "repairResetSkipped",
  ahead: "repairResetAhead",
};

/**
 * Список «что сделано по регламенту»: «Общее ТО» первой строкой (счётчик последнего ТО),
 * дальше пункты регламента модели. Нет регламента на модель — подсказка со ссылкой на вкладку.
 */
export function ResetChecklist({
  choices,
  state,
  counter,
  onCounter,
  selected,
  onToggle,
}: {
  choices: ResetChoiceRow[];
  state: PlanState;
  counter: boolean;
  onCounter: (v: boolean) => void;
  selected: ReadonlySet<string>;
  onToggle: (itemId: string) => void;
}) {
  const { t, tf, locale } = useI18n();
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{t("repairResetTitle")}</legend>
      <p className="text-xs text-muted-foreground">{t("repairResetHint")}</p>
      <label className="flex min-h-12 items-start gap-3 rounded-xl border border-border bg-background px-3 py-2">
        <input
          type="checkbox"
          checked={counter}
          onChange={(e) => onCounter(e.target.checked)}
          className="mt-0.5 size-5 shrink-0 accent-[var(--accent)]"
        />
        <span className="min-w-0 text-sm">
          <span className="font-medium">{t("repairResetCounter")}</span>
          <span className="block text-xs text-muted-foreground">{t("repairResetCounterHint")}</span>
        </span>
      </label>
      {choices.map((c) => {
        const d = dueDescriptor(c);
        const tone =
          d.key === "over_km" || d.key === "over_days"
            ? "text-danger"
            : c.state === "due" && c.severity === "yellow"
              ? "text-warning"
              : "text-muted-foreground";
        return (
          <label
            key={c.itemId}
            className="flex min-h-12 items-start gap-3 rounded-xl border border-border bg-background px-3 py-2"
          >
            <input
              type="checkbox"
              checked={selected.has(c.itemId)}
              onChange={() => onToggle(c.itemId)}
              className="mt-0.5 size-5 shrink-0 accent-[var(--accent)]"
            />
            <span className="min-w-0 text-sm">
              <span className="font-medium">{c.title}</span>
              <span className={`block text-xs ${tone}`}>
                {tf(DUE_KEY[d.key], { n: formatNumber(d.n, locale) })}
              </span>
            </span>
          </label>
        );
      })}
      {state === "no_plan" && (
        <p className="rounded-xl bg-muted/60 p-3 text-sm text-muted-foreground">
          {t("repairResetNoPlan")}{" "}
          <Link href="/workshop/repairs?tab=plan" prefetch={false} className="font-medium text-accent">
            {t("repairResetNoPlanLink")} ›
          </Link>
        </p>
      )}
      {state === "no_fit" && (
        <p className="rounded-xl bg-muted/60 p-3 text-sm text-muted-foreground">{t("repairResetNoFit")}</p>
      )}
      {state === "no_vehicle" && (
        <p className="rounded-xl bg-muted/60 p-3 text-sm text-muted-foreground">{t("repairResetPickVehicle")}</p>
      )}
      {state === "no_model" && (
        <p className="rounded-xl bg-muted/60 p-3 text-sm text-muted-foreground">{t("repairResetNoModel")}</p>
      )}
    </fieldset>
  );
}
