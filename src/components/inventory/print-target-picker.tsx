"use client";

// «Куда печатаем» (спек 2026-10-07-ptouch-labels § 8): профили принтеров фирмы и два листа A4.
// Общий для экрана наклеек и листа печати в карточке вещи. `value: null` — ничего не выбрано
// (карточка, когда устройство ещё не запомнило выбор). Профиль с моделью или лентой вне
// каталога показан, но помечен: печать по нему сервер отклонит.
import { useId } from "react";
import { useI18n } from "@/lib/i18n/context";
import { LABEL_FORMAT_KEYS, type LabelFormat } from "@/lib/inventory/label-sheet";
import type { StoredTarget } from "@/lib/inventory/print-target-store";
import { tapeProblem } from "@/lib/inventory/ptouch-models";
import type { InventoryLabelProfile } from "@/types/inventory";

const FORMAT_KEY: Record<LabelFormat, string> = { "70x37": "invLblFormat7037", "48x25": "invLblFormat4825" };

function Option({
  checked,
  onSelect,
  title,
  sub,
  warn,
  name,
}: {
  checked: boolean;
  onSelect: () => void;
  title: string;
  sub: string;
  warn?: string | null;
  name: string;
}) {
  return (
    <label
      className={`flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 transition-colors ${
        checked ? "border-accent bg-accent/15" : "border-border bg-card hover:bg-muted/60"
      }`}
    >
      <input type="radio" name={name} className="size-5 shrink-0" checked={checked} onChange={onSelect} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{title}</span>
        <span className="block truncate text-xs text-muted-foreground">{sub}</span>
        {warn ? <span className="block text-xs text-red-700 dark:text-red-300">{warn}</span> : null}
      </span>
    </label>
  );
}

export function PrintTargetPicker({
  profiles,
  value,
  onChange,
}: {
  profiles: InventoryLabelProfile[];
  value: StoredTarget | null;
  onChange: (t: StoredTarget) => void;
}) {
  const { t, tf, locale } = useI18n();
  const mm = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  // Своё имя группы: на странице может стоять второй выбор (лист печати карточки).
  const name = useId();
  return (
    <div className="space-y-3" role="radiogroup" aria-label={t("invLblTarget")}>
      {profiles.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("invLblTargetTape")}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {profiles.map((p) => (
              <Option
                key={p.id}
                name={name}
                checked={value?.kind === "tape" && value.profileId === p.id}
                onSelect={() => onChange({ kind: "tape", profileId: p.id })}
                title={p.name}
                sub={[p.model, tf("invLblTapeMm", { mm: mm.format(p.tape_mm) }), p.show_name ? t("invLblWithName") : ""]
                  .filter(Boolean)
                  .join(" · ")}
                warn={tapeProblem(p.model, p.tape_mm) ? t("invLblUnsupportedShort") : null}
              />
            ))}
          </div>
        </div>
      )}
      <div className="space-y-2">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("invLblTargetSheet")}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {LABEL_FORMAT_KEYS.map((k) => (
            <Option
              key={k}
              name={name}
              checked={value?.kind === "sheet" && value.format === k}
              onSelect={() => onChange({ kind: "sheet", format: k })}
              title={t("invLblTargetSheet")}
              sub={t(FORMAT_KEY[k])}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
