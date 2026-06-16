"use client";

import { useSyncExternalStore } from "react";
import { resolveLocale, t, type Locale } from "@/lib/i18n/messages";

// Locale comes from the browser language (works offline, no server/session).
// useSyncExternalStore returns "de" during SSR and the real locale after hydration,
// avoiding both a hydration mismatch and setState-in-effect.
const emptySubscribe = () => () => {};

export default function OfflinePage() {
  const locale = useSyncExternalStore<Locale>(
    emptySubscribe,
    () => resolveLocale(navigator.language?.slice(0, 2)),
    () => "de",
  );

  return (
    <main className="min-h-screen flex flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-xl font-semibold text-slate-900">{t(locale, "offlineTitle")}</h1>
      <p className="max-w-sm text-sm text-slate-500">{t(locale, "offlineBody")}</p>
    </main>
  );
}
