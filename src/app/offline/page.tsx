"use client";

import { useEffect, useState } from "react";
import { resolveLocale, t, type Locale } from "@/lib/i18n/messages";

export default function OfflinePage() {
  const [locale, setLocale] = useState<Locale>("de");

  useEffect(() => {
    setLocale(resolveLocale(navigator.language?.slice(0, 2)));
  }, []);

  return (
    <main className="min-h-screen flex flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-xl font-semibold text-slate-900" suppressHydrationWarning>
        {t(locale, "offlineTitle")}
      </h1>
      <p className="max-w-sm text-sm text-slate-500" suppressHydrationWarning>
        {t(locale, "offlineBody")}
      </p>
    </main>
  );
}
