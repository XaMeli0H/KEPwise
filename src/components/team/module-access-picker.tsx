"use client";

import { useState } from "react";
import { type ModuleAccess, type ModuleLevel } from "@/types/database";
import { useI18n } from "@/lib/i18n/context";
import { useConfirm } from "@/components/ui/confirm-dialog";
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
  confirmBulk = false,
}: {
  value: ModuleAccess;
  /** `bulk` — изменение кнопкой «Выдать все права» / «Снять все»: форма члена предлагает «Отменить». */
  onChange: (next: ModuleAccess, meta?: { bulk?: boolean }) => void;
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
  /**
   * Спрашивать подтверждение перед «Выдать все права» / «Снять все» (QA 28.09,
   * дефект 4). Нужно форме СУЩЕСТВУЮЩЕГО члена: там каждое изменение сразу
   * сохраняется, и одно касание переписывало весь набор прав. У приглашения
   * есть своя кнопка отправки — там подтверждение лишнее.
   */
  confirmBulk?: boolean;
}) {
  const { t } = useI18n();
  const { confirm, dialog } = useConfirm();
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
  // Сам ИИ-ассистент (ключ `ai`) кнопки не трогают вовсе: запрет ИИ — отдельное
  // решение, и «все права» молча снимали его (QA 28.09, дефект 4).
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
  async function grantAll() {
    if (confirmBulk && !(await confirm(t("accessGrantAllConfirm")))) return;
    const next: ModuleAccess = { ...value };
    for (const m of workModules) {
      const lvl = target(m);
      if (lvl) (next as Record<string, ModuleLevel>)[m] = lvl;
    }
    if (!ceiling || ceiling.ai_usage === "view") next.ai_usage = "view";
    onChange(next, { bulk: true });
  }
  async function clearAll() {
    if (confirmBulk && !(await confirm(t("accessClearAllConfirm")))) return;
    const next: ModuleAccess = { ...value };
    // У не-админа «Снять все» снимает только то, что он сам вправе выдать: иначе
    // он стёр бы уровни, выданные админом выше его собственных, и «Отменить»
    // упёрлось бы в отказ «выдать больше, чем есть» (28.09).
    for (const m of workModules) if (canRestore(m)) delete next[m as keyof ModuleAccess];
    if (!ceiling || ceiling.ai_usage === "view") delete next.ai_usage;
    onChange(next, { bulk: true });
  }
  function canRestore(m: string): boolean {
    if (!ceiling) return true;
    const cur = (value as Record<string, string | undefined>)[m] ?? "";
    const cap = (ceiling as Record<string, string | undefined>)[m] ?? "";
    return (RANK[cur] ?? 0) <= (RANK[cap] ?? 0);
  }
  const allGranted = workModules.every((m) => (value[m] ?? "") === target(m));
  const noneGranted = workModules.every((m) => !value[m] || !canRestore(m));

  return (
    <>
      <div className="grid grid-cols-2 gap-2 pb-1">
        <button
          type="button"
          onClick={grantAll}
          disabled={disabled || allGranted}
          className="min-h-10 rounded-xl bg-accent px-3 text-sm font-semibold text-accent-foreground disabled:opacity-40"
        >
          {t("accessGrantAll")}
        </button>
        <button
          type="button"
          onClick={clearAll}
          disabled={disabled || noneGranted}
          className="min-h-10 rounded-xl border border-border px-3 text-sm text-muted-foreground disabled:opacity-40"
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
          <div className="flex min-h-12 items-center justify-between gap-3 border-b border-border/60">
            <span className="flex min-w-0 items-center gap-1.5 text-sm">
              {/* Перенос, а не многоточие: рядом переключатель, и длинные названия
                  («Авто Check-up», немецкие) иначе обрезались. */}
              <span className="leading-tight [overflow-wrap:anywhere]">{t(MODULE_LABEL[m] ?? m)}</span>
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
            <Segmented
              label={t(MODULE_LABEL[m] ?? m)}
              value={value[m] ?? ""}
              disabled={disabled}
              onChange={(v) => setLevel(m, v as "" | ModuleLevel)}
              options={[
                { value: "", label: t("accessNone") },
                { value: "view", label: t("accessViewShort") },
                ...(VIEW_ONLY_MODULES.has(m) ? [] : [{ value: "edit", label: t("accessEditShort") }]),
              ]}
            />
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
      <div className="flex min-h-12 items-center justify-between gap-3 border-b border-border/60">
        <span className="text-sm">{t("aiAccessLabel")}</span>
        <Segmented
          label={t("aiAccessLabel")}
          value={value.ai ?? ""}
          disabled={disabled}
          onChange={(v) => {
            const next: ModuleAccess = { ...value };
            if (v === "none") next.ai = "none";
            else delete next.ai;
            onChange(next);
          }}
          options={[
            { value: "none", label: t("aiAccessOff") },
            { value: "", label: t("aiAccessOn") },
          ]}
        />
      </div>

      {/* Счётчик расхода ИИ: обычная семантика — ключа нет = не видит. */}
      <div className="flex min-h-12 items-center justify-between gap-3">
        <span className="text-sm">{t("aiUsageLabel")}</span>
        <Segmented
          label={t("aiUsageLabel")}
          value={value.ai_usage ?? ""}
          disabled={disabled}
          onChange={(v) => {
            const next: ModuleAccess = { ...value };
            if (v === "view") next.ai_usage = "view";
            else delete next.ai_usage;
            onChange(next);
          }}
          options={[
            { value: "", label: t("accessNone") },
            { value: "view", label: t("accessViewShort") },
          ]}
        />
      </div>
      {dialog}
    </>
  );
}

/**
 * Уровень доступа сегментами «Нет / Смотреть / Менять» (редизайн «Команды»,
 * 29.09, вариант 1): все варианты видны сразу, выбор — одним касанием, без
 * выпадающего списка. Радиогруппа — читалка экрана слышит, что выбрано.
 */
function Segmented({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="grid shrink-0 gap-0.5 rounded-xl bg-muted p-0.5"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))`, width: options.length * 68 }}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            onClick={() => !on && onChange(o.value)}
            className={`min-h-9 truncate rounded-[10px] px-1 text-xs transition-colors disabled:cursor-not-allowed ${
              on
                ? o.value === "edit"
                  ? "bg-accent font-semibold text-accent-foreground"
                  : o.value === "" || o.value === "none"
                    ? "bg-card font-medium text-foreground shadow-sm"
                    : "bg-accent/25 font-semibold text-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
