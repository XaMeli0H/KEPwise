"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";

// Экраны статистики: сами перечитывают данные раз в десять минут, пока
// вкладка видима (каждое обновление — вызов функции, а их считают), и кнопка
// «Обновить сейчас» для тех, кто смотрит вживую.
export function OnlineRefresh({ everyMs = 600_000 }: { everyMs?: number }) {
  const router = useRouter();
  const { t } = useI18n();
  const [pending, start] = useTransition();
  const [at, setAt] = useState<Date | null>(null);
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") { router.refresh(); setAt(new Date()); }
    }, everyMs);
    return () => clearInterval(id);
  }, [router, everyMs]);
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => start(() => { router.refresh(); setAt(new Date()); })}
      className="inline-flex min-h-9 items-center gap-2 rounded-full border border-border px-3 text-sm font-medium hover:bg-muted disabled:opacity-50"
    >
      <span className={`inline-block size-2 rounded-full bg-success ${pending ? "animate-pulse" : ""}`} aria-hidden />
      {t("refreshNow")}
      {at && <span className="tabular-nums text-xs text-muted-foreground">{at.toLocaleTimeString()}</span>}
    </button>
  );
}
