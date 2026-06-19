// src/components/layout/style-switcher.tsx
"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { useI18n } from "@/lib/i18n/context";
import { setStyle, type UiStyle } from "@/lib/actions/theme";

export function StyleSwitcher({ current }: { current: UiStyle }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, startChange] = useTransition();

  const choose = (style: UiStyle) => {
    if (style === current || pending) return;
    startChange(async () => {
      try {
        await setStyle(style);
        router.refresh();
      } catch {
        /* keep current style on failure */
      }
    });
  };

  const options: { key: UiStyle; label: string }[] = [
    { key: "classic", label: t("styleClassic") },
    { key: "liquid", label: t("styleLiquid") },
    { key: "liquid_black", label: t("styleLiquidBlack") },
  ];

  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label={t("interfaceStyle")}>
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
