"use client";

// «Оформление» в Настройках (244): режим «Авто / Светлая / Тёмная» и тёмный
// вариант «Тёмно-синий / Чёрный». Вид меняется сразу, ещё до ответа сервера:
// атрибуты на <html> подхватывает скрипт в <head> (APPEARANCE_SCRIPT), а
// сохранение — в профиль и куку (setAppearance). Не сохранилось — вид
// возвращается и под сегментами пишется причина.
import { useState, useTransition } from "react";
import { useI18n } from "@/lib/i18n/context";
import { setAppearance } from "@/lib/actions/appearance";
import { formatLook, styleAttr, type DarkVariant, type Look, type LookMode } from "@/lib/appearance/look";
import { SegmentedControl } from "@/components/ui/segmented-control";

function paint(l: Look) {
  const html = document.documentElement;
  html.setAttribute("data-look-mode", l.mode);
  html.setAttribute("data-style", styleAttr(l));
}

export function AppearanceSettings({ current }: { current: Look }) {
  const { t } = useI18n();
  const [look, setLook] = useState(current);
  const [failed, setFailed] = useState(false);
  const [pending, startSave] = useTransition();

  const choose = (next: Look) => {
    const before = look;
    setLook(next);
    setFailed(false);
    paint(next);
    startSave(async () => {
      try {
        // Перерисовку делает само действие (revalidatePath) — второй refresh
        // гонял бы оболочку дважды.
        await setAppearance(formatLook(next));
      } catch {
        setLook(before);
        paint(before);
        setFailed(true);
      }
    });
  };

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <SegmentedControl<LookMode>
          label={t("appearance")}
          value={look.mode}
          disabled={pending}
          onChange={(mode) => choose({ ...look, mode })}
          options={[
            { value: "system", label: t("appearanceAuto") },
            { value: "light", label: t("themeLight") },
            { value: "dark", label: t("themeDark") },
          ]}
        />
        {look.mode === "system" && <p className="text-xs text-muted-foreground">{t("appearanceAutoHint")}</p>}
      </div>
      <div className="space-y-2">
        <p className="text-sm font-medium">{t("darkVariant")}</p>
        <SegmentedControl<DarkVariant>
          label={t("darkVariant")}
          value={look.variant}
          disabled={pending}
          onChange={(variant) => choose({ ...look, variant })}
          options={[
            { value: "navy", label: t("darkVariantNavy") },
            { value: "black", label: t("darkVariantBlack") },
          ]}
        />
        <p className="text-xs text-muted-foreground">{t("darkVariantHint")}</p>
      </div>
      {failed && (
        <p role="alert" className="text-sm text-danger">
          {t("saveFailed")}
        </p>
      )}
    </div>
  );
}
