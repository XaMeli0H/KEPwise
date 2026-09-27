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
  hidden = [],
  ceiling = null,
}: {
  value: ModuleAccess;
  onChange: (next: ModuleAccess) => void;
  disabled?: boolean;
  /**
   * Модули, которых у фирмы нет (180: KEPgeo без флага платформы) — не
   * предлагаем, иначе админ раздаст право, которое ничего не открывает.
   */
  hidden?: readonly string[];
  /**
   * Потолок кнопки «Выдать все права»: права самого выдающего, если он не админ
   * (grant-limits.ts — выдать можно только то, что есть у тебя, и не выше).
   * null — владелец или админ, потолка нет.
   */
  ceiling?: ModuleAccess | null;
}) {
  const { t } = useI18n();
  const [help, setHelp] = useState<string | null>(null);
  const shown = MODULES.filter((m) => !hidden.includes(m));

  function setLevel(key: (typeof MODULES)[number], level: "" | ModuleLevel) {
    const next: ModuleAccess = { ...value };
    if (level === "") delete next[key as keyof ModuleAccess];
    else (next as Record<string, ModuleLevel>)[key] = level;
    onChange(next);
  }

  // «Все права» одной кнопкой (просьба владельца 28.09): все РАБОЧИЕ разделы — на
  // высший уровень (у «только просмотр» — просмотр) и счётчик ИИ. Разделы настроек
  // не трогаем: «Команда и права» с правом изменять раздаёт доступы и себе, то есть
  // это уже админ — для этого есть отдельная галочка «Администрирование».
  const workModules = shown.filter((m) => !SETTINGS.has(m));
  // Выше потолка не поднимаем, но и то, что у человека уже есть, не понижаем.
  const RANK: Record<string, number> = { view: 1, edit: 2 };
  function target(m: string): "" | ModuleLevel {
    const top: "" | ModuleLevel = VIEW_ONLY_MODULES.has(m) ? "view" : "edit";
    const cap = ceiling ? ((ceiling as Record<string, string | undefined>)[m] ?? "") : top;
    const capped = (RANK[cap] ?? 0) < (RANK[top] ?? 0) ? (cap as "" | ModuleLevel) : top;
    const cur = (value as Record<string, string | undefined>)[m] ?? "";
    return (RANK[cur] ?? 0) > (RANK[capped] ?? 0) ? (cur as ModuleLevel) : capped;
  }
  function grantAll() {
    const next: ModuleAccess = { ...value };
    for (const m of workModules) {
      const lvl = target(m);
      if (lvl) (next as Record<string, ModuleLevel>)[m] = lvl;
    }
    if (!ceiling || ceiling.ai !== "none") delete next.ai;
    if (!ceiling || ceiling.ai_usage === "view") next.ai_usage = "view";
    onChange(next);
  }
  function clearAll() {
    const next: ModuleAccess = { ...value };
    for (const m of workModules) delete next[m as keyof ModuleAccess];
    delete next.ai_usage;
    onChange(next);
  }
  const allGranted = workModules.every((m) => (value[m] ?? "") === target(m));
  const noneGranted = workModules.every((m) => !value[m]);

  return (
    <>
      <div className="flex flex-wrap gap-2 pb-1">
        <button
          type="button"
          onClick={grantAll}
          disabled={disabled || allGranted}
          className="min-h-9 rounded-full bg-accent/15 px-3 text-sm font-medium text-accent disabled:opacity-40"
        >
          {t("accessGrantAll")}
        </button>
        <button
          type="button"
          onClick={clearAll}
          disabled={disabled || noneGranted}
          className="min-h-9 rounded-full border border-border px-3 text-sm text-muted-foreground disabled:opacity-40"
        >
          {t("accessClearAll")}
        </button>
      </div>
      <p className="-mt-1 text-[11px] text-muted-foreground">{t("accessGrantAllHint")}</p>
      {shown.map((m, i) => (
        <div key={m}>
          {/* Разделы настроек — отдельной группой: раньше они все были закрыты
              одним «админом», и человеку надо видеть, что теперь это выбор. */}
          {SETTINGS.has(m) && !SETTINGS.has(shown[i - 1] ?? "") && (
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

      {/* Право на модуль, которого у фирмы сейчас нет (180): не прячем, если
          оно уже выдано — иначе админ видит «3 модуля», а снять третий не может,
          и при включении фирмы право вернётся само. Снять можно, добавить — нет. */}
      {hidden
        .filter((m) => value[m as keyof ModuleAccess])
        .map((m) => (
          <div key={m} className="flex items-center justify-between gap-3">
            <span className="min-w-0 truncate text-sm text-muted-foreground">
              {t(MODULE_LABEL[m] ?? m)} · {t("moduleUnavailable")}
            </span>
            <select
              aria-label={t(MODULE_LABEL[m] ?? m)}
              className="min-h-9 rounded-lg border border-border bg-card px-2 text-sm"
              value={value[m as keyof ModuleAccess] ?? ""}
              disabled={disabled}
              onChange={(e) => setLevel(m as (typeof MODULES)[number], e.target.value as "" | ModuleLevel)}
            >
              <option value="">{t("accessNone")}</option>
              <option value={value[m as keyof ModuleAccess] as string}>
                {value[m as keyof ModuleAccess] === "edit" ? t("accessEdit") : t("accessView")}
              </option>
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
