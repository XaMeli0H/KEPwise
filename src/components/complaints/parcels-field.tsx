"use client";

// Посылки жалобы: основной номер обязателен, дополнительные — «Добавить посылку».
import { useI18n } from "@/lib/i18n/context";
import { AppIcon } from "@/components/ui/app-icon";

export function ParcelsField({
  main,
  extras,
  onMain,
  onExtras,
  field,
  label,
}: {
  main: string;
  extras: string[];
  onMain: (v: string) => void;
  onExtras: (v: string[]) => void;
  field: string;
  label: string;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-2">
      <label className={label}>
        {t("complaintParcel")} *
        <input
          type="text"
          inputMode="numeric"
          value={main}
          onChange={(e) => onMain(e.target.value)}
          className={field}
          required
        />
      </label>
      {extras.map((p, i) => (
        <div key={i} className="flex items-end gap-1.5">
          <label className={`${label} flex-1`}>
            {t("cformExtraParcel")} {i + 1}
            <input
              type="text"
              inputMode="numeric"
              value={p}
              onChange={(e) => onExtras(extras.map((x, j) => (j === i ? e.target.value : x)))}
              className={field}
            />
          </label>
          <button
            type="button"
            onClick={() => onExtras(extras.filter((_, j) => j !== i))}
            aria-label={t("delete")}
            className="flex min-h-11 shrink-0 items-center rounded-xl border border-border px-3 text-muted-foreground"
          >
            <AppIcon name="trash" className="size-4" />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onExtras([...extras, ""])}
        className="text-sm font-medium text-accent"
      >
        ＋ {t("cformAddParcel")}
      </button>
    </div>
  );
}
