"use client";

import { type ModuleAccess, type ModuleLevel } from "@/types/database";
import { useI18n } from "@/lib/i18n/context";
import { MODULES, MODULE_LABEL } from "@/lib/team/module-access";

export { MODULES, MODULE_LABEL };

// Контролируемый пикер уровней доступа по базовым 7 модулям.
// Admin-переключатель (только для владельца) — вне пикера, у вызывающих форм.
export function ModuleAccessPicker({
  value,
  onChange,
  disabled,
}: {
  value: ModuleAccess;
  onChange: (next: ModuleAccess) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();

  function setLevel(key: (typeof MODULES)[number], level: "" | ModuleLevel) {
    const next: ModuleAccess = { ...value };
    if (level === "") delete next[key as keyof ModuleAccess];
    else next[key as keyof ModuleAccess] = level;
    onChange(next);
  }

  return (
    <>
      {MODULES.map((m) => (
        <div key={m} className="flex items-center justify-between gap-3">
          <span className="text-sm">{t(MODULE_LABEL[m] ?? m)}</span>
          <select
            aria-label={t(MODULE_LABEL[m] ?? m)}
            className="min-h-9 rounded-lg border border-border bg-card px-2 text-sm"
            value={value[m] ?? ""}
            disabled={disabled}
            onChange={(e) => setLevel(m, e.target.value as "" | ModuleLevel)}
          >
            <option value="">{t("accessNone")}</option>
            <option value="view">{t("accessView")}</option>
            <option value="edit">{t("accessEdit")}</option>
          </select>
        </div>
      ))}
    </>
  );
}
