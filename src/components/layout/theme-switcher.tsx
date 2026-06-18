// src/components/layout/theme-switcher.tsx
"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { useI18n } from "@/lib/i18n/context";
import { setTheme, type Theme } from "@/lib/actions/theme";

export function ThemeSwitcher({ current }: { current: Theme }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, startChange] = useTransition();

  const choose = (theme: Theme) => {
    if (theme === current || pending) return;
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

  return (
    <div className="flex gap-2" role="group" aria-label={t("theme")}>
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          disabled={pending}
          onClick={() => choose(o.key)}
          aria-pressed={current === o.key}
          className={`min-h-11 flex-1 rounded-xl border px-3 text-sm disabled:opacity-50 ${
            current === o.key
              ? "border-accent bg-accent text-accent-foreground"
              : "border-border bg-card text-foreground"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
