// src/components/layout/theme-switcher.tsx
"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { useI18n } from "@/lib/i18n/context";
import { setTheme, type Theme } from "@/lib/actions/theme";

export function ThemeSwitcher({ current, locked = false }: { current: Theme; locked?: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, startChange] = useTransition();

  const choose = (theme: Theme) => {
    if (theme === current || pending || locked) return;
    startChange(async () => {
      try {
        await setTheme(theme);
        router.refresh();
      } catch {
        /* keep current theme on failure */
      }
    });
  };

  const options: { key: Theme; label: string }[] = [
    { key: "dark", label: t("themeDark") },
    { key: "light", label: t("themeLight") },
  ];

  // «Чёрное стекло» всегда тёмное (by design, globals.css) — переключатель темы
  // тут ничего не меняет, поэтому блокируем его и подсвечиваем «Тёмная», чтобы не
  // создавать иллюзию «кнопка не работает».
  return (
    <div>
      <div className="flex gap-2" role="group" aria-label={t("theme")}>
        {options.map((o) => {
          const active = locked ? o.key === "dark" : current === o.key;
          return (
            <button
              key={o.key}
              type="button"
              disabled={pending || locked}
              onClick={() => choose(o.key)}
              aria-pressed={active}
              className={`min-h-11 flex-1 rounded-xl border px-3 text-sm disabled:opacity-50 ${
                active
                  ? "border-accent bg-accent text-accent-foreground"
                  : "border-border bg-card text-foreground"
              }`}
            >
              {o.label}
            </button>
          );
        })}
      </div>
      {locked && <p className="mt-2 text-xs text-muted-foreground">{t("themeLockedByGlass")}</p>}
    </div>
  );
}
