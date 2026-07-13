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
    else (next as Record<string, ModuleLevel>)[key] = level;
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

      {/* ИИ-ассистент: семантика обратная — ключа нет = доступен (совместимость),
          'none' = выключен владельцем. */}
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm">{t("aiAccessLabel")}</span>
        <select
          aria-label={t("aiAccessLabel")}
          className="min-h-9 rounded-lg border border-border bg-card px-2 text-sm"
          value={value.ai ?? ""}
          disabled={disabled}
          onChange={(e) => {
            const next: ModuleAccess = { ...value };
            if (e.target.value === "none") next.ai = "none";
            else delete next.ai;
            onChange(next);
          }}
        >
          <option value="">{t("aiAccessOn")}</option>
          <option value="none">{t("aiAccessOff")}</option>
        </select>
      </div>

      {/* Счётчик расхода ИИ: обычная семантика — ключа нет = не видит. */}
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm">{t("aiUsageLabel")}</span>
        <select
          aria-label={t("aiUsageLabel")}
          className="min-h-9 rounded-lg border border-border bg-card px-2 text-sm"
          value={value.ai_usage ?? ""}
          disabled={disabled}
          onChange={(e) => {
            const next: ModuleAccess = { ...value };
            if (e.target.value === "view") next.ai_usage = "view";
            else delete next.ai_usage;
            onChange(next);
          }}
        >
          <option value="">{t("accessNone")}</option>
          <option value="view">{t("accessView")}</option>
        </select>
      </div>
    </>
  );
}
