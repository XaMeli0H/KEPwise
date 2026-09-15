"use client";

import { useState } from "react";
import { type ModuleAccess, type ModuleLevel } from "@/types/database";
import { useI18n } from "@/lib/i18n/context";
import { MODULES, MODULE_LABEL, MODULE_HELP, SETTINGS_MODULES, VIEW_ONLY_MODULES } from "@/lib/team/module-access";

export { MODULES, MODULE_LABEL };

const SETTINGS = new Set<string>(SETTINGS_MODULES);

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
  const [help, setHelp] = useState<string | null>(null);

  function setLevel(key: (typeof MODULES)[number], level: "" | ModuleLevel) {
    const next: ModuleAccess = { ...value };
    if (level === "") delete next[key as keyof ModuleAccess];
    else (next as Record<string, ModuleLevel>)[key] = level;
    onChange(next);
  }

  return (
    <>
      {MODULES.map((m, i) => (
        <div key={m}>
          {/* Разделы настроек — отдельной группой: раньше они все были закрыты
              одним «админом», и человеку надо видеть, что теперь это выбор. */}
          {SETTINGS.has(m) && !SETTINGS.has(MODULES[i - 1] ?? "") && (
            <p className="mb-1 mt-3 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              {t("settings")}
            </p>
          )}
          <div className="flex items-center justify-between gap-3">
            <span className="flex min-w-0 items-center gap-1.5 text-sm">
              <span className="truncate">{t(MODULE_LABEL[m] ?? m)}</span>
              {MODULE_HELP[m] && (
                <button
                  type="button"
                  aria-label={t("whatItOpens")}
                  aria-expanded={help === m}
                  onClick={() => setHelp(help === m ? null : m)}
                  className={`size-5 shrink-0 rounded-full border text-[11px] leading-none ${
                    help === m ? "border-accent text-accent" : "border-border text-muted-foreground"
                  }`}
                >
                  ?
                </button>
              )}
            </span>
            <select
              aria-label={t(MODULE_LABEL[m] ?? m)}
              className="min-h-9 rounded-lg border border-border bg-card px-2 text-sm"
              value={value[m] ?? ""}
              disabled={disabled}
              onChange={(e) => setLevel(m, e.target.value as "" | ModuleLevel)}
            >
              <option value="">{t("accessNone")}</option>
              <option value="view">{t("accessView")}</option>
              {!VIEW_ONLY_MODULES.has(m) && <option value="edit">{t("accessEdit")}</option>}
            </select>
          </div>
          {help === m && MODULE_HELP[m] && (
            <div className="mb-2 mt-1 space-y-1 rounded-xl border border-border bg-muted/40 p-2.5 text-xs">
              <p className="text-success">✓ {t(MODULE_HELP[m].opens)}</p>
              <p className="text-warning">⚠ {t(MODULE_HELP[m].risk)}</p>
            </div>
          )}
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
